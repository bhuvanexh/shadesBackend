import { isProfane } from '../moderation/profanity.js';
import { DAY_MS, addDays, dayKey, isDayKey, weekdayOf } from '../events/time.js';
import { priceOf, recurrenceOf } from '../events/importEvents.js';

// Our own checks on what the AI read (Phase 31). Pure: one AI event → the draft's editable
// `fields`, its reference `meta` and its status. Nothing the AI says is trusted blindly: bad dates,
// placeholder midnights and far-off years are dropped or flagged, and the AI's address stays in
// meta (it's never used for the map: the venue is matched separately).

export const AHEAD_DAYS = 120;
const UNSURE_BELOW = 0.7;
const EMPTY = new Set(['', 'null', 'none', 'n/a', 'na', 'unknown', 'not stated', 'not mentioned', '-']);

export const text = (v, max) => {
  if (v == null || typeof v === 'object') return '';
  const s = String(v).replace(/\s+/g, ' ').trim();
  return EMPTY.has(s.toLowerCase()) ? '' : s.slice(0, max);
};

export const timeOf = (v) => {
  const m = /^(\d{1,2})[:.](\d{2})$/.exec(text(v, 10));
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) return null;
  return `${String(h).padStart(2, '0')}:${m[2]}`;
};

const httpsUrl = (v) => {
  const s = text(v, 500);
  try {
    const u = new URL(s);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.toString() : '';
  } catch {
    return '';
  }
};

const FIELD_ALIASES = {
  start_time: 'start',
  starttime: 'start',
  time: 'start',
  end_time: 'end',
  venue_name: 'venue',
  venuename: 'venue',
  venue: 'venue',
  price_text: 'price',
  price: 'price',
  date: 'date',
  title: 'title',
  address: 'address',
  area: 'area',
};
const normaliseMissing = (list) =>
  [...new Set((Array.isArray(list) ? list : []).map((f) => FIELD_ALIASES[String(f).toLowerCase()] || null))].filter(Boolean);

const priceFrom = (raw) => {
  const t = text(raw, 80);
  if (/^free\b/i.test(t) && !/\d/.test(t)) return { kind: 'free', amountInr: null, note: t.toLowerCase() === 'free' ? '' : t };
  const p = priceOf(t);
  return { kind: p.kind, amountInr: p.amountInr ?? null, note: (p.note || '').slice(0, 80) };
};

const REPEAT_TO_IMPORT = { daily: 'daily', weekly: 'weekly', weekdays: 'mon,tue,wed,thu,fri' };

/** The closest of our types for the AI's guess (name or slug, case-insensitive). */
export const matchType = (guess, types) => {
  const g = text(guess, 60).toLowerCase();
  if (!g) return null;
  const exact = types.find((t) => t.name.toLowerCase() === g || t.slug === g);
  if (exact) return exact;
  return (
    types.find((t) => t.name.toLowerCase().includes(g) || g.includes(t.name.toLowerCase())) || null
  );
};

/**
 * One AI event → { fields, meta, status }.
 *   ctx: { postedAt, now, types: [{ _id, name, slug }], group, permalink }
 */
