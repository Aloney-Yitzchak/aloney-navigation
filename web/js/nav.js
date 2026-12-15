/**
 * Navigation logic for the web version (no browser code here, so Node can test it).
 *
 * A JavaScript port of the Android app's pure-Java classes, with the same formulas and
 * thresholds: Node.distance and PathMath (SDD 9.2–9.4), CampusGraph (Dijkstra, snapping),
 * Route, Guidance, RoomSearch, LocationSmoother, WalkingEstimate and NavigationManager.
 *
 * Written with Claude (AI) from the Java sources in app/src/main/java, as the Ministry
 * guidelines ask to mark (see CONTRIBUTING.md, "שימוש בבינה מלאכותית").
 */

export const EARTH_RADIUS_M = 6_371_000;
const RAD = Math.PI / 180;

// ------------------------------------------------------------ geometry (SDD 9.2–9.4)

/** Metres between two {lat, lng} points, campus treated as flat (Node.distance). */
export function distance(a, b) {
  const phi1 = a.lat * RAD;
  const phi2 = b.lat * RAD;
  const x = (b.lng - a.lng) * RAD * Math.cos((phi1 + phi2) / 2);
  const y = phi2 - phi1;
  return EARTH_RADIUS_M * Math.hypot(x, y);
}

/** Where p lands on segment ab: {t, point, distance} (PathMath.project). */
export function project(p, a, b) {
  const mLat = RAD * EARTH_RADIUS_M;
  const mLng = mLat * Math.cos(a.lat * RAD);
  const bx = (b.lng - a.lng) * mLng;
  const by = (b.lat - a.lat) * mLat;
  const px = (p.lng - a.lng) * mLng;
  const py = (p.lat - a.lat) * mLat;
  const len2 = bx * bx + by * by;
  let t = len2 === 0 ? 0 : (px * bx + py * by) / len2;
  t = Math.max(0, Math.min(1, t));
  const point = { lat: a.lat + t * (b.lat - a.lat), lng: a.lng + t * (b.lng - a.lng) };
  return { t, point, distance: Math.hypot(px - t * bx, py - t * by) };
}

/** Degrees 0–360 clockwise from north. */
export function normalize(deg) {
  const d = deg % 360;
  return d < 0 ? d + 360 : d;
}

/** Shortest turn from one direction to another, −180…180, + = clockwise (right). */
export function difference(from, to) {
  const d = normalize(to - from);
  return d > 180 ? d - 360 : d;
}

/** Direction from one point to another, degrees clockwise from true north (PathMath.bearing). */
export function bearing(from, to) {
  const phi1 = from.lat * RAD;
  const phi2 = to.lat * RAD;
  const dl = (to.lng - from.lng) * RAD;
  const y = Math.sin(dl) * Math.cos(phi2);
  const x = Math.cos(phi1) * Math.sin(phi2) - Math.sin(phi1) * Math.cos(phi2) * Math.cos(dl);
  return normalize(Math.atan2(y, x) / RAD);
}

// ------------------------------------------------------------ the route (Route.java)

/** Id of the first node when a route starts from a position rather than a node. */
export const START = -1;

export class Route {
  /** @param nodes [{id, lat, lng}] in walking order; @param length metres */
  constructor(nodes, length) {
    this.nodes = nodes;
    this.length = length;
  }

  destination() {
    return this.nodes[this.nodes.length - 1];
  }

  /** Index of the route segment nearest to p, searched from the end (later wins a tie). */
  nearestSegment(p) {
    let best = this.nodes.length - 2;
    let bestD = Infinity;
    for (let i = this.nodes.length - 2; i >= 0; i--) {
      const d = project(p, this.nodes[i], this.nodes[i + 1]).distance;
      if (d < bestD - 1e-6) {
        bestD = d;
        best = i;
      }
    }
    return best;
  }

  /** Index of the node to walk towards. */
  nextIndex(p) {
    return this.nodes.length === 1 ? 0 : this.nearestSegment(p) + 1;
  }

  /** The node the arrow points at: the next one, or the one after when within closeM of it. */
  lookAhead(p, closeM) {
    let i = this.nextIndex(p);
    if (i + 1 < this.nodes.length && distance(p, this.nodes[i]) < closeM) i++;
    return this.nodes[i];
  }

