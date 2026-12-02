import mongoose from 'mongoose';
import Event, { EVENT_ORIGIN, EVENT_STATUS } from '../../models/Event.js';
import EventType from '../../models/EventType.js';
import OrganizingGroup from '../../models/OrganizingGroup.js';
import { adminEventCreateSchema } from '../../validation/eventSchema.js';
import { isProfane } from '../moderation/profanity.js';
import { createEvent, createType } from '../../modules/events/events.admin.service.js';

// Bulk import of events from a JSON file (Phase 17): the owner's list, created as the admin would
// create them in the panel (same validation, venue saving and map-spot rule), marked origin "import".
// Pure parsing lives in `parseRow` (unit-tested); `importEvents` does the database work and, without
// `apply`, writes nothing.

const IST = '+05:30';

// Types the import may create when the file names one the database lacks.
const NEW_TYPE_STYLE = {
  social: ['🥂', '#ff7a9c'],
  games: ['🎲', '#9b7bff'],
  sports: ['🏸', '#2fcf6a'],
  food: ['🍜', '#ffcf1f'],
};
const norm = (s) =>
  String(s ?? '')
    .trim()
    .toLowerCase();

/** "2026-12-06" + "20:00" (IST) → Date; null when unreadable. */
export const istDate = (date, time) => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(time ?? '').trim());
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date ?? '').trim()) || !m) return null;
  const d = new Date(`${String(date).trim()}T${m[1].padStart(2, '0')}:${m[2]}:00${IST}`);
  return Number.isNaN(d.getTime()) ? null : d;
};

/**
 * price: null/"" → not sure; 0/"free" → free; a plain number ("500", "₹500") → paid with that amount;
 * any other text ("Monthly pass ₹399", "₹500-₹1,000") → shown as the price note (paid when it holds a
 * number, else not sure). `note` (row.priceNote) is added to the note when given.
 */
export const priceOf = (price, note = '') => {
  const extra = String(note ?? '').trim();
  const text = String(price ?? '').trim();
  if (!text) return { kind: 'unknown', amountInr: null, note: extra };
  if (norm(text) === 'free' || Number(text) === 0)
    return { kind: 'free', amountInr: null, note: extra };
  if (/^[₹\s\d.,]+$/.test(text)) {
    const n = Number(text.replace(/[^\d.]/g, ''));
    if (Number.isFinite(n) && n > 0) return { kind: 'paid', amountInr: Math.round(n), note: extra };
  }
  return { kind: /\d/.test(text) ? 'paid' : 'unknown', amountInr: null, note: extra || text };
};

const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
/**
 * repeats: "once" (or empty) → null; "daily" → every day; "weekly" → the weekday of `date`; or a list
 * such as "mon,wed,fri". `until` (YYYY-MM-DD, optional) ends the series. → { recurrence } | { error }.
 */
export const recurrenceOf = (repeats, date, until) => {
  const text = norm(repeats);
  if (!text || ['once', 'one-off', 'none'].includes(text)) return { recurrence: null };
  let weekdays;
  if (text === 'daily') weekdays = [0, 1, 2, 3, 4, 5, 6];
  else if (text === 'weekly') {
    const d = istDate(date, '12:00');
    if (!d) return { error: 'weekly needs a readable date' };
    weekdays = [new Date(d.getTime() + 5.5 * 3600_000).getUTCDay()];
  } else {
    weekdays = text.split(/[\s,]+/).map((w) => DAYS.indexOf(w.slice(0, 3)));
    if (!weekdays.length || weekdays.includes(-1))
      return {
        error: `repeats "${repeats}" is not understood (use once, daily, weekly or mon,wed,fri)`,
      };
  }
  const end = until == null || until === '' ? null : String(until).trim();
  if (end && !/^\d{4}-\d{2}-\d{2}$/.test(end)) return { error: 'until must be YYYY-MM-DD' };
  return { recurrence: { weekdays: [...new Set(weekdays)].sort(), until: end } };
};

/**
 * One file row → { body, problems, inferred }. `body` is the admin-create payload without `type` and
 * `group` (the caller resolves those). An end before the start means after midnight.
 */
