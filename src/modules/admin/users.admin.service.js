import mongoose from 'mongoose';
import User from '../../models/User.js';
import Report from '../../models/Report.js';
import BaseMessage from '../../models/BaseMessage.js';
import ApiError from '../../utils/ApiError.js';
import { REPORT_TARGET_TYPE } from '../../constants/statuses.js';
import { NOTIFICATION_TYPES } from '../../models/Notification.js';
import { requireAvailableUsername } from '../users/user.service.js';
import { invalidatePeople } from '../people/people.service.js';
import { dropVisitorCache } from '../base/base.service.js';
import { notify } from '../notifications/notification.service.js';
import { disconnectUser } from '../../realtime/socket.js';

// Admin moderation of accounts and reports (spec §14): find a user, ban / unban, force-rename,
// and work through reports. Every change here is audit-logged by requireAdmin.

const PAGE = 50;
const isId = (id) => mongoose.isValidObjectId(id);
const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const toAdminUser = (u, reports = 0) => ({
  _id: String(u._id),
  username: u.username,
  avatarId: u.avatarId,
  role: u.role,
  kind: u.role === 'guest' ? 'guest' : 'google',
  isActive: u.isActive,
  isDemo: Boolean(u.isDemo),
  area: u.location?.localityName || null,
  foundingNumber: u.foundingNumber ?? null,
  baseMute: u.baseMute || null,
  ban: u.ban?.at ? { at: u.ban.at, reason: u.ban.reason || '' } : null,
  createdAt: u.createdAt,
  lastActiveAt: u.lastActiveAt,
  reports,
});

const reportCounts = async (ids) => {
  const rows = await Report.aggregate([
    { $match: { targetType: REPORT_TARGET_TYPE.USER, targetId: { $in: ids } } },
    { $group: { _id: '$targetId', n: { $sum: 1 } } },
  ]);
  return new Map(rows.map((r) => [String(r._id), r.n]));
};

/** GET /admin/users?q=&filter=banned|muted */
export const listUsers = async ({ q = '', filter = '', page = 1 }) => {
  const query = {};
  if (q) query.username = { $regex: `^${escapeRegex(q.trim().toLowerCase())}` };
  if (filter === 'banned') query['ban.at'] = { $type: 'date' };
  if (filter === 'muted')
    query.$or = [{ 'baseMute.permanent': true }, { 'baseMute.until': { $gt: new Date() } }];
  const [items, total] = await Promise.all([
    User.find(query)
      .sort({ createdAt: -1 })
      .skip((page - 1) * PAGE)
      .limit(PAGE)
      .lean(),
    User.countDocuments(query),
  ]);
  const counts = await reportCounts(items.map((u) => u._id));
  return {
    items: items.map((u) => toAdminUser(u, counts.get(String(u._id)) || 0)),
    total,
    page,
    pageSize: PAGE,
  };
};

const loadTarget = async (admin, userId) => {
  if (!isId(userId)) throw new ApiError(404, 'User not found');
  const user = await User.findById(userId);
  if (!user) throw new ApiError(404, 'User not found');
  if (String(user._id) === String(admin._id))
    throw new ApiError(400, 'You can’t do that to your own account', [], 'SELF');
  return user;
};

/** Every place that caches people or Base messages forgets this person straight away. */
const refreshCaches = async () => {
  await Promise.all([invalidatePeople(), dropVisitorCache()]);
};

/** Ban: signed out now, can't sign in again, hidden everywhere; nothing is deleted. */
export const ban = async (admin, userId, { reason = '' } = {}) => {
  const user = await loadTarget(admin, userId);
  if (user.role === 'admin')
    throw new ApiError(400, 'Remove admin access before banning', [], 'IS_ADMIN');
  if (user.ban?.at) return toAdminUser(user.toObject());
  user.isActive = false;
  user.ban = { at: new Date(), by: admin._id, reason };
  await user.save();
  disconnectUser(user._id);
  await refreshCaches();
  return toAdminUser(user.toObject());
};

