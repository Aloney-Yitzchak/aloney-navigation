/**
 * Small rules for the management page (admin.html), kept apart so they can be tested.
 * The Firestore rules enforce the same things on the server (firestore.rules).
 * Written with Claude (AI).
 */

export const SCHOOL_DOMAIN = 'a-y.org.il';

export const ROLE_LABELS = { teacher: 'מורה', management: 'הנהלה', admin: 'מנהל מערכת' };
export const LEVEL_LABELS = { 1: 'תלמיד', 2: 'מורה', 3: 'הנהלה' };
export const KIND_LABELS = {
  class: 'כיתה', office: 'משרד', service: 'שירות', toilet: 'שירותים', sport: 'ספורט', landmark: 'מבנה / ציון דרך',
};

/** An email as the roles list keeps it: trimmed and in lower case. */
export const normEmail = (s) => String(s ?? '').trim().toLowerCase();

/** Only school accounts can be on the roles list. */
export const validEmail = (s) => /^[^@\s]+@a-y\.org\.il$/.test(normEmail(s));

/** The place levels an editor at `level` may give a place: up to their own, at most 3. */
export const editableLevels = (level) => [1, 2, 3].filter((l) => l <= Math.min(level, 3));

/** Whether an editor at `level` may change or delete this place. */
export const canEditPlace = (level, place) => level >= 2 && level >= (place?.minLevel ?? 99);

/** Room numbers in natural order: 2, 10, 36, ש36. */
export const byRoomNumber = (a, b) => String(a).localeCompare(String(b), 'he', { numeric: true });

/** A latitude/longitude typed into a box: a number inside the village area, or null. */
export function coordinate(text, [min, max]) {
  const n = Number(String(text).trim());
  return Number.isFinite(n) && n >= min && n <= max ? n : null;
}
export const LAT_RANGE = [32.4, 32.6];
export const LNG_RANGE = [34.9, 35.1];

/** The fields of a row that changed, compared with what was loaded. */
export function changed(before, after) {
  const out = {};
  for (const [k, v] of Object.entries(after)) if ((before?.[k] ?? null) !== (v ?? null)) out[k] = v;
  return out;
}
