import { DAY_MS, addDays, dayKey, istMidnight, msIntoDay, weekdayOf } from './time.js';

// Recurring events (spec §13): a weekly series on chosen IST weekdays with an optional end date,
// stored once and expanded at query time. Single dates are cancelled through `exceptions`.
//
// The series' startsAt/endsAt are its first occurrence: they give the start time of day (IST) and
// the length. An occurrence is identified by its IST start date.

export const isRecurring = (event) => Boolean(event?.recurrence?.weekdays?.length);

/** Occurrence key used in links and "I'm in": '<eventId>' or '<eventId>_<YYYYMMDD>'. */
export const occurrenceKey = (eventId, date) =>
  date ? `${eventId}_${date.replace(/-/g, '')}` : String(eventId);

/** '<id>_<YYYYMMDD>' → { id, date: 'YYYY-MM-DD' }; '<id>' → { id, date: null }. */
export const parseOccurrenceKey = (key) => {
  const [id, compact, extra] = String(key || '').split('_');
  if (extra !== undefined) return { id: '', date: null };
  if (!compact) return { id, date: null };
  if (!/^\d{8}$/.test(compact)) return { id: '', date: null };
  return { id, date: `${compact.slice(0, 4)}-${compact.slice(4, 6)}-${compact.slice(6, 8)}` };
};

/** Is `date` (IST day key) a live occurrence of the series? */
export const occursOn = (event, date) => {
  if (!isRecurring(event)) return dayKey(event.startsAt) === date;
  if (date < dayKey(event.startsAt)) return false;
  if (event.recurrence.until && date > event.recurrence.until) return false;
  if (!event.recurrence.weekdays.includes(weekdayOf(date))) return false;
  return !(event.exceptions || []).includes(date);
};

/** The occurrence of a series that starts on IST date `date` → { date, startsAt, endsAt }. */
export const occurrenceOn = (event, date) => {
  const length = new Date(event.endsAt).getTime() - new Date(event.startsAt).getTime();
  const start = istMidnight(date).getTime() + msIntoDay(event.startsAt);
  return { date, startsAt: new Date(start), endsAt: new Date(start + length) };
};

/**
 * Occurrences overlapping [from, to) → [{ date, startsAt, endsAt }], oldest first.
 * A one-off event is its own single occurrence. Occurrences that started the day before (late
 * nights past midnight) are included when they are still running at `from`.
 */
export const expand = (event, from, to) => {
  const fromMs = new Date(from).getTime();
  const toMs = new Date(to).getTime();
  const start = new Date(event.startsAt).getTime();
  const end = new Date(event.endsAt).getTime();
  if (!isRecurring(event)) {
    return start < toMs && end > fromMs
      ? [{ date: dayKey(event.startsAt), startsAt: new Date(start), endsAt: new Date(end) }]
      : [];
  }
  const out = [];
  const lengthDays = Math.ceil((end - start) / DAY_MS);
  const last = dayKey(toMs - 1);
  for (let date = dayKey(fromMs - lengthDays * DAY_MS); date <= last; date = addDays(date, 1)) {
    if (!occursOn(event, date)) continue;
    const occ = occurrenceOn(event, date);
    if (occ.startsAt.getTime() < toMs && occ.endsAt.getTime() > fromMs) out.push(occ);
  }
  return out;
};

/** The first occurrence that hasn't ended by `now`, looking ahead `days` days (or null). */
export const nextOccurrence = (event, now = new Date(), days = 120) => {
  const from = new Date(now).getTime();
  return expand(event, from, from + days * DAY_MS)[0] || null;
};
