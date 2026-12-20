import { createHash } from 'node:crypto';
import Firefly from '../../models/Firefly.js';
import FireflyMark from '../../models/FireflyMark.js';
import Area from '../../models/Area.js';
import User from '../../models/User.js';
import ApiError from '../../utils/ApiError.js';
import { resolveEntry, toPublicItem } from '../../services/catalog/index.js';
import { lightCheck } from '../../services/moderation/lightFilter.js';
import {
  LIFE_DAYS,
  NCR_BOX,
  insideNcr,
  kmFlown,
  newFlight,
  positionAt,
} from '../../services/fireflies/drift.js';
import { blockedIdsFor } from '../people/people.service.js';
import { NOTIFICATION_TYPES } from '../../models/Notification.js';
import { notify } from '../notifications/notification.service.js';

// Fireflies (Phase 41, spec §7.6). No account needed to release or catch; a random id the browser
// keeps (hashed here) stands in for "this phone". Text passes the light filter (slurs, phone numbers
// and emails blocked; swearing and links allowed; DECISIONS 2026-12-20).

export const MAX_LIST = 300;
export const REPORTS_TO_HIDE = 3;
export const MAX_POSTMARKS = 20;
const CATCH_MILESTONES = new Set([1, 10, 50]);

export const hashDevice = (id) => createHash('sha256').update(`firefly:${id}`).digest('hex');

const REASON_MESSAGE = {
  slur: 'That has a word we don’t allow. Try saying it another way.',
  phone: 'No phone numbers on fireflies.',
  email: 'No email addresses on fireflies.',
};
const checkText = (text, field) => {
  const reason = text && lightCheck(text);
  if (reason)
    throw new ApiError(400, REASON_MESSAGE[reason], [field], `FIREFLY_${reason.toUpperCase()}`);
};

const active = () => ({ hidden: false, expiresAt: { $gt: new Date() } });

const jitter = (v) => v + (Math.random() - 0.5) * 0.008; // about ±400 m, so fireflies don't stack

/** Where a firefly starts: the chosen area's point, else a random area's (never a person's place). */
const originFor = async (areaKey) => {
  if (areaKey) {
    const area = await Area.findOne({ key: areaKey, hidden: false }).lean();
    if (!area) throw new ApiError(400, 'That area isn’t on our list', [], 'FIREFLY_AREA');
    return { point: area.location.coordinates.map(jitter), label: area.label };
  }
  const [area] = await Area.aggregate([{ $match: { hidden: false } }, { $sample: { size: 1 } }]);
  if (area && insideNcr(area.location.coordinates))
    return { point: area.location.coordinates.map(jitter), label: area.label };
  return {
    point: [
      NCR_BOX.west + Math.random() * (NCR_BOX.east - NCR_BOX.west),
      NCR_BOX.south + Math.random() * (NCR_BOX.north - NCR_BOX.south),
    ],
    label: '',
  };
};

/** The named area closest to a point (for postmarks). */
const areaLabelNear = async (point) => {
  const area = await Area.findOne({
    hidden: false,
    location: { $near: { $geometry: { type: 'Point', coordinates: point }, $maxDistance: 15000 } },
  })
    .select('label')
    .lean();
  return area?.label || 'Somewhere in NCR';
};

const compact = (f) => ({
  id: String(f._id),
  kind: f.kind,
  origin: f.origin,
  heading: f.heading,
  speedKmh: f.speedKmh,
  createdAt: f.createdAt,
  catches: f.catches,
});

/** GET /fireflies — the sky: every active firefly (newest first, capped), compact. */
export const listActive = async () => {
  const docs = await Firefly.find(active())
    .sort({ createdAt: -1 })
    .limit(MAX_LIST)
    .select('kind origin heading speedKmh createdAt catches')
    .lean();
  return { now: new Date(), fireflies: docs.map(compact) };
};

const CATALOG_FIELDS = 'kind provider providerId title subtitle year thumbUrl verified';

const signatureFor = async (f, viewer) => {
  if (f.signature === 'nickname' && f.nickname) return { kind: 'nickname', nickname: f.nickname };
  if (f.signature === 'user' && f.userId) {
    const user = await User.findOne({ _id: f.userId, isActive: true })
      .select('username avatarId')
      .lean();
    // Blocks either way: the firefly stays, the name doesn't (spec §18 rule 3).
    if (user && viewer) {
      const blocked = await blockedIdsFor(viewer._id);
      if (blocked.has(String(user._id))) return { kind: 'anon' };
    }
    if (user) return { kind: 'user', username: user.username, avatarId: user.avatarId };
  }
  return { kind: 'anon' };
};

