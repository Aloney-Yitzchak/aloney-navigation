/**
 * The page in Hebrew, English and Russian. Hebrew is the default; ?lang=en or ?lang=ru in the
 * address (for a QR code) or the language button picks another, and the choice is remembered
 * on the phone.
 *
 * Place and room names come from the data in Hebrew. data/names.json gives them in English and
 * Russian; a name it does not know stays in Hebrew. "חדר 12" and class names such as "ט3"
 * are translated by rule, so they need no line in names.json.
 *
 * Written with Claude (AI).
 */

export const LANGS = ['he', 'en', 'ru'];
export const LANG_NAMES = { he: 'עברית', en: 'English', ru: 'Русский' };

const STRINGS = {
  he: {
    title: 'ניווט אלוני יצחק',
    description: 'ניווט בכפר הנוער אלוני יצחק: מוצאים חדר והולכים אליו לפי המפה והחץ.',
    map: 'מפת הכפר',
    search: 'לאן הולכים? שם או מספר חדר',
    clear: 'ניקוי החיפוש',
    sos: 'אזעקה · למקלט',
    language: 'שפה',
    orientOn: 'המפה מסתובבת לפי הכיוון שלי',
    orientOff: 'צפון למעלה',
    toSatellite: 'תצלום לוויין',
    toMap: 'מפה רגילה',
    locate: 'המיקום שלי',
    open: 'פתיחת החלון',
    collapse: 'מזעור החלון, הניווט ממשיך',
    hint: 'החץ מכוון לפי הצפון של המפה, כי המצפן של הטלפון לא פעיל.',
    start: 'התחלת ניווט',
    stop: 'סיום ניווט',
    cancel: 'ביטול',
    compass: 'הפעלת מצפן',
    share: 'שיתוף קישור',
    arrived: 'הגעתם ליעד',
    close: 'סגירה',
    alarmTitle: 'אזעקה: הולכים למקלט',
    kind_class: 'כיתה', kind_office: 'צוות ומשרדים', kind_service: 'שירותי הכפר',
    kind_shelter: 'מקלט', kind_toilet: 'שירותים', kind_sport: 'ספורט',
    kind_landmark: 'מבנים וציוני דרך', kind_room: 'חדר',
    photoCredit: 'תצ״א הכפר: GovMap, המרכז למיפוי ישראל',
    room: (n) => `חדר ${n}`,
    rooms: (a, b) => `חדרים ${a}–${b}`,
    className: (grade, n) => `${grade}${n}`,
    group: (n) => `${n} מקומות. הקישו כדי להתקרב`,
    groupAlt: (n) => `${n} מקומות`,
    loading: 'טוען את מפת הכפר…',
    notFound: 'לא נמצא חדר כזה. נסו שם אחר או מספר.',
    accessible: '♿ נגיש לכיסא גלגלים',
    notAccessible: 'לא נגיש לכיסא גלגלים',
    approx: 'המיקום על המפה משוער ועדיין בבדיקה.',
    entrance: (name) => `הכניסה אל ${name}`,
    straight: (m) => `המשיכו ישר ${m} מ'`,
    turnLeft: 'פנו שמאלה', left: (m) => `פנו שמאלה בעוד ${m} מ'`,
    turnRight: 'פנו ימינה', right: (m) => `פנו ימינה בעוד ${m} מ'`,
    turnBack: 'הסתובבו', back: (m) => `הסתובבו בעוד ${m} מ'`,
    here: 'הגעתם, היעד כאן', ahead: (m) => `היעד לפניכם, עוד ${m} מ'`,
    offCampus: 'נראה שאתם מחוץ לכפר. הניווט יתחיל כשתגיעו לשבילים של הכפר.',
    noRoute: 'לא מצאנו מסלול מהמקום הזה. נסו להתקרב לשביל.',
    inaccurate: (m) => `המיקום עוד לא מדויק (±${m} מ'). כדאי לעמוד רגע בשטח פתוח.`,
    remaining: (m, min) => `נשארו ${m} מ' · כ-${min} דק' הליכה`,
    waiting: (m) => `מחכים למיקום מדויק יותר (±${m} מ')…`,
    noPermission: 'אין הרשאה למיקום. אפשרו גישה למיקום בהגדרות הדפדפן ונסו שוב. אפשר גם להיעזר במפה בלי מיקום.',
    noFix: 'לא מצליחים לקבל מיקום כרגע. בדקו שהמיקום (GPS) פועל בטלפון.',
    simMode: 'מצב בדיקה: הקישו על המפה כדי לקבוע איפה אתם.',
    noGeolocation: 'הדפדפן הזה לא נותן מיקום.',
    nearestShelter: 'המקלט הקרוב אליי',
    findingYou: 'מחפשים את המיקום שלכם…',
    planFor: (c) => `לפי חלוקת המקלטים של בית הספר, כיתה ${c}:`,
    firstStop: 'פינוי ראשוני',
    shelter: 'מקלט',
    route: 'מסלול',
    otherClass: 'כיתה אחרת',
    whichClass: 'תלמידים: באיזו כיתה אתם עכשיו?',
    allShelters: 'כל המקלטים',
    shareTitle: (name) => `ניווט אל ${name}`,
    copied: 'הקישור הועתק.',
    loadFailed: 'לא הצלחנו לטעון את מפת הכפר. בדקו את החיבור ונסו לרענן.',
  },
  en: {
    title: 'Aloney Yitzchak navigation',
    description: 'Find your way in the Aloney Yitzchak youth village: pick a room and follow the map and the arrow.',
    map: 'Village map',
    search: 'Where to? Name or room number',
    clear: 'Clear the search',
    sos: 'Siren · to the shelter',
    language: 'Language',
    orientOn: 'Turn the map the way I face',
    orientOff: 'North up',
    toSatellite: 'Satellite photo',
    toMap: 'Street map',
    locate: 'My location',
    open: 'Open the panel',
    collapse: 'Make the panel small, navigation goes on',
    hint: 'The arrow points by the map\'s north, because the phone\'s compass is off.',
    start: 'Start navigation',
    stop: 'End navigation',
    cancel: 'Cancel',
    compass: 'Turn on the compass',
    share: 'Share link',
    arrived: 'You have arrived',
    close: 'Close',
    alarmTitle: 'Siren: go to the shelter',
    kind_class: 'Classes', kind_office: 'Staff and offices', kind_service: 'Village services',
    kind_shelter: 'Shelters', kind_toilet: 'Toilets', kind_sport: 'Sport',
    kind_landmark: 'Buildings and landmarks', kind_room: 'Room',
    photoCredit: 'Village aerial photo: GovMap, Survey of Israel',
    room: (n) => `Room ${n}`,
    rooms: (a, b) => `Rooms ${a}–${b}`,
    className: (grade, n) => `Class ${grade}-${n}`,
    group: (n) => `${n} places. Tap to zoom in`,
    groupAlt: (n) => `${n} places`,
    loading: 'Loading the village map…',
    notFound: 'No such room. Try another name or number.',
    accessible: '♿ Wheelchair accessible',
    notAccessible: 'Not wheelchair accessible',
    approx: 'The spot on the map is approximate and still being checked.',
    entrance: (name) => `The way into ${name}`,
    straight: (m) => `Go straight ${m} m`,
    turnLeft: 'Turn left', left: (m) => `Turn left in ${m} m`,
    turnRight: 'Turn right', right: (m) => `Turn right in ${m} m`,
    turnBack: 'Turn around', back: (m) => `Turn around in ${m} m`,
    here: 'You are there', ahead: (m) => `Your destination is ahead, ${m} m`,
    offCampus: 'You seem to be outside the village. Navigation starts when you reach the village paths.',
    noRoute: 'No route from here. Try moving closer to a path.',
    inaccurate: (m) => `Your location is not accurate yet (±${m} m). Stand in an open spot for a moment.`,
    remaining: (m, min) => `${m} m left · about ${min} min walk`,
    waiting: (m) => `Waiting for a more accurate location (±${m} m)…`,
    noPermission: 'No permission for your location. Allow location in the browser settings and try again. You can also use the map without it.',
    noFix: 'Cannot get your location right now. Check that location (GPS) is on in your phone.',
    simMode: 'Test mode: tap the map to set where you are.',
    noGeolocation: 'This browser does not give a location.',
    nearestShelter: 'Nearest shelter to me',
    findingYou: 'Finding your location…',
    planFor: (c) => `The school's shelter plan for ${c}:`,
    firstStop: 'First stop',
    shelter: 'Shelter',
    route: 'Route',
    otherClass: 'Another class',
    whichClass: 'Students: which class are you in now?',
    allShelters: 'All shelters',
    shareTitle: (name) => `Navigate to ${name}`,
    copied: 'Link copied.',
    loadFailed: 'Could not load the village map. Check your connection and refresh.',
  },
  ru: {
    title: 'Навигация Алоней Ицхак',
    description: 'Навигация в молодёжной деревне Алоней Ицхак: выберите кабинет и идите по карте и стрелке.',
    map: 'Карта деревни',
    search: 'Куда идём? Название или номер кабинета',
    clear: 'Очистить поиск',
    sos: 'Тревога · в убежище',
    language: 'Язык',
    orientOn: 'Поворачивать карту по направлению взгляда',
    orientOff: 'Север вверху',
    toSatellite: 'Спутниковый снимок',
    toMap: 'Обычная карта',
    locate: 'Моё местоположение',
    open: 'Открыть панель',
    collapse: 'Свернуть панель, навигация продолжается',
    hint: 'Стрелка показывает по северу карты, потому что компас телефона выключен.',
    start: 'Начать навигацию',
    stop: 'Завершить навигацию',
    cancel: 'Отмена',
    compass: 'Включить компас',
    share: 'Поделиться ссылкой',
    arrived: 'Вы на месте',
    close: 'Закрыть',
    alarmTitle: 'Тревога: идём в убежище',
    kind_class: 'Классы', kind_office: 'Персонал и кабинеты', kind_service: 'Службы деревни',
    kind_shelter: 'Убежища', kind_toilet: 'Туалеты', kind_sport: 'Спорт',
    kind_landmark: 'Здания и ориентиры', kind_room: 'Кабинет',
    photoCredit: 'Аэрофотоснимок деревни: GovMap, Картографическая служба Израиля',
    room: (n) => `Кабинет ${n}`,
    rooms: (a, b) => `Кабинеты ${a}–${b}`,
    className: (grade, n) => `Класс ${grade}-${n}`,
    group: (n) => `Мест: ${n}. Нажмите, чтобы приблизить`,
    groupAlt: (n) => `Мест: ${n}`,
    loading: 'Загружаем карту деревни…',
    notFound: 'Такой кабинет не найден. Попробуйте другое название или номер.',
    accessible: '♿ Доступно для инвалидной коляски',
    notAccessible: 'Недоступно для инвалидной коляски',
    approx: 'Место на карте приблизительное и ещё проверяется.',
    entrance: (name) => `Вход: ${name}`,
    straight: (m) => `Идите прямо ${m} м`,
    turnLeft: 'Поверните налево', left: (m) => `Через ${m} м поверните налево`,
    turnRight: 'Поверните направо', right: (m) => `Через ${m} м поверните направо`,
    turnBack: 'Развернитесь', back: (m) => `Через ${m} м развернитесь`,
    here: 'Вы на месте', ahead: (m) => `Цель впереди, ещё ${m} м`,
    offCampus: 'Похоже, вы за пределами деревни. Навигация начнётся, когда вы выйдете на дорожки деревни.',
    noRoute: 'Отсюда маршрут не найден. Подойдите ближе к дорожке.',
    inaccurate: (m) => `Местоположение пока неточное (±${m} м). Постойте немного на открытом месте.`,
    remaining: (m, min) => `Осталось ${m} м · около ${min} мин пешком`,
    waiting: (m) => `Ждём более точного местоположения (±${m} м)…`,
    noPermission: 'Нет разрешения на местоположение. Разрешите его в настройках браузера и попробуйте снова. Картой можно пользоваться и без него.',
    noFix: 'Сейчас не удаётся определить местоположение. Проверьте, что геолокация (GPS) включена в телефоне.',
    simMode: 'Режим проверки: нажмите на карту, чтобы указать, где вы.',
    noGeolocation: 'Этот браузер не даёт местоположение.',
    nearestShelter: 'Ближайшее ко мне убежище',
    findingYou: 'Определяем ваше местоположение…',
    planFor: (c) => `План убежищ школы, ${c}:`,
    firstStop: 'Первая точка',
    shelter: 'Убежище',
    route: 'Маршрут',
    otherClass: 'Другой класс',
    whichClass: 'Ученики: в каком вы сейчас классе?',
    allShelters: 'Все убежища',
    shareTitle: (name) => `Маршрут: ${name}`,
    copied: 'Ссылка скопирована.',
    loadFailed: 'Не удалось загрузить карту деревни. Проверьте соединение и обновите страницу.',
  },
};

