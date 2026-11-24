import mongoose from 'mongoose';
import BaseMessage, { BASE_TEXT_MAX } from '../../models/BaseMessage.js';
import User from '../../models/User.js';
import Report from '../../models/Report.js';
import Setting from '../../models/Setting.js';
import { REPORT_TARGET_TYPE } from '../../constants/statuses.js';
import redis from '../../config/redis.js';
import ApiError from '../../utils/ApiError.js';
import { isProfane } from '../../services/moderation/profanity.js';
import { blockedIdsFor } from '../people/people.service.js';
import { BASE_ROOM, emitBaseMessage, emitToRoom, emitToUser } from '../../realtime/socket.js';

// Base: one public room (spec §12). Visitors read; guests and Google users post. Every rule is
// enforced here: ≤ 500 chars of text, profanity filter, 1 message / 3 s and 30 / 10 min per person,
// muted people can't post, slow mode (1 / 30 s) when an admin turns it on, and blocked people never
// see each other's messages.

export const LIMITS = Object.freeze({
  burstSeconds: 3,
  windowMax: 30,
  windowSeconds: 10 * 60,
  slowModeSeconds: 30,
  pageSize: 50,
  visitorCacheSeconds: 5,
});
const VISITOR_KEY = 'base:latest:v1';
const AUTHOR_FIELDS = 'username avatarId isActive';

const isId = (id) => mongoose.Types.ObjectId.isValid(id);

