/**
 * The web page: map, search, route and arrow. The navigation logic itself is in nav.js.
 *
 * Positions come from the browser (navigator.geolocation), the heading from the compass
 * (deviceorientation events: iPhone asks permission on a tap, Android does not).
 * Add ?to=<room number or place name> to the address to open the page with a place already chosen
 * (for QR codes), ?view=satellite to open on the satellite photos, ?lang=en, ru, am or ar for
 * English, Russian, Amharic or Arabic (Hebrew is the default; see i18n.js), and ?sim=1 to set "your position" by tapping the map (for testing
 * at a desk).
 *
 * Written with Claude (AI).
 */
import {
  loadCampus, searchRooms, Navigator, LocationSmoother,
  roundedMetres, minutes, difference, normalize, groupNearby,
  placesFromGeoJSON, attachPlaces, mergePlaces, alarmPlan, alarmClasses, nearestShelter,
} from './nav.js';
import { pickLanguage, translator, LANG_CODES } from './i18n.js';
import { signInAvailable, watchAccount, signIn, signOut, loadSchoolLayer } from './school.js';
const CAMPUS_CENTER = [32.5110, 35.0040];
const params = new URLSearchParams(location.search);
const SIM = params.has('sim');

// ------------------------------------------------------------ language

const LANG_KEY = 'aloney-nav-lang';
let savedLang = null;
try { savedLang = localStorage.getItem(LANG_KEY); } catch { /* private browsing */ }
let names = {};   // data/names.json: place names in the other languages
let tr = translator(pickLanguage(params.get('lang'), savedLang), names);
const t = (key, ...args) => tr.t(key, ...args);
const nm = (text) => tr.name(text);
// In the other languages the Hebrew name stays next to the translated one, because it is the
// name on the signs and the one everybody at school uses. Empty in Hebrew, and when the name
// has no translation (it is shown in Hebrew anyway).
const hebrewOf = (text) => (tr.lang !== 'he' && text && nm(text) !== text ? text : '');
function hebrewSpan(text) {
  const s = document.createElement('span');
  s.className = 'he';
  s.lang = 'he';
  s.dir = 'rtl';
  s.textContent = text;
  return s;
}
// The translated text, and the Hebrew one beside it when it differs.
function withHebrew(el, text, he) {
  el.textContent = text;
  if (he) el.append(' ', hebrewSpan(he));
  return el;
}
// The same in plain text, for places that take no markup (the share title).
const bothNames = (text, he) => (he ? `${text} (${he})` : text);

const $ = (id) => document.getElementById(id);
const ui = {
  q: $('q'), clear: $('clear'), results: $('results'), banner: $('banner'), locate: $('locate'),
  sheet: $('sheet'), destName: $('dest-name'), destSub: $('dest-sub'), collapse: $('collapse'),
  mini: $('mini'), miniArrow: $('mini-arrow'), miniText: $('mini-text'),
  guide: $('guide'), arrow: $('arrow'), instruction: $('instruction'), left: $('left'),
  top: $('top'), start: $('start'), stop: $('stop'), hint: $('hint'), compass: $('compass'), share: $('share'), layers: $('layers'), orient: $('orient'),
  arrived: $('arrived'), arrivedName: $('arrived-name'), arrivedOk: $('arrived-ok'),
  destInfo: $('dest-info'), destPhoto: $('dest-photo'),
  sos: $('sos'), alarm: $('alarm'), alarmBody: $('alarm-body'), alarmClose: $('alarm-close'),
  langSelect: $('lang-select'), langCode: $('lang-code'), account: $('account'), manage: $('manage'),
};

// The kinds of places, as on the other teacher's map (data/places.geojson, field t).
const KINDS = {
  class: { color: '#0E5B45' },
  office: { color: '#6D28D9' },
  service: { color: '#B45309' },
  shelter: { color: '#D62828' },
  toilet: { color: '#0369A1' },
  sport: { color: '#15803D' },
  landmark: { color: '#57534E' },
  room: { color: '#F57C00' },
};
const kindOf = (d) => KINDS[d.kind] || KINDS.room;
const kindLabel = (kind) => t(`kind_${KINDS[kind] ? kind : 'room'}`);
// The search's quick choices when nothing is typed yet: one tap lists a whole kind.
const CHIPS = ['class', 'office', 'toilet', 'service', 'sport', 'shelter', 'landmark'];

let graph = null;
let rooms = [];              // every place to go to: the rooms and the village places
let places = [];             // data/places.geojson, joined to the paths
let alarm = null;            // the school's siren plan, by class (school accounts only)
let publicRooms = [];        // data/campus.json: the room numbers, for everyone
let photos = {};             // entrance photos by file name, as data: URLs (teachers and up)
let account = null;          // {email, level} of the signed-in school account, or null
let destination = null;      // the chosen place
let nav = null;              // Navigator while walking
let position = null;         // smoothed {lat, lng}
let accuracy = null;
let heading = null;          // degrees from north, or null without a compass
let watchId = null;
let follow = true;           // keep the map on the user while walking
let fittedNav = null;        // the navigation whose whole route was shown when it started
const smoother = new LocationSmoother();

// ------------------------------------------------------------ map

