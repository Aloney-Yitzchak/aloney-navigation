/**
 * The management page (admin.html), by access level (docs/security.md):
 *   teacher (2)     room names and owners, places up to level 2
 *   management (3)  also places up to level 3
 *   admin (4)       also shelters, the siren plan, the roles list and the change log
 * The Firestore rules decide what each level may change; this page only shows what the level
 * may do. Every change is written to the change log (audit).
 * TODO (#94): fill the roles list from the school's Google groups.
 *
 * Written with Claude (AI).
 */
import { signInAvailable, watchAccount, signIn, signOut, firestore } from './school.js';
import {
  ROLE_LABELS, LEVEL_LABELS, KIND_LABELS, normEmail, validEmail, editableLevels, canEditPlace,
  byRoomNumber, coordinate, changed, LAT_RANGE, LNG_RANGE,
} from './admin-model.js';

const $ = (id) => document.getElementById(id);
let account = null;          // {email, level}
let tab = 'rooms';

const TABS = [
  { id: 'rooms', label: 'חדרים', level: 2, render: renderRooms },
  { id: 'places', label: 'מקומות', level: 2, render: renderPlaces },
  { id: 'safety', label: 'מקלטים ותוכנית אזעקה', level: 4, render: renderSafety },
  { id: 'roles', label: 'הרשאות', level: 4, render: renderRoles },
  { id: 'audit', label: 'יומן שינויים', level: 4, render: renderAudit },
];

// ------------------------------------------------------------ small DOM helpers (no innerHTML)

function el(tag, props = {}, ...children) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'on') for (const [ev, fn] of Object.entries(v)) e.addEventListener(ev, fn);
    else if (k === 'class') e.className = v;
    else if (v === true) e.setAttribute(k, '');
    else if (v !== false && v != null) e.setAttribute(k, v);
  }
  for (const c of children.flat()) if (c != null) e.append(c instanceof Node ? c : String(c));
  return e;
}
const input = (value, props = {}) => { const i = el('input', props); i.value = value ?? ''; return i; };
function select(options, value, props = {}) {
  const s = el('select', props, Object.entries(options).map(([v, label]) => el('option', { value: v }, label)));
  s.value = value == null ? '' : String(value);
  return s;
}
function status(text, error = false) {
  $('status').hidden = !text;
  $('status').textContent = text || '';
  $('status').classList.toggle('error', error);
}
/** A delete button that asks once more in place (no browser dialog). */
function deleteButton(onDelete) {
  const b = el('button', { type: 'button', class: 'danger' }, 'מחיקה');
  b.addEventListener('click', async () => {
    if (b.dataset.armed) { b.disabled = true; await onDelete(); return; }
    b.dataset.armed = '1';
    b.textContent = 'בטוח? למחוק';
    setTimeout(() => { delete b.dataset.armed; b.textContent = 'מחיקה'; }, 4000);
  });
  return b;
}
async function guarded(action, done) {
  try {
    await action();
    status(done);
  } catch (e) {
    console.warn(e);
    status(e?.code === 'permission-denied' ? 'אין הרשאה לשינוי הזה.' : 'השמירה לא הצליחה. נסו שוב.', true);
    throw e;
  }
}
async function log(what, target, details = {}) {
  const { db, F } = await firestore();
  await F.addDoc(F.collection(db, 'audit'), {
    what, target: String(target), details, by: account.email, at: F.serverTimestamp(),
  });
}

// ------------------------------------------------------------ account and tabs

$('account').addEventListener('click', async () => {
  try { if (account) await signOut(); else await signIn(); } catch (e) {
    if (e?.code !== 'auth/popup-closed-by-user') status('הכניסה לא הצליחה.', true);
  }
});

function renderTabs() {
  const nav = $('tabs');
  nav.replaceChildren(...TABS.filter((t) => account.level >= t.level).map((t) => el('button', {
    type: 'button', role: 'tab', 'aria-selected': String(t.id === tab), on: { click: () => { tab = t.id; show(); } },
  }, t.label)));
  nav.hidden = false;
}

