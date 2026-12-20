import { createHash } from 'node:crypto';
import Star from '../../models/Star.js';
import StarMark from '../../models/StarMark.js';
import ApiError from '../../utils/ApiError.js';
import { lightCheck } from '../../services/moderation/lightFilter.js';
import { LIFE_DAYS, SKY_SIZE, pickSky } from '../../services/stars/pick.js';
import { NOTIFICATION_TYPES } from '../../models/Notification.js';
import { notify } from '../notifications/notification.service.js';

// Shooting stars (Phase 43, spec §7.6). No account needed to send or catch; a random id the browser
// keeps (hashed here) stands in for "this phone". Text passes the light filter (slurs, phone numbers
// and emails blocked; swearing and links allowed; DECISIONS 2026-12-20). Stars are anonymous.

export const REPORTS_TO_HIDE = 3;
export const CANDIDATES = 400;
const CATCH_MILESTONES = new Set([1, 10, 50]);

export const hashDevice = (id) => createHash('sha256').update(`star:${id}`).digest('hex');

const REASON_MESSAGE = {
  slur: 'That has a word we don’t allow. Try saying it another way.',
  phone: 'No phone numbers on stars.',
  email: 'No email addresses on stars.',
};
const tidy = (s) =>
  String(s || '')
    .trim()
    .replace(/\s+/g, ' ');
const checkText = (text, field) => {
  const reason = text && lightCheck(text);
  if (reason)
    throw new ApiError(400, REASON_MESSAGE[reason], [field], `STAR_${reason.toUpperCase()}`);
};

const active = () => ({ hidden: false, expiresAt: { $gt: new Date() } });

const isMine = (s, { viewer, deviceHash }) =>
  Boolean(deviceHash && s.deviceHash === deviceHash) ||
  Boolean(viewer && s.userId && String(s.userId) === String(viewer._id));

const full = async (s, ctx) => {
  const mark = ctx.deviceHash
    ? await StarMark.findOne({ starId: s._id, deviceHash: ctx.deviceHash }).lean()
    : null;
  return {
    id: String(s._id),
    title: s.title,
    line: s.line,
    createdAt: s.createdAt,
    expiresAt: s.expiresAt,
    catches: s.catches,
    mine: isMine(s, ctx),
    you: { caught: Boolean(mark?.caught), reported: Boolean(mark?.reported) },
  };
};

const findActive = async (id) => {
  const s = await Star.findOne({ _id: id, ...active() }).lean();
  if (!s) throw new ApiError(404, 'This star has burnt out', [], 'STAR_GONE');
  return s;
};

/**
 * GET /stars/sky — up to 20 stars for this phone's sky: live, not its own, not already caught.
 * Only ids and ages travel here; the words arrive when a star is caught.
 */
export const sky = async ({ viewer, deviceHash }) => {
  const filter = active();
  const not = [];
  if (deviceHash) not.push({ deviceHash });
  if (viewer) not.push({ userId: viewer._id });
  if (not.length) filter.$nor = not;
  if (deviceHash) {
    const caught = await StarMark.find({ deviceHash, caught: true }).distinct('starId');
    if (caught.length) filter._id = { $nin: caught };
  }
  const [candidates, live] = await Promise.all([
    Star.find(filter).sort({ createdAt: -1 }).limit(CANDIDATES).select('createdAt catches').lean(),
    Star.countDocuments(active()),
  ]);
  const picked = pickSky(candidates, { size: SKY_SIZE });
  return {
    live,
    left: candidates.length,
    stars: picked.map((s) => ({ id: String(s._id), createdAt: s.createdAt })),
  };
};

/** GET /stars/:id — one star (shared links, "your stars"). */
export const getOne = async (id, ctx) => full(await findActive(id), ctx);

/** POST /stars — send one. body: { title, line } */
export const send = async (body, ctx) => {
  const title = tidy(body.title);
  const line = tidy(body.line);
  checkText(title, 'title');
  checkText(line, 'line');
  const doc = await Star.create({
    title,
    line,
    userId: ctx.viewer?._id || null,
    deviceHash: ctx.deviceHash,
    expiresAt: new Date(Date.now() + LIFE_DAYS * 24 * 60 * 60 * 1000),
  });
  return full(doc.toObject(), ctx);
};

