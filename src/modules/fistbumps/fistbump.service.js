import mongoose from 'mongoose';
import FistBump, { BUMP_NOTE_MAX, BUMP_STATUS, pairKeyOf } from '../../models/FistBump.js';
import User from '../../models/User.js';
import Conversation from '../../models/Conversation.js';
import { NOTIFICATION_TYPES } from '../../models/Notification.js';
import ApiError from '../../utils/ApiError.js';
import { isProfane } from '../../services/moderation/profanity.js';
import { EMAIL_TYPES } from '../../services/email/templates.js';
import { blockedIdsFor } from '../people/people.service.js';
import * as Notifications from '../notifications/notification.service.js';

// Fist bumps (spec §9). Google users only on both sides; 20 sent per Delhi day; 50 pending;
// note ≤ 140 chars, filtered; the recipient accepts or silently ignores; pending bumps expire after
// 30 days; the sender can withdraw. One bump per direction per pair every 30 days, and two people
// bumping each other connect at once (DECISIONS, Phase 5).

const DAY_MS = 24 * 60 * 60 * 1000;
export const LIMITS = Object.freeze({
  perDay: 20,
  pending: 50,
  expiryDays: 30,
  cooldownDays: 30,
  guestAttemptsKept: 50,
});

const PUBLIC_FIELDS = 'username avatarId pronouns location.localityName role foundingNumber';

/** "Google user" = a full account (role user or admin). Guests can neither send nor receive. */
export const canBump = (user) => Boolean(user) && ['user', 'admin'].includes(user.role);

const expiryCutoff = (now = new Date()) => new Date(now.getTime() - LIMITS.expiryDays * DAY_MS);
const istMidnight = (now = new Date()) => {
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(now);
  return new Date(`${day}T00:00:00+05:30`);
};
const hasSocial = (user) => Object.values(user?.socials || {}).some((v) => Boolean(v));
const isId = (id) => mongoose.Types.ObjectId.isValid(id);

const preview = (u) =>
  u && {
    _id: String(u._id),
    username: u.username,
    avatarId: u.avatarId,
    pronouns: u.pronouns || null,
    localityName: u.location?.localityName || null,
    foundingNumber: u.foundingNumber || null,
  };

const ensureConversation = async (a, b) => {
  const participants = [a, b].map(String).sort();
  const found = await Conversation.findOne({ participants: { $all: participants, $size: 2 } });
  return found || Conversation.create({ participants });
};

/** Mark one person's stale pending bumps (either direction with `otherId`) as expired. */
const expirePair = async (pairKey, now) =>
  FistBump.updateMany(
    { pairKey, status: BUMP_STATUS.PENDING, createdAt: { $lt: expiryCutoff(now) } },
    { $set: { status: BUMP_STATUS.EXPIRED, live: false } },
  );

const acceptBump = async (bump, now = new Date()) => {
  const updated = await FistBump.findOneAndUpdate(
    { _id: bump._id, status: BUMP_STATUS.PENDING, createdAt: { $gte: expiryCutoff(now) } },
    { $set: { status: BUMP_STATUS.ACCEPTED, respondedAt: now } },
    { returnDocument: 'after' },
  ).lean();
  if (!updated) throw new ApiError(409, 'This fist bump is no longer open', [], 'BUMP_CLOSED');
  await ensureConversation(updated.fromUserId, updated.toUserId);
  // The recipient's "received" notification is done with; the sender hears it was accepted.
  await Notifications.removeWhere(updated.toUserId, { 'data.bumpId': String(updated._id) });
  await Notifications.notify(updated.fromUserId, NOTIFICATION_TYPES.BUMP_ACCEPTED, {
    actorId: updated.toUserId,
    data: { bumpId: String(updated._id) },
    email: { type: EMAIL_TYPES.BUMP_ACCEPTED, data: {} },
  });
  return updated;
};