  /** Metres from p to the route (over 15 = off the route). */
  distanceFrom(p) {
    if (this.nodes.length === 1) return distance(p, this.nodes[0]);
    const i = this.nearestSegment(p);
    return project(p, this.nodes[i], this.nodes[i + 1]).distance;
  }

  /** Metres still to walk along the route from p. */
  distanceLeft(p) {
    if (this.nodes.length === 1) return distance(p, this.nodes[0]);
    const i = this.nearestSegment(p);
    let left = distance(project(p, this.nodes[i], this.nodes[i + 1]).point, this.nodes[i + 1]);
    for (let j = i + 1; j + 1 < this.nodes.length; j++) left += distance(this.nodes[j], this.nodes[j + 1]);
    return left;
  }
}

// ------------------------------------------------------------ the graph (CampusGraph.java)

/** A small binary min-heap of [priority, value]. */
class Heap {
  constructor() { this.a = []; }
  get size() { return this.a.length; }
  push(item) {
    const a = this.a;
    a.push(item);
    let i = a.length - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (a[parent][0] <= a[i][0]) break;
      [a[parent], a[i]] = [a[i], a[parent]];
      i = parent;
    }
  }
  pop() {
    const a = this.a;
    const top = a[0];
    const last = a.pop();
    if (a.length > 0) {
      a[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        if (l < a.length && a[l][0] < a[m][0]) m = l;
        if (r < a.length && a[r][0] < a[m][0]) m = r;
        if (m === i) break;
        [a[m], a[i]] = [a[i], a[m]];
        i = m;
      }
    }
    return top;
  }
}

export class CampusGraph {
  /**
   * @param nodes [{id, lat, lng}]
   * @param edges [{from, to, length}] two-way; a missing length (0) is the straight distance
   */
  constructor(nodes, edges) {
    this.nodes = new Map();
    this.adjacency = new Map();
    this.segments = [];
    for (const n of nodes) {
      this.nodes.set(n.id, n);
      this.adjacency.set(n.id, []);
    }
    for (const e of edges) {
      const a = this.nodes.get(e.from);
      const b = this.nodes.get(e.to);
      if (!a || !b || a === b) continue;
      const length = e.length > 0 ? e.length : distance(a, b);
      this.adjacency.get(a.id).push({ to: b.id, length });
      this.adjacency.get(b.id).push({ to: a.id, length });
      this.segments.push({ a, b, length });
    }
  }

  node(id) {
    return this.nodes.get(id) || null;
  }

  nearestNode(p) {
    let best = null;
    let bestD = Infinity;
    for (const n of this.nodes.values()) {
      const d = distance(p, n);
      if (d < bestD) {
        bestD = d;
        best = n;
      }
    }
    return best;
  }

  /** Dijkstra from node to node; a Route, or null when there is no path. */
  findPath(fromId, toId) {
    if (!this.nodes.has(fromId) || !this.nodes.has(toId)) return null;
    const dist = new Map([[fromId, 0]]);
    const previous = new Map();
    const queue = new Heap();
    queue.push([0, fromId]);
    while (queue.size > 0) {
      const [d, current] = queue.pop();
      if (d > dist.get(current)) continue;
      if (current === toId) {
        const path = [this.nodes.get(toId)];
        let at = toId;
        while (at !== fromId) {
          at = previous.get(at);
          path.push(this.nodes.get(at));
        }
        return new Route(path.reverse(), d);
      }
      for (const link of this.adjacency.get(current)) {
        const through = d + link.length;
        const known = dist.get(link.to);
        if (known === undefined || through < known) {
          dist.set(link.to, through);
          previous.set(link.to, current);
          queue.push([through, link.to]);
        }
      }
    }
    return null;
  }

  /** The nearest point on any path: {a, b, length, projection}, or null without paths. */
  snapToPath(p) {
    let best = null;
    for (const s of this.segments) {
      const pr = project(p, s.a, s.b);
      if (!best || pr.distance < best.projection.distance) best = { ...s, projection: pr };
    }
    return best;
  }

