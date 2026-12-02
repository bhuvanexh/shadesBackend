import mongoose from 'mongoose';
import Event, { EVENT_STATUS } from '../../models/Event.js';
import EventGoing from '../../models/EventGoing.js';
import User from '../../models/User.js';
import ApiError from '../../utils/ApiError.js';
import { DAY_MS, dayKey } from '../../services/events/time.js';
import {
  expand,
  isRecurring,
  nextOccurrence,
  occurrenceKey,
  occurrenceOn,
  occursOn,
  parseOccurrenceKey,
} from '../../services/events/recurrence.js';
import { blockedIdsFor } from '../people/people.service.js';
import { GROUP_POPULATE, groupSummary } from '../../services/groups/groupSummary.js';

// Shared event queries: occurrences in a window, one occurrence by key, and who's going.

export const TYPE_FIELDS = 'name slug emoji color shade';
export const GOING_PREVIEW = 3;
const MAX_EVENT_DAYS = 14; // longest event (admin); occurrences are found this far back

/**
 * Occurrences overlapping [from, to) of events with one of `statuses` (published by default)
 * → [{ event, date, startsAt, endsAt }], oldest first.
 */
export const occurrencesBetween = async (
  from,
  to,
  { filter = {}, statuses = [EVENT_STATUS.PUBLISHED] } = {},
) => {
  const fromMs = new Date(from).getTime();
  const toDate = new Date(to);
  const events = await Event.find({
    ...filter,
    status: { $in: statuses },
    startsAt: { $lt: toDate },
    $or: [
      { recurrence: null, endsAt: { $gt: new Date(fromMs) } },
      {
        'recurrence.weekdays.0': { $exists: true },
        $or: [
          { 'recurrence.until': null },
          { 'recurrence.until': { $gte: dayKey(fromMs - MAX_EVENT_DAYS * DAY_MS) } },
        ],
      },
    ],
  })
    .populate('type', TYPE_FIELDS)
    .populate('group', GROUP_POPULATE)
    .lean();
  return events
    .flatMap((event) => expand(event, fromMs, toDate).map((occ) => ({ event, ...occ })))
    .sort((a, b) => a.startsAt - b.startsAt);
};

// A repeating event (daily, weekly) shows only its next date in lists and counts, so one daily
// series is one plan on the globe, not ninety (Phase 20 showed two; owner, Phase 30: one). The full
// date list stays on the event page.
export const SERIES_CAP = 1;
/** Keep at most `n` occurrences of each repeating event, in the order given (nearest first). */
export const capSeries = (occurrences, n = SERIES_CAP) => {
  const seen = new Map();
  return occurrences.filter((o) => {
    if (!isRecurring(o.event)) return true;
    const key = String(o.event._id);
    const count = seen.get(key) || 0;
    seen.set(key, count + 1);
    return count < n;
  });
};

/**
 * One occurrence by its key ('<id>' or '<id>_<YYYYMMDD>'). Without a date, a weekly event
 * resolves to its next occurrence (or its first, once the series is over).
 */
export const findOccurrence = async (
  key,
  { statuses = [EVENT_STATUS.PUBLISHED], now = new Date() } = {},
) => {
  const { id, date } = parseOccurrenceKey(key);
  if (!mongoose.isValidObjectId(id)) throw new ApiError(404, 'Event not found');
  const event = await Event.findOne({ _id: id, status: { $in: statuses } })
    .populate('type', TYPE_FIELDS)
    .populate('group', GROUP_POPULATE)
    .lean();
  if (!event) throw new ApiError(404, 'Event not found');
  if (date) {
    if (!occursOn(event, date)) throw new ApiError(404, 'Event not found');
    return isRecurring(event)
      ? { event, ...occurrenceOn(event, date) }
      : { event, date, startsAt: event.startsAt, endsAt: event.endsAt };
  }
  if (!isRecurring(event))
    return { event, date: dayKey(event.startsAt), startsAt: event.startsAt, endsAt: event.endsAt };
  const next = nextOccurrence(event, now);
  return { event, ...(next || occurrenceOn(event, dayKey(event.startsAt))) };
};