// rotate: true needs leaflet-rotate (index.html). Without it the map just stays north-up.
// zoomSnap 0.25: a pinch stays about where the fingers leave it, instead of jumping to the
// nearest whole zoom level afterwards. The paths and dots are drawn on an SVG that reaches a
// whole screen beyond each edge (padding 1, Leaflet's default is a tenth), so dragging never
// shows the white paths cut off at the old edge until the finger lets go.
const map = L.map('map', {
  zoomControl: false, attributionControl: true,
  zoomSnap: 0.25, wheelPxPerZoomLevel: 120,
  renderer: L.svg({ padding: 1 }),
  rotate: true, bearing: 0, rotateControl: false, touchRotate: false, shiftKeyRotate: false, pitchDrag: false,
})
  .setView(CAMPUS_CENTER, 17);
// Two backgrounds, switched by the layers button: the street map (OpenStreetMap) and
// satellite photos (Esri World Imagery, free with the credit line below). The choice is
// remembered on the phone. Esri's photos are kept at zoom 18 and enlarged beyond it,
// because some places have no sharper photos and would show an empty tile.
// Inside the village the satellite view shows a sharper aerial photo (GovMap, the Survey of
// Israel), placed by its corners from the other teacher's georef.json; Esri fills the rest.
const VILLAGE_PHOTO_BOUNDS = [[32.5078700, 35.0020155], [32.5128744, 35.0069257]];
const villagePhoto = L.imageOverlay('img/sat.jpg', VILLAGE_PHOTO_BOUNDS, {
  interactive: false, className: 'village-photo',
  attribution: t('photoCredit'),
});
const BASEMAPS = {
  map: L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 20, maxNativeZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
  }),
  satellite: L.layerGroup([
    L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
      maxZoom: 20, maxNativeZoom: 18,
      attribution: 'Tiles &copy; Esri &mdash; Source: Esri, Maxar, Earthstar Geographics, and the GIS User Community',
    }),
    villagePhoto,
  ]),
};
const BASEMAP_KEY = 'aloney-nav-basemap';
let basemap = null;

function setBasemap(name) {
  if (!BASEMAPS[name]) name = 'map';
  if (basemap) map.removeLayer(BASEMAPS[basemap]);
  BASEMAPS[name].addTo(map);
  basemap = name;
  document.body.classList.toggle('satellite', name === 'satellite');
  const toSatellite = name !== 'satellite';
  ui.layers.setAttribute('aria-label', t(toSatellite ? 'toSatellite' : 'toMap'));
  ui.layers.title = ui.layers.getAttribute('aria-label');
  ui.layers.setAttribute('aria-pressed', String(!toSatellite));
  if (pathsLine) pathsLine.setStyle(pathStyle());
  try { localStorage.setItem(BASEMAP_KEY, name); } catch { /* private browsing */ }
}

// The campus paths: grey on the street map, white on the darker satellite photos.
const pathStyle = () => (basemap === 'satellite'
  ? { color: '#FFFFFF', weight: 3, opacity: 0.85 }
  : { color: '#9E9E9E', weight: 3, opacity: 0.7 });
let pathsLine = null;

let savedBasemap = null;
try { savedBasemap = localStorage.getItem(BASEMAP_KEY); } catch { /* private browsing */ }
setBasemap(params.get('view') === 'satellite' ? 'satellite' : savedBasemap || 'map');
ui.layers.addEventListener('click', () => setBasemap(basemap === 'satellite' ? 'map' : 'satellite'));

// North-up or facing-direction: in "facing" mode the map turns with the compass, so the
// way the phone points is always up on the screen. Remembered on the phone like the layers.
const ORIENT_KEY = 'aloney-nav-orientation';
const canRotate = typeof map.setBearing === 'function';
let headingUp = false;
const mapBearing = () => (canRotate ? map.getBearing() : 0);

function applyBearing() {
  if (!canRotate) return;
  // leaflet-rotate turns the map clockwise by the bearing, so "heading up" is 360 - heading
  const target = headingUp && heading !== null ? normalize(360 - heading) : 0;
  if (Math.abs(difference(mapBearing(), target)) >= 1.5 || (target === 0 && mapBearing() !== 0)) {
    map.setBearing(target);
  }
  ui.orient.querySelector('svg').style.transform = `rotate(${mapBearing()}deg)`;
}

function setHeadingUp(on, act = true) {
  headingUp = on && canRotate;
  document.body.classList.toggle('heading-up', headingUp);
  const label = t(headingUp ? 'orientOff' : 'orientOn');
  ui.orient.setAttribute('aria-label', label);
  ui.orient.title = label;
  ui.orient.setAttribute('aria-pressed', String(headingUp));
  if (headingUp && act) {
    startCompass();   // the iPhone asks permission here, on the tap
    follow = true;
    if (position) map.panTo([position.lat, position.lng]);
  }
  applyBearing();
  showMe();
  if (act) {
    try { localStorage.setItem(ORIENT_KEY, headingUp ? 'heading' : 'north'); } catch { /* private browsing */ }
  }
}
map.on('dragstart', () => { follow = false; });

const pathsLayer = L.layerGroup().addTo(map);
const roomsLayer = L.layerGroup().addTo(map);
let routeLine = null;
let destMarker = null;
let accuracyCircle = null;