const GRADES = { 'ז': 7, 'ח': 8, 'ט': 9, 'י': 10, 'יא': 11, 'יב': 12 };
const CLASS = /^(יא|יב|ז|ח|ט|י)(\d)$/;
const ROOM = /^חדר\s+(ש?\d+ש?)$/;
const ROOMS = /^חדרים\s+(\d+)\s*[–-]\s*(\d+)$/;

/** The language to show: ?lang= first, then the one saved on the phone, else Hebrew. */
export function pickLanguage(param, saved) {
  if (LANGS.includes(param)) return param;
  if (LANGS.includes(saved)) return saved;
  return 'he';
}

/**
 * t(key, ...args): an interface text. name(text): a place or room name from the data, in the
 * chosen language; parts joined with " · " are translated one by one.
 */
export function translator(lang, names = {}) {
  const strings = STRINGS[lang] || STRINGS.he;
  const t = (key, ...args) => {
    const s = strings[key] ?? STRINGS.he[key];
    return typeof s === 'function' ? s(...args) : s;
  };
  const part = (p) => {
    if (lang === 'he') return p;
    const known = names[p]?.[lang];
    if (known) return known;
    let m = CLASS.exec(p);
    if (m) return t('className', GRADES[m[1]], m[2]);
    m = ROOM.exec(p);
    if (m) return t('room', m[1]);
    m = ROOMS.exec(p);
    if (m) return t('rooms', m[1], m[2]);
    return p;
  };
  const name = (text) => (text ? text.split(' · ').map(part).join(' · ') : text);
  return { lang, dir: lang === 'he' ? 'rtl' : 'ltr', t, name };
}
