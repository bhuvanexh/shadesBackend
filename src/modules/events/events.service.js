import mongoose from 'mongoose';
import Event from '../../models/Event.js';
import EventType from '../../models/EventType.js';
import User from '../../models/User.js';
import BlockList from '../../models/BlockList.js';
import ApiError from '../../utils/ApiError.js';

export const listTypes = () =>
  EventType.find({ active: true }).sort({ sortOrder: 1, name: 1 }).lean();

export const listEvents = async ({ type, from, to } = {}, viewer) => {
  const start = from ? new Date(from) : new Date();
  const end = to
    ? new Date(to)
    : new Date(
        new Intl.DateTimeFormat('en-CA', {
          timeZone: 'Asia/Kolkata',
          year: 'numeric',
          month: '2-digit',
          day: '2-digit',
        }).format(start) + 'T18:29:59.999Z',
      );
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()))
    throw new ApiError(400, 'Invalid date range');
  const filter = { status: 'published', startsAt: { $lte: end }, endsAt: { $gt: start } };
  if (type) filter.type = type;
  const items = await Event.find(filter)
    .populate('type', 'name slug emoji color')
    .sort({ startsAt: 1 })
    .lean();
  const savedIds = new Set((viewer?.savedEvents || []).map(String));
  return items.map((event) => ({
    ...event,
    interestCount: viewer ? event.interested.length : undefined,
    isInterested: viewer
      ? event.interested.some((uid) => String(uid) === String(viewer._id))
      : false,
    isSaved: savedIds.has(String(event._id)),
    interested: undefined,
  }));
};

export const getEvent = async (id, viewer) => {
  if (!mongoose.isValidObjectId(id)) throw new ApiError(404, 'Event not found');
  const event = await Event.findOne({ _id: id, status: 'published' })
    .populate('type', 'name slug emoji color')
    .lean();
  if (!event) throw new ApiError(404, 'Event not found');
  if (viewer) event.interestCount = event.interested.length;
  event.isInterested = viewer
    ? event.interested.some((uid) => String(uid) === String(viewer._id))
    : false;
  event.isSaved = viewer?.savedEvents?.some((uid) => String(uid) === String(id)) || false;
  delete event.interested;
  return event;
};

export const toggleInterest = async (id, userId) => {
  const event = await Event.findOne({ _id: id, status: 'published' });
  if (!event) throw new ApiError(404, 'Event not found');
  const wasInterested = event.interested.some((uid) => String(uid) === String(userId));
  await Event.updateOne(
    { _id: id },
    wasInterested ? { $pull: { interested: userId } } : { $addToSet: { interested: userId } },
  );
  return { interested: !wasInterested, count: event.interested.length + (wasInterested ? -1 : 1) };
};

export const listInterested = async (id, viewerId) => {
  const event = await Event.findOne({ _id: id, status: 'published' }).select('interested').lean();
  if (!event) throw new ApiError(404, 'Event not found');
  const blocks = await BlockList.find({ $or: [{ blockerId: viewerId }, { blockedId: viewerId }] })
    .select('blockerId blockedId')
    .lean();
  const blockedIds = blocks.map((row) =>
    String(row.blockerId) === String(viewerId) ? row.blockedId : row.blockerId,
  );
  return User.find({ _id: { $in: event.interested, $nin: blockedIds }, isActive: true })
    .select('username pronouns avatarId location.localityName')
    .lean();
};

export const toggleSave = async (id, userId) => {
  const event = await Event.findOne({ _id: id, status: 'published' }).select('_id');
  if (!event) throw new ApiError(404, 'Event not found');
  const user = await User.findById(userId).select('savedEvents');
  const saved = user.savedEvents.some((savedId) => String(savedId) === String(id));
  await User.updateOne(
    { _id: userId },
    saved ? { $pull: { savedEvents: id } } : { $addToSet: { savedEvents: id } },
  );
  return { saved: !saved };
};

export const listSaved = async (userId) => {
  const user = await User.findById(userId).select('savedEvents').lean();
  const ids = user?.savedEvents || [];
  return Event.find({ _id: { $in: ids }, status: 'published' })
    .populate('type', 'name slug emoji color')
    .sort({ startsAt: 1 })
    .lean();
};

const validateEvent = (body) => {
  const { title, type, startsAt, endsAt, venueName, area, lng, lat } = body;
  if (!title?.trim() || !mongoose.isValidObjectId(type) || !venueName?.trim() || !area?.trim())
    throw new ApiError(400, 'Title, event type, venue, and area are required');
  const start = new Date(startsAt);
  const end = new Date(endsAt);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end <= start)
    throw new ApiError(400, 'Event end must be after its start');
  if (
    !Number.isFinite(Number(lng)) ||
    !Number.isFinite(Number(lat)) ||
    Math.abs(Number(lng)) > 180 ||
    Math.abs(Number(lat)) > 90
  )
    throw new ApiError(400, 'Valid map coordinates are required');
  return {
    ...body,
    startsAt: start,
    endsAt: end,
    location: { type: 'Point', coordinates: [Number(lng), Number(lat)] },
  };
};

export const createType = async (body) => {
  if (!body.name?.trim()) throw new ApiError(400, 'Name is required');
  const slug = (body.slug || body.name)
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  return EventType.create({ ...body, slug });
};
export const updateType = async (id, body) => {
  const type = await EventType.findByIdAndUpdate(id, body, { new: true, runValidators: true });
  if (!type) throw new ApiError(404, 'Event type not found');
  return type;
};
export const deleteType = async (id) => {
  if (await Event.exists({ type: id, status: 'published' }))
    throw new ApiError(409, 'This type is used by events; archive it instead');
  const result = await EventType.findByIdAndDelete(id);
  if (!result) throw new ApiError(404, 'Event type not found');
  return { deleted: true };
};
export const createEvent = async (body, createdBy) => {
  const data = validateEvent(body);
  if (!(await EventType.exists({ _id: data.type, active: true })))
    throw new ApiError(400, 'Choose an active event type');
  return Event.create({ ...data, createdBy });
};
export const updateEvent = async (id, body) => {
  const data = { ...body };
  if (['startsAt', 'endsAt', 'lng', 'lat'].some((key) => key in body))
    Object.assign(data, validateEvent(body));
  delete data.lng;
  delete data.lat;
  const event = await Event.findByIdAndUpdate(id, data, {
    new: true,
    runValidators: true,
  }).populate('type', 'name slug emoji color');
  if (!event) throw new ApiError(404, 'Event not found');
  return event;
};
export const deleteEvent = async (id) => {
  const event = await Event.findByIdAndUpdate(id, { status: 'cancelled' }, { new: true });
  if (!event) throw new ApiError(404, 'Event not found');
  return { cancelled: true };
};
