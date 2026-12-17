// The access levels of the web page (docs/security.md): the same rule as firestore.rules.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { levelOf, toFeature } from '../js/school.js';
import { placesFromGeoJSON } from '../js/nav.js';

test('levels follow the role claim, for school accounts only', () => {
  assert.equal(levelOf('s@a-y.org.il', {}), 1);
  assert.equal(levelOf('S@A-Y.ORG.IL', {}), 1);
  assert.equal(levelOf('t@a-y.org.il', { role: 'teacher' }), 2);
  assert.equal(levelOf('t@a-y.org.il', { staff: true }), 2);
  assert.equal(levelOf('m@a-y.org.il', { role: 'management' }), 3);
  assert.equal(levelOf('a@a-y.org.il', { role: 'admin' }), 4);
  assert.equal(levelOf('x@gmail.com', { role: 'admin' }), 0);
  assert.equal(levelOf('x@a-y.org.il.evil.com', {}), 0);
  assert.equal(levelOf(null, {}), 0);
  assert.equal(levelOf('t@a-y.org.il', { role: 'Admin', staff: 'true' }), 1);
});

test('a place from Firestore reads like one from the old places file', () => {
  const [p] = placesFromGeoJSON({ features: [toFeature({
    name: 'חדר אוכל', sub: 'ליד המועדון', kind: 'service', keywords: 'אוכל', lat: 1, lng: 2,
    accessible: true, approximate: true, photo: 'x.jpg',
  })] });
  assert.equal(p.name, 'חדר אוכל');
  assert.equal(p.kind, 'service');
  assert.equal(p.keywords, 'אוכל');
  assert.equal(p.lat, 1);
  assert.equal(p.lng, 2);
  assert.equal(p.acc, true);
  assert.equal(p.approx, true);
  const [s] = placesFromGeoJSON({ features: [toFeature({ name: 'מקלט', lat: 1, lng: 2 }, 'shelter')] });
  assert.equal(s.kind, 'shelter');
});