// The chosen room: one green pin, in place of its orange dot.
const destIcon = L.divIcon({
  className: 'dest-pin',
  html: '<svg viewBox="0 0 32 42" aria-hidden="true"><path class="body" d="M16 1C7.7 1 1 7.6 1 15.8 1 27 16 41 16 41s15-14 15-25.2C31 7.6 24.3 1 16 1Z"/><circle class="hole" cx="16" cy="16" r="5.5"/></svg>',
  iconSize: [32, 42], iconAnchor: [16, 41],
});

const meIcon = L.divIcon({ className: '', html: '<div class="me"><div class="cone"></div><div class="dot"></div></div>', iconSize: [22, 22] });
let meMarker = null;

function drawCampus() {
  pathsLayer.clearLayers();
  const lines = graph.segments.map((s) => [[s.a.lat, s.a.lng], [s.b.lat, s.b.lng]]);
  pathsLine = L.polyline(lines, { ...pathStyle(), interactive: false }).addTo(pathsLayer);
  const bounds = L.latLngBounds(graph.segments.flatMap((s) => [[s.a.lat, s.a.lng], [s.b.lat, s.b.lng]]));
  if (bounds.isValid()) map.fitBounds(bounds, { padding: [20, 20] });
  drawRooms();
}

const roomTitle = (room) => (room.name ? nm(room.name) : t('room', room.number));
const putName = (el, room) => withHebrew(el, roomTitle(room), hebrewOf(room.name));
// The dot's label, in the same order as the panel: the name, then the room number.
function tooltipFor(room) {
  const el = putName(document.createElement('span'), room);
  if (room.name && room.number) el.append(` · ${t('room', room.number)}`);
  return el;
}

// Rooms closer together than this on the screen become one dot with a count; tapping it
// zooms in until they come apart. Fully zoomed in, rooms that still sit on one spot (many
// rooms share one entrance on the path, e.g. rooms 14–17) are spread in a ring around it,
// so every one of them has its own dot to tap.
const groupRadius = (zoom) => (zoom < 19 ? 20 : zoom < 20 ? 12 : 0);
const STACK = 10;   // px: dots closer than this would hide each other

function roomDot(room, latlng) {
  const shelter = room.kind === 'shelter';
  return L.circleMarker(latlng, { radius: shelter ? 9 : 7, color: '#fff', weight: 2, fillColor: kindOf(room).color, fillOpacity: 1 })
    .bindTooltip(tooltipFor(room), { direction: 'top', className: 'room-label' })
    .on('click', () => choose(room));
}

function drawRooms() {
  roomsLayer.clearLayers();
  if (!graph) return;
  const zoom = map.getZoom();
  const radius = groupRadius(zoom);
  const points = [];
  for (const room of rooms) {
    const n = graph.node(room.entrance);
    if (!n) continue;
    if (destination && room.key === destination.key) continue;   // the pin shows it
    const p = map.project([n.lat, n.lng], zoom);
    points.push({ x: p.x, y: p.y, item: { room, n } });
  }
  for (const g of groupNearby(points, Math.max(radius, STACK))) {
    if (g.items.length === 1) {
      const { room, n } = g.items[0];
      roomDot(room, [n.lat, n.lng]).addTo(roomsLayer);
    } else if (radius === 0) {
      spread(g, zoom);
    } else {
      const count = g.items.length;
      L.marker(map.unproject([g.x, g.y], zoom), {
        icon: L.divIcon({ className: '', html: `<div class="room-group">${count}</div>`, iconSize: [30, 30] }),
        title: t('group', count), alt: t('groupAlt', count),
      })
        .on('click', () => map.fitBounds(
          L.latLngBounds(g.items.map(({ n }) => [n.lat, n.lng])),
          { padding: [90, 90], maxZoom: 20 },
        ))
        .addTo(roomsLayer);
    }
  }
}

// Rooms on one spot: a ring of dots around it, each with a thin line back to the real spot.
function spread(g, zoom) {
  const count = g.items.length;
  const centre = map.unproject([g.x, g.y], zoom);
  // far enough apart that neighbouring dots (7 px radius and a border) don't touch
  const ring = Math.max(16, 11 / Math.sin(Math.PI / count));
  L.circleMarker(centre, { radius: 3, stroke: false, fillColor: '#fff', fillOpacity: 0.9, interactive: false }).addTo(roomsLayer);
  g.items.forEach(({ room }, i) => {
    const angle = -Math.PI / 2 + (2 * Math.PI * i) / count;
    const at = map.unproject([g.x + ring * Math.cos(angle), g.y + ring * Math.sin(angle)], zoom);
    L.polyline([centre, at], { color: '#fff', weight: 1.5, opacity: 0.8, interactive: false }).addTo(roomsLayer);
    roomDot(room, at).addTo(roomsLayer);
  });
}
// The groups are worked out again for the new zoom when it ends. Until then they are hidden,
// so they don't slide to where the old groups were and then jump to the new ones.
map.on('zoomstart', () => map.getContainer().classList.add('zooming'));
map.on('zoomend', () => {
  drawRooms();
  map.getContainer().classList.remove('zooming');
});