  /** Shortest walk from a position: snapped to the nearest path, then on to the node. */
  routeFrom(p, toId) {
    const snap = this.snapToPath(p);
    if (!snap) {
      const only = this.nearestNode(p);
      return only ? this.findPath(only.id, toId) : null;
    }
    const toA = snap.projection.t * snap.length;
    const toB = (1 - snap.projection.t) * snap.length;
    const viaA = this.findPath(snap.a.id, toId);
    const viaB = this.findPath(snap.b.id, toId);
    if (!viaA && !viaB) return null;
    const useA = !viaB || (viaA && toA + viaA.length <= toB + viaB.length);
    const rest = useA ? viaA : viaB;
    const lead = useA ? toA : toB;
    if (lead < 0.01) return rest;
    const start = { id: START, ...snap.projection.point };
    return new Route([start, ...rest.nodes], lead + rest.length);
  }

  /**
   * Adds a node at p (a door or a building), joined to the nearest point of the nearest
   * path, so a route can end exactly there. Returns the new node.
   */
  attach(p, id) {
    const snap = this.snapToPath(p);
    const node = { id, lat: p.lat, lng: p.lng };
    this.addNode(node);
    if (!snap) return node;
    const toA = snap.projection.t * snap.length;
    const toB = snap.length - toA;
    let join;
    if (toA < 0.5) join = snap.a;
    else if (toB < 0.5) join = snap.b;
    else {
      join = { id: `${id}:path`, lat: snap.projection.point.lat, lng: snap.projection.point.lng };
      this.addNode(join);
      this.link(join, snap.a, toA);
      this.link(join, snap.b, toB);
    }
    this.link(node, join, distance(node, join));
    return node;
  }

  addNode(n) {
    this.nodes.set(n.id, n);
    this.adjacency.set(n.id, []);
  }

  link(a, b, length) {
    if (a === b) return;
    this.adjacency.get(a.id).push({ to: b.id, length });
    this.adjacency.get(b.id).push({ to: a.id, length });
  }

  /** Is every node reachable from every other? (the data check) */
  isConnected() {
    if (this.nodes.size === 0) return true;
    const first = this.nodes.keys().next().value;
    const seen = new Set([first]);
    const stack = [first];
    while (stack.length) {
      for (const l of this.adjacency.get(stack.pop())) {
        if (!seen.has(l.to)) {
          seen.add(l.to);
          stack.push(l.to);
        }
      }
    }
    return seen.size === this.nodes.size;
  }
}

// ------------------------------------------------------------ the instruction (Guidance.java)

export const STRAIGHT_DEG = 30;
export const BACK_DEG = 150;

export function classify(turn) {
  const t = Math.abs(turn);
  if (t < STRAIGHT_DEG) return 'straight';
  if (t > BACK_DEG) return 'back';
  return turn > 0 ? 'right' : 'left';
}

/** What to do at the next real turn, and how far it is: {action, metres, step, steps}. */
export function guidance(route, p) {
  const nodes = route.nodes;
  const segments = Math.max(1, nodes.length - 1);
  const next = route.nextIndex(p);
  let metres = distance(p, nodes[next]);
  let i = next;
  let action = 'arrive';
  while (i + 1 < nodes.length) {
    const before = i === 0 ? p : nodes[i - 1];
    const a = classify(difference(bearing(before, nodes[i]), bearing(nodes[i], nodes[i + 1])));
    if (a !== 'straight') {
      action = a;
      break;
    }
    metres += distance(nodes[i], nodes[i + 1]);
    i++;
  }
  if (i + 1 >= nodes.length) action = 'arrive';
  return { action, metres, step: Math.min(next, segments), steps: segments };
}

// ------------------------------------------------------------ walking time (WalkingEstimate.java)

export const METRES_PER_MINUTE = 80;

export function minutes(metres) {
  return Math.max(1, Math.ceil(metres / METRES_PER_MINUTE));
}

/** Distances shown to people: exact up to 20 m, then to 5 m, above 200 m to 10 m. */
export function roundedMetres(metres) {
  if (metres <= 20) return Math.round(metres);
  const step = metres <= 200 ? 5 : 10;
  return Math.round(metres / step) * step;
}

// ------------------------------------------------------------ search (RoomSearch.java)

