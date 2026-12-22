import Event, { EVENT_STATUS } from '../../models/Event.js';
import EventType from '../../models/EventType.js';
import EventGoing from '../../models/EventGoing.js';
import EventSolo from '../../models/EventSolo.js';
import User from '../../models/User.js';
import ApiError from '../../utils/ApiError.js';
import { DAY_MS, dayKey, windowFor } from '../../services/events/time.js';
import {
  isRecurring,
  nextOccurrence,
  occurrenceOn,
  occursOn,
} from '../../services/events/recurrence.js';
import { blockedIdsFor } from '../people/people.service.js';
import {
  findOccurrence,
  goingFor,
  capSeries,
  occurrencesBetween,
  toPublicOccurrence,
  TYPE_FIELDS,
} from './events.query.js';
import { GROUP_POPULATE } from '../../services/groups/groupSummary.js';

// Public events (spec §7.4, §13): occurrences in a window, one occurrence, I'm in, Save.

export const MAX_RANGE_DAYS = 31;

/**
 * Active types, each with how many plans it has in the next 30 days (`upcoming`), so the filters
 * can offer only the categories that actually have something coming up (Phase 11).
 */
export const UPCOMING_TYPE_DAYS = 30;
export const listTypes = async (now = new Date()) => {
  const types = await EventType.find({ active: true }).sort({ sortOrder: 1, name: 1 }).lean();
  const occ = await occurrencesBetween(now, new Date(now.getTime() + UPCOMING_TYPE_DAYS * DAY_MS));
  const counts = new Map();
  const capped = new Set(capSeries(occ.filter((o) => o.endsAt > now)));
  for (const o of occ) {
    if (o.endsAt <= now) continue;
    if (!capped.has(o)) continue;
    const id = String(o.event.type?._id || o.event.type);
    counts.set(id, (counts.get(id) || 0) + 1);
  }
  return types.map((t) => ({ ...t, upcoming: counts.get(String(t._id)) || 0 }));
};

/** The requested range: a named window, or from/to (default: today, IST). */
export const rangeOf = ({ window, from, to } = {}, now = new Date()) => {
  if (window || (!from && !to)) {
    const w = windowFor(window || 'today', now);
    return { from: w.from, to: w.to, days: w.days, window: window || 'today' };
  }
  const start = from ? new Date(from) : now;
  const end = to ? new Date(to) : new Date(start.getTime() + DAY_MS);
  if (end <= start) throw new ApiError(400, '`to` must be after `from`');
  if (end - start > MAX_RANGE_DAYS * DAY_MS)
    throw new ApiError(400, `Ask for at most ${MAX_RANGE_DAYS} days at a time`);
  return { from: start, to: end, days: null, window: null };
};

/**
 * Published occurrences in the range that haven't ended yet, oldest first.
 * Filters: type (id) and shade (the type's shade).
 */
export const listEvents = async (query = {}, viewer = null, now = new Date()) => {
  const { from, to } = rangeOf(query, now);
  const filter = {};
  if (query.type) filter.type = query.type;
  else if (query.shade) {
    const types = await EventType.find({ shade: query.shade }).select('_id').lean();
    filter.type = { $in: types.map((t) => t._id) };
  }
  const live = (await occurrencesBetween(from, to, { filter })).filter((o) => o.endsAt > now);
  // Named windows (the globe, the catalogue) show a repeating event's next two dates; an explicit
  // from/to range is returned exactly as asked.
  const occurrences = query.from || query.to ? live : capSeries(live);
  const going = await goingFor(occurrences, viewer, { taste: true });
  return occurrences.map((o) => toPublicOccurrence(o, { going, viewer, now }));
};

/** GET /events/:key — deep links (spec §13). */
export const getEvent = async (key, viewer = null, now = new Date()) => {
  const occ = await findOccurrence(key, { now });
  const going = await goingFor([occ], viewer, { taste: true });
  return toPublicOccurrence(occ, { going, viewer, now });
};

export const toggleInterest = async (key, userId) => {
  const occ = await findOccurrence(key);
  const where = { eventId: occ.event._id, userId, date: occ.date };
  const removed = await EventGoing.deleteOne(where);
  if (!removed.deletedCount) {
    try {
      await EventGoing.create(where);
    } catch (err) {
      if (err?.code !== 11000) throw err; // a double tap; already in
    }
  }
  const count = await EventGoing.countDocuments({ eventId: occ.event._id, date: occ.date });
  return { interested: !removed.deletedCount, count };
};

