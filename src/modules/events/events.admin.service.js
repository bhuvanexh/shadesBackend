import mongoose from 'mongoose';
import Event, { EVENT_ORIGIN, EVENT_STATUS } from '../../models/Event.js';
import EventType from '../../models/EventType.js';
import EventGoing from '../../models/EventGoing.js';
import { NOTIFICATION_TYPES } from '../../models/Notification.js';
import ApiError from '../../utils/ApiError.js';
import { EMAIL_TYPES } from '../../services/email/templates.js';
import { findDuplicates } from '../../services/events/duplicates.js';
import { dayKey, DAY_MS } from '../../services/events/time.js';
import { expand, isRecurring, occurrenceKey, occursOn } from '../../services/events/recurrence.js';
import { notify } from '../notifications/notification.service.js';
import { buildEventFields } from './events.build.js';
import { occurrencesBetween, TYPE_FIELDS } from './events.query.js';
import { activateForEvent, rejectForEvent } from '../groups/groups.service.js';

// Admin console for events (spec §14): types, events, single-date cancels, submissions queue.

const PAGE = 50;
const DUP_WINDOW_MS = 90 * 60 * 1000;
const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const loadEvent = async (id) => {
  if (!mongoose.isValidObjectId(id)) throw new ApiError(404, 'Event not found');
  const event = await Event.findById(id);
  if (!event) throw new ApiError(404, 'Event not found');
  return event;
};

const populated = (id) =>
  Event.findById(id)
    .populate('type', TYPE_FIELDS)
    .populate('submittedBy', 'username avatarId')
    .populate('venue', 'name area')
    .populate('group', 'name slug emoji color status description links')
    .lean();

// ── Event types ──────────────────────────────────────────────────────────

export const listAllTypes = () =>
  EventType.find().sort({ active: -1, sortOrder: 1, name: 1 }).lean();

export const createType = async (body) => {
  const slug = (body.slug || body.name)
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  if (await EventType.exists({ slug }))
    throw new ApiError(409, 'A type with that name already exists');
  return EventType.create({ ...body, slug });
};

export const updateType = async (id, body) => {
  if (!mongoose.isValidObjectId(id)) throw new ApiError(404, 'Event type not found');
  const type = await EventType.findByIdAndUpdate(id, body, {
    returnDocument: 'after',
    runValidators: true,
  });
  if (!type) throw new ApiError(404, 'Event type not found');
  return type;
};

export const deleteType = async (id) => {
  if (await Event.exists({ type: id }))
    throw new ApiError(409, 'This type is used by events; archive it instead');
  const result = await EventType.findByIdAndDelete(id);
  if (!result) throw new ApiError(404, 'Event type not found');
  return { deleted: true };
};

// ── Events ───────────────────────────────────────────────────────────────

/** Series, not occurrences: one row per event. */
export const listEvents = async (
  { status, origin, type, q, when = 'upcoming', page = 1 },
  now = new Date(),
) => {
  const filter = {};
  if (status) filter.status = status;
  if (origin) filter.origin = origin;
  if (type) filter.type = type;
  if (q) filter.title = { $regex: escapeRegex(q), $options: 'i' };
  const today = dayKey(now);
  const live = [
    { recurrence: null, endsAt: { $gt: now } },
    { 'recurrence.weekdays.0': { $exists: true }, 'recurrence.until': null },
    { 'recurrence.weekdays.0': { $exists: true }, 'recurrence.until': { $gte: today } },
  ];
  if (when === 'upcoming') filter.$or = live;
  else if (when === 'past') filter.$nor = live;
  const [items, total] = await Promise.all([
    Event.find(filter)
      .sort({ startsAt: when === 'past' ? -1 : 1 })
      .skip((page - 1) * PAGE)
      .limit(PAGE)
      .populate('type', TYPE_FIELDS)
      .populate('submittedBy', 'username')
      .populate('group', 'name slug status')
      .lean(),
    Event.countDocuments(filter),
  ]);
  return { items, total, page, pageSize: PAGE };
};

/** One event with its next dates (for the recurrence editor: cancel or restore a date). */
export const getEvent = async (id, now = new Date()) => {
  await loadEvent(id);
  const event = await populated(id);
  let dates = [];
  if (isRecurring(event)) {
    const plain = { ...event, exceptions: [] };
    dates = expand(plain, now, now.getTime() + 56 * DAY_MS).map((o) => ({
      date: o.date,
      startsAt: o.startsAt,
      cancelled: (event.exceptions || []).includes(o.date),
    }));
  }
  return { ...event, dates };
};

export const createEvent = async (body, adminId, { origin = EVENT_ORIGIN.ADMIN } = {}) => {
  const { status, saveVenue, ...rest } = body;
  const fields = await buildEventFields(rest, { userId: adminId, saveVenue });
  if (status === EVENT_STATUS.PUBLISHED) assertPlaced(fields);
  const event = await Event.create({
    ...fields,
    status,
    origin,
    createdBy: adminId,
  });
  return populated(event._id);
};

export const updateEvent = async (id, body, adminId) => {
  const event = await loadEvent(id);
  const { saveVenue, ...rest } = body;
  const fields = await buildEventFields(rest, { existing: event, userId: adminId, saveVenue });
  event.set(fields);
  if (event.status === EVENT_STATUS.PUBLISHED) assertPlaced(event, { exact: false });
  await event.save();
  return populated(event._id);
};

// Publishing puts an event on the map, so it needs an exact spot (Phase 15): not missing, not just
// the centre of an area its submitter picked. A published event that already is placed can be
// edited freely.
const assertPlaced = (event, { exact = true } = {}) => {
  const placed = event.location?.coordinates?.length === 2;
  if (!placed || (exact && event.approximate))
    throw new ApiError(
      409,
      'Set the exact map spot (search our places, paste a Google Maps link or drop a pin) first',
      [],
      'LOCATION_REQUIRED',
    );
};