/** Record that `sender` tried to bump guest `guest`, and nudge the guest. → distinct people. */
const recordGuestAttempt = async (guest, sender, now) => {
  await User.updateOne({ _id: guest._id }, { $pull: { bumpAttempts: { userId: sender._id } } });
  const updated = await User.findOneAndUpdate(
    { _id: guest._id },
    {
      $push: {
        bumpAttempts: {
          $each: [{ userId: sender._id, at: now }],
          $slice: -LIMITS.guestAttemptsKept,
        },
      },
    },
    { returnDocument: 'after', projection: { bumpAttempts: 1 } },
  ).lean();
  const count = updated?.bumpAttempts?.length || 1;
  await Notifications.notifyBumpAttempt(guest._id, count);
  return count;
};

/**
 * POST /fistbumps → { status: 'pending' | 'accepted', bump, mutual }
 */
export const send = async (sender, { toUserId, note = '' }, { now = new Date() } = {}) => {
  if (!canBump(sender)) {
    throw new ApiError(403, 'Sign in with Google to fist-bump', [], 'GOOGLE_REQUIRED');
  }
  if (!isId(toUserId)) throw new ApiError(404, 'User not found');
  if (String(toUserId) === String(sender._id)) {
    throw new ApiError(400, "You can't fist-bump yourself", [], 'SELF_BUMP');
  }
  const target = await User.findOne({ _id: toUserId, isActive: true })
    .select('role username')
    .lean();
  if (!target || (await blockedIdsFor(sender._id)).has(String(toUserId))) {
    throw new ApiError(404, 'User not found');
  }
  if (!canBump(target)) {
    const count = await recordGuestAttempt(target, sender, now);
    throw new ApiError(
      409,
      `@${target.username} is a guest dot and can't receive fist bumps yet. We'll let them know.`,
      [],
      'GUEST_CANNOT_RECEIVE',
      { attempts: count },
    );
  }
  const full = await User.findById(sender._id).select('socials').lean();
  if (!hasSocial(full)) {
    throw new ApiError(400, 'Add at least one social first', [], 'SOCIALS_REQUIRED');
  }
  const text = String(note || '').trim();
  if (text.length > BUMP_NOTE_MAX) {
    throw new ApiError(400, `Notes are up to ${BUMP_NOTE_MAX} characters`, [], 'NOTE_TOO_LONG');
  }
  if (text && isProfane(text)) {
    throw new ApiError(400, 'Please keep the note friendly', [], 'NOTE_PROFANE');
  }

  const pairKey = pairKeyOf(sender._id, toUserId);
  await expirePair(pairKey, now);
  const live = await FistBump.findOne({ pairKey, live: true }).lean();
  if (live?.status === BUMP_STATUS.ACCEPTED) {
    throw new ApiError(409, 'You’re already connected', [], 'ALREADY_CONNECTED');
  }
  if (live && String(live.fromUserId) === String(sender._id)) {
    throw new ApiError(409, 'Your fist bump is waiting for them', [], 'ALREADY_SENT');
  }
  if (live) {
    // They already bumped you: bumping back connects you both.
    const bump = await acceptBump(live, now);
    return { status: BUMP_STATUS.ACCEPTED, bump, mutual: true };
  }

  const recent = await FistBump.findOne({
    fromUserId: sender._id,
    toUserId,
    createdAt: { $gte: new Date(now.getTime() - LIMITS.cooldownDays * DAY_MS) },
  })
    .sort({ createdAt: -1 })
    .lean();
  if (recent) {
    const nextAt = new Date(recent.createdAt.getTime() + LIMITS.cooldownDays * DAY_MS);
    throw new ApiError(
      429,
      `You can fist-bump @${target.username} again on ${nextAt.toDateString()}`,
      [],
      'BUMP_COOLDOWN',
      { nextAt: nextAt.toISOString() },
    );
  }
  const sentToday = await FistBump.countDocuments({
    fromUserId: sender._id,
    createdAt: { $gte: istMidnight(now) },
  });
  if (sentToday >= LIMITS.perDay) {
    throw new ApiError(429, `You can send ${LIMITS.perDay} fist bumps a day`, [], 'DAILY_LIMIT');
  }
  const pending = await FistBump.countDocuments({
    fromUserId: sender._id,
    status: BUMP_STATUS.PENDING,
    createdAt: { $gte: expiryCutoff(now) },
  });
  if (pending >= LIMITS.pending) {
    throw new ApiError(
      429,
      `You have ${LIMITS.pending} fist bumps waiting. Withdraw some to send more.`,
      [],
      'PENDING_LIMIT',
    );
  }

  let bump;
  try {
    bump = (
      await FistBump.create({
        fromUserId: sender._id,
        toUserId,
        pairKey,
        note: text,
        createdAt: now,
      })
    ).toObject();
  } catch (err) {
    if (err.code !== 11000) throw err;
    // Both bumped at the same moment: connect them.
    const other = await FistBump.findOne({ pairKey, live: true }).lean();
    if (other?.status === BUMP_STATUS.PENDING && String(other.toUserId) === String(sender._id)) {
      return { status: BUMP_STATUS.ACCEPTED, bump: await acceptBump(other, now), mutual: true };
    }
    throw new ApiError(409, 'Your fist bump is waiting for them', [], 'ALREADY_SENT');
  }
  await Notifications.notify(toUserId, NOTIFICATION_TYPES.BUMP_RECEIVED, {
    actorId: sender._id,
    data: { bumpId: String(bump._id), note: text },
    email: { type: EMAIL_TYPES.BUMP_RECEIVED, data: { note: text } },
  });
  return { status: BUMP_STATUS.PENDING, bump, mutual: false };
};