export const unban = async (admin, userId) => {
  const user = await loadTarget(admin, userId);
  if (!user.ban?.at) return toAdminUser(user.toObject());
  user.isActive = true;
  user.ban = null;
  await user.save();
  await refreshCaches();
  return toAdminUser(user.toObject());
};

/** Force-rename: the admin picks the name (same rules and profanity check); the person is told. */
export const rename = async (admin, userId, { username }) => {
  const user = await loadTarget(admin, userId);
  const next = await requireAvailableUsername(username, { excludeUserId: user._id });
  if (next === user.username) return toAdminUser(user.toObject());
  const previous = user.username;
  user.username = next;
  await user.save();
  await refreshCaches();
  await notify(user._id, NOTIFICATION_TYPES.USERNAME_CHANGED, {
    data: { previous, username: next },
  });
  return toAdminUser(user.toObject());
};

// ── Reports ──────────────────────────────────────────────────────────────────

const targetPreview = async (reports) => {
  const ids = (type) => reports.filter((r) => r.targetType === type).map((r) => r.targetId);
  const [users, messages] = await Promise.all([
    User.find({ _id: { $in: ids(REPORT_TARGET_TYPE.USER) } })
      .select('username avatarId isActive ban')
      .lean(),
    BaseMessage.find({ _id: { $in: ids(REPORT_TARGET_TYPE.BASE_MESSAGE) } })
      .select('text userId deletedAt')
      .lean(),
  ]);
  const authors = await User.find({ _id: { $in: messages.map((m) => m.userId) } })
    .select('username')
    .lean();
  const userBy = new Map(users.map((u) => [String(u._id), u]));
  const msgBy = new Map(messages.map((m) => [String(m._id), m]));
  const authorBy = new Map(authors.map((u) => [String(u._id), u.username]));
  return (r) => {
    const id = String(r.targetId);
    if (r.targetType === REPORT_TARGET_TYPE.USER) {
      const u = userBy.get(id);
      return u
        ? { kind: 'user', userId: id, username: u.username, banned: Boolean(u.ban?.at) }
        : { kind: 'user', gone: true };
    }
    if (r.targetType === REPORT_TARGET_TYPE.BASE_MESSAGE) {
      const m = msgBy.get(id);
      return m
        ? {
            kind: 'base_message',
            messageId: id,
            text: m.text,
            deleted: Boolean(m.deletedAt),
            userId: String(m.userId),
            username: authorBy.get(String(m.userId)) || null,
          }
        : { kind: 'base_message', gone: true };
    }
    // 1:1 chat is parked (FEATURE_CHAT_1TO1 off): its messages aren't shown to admins here.
    return { kind: r.targetType, id };
  };
};

/** GET /admin/reports?status=pending&type= */
export const listReports = async ({ status = 'pending', type = '', page = 1 }) => {
  const query = {};
  if (status) query.status = status;
  if (type) query.targetType = type;
  const [docs, total] = await Promise.all([
    Report.find(query)
      .sort({ createdAt: -1 })
      .skip((page - 1) * PAGE)
      .limit(PAGE)
      .lean(),
    Report.countDocuments(query),
  ]);
  const reporters = new Map(
    (
      await User.find({ _id: { $in: docs.map((d) => d.reporterId) } })
        .select('username')
        .lean()
    ).map((u) => [String(u._id), u.username]),
  );
  const preview = await targetPreview(docs);
  return {
    items: docs.map((d) => ({
      _id: String(d._id),
      targetType: d.targetType,
      reason: d.reason,
      status: d.status,
      createdAt: d.createdAt,
      reporter: reporters.get(String(d.reporterId)) || null,
      target: preview(d),
    })),
    total,
    page,
    pageSize: PAGE,
  };
};

export const setReportStatus = async (id, { status }) => {
  if (!isId(id)) throw new ApiError(404, 'Report not found');
  const doc = await Report.findByIdAndUpdate(id, { $set: { status } }, { returnDocument: 'after' })
    .select('status')
    .lean();
  if (!doc) throw new ApiError(404, 'Report not found');
  return { _id: String(doc._id), status: doc.status };
};
