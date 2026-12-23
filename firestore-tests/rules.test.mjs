// Security rules tests: the access levels of docs/security.md. Run with:  npm test
// They run against the local Firestore emulator, never the real project.
// Written with Claude (AI).
import { test, before, after, beforeEach } from 'node:test';
import { readFileSync } from 'node:fs';
import {
  initializeTestEnvironment, assertSucceeds, assertFails,
} from '@firebase/rules-unit-testing';
import {
  doc, getDoc, setDoc, updateDoc, deleteDoc, collection, query, where, getDocs,
} from 'firebase/firestore';

let env;
const NOW = Math.floor(Date.now() / 1000);

before(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-aloney-navigation',
    firestore: { rules: readFileSync('../firestore.rules', 'utf8') },
  });
});
after(async () => { await env.cleanup(); });

beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'public_rooms/36'), { number: '36', entranceNodeId: 14 });
    await setDoc(doc(db, 'nodes/14'), { lat: 1, lng: 1 });
    await setDoc(doc(db, 'meta/version'), { number: 1 });
    await setDoc(doc(db, 'rooms/36'), { name: 'ט2', owner: null, entranceNodeId: 14 });
    await setDoc(doc(db, 'places/dining'), { name: 'חדר אוכל', minLevel: 1 });
    await setDoc(doc(db, 'places/office'), { name: 'משרד', minLevel: 2 });
    await setDoc(doc(db, 'places/gate'), { name: 'שער', minLevel: 3 });
    await setDoc(doc(db, 'shelters/a'), { name: 'מקלט א' });
    await setDoc(doc(db, 'alarmPlan/shelter'), { classes: { ז1: 'מקלט א' } });
    await setDoc(doc(db, 'alarmPlan/firstStop'), { classes: { ז1: 'ז2' } });
    await setDoc(doc(db, 'photos/p1'), { data: 'x' });
    await setDoc(doc(db, 'roles/teacher@a-y.org.il'), { role: 'teacher', source: 'manual' });
    await setDoc(doc(db, 'roles/manager@a-y.org.il'), { role: 'management', source: 'manual' });
    await setDoc(doc(db, 'roles/admin@a-y.org.il'), { role: 'admin', source: 'manual' });
  });
});

// A Google sign-in token, as Firebase Auth gives it
const google = (uid, email, extra = {}) => env.authenticatedContext(uid, {
  email, email_verified: true, auth_time: NOW, firebase: { sign_in_provider: 'google.com' }, ...extra,
}).firestore();
const anonymous = () => env.unauthenticatedContext().firestore();
const gmail = () => google('g', 'someone@gmail.com');
const student = () => google('s', 'student@a-y.org.il');
// Levels come from the roles list (roles/{email}), seeded above
const teacher = () => google('t', 'teacher@a-y.org.il');
const manager = () => google('m', 'manager@a-y.org.il');
const admin = () => google('a', 'admin@a-y.org.il');

test('level 0: anyone reads the map and room numbers, nothing else', async () => {
  for (const db of [anonymous(), gmail()]) {
    await assertSucceeds(getDoc(doc(db, 'public_rooms/36')));
    await assertSucceeds(getDoc(doc(db, 'nodes/14')));
    await assertSucceeds(getDoc(doc(db, 'meta/version')));
    await assertFails(getDoc(doc(db, 'rooms/36')));
    await assertFails(getDoc(doc(db, 'places/dining')));
    await assertFails(getDoc(doc(db, 'shelters/a')));
    await assertFails(getDoc(doc(db, 'alarmPlan/shelter')));
  }
});

test('a school email that is not verified, or not from Google, is level 0', async () => {
  const unverified = env.authenticatedContext('u', {
    email: 'x@a-y.org.il', email_verified: false, firebase: { sign_in_provider: 'google.com' },
  }).firestore();
  const password = env.authenticatedContext('p', {
    email: 'x@a-y.org.il', email_verified: true, firebase: { sign_in_provider: 'password' },
  }).firestore();
  const lookalike = google('l', 'x@a-y.org.il.evil.com');
  for (const db of [unverified, password, lookalike]) await assertFails(getDoc(doc(db, 'rooms/36')));
});

test('level 1 (student): rooms, level-1 places, shelters and the class shelter plan', async () => {
  const db = student();
  await assertSucceeds(getDoc(doc(db, 'rooms/36')));
  await assertSucceeds(getDoc(doc(db, 'places/dining')));
  await assertFails(getDoc(doc(db, 'places/office')));
  await assertSucceeds(getDoc(doc(db, 'shelters/a')));
  await assertSucceeds(getDoc(doc(db, 'alarmPlan/shelter')));
  await assertFails(getDoc(doc(db, 'alarmPlan/firstStop')));
  await assertFails(getDoc(doc(db, 'photos/p1')));
  await assertFails(updateDoc(doc(db, 'rooms/36'), { owner: 'x' }));
});

test('a places query must ask only for its own level', async () => {
  const db = student();
  await assertSucceeds(getDocs(query(collection(db, 'places'), where('minLevel', '<=', 1))));
  await assertFails(getDocs(collection(db, 'places')));
});

