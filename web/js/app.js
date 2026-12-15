/**
 * The web page: map, search, route and arrow. The navigation logic itself is in nav.js.
 *
 * Positions come from the browser (navigator.geolocation), the heading from the compass
 * (deviceorientation events: iPhone asks permission on a tap, Android does not).
 * Add ?to=<room number> to the address to open the page with a room already chosen
 * (for QR codes), ?view=satellite to open on the satellite photos, and ?sim=1 to set "your position" by tapping the map (for testing
 * at a desk).
 *
 * Written with Claude (AI).
 */
import {
  loadCampus, roomsFromFirestore, searchRooms, Navigator, LocationSmoother,
  roundedMetres, minutes, difference, normalize, groupNearby,
} from './nav.js';

const FIRESTORE_ROOMS =
  'https://firestore.googleapis.com/v1/projects/aloney-navigation/databases/(default)/documents/rooms?pageSize=300';
const CAMPUS_CENTER = [32.5110, 35.0040];
const params = new URLSearchParams(location.search);
const SIM = params.has('sim');

const $ = (id) => document.getElementById(id);
const ui = {
  q: $('q'), clear: $('clear'), results: $('results'), banner: $('banner'), locate: $('locate'),
  sheet: $('sheet'), destName: $('dest-name'), destSub: $('dest-sub'), collapse: $('collapse'),
  mini: $('mini'), miniArrow: $('mini-arrow'), miniText: $('mini-text'),
  guide: $('guide'), arrow: $('arrow'), instruction: $('instruction'), left: $('left'),
  start: $('start'), stop: $('stop'), hint: $('hint'), compass: $('compass'), share: $('share'), layers: $('layers'), orient: $('orient'),
  arrived: $('arrived'), arrivedName: $('arrived-name'), arrivedOk: $('arrived-ok'),
};

let graph = null;
let rooms = [];
let destination = null;      // the chosen room
let nav = null;              // Navigator while walking
let position = null;         // smoothed {lat, lng}
let accuracy = null;
let heading = null;          // degrees from north, or null without a compass
let watchId = null;
let follow = true;           // keep the map on the user while walking
const smoother = new LocationSmoother();

// ------------------------------------------------------------ map

// rotate: true needs leaflet-rotate (index.html). Without it the map just stays north-up.
const map = L.map('map', {
  zoomControl: false, attributionControl: true,
  rotate: true, bearing: 0, rotateControl: false, touchRotate: false, shiftKeyRotate: false, pitchDrag: false,
})
  .setView(CAMPUS_CENTER, 17);
// Two backgrounds, switched by the layers button: the street map (OpenStreetMap) and
// satellite photos (Esri World Imagery, free with the credit line below). The choice is
// remembered on the phone. Esri's photos are kept at zoom 18 and enlarged beyond it,
// because some places have no sharper photos and would show an empty tile.
const BASEMAPS = {
  map: L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 20, maxNativeZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
  }),
  satellite: L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
    maxZoom: 20, maxNativeZoom: 18,
    attribution: 'Tiles &copy; Esri &mdash; Source: Esri, Maxar, Earthstar Geographics, and the GIS User Community',
  }),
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
  ui.layers.setAttribute('aria-label', toSatellite ? 'תצלום לוויין' : 'מפה רגילה');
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