function showMe() {
  if (!position) return;
  const ll = [position.lat, position.lng];
  if (!meMarker) {
    meMarker = L.marker(ll, { icon: meIcon, interactive: false, zIndexOffset: 1000 }).addTo(map);
    accuracyCircle = L.circle(ll, { radius: accuracy || 10, color: '#1A73E8', weight: 1, fillOpacity: 0.1, interactive: false }).addTo(map);
  } else {
    meMarker.setLatLng(ll);
    accuracyCircle.setLatLng(ll).setRadius(accuracy || 10);
  }
  const el = meMarker.getElement()?.querySelector('.me');
  if (el) {
    el.classList.toggle('heading', heading !== null);
    if (heading !== null) el.querySelector('.cone').style.transform = `rotate(${normalize(heading + mapBearing())}deg)`;
  }
}

// ------------------------------------------------------------ data

const LOADING = () => t('loading');

async function loadData() {
  setBanner(LOADING());
  names = await fetch('data/names.json').then((r) => (r.ok ? r.json() : {})).catch(() => ({}));
  setLanguage(tr.lang, false);
  const res = await fetch('data/campus.json');
  if (!res.ok) throw new Error(`campus.json: ${res.status}`);
  // The public layer (docs/security.md): the paths and the room numbers. The places, the
  // shelters, the siren plan and the room names come only with a school account (school.js).
  ({ graph, rooms: publicRooms } = loadCampus(await res.json()));
  places = [];
  alarm = null;
  rooms = withWords(mergePlaces(publicRooms, places));
  ui.sos.hidden = true;
  drawCampus();
  if (ui.banner.textContent === LOADING()) setBanner(null);
}

// ------------------------------------------------------------ school account

/** Adds what the account's level may see: names, places, shelters, the siren plan, photos. */
async function applySchoolLayer(level) {
  const layer = await loadSchoolLayer(level);
  names = layer.names;
  setLanguage(tr.lang, false);
  places = attachPlaces(graph, placesFromGeoJSON(layer.geo));
  alarm = layer.alarm;
  photos = layer.photos;
  const named = layer.rooms.filter((r) => graph.node(r.entrance));
  rooms = withWords(mergePlaces(named.length > 0 ? named : publicRooms, places));
  if (destination) destination = rooms.find((r) => r.key === destination.key) || destination;
  ui.sos.hidden = !rooms.some((r) => r.kind === 'shelter');
  drawCampus();
  renderResults();
}

function showAccount() {
  ui.account.hidden = !signInAvailable();
  document.body.classList.toggle('signed-in', account !== null);
  ui.manage.hidden = !(account && account.level >= 2);
  const label = account ? t('signOut', account.email) : t('signIn');
  ui.account.setAttribute('aria-label', label);
  ui.account.title = label;
}

ui.account.addEventListener('click', async () => {
  try {
    if (account) {
      await signOut();
    } else {
      await signIn();
    }
  } catch (e) {
    if (e?.code !== 'auth/popup-closed-by-user' && e?.code !== 'auth/cancelled-popup-request') {
      console.warn('sign-in failed', e);
      setBanner(t('signInFailed'), true);
    }
  }
});

function startAccountWatch() {
  showAccount();
  watchAccount(async (state) => {
    if (state?.error === 'notSchool') {
      setBanner(t('notSchool'), true);
      return;
    }
    const before = account;
    account = state;
    showAccount();
    if (account) {
      setBanner(t('signedIn', account.email));
      setTimeout(() => { if (ui.banner.textContent === t('signedIn', account?.email)) setBanner(null); }, 4000);
      try {
        await applySchoolLayer(account.level);
      } catch (e) {
        console.warn('school layer', e);
      }
    } else if (before) {
      location.reload();   // signing out: start again from the public layer, nothing kept
    }
  }).catch((e) => console.warn('sign-in is not available', e));
}

// ------------------------------------------------------------ search

let chip = null;   // the kind listed when nothing is typed, or null

function renderResults() {
  const text = ui.q.value;
  ui.clear.hidden = text === '';
  if (document.activeElement !== ui.q && text === '' && !chip) {
    ui.results.hidden = true;
    return;
  }
  ui.results.innerHTML = '';
  if (text === '') {
    const row = document.createElement('li');
    row.className = 'chips';
    for (const kind of CHIPS) {
      if (!rooms.some((r) => r.kind === kind)) continue;
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = kindLabel(kind);
      b.style.setProperty('--kind', KINDS[kind].color);
      b.setAttribute('aria-pressed', String(chip === kind));
      // pointerdown keeps the search box focused, so the list does not close under the finger
      b.addEventListener('pointerdown', (e) => e.preventDefault());
      b.addEventListener('click', () => { chip = chip === kind ? null : kind; renderResults(); });
      row.append(b);
    }
    ui.results.append(row);
    if (!chip) {
      ui.results.hidden = false;
      return;
    }
  }
  const found = (text === '' ? rooms.filter((r) => r.kind === chip)
    .sort((a, b) => roomTitle(a).localeCompare(roomTitle(b), tr.lang)) : searchRooms(rooms, text)).slice(0, 60);
  if (found.length === 0) {
    const li = document.createElement('li');
    li.className = 'empty';
    li.textContent = t('notFound');
    ui.results.append(li);
  }
  for (const room of found) {
    const li = document.createElement('li');
    li.setAttribute('role', 'option');
    const num = document.createElement('span');
    num.className = 'num';
    num.textContent = room.number;
    num.style.setProperty('--kind', kindOf(room).color);
    if (!room.number) num.classList.add('dot');
    const name = document.createElement('span');
    name.className = 'name';
    putName(name, room);
    const more = nm(room.sub) || (room.kind !== 'room' ? kindLabel(room.kind) : '');
    if (more) {
      const small = document.createElement('small');
      small.textContent = more;
      name.append(small);
    }
    li.append(num, name);
    li.addEventListener('click', () => choose(room));
    ui.results.append(li);
  }
  ui.results.hidden = false;
}

