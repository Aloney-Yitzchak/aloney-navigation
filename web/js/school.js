/**
 * Sign-in with a school account, and the data that only school accounts see (docs/security.md).
 *
 * Signed out, the page has the public layer only: the map, the paths and the room numbers
 * (data/campus.json). Signing in with a Google account of the school (@a-y.org.il) adds, by
 * the account's level, the room names, the village places, the shelters and the siren plan,
 * read from Firestore. They are kept in memory only, never in the browser's storage, so they
 * are gone when the page closes. The Firestore rules decide what each level may read; this
 * file only asks for what the level allows, so no request is refused.
 *
 * Written with Claude (AI).
 */
import { firebaseConfig } from './firebase-config.js';

const SDK = 'https://www.gstatic.com/firebasejs/11.0.2';
export const SCHOOL_DOMAIN = 'a-y.org.il';
const LEVELS = { teacher: 2, management: 3, admin: 4 };

/**
 * 0 public, 1 student, 2 teacher, 3 management, 4 admin; the same rule as firestore.rules.
 * role is the account's entry in the roles list (roles/{email}), or null when it has none.
 */
export function levelOf(email, role = null) {
  if (typeof email !== 'string' || !email.toLowerCase().endsWith(`@${SCHOOL_DOMAIN}`)) return 0;
  return Object.hasOwn(LEVELS, role) ? LEVELS[role] : 1;
}

/** Whether this copy of the page has a Firebase config, so it can offer sign-in. */
export const signInAvailable = () => firebaseConfig !== null;

let fb = null;
async function sdk() {
  if (fb) return fb;
  const [appMod, A, F] = await Promise.all([
    import(`${SDK}/firebase-app.js`), import(`${SDK}/firebase-auth.js`), import(`${SDK}/firebase-firestore.js`),
  ]);
  const app = appMod.initializeApp(firebaseConfig);
  fb = { auth: A.getAuth(app), db: F.getFirestore(app), A, F };
  return fb;
}

/**
 * Calls onChange({email, level}) when a school account is signed in, onChange(null) when no one
 * is, and onChange({error: 'notSchool'}) when someone signed in with another account (who is
 * signed out again at once).
 */
export async function watchAccount(onChange) {
  if (!signInAvailable()) return;
  const { auth, A } = await sdk();
  A.onAuthStateChanged(auth, async (user) => {
    if (!user) { onChange(null); return; }
    const level = levelOf(user.email, await roleOf(user.email));
    if (level === 0) {
      await A.signOut(auth);
      onChange({ error: 'notSchool' });
      return;
    }
    onChange({ email: user.email, level });
  });
}

/** The account's role from the roles list; null when it has none (a student). */
async function roleOf(email) {
  const { db, F } = await sdk();
  try {
    const d = await F.getDoc(F.doc(db, 'roles', String(email).toLowerCase()));
    return d.exists() ? d.data().role : null;
  } catch (e) {
    console.info('roles list not readable', e.code);
    return null;
  }
}

/** For the management page: the Firestore handles and the signed-in account. */
export async function firestore() {
  const { db, F, auth } = await sdk();
  return { db, F, user: auth.currentUser };
}

export async function signIn() {
  const { auth, A } = await sdk();
  const provider = new A.GoogleAuthProvider();
  // hd only puts the school's accounts first; the check above and the rules are what count
  provider.setCustomParameters({ hd: SCHOOL_DOMAIN, prompt: 'select_account' });
  await A.signInWithPopup(auth, provider);
}

export async function signOut() {
  const { auth, A } = await sdk();
  await A.signOut(auth);
}

/** Firestore place → the GeoJSON feature that nav.js's placesFromGeoJSON reads. */
export function toFeature(p, kind = p.kind) {
  return {
    type: 'Feature',
    geometry: { type: 'Point', coordinates: [p.lng, p.lat] },
    properties: {
      name: p.name || '', sub: p.sub || '', t: kind || 'landmark', k: p.keywords || '',
      acc: p.accessible ?? undefined, note: p.note || '', photo: p.photo || '', v: p.approximate === true,
      b: p.building ?? undefined,
    },
  };
}

/**
 * Everything the account's level may read, in the shapes the page already uses:
 * {rooms, geo, names, alarm, photos}.
 */
export async function loadSchoolLayer(level) {
  const { db, F } = await sdk();
  const many = (q) => F.getDocs(q).then((s) => s.docs.map((d) => ({ id: d.id, ...d.data() })))
    .catch((e) => { console.info('not readable at this level', e.code); return []; });
  const one = (path) => F.getDoc(F.doc(db, path)).then((d) => (d.exists() ? d.data() : null)).catch(() => null);
  const [rooms, places, shelters, names, photos, shelterPlan, firstStop] = await Promise.all([
    many(F.collection(db, 'rooms')),
    many(F.query(F.collection(db, 'places'), F.where('minLevel', '<=', level))),
    many(F.collection(db, 'shelters')),
    many(F.collection(db, 'placeNames')),
    level >= 2 ? many(F.collection(db, 'photos')) : [],
    one('alarmPlan/shelter'),
    level >= 3 ? one('alarmPlan/firstStop') : null,
  ]);
  return {
    rooms: rooms
      .map((r) => ({ number: r.id, name: r.name || '', owner: r.owner || '', entrance: r.entranceNodeId ?? null }))
      .filter((r) => r.entrance !== null),
    geo: {
      type: 'FeatureCollection',
      features: [...places.map((p) => toFeature(p)), ...shelters.map((s) => toFeature(s, 'shelter'))],
    },
    names: Object.fromEntries(names.map(({ id, he, ...langs }) => [he, langs])),
    alarm: shelterPlan
      ? { shelter: shelterPlan.classes || {}, first: firstStop?.classes || {}, src: shelterPlan.source || '' }
      : null,
    photos: Object.fromEntries(photos.map((p) => [p.file, `data:image/jpeg;base64,${p.jpegBase64}`])),
  };
}
