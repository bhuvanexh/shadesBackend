// Admin API for the music index (spec §5.5, §14). The screen comes in Phase 12 part B.
import mongoose from 'mongoose';
import CatalogItem from '../../models/CatalogItem.js';
import CatalogMatchReview from '../../models/CatalogMatchReview.js';
import CatalogImportArtist from '../../models/CatalogImportArtist.js';
import ApiError from '../../utils/ApiError.js';
import { isRedisMock } from '../../config/redis.js';
import { nodeEnv, catalog as catalogConfig } from '../../config/env.js';
import { catalogQueue } from '../../queues/index.js';
import { toPublicItem } from '../../services/catalog/index.js';
import { searchLocal } from '../../services/catalog/search.js';
import { getJobState } from '../../services/catalog/jobLock.js';
import { CATALOG_JOBS, runCatalogJob } from '../../services/catalog/jobs.js';
import { DISMISSED_ATTEMPTS, mergeIntoCandidate } from '../../services/catalog/reconcile.js';
import { undoMerge } from '../../services/catalog/merge.js';
import { addToIndex as addItem, setBoost as boostItem } from '../../services/catalog/freshness.js';
import { addByName as addNamed, searchForAdmin } from '../../services/catalog/adminAdd.js';
import Setting from '../../models/Setting.js';

const MUSIC = ['artist', 'album', 'song'];
const PAGE_SIZE = 20;

const assertId = (id, what = 'Item') => {
  if (!mongoose.isValidObjectId(id)) throw new ApiError(404, `${what} not found`);
};

const adminItem = (item) =>
  item && {
    ...toPublicItem(item),
    userCount: item.userCount || 0,
    popularity: item.popularity || 0,
    boost: item.boost || 0,
    source: item.source || 'pick',
    aliases: item.aliases || [],
  };

/** Counts, job runs and storage for the admin Catalogue tab. */
export const status = async () => {
  const [byKind, typed, reviews, workList, jobs, locks] = await Promise.all([
    CatalogItem.aggregate([
      { $match: { verified: true } },
      {
        $group: {
          _id: { kind: '$kind', source: '$source' },
          n: { $sum: 1 },
          picked: { $sum: { $cond: [{ $gt: ['$userCount', 0] }, 1, 0] } },
        },
      },
    ]),
    CatalogItem.aggregate([
      { $match: { provider: 'text' } },
      {
        $group: {
          _id: '$kind',
          total: { $sum: 1 },
          listed: { $sum: { $cond: [{ $gt: ['$userCount', 0] }, 1, 0] } },
          merged: { $sum: { $cond: [{ $ne: ['$mergedInto', null] }, 1, 0] } },
        },
      },
    ]),
    CatalogMatchReview.aggregate([
      { $group: { _id: { type: '$type', status: '$status' }, n: { $sum: 1 } } },
    ]),
    CatalogImportArtist.aggregate([{ $group: { _id: '$status', n: { $sum: 1 } } }]),
    Promise.all(
      [
        'catalog-import',
        'catalog-reconcile',
        'catalog-trending',
        'catalog-refresh',
        'catalog-releases',
        'catalog-charts',
        'catalog-core',
        'catalog-core-refresh',
      ].map(async (name) => [name, await getJobState(name)]),
    ),
    Setting.find({ _id: /^lock:catalog-/ }).lean(),
  ]);

  let storage = null;
  try {
    const stats = await mongoose.connection.db.command({ collStats: 'catalogitems' });
    storage = { dataMb: stats.size / 2 ** 20, indexMb: stats.totalIndexSize / 2 ** 20 };
  } catch {
    /* not every host allows collStats */
  }

  const indexed = {};
  for (const row of byKind) {
    const { kind, source } = row._id;
    indexed[kind] ||= { total: 0, picked: 0, bySource: {} };
    indexed[kind].total += row.n;
    indexed[kind].picked += row.picked;
    indexed[kind].bySource[source || 'pick'] = row.n;
  }
  const now = new Date();
  return {
    target: catalogConfig.indexTarget,
    importEnabled: catalogConfig.importEnabled,
    musicIndexed: MUSIC.reduce(
      (n, k) => n + (indexed[k]?.bySource?.import || 0) + (indexed[k]?.bySource?.admin || 0),
      0,
    ),
    indexed,
    typed: Object.fromEntries(
      typed.map((t) => [t._id, { total: t.total, listed: t.listed, merged: t.merged }]),
    ),
    reviews: Object.fromEntries(reviews.map((r) => [`${r._id.type}:${r._id.status}`, r.n])),
    workList: Object.fromEntries(workList.map((w) => [w._id, w.n])),
    unresolvedStarterNames: jobs.find(([n]) => n === 'catalog-import')?.[1]?.unresolvedNames || [],
    jobs: Object.fromEntries(
      jobs.map(([name, state]) => [
        name.replace('catalog-', ''),
        {
          lastRun: state.lastRun || null,
          running: locks.some((l) => l._id === `lock:${name}` && l.value?.until > now),
        },
      ]),
    ),
    storage,
  };
};