export function normalizeQuery(text) {
  if (!text) return '';
  let s = text.replace(/״/g, '"').replace(/׳/g, "'").replace(/\s+/g, ' ').trim();
  if (s.startsWith('חדר ') && s.length > 4) s = s.substring(4).trim();
  return s;
}

function splitNumber(s) {
  const m = /^(\D*)(\d*)(.*)$/.exec(s);
  return [m[1], m[2], m[3]];
}

/** Natural order of room numbers: 9 before 10, ש36 after 36. */
export function compareNumbers(a, b) {
  const x = splitNumber(a);
  const y = splitNumber(b);
  if (x[0] !== y[0]) return x[0] < y[0] ? -1 : 1;
  if (x[1] !== y[1]) {
    if (x[1] === '') return -1;
    if (y[1] === '') return 1;
    const c = Number(x[1]) - Number(y[1]);
    if (c !== 0) return c;
  }
  return x[2] < y[2] ? -1 : x[2] > y[2] ? 1 : 0;
}

function group(room, q) {
  if (!q) return 0;
  const number = (room.number || '').toLowerCase();
  const name = (room.name || '').toLowerCase();
  if (number === q) return 0;
  if (number.startsWith(q)) return 1;
  if (name.startsWith(q) || name.includes(' ' + q)) return 2;
  if (number.includes(q)) return 3;
  if (name.includes(q)) return 4;
  // the name in English or Russian, when the page shows one (set by app.js)
  const local = (room.local || '').toLowerCase();
  if (local && (local.startsWith(q) || local.includes(' ' + q))) return 2;
  if (local.includes(q)) return 4;
  const more = `${room.owner || ''} ${room.also || ''} ${room.sub || ''}`.toLowerCase();
  if (more.includes(q)) return 5;
  return 6;
}

/** The rooms that match the typed text, best first (group 6 = no match, left out). */
export function searchRooms(rooms, text) {
  const q = normalizeQuery(text).toLowerCase();
  return rooms
    .map((r) => [group(r, q), r])
    .filter(([g]) => g < 6)
    .sort((x, y) => x[0] - y[0] || compareNumbers(x[1].number, y[1].number))
    .map(([, r]) => r);
}

// ------------------------------------------------------------ GPS smoothing (LocationSmoother.java)

export class LocationSmoother {
  static WALKING_SPEED = 2.0;
  static WORST_ACCURACY_M = 50;
  static BEST_ACCURACY_M = 3;

  constructor() {
    this.variance = -1;
  }

  /** Adds a fix and returns the smoothed {lat, lng}, or null while there is no usable fix. */
  add(lat, lng, accuracyM, timeMs) {
    if (accuracyM > LocationSmoother.WORST_ACCURACY_M || Number.isNaN(lat) || Number.isNaN(lng)) {
      return this.current();
    }
    const accuracy = Math.max(accuracyM, LocationSmoother.BEST_ACCURACY_M);
    if (this.variance < 0) {
      this.lat = lat;
      this.lng = lng;
      this.variance = accuracy * accuracy;
      this.lastTime = timeMs;
      return this.current();
    }
    const seconds = Math.max(0, (timeMs - this.lastTime) / 1000);
    this.lastTime = Math.max(this.lastTime, timeMs);
    this.variance += (LocationSmoother.WALKING_SPEED * seconds) ** 2;
    const gain = this.variance / (this.variance + accuracy * accuracy);
    this.lat += gain * (lat - this.lat);
    this.lng += gain * (lng - this.lng);
    this.variance *= 1 - gain;
    return this.current();
  }

  current() {
    return this.variance < 0 ? null : { lat: this.lat, lng: this.lng };
  }
}

// ------------------------------------------------------------ walking to a room (NavigationManager.java)

export const OFF_ROUTE_M = 15;
export const OFF_ROUTE_FIXES = 2;
export const LOOK_AHEAD_M = 4;
export const ARRIVAL_M = 5;
export const ARRIVAL_FIXES = 2;
export const OFF_CAMPUS_M = 150;

/**
 * Follows one walk. Call update() with each position; read state, route and the helpers.
 * States: 'waiting' (no position yet), 'off-campus', 'no-route', 'walking', 'arrived'.
 */
