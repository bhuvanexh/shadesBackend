// Event dates in India time (spec §7.4, AGENT_RULES §5). India has one fixed offset (UTC+5:30, no
// daylight saving), so day arithmetic on that offset is exact.
// A "day key" is an IST calendar date as 'YYYY-MM-DD'.

export const IST_OFFSET_MS = 330 * 60 * 1000;
export const DAY_MS = 24 * 60 * 60 * 1000;
export const DAY_KEY = /^\d{4}-\d{2}-\d{2}$/;
export const WINDOWS = Object.freeze(['today', 'tomorrow', 'weekend', 'week', 'upcoming']);
// "upcoming" is everything from today on, up to this many days ahead (the map's default, Phase 13h).
export const UPCOMING_DAYS = 90;

const toMs = (value) => (value instanceof Date ? value.getTime() : new Date(value).getTime());

/** IST calendar date of an instant → 'YYYY-MM-DD'. */
export const dayKey = (value) => new Date(toMs(value) + IST_OFFSET_MS).toISOString().slice(0, 10);

/** The instant IST midnight starts on `key`. */
export const istMidnight = (key) => {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d) - IST_OFFSET_MS);
};

export const addDays = (key, n) =>
  new Date(istMidnight(key).getTime() + n * DAY_MS + IST_OFFSET_MS).toISOString().slice(0, 10);

/** 0 = Sunday … 6 = Saturday, for an IST day key. */
export const weekdayOf = (key) => {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
};

/** Milliseconds since IST midnight of the instant's own IST day. */
export const msIntoDay = (value) => toMs(value) - istMidnight(dayKey(value)).getTime();

export const isDayKey = (key) => DAY_KEY.test(key || '') && dayKey(istMidnight(key)) === key;

/**
 * The named window around `now` (spec §7.4) → { from, to, days } where `to` is exclusive and
 * `days` lists the IST dates it covers.
 *   today     the rest of today's IST date (callers drop what has ended)
 *   tomorrow  the next IST date
 *   weekend   Saturday–Sunday on or after today; on a Sunday, just today
 *   week      today and the next six days (Phase 11: browsing what's coming up)
 *   upcoming  today and the next UPCOMING_DAYS - 1 days: every present and future plan
 */
export const windowFor = (name, now = new Date()) => {
  const today = dayKey(now);
  let start = today;
  let length = 1;
  if (name === 'tomorrow') start = addDays(today, 1);
  else if (name === 'weekend') {
    const wd = weekdayOf(today);
    if (wd === 0) length = 1;
    else if (wd === 6) length = 2;
    else {
      start = addDays(today, 6 - wd);
      length = 2;
    }
  } else if (name === 'week') length = 7;
  else if (name === 'upcoming') length = UPCOMING_DAYS;
  else if (name !== 'today') throw new Error(`Unknown window ${name}`);
  const days = Array.from({ length }, (_, i) => addDays(start, i));
  return { from: istMidnight(start), to: istMidnight(addDays(start, length)), days };
};