async function show() {
  renderTabs();
  const t = TABS.find((x) => x.id === tab && account.level >= x.level) || TABS[0];
  tab = t.id;
  status('טוען…');
  $('view').replaceChildren();
  try {
    await t.render($('view'));
    status(null);
  } catch (e) {
    console.warn(e);
    status('לא הצלחתי לטעון. בדקו את החיבור ונסו שוב.', true);
  }
}

if (!signInAvailable()) {
  status('הכניסה לא מוגדרת בעותק הזה של האתר.', true);
} else {
  status('יש להיכנס עם חשבון בית הספר (a-y.org.il).');
  watchAccount((state) => {
    if (state?.error === 'notSchool') { status('אפשר להיכנס רק עם חשבון של בית הספר.', true); return; }
    account = state;
    $('account').textContent = account ? 'יציאה' : 'כניסה עם חשבון בית הספר';
    $('who').textContent = account
      ? `${account.email} · ${ROLE_LABELS[{ 2: 'teacher', 3: 'management', 4: 'admin' }[account.level]] || 'תלמיד'}` : '';
    $('view').replaceChildren();
    $('tabs').hidden = true;
    if (!account) status('יש להיכנס עם חשבון בית הספר (a-y.org.il).');
    else if (account.level < 2) status('לחשבון הזה אין הרשאת ניהול. הרשאות נותנים מנהלי המערכת.', true);
    else show();
  });
}

// ------------------------------------------------------------ rooms (teacher and up)

async function renderRooms(view) {
  const { db, F } = await firestore();
  const rooms = (await F.getDocs(F.collection(db, 'rooms'))).docs
    .map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => byRoomNumber(a.id, b.id));
  view.append(el('p', { class: 'note' },
    'שם החדר והאחראי. השינוי מגיע לאפליקציה ולאתר בסנכרון הבא. מספרי החדרים והכניסות משתנים רק בהעלאת המפה.'));
  const body = el('tbody');
  for (const r of rooms) {
    const name = input(r.name, { 'aria-label': `שם חדר ${r.id}` });
    const owner = input(r.owner, { 'aria-label': `אחראי חדר ${r.id}` });
    const save = el('button', { type: 'button', class: 'primary', disabled: true }, 'שמירה');
    const row = el('tr', {}, el('td', {}, r.id), el('td', {}, name), el('td', {}, owner), el('td', {}, save));
    const values = () => ({ name: name.value.trim(), owner: owner.value.trim() || null });
    const before = { name: r.name ?? '', owner: r.owner ?? null };
    const onInput = () => { const d = Object.keys(changed(before, values())).length > 0; save.disabled = !d; row.classList.toggle('dirty', d); };
    name.addEventListener('input', onInput);
    owner.addEventListener('input', onInput);
    save.addEventListener('click', () => guarded(async () => {
      const v = values();
      const batch = F.writeBatch(db);
      batch.update(F.doc(db, 'rooms', r.id), v);
      batch.update(F.doc(db, 'meta', 'version'), { number: F.increment(1), updatedAt: F.serverTimestamp() });
      await batch.commit();
      await log('room', r.id, v);
      Object.assign(before, v);
      onInput();
    }, `חדר ${r.id} נשמר.`));
    body.append(row);
  }
  view.append(el('div', { class: 'scroll' }, el('table', {},
    el('thead', {}, el('tr', {}, el('th', {}, 'מספר'), el('th', {}, 'שם'), el('th', {}, 'אחראי'), el('th', {}))), body)));
}

// ------------------------------------------------------------ places (teacher and up, by level)