function setHeadingUp(on) {
  headingUp = on && canRotate;
  document.body.classList.toggle('heading-up', headingUp);
  const label = headingUp ? 'צפון למעלה' : 'המפה מסתובבת לפי הכיוון שלי';
  ui.orient.setAttribute('aria-label', label);
  ui.orient.title = label;
  ui.orient.setAttribute('aria-pressed', String(headingUp));
  if (headingUp) {
    startCompass();   // the iPhone asks permission here, on the tap
    follow = true;
    if (position) map.panTo([position.lat, position.lng]);
  }
  applyBearing();
  showMe();
  try { localStorage.setItem(ORIENT_KEY, headingUp ? 'heading' : 'north'); } catch { /* private browsing */ }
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

// Same order as the panel: the name, then the room number.
const roomLabel = (room) => (room.name ? `${room.name} · חדר ${room.number}` : `חדר ${room.number}`);

// Rooms closer together than this on the screen become one dot with a count; tapping it
// zooms in until they come apart. Fully zoomed in, every room has its own dot.
const groupRadius = (zoom) => (zoom < 19 ? 20 : zoom < 20 ? 12 : 0);

function drawRooms() {
  roomsLayer.clearLayers();
  if (!graph) return;
  const zoom = map.getZoom();
  const points = [];
  for (const room of rooms) {
    const n = graph.node(room.entrance);
    if (!n) continue;
    if (destination && room.number === destination.number) continue;   // the pin shows it
    const p = map.project([n.lat, n.lng], zoom);
    points.push({ x: p.x, y: p.y, item: { room, n } });
  }
  for (const g of groupNearby(points, groupRadius(zoom))) {
    if (g.items.length === 1) {
      const { room, n } = g.items[0];
      L.circleMarker([n.lat, n.lng], { radius: 7, color: '#fff', weight: 2, fillColor: '#F57C00', fillOpacity: 1 })
        .bindTooltip(roomLabel(room), { direction: 'top', className: 'room-label' })
        .on('click', () => choose(room))
        .addTo(roomsLayer);
    } else {
      const count = g.items.length;
      L.marker(map.unproject([g.x, g.y], zoom), {
        icon: L.divIcon({ className: '', html: `<div class="room-group">${count}</div>`, iconSize: [30, 30] }),
        title: `${count} חדרים. הקישו כדי להתקרב`, alt: `${count} חדרים`,
      })
        .on('click', () => map.fitBounds(
          L.latLngBounds(g.items.map(({ n }) => [n.lat, n.lng])),
          { padding: [90, 90], maxZoom: 20 },
        ))
        .addTo(roomsLayer);
    }
  }
}
map.on('zoomend', drawRooms);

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

const LOADING = 'טוען את מפת הכפר…';

async function loadData() {
  setBanner(LOADING);
  const res = await fetch('data/campus.json');
  if (!res.ok) throw new Error(`campus.json: ${res.status}`);
  ({ graph, rooms } = loadCampus(await res.json()));
  drawCampus();
  if (ui.banner.textContent === LOADING) setBanner(null);
  // newer room names from the database, if it answers (staff edit them in the Android app)
  try {
    const answer = await fetch(FIRESTORE_ROOMS).then((r) => (r.ok ? r.json() : Promise.reject(r.status)));
    const live = roomsFromFirestore(answer).filter((r) => graph.node(r.entrance));
    if (live.length > 0) {
      rooms = live;
      drawRooms();
    }
  } catch (e) {
    console.info('Rooms from the database are not available, using the saved list.', e);
  }
}

// ------------------------------------------------------------ search

function renderResults() {
  const text = ui.q.value;
  ui.clear.hidden = text === '';
  if (document.activeElement !== ui.q && text === '') {
    ui.results.hidden = true;
    return;
  }
  const found = searchRooms(rooms, text).slice(0, 40);
  ui.results.innerHTML = '';
  if (found.length === 0) {
    const li = document.createElement('li');
    li.className = 'empty';
    li.textContent = 'לא נמצא חדר כזה. נסו שם אחר או מספר.';
    ui.results.append(li);
  }
  for (const room of found) {
    const li = document.createElement('li');
    li.setAttribute('role', 'option');
    const num = document.createElement('span');
    num.className = 'num';
    num.textContent = room.number;
    const name = document.createElement('span');
    name.textContent = room.name || 'חדר ' + room.number;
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
ui.clear.addEventListener('click', () => { ui.q.value = ''; renderResults(); ui.q.focus(); });
map.on('click', (e) => {
  ui.results.hidden = true;
  ui.q.blur();
  if (SIM) onPosition({ coords: { latitude: e.latlng.lat, longitude: e.latlng.lng, accuracy: 5 }, timestamp: Date.now() }, true);
});

// ------------------------------------------------------------ choosing a room

function choose(room) {
  destination = room;
  ui.q.value = room.name || room.number;
  ui.results.hidden = true;
  ui.q.blur();
  const n = graph.node(room.entrance);
  if (destMarker) destMarker.remove();
  destMarker = L.marker([n.lat, n.lng], { icon: destIcon, interactive: false, zIndexOffset: 500 }).addTo(map);
  drawRooms();   // takes the room's orange dot away and closes its label
  ui.destName.textContent = room.name || 'חדר ' + room.number;
  ui.destSub.textContent = room.owner && room.owner !== room.name ? `חדר ${room.number} · ${room.owner}` : `חדר ${room.number}`;
  ui.sheet.hidden = false;
  ui.sheet.classList.remove('collapsed');
  document.body.classList.add('has-sheet');
  nav = new Navigator(graph, room.entrance);
  const url = new URL(location.href);
  url.searchParams.set('to', room.number);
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
    ? `${ui.instruction.textContent} · ${ui.destName.textContent}`
    : ui.destName.textContent;
  ui.miniArrow.hidden = !walking;
}

// "Start" until the location is on. Once a room is chosen there is always a way to drop it:
// "Finish navigation" while walking, "Cancel" before.
function updateButtons() {
  ui.start.hidden = watchId !== null;
  ui.stop.hidden = !destination;
  ui.stop.textContent = watchId !== null ? 'סיום ניווט' : 'ביטול';
}

function measureSheet() {
  document.body.style.setProperty('--sheet-h', `${ui.sheet.offsetHeight}px`);
}

// ------------------------------------------------------------ walking

const ACTIONS = {
  straight: (m) => `המשיכו ישר ${m} מ'`,
  left: (m) => (m < 3 ? 'פנו שמאלה' : `פנו שמאלה בעוד ${m} מ'`),
  right: (m) => (m < 3 ? 'פנו ימינה' : `פנו ימינה בעוד ${m} מ'`),
  back: (m) => (m < 3 ? 'הסתובבו' : `הסתובבו בעוד ${m} מ'`),
  arrive: (m) => (m < 3 ? 'הגעתם, היעד כאן' : `היעד לפניכם, עוד ${m} מ'`),
};

function render() {
  if (!nav || !destination) return;
  const state = nav.state;
  if (state === 'off-campus') {
    setBanner('נראה שאתם מחוץ לכפר. הניווט יתחיל כשתגיעו לשבילים של הכפר.');
  } else if (state === 'no-route') {
    setBanner('לא מצאנו מסלול מהמקום הזה. נסו להתקרב לשביל.', true);
  } else if (accuracy && accuracy > 30) {
    setBanner(`המיקום עוד לא מדויק (±${Math.round(accuracy)} מ'). כדאי לעמוד רגע בשטח פתוח.`);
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
    ui.left.textContent = `נשארו ${roundedMetres(left)} מ' · כ-${minutes(left)} דק' הליכה`;
    updateArrow();
    if (follow && watchId !== null) map.panTo([position.lat, position.lng], { animate: true });
    else if (follow && routeLine) map.fitBounds(routeLine.getBounds(), { padding: [60, 60], maxZoom: 19 });
  } else {
    ui.guide.hidden = true;
  }

  if (state === 'arrived') {
    ui.arrivedName.textContent = ui.destName.textContent;
    if (!ui.arrived.open) ui.arrived.showModal();
  }
  updateMini();
  measureSheet();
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
    setBanner(`מחכים למיקום מדויק יותר (±${Math.round(c.accuracy)} מ')…`);
    return;
  }
  position = p;
  showMe();
  if (nav) {
    nav.update(position);
    render();
  } else {
    setBanner(null);
  }
}

function onPositionError(err) {
  const text = err.code === err.PERMISSION_DENIED
    ? 'אין הרשאה למיקום. אפשרו גישה למיקום בהגדרות הדפדפן ונסו שוב. אפשר גם להיעזר במפה בלי מיקום.'
    : 'לא מצליחים לקבל מיקום כרגע. בדקו שהמיקום (GPS) פועל בטלפון.';
  setBanner(text, true);
  stopWatching();
}

function startWatching() {
  if (SIM) {
    setBanner('מצב בדיקה: הקישו על המפה כדי לקבוע איפה אתם.');
    return;
  }
  if (!('geolocation' in navigator)) {
    setBanner('הדפדפן הזה לא נותן מיקום.', true);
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
  startWatching();
  startCompass();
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

// ------------------------------------------------------------ sharing

ui.share.addEventListener('click', async () => {
  const url = location.href;
  const title = `ניווט אל ${ui.destName.textContent}`;
  try {
    if (navigator.share) await navigator.share({ title, url });
    else {
      await navigator.clipboard.writeText(url);
      setBanner('הקישור הועתק.');
    }
  } catch { /* the user closed the share sheet */ }
});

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
  const room = to && rooms.find((r) => r.number === to);
  if (room) choose(room);
  if (SIM) startWatching();
}).catch((e) => {
  console.error(e);
  setBanner('לא הצלחנו לטעון את מפת הכפר. בדקו את החיבור ונסו לרענן.', true);
});