/** Who's going to one occurrence, without anyone blocked either way. */
export const listInterested = async (key, viewerId) => {
  const occ = await findOccurrence(key);
  const rows = await EventGoing.find({ eventId: occ.event._id, date: occ.date })
    .sort({ createdAt: -1 })
    .select('userId')
    .lean();
  const blocked = await blockedIdsFor(viewerId);
  const ids = rows.map((r) => String(r.userId)).filter((id) => !blocked.has(id));
  return User.find({ _id: { $in: ids }, isActive: true })
    .select('username pronouns avatarId location.localityName')
    .lean();
};

/**
 * Phase 52: Toggle discrete "Don't Go Solo" opt-in for one occurrence.
 * Returns { mine, count, unlocked } filtering out blocked users both ways.
 */
export const toggleSolo = async (key, userId) => {
  const occ = await findOccurrence(key);
  const where = { eventId: occ.event._id, userId, date: occ.date };
  const removed = await EventSolo.deleteOne(where);
  const mine = !removed.deletedCount;
  if (mine) {
    try {
      await EventSolo.create(where);
    } catch (err) {
      if (err?.code !== 11000) throw err;
    }
  }
  const blocked = await blockedIdsFor(userId);
  const rows = await EventSolo.find({ eventId: occ.event._id, date: occ.date })
    .select('userId')
    .lean();
  const count = rows.filter(
    (r) => String(r.userId) === String(userId) || !blocked.has(String(r.userId)),
  ).length;
  return {
    mine,
    count: count >= 1 ? count : 0,
    unlocked: Boolean(mine && count >= 2),
  };
};

/**
 * Phase 52: Server-enforced solo lobby roster. Only accessible when the viewer has opted in
 * themselves AND at least one other unblocked active user has opted in (`count >= 2`).
 */
export const listSoloCrew = async (key, viewerId) => {
  const occ = await findOccurrence(key);
  const rows = await EventSolo.find({ eventId: occ.event._id, date: occ.date })
    .sort({ createdAt: 1 })
    .select('userId')
    .lean();
  const mine = rows.some((r) => String(r.userId) === String(viewerId));
  if (!mine) {
    throw new ApiError(
      403,
      'Opt into "Going solo" first to unlock the solo table.',
      [],
      'SOLO_NOT_JOINED',
    );
  }
  const blocked = await blockedIdsFor(viewerId);
  const ids = rows.map((r) => String(r.userId)).filter((id) => !blocked.has(id));
  const users = await User.find({ _id: { $in: ids }, isActive: true })
    .select('username pronouns avatarId location.localityName')
    .lean();
  if (users.length < 2) {
    throw new ApiError(
      403,
      'The solo table unlocks as soon as a second person opts in.',
      [],
      'SOLO_WAITING',
    );
  }
  return users;
};

/** Save applies to the whole event (a weekly series stays saved). */
export const toggleSave = async (key, userId) => {
  const occ = await findOccurrence(key);
  const id = occ.event._id;
  const user = await User.findById(userId).select('savedEvents');
  const saved = user.savedEvents.some((savedId) => String(savedId) === String(id));
  await User.updateOne(
    { _id: userId },
    saved ? { $pull: { savedEvents: id } } : { $addToSet: { savedEvents: id } },
  );
  return { saved: !saved };
};

/** Saved events, each at its next occurrence (or its last date once it's over). */
export const listSaved = async (userId, now = new Date()) => {
  const viewer = await User.findById(userId).select('savedEvents').lean();
  const events = await Event.find({
    _id: { $in: viewer?.savedEvents || [] },
    status: EVENT_STATUS.PUBLISHED,
  })
    .populate('type', TYPE_FIELDS)
    .populate('group', GROUP_POPULATE)
    .lean();
  const occurrences = events.map((event) => {
    const next = event.recurrence?.weekdays?.length ? nextOccurrence(event, now) : null;
    return next
      ? { event, ...next }
      : {
          event,
          date: dayKey(event.startsAt),
          startsAt: event.startsAt,
          endsAt: event.endsAt,
        };
  });
  const going = await goingFor(occurrences, { ...viewer, _id: userId });
  return occurrences
    .map((o) => toPublicOccurrence(o, { going, viewer: { ...viewer, _id: userId }, now }))
    .sort((a, b) => new Date(a.startsAt) - new Date(b.startsAt));
};