export const normalizeEvent = (ai = {}, ctx = {}) => {
  const now = ctx.now || new Date();
  const today = dayKey(now);
  const posted = ctx.postedAt ? dayKey(ctx.postedAt) : today;
  const warnings = [];
  const unsure = new Set();

  // Date
  let date = text(ai.date, 10);
  if (date && !isDayKey(date)) {
    warnings.push(`The date "${date}" couldn't be read`);
    date = null;
  }
  if (date && date < addDays(posted, -1)) warnings.push('The date is before the post was published: check the year');

  // Repeat. A series whose first date has passed starts from its next date instead ("every Sunday
  // from 15 Nov", read on 3 Dec, starts on 6 Dec).
  let recurrence = null;
  const repeat = text(ai.repeat, 20).toLowerCase();
  if (REPEAT_TO_IMPORT[repeat]) {
    if (!date) warnings.push(`It repeats (${repeat}) but no first date was read`);
    else {
      const until = isDayKey(text(ai.until, 10)) ? text(ai.until, 10) : '';
      const r = recurrenceOf(REPEAT_TO_IMPORT[repeat], date, until);
      if (r.recurrence) {
        recurrence = r.recurrence;
        if (date < today) {
          let next = today;
          while (!recurrence.weekdays.includes(weekdayOf(next))) next = addDays(next, 1);
          if (!until || next <= until) {
            warnings.push(`Repeats: first date ${date} has passed, so it starts from ${next}`);
            date = next;
          }
        }
      }
    }
  }

  if (date && date < today) warnings.push('This date has already passed');
  if (date && new Date(`${date}T00:00:00+05:30`) - now > AHEAD_DAYS * DAY_MS) {
    warnings.push('More than 4 months away: check the year');
    unsure.add('date');
  }

  // Times (a midnight start is almost always a placeholder for "no time given")
  let start = timeOf(ai.start_time);
  let end = timeOf(ai.end_time);
  if (start === '00:00') {
    warnings.push('The AI gave a midnight start: treated as no time given');
    start = null;
    if (end === '23:59' || end === '00:00') end = null;
  }
  if (!start) end = null;

  const title = text(ai.title, 120);
  const description = text(ai.summary, 3000);
  const venueName = text(ai.venue_name, 150);
  const area = text(ai.area, 120);
  const type = matchType(ai.type, ctx.types || []);
  const kind = ai.kind === 'teaser' ? 'teaser' : 'announcement';

  const conf = {
    date: Number.isFinite(Number(ai.confidence?.date)) ? Number(ai.confidence.date) : null,
    venue: Number.isFinite(Number(ai.confidence?.venue)) ? Number(ai.confidence.venue) : null,
  };
  if (conf.date != null && conf.date < UNSURE_BELOW && date) unsure.add('date');
  if (conf.venue != null && conf.venue < UNSURE_BELOW && venueName) unsure.add('venue');

  if ([title, description, venueName, area].some((t) => t && isProfane(t))) {
    warnings.push('Some words fail the word filter: edit them before publishing');
    unsure.add('title');
  }

  const missing = new Set(normaliseMissing(ai.missing));
  if (!title) missing.add('title');
  if (!date) missing.add('date');
  if (!start) missing.add('start');
  if (!venueName) missing.add('venue');
  if (!type) missing.add('type');
  for (const f of ['title', 'date', 'start', 'venue']) if ({ title, date, start, venue: venueName }[f]) missing.delete(f);

  const fields = {
    title,
    description,
    type: type?._id || null,
    group: ctx.group || null,
    date: date || null,
    start,
    end,
    recurrence: recurrence || null,
    venueName,
    address: '',
    area,
    price: priceFrom(ai.price_text),
    sourceUrl: httpsUrl(ai.booking_url) || ctx.permalink || '',
  };

  const past = date && date < today;
  const status =
    kind === 'announcement' && title && date && start && venueName && !past ? 'ready' : 'incomplete';

  return {
    fields,
    status,
    meta: {
      kind,
      read: {
        title: text(ai.title, 200),
        date: text(ai.date, 20),
        start_time: text(ai.start_time, 20),
        end_time: text(ai.end_time, 20),
        repeat: text(ai.repeat, 20),
        until: text(ai.until, 20),
        venue_name: text(ai.venue_name, 200),
        address: text(ai.address, 300),
        area: text(ai.area, 120),
        city: text(ai.city, 40),
        price_text: text(ai.price_text, 120),
        booking_url: text(ai.booking_url, 500),
        type: text(ai.type, 60),
      },
      howToJoin: text(ai.how_to_join, 200),
      teaserNote: text(ai.teaser_note, 300),
      missing: [...missing],
      unsure: [...unsure],
      warnings,
      evidence: text(ai.evidence, 300),
      confidence: conf,
      typeGuess: text(ai.type, 60),
    },
  };
};