export class Navigator {
  constructor(graph, destinationId) {
    this.graph = graph;
    this.destinationId = destinationId;
    this.state = 'waiting';
    this.route = null;
    this.position = null;
    this.offRouteFixes = 0;
    this.arrivalFixes = 0;
    this.recalculations = 0;
  }

  update(p) {
    if (this.state === 'arrived') return this.state;
    this.position = p;
    const end = this.graph.node(this.destinationId);
    if (end) {
      this.arrivalFixes = distance(p, end) <= ARRIVAL_M ? this.arrivalFixes + 1 : 0;
      if (this.arrivalFixes >= ARRIVAL_FIXES) return (this.state = 'arrived');
    }
    const snap = this.graph.snapToPath(p);
    if (snap && snap.projection.distance > OFF_CAMPUS_M) {
      this.offRouteFixes = 0;
      return (this.state = 'off-campus');
    }
    if (!this.route || this.state === 'off-campus') {
      this.route = this.graph.routeFrom(p, this.destinationId);
      this.offRouteFixes = 0;
    } else if (this.route.distanceFrom(p) > OFF_ROUTE_M) {
      this.offRouteFixes++;
      if (this.offRouteFixes >= OFF_ROUTE_FIXES) {
        this.recalculations++;
        this.offRouteFixes = 0;
        this.route = this.graph.routeFrom(p, this.destinationId);
      }
    } else {
      this.offRouteFixes = 0;
    }
    return (this.state = this.route ? 'walking' : 'no-route');
  }

  /** Direction to walk now, degrees from north (the arrow points here minus the heading). */
  targetBearing() {
    if (!this.route || !this.position) return null;
    return bearing(this.position, this.route.lookAhead(this.position, LOOK_AHEAD_M));
  }

  distanceLeft() {
    return this.route && this.position ? this.route.distanceLeft(this.position) : null;
  }

  guidance() {
    return this.route && this.position ? guidance(this.route, this.position) : null;
  }
}

// ------------------------------------------------------------ data

/** Turns data/campus.json into {graph, rooms}. */
export function loadCampus(json) {
  const nodes = json.nodes.map(([id, lat, lng]) => ({ id, lat, lng }));
  const edges = json.edges.map(([from, to, length]) => ({ from, to, length }));
  return { graph: new CampusGraph(nodes, edges), rooms: json.rooms };
}

/**
 * Rooms from a Firestore REST answer (collection "rooms", public read), in the same shape
 * as campus.json. Rooms without an entrance are left out.
 */
export function roomsFromFirestore(answer) {
  const value = (f) => (f ? f.stringValue ?? f.integerValue ?? null : null);
  return (answer.documents || [])
    .map((d) => ({
      number: d.name.split('/').pop(),
      name: value(d.fields.name) || '',
      owner: value(d.fields.owner) || '',
      entrance: value(d.fields.entranceNodeId) === null ? null : Number(value(d.fields.entranceNodeId)),
    }))
    .filter((r) => r.entrance !== null);
}

/**
 * Groups points that would sit on top of each other on the screen. Each point is
 * {x, y, item} in screen pixels; points closer than `radius` pixels to a group's first
 * point join that group. Returns [{x, y, items}], where x and y are the group's middle.
 * Used to show one dot with a count instead of a pile of room dots when zoomed out.
 */
export function groupNearby(points, radius) {
  const groups = [];
  for (const p of points) {
    const g = groups.find((q) => Math.hypot(q.first.x - p.x, q.first.y - p.y) < radius);
    if (g) {
      g.items.push(p.item);
      g.sx += p.x;
      g.sy += p.y;
    } else {
      groups.push({ first: p, items: [p.item], sx: p.x, sy: p.y });
    }
  }
  return groups.map((g) => ({ x: g.sx / g.items.length, y: g.sy / g.items.length, items: g.items }));
}

// ------------------------------------------------------------ village places (data/places.geojson)

/**
 * The room numbers at the start of a place's description: "חדר 13ש" is room ש13 (the
 * campus data writes it that way), "חדרים 64–65" is rooms 64 and 65 (and "64-65").
 */
export function roomNumbersOf(sub) {
  const m = /^חדר(?:ים)?\s+(\d+)(ש?)(?:\s*[–-]\s*(\d+))?/.exec(sub || '');
  if (!m) return [];
  if (!m[3]) return [m[2] ? `ש${m[1]}` : m[1]];
  const out = [`${m[1]}-${m[3]}`];
  for (let i = Number(m[1]); i <= Number(m[3]) && out.length < 20; i++) out.push(String(i));
  return out;
}