/** POST /stars/:id/catch — counts once per phone (catching your own doesn't count). */
export const catchOne = async (id, ctx) => {
  const s = await findActive(id);
  if (!isMine(s, ctx)) {
    const res = await StarMark.updateOne(
      { starId: s._id, deviceHash: ctx.deviceHash, caught: { $ne: true } },
      { $set: { caught: true }, $setOnInsert: { starId: s._id, deviceHash: ctx.deviceHash } },
      { upsert: true },
    ).catch((err) => {
      if (err?.code === 11000) return { modifiedCount: 0, upsertedCount: 0 };
      throw err;
    });
    if (res.modifiedCount || res.upsertedCount) {
      const updated = await Star.findByIdAndUpdate(
        s._id,
        { $inc: { catches: 1 } },
        { new: true },
      ).lean();
      if (updated.userId && CATCH_MILESTONES.has(updated.catches))
        await notify(updated.userId, NOTIFICATION_TYPES.STAR_CAUGHT, {
          data: { starId: String(updated._id), catches: updated.catches, title: updated.title },
        }).catch(() => {});
      return full(updated, ctx);
    }
  }
  return full(s, ctx);
};

/** POST /stars/:id/report — hidden after REPORTS_TO_HIDE phones report it. */
export const report = async (id, ctx) => {
  const s = await findActive(id);
  const mark = await StarMark.findOneAndUpdate(
    { starId: s._id, deviceHash: ctx.deviceHash },
    { $setOnInsert: { starId: s._id, deviceHash: ctx.deviceHash } },
    { upsert: true, new: true },
  );
  if (!mark.reported) {
    await StarMark.updateOne({ _id: mark._id }, { $set: { reported: true } });
    const updated = await Star.findByIdAndUpdate(s._id, { $inc: { reports: 1 } }, { new: true });
    if (updated.reports >= REPORTS_TO_HIDE && !updated.hidden) {
      updated.hidden = true;
      updated.hiddenReason = 'reports';
      await updated.save();
    }
  }
  return { reported: true };
};

/** GET /stars/mine — what this phone (or account) sent, newest first, live or not. */
export const mine = async ({ viewer, deviceHash }) => {
  const or = [{ deviceHash }];
  if (viewer) or.push({ userId: viewer._id });
  const docs = await Star.find({ $or: or }).sort({ createdAt: -1 }).limit(30).lean();
  const now = new Date();
  return docs.map((s) => ({
    id: String(s._id),
    title: s.title,
    line: s.line,
    catches: s.catches,
    flying: !s.hidden && s.expiresAt > now,
    hidden: s.hidden,
    createdAt: s.createdAt,
    expiresAt: s.expiresAt,
  }));
};

// ---------- Admin ----------

/** GET /stars/admin/all — newest first, hidden ones included, with reports. */
export const adminList = async ({ hidden } = {}) => {
  const filter = hidden === undefined ? {} : { hidden };
  const docs = await Star.find(filter)
    .sort({ createdAt: -1 })
    .limit(200)
    .populate('userId', 'username')
    .lean();
  return docs.map((s) => ({
    id: String(s._id),
    title: s.title,
    line: s.line,
    username: s.userId?.username || null,
    catches: s.catches,
    reports: s.reports,
    hidden: s.hidden,
    hiddenReason: s.hiddenReason,
    createdAt: s.createdAt,
    expiresAt: s.expiresAt,
  }));
};

/** POST /stars/admin/:id/hidden { hidden } */
export const adminSetHidden = async (id, hidden) => {
  const s = await Star.findById(id);
  if (!s) throw new ApiError(404, 'Star not found');
  s.hidden = hidden;
  s.hiddenReason = hidden ? 'admin' : '';
  if (!hidden) s.reports = 0;
  await s.save();
  return { id: String(s._id), hidden: s.hidden };
};