ui.q.addEventListener('input', renderResults);
ui.q.addEventListener('focus', renderResults);
ui.q.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    const first = searchRooms(rooms, ui.q.value)[0];
    if (first) choose(first);
  }
});
ui.q.addEventListener('blur', () => { chip = null; });
ui.clear.addEventListener('click', () => { ui.q.value = ''; renderResults(); ui.q.focus(); });
map.on('click', (e) => {
  chip = null;
  ui.results.hidden = true;
  ui.q.blur();
  if (SIM) onPosition({ coords: { latitude: e.latlng.lat, longitude: e.latlng.lng, accuracy: 5 }, timestamp: Date.now() }, true);
});

// ------------------------------------------------------------ choosing a room

// Under the name: the room number, who sits there and where it is in the building.
function destinationLine(room) {
  const parts = [];
  if (room.number) parts.push(t('room', room.number));
  else parts.push(kindLabel(room.kind));
  if (room.owner && room.owner !== room.name) parts.push(nm(room.owner));
  if (room.sub && !/^חדר(ים)?\s/.test(room.sub)) parts.push(nm(room.sub));
  return parts.join(' · ');
}

// Wheelchair access, a note for the way in, an "approximate spot" warning and the photo
// of the entrance, when the village places give them.
function showDetails(room) {
  const lines = [];
  if (room.acc === true) lines.push(t('accessible'));
  if (room.acc === false) lines.push(t('notAccessible'));
  if (room.note) lines.push(nm(room.note));
  if (room.approx) lines.push(t('approx'));
  ui.destInfo.textContent = lines.join(' · ');
  ui.destInfo.hidden = lines.length === 0;
  if (room.photo && photos[room.photo]) {
    ui.destPhoto.src = photos[room.photo];
    ui.destPhoto.alt = t('entrance', roomTitle(room));
    ui.destPhoto.hidden = false;
    ui.destPhoto.onload = measureSheet;
  } else {
    ui.destPhoto.hidden = true;
    ui.destPhoto.removeAttribute('src');
  }
}

function choose(room) {
  destination = room;
  ui.q.value = roomTitle(room);
  chip = null;
  ui.results.hidden = true;
  ui.q.blur();
  const n = graph.node(room.entrance);
  if (destMarker) destMarker.remove();
  destMarker = L.marker([n.lat, n.lng], { icon: destIcon, interactive: false, zIndexOffset: 500 }).addTo(map);
  drawRooms();   // takes the room's orange dot away and closes its label
  putName(ui.destName, room);
  ui.destSub.textContent = destinationLine(room);
  showDetails(room);
  ui.sheet.hidden = false;
  ui.sheet.classList.remove('collapsed');
  document.body.classList.add('has-sheet');
  nav = new Navigator(graph, room.entrance);
  const url = new URL(location.href);
  url.searchParams.set('to', room.key);
  history.replaceState(null, '', url);
  if (position) {
    nav.update(position);
    follow = true;
    render();
  } else {
    ui.guide.hidden = true;
    map.setView([n.lat, n.lng], 18);
  }
  updateButtons();
  updateMini();
  measureSheet();
}

function cancel() {
  destination = null;
  nav = null;
  if (destMarker) destMarker.remove();
  if (routeLine) routeLine.remove();
  destMarker = routeLine = null;
  ui.sheet.hidden = true;
  ui.sheet.classList.remove('collapsed');
  document.body.classList.remove('has-sheet');
  drawRooms();   // the room's orange dot comes back
  updateButtons();
  ui.q.value = '';
  ui.clear.hidden = true;
  setBanner(null);
  const url = new URL(location.href);
  url.searchParams.delete('to');
  history.replaceState(null, '', url);
}
// Ends the walk (or drops the chosen room) and closes the panel. The blue dot keeps showing.
ui.stop.addEventListener('click', cancel);

// The arrow-down button makes the panel a small bar with the next step, so more of the map
// shows; the walk goes on. Tapping the bar opens the panel again.
function setCollapsed(on) {
  ui.sheet.classList.toggle('collapsed', on);
  ui.collapse.setAttribute('aria-expanded', String(!on));
  ui.mini.setAttribute('aria-expanded', String(!on));
  updateMini();
  measureSheet();
}
ui.collapse.addEventListener('click', () => setCollapsed(true));
ui.mini.addEventListener('click', () => setCollapsed(false));

function updateMini() {
  const walking = nav && nav.state === 'walking';
  ui.miniText.textContent = walking && ui.instruction.textContent
    ? `${ui.instruction.textContent} · ${destination ? roomTitle(destination) : ''}`
    : (destination ? roomTitle(destination) : '');
  ui.miniArrow.hidden = !walking;
}

