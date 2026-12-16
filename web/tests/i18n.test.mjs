// Tests for i18n.js: the page in English, Russian, Amharic and Arabic. Run: node --test web/tests/
// Written with Claude (AI).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { LANGS, pickLanguage, translator } from '../js/i18n.js';
import { loadCampus, placesFromGeoJSON, attachPlaces, mergePlaces, searchRooms } from '../js/nav.js';

const url = (f) => new URL(`../data/${f}`, import.meta.url);
const read = (f) => JSON.parse(readFileSync(url(f), 'utf8'));
// The place names, the places and the siren plan are not in the repo (school accounts only,
// see campus-data/README.md). Tests that need them run only where CAMPUS_DATA_DIR copied them in.
const PRIVATE = ['names.json', 'places.geojson', 'alarm.json'].every((f) => existsSync(url(f)));
const names = PRIVATE ? read('names.json') : {};
const needsPrivate = { skip: PRIVATE ? false : 'private campus data not present' };
const HEBREW = /[֐-׿]/;

test('Hebrew is the default; ?lang= wins over the saved language', () => {
  assert.equal(pickLanguage(null, null), 'he');
  assert.equal(pickLanguage(null, 'ru'), 'ru');
  assert.equal(pickLanguage('en', 'ru'), 'en');
  assert.equal(pickLanguage('fr', null), 'he');
});

test('every language has every interface text', () => {
  const keys = (lang) => {
    const t = translator(lang);
    return t;
  };
  const he = translator('he');
  for (const lang of LANGS) {
    const tr = keys(lang);
    for (const key of ['title', 'search', 'sos', 'start', 'stop', 'alarmTitle', 'kind_shelter', 'notFound']) {
      assert.ok(tr.t(key), `${lang}: ${key}`);
      if (lang !== 'he') assert.notEqual(tr.t(key), he.t(key), `${lang}: ${key} is still in Hebrew`);
    }
    assert.ok(tr.t('remaining', 40, 1).includes('40'));
  }
  assert.equal(translator('en').dir, 'ltr');
  assert.equal(translator('am').dir, 'ltr');
  assert.equal(translator('he').dir, 'rtl');
  assert.equal(translator('ar').dir, 'rtl');
});

test('room numbers and class names are translated by rule', needsPrivate, () => {
  const en = translator('en', names);
  const ru = translator('ru', names);
  assert.equal(en.name('יב6'), 'Class 12-6');
  assert.equal(ru.name('ז1'), 'Класс 7-1');
  assert.equal(en.name('חדר 13ש · כיתות ז׳'), 'Room 13ש · 7th grade classrooms');
  assert.equal(ru.name('חדרים 64–65 · בין הווילות'), 'Кабинеты 64–65 · между виллами');
  assert.equal(en.name('שם שלא קיים'), 'שם שלא קיים', 'an unknown name stays in Hebrew');
  assert.equal(translator('he', names).name('ט3'), 'ט3');
  assert.equal(translator('ar', names).name('ט3'), 'صف 9-3');
  assert.equal(translator('am', names).name('חדר 12'), 'ክፍል ቁ. 12');
});

test('every place, room and siren-plan name in the data has every language', needsPrivate, () => {
  const campus = read('campus.json');
  const geo = read('places.geojson');
  const alarm = read('alarm.json');
  const texts = new Set();
  for (const r of campus.rooms) [r.name, r.owner].forEach((x) => x && texts.add(x));
  for (const f of geo.features) ['name', 'sub', 'note'].forEach((k) => f.properties[k] && texts.add(f.properties[k]));
  for (const v of [...Object.keys(alarm.shelter), ...Object.values(alarm.shelter), ...Object.values(alarm.first)]) texts.add(v);
  for (const lang of LANGS.filter((l) => l !== 'he')) {
    const tr = translator(lang, names);
    const missing = [...texts].filter((x) => HEBREW.test(tr.name(x).replace(/\d+ש|ש\d+/g, '')));
    assert.deepEqual(missing, [], `${lang}: no translation for these`);
  }
});

test('English typing finds the Hebrew-named places', needsPrivate, () => {
  const { graph, rooms } = loadCampus(read('campus.json'));
  const places = attachPlaces(graph, placesFromGeoJSON(read('places.geojson')));
  const en = translator('en', names);
  const all = mergePlaces(rooms, places).map((r) => ({
    ...r, local: [r.name, r.owner, r.sub].filter(Boolean).map(en.name).join(' '),
  }));
  assert.equal(searchRooms(all, 'central club')[0].number, '20');
  assert.ok(searchRooms(all, 'tennis').some((r) => r.name === 'מגרשי טניס'));
  assert.ok(searchRooms(all, 'library').some((r) => r.name === 'ספרייה – בית יחיאל'));
  assert.equal(searchRooms(all, 'class 9-3')[0].name, 'ט3');
  assert.ok(searchRooms(all, '9-3').some((r) => r.name === 'ט3'));
});

test('Arabic and Amharic typing find the Hebrew-named places', needsPrivate, () => {
  const { graph, rooms } = loadCampus(read('campus.json'));
  const places = attachPlaces(graph, placesFromGeoJSON(read('places.geojson')));
  for (const [lang, word] of [['ar', 'المكتبة'], ['am', 'ቤተ መጻሕፍት']]) {
    const tr = translator(lang, names);
    const all = mergePlaces(rooms, places).map((r) => ({
      ...r, local: [r.name, r.owner, r.sub].filter(Boolean).map(tr.name).join(' '),
    }));
    assert.ok(searchRooms(all, word).some((r) => r.name === 'ספרייה – בית יחיאל'), lang);
  }
});
