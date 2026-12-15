// Tests for web/js/nav.js. Run from the repo root:  node --test web/tests/*.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  distance, bearing, project, difference, CampusGraph, Route, guidance, classify,
  searchRooms, normalizeQuery, compareNumbers, roundedMetres, minutes, LocationSmoother,
  Navigator, loadCampus, roomsFromFirestore, groupNearby, START,
} from '../js/nav.js';

const json = JSON.parse(readFileSync(new URL('../data/campus.json', import.meta.url), 'utf8'));

// A small square campus around the village: 1 —— 2
//                                            |     |
//                                            4 —— 3   and a dead end 3 — 5
const LAT = 32.511;
const LNG = 35.003;
const dLat = 50 / 111195;          // about 50 m north
const dLng = 50 / (111195 * Math.cos(LAT * Math.PI / 180));
const square = [
  { id: 1, lat: LAT + dLat, lng: LNG },
  { id: 2, lat: LAT + dLat, lng: LNG + dLng },
  { id: 3, lat: LAT, lng: LNG + dLng },
  { id: 4, lat: LAT, lng: LNG },
  { id: 5, lat: LAT - dLat, lng: LNG + dLng },
];
const squareEdges = [
  { from: 1, to: 2 }, { from: 2, to: 3 }, { from: 3, to: 4 }, { from: 4, to: 1 }, { from: 3, to: 5 },
];
const graph = new CampusGraph(square, squareEdges);

test('distance and bearing match the flat-campus formulas', () => {
  assert.ok(Math.abs(distance(square[3], square[0]) - 50) < 0.1);
  assert.ok(Math.abs(bearing(square[3], square[0]) - 0) < 0.01);       // north
  assert.ok(Math.abs(bearing(square[3], square[2]) - 90) < 0.01);      // east
  assert.equal(difference(350, 10), 20);
  assert.equal(difference(10, 350), -20);
});

test('project clamps to the segment', () => {
  const p = { lat: LAT + 2 * dLat, lng: LNG };
  const pr = project(p, square[3], square[0]);
  assert.equal(pr.t, 1);
  assert.ok(Math.abs(pr.distance - 50) < 0.1);
});

test('Dijkstra finds the shortest way and null when cut off', () => {
  const r = graph.findPath(1, 5);
  assert.deepEqual(r.nodes.map((n) => n.id), [1, 2, 3, 5]);
  assert.ok(Math.abs(r.length - 150) < 0.5);
  const cut = new CampusGraph(square, [{ from: 1, to: 2 }]);
  assert.equal(cut.findPath(1, 5), null);
  assert.equal(graph.findPath(1, 99), null);
});

test('a route from a position starts at the snapped point and does not walk back', () => {
  // standing on edge 4–1, 10 m from 4: going to 3 should go via 4, not via 1
  const p = { lat: LAT + dLat / 5, lng: LNG + dLng / 50 };
  const r = graph.routeFrom(p, 3);
  assert.equal(r.nodes[0].id, START);
  assert.deepEqual(r.nodes.slice(1).map((n) => n.id), [4, 3]);
  assert.ok(Math.abs(r.length - 60) < 1);
  assert.ok(r.distanceFrom(p) < 1);
});

test('guidance skips straight nodes and names the turn', () => {
  const r = graph.findPath(4, 2);      // 4 → 1 north, then right to 2 (or 4 → 3 east then left)
  const g = guidance(r, square[3]);
  assert.ok(g.action === 'right' || g.action === 'left');
  assert.ok(Math.abs(g.metres - 50) < 0.5);
  assert.equal(classify(10), 'straight');
  assert.equal(classify(-90), 'left');
  assert.equal(classify(170), 'back');
  const last = guidance(r, r.nodes[1]);
  assert.equal(last.action, 'arrive');
});