// "Start" until the location is on. Once a room is chosen there is always a way to drop it:
// "Finish navigation" while walking, "Cancel" before.
function updateButtons() {
  ui.start.hidden = watchId !== null;
  ui.stop.hidden = !destination;
  ui.stop.textContent = t(watchId !== null ? 'stop' : 'cancel');
}

function measureSheet() {
  document.body.style.setProperty('--sheet-h', `${ui.sheet.offsetHeight}px`);
}

// ------------------------------------------------------------ walking

const ACTIONS = {
  straight: (m) => t('straight', m),
  left: (m) => (m < 3 ? t('turnLeft') : t('left', m)),
  right: (m) => (m < 3 ? t('turnRight') : t('right', m)),
  back: (m) => (m < 3 ? t('turnBack') : t('back', m)),
  arrive: (m) => (m < 3 ? t('here') : t('ahead', m)),
};

function render() {
  if (!nav || !destination) return;
  const state = nav.state;
  if (state === 'off-campus') {
    setBanner(t('offCampus'));
  } else if (state === 'no-route') {
    setBanner(t('noRoute'), true);
  } else if (accuracy && accuracy > 30) {
    setBanner(t('inaccurate', Math.round(accuracy)));
  } else {
    setBanner(null);
  }

  if (routeLine) routeLine.remove();
  routeLine = null;
  if (nav.route && state !== 'off-campus') {
    const pts = [[position.lat, position.lng], ...nav.route.nodes.slice(nav.route.nextIndex(position)).map((n) => [n.lat, n.lng])];
    routeLine = L.polyline(pts, { color: '#2E7D32', weight: 7, opacity: 0.9, lineCap: 'round' }).addTo(map);
  }

  if (state === 'walking') {
    const left = nav.distanceLeft();
    const g = nav.guidance();
    ui.guide.hidden = false;
    updateButtons();
    ui.instruction.textContent = ACTIONS[g.action](roundedMetres(g.metres));
    ui.left.textContent = t('remaining', roundedMetres(left), minutes(left));
    updateArrow();
    if (follow) followWalk();
  } else {
    ui.guide.hidden = true;
  }

  if (state === 'arrived') {
    putName(ui.arrivedName, destination);
    if (!ui.arrived.open) ui.arrived.showModal();
  }
  updateMini();
  measureSheet();
}

// The parts of the screen that the search bar at the top and the panel at the bottom cover.
function coveredEdges() {
  const map0 = map.getContainer().getBoundingClientRect();
  const top = Math.max(0, ui.top.getBoundingClientRect().bottom - map0.top);
  const bottom = ui.sheet.hidden ? 0 : Math.max(0, map0.bottom - ui.sheet.getBoundingClientRect().top);
  return { top, bottom };
}
const EDGE = 24;   // space kept around the route, in pixels
const SIDE = 64;   // the round buttons on the side

// When navigation starts the whole route is fitted between the search bar and the panel.
// After that the map stays put while the blue dot is well inside the screen, and moves to
// it when it gets near an edge. Heading up turns the map around its centre, so there the
// route is fitted around the dot and the map keeps the dot in the middle.
function followWalk() {
  if (!routeLine || !position) return;
  const here = L.latLng(position.lat, position.lng);
  const { top, bottom } = coveredEdges();
  if (fittedNav !== nav) {
    fittedNav = nav;
    const bounds = routeLine.getBounds();
    if (headingUp) {
      // the route and its mirror image around the dot: fitting that keeps the dot centred
      for (const ll of routeLine.getLatLngs()) bounds.extend([2 * here.lat - ll.lat, 2 * here.lng - ll.lng]);
      const v = Math.max(top, bottom) + EDGE;
      map.fitBounds(bounds, { padding: [SIDE, v], maxZoom: 19 });
    } else {
      map.fitBounds(bounds, {
        paddingTopLeft: [SIDE, top + EDGE], paddingBottomRight: [SIDE, bottom + EDGE], maxZoom: 19,
      });
    }
    return;
  }
  if (headingUp) {
    map.panTo(here, { animate: true });
    return;
  }
  const p = map.latLngToContainerPoint(here);
  const size = map.getSize();
  const margin = 40;
  if (p.x < margin || p.x > size.x - margin || p.y < top + margin || p.y > size.y - bottom - margin) {
    map.panTo(here, { animate: true });
  }
}

function updateArrow() {
  if (!nav || nav.state !== 'walking') return;
  const target = nav.targetBearing();
  if (target === null) return;
  // with a compass: relative to where the phone points; without: relative to north (the map)
  const angle = heading === null ? target : difference(heading, target);
  ui.arrow.style.transform = `rotate(${angle}deg)`;
  ui.miniArrow.style.transform = `rotate(${angle}deg)`;
  ui.miniArrow.classList.toggle('no-heading', heading === null);
  ui.arrow.classList.toggle('no-heading', heading === null);
  ui.hint.hidden = heading !== null;
  if (!ui.hint.hidden) measureSheet();
}

function setBanner(text, error = false) {
  ui.banner.hidden = !text;
  ui.banner.textContent = text || '';
  ui.banner.classList.toggle('error', error);
}

ui.arrivedOk.addEventListener('click', () => { ui.arrived.close(); cancel(); });