export const accept = async (user, bumpId, { now = new Date() } = {}) => {
  if (!isId(bumpId)) throw new ApiError(404, 'Fist bump not found');
  const bump = await FistBump.findById(bumpId).lean();
  if (!bump || String(bump.toUserId) !== String(user._id)) {
    throw new ApiError(404, 'Fist bump not found');
  }
  if ((await blockedIdsFor(user._id)).has(String(bump.fromUserId))) {
    throw new ApiError(404, 'Fist bump not found');
  }
  return acceptBump(bump, now);
};

export const withdraw = async (user, bumpId) => {
  if (!isId(bumpId)) throw new ApiError(404, 'Fist bump not found');
  const bump = await FistBump.findOneAndUpdate(
    { _id: bumpId, fromUserId: user._id, status: BUMP_STATUS.PENDING },
    { $set: { status: BUMP_STATUS.WITHDRAWN, live: false, respondedAt: new Date() } },
    { returnDocument: 'after' },
  ).lean();
  if (!bump) throw new ApiError(404, 'No waiting fist bump to withdraw', [], 'BUMP_CLOSED');
  await Notifications.removeWhere(bump.toUserId, { 'data.bumpId': String(bump._id) });
  return bump;
};

const listBumps = async (user, side, { now = new Date() } = {}) => {
  const mine = side === 'incoming' ? 'toUserId' : 'fromUserId';
  const other = side === 'incoming' ? 'fromUserId' : 'toUserId';
  const bumps = await FistBump.find({
    [mine]: user._id,
    status: BUMP_STATUS.PENDING,
    createdAt: { $gte: expiryCutoff(now) },
  })
    .sort({ createdAt: -1 })
    .lean();
  const blocked = await blockedIdsFor(user._id);
  const people = new Map(
    (
      await User.find({ _id: { $in: bumps.map((b) => b[other]) }, isActive: true })
        .select(PUBLIC_FIELDS)
        .lean()
    ).map((u) => [String(u._id), u]),
  );
  return bumps
    .filter((b) => people.has(String(b[other])) && !blocked.has(String(b[other])))
    .map((b) => ({
      _id: String(b._id),
      note: b.note,
      createdAt: b.createdAt,
      expiresAt: new Date(b.createdAt.getTime() + LIMITS.expiryDays * DAY_MS),
      user: preview(people.get(String(b[other]))),
    }));
};
export const listIncoming = (user, opts) => listBumps(user, 'incoming', opts);
export const listOutgoing = (user, opts) => listBumps(user, 'outgoing', opts);

