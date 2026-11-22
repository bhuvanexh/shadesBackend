import mongoose from 'mongoose';
import Notification, { NOTIFICATION_TYPES } from '../../models/Notification.js';
import User from '../../models/User.js';
import { emitToUser } from '../../realtime/socket.js';
import { sendTypedEmail } from '../../services/email/index.js';

// In-app notifications (spec §10): stored, emitted live to the user's socket room, and (for some
// types) emailed to Google users.

const ACTOR_FIELDS = 'username avatarId';
export const LIST_LIMIT = 50;

const toPublic = (doc, actor) => ({
  _id: String(doc._id),
  type: doc.type,
  data: doc.data || {},
  readAt: doc.readAt,
  createdAt: doc.createdAt,
  actor: actor
    ? { _id: String(actor._id), username: actor.username, avatarId: actor.avatarId }
    : null,
});

const emitUnread = async (userId) => {
  emitToUser(userId, 'notifications:unread', { unread: await unreadCount(userId) });
};

/**
 * Create a notification, push it live, and optionally email it.
 *   email: { type, data } — an EMAIL_TYPES entry; the email service applies the Google-only,
 *          opt-out and daily-cap rules.
 */
export const notify = async (userId, type, { actorId = null, data = {}, email = null } = {}) => {
  const doc = await Notification.create({ userId, type, actorId, data });
  const actor = actorId ? await User.findById(actorId).select(ACTOR_FIELDS).lean() : null;
  const payload = toPublic(doc.toObject(), actor);
  emitToUser(userId, 'notification', payload);
  await emitUnread(userId);
  if (email)
    await sendTypedEmail(userId, email.type, { ...email.data, actorUsername: actor?.username });
  return payload;
};

/**
 * Guests: one running "N people wanted to fist-bump you" notification, updated in place and
 * marked unread again each time the count grows.
 */
export const notifyBumpAttempt = async (guestId, count) => {
  const doc = await Notification.findOneAndUpdate(
    { userId: guestId, type: NOTIFICATION_TYPES.BUMP_ATTEMPT },
    { $set: { data: { count }, readAt: null }, $setOnInsert: { actorId: null } },
    { upsert: true, returnDocument: 'after' },
  ).lean();
  emitToUser(guestId, 'notification', toPublic(doc, null));
  await emitUnread(guestId);
};

/** Remove notifications that point at something that no longer exists (e.g. a withdrawn bump). */
export const removeWhere = async (userId, filter) => {
  await Notification.deleteMany({ userId, ...filter });
  emitToUser(userId, 'notifications:changed', {});
  await emitUnread(userId);
};

export const unreadCount = (userId) => Notification.countDocuments({ userId, readAt: null });

export const list = async (userId, { before } = {}) => {
  const filter = { userId };
  if (before) filter.createdAt = { $lt: new Date(before) };
  const docs = await Notification.find(filter).sort({ createdAt: -1 }).limit(LIST_LIMIT).lean();
  const actorIds = [
    ...new Set(
      docs
        .map((d) => d.actorId)
        .filter(Boolean)
        .map(String),
    ),
  ];
  const actors = new Map(
    (
      await User.find({ _id: { $in: actorIds }, isActive: true })
        .select(ACTOR_FIELDS)
        .lean()
    ).map((a) => [String(a._id), a]),
  );
  return {
    items: docs
      // A deleted or disabled actor's notifications quietly disappear.
      .filter((d) => !d.actorId || actors.has(String(d.actorId)))
      .map((d) => toPublic(d, d.actorId ? actors.get(String(d.actorId)) : null)),
    unread: await unreadCount(userId),
  };
};

export const markRead = async (userId, { ids, all }) => {
  const filter = { userId, readAt: null };
  if (!all) {
    filter._id = { $in: (ids || []).filter((id) => mongoose.Types.ObjectId.isValid(id)) };
  }
  await Notification.updateMany(filter, { $set: { readAt: new Date() } });
  await emitUnread(userId);
  return { unread: await unreadCount(userId) };
};