// ------------------------------------------------------------ location

function onPosition(pos, manual = false) {
  const c = pos.coords;
  const p = manual
    ? { lat: c.latitude, lng: c.longitude }
    : smoother.add(c.latitude, c.longitude, c.accuracy, pos.timestamp);
  accuracy = c.accuracy;
  if (!p) {
    setBanner(t('waiting', Math.round(c.accuracy)));
    return;
  }
  position = p;
  showMe();
  if (wantNearestShelter) goToNearestShelter();
  if (nav) {
    nav.update(position);
    render();
  } else {
    setBanner(null);
  }
}

function onPositionError(err) {
  const text = err.code === err.PERMISSION_DENIED
    ? t('noPermission')
    : t('noFix');
  setBanner(text, true);
  stopWatching();
}

function startWatching() {
  if (SIM) {
    setBanner(t('simMode'));
    return;
  }
  if (!('geolocation' in navigator)) {
    setBanner(t('noGeolocation'), true);
    return;
  }
  if (watchId !== null) return;
  watchId = navigator.geolocation.watchPosition(onPosition, onPositionError,
    { enableHighAccuracy: true, maximumAge: 1000, timeout: 20000 });
  updateButtons();
}

function stopWatching() {
  if (watchId !== null) navigator.geolocation.clearWatch(watchId);
  watchId = null;
  updateButtons();
}

ui.start.addEventListener('click', () => {
  follow = true;
  fittedNav = null;   // show the whole route again
  startWatching();
  startCompass();
  if (nav && position) render();
});
ui.locate.addEventListener('click', () => {
  follow = true;
  if (position) map.setView([position.lat, position.lng], Math.max(map.getZoom(), 18));
  startWatching();
  startCompass();
});

// ------------------------------------------------------------ compass

const needsCompassPermission = typeof DeviceOrientationEvent !== 'undefined'
  && typeof DeviceOrientationEvent.requestPermission === 'function';
let compassOn = false;

function onOrientation(e) {
  let h = null;
  if (typeof e.webkitCompassHeading === 'number') {
    h = e.webkitCompassHeading;                        // iPhone: already from north
  } else if (e.absolute && typeof e.alpha === 'number') {
    h = 360 - e.alpha;                                 // Android: alpha is counter-clockwise
  }
  if (h === null) return;
  const screenAngle = (screen.orientation && screen.orientation.angle) || 0;
  h = normalize(h + screenAngle);
  // light smoothing on the circle, so the arrow does not shake
  heading = heading === null ? h : normalize(heading + 0.3 * difference(heading, h));
  updateArrow();
  applyBearing();
  showMe();
}

async function startCompass() {
  if (compassOn || typeof DeviceOrientationEvent === 'undefined') return;
  if (needsCompassPermission) {
    try {
      if (await DeviceOrientationEvent.requestPermission() !== 'granted') {
        ui.compass.hidden = false;
        return;
      }
    } catch {
      ui.compass.hidden = false;   // must come from a tap: offer the button
      return;
    }
  }
  compassOn = true;
  ui.compass.hidden = true;
  if ('ondeviceorientationabsolute' in window) {
    window.addEventListener('deviceorientationabsolute', onOrientation);
  } else {
    window.addEventListener('deviceorientation', onOrientation);
  }
}
ui.compass.addEventListener('click', startCompass);

// ------------------------------------------------------------ siren: to the shelter

// The red button: the nearest shelter on foot from where you are, or, for a student, the
// first stop and the shelter of their class from the school's plan (data/alarm.json).
// The class is remembered on the phone.
const CLASS_KEY = 'aloney-nav-class';
let wantNearestShelter = false;

function goToNearestShelter() {
  wantNearestShelter = false;
  const best = position && nearestShelter(graph, rooms, position);
  if (!best) return;
  if (ui.alarm.open) ui.alarm.close();
  choose(best.shelter);
  startWatching();
  startCompass();
}

function alarmButton(text, onClick, className = '') {
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = text;
  if (className) b.className = className;
  b.addEventListener('click', onClick);
  return b;
}

function goTo(place) {
  ui.alarm.close();
  choose(place);
  startWatching();
  startCompass();
}