/** Accepted connections, with socials (they are connected, spec §9). */
export const listConnections = async (user) => {
  const bumps = await FistBump.find({
    status: BUMP_STATUS.ACCEPTED,
    $or: [{ fromUserId: user._id }, { toUserId: user._id }],
  })
    .sort({ respondedAt: -1 })
    .lean();
  const otherOf = (b) => (String(b.fromUserId) === String(user._id) ? b.toUserId : b.fromUserId);
  const blocked = await blockedIdsFor(user._id);
  const people = new Map(
    (
      await User.find({ _id: { $in: bumps.map(otherOf) }, isActive: true })
        .select(`${PUBLIC_FIELDS} socials`)
        .lean()
    ).map((u) => [String(u._id), u]),
  );
  return bumps
    .filter((b) => people.has(String(otherOf(b))) && !blocked.has(String(otherOf(b))))
    .map((b) => {
      const u = people.get(String(otherOf(b)));
      return { connectedAt: b.respondedAt, user: { ...preview(u), socials: u.socials } };
    });
};

export const removeConnection = async (user, otherId) => {
  if (!isId(otherId)) throw new ApiError(404, 'Connection not found');
  const res = await FistBump.updateOne(
    { pairKey: pairKeyOf(user._id, otherId), status: BUMP_STATUS.ACCEPTED },
    { $set: { status: BUMP_STATUS.ENDED, live: false, respondedAt: new Date() } },
  );
  if (!res.modifiedCount) throw new ApiError(404, 'Connection not found');
};

export const areConnected = async (a, b) => {
  if (!a || !b) return false;
  if (String(a) === String(b)) return true;
  return Boolean(await FistBump.exists({ pairKey: pairKeyOf(a, b), status: BUMP_STATUS.ACCEPTED }));
};

/**
 * The viewer's fist-bump state with someone, for their profile:
 * { state: 'none' | 'sent' | 'received' | 'connected', bumpId?, cooldownUntil? }
 */
export const stateBetween = async (viewerId, otherId, { now = new Date() } = {}) => {
  const live = await FistBump.findOne({ pairKey: pairKeyOf(viewerId, otherId), live: true }).lean();
  if (live?.status === BUMP_STATUS.ACCEPTED) return { state: 'connected' };
  if (live && live.createdAt >= expiryCutoff(now)) {
    return String(live.fromUserId) === String(viewerId)
      ? { state: 'sent', bumpId: String(live._id) }
      : { state: 'received', bumpId: String(live._id) };
  }
  const recent = await FistBump.findOne({
    fromUserId: viewerId,
    toUserId: otherId,
    createdAt: { $gte: new Date(now.getTime() - LIMITS.cooldownDays * DAY_MS) },
  })
    .sort({ createdAt: -1 })
    .lean();
  return recent
    ? {
        state: 'none',
        cooldownUntil: new Date(recent.createdAt.getTime() + LIMITS.cooldownDays * DAY_MS),
      }
    : { state: 'none' };
};

/** A block ends everything between two people (spec §18 rule 3). */
export const endAllBetween = async (a, b) => {
  const pairKey = pairKeyOf(a, b);
  const now = new Date();
  const pending = await FistBump.find({ pairKey, status: BUMP_STATUS.PENDING })
    .select('_id toUserId')
    .lean();
  await FistBump.updateMany(
    { pairKey, status: BUMP_STATUS.PENDING },
    { $set: { status: BUMP_STATUS.WITHDRAWN, live: false, respondedAt: now } },
  );
  await FistBump.updateMany(
    { pairKey, status: BUMP_STATUS.ACCEPTED },
    { $set: { status: BUMP_STATUS.ENDED, live: false, respondedAt: now } },
  );
  for (const p of pending) {
    await Notifications.removeWhere(p.toUserId, { 'data.bumpId': String(p._id) });
  }
};

/** Daily job: pending bumps older than 30 days expire. → number expired */
export const expireStale = async ({ now = new Date() } = {}) => {
  const res = await FistBump.updateMany(
    { status: BUMP_STATUS.PENDING, createdAt: { $lt: expiryCutoff(now) } },
    { $set: { status: BUMP_STATUS.EXPIRED, live: false } },
  );
  return res.modifiedCount;
};