test('search ranks like RoomSearch', () => {
  const rooms = [
    { number: '42', name: 'מעבדה', owner: '' },
    { number: '4', name: 'חדר מחשבים', owner: '' },
    { number: '14', name: 'ספרייה', owner: 'יועצת' },
    { number: 'ש36', name: 'שירותים', owner: '' },
  ];
  assert.deepEqual(searchRooms(rooms, 'חדר 4').map((r) => r.number), ['4', '42', '14']);
  assert.deepEqual(searchRooms(rooms, 'יועצת').map((r) => r.number), ['14']);
  assert.deepEqual(searchRooms(rooms, '').map((r) => r.number), ['4', '14', '42', 'ש36']);
  assert.equal(normalizeQuery('  חדר   ״א״ '), '"א"');
  assert.ok(compareNumbers('9', '10') < 0);
});

test('walking numbers', () => {
  assert.equal(roundedMetres(13.4), 13);
  assert.equal(roundedMetres(47), 45);
  assert.equal(roundedMetres(237), 240);
  assert.equal(minutes(10), 1);
  assert.equal(minutes(161), 3);
});

test('the smoother ignores bad fixes and moves towards good ones', () => {
  const s = new LocationSmoother();
  assert.equal(s.add(LAT, LNG, 80, 0), null);
  assert.deepEqual(s.add(LAT, LNG, 5, 0), { lat: LAT, lng: LNG });
  const p = s.add(LAT + dLat, LNG, 5, 10_000);
  assert.ok(p.lat > LAT && p.lat < LAT + dLat);
});

test('the navigator plans, recalculates when off the route, and arrives', () => {
  const nav = new Navigator(graph, 5);
  assert.equal(nav.update(square[0]), 'walking');
  assert.deepEqual(nav.route.nodes.map((n) => n.id), [1, 2, 3, 5]);
  // walk down the west side instead (off the route by 50 m), twice
  nav.update(square[3]);
  assert.equal(nav.recalculations, 0);
  nav.update(square[3]);
  assert.equal(nav.recalculations, 1);
  // standing on node 4 itself: the route starts there (as START or as 4) and goes 3, 5
  assert.deepEqual(nav.route.nodes.slice(-2).map((n) => n.id), [3, 5]);
  assert.ok(Math.abs(nav.route.length - 100) < 0.5);
  nav.update(square[4]);
  assert.equal(nav.update(square[4]), 'arrived');
  const far = new Navigator(graph, 5);
  assert.equal(far.update({ lat: LAT + 0.01, lng: LNG }), 'off-campus');
});

test('the real campus: connected, and every room can be reached', () => {
  const { graph: real, rooms } = loadCampus(json);
  assert.ok(real.nodes.size > 100);
  assert.ok(real.isConnected(), 'every node should be reachable');
  const anyEntrance = rooms[0].entrance;
  for (const room of rooms) {
    assert.ok(real.node(room.entrance), `room ${room.number} has entrance ${room.entrance}`);
    assert.ok(real.findPath(anyEntrance, room.entrance), `route to room ${room.number}`);
  }
});

test('rooms from a Firestore answer', () => {
  const answer = { documents: [
    { name: 'projects/p/databases/(default)/documents/rooms/10-11',
      fields: { name: { stringValue: 'שירותים' }, owner: { nullValue: null },
        entranceNodeId: { integerValue: '10' } } },
    { name: 'projects/p/databases/(default)/documents/rooms/x',
      fields: { name: { stringValue: 'בלי כניסה' }, entranceNodeId: { nullValue: null } } },
  ] };
  assert.deepEqual(roomsFromFirestore(answer), [{ number: '10-11', name: 'שירותים', owner: '', entrance: 10 }]);
});

test('groupNearby joins points that would overlap and keeps far ones apart', () => {
  const groups = groupNearby([
    { x: 0, y: 0, item: 'a' }, { x: 10, y: 0, item: 'b' }, { x: 100, y: 0, item: 'c' },
  ], 24);
  assert.equal(groups.length, 2);
  assert.deepEqual(groups[0].items, ['a', 'b']);
  assert.equal(groups[0].x, 5);
  assert.deepEqual(groups[1].items, ['c']);
  assert.deepEqual(groupNearby([], 24), []);
});