function showAlarm(className) {
  const body = ui.alarmBody;
  body.innerHTML = '';
  if (className === undefined) {
    try { className = localStorage.getItem(CLASS_KEY) || null; } catch { className = null; }
  }
  const nearest = alarmButton(t('nearestShelter'), () => {
    if (position) goToNearestShelter();
    else {
      wantNearestShelter = true;
      nearest.textContent = t('findingYou');
      nearest.disabled = true;
      startWatching();
    }
  }, 'sos-go');
  const plan = className && alarm ? alarmPlan(alarm, rooms, className) : null;
  if (plan && (plan.first || plan.shelter)) {
    const h = document.createElement('p');
    h.className = 'sub';
    h.textContent = t('planFor', bothNames(nm(className), hebrewOf(className)));
    const steps = document.createElement('ol');
    steps.className = 'steps';
    for (const [label, place] of [[t('firstStop'), plan.first], [t('shelter'), plan.shelter]]) {
      if (!place) continue;
      const li = document.createElement('li');
      const text = document.createElement('span');
      withHebrew(text, `${label}: ${roomTitle(place)}`, hebrewOf(place.name));
      li.append(text, alarmButton(t('route'), () => goTo(place), 'primary small'));
      steps.append(li);
    }
    body.append(h, steps, alarmButton(t('otherClass'), () => showAlarm(null)), nearest);
  } else {
    body.append(nearest);
    const classes = alarm ? alarmClasses(alarm) : [];
    if (classes.length) {
      const h = document.createElement('p');
      h.className = 'sub';
      h.textContent = t('whichClass');
      const grid = document.createElement('div');
      grid.className = 'class-grid';
      for (const c of classes) {
        const b = alarmButton(nm(c), () => {
          try { localStorage.setItem(CLASS_KEY, c); } catch { /* private browsing */ }
          showAlarm(c);
        });
        const he = hebrewOf(c);
        if (he) b.append(hebrewSpan(he));
        grid.append(b);
      }
      body.append(h, grid);
    }
    const all = document.createElement('details');
    const summary = document.createElement('summary');
    summary.textContent = t('allShelters');
    all.append(summary);
    for (const s of rooms.filter((r) => r.kind === 'shelter')) {
      all.append(withHebrew(alarmButton('', () => goTo(s), 'list'), roomTitle(s), hebrewOf(s.name)));
    }
    body.append(all);
  }
  if (!ui.alarm.open) ui.alarm.showModal();
}
ui.sos.addEventListener('click', () => showAlarm());
ui.alarmClose.addEventListener('click', () => { wantNearestShelter = false; ui.alarm.close(); });

// ------------------------------------------------------------ sharing

ui.share.addEventListener('click', async () => {
  const url = location.href;
  const title = destination
    ? t('shareTitle', bothNames(roomTitle(destination), hebrewOf(destination.name)))
    : document.title;
  try {
    if (navigator.share) await navigator.share({ title, url });
    else {
      await navigator.clipboard.writeText(url);
      setBanner(t('copied'));
    }
  } catch { /* the user closed the share sheet */ }
});

// ------------------------------------------------------------ language switch

// Puts every text on the page in the chosen language and turns the page right-to-left for
// Hebrew and Arabic, left-to-right for the others. The map, the route and the chosen place stay.
function setLanguage(lang, remember = true) {
  tr = translator(lang, names);
  document.documentElement.lang = tr.lang;
  document.documentElement.dir = tr.dir;
  document.title = t('title');
  document.querySelector('meta[name="description"]')?.setAttribute('content', t('description'));
  for (const el of document.querySelectorAll('[data-i18n]')) el.textContent = t(el.dataset.i18n);
  for (const el of document.querySelectorAll('[data-i18n-label]')) {
    el.setAttribute('aria-label', t(el.dataset.i18nLabel));
    if (el.hasAttribute('title')) el.title = t(el.dataset.i18nLabel);
  }
  for (const el of document.querySelectorAll('[data-i18n-placeholder]')) el.placeholder = t(el.dataset.i18nPlaceholder);
  ui.langSelect.value = tr.lang;
  if (ui.account) showAccount();
  ui.langCode.textContent = LANG_CODES[tr.lang];
  for (const r of rooms) r.local = searchWords(r);
  // the texts that depend on the state: the photo credit, the buttons, the chosen place, the walk
  villagePhoto.options.attribution = t('photoCredit');
  setBasemap(basemap);
  if (canRotate) setHeadingUp(headingUp, false);
  updateButtons();
  if (destination) {
    putName(ui.destName, destination);
    ui.destSub.textContent = destinationLine(destination);
    showDetails(destination);
    if (document.activeElement !== ui.q) ui.q.value = roomTitle(destination);
    if (position) render();
    updateMini();
  }
  drawRooms();
  if (!ui.results.hidden) renderResults();
  if (ui.alarm.open) showAlarm();
  const url = new URL(location.href);
  if (tr.lang === 'he') url.searchParams.delete('lang');
  else url.searchParams.set('lang', tr.lang);
  history.replaceState(null, '', url);
  if (remember) {
    try { localStorage.setItem(LANG_KEY, tr.lang); } catch { /* private browsing */ }
  }
}

// The name and description in the chosen language, so typing in the page's language finds places.
function searchWords(room) {
  if (tr.lang === 'he') return '';
  return [room.name, room.owner, room.sub].filter(Boolean).map(nm).join(' ');
}
const withWords = (list) => list.map((r) => ({ ...r, local: searchWords(r) }));

ui.langSelect.addEventListener('change', () => setLanguage(ui.langSelect.value));

// ------------------------------------------------------------ start

if (canRotate) {
  ui.orient.hidden = false;
  ui.orient.addEventListener('click', () => setHeadingUp(!headingUp));
  let savedOrientation = null;
  try { savedOrientation = localStorage.getItem(ORIENT_KEY); } catch { /* private browsing */ }
  if (savedOrientation === 'heading') setHeadingUp(true);
}

loadData().then(() => {
  const to = params.get('to');
  const room = to && (rooms.find((r) => r.key === to) || rooms.find((r) => r.name === to));
  if (room) choose(room);
  if (SIM) startWatching();
  startAccountWatch();
}).catch((e) => {
  console.error(e);
  setBanner(t('loadFailed'), true);
});