const full = async (f, { viewer, deviceHash }) => {
  const mark = deviceHash
    ? await FireflyMark.findOne({ fireflyId: f._id, deviceHash }).lean()
    : null;
  const catalog = f.catalogItem?._id ? toPublicItem(f.catalogItem) : null;
  return {
    ...compact(f),
    item: {
      kind: f.kind,
      title: catalog?.title || f.text,
      subtitle: catalog?.subtitle || '',
      thumbUrl: catalog?.thumbUrl || null,
      catalog,
    },
    note: f.note,
    signature: await signatureFor(f, viewer),
    originLabel: f.originLabel,
    postmarks: f.postmarks.map((p) => ({ label: p.label, at: p.at })),
    km: kmFlown(f),
    expiresAt: f.expiresAt,
    mine:
      Boolean(deviceHash && f.deviceHash === deviceHash) ||
      Boolean(viewer && f.userId && String(f.userId) === String(viewer._id)),
    you: {
      caught: Boolean(mark?.caught),
      flewOn: Boolean(mark?.flewOn),
      reported: Boolean(mark?.reported),
    },
  };
};

const findActive = async (id) => {
  const f = await Firefly.findOne({ _id: id, ...active() }).populate('catalogItem', CATALOG_FIELDS);
  if (!f) throw new ApiError(404, 'This firefly has flown off', [], 'FIREFLY_GONE');
  return f;
};

/** GET /fireflies/:id — the postcard. */
export const getOne = async (id, ctx) => full((await findActive(id)).toObject(), ctx);

/**
 * POST /fireflies — release one.
 * body: { item: { kind, provider, providerId } | { kind, text }, note, sign: 'anon'|'user'|'nickname',
 *         nickname?, areaKey? }
 */
export const release = async (body, { viewer, deviceHash }) => {
  const { item, note = '', sign = 'anon', areaKey } = body;
  let catalogItem = null;
  let text = '';
  if (item.text !== undefined) {
    text = item.text.trim().replace(/\s+/g, ' ');
    checkText(text, 'item');
  } else {
    catalogItem = (
      await resolveEntry(item.kind, { provider: item.provider, providerId: item.providerId })
    )._id;
  }
  checkText(note, 'note');
  let signature = 'anon';
  let nickname = '';
  if (sign === 'user') {
    if (!viewer)
      throw new ApiError(401, 'Sign in to sign with your username', [], 'FIREFLY_SIGN_IN');
    signature = 'user';
  } else if (sign === 'nickname') {
    nickname = String(body.nickname || '')
      .replace(/^@+/, '')
      .trim();
    checkText(nickname, 'nickname');
    if (nickname) signature = 'nickname';
  }
  const { point, label } = await originFor(areaKey);
  const doc = await Firefly.create({
    kind: item.kind,
    catalogItem,
    text,
    note,
    signature,
    nickname,
    userId: viewer?._id || null,
    deviceHash,
    origin: point,
    originLabel: label,
    ...newFlight(),
    expiresAt: new Date(Date.now() + LIFE_DAYS * 24 * 60 * 60 * 1000),
  });
  return getOne(doc._id, { viewer, deviceHash });
};

const markFor = (fireflyId, deviceHash) =>
  FireflyMark.findOneAndUpdate(
    { fireflyId, deviceHash },
    { $setOnInsert: { fireflyId, deviceHash } },
    { upsert: true, new: true },
  );

