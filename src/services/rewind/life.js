import { dayKey } from '../events/time.js';
import { FIRST_YEAR, LAST_YEAR } from './format.js';

// "Your life in Rewind" (Phase 40, spec §11.5). Pure: which years to show for a birth year, and
// which cards of a year make its highlight. Years are IST calendar years (AGENT_RULES §5).

export const MIN_BORN = 1940;
export const LIFE_AGES = Object.freeze([0, 10, 18, 21]);

/** The current IST year, capped to the last year Rewind covers. */
export const currentYear = (now = new Date()) =>
  Math.min(Number(dayKey(now).slice(0, 4)), LAST_YEAR);

export const isValidBorn = (born, now = new Date()) =>
  Number.isInteger(born) && born >= MIN_BORN && born <= currentYear(now);

/**
 * The years of a life Rewind can show: born, 10, 18, 21 and now, inside 1995–now.
 * Born before 1995: the first stop is 1995 ("you were 7"). Duplicates collapse to the first label.
 * → [{ year, age, label }], oldest first. label: 'born' | 'age' | 'start' | 'now'
 */
export const lifeYears = (born, now = new Date()) => {
  if (!isValidBorn(born, now)) return [];
  const last = currentYear(now);
  const stops = [];
  if (born < FIRST_YEAR) stops.push({ year: FIRST_YEAR, age: FIRST_YEAR - born, label: 'start' });
  for (const age of LIFE_AGES) {
    const year = born + age;
    if (year < FIRST_YEAR || year > last) continue;
    stops.push({ year, age, label: age === 0 ? 'born' : 'age' });
  }
  stops.push({ year: last, age: last - born, label: 'now' });
  const seen = new Set();
  return stops
    .sort((a, b) => a.year - b.year)
    .filter((s) => (seen.has(s.year) ? false : seen.add(s.year)));
};

// What makes a year's highlight, most nostalgic first. Losses and tragedies stay in the full year
// story; the life highlight is the warm version.
const HIGHLIGHT_ORDER = [
  'film',
  'song',
  'album',
  'launch',
  'vibe',
  'sport',
  'delhi',
  'world',
  'book',
];

/** Up to `max` cards for a life stop: the first card of each kind in HIGHLIGHT_ORDER, in that order. */
export const highlightCards = (cards, max = 3) => {
  const picked = [];
  for (const type of HIGHLIGHT_ORDER) {
    if (picked.length >= max) break;
    const card = cards.find((c) => c.type === type && !picked.includes(c));
    if (card) picked.push(card);
  }
  return picked;
};