/** Plain text only: no control characters, at most two blank lines in a row, trimmed. */
export const cleanText = (raw) =>
  String(raw ?? '')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B-\u001F\u007F\u200B-\u200F\u202A-\u202E]/g, '')
    .replace(/\r\n?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

const toPublic = (m, author, { admin = false } = {}) => ({
  _id: String(m._id),
  text: m.text,
  createdAt: m.createdAt,
  user: author
    ? { _id: String(author._id), username: author.username, avatarId: author.avatarId }
    : null,
  ...(admin ? { reports: m.reports || 0 } : {}),
});

const withAuthors = async (messages, opts) => {
  const authors = new Map(
    (
      await User.find({
        _id: { $in: [...new Set(messages.map((m) => String(m.userId)))] },
        isActive: true,
      })
        .select(AUTHOR_FIELDS)
        .lean()
    ).map((u) => [String(u._id), u]),
  );
  return messages
    .filter((m) => authors.has(String(m.userId)))
    .map((m) => toPublic(m, authors.get(String(m.userId)), opts));
};

export const getSettings = async () => {
  const doc = await Setting.findById('base').lean();
  return { slowMode: Boolean(doc?.value?.slowMode), slowModeSeconds: LIMITS.slowModeSeconds };
};

/** { muted, until, permanent } for a user document. */
export const muteStateOf = (user, now = new Date()) => {
  const permanent = Boolean(user?.baseMute?.permanent);
  const until = user?.baseMute?.until ? new Date(user.baseMute.until) : null;
  const muted = permanent || Boolean(until && until > now);
  return { muted, until: muted && !permanent ? until : null, permanent };
};

/**
 * GET /base/messages?before= — newest first, 50 per page. Signed-in viewers don't see people they
 * blocked or who blocked them. Visitors share one briefly cached first page.
 */
export const listMessages = async (viewer, { before } = {}) => {
  const visitorFirstPage = !viewer && !before;
  if (visitorFirstPage) {
    try {
      const hit = await redis.get(VISITOR_KEY);
      if (hit) return JSON.parse(hit);
    } catch {
      /* fall through */
    }
  }
  const filter = { room: 'base', deletedAt: null };
  if (before) filter.createdAt = { $lt: new Date(before) };
  if (viewer) {
    const blocked = [...(await blockedIdsFor(viewer._id))];
    if (blocked.length)
      filter.userId = { $nin: blocked.map((id) => new mongoose.Types.ObjectId(id)) };
  }
  const docs = await BaseMessage.find(filter).sort({ createdAt: -1 }).limit(LIMITS.pageSize).lean();
  const result = {
    items: await withAuthors(docs, { admin: viewer?.role === 'admin' }),
    hasMore: docs.length === LIMITS.pageSize,
  };
  if (visitorFirstPage) {
    try {
      await redis.set(VISITOR_KEY, JSON.stringify(result), 'EX', LIMITS.visitorCacheSeconds);
    } catch {
      /* non-fatal */
    }
  }
  return result;
};

export const dropVisitorCache = async () => {
  try {
    await redis.del(VISITOR_KEY, 'base:latestAt:v1');
  } catch {
    /* non-fatal */
  }
};

/** GET /base/latest — only the newest message's time, for unread dots (cached, no content). */
export const latest = async () => {
  try {
    const hit = await redis.get('base:latestAt:v1');
    if (hit) return JSON.parse(hit);
  } catch {
    /* fall through */
  }
  const doc = await BaseMessage.findOne({ room: 'base', deletedAt: null })
    .sort({ createdAt: -1 })
    .select('createdAt')
    .lean();
  const result = { latestAt: doc?.createdAt || null };
  try {
    await redis.set('base:latestAt:v1', JSON.stringify(result), 'EX', LIMITS.visitorCacheSeconds);
  } catch {
    /* non-fatal */
  }
  return result;
};

/** GET /base/state — what the composer needs: slow mode, and the viewer's mute. */
export const getState = async (viewer) => ({
  settings: await getSettings(),
  canPost: Boolean(viewer),
  mute: viewer ? muteStateOf(await User.findById(viewer._id).select('baseMute').lean()) : null,
});

const rateLimited = (seconds, message) =>
  new ApiError(429, message, [], 'RATE_LIMITED', { retryAfter: Math.max(1, Math.ceil(seconds)) });

/** Atomically claim the per-person posting slots, or throw 429 with retryAfter. */
const claimSlots = async (userId, { slowMode }) => {
  const id = String(userId);
  if (slowMode) {
    const ok = await redis.set(`base:slow:${id}`, '1', 'EX', LIMITS.slowModeSeconds, 'NX');
    if (!ok)
      throw rateLimited(
        await redis.ttl(`base:slow:${id}`),
        'Slow mode is on: one message every 30 seconds',
      );
  }
  const burst = await redis.set(`base:burst:${id}`, '1', 'EX', LIMITS.burstSeconds, 'NX');
  if (!burst) throw rateLimited(await redis.ttl(`base:burst:${id}`), 'One message every 3 seconds');
  const windowKey = `base:window:${id}`;
  const count = await redis.incr(windowKey);
  if (count === 1) await redis.expire(windowKey, LIMITS.windowSeconds);
  if (count > LIMITS.windowMax) {
    throw rateLimited(
      await redis.ttl(windowKey),
      'That’s 30 messages in 10 minutes. Take a breather.',
    );
  }
};

/** POST /base/messages — any account (guest or Google). */
export const post = async (user, rawText) => {
  const author = await User.findById(user._id).select(`${AUTHOR_FIELDS} baseMute role`).lean();
  if (!author?.isActive) throw new ApiError(401, 'Sign in to post');
  const mute = muteStateOf(author);
  if (mute.muted) {
    throw new ApiError(
      403,
      mute.permanent
        ? 'You’re muted in Base'
        : `You’re muted in Base until ${mute.until.toISOString()}`,
      [],
      'MUTED',
      mute,
    );
  }
  const text = cleanText(rawText);
  if (!text) throw new ApiError(400, 'Write something first', [], 'EMPTY');
  if ([...text].length > BASE_TEXT_MAX) {
    throw new ApiError(400, `Messages are up to ${BASE_TEXT_MAX} characters`, [], 'TOO_LONG');
  }
  if (isProfane(text)) throw new ApiError(400, 'Please keep it friendly', [], 'PROFANE');
  await claimSlots(author._id, await getSettings());

  const doc = (await BaseMessage.create({ userId: author._id, text })).toObject();
  const message = toPublic(doc, author);
  await dropVisitorCache();
  await emitBaseMessage(message, author._id);
  return message;
};

/** POST /base/messages/:id/report — once per person per message. */
export const report = async (user, messageId, reason = '') => {
  if (!isId(messageId)) throw new ApiError(404, 'Message not found');
  const msg = await BaseMessage.findOne({ _id: messageId, deletedAt: null }).lean();
  if (!msg) throw new ApiError(404, 'Message not found');
  if (String(msg.userId) === String(user._id)) {
    throw new ApiError(400, 'You can’t report your own message', [], 'OWN_MESSAGE');
  }
  const exists = await Report.exists({
    reporterId: user._id,
    targetType: REPORT_TARGET_TYPE.BASE_MESSAGE,
    targetId: msg._id,
  });
  if (!exists) {
    await Report.create({
      reporterId: user._id,
      targetType: REPORT_TARGET_TYPE.BASE_MESSAGE,
      targetId: msg._id,
      reason:
        String(reason || 'Reported from Base')
          .trim()
          .slice(0, 1000) || 'Reported from Base',
    });
    await BaseMessage.updateOne({ _id: msg._id }, { $inc: { reports: 1 } });
  }
  return { reported: true };
};

// ── Admin ─────────────────────────────────────────────────────────────────────

export const remove = async (admin, messageId) => {
  if (!isId(messageId)) throw new ApiError(404, 'Message not found');
  const res = await BaseMessage.updateOne(
    { _id: messageId, deletedAt: null },
    { $set: { deletedAt: new Date(), deletedBy: admin._id } },
  );
  if (!res.modifiedCount) throw new ApiError(404, 'Message not found');
  await dropVisitorCache();
  emitToRoom(BASE_ROOM, 'base:deleted', { _id: String(messageId) });
};

/** duration: '24h' | 'permanent' | 'off' */
export const mute = async (admin, userId, duration) => {
  if (!isId(userId)) throw new ApiError(404, 'User not found');
  const set =
    duration === 'off'
      ? { 'baseMute.until': null, 'baseMute.permanent': false }
      : duration === 'permanent'
        ? { 'baseMute.until': null, 'baseMute.permanent': true }
        : {
            'baseMute.until': new Date(Date.now() + 24 * 60 * 60 * 1000),
            'baseMute.permanent': false,
          };
  const user = await User.findOneAndUpdate(
    { _id: userId },
    { $set: set },
    { returnDocument: 'after' },
  )
    .select('baseMute username')
    .lean();
  if (!user) throw new ApiError(404, 'User not found');
  const state = muteStateOf(user);
  emitToUser(user._id, 'base:muted', state);
  return { username: user.username, ...state };
};

export const setSettings = async (admin, { slowMode }) => {
  await Setting.updateOne(
    { _id: 'base' },
    { $set: { 'value.slowMode': Boolean(slowMode) } },
    { upsert: true },
  );
  const settings = await getSettings();
  emitToRoom(BASE_ROOM, 'base:settings', settings);
  return settings;
};

/** Reported, not deleted, most reported first. */
export const listReported = async () => {
  const docs = await BaseMessage.find({ deletedAt: null, reports: { $gt: 0 } })
    .sort({ reports: -1, createdAt: -1 })
    .limit(100)
    .lean();
  return withAuthors(docs, { admin: true });
};