/** POST /fireflies/:id/catch — counts once per phone (opening your own doesn't count). */
export const catchOne = async (id, ctx) => {
  const f = await findActive(id);
  const own = f.deviceHash === ctx.deviceHash;
  if (!own) {
    const res = await FireflyMark.updateOne(
      { fireflyId: f._id, deviceHash: ctx.deviceHash, caught: { $ne: true } },
      { $set: { caught: true }, $setOnInsert: { fireflyId: f._id, deviceHash: ctx.deviceHash } },
      { upsert: true },
    ).catch((err) => {
      if (err?.code === 11000) return { modifiedCount: 0, upsertedCount: 0 };
      throw err;
    });
    if (res.modifiedCount || res.upsertedCount) {
      const updated = await Firefly.findByIdAndUpdate(
        f._id,
        { $inc: { catches: 1 } },
        { new: true },
      ).lean();
      if (updated.userId && CATCH_MILESTONES.has(updated.catches))
        await notify(updated.userId, NOTIFICATION_TYPES.FIREFLY_CAUGHT, {
          data: { fireflyId: String(updated._id), catches: updated.catches, km: kmFlown(updated) },
        }).catch(() => {});
    }
  }
  return getOne(f._id, ctx);
};

/** POST /fireflies/:id/fly-on — stamp the postmark of where it was caught (once per phone). */
export const flyOn = async (id, ctx) => {
  const f = await findActive(id);
  if (f.deviceHash === ctx.deviceHash)
    throw new ApiError(400, 'Let someone else catch it first', [], 'FIREFLY_OWN');
  const mark = await markFor(f._id, ctx.deviceHash);
  if (!mark.flewOn) {
    const label = await areaLabelNear(positionAt(f));
    await FireflyMark.updateOne({ _id: mark._id }, { $set: { flewOn: true, caught: true } });
    await Firefly.updateOne(
      { _id: f._id },
      { $push: { postmarks: { $each: [{ label, at: new Date() }], $slice: -MAX_POSTMARKS } } },
    );
  }
  return getOne(f._id, ctx);
};

/** POST /fireflies/:id/report — hidden after REPORTS_TO_HIDE phones report it. */
export const report = async (id, ctx) => {
  const f = await findActive(id);
  const mark = await markFor(f._id, ctx.deviceHash);
  if (!mark.reported) {
    await FireflyMark.updateOne({ _id: mark._id }, { $set: { reported: true } });
    const updated = await Firefly.findByIdAndUpdate(f._id, { $inc: { reports: 1 } }, { new: true });
    if (updated.reports >= REPORTS_TO_HIDE && !updated.hidden) {
      updated.hidden = true;
      updated.hiddenReason = 'reports';
      await updated.save();
    }
  }
  return { reported: true };
};

/** GET /fireflies/mine — what this phone (or account) released, newest first, active or not. */
export const mine = async ({ viewer, deviceHash }) => {
  const or = [{ deviceHash }];
  if (viewer) or.push({ userId: viewer._id });
  const docs = await Firefly.find({ $or: or })
    .sort({ createdAt: -1 })
    .limit(30)
    .populate('catalogItem', CATALOG_FIELDS)
    .lean();
  const now = new Date();
  return docs.map((f) => ({
    id: String(f._id),
    title: f.catalogItem?.title || f.text,
    kind: f.kind,
    note: f.note,
    catches: f.catches,
    postmarks: f.postmarks.length,
    km: kmFlown(f, now),
    flying: !f.hidden && f.expiresAt > now,
    hidden: f.hidden,
    createdAt: f.createdAt,
  }));
};

// ---------- Admin ----------

/** GET /fireflies/admin/all — newest first, hidden ones included, with reports. */
export const adminList = async ({ hidden } = {}) => {
  const filter = hidden === undefined ? {} : { hidden };
  const docs = await Firefly.find(filter)
    .sort({ createdAt: -1 })
    .limit(200)
    .populate('catalogItem', 'title kind')
    .populate('userId', 'username')
    .lean();
  return docs.map((f) => ({
    id: String(f._id),
    title: f.catalogItem?.title || f.text,
    kind: f.kind,
    note: f.note,
    signature: f.signature,
    username: f.userId?.username || null,
    nickname: f.nickname,
    catches: f.catches,
    reports: f.reports,
    hidden: f.hidden,
    hiddenReason: f.hiddenReason,
    createdAt: f.createdAt,
    expiresAt: f.expiresAt,
  }));
};

/** POST /fireflies/admin/:id/hidden { hidden } */
export const adminSetHidden = async (id, hidden) => {
  const f = await Firefly.findById(id);
  if (!f) throw new ApiError(404, 'Firefly not found');
  f.hidden = hidden;
  f.hiddenReason = hidden ? 'admin' : '';
  if (!hidden) f.reports = 0;
  await f.save();
  return { id: String(f._id), hidden: f.hidden };
};