const PLANS_MAX = 20;
export const PAST_DAYS = 60; // how far back "Been to" looks

/** A saved event at its next occurrence, or null once it's over (one-off) or the series has ended. */
const upcomingOf = (event, now) => {
  if (event.recurrence?.weekdays?.length) {
    const next = nextOccurrence(event, now);
    return next ? { event, ...next } : null;
  }
  return event.endsAt > now
    ? { event, date: dayKey(event.startsAt), startsAt: event.startsAt, endsAt: event.endsAt }
    : null;
};

/**
 * GET /users/:username/plans (Phase 11): what someone does with events, in three lists —
 * `items` (going, upcoming), `interested` (saved events still ahead, minus the ones they're going
 * to) and `past` (dates they said they were in for that have now ended, last PAST_DAYS days, most
 * recent first). Signed-in viewers only (like "who's going"); hidden when the person turned it off
 * (showPlans, which covers all three); blocked either way → 404. The person always sees their own
 * lists (with `hidden` telling them others can't).
 */
export const listPlans = async (username, viewer, now = new Date()) => {
  const user = await User.findOne({
    username: String(username || '').toLowerCase(),
    isActive: true,
  })
    .select('_id showPlans savedEvents')
    .lean();
  if (!user) throw new ApiError(404, 'User not found');
  if (!viewer) return { visible: false, reason: 'signin', items: [], interested: [], past: [] };
  const self = String(viewer._id) === String(user._id);
  if (!self) {
    const blocked = await blockedIdsFor(viewer._id);
    if (blocked.has(String(user._id))) throw new ApiError(404, 'User not found');
    if (user.showPlans === false)
      return { visible: false, reason: 'hidden', items: [], interested: [], past: [] };
  }

  // Rows from PAST_DAYS ago on: the going list and "been to" come from the same query. Yesterday's
  // rows still matter for upcoming, since a late-night plan may still be running.
  const rows = await EventGoing.find({
    userId: user._id,
    date: { $gte: dayKey(now.getTime() - PAST_DAYS * DAY_MS) },
  })
    .select('eventId date')
    .lean();
  const savedIds = (user.savedEvents || []).map(String);
  const events = await Event.find({
    _id: { $in: [...new Set([...rows.map((r) => String(r.eventId)), ...savedIds])] },
    status: EVENT_STATUS.PUBLISHED,
  })
    .populate('type', TYPE_FIELDS)
    .populate('group', GROUP_POPULATE)
    .lean();
  const byId = new Map(events.map((e) => [String(e._id), e]));

  const attended = rows
    .map((row) => {
      const event = byId.get(String(row.eventId));
      if (!event) return null;
      if (!isRecurring(event))
        return { event, date: row.date, startsAt: event.startsAt, endsAt: event.endsAt };
      return occursOn(event, row.date) ? { event, ...occurrenceOn(event, row.date) } : null;
    })
    .filter(Boolean);
  const going = attended
    .filter((o) => o.endsAt > now)
    .sort((a, b) => a.startsAt - b.startsAt)
    .slice(0, PLANS_MAX);
  const past = attended
    .filter((o) => o.endsAt <= now)
    .sort((a, b) => b.startsAt - a.startsAt)
    .slice(0, PLANS_MAX);
  const goingEvents = new Set(going.map((o) => String(o.event._id)));
  const interested = savedIds
    .filter((id) => byId.has(id) && !goingEvents.has(id))
    .map((id) => upcomingOf(byId.get(id), now))
    .filter(Boolean)
    .sort((a, b) => a.startsAt - b.startsAt)
    .slice(0, PLANS_MAX);

  const goingMap = await goingFor([...going, ...interested, ...past], viewer);
  const shape = (list) => list.map((o) => toPublicOccurrence(o, { going: goingMap, viewer, now }));
  return {
    visible: true,
    hidden: self && user.showPlans === false,
    items: shape(going),
    interested: shape(interested),
    past: shape(past),
  };
};