export const parseRow = (row) => {
  const problems = [];
  const inferred = [];
  const startsAt = istDate(row.date, row.start);
  let endsAt = istDate(row.date, row.end);
  if (!startsAt) problems.push('date or start time unreadable');
  if (startsAt && !endsAt) {
    endsAt = new Date(startsAt.getTime() + 2 * 3600_000);
    inferred.push('end = start + 2h');
  } else if (startsAt && endsAt <= startsAt) endsAt = new Date(endsAt.getTime() + 24 * 3600_000);
  const given = (v) => v != null && String(v).trim() !== '';
  const hasSpot =
    given(row.lat) &&
    given(row.lng) &&
    Number.isFinite(Number(row.lat)) &&
    Number.isFinite(Number(row.lng));
  if ((given(row.lat) || given(row.lng)) && !hasSpot)
    problems.push('lat and lng must both be numbers');
  if (!hasSpot) inferred.push('no coordinates: saved as a draft to place on the map');
  const price = priceOf(row.price, row.priceNote);
  if (price.kind === 'unknown' && !price.note) inferred.push('price = not sure');
  const body = {
    title: String(row.title ?? '').trim(),
    description: String(row.description ?? '').trim(),
    startsAt,
    endsAt,
    place: {
      name: String(row.venueName ?? '').trim(),
      address: String(row.address ?? '').trim(),
      area: String(row.area ?? '').trim(),
      ...(hasSpot ? { lng: Number(row.lng), lat: Number(row.lat) } : {}),
    },
    price,
    sourceUrl: String(row.sourceUrl ?? '').trim(),
    saveVenue: true,
    status: hasSpot ? EVENT_STATUS.PUBLISHED : EVENT_STATUS.DRAFT,
  };
  if (isProfane(`${body.title} ${body.description} ${body.place.name}`))
    problems.push('fails the profanity filter');
  const rec = recurrenceOf(row.repeats, row.date, row.until);
  if (rec.error) problems.push(rec.error);
  else if (rec.recurrence) body.recurrence = rec.recurrence;
  return {
    body,
    problems,
    inferred,
    typeName: String(row.type ?? '').trim(),
    groupName: String(row.group ?? '').trim(),
  };
};

/**
 * Import `rows`. Returns one result per row: { title, action: 'create' | 'skip' | 'error', note, inferred }.
 * Throws when the group or the admin cannot be found. Nothing is written unless `apply`.
 */
export const importEvents = async (rows, { adminId, apply = false } = {}) => {
  const types = await EventType.find().lean();
  const typeByName = new Map(
    types.flatMap((t) => [
      [norm(t.name), t],
      [norm(t.slug), t],
    ]),
  );
  const groups = await OrganizingGroup.find({ status: 'active' }).select('name').lean();
  const groupByName = new Map(groups.map((g) => [norm(g.name), g]));
  const missingGroups = [
    ...new Set(
      rows.map((r) => String(r.group ?? '').trim()).filter((n) => n && !groupByName.has(norm(n))),
    ),
  ];
  if (missingGroups.length)
    throw new Error(
      `These groups don't exist (create them in the admin panel first): ${missingGroups.join(', ')}`,
    );

  const results = [];
  for (const row of rows) {
    const parsed = parseRow(row);
    const { body, problems, inferred } = parsed;
    const out = {
      title: body.title,
      date: row.date,
      venue: body.place.name,
      inferred,
      action: 'create',
      note: '',
    };
    const fail = (note) => results.push({ ...out, action: 'error', note });
    if (problems.length) {
      fail(problems.join('; '));
      continue;
    }
    // A type the database lacks is created on apply (and shown as such on a dry run).
    let type = typeByName.get(norm(parsed.typeName));
    let newType = false;
    if (!type) {
      if (!parsed.typeName) {
        fail('no type');
        continue;
      }
      newType = true;
      type = apply
        ? await createType({
            name: parsed.typeName,
            emoji: (NEW_TYPE_STYLE[norm(parsed.typeName)] || [])[0] || '✨',
            color: (NEW_TYPE_STYLE[norm(parsed.typeName)] || [])[1] || '#ef7396',
            shade: 'other',
          })
        : { _id: new mongoose.Types.ObjectId() };
      if (apply) typeByName.set(norm(parsed.typeName), type);
      else typeByName.set(norm(parsed.typeName), { ...type, wouldCreate: true });
    } else if (type.wouldCreate) newType = true;
    if (newType) inferred.push(`new type "${parsed.typeName}"`);

    const group = parsed.groupName ? groupByName.get(norm(parsed.groupName)) : null;
    const payload = {
      ...body,
      type: String(type._id),
      ...(group ? { group: String(group._id) } : {}),
    };
    const { error } = adminEventCreateSchema.validate(payload, { abortEarly: true });
    if (error) {
      fail(error.message);
      continue;
    }
    const dupe = await Event.exists({
      title: body.title,
      startsAt: body.startsAt,
      venueName: body.place.name,
      area: body.place.area, // two branches of one chain differ by area
      status: { $ne: EVENT_STATUS.CANCELLED },
    });
    if (dupe) {
      results.push({ ...out, action: 'skip', note: 'already exists' });
      continue;
    }
    if (apply) {
      try {
        const event = await createEvent(payload, adminId, { origin: EVENT_ORIGIN.IMPORT });
        out.note = `${event.status}, id ${event._id}`;
      } catch (err) {
        fail(err.message);
        continue;
      }
    } else
      out.note = `would ${body.status === EVENT_STATUS.PUBLISHED ? 'publish' : 'save as draft'}`;
    results.push(out);
  }
  return results;
};