/** Points from places.geojson ([lon, lat], WGS84), as the page uses them. */
export function placesFromGeoJSON(geo) {
  return (geo.features || [])
    .filter((f) => f.geometry && f.geometry.type === 'Point')
    .map((f, i) => {
      const p = f.properties || {};
      const [lng, lat] = f.geometry.coordinates;
      return {
        id: `place-${i}`, lat, lng,
        name: p.name || '', sub: p.sub || '', kind: p.t || 'landmark', keywords: p.k || '',
        acc: p.acc === true ? true : p.acc === false ? false : null,
        note: p.note || '', photo: p.photo || '', approx: p.v === true,
        numbers: roomNumbersOf(p.sub),
      };
    });
}

/** Adds every place to the graph as a node of its own; returns the places with .node. */
export function attachPlaces(graph, places) {
  return places.map((p) => ({ ...p, node: graph.attach(p, p.id).id }));
}

const CLASS_NAME = /^(ז|ח|ט|י|יא|יב)\d$/;

function kindOfRoom(room) {
  const name = room.name || '';
  if (CLASS_NAME.test(name)) return 'class';
  if (name.startsWith('שירותי')) return 'toilet';
  return 'room';
}

/**
 * The places to go to: every room, moved to its place's spot when the place gives its
 * room number (field-checked spots, closer to the door than the path node), and every
 * other place as a destination of its own. A spot marked "approximate" does not move a room.
 */
export function mergePlaces(rooms, places) {
  const used = new Set();
  const merged = rooms.map((r) => {
    const match = places.filter((p) => p.numbers.includes(r.number))
      .sort((a, b) => Number(a.approx) - Number(b.approx));
    if (match.length === 0) return { ...r, key: r.number, kind: kindOfRoom(r) };
    match.forEach((p) => used.add(p));
    const best = match[0];
    const owner = r.owner || match.find((p) => p.kind === 'office')?.name || '';
    return {
      ...r, key: r.number, owner,
      entrance: best.approx || best.node === undefined ? r.entrance : best.node,
      kind: best.kind === 'office' && CLASS_NAME.test(r.name || '') ? 'class' : best.kind,
      sub: best.sub, acc: best.acc, note: best.note, photo: best.photo, approx: best.approx,
      also: match.map((p) => `${p.name} ${p.keywords}`).join(' '),
    };
  });
  const extra = places.filter((p) => !used.has(p)).map((p) => ({
    key: p.name, number: '', name: p.name, owner: '', entrance: p.node, kind: p.kind,
    sub: p.sub, acc: p.acc, note: p.note, photo: p.photo, approx: p.approx, also: p.keywords,
  }));
  return [...merged, ...extra];
}

/**
 * Where to go when the siren sounds (data/alarm.json, the school's plan): for a class, the
 * first stop (if it has one) and its shelter, as destinations. Names that are not on the
 * map are left out.
 */
export function alarmPlan(alarm, destinations, className) {
  const byName = (name) => destinations.find((d) => d.name === name)
    || destinations.find((d) => ` ${d.also || ''} `.includes(` ${name} `)) || null;
  const firstName = alarm?.first?.[className];
  const shelterName = alarm?.shelter?.[className];
  return {
    first: firstName ? byName(firstName) : null,
    shelter: shelterName ? byName(shelterName) : null,
  };
}

/** The classes and rooms that have a line in the plan, in the plan's order. */
export function alarmClasses(alarm) {
  const shelter = Object.keys(alarm?.shelter || {});
  const first = Object.keys(alarm?.first || {}).filter((c) => !shelter.includes(c));
  return [...shelter, ...first];
}

/** The shelter nearest to p on foot (not in a straight line): {shelter, route}, or null. */
export function nearestShelter(graph, destinations, p) {
  let best = null;
  for (const d of destinations.filter((x) => x.kind === 'shelter')) {
    const route = graph.routeFrom(p, d.entrance);
    if (route && (!best || route.length < best.route.length)) best = { shelter: d, route };
  }
  return best;
}