/** The review list with the typed item and each candidate filled in. */
export const listReviews = async ({ status: st = 'pending', type, kind, page = 1 }) => {
  const filter = { ...(st && { status: st }), ...(type && { type }), ...(kind && { kind }) };
  const [rows, total] = await Promise.all([
    CatalogMatchReview.find(filter)
      .sort({ updatedAt: -1 })
      .skip((page - 1) * PAGE_SIZE)
      .limit(PAGE_SIZE)
      .select('-moves')
      .lean(),
    CatalogMatchReview.countDocuments(filter),
  ]);
  return { page, pageSize: PAGE_SIZE, total, reviews: await present(rows) };
};

const getReview = async (id) =>
  (await present([await CatalogMatchReview.findById(id).select('-moves').lean()]))[0];

async function present(rows) {
  const ids = rows.flatMap((r) => [r.itemId, r.mergedTo, ...r.candidates.map((c) => c.itemId)]);
  const items = await CatalogItem.find({ _id: { $in: ids.filter(Boolean) } }).lean();
  const byId = new Map(items.map((i) => [String(i._id), i]));
  return rows.map((r) => ({
    id: String(r._id),
    type: r.type,
    kind: r.kind,
    status: r.status,
    typed: adminItem(byId.get(String(r.itemId))),
    mergedTo: r.mergedTo ? adminItem(byId.get(String(r.mergedTo))) : null,
    candidates: r.candidates.map((c) => ({
      id: String(c._id),
      reason: c.reason,
      popularity: c.popularity,
      ...(c.itemId
        ? { item: adminItem(byId.get(String(c.itemId))) }
        : {
            item: {
              ...toPublicItem({ ...c.hit, verified: true }),
              popularity: c.popularity,
              userCount: 0,
            },
          }),
    })),
    decidedAt: r.decidedAt,
    updatedAt: r.updatedAt,
  }));
}

const loadReview = async (id, statuses) => {
  assertId(id, 'Review');
  const review = await CatalogMatchReview.findById(id).lean();
  if (!review) throw new ApiError(404, 'Review not found');
  if (!statuses.includes(review.status)) {
    throw new ApiError(409, `This review is already ${review.status}`, [], 'REVIEW_DECIDED');
  }
  return review;
};

export const mergeReview = async (admin, id, { candidateId }) => {
  const review = await loadReview(id, ['pending']);
  const candidate = review.candidates.find((c) => String(c._id) === String(candidateId));
  if (!candidate) throw new ApiError(400, 'Pick one of the candidates', [], 'INVALID_CANDIDATE');
  const typed = await CatalogItem.findById(review.itemId).lean();
  if (!typed || typed.mergedInto) {
    throw new ApiError(409, 'That typed item was already merged', [], 'REVIEW_DECIDED');
  }
  await mergeIntoCandidate(typed, candidate, {
    status: 'merged',
    via: 'api',
    actorId: admin._id,
    review,
  });
  return getReview(review._id);
};