function placeRow(p, level, { onSave, onDelete }) {
  const f = {
    name: input(p.name, { 'aria-label': 'שם' }),
    sub: input(p.sub, { 'aria-label': 'תיאור' }),
    kind: select(KIND_LABELS, p.kind || 'landmark', { 'aria-label': 'סוג' }),
    minLevel: select(Object.fromEntries(editableLevels(level).map((l) => [l, LEVEL_LABELS[l]])), p.minLevel ?? 1,
      { 'aria-label': 'מי רואה' }),
    lat: input(p.lat, { class: 'num', inputmode: 'decimal', 'aria-label': 'קו רוחב' }),
    lng: input(p.lng, { class: 'num', inputmode: 'decimal', 'aria-label': 'קו אורך' }),
  };
  const save = el('button', { type: 'button', class: 'primary' }, p.id ? 'שמירה' : 'הוספה');
  const values = () => ({
    name: f.name.value.trim(), sub: f.sub.value.trim(), kind: f.kind.value, minLevel: Number(f.minLevel.value),
    lat: coordinate(f.lat.value, LAT_RANGE), lng: coordinate(f.lng.value, LNG_RANGE),
  });
  save.addEventListener('click', () => {
    const v = values();
    if (!v.name || v.lat === null || v.lng === null) {
      status('צריך שם, וקואורדינטות בתוך תחום הכפר (קו רוחב 32.4–32.6, קו אורך 34.9–35.1).', true);
      return;
    }
    onSave(v);
  });
  return el('tr', {}, el('td', {}, f.name), el('td', {}, f.sub), el('td', {}, f.kind), el('td', {}, f.minLevel),
    el('td', {}, f.lat), el('td', {}, f.lng),
    el('td', {}, el('div', { class: 'row-actions' }, save, onDelete ? deleteButton(onDelete) : null)));
}

async function renderPlaces(view) {
  const { db, F } = await firestore();
  const level = account.level;
  const q = F.query(F.collection(db, 'places'), F.where('minLevel', '<=', Math.min(level, 3)));
  const places = (await F.getDocs(q)).docs.map((d) => ({ id: d.id, ...d.data() }))
    .filter((p) => canEditPlace(level, p)).sort((a, b) => a.name.localeCompare(b.name, 'he'));
  view.append(el('p', { class: 'note' },
    'המקומות בכפר. "מי רואה" קובע מאיזו רמה המקום מוצג. מקלטים נמצאים בלשונית של מנהלי המערכת.'));
  const head = el('thead', {}, el('tr', {}, ['שם', 'תיאור', 'סוג', 'מי רואה', 'קו רוחב', 'קו אורך', ''].map((h) => el('th', {}, h))));
  const body = el('tbody');
  body.append(placeRow({ minLevel: Math.min(level, 2) }, level, {
    onSave: (v) => guarded(async () => {
      const ref = await F.addDoc(F.collection(db, 'places'), v);
      await log('place-add', ref.id, { name: v.name, minLevel: v.minLevel });
      await show();
    }, 'המקום נוסף.'),
  }));
  for (const p of places) {
    body.append(placeRow(p, level, {
      onSave: (v) => guarded(async () => {
        await F.updateDoc(F.doc(db, 'places', p.id), v);
        await log('place', p.id, changed(p, v));
      }, `${v.name} נשמר.`),
      onDelete: () => guarded(async () => {
        await F.deleteDoc(F.doc(db, 'places', p.id));
        await log('place-delete', p.id, { name: p.name });
        await show();
      }, `${p.name} נמחק.`),
    }));
  }
  view.append(el('div', { class: 'scroll' }, el('table', {}, head, body)));
}

// ------------------------------------------------------------ shelters and the siren plan (admins)

