// The management page's small rules (web/js/admin-model.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normEmail, validEmail, editableLevels, canEditPlace, byRoomNumber, coordinate, changed, LAT_RANGE } from '../js/admin-model.js';

test('emails on the roles list: school accounts only, in lower case', () => {
  assert.equal(normEmail('  Noam.Lessner@A-Y.org.il '), 'noam.lessner@a-y.org.il');
  assert.ok(validEmail('t@a-y.org.il'));
  assert.ok(validEmail('T@A-Y.ORG.IL'));
  assert.ok(!validEmail('t@gmail.com'));
  assert.ok(!validEmail('t@a-y.org.il.evil.com'));
  assert.ok(!validEmail('a b@a-y.org.il'));
  assert.ok(!validEmail(''));
});

test('an editor gives a place a level up to their own, and edits only places up to it', () => {
  assert.deepEqual(editableLevels(2), [1, 2]);
  assert.deepEqual(editableLevels(3), [1, 2, 3]);
  assert.deepEqual(editableLevels(4), [1, 2, 3]);
  assert.deepEqual(editableLevels(1), [1]);
  assert.ok(canEditPlace(2, { minLevel: 2 }));
  assert.ok(!canEditPlace(2, { minLevel: 3 }));
  assert.ok(!canEditPlace(1, { minLevel: 1 }));
  assert.ok(!canEditPlace(4, {}));
});

test('room numbers sort naturally', () => {
  assert.deepEqual(['36', '2', 'ש36', '10'].sort(byRoomNumber).slice(0, 3), ['2', '10', '36']);
});

test('coordinates must be numbers inside the village area', () => {
  assert.equal(coordinate(' 32.51 ', LAT_RANGE), 32.51);
  assert.equal(coordinate('abc', LAT_RANGE), null);
  assert.equal(coordinate('31.0', LAT_RANGE), null);
});

test('only changed fields are saved', () => {
  assert.deepEqual(changed({ name: 'a', owner: null }, { name: 'a', owner: '' }), { owner: '' });
  assert.deepEqual(changed({ name: 'a', owner: null }, { name: 'b', owner: null }), { name: 'b' });
  assert.deepEqual(changed({ name: 'a' }, { name: 'a' }), {});
});