export const dismissReview = async (admin, id) => {
  const review = await loadReview(id, ['pending']);
  await CatalogMatchReview.updateOne(
    { _id: review._id },
    { $set: { status: 'dismissed', decidedBy: admin._id, decidedAt: new Date() } },
  );
  // "None of these": the nightly job stops re-checking this typed item.
  if (review.type === 'match') {
    await CatalogItem.updateOne(
      { _id: review.itemId },
      { $set: { 'reconcile.attempts': DISMISSED_ATTEMPTS, 'reconcile.checkedAt': new Date() } },
    );
  }
  return { id: String(review._id), status: 'dismissed' };
};

export const undoReview = async (admin, id) => {
  const review = await loadReview(id, ['merged', 'auto-merged']);
  await undoMerge({ fromId: review.itemId, toId: review.mergedTo, moves: review.moves });
  await CatalogMatchReview.updateOne(
    { _id: review._id },
    { $set: { status: 'undone', decidedBy: admin._id, decidedAt: new Date() } },
  );
  // An admin said no: the nightly job must not merge it again.
  await CatalogItem.updateOne(
    { _id: review.itemId },
    { $set: { 'reconcile.attempts': DISMISSED_ATTEMPTS, 'reconcile.checkedAt': new Date() } },
  );
  return { id: String(review._id), status: 'undone' };
};

/** Find index items to boost: local search with admin fields, or the top of a kind. */
export const listItems = async ({ kind, q }) => {
  if (q) {
    const hits = await searchLocal(kind, q, { limit: 20 });
    const items = await CatalogItem.find({ _id: { $in: hits.map((h) => h._id) } }).lean();
    const byId = new Map(items.map((i) => [String(i._id), i]));
    return hits.map((h) => adminItem(byId.get(String(h._id)))).filter(Boolean);
  }
  const top = await CatalogItem.find({ kind, verified: true })
    .sort({ rankScore: -1 })
    .limit(20)
    .lean();
  return top.map(adminItem);
};

export const setBoost = async (id, { boost }) => {
  assertId(id);
  return adminItem(await boostItem(id, boost));
};

export const addToIndex = async ({ ref, kind }) => adminItem(await addItem({ ref, kind }));

/** Add by name, step 1: what each source has for a name, marked with what we already hold. */
export const lookupByName = async ({ kind, q }) => searchForAdmin(kind, q);

/** Add by name, step 2: add the chosen result (with its songs, director, author …). */
export const addByName = async (body) => {
  const out = await addNamed(body);
  return {
    created: out.created,
    item: adminItem(out.item),
    related: out.related.map((r) => ({ created: r.created, item: adminItem(r.item) })),
    counts: out.counts,
    boosted: out.boosted,
  };
};

/**
 * "Run now". With the worker (real Redis) the job is queued; without it (dev:local) it runs in
 * this process after the response, in a bounded form so a click never means hours of work.
 */
const INLINE_LIMITS = {
  import: { maxArtists: 25, deadlineMs: 10 * 60 * 1000 },
  releases: { maxArtists: 100, deadlineMs: 10 * 60 * 1000 },
  reconcile: { deadlineMs: 20 * 60 * 1000 },
  refresh: { deadlineMs: 20 * 60 * 1000 },
  trending: {},
  charts: {},
  core: { maxArtists: 40, deadlineMs: 10 * 60 * 1000 },
  'core-refresh': { maxArtists: 60, deadlineMs: 15 * 60 * 1000 },
};

export const runJob = async (name) => {
  if (!CATALOG_JOBS.includes(name)) throw new ApiError(404, 'Unknown job');
  if (!isRedisMock) {
    await catalogQueue.add(name, {});
    return { job: name, queued: true };
  }
  const run = () =>
    runCatalogJob(name, INLINE_LIMITS[name]).catch((err) => {
      if (err.code !== 'JOB_BUSY') console.warn(`[catalog:${name}] run now failed: ${err.message}`);
      return { error: err.code || err.message };
    });
  // Tests wait for the result; dev returns at once and the job runs in the background.
  if (nodeEnv === 'test') return { job: name, result: await run() };
  setImmediate(run);
  return { job: name, started: true };
};