async function renderSafety(view) {
  const { db, F } = await firestore();
  const shelters = (await F.getDocs(F.collection(db, 'shelters'))).docs.map((d) => ({ id: d.id, ...d.data() }))
    .sort((a, b) => a.id.localeCompare(b.id));
  const [plan, first] = await Promise.all(['shelter', 'firstStop'].map((id) =>
    F.getDoc(F.doc(db, 'alarmPlan', id)).then((d) => (d.exists() ? d.data() : { classes: {} }))));

  view.append(el('h2', {}, 'מקלטים'),
    el('p', { class: 'note' }, 'רק מנהלי מערכת רואים את הלשונית הזו ומשנים אותה. התלמידים רואים את המקלטים ואת המקלט של הכיתה.'));
  const sBody = el('tbody');
  for (const s of shelters) {
    const f = { name: input(s.name), sub: input(s.sub), lat: input(s.lat, { class: 'num' }), lng: input(s.lng, { class: 'num' }) };
    const save = el('button', { type: 'button', class: 'primary' }, 'שמירה');
    save.addEventListener('click', () => {
      const v = { name: f.name.value.trim(), sub: f.sub.value.trim(),
        lat: coordinate(f.lat.value, LAT_RANGE), lng: coordinate(f.lng.value, LNG_RANGE) };
      if (!v.name || v.lat === null || v.lng === null) { status('צריך שם וקואורדינטות בתוך תחום הכפר.', true); return; }
      guarded(async () => {
        await F.setDoc(F.doc(db, 'shelters', s.id), v, { merge: true });
        await log('shelter', s.id, changed(s, v));
      }, `${v.name} נשמר.`);
    });
    sBody.append(el('tr', {}, el('td', {}, f.name), el('td', {}, f.sub), el('td', {}, f.lat), el('td', {}, f.lng), el('td', {}, save)));
  }
  view.append(el('div', { class: 'scroll' }, el('table', {},
    el('thead', {}, el('tr', {}, ['שם', 'תיאור', 'קו רוחב', 'קו אורך', ''].map((h) => el('th', {}, h)))), sBody)));

  // the plan: class → shelter, and class → first stop (management sees the first stops)
  view.append(el('h2', {}, 'תוכנית אזעקה לפי כיתה'));
  const names = Object.fromEntries([['', '—'], ...shelters.map((s) => [s.name, s.name])]);
  const classes = [...new Set([...Object.keys(plan.classes || {}), ...Object.keys(first.classes || {})])]
    .sort((a, b) => a.localeCompare(b, 'he', { numeric: true }));
  const pBody = el('tbody');
  const rows = [];
  const addRow = (cls) => {
    const c = input(cls, { 'aria-label': 'כיתה' });
    const s = select(names, plan.classes?.[cls] ?? '', { 'aria-label': 'מקלט' });
    const fs = input(first.classes?.[cls], { 'aria-label': 'תחנה ראשונה' });
    const tr = el('tr', {}, el('td', {}, c), el('td', {}, s), el('td', {}, fs),
      el('td', {}, el('button', { type: 'button', on: { click: () => { tr.remove(); rows.splice(rows.indexOf(r), 1); } } }, 'הסרה')));
    const r = { c, s, fs };
    rows.push(r);
    pBody.append(tr);
  };
  classes.forEach(addRow);
  const savePlan = el('button', { type: 'button', class: 'primary' }, 'שמירת התוכנית');
  savePlan.addEventListener('click', () => guarded(async () => {
    const shelterMap = {};
    const firstMap = {};
    for (const r of rows) {
      const cls = r.c.value.trim();
      if (!cls) continue;
      if (r.s.value) shelterMap[cls] = r.s.value;
      if (r.fs.value.trim()) firstMap[cls] = r.fs.value.trim();
    }
    const batch = F.writeBatch(db);
    batch.set(F.doc(db, 'alarmPlan', 'shelter'), { classes: shelterMap, source: `עודכן בדף הניהול ע"י ${account.email}` });
    batch.set(F.doc(db, 'alarmPlan', 'firstStop'), { classes: firstMap, source: `עודכן בדף הניהול ע"י ${account.email}` });
    await batch.commit();
    await log('alarm-plan', 'alarmPlan', { classes: Object.keys(shelterMap).length });
  }, 'תוכנית האזעקה נשמרה.'));
  view.append(el('div', { class: 'scroll' }, el('table', {},
    el('thead', {}, el('tr', {}, ['כיתה', 'מקלט', 'תחנה ראשונה (הנהלה)', ''].map((h) => el('th', {}, h)))), pBody)),
  el('p', {}, el('button', { type: 'button', on: { click: () => addRow('') } }, 'הוספת כיתה'), ' ', savePlan));
}

// ------------------------------------------------------------ roles (admins)