export const publishEvent = async (id) => {
  const event = await loadEvent(id);
  assertPlaced(event);
  event.status = EVENT_STATUS.PUBLISHED;
  await event.save();
  return populated(event._id);
};

export const cancelEvent = async (id) => {
  const event = await loadEvent(id);
  event.status = EVENT_STATUS.CANCELLED;
  await event.save();
  return { cancelled: true };
};

/** Cancel one date of a weekly event (spec §13 exceptions). */
export const cancelDate = async (id, date) => {
  const event = await loadEvent(id);
  if (!isRecurring(event))
    throw new ApiError(400, 'Only weekly events have single dates to cancel');
  if (!occursOn({ ...event.toObject(), exceptions: [] }, date))
    throw new ApiError(400, 'The event doesn’t happen on that date');
  await Event.updateOne({ _id: id }, { $addToSet: { exceptions: date } });
  await EventGoing.deleteMany({ eventId: id, date });
  return getEvent(id);
};

export const restoreDate = async (id, date) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new ApiError(400, 'Invalid date');
  await loadEvent(id);
  await Event.updateOne({ _id: id }, { $pull: { exceptions: date } });
  return getEvent(id);
};

// ── Submissions queue (spec §13, §14) ────────────────────────────────────

/**
 * Likely duplicates of an event among published events and other drafts: same shade, start within
 * ±90 min, venue within 300 m, similar title. Weekly events are compared date by date.
 */
export const duplicatesFor = async (event, now = new Date()) => {
  const shade = event.type?.shade;
  // Duplicates are judged by distance: an event nobody has placed yet can't be compared.
  if (!shade || !event.location?.coordinates) return [];
  const own = isRecurring(event)
    ? expand(event, now, now.getTime() + 28 * DAY_MS)
    : [{ date: dayKey(event.startsAt), startsAt: new Date(event.startsAt) }];
  const seen = new Map();
  for (const occ of own.slice(0, 8)) {
    const others = (
      await occurrencesBetween(
        occ.startsAt.getTime() - DUP_WINDOW_MS,
        occ.startsAt.getTime() + DUP_WINDOW_MS + 1,
        { statuses: [EVENT_STATUS.PUBLISHED, EVENT_STATUS.DRAFT] },
      )
    ).filter((o) => String(o.event._id) !== String(event._id) && o.event.location?.coordinates);
    const candidate = {
      shade,
      title: event.title,
      startsAt: occ.startsAt,
      coordinates: event.location.coordinates,
    };
    const found = findDuplicates(
      candidate,
      others.map((o) => ({
        occ: o,
        shade: o.event.type?.shade,
        title: o.event.title,
        startsAt: o.startsAt,
        coordinates: o.event.location.coordinates,
      })),
    );
    for (const { other, match } of found) {
      const key = occurrenceKey(
        other.occ.event._id,
        isRecurring(other.occ.event) ? other.occ.date : null,
      );
      if (seen.has(key)) continue;
      seen.set(key, {
        _id: key,
        eventId: String(other.occ.event._id),
        title: other.title,
        status: other.occ.event.status,
        startsAt: other.startsAt,
        venueName: other.occ.event.venueName,
        ...match,
      });
    }
  }
  return [...seen.values()];
};

export const queue = async (now = new Date()) => {
  const drafts = await Event.find({ status: EVENT_STATUS.DRAFT, origin: EVENT_ORIGIN.SUBMISSION })
    .sort({ createdAt: 1 })
    .limit(100)
    .populate('type', TYPE_FIELDS)
    .populate('submittedBy', 'username avatarId')
    .populate('group', 'name slug emoji color status description links')
    .lean();
  return Promise.all(drafts.map(async (d) => ({ ...d, duplicates: await duplicatesFor(d, now) })));
};

const tellSubmitter = async (event, approved, reason = '') => {
  if (!event.submittedBy) return;
  await notify(
    event.submittedBy,
    approved ? NOTIFICATION_TYPES.SUBMISSION_APPROVED : NOTIFICATION_TYPES.SUBMISSION_REJECTED,
    {
      data: { eventId: String(event._id), title: event.title, ...(approved ? {} : { reason }) },
      email: {
        type: EMAIL_TYPES.SUBMISSION_DECISION,
        data: { approved, title: event.title, reason, eventId: String(event._id) },
      },
    },
  );
};

const loadDraft = async (id) => {
  const event = await loadEvent(id);
  if (event.status !== EVENT_STATUS.DRAFT)
    throw new ApiError(409, 'This event has already been reviewed', [], 'NOT_A_DRAFT');
  return event;
};

/** Approve a draft, optionally with edits; the submitter is told (spec §13). */
export const approve = async (id, { edits, saveVenue = false } = {}, adminId) => {
  const event = await loadDraft(id);
  if (edits) {
    const { saveVenue: _ignored, ...rest } = edits;
    event.set(await buildEventFields(rest, { existing: event, userId: adminId, saveVenue }));
  }
  assertPlaced(event);
  event.status = EVENT_STATUS.PUBLISHED;
  event.review = { by: adminId, at: new Date(), reason: '' };
  await event.save();
  await activateForEvent(event);
  await tellSubmitter(event, true);
  return populated(event._id);
};

export const reject = async (id, { reason }, adminId) => {
  const event = await loadDraft(id);
  event.status = EVENT_STATUS.REJECTED;
  event.review = { by: adminId, at: new Date(), reason };
  await event.save();
  await rejectForEvent(event);
  await tellSubmitter(event, false, reason);
  return populated(event._id);
};