test('level 2 (teacher): offices, photos, edits rooms', async () => {
  for (const db of [teacher()]) {
    await assertSucceeds(getDoc(doc(db, 'places/office')));
    await assertFails(getDoc(doc(db, 'places/gate')));
    await assertSucceeds(getDoc(doc(db, 'photos/p1')));
    await assertSucceeds(updateDoc(doc(db, 'rooms/36'), { owner: 'רכזת' }));
    await assertFails(setDoc(doc(db, 'places/new'), { name: 'x', minLevel: 3 }));
    await assertFails(setDoc(doc(db, 'shelters/a'), { name: 'x' }));
    await assertFails(setDoc(doc(db, 'meta/security'), { minAuthTime: 0 }));
  }
});

test('places: edited and deleted up to the editor\'s own level only', async () => {
  const t = teacher();
  await assertSucceeds(setDoc(doc(t, 'places/new'), { name: 'x', minLevel: 2 }));
  await assertSucceeds(updateDoc(doc(t, 'places/new'), { name: 'y' }));
  await assertSucceeds(deleteDoc(doc(t, 'places/new')));
  await assertFails(updateDoc(doc(t, 'places/gate'), { name: 'y' }));
  await assertFails(deleteDoc(doc(t, 'places/gate')));
  await assertFails(updateDoc(doc(t, 'places/office'), { minLevel: 3 }));
  await assertFails(setDoc(doc(t, 'places/bad'), { name: 'x', minLevel: 0 }));
  await assertFails(deleteDoc(doc(student(), 'places/dining')));
  await assertSucceeds(deleteDoc(doc(manager(), 'places/gate')));
});

test('level 3 (management): gates, residential and the first-stop order; no safety edits', async () => {
  const db = manager();
  await assertSucceeds(getDoc(doc(db, 'places/gate')));
  await assertSucceeds(getDoc(doc(db, 'alarmPlan/firstStop')));
  await assertFails(setDoc(doc(db, 'alarmPlan/shelter'), { classes: {} }));
});

test('level 4 (admin): edits shelters, the siren plan and the sign-out time', async () => {
  const db = admin();
  await assertSucceeds(setDoc(doc(db, 'shelters/a'), { name: 'מקלט א' }));
  await assertSucceeds(setDoc(doc(db, 'alarmPlan/firstStop'), { classes: {} }));
  await assertSucceeds(setDoc(doc(db, 'meta/security'), { minAuthTime: 0 }));
});

test('a role claim on the token does not count; only the roles list does', async () => {
  const claimOnly = google('f', 'f@a-y.org.il', { role: 'admin', staff: true });
  await assertFails(setDoc(doc(claimOnly, 'shelters/a'), { name: 'x' }));
  await assertFails(getDoc(doc(claimOnly, 'places/office')));
});

test('the roles list: own entry readable, the list managed by admins only', async () => {
  await assertSucceeds(getDoc(doc(teacher(), 'roles/teacher@a-y.org.il')));
  await assertFails(getDoc(doc(teacher(), 'roles/admin@a-y.org.il')));
  await assertFails(getDoc(doc(anonymous(), 'roles/teacher@a-y.org.il')));
  await assertFails(setDoc(doc(teacher(), 'roles/teacher@a-y.org.il'), { role: 'admin' }));
  await assertFails(setDoc(doc(manager(), 'roles/new@a-y.org.il'), { role: 'teacher' }));

  const db = admin();
  await assertSucceeds(getDoc(doc(db, 'roles/teacher@a-y.org.il')));
  await assertSucceeds(setDoc(doc(db, 'roles/new@a-y.org.il'), { role: 'teacher', source: 'manual' }));
  await assertSucceeds(updateDoc(doc(db, 'roles/new@a-y.org.il'), { role: 'management' }));
  await assertSucceeds(deleteDoc(doc(db, 'roles/new@a-y.org.il')));
  // only school accounts, lower case, and known roles
  await assertFails(setDoc(doc(db, 'roles/x@gmail.com'), { role: 'teacher' }));
  await assertFails(setDoc(doc(db, 'roles/New@a-y.org.il'), { role: 'teacher' }));
  await assertFails(setDoc(doc(db, 'roles/y@a-y.org.il'), { role: 'owner' }));
  // no locking yourself out
  await assertFails(deleteDoc(doc(db, 'roles/admin@a-y.org.il')));
  await assertFails(updateDoc(doc(db, 'roles/admin@a-y.org.il'), { role: 'teacher' }));
});

test('a role takes effect, and ends, as soon as the list changes', async () => {
  await assertFails(getDoc(doc(student(), 'places/office')));
  await setDoc(doc(admin(), 'roles/student@a-y.org.il'), { role: 'teacher', source: 'manual' });
  await assertSucceeds(getDoc(doc(student(), 'places/office')));
  await deleteDoc(doc(admin(), 'roles/student@a-y.org.il'));
  await assertFails(getDoc(doc(student(), 'places/office')));
});

test('signing everyone out: tokens from before minAuthTime drop to level 0', async () => {
  await env.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'meta/security'), { minAuthTime: NOW + 10 });
  });
  await assertFails(getDoc(doc(student(), 'rooms/36')));
  await assertSucceeds(getDoc(doc(student(), 'public_rooms/36')));
});