async function renderRoles(view) {
  const { db, F } = await firestore();
  const roles = (await F.getDocs(F.collection(db, 'roles'))).docs.map((d) => ({ id: d.id, ...d.data() }))
    .sort((a, b) => a.id.localeCompare(b.id));
  view.append(el('p', { class: 'note' },
    'כל חשבון בית ספרי הוא תלמיד. כאן נותנים רמה גבוהה יותר. השינוי חל מיד. ' +
    'אי אפשר להוריד או למחוק את ההרשאה של עצמך, כדי שתמיד יישאר מנהל מערכת. ' +
    'בהמשך: מילוי אוטומטי מקבוצות Google של בית הספר.'));

  const email = input('', { class: 'mail', placeholder: 'name@a-y.org.il', 'aria-label': 'אימייל' });
  const role = select(ROLE_LABELS, 'teacher', { 'aria-label': 'תפקיד' });
  const add = el('button', { type: 'button', class: 'primary' }, 'הוספה');
  add.addEventListener('click', () => {
    const mail = normEmail(email.value);
    if (!validEmail(mail)) { status('רק כתובות של בית הספר (a-y.org.il).', true); return; }
    guarded(async () => {
      await F.setDoc(F.doc(db, 'roles', mail), { role: role.value, source: 'manual', by: account.email, at: F.serverTimestamp() });
      await log('role', mail, { role: role.value });
      await show();
    }, `${mail}: ${ROLE_LABELS[role.value]}.`);
  });
  view.append(el('div', { class: 'add' }, email, role, add));

  const body = el('tbody');
  for (const r of roles) {
    const self = r.id === normEmail(account.email);
    const s = select(ROLE_LABELS, r.role, { disabled: self, 'aria-label': `התפקיד של ${r.id}` });
    s.addEventListener('change', () => guarded(async () => {
      await F.updateDoc(F.doc(db, 'roles', r.id), { role: s.value, by: account.email, at: F.serverTimestamp() });
      await log('role', r.id, { role: s.value });
    }, `${r.id}: ${ROLE_LABELS[s.value]}.`));
    const del = self ? el('span', { class: 'note' }, '(את/ה)') : deleteButton(() => guarded(async () => {
      await F.deleteDoc(F.doc(db, 'roles', r.id));
      await log('role-remove', r.id, { was: r.role });
      await show();
    }, `${r.id} חזר/ה לרמת תלמיד.`));
    const when = r.at?.toDate ? r.at.toDate().toLocaleDateString('he-IL') : '';
    body.append(el('tr', {}, el('td', { dir: 'ltr', style: 'text-align:end' }, r.id), el('td', {}, s),
      el('td', {}, r.source === 'manual' ? `ידני${r.by ? `, ${r.by}` : ''}` : (r.source || '')), el('td', {}, when), el('td', {}, del)));
  }
  view.append(el('div', { class: 'scroll' }, el('table', {},
    el('thead', {}, el('tr', {}, ['חשבון', 'תפקיד', 'מקור', 'תאריך', ''].map((h) => el('th', {}, h)))), body)));
}

// ------------------------------------------------------------ change log (admins)

async function renderAudit(view) {
  const { db, F } = await firestore();
  const q = F.query(F.collection(db, 'audit'), F.orderBy('at', 'desc'), F.limit(100));
  const items = (await F.getDocs(q)).docs.map((d) => d.data());
  view.append(el('p', { class: 'note' }, '100 השינויים האחרונים: מי, מה ומתי.'));
  const body = el('tbody');
  for (const a of items) {
    const when = a.at?.toDate ? a.at.toDate().toLocaleString('he-IL') : '';
    body.append(el('tr', {}, el('td', {}, when), el('td', { dir: 'ltr', style: 'text-align:end' }, a.by || ''),
      el('td', {}, a.what || ''), el('td', {}, a.target || a.email || ''),
      el('td', { dir: 'auto' }, a.details ? JSON.stringify(a.details) : (a.role || ''))));
  }
  view.append(el('div', { class: 'scroll' }, el('table', {},
    el('thead', {}, el('tr', {}, ['מתי', 'מי', 'מה', 'על מה', 'פרטים'].map((h) => el('th', {}, h)))), body)));
}