/** The next `n` dates of a weekly series (for the card and the admin editor). */
export const upcomingDates = (event, now = new Date(), n = 6, days = 120) => {
  if (!isRecurring(event)) return [];
  return expand(event, now, new Date(now).getTime() + days * DAY_MS)
    .slice(0, n)
    .map((o) => o.date);
};

const pairKey = (eventId, date) => `${eventId}|${date}`;

/**
 * Who's going, for many occurrences at once → Map(pairKey → { count, mine, preview }).
 * Everyone sees counts; signed-in viewers also get a few avatars, without anyone blocked
 * either way (spec §18 rule 3).
 */
export const goingFor = async (occurrences, viewer) => {
  const out = new Map();
  if (!occurrences.length) return out;
  const ids = [...new Set(occurrences.map((o) => String(o.event._id)))];
  const dates = [...new Set(occurrences.map((o) => o.date))];
  const rows = await EventGoing.find({ eventId: { $in: ids }, date: { $in: dates } })
    .sort({ createdAt: -1 })
    .select('eventId userId date')
    .lean();
  const wanted = new Set(occurrences.map((o) => pairKey(o.event._id, o.date)));
  const blocked = viewer ? await blockedIdsFor(viewer._id) : new Set();
  const previewIds = new Set();
  for (const row of rows) {
    const key = pairKey(row.eventId, row.date);
    if (!wanted.has(key)) continue;
    const entry = out.get(key) || { count: 0, mine: false, previewIds: [] };
    entry.count += 1;
    const uid = String(row.userId);
    if (viewer && uid === String(viewer._id)) entry.mine = true;
    else if (viewer && !blocked.has(uid) && entry.previewIds.length < GOING_PREVIEW * 2) {
      entry.previewIds.push(uid);
      previewIds.add(uid);
    }
    out.set(key, entry);
  }
  const users = previewIds.size
    ? await User.find({ _id: { $in: [...previewIds] }, isActive: true })
        .select('username avatarId')
        .lean()
    : [];
  const byId = new Map(users.map((u) => [String(u._id), u]));
  for (const entry of out.values()) {
    entry.preview = entry.previewIds
      .map((uid) => byId.get(uid))
      .filter(Boolean)
      .slice(0, GOING_PREVIEW)
      .map((u) => ({ _id: String(u._id), username: u.username, avatarId: u.avatarId }));
    delete entry.previewIds;
  }
  return out;
};

/** Public shape of one occurrence. */
export const toPublicOccurrence = (occ, { going, viewer, now = new Date() } = {}) => {
  const { event } = occ;
  const recurring = isRecurring(event);
  const g = going?.get(pairKey(event._id, occ.date)) || { count: 0, mine: false, preview: [] };
  const savedIds = new Set((viewer?.savedEvents || []).map(String));
  return {
    _id: occurrenceKey(event._id, recurring ? occ.date : null),
    eventId: String(event._id),
    date: occ.date,
    title: event.title,
    description: event.description,
    type: event.type,
    group: groupSummary(event.group),
    startsAt: occ.startsAt,
    endsAt: occ.endsAt,
    venueName: event.venueName,
    area: event.area,
    address: event.address || '',
    approximate: Boolean(event.approximate),
    location: event.location || null,
    price: event.price,
    sourceUrl: event.sourceUrl,
    recurrence: recurring
      ? { weekdays: event.recurrence.weekdays, until: event.recurrence.until || null }
      : null,
    nextDates: recurring ? upcomingDates(event, now) : undefined,
    interestCount: g.count,
    isInterested: g.mine,
    going: viewer ? g.preview : [],
    isSaved: savedIds.has(String(event._id)),
  };
};
