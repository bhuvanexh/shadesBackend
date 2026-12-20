import { createHash } from 'node:crypto';
import Star from '../../models/Star.js';
import StarMark from '../../models/StarMark.js';
import CatalogItem from '../../models/CatalogItem.js';
import { searchCatalog, resolveEntry } from '../../services/catalog/index.js';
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

const publicStar = (s, ctx, caught, reported) => ({
  id: String(s._id),
  title: s.title,
  line: s.line,
  kind: s.kind || 'say',
  item: s.item || null,
  createdAt: s.createdAt,
  expiresAt: s.expiresAt,
  catches: s.catches,
  mine: isMine(s, ctx),
  you: { caught, reported },
});

const full = async (s, ctx) => {
  const identities = [];
  if (ctx.deviceHash) identities.push({ deviceHash: ctx.deviceHash });
  if (ctx.viewer) identities.push({ userId: ctx.viewer._id });
  const mark = identities.length
    ? await StarMark.findOne({ starId: s._id, $or: identities, caught: true }).lean()
    : null;
  const reportMark = ctx.deviceHash
    ? await StarMark.findOne({ starId: s._id, deviceHash: ctx.deviceHash, reported: true }).lean()
    : null;
  return publicStar(s, ctx, Boolean(mark), Boolean(reportMark));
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
  if (deviceHash || viewer) {
    const identities = [];
    if (deviceHash) identities.push({ deviceHash });
    if (viewer) identities.push({ userId: viewer._id });
    const caught = await StarMark.find({ $or: identities, caught: true }).distinct('starId');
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
  let title = tidy(body.title);
  const line = tidy(body.line);
  let item = null;
  if (body.kind === 'recommend') {
    // A catalogue id, or a provider hit from the search (resolved now; the title comes from the
    // provider, never from the request).
    const found = body.catalogItemId
      ? await CatalogItem.findOne({
          _id: body.catalogItemId,
          kind: { $in: STAR_KINDS },
          mergedInto: null,
        }).lean()
      : STAR_KINDS.includes(body.itemKind)
        ? await resolveEntry(body.itemKind, {
            provider: body.provider,
            providerId: body.providerId,
          }).catch(() => null)
        : null;
    if (!found) throw new ApiError(400, 'That item cannot be recommended here', [], 'INVALID_ITEM');
    title = found.title;
    item = {
      catalogItemId: found._id,
      kind: found.kind,
      title: found.title,
      subtitle: found.subtitle || '',
      thumbUrl: found.thumbUrl || null,
    };
  }
  if (body.kind !== 'recommend') checkText(title, 'title');
  checkText(line, 'line');
  const doc = await Star.create({
    title,
    line,
    kind: body.kind || 'say',
    item,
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
      {
        $set: {
          caught: true,
          caughtAt: new Date(),
          ...(ctx.viewer ? { userId: ctx.viewer._id } : {}),
        },
        $setOnInsert: { starId: s._id, deviceHash: ctx.deviceHash },
      },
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
    if (ctx.viewer)
      await StarMark.updateOne(
        { starId: s._id, deviceHash: ctx.deviceHash, caught: true },
        { $set: { userId: ctx.viewer._id } },
      );
  }
  return full(s, ctx);
};

const STAR_KINDS = ['film', 'song', 'album', 'book'];

/**
 * Public catalogue search for the composer. Nothing is written here: live provider hits come back
 * as { provider, providerId } and only the one someone actually shoots is resolved, in send().
 */
export const search = async ({ kind, q, source }) => {
  const hits = await searchCatalog(kind, q, { source });
  // Merged duplicates stay out (one read, no writes).
  const ids = hits.filter((hit) => hit.id).map((hit) => hit.id);
  const live = new Set(
    ids.length
      ? (await CatalogItem.find({ _id: { $in: ids }, mergedInto: null }).distinct('_id')).map(
          String,
        )
      : [],
  );
  return hits
    .filter((hit) => !hit.id || live.has(hit.id))
    .map((hit) => ({
      ...(hit.id ? { id: hit.id } : { provider: hit.provider, providerId: hit.providerId }),
      kind: hit.kind,
      title: hit.title,
      subtitle: hit.subtitle || '',
      year: hit.year ?? null,
      thumbUrl: hit.thumbUrl || null,
    }));
};

/** Catches on this device or account, retaining expired stars until the star TTL removes them. */
export const caught = async (ctx) => {
  const or = [];
  if (ctx.deviceHash) or.push({ deviceHash: ctx.deviceHash });
  if (ctx.viewer) or.push({ userId: ctx.viewer._id });
  const marks = await StarMark.find({ $or: or, caught: true })
    .sort({ caughtAt: -1, createdAt: -1 })
    .lean();
  const ids = [...new Set(marks.map((m) => String(m.starId)))];
  const docs = await Star.find({ _id: { $in: ids }, hidden: false }).lean();
  const byId = new Map(docs.map((s) => [String(s._id), s]));
  const selected = ids.filter((id) => byId.has(id)).slice(0, 100);
  const reported = ctx.deviceHash
    ? await StarMark.find({
        starId: { $in: selected },
        deviceHash: ctx.deviceHash,
        reported: true,
      }).distinct('starId')
    : [];
  const reportedIds = new Set(reported.map(String));
  return selected.map((id) => publicStar(byId.get(id), ctx, true, reportedIds.has(id)));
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
