import mongoose from 'mongoose';
import User from '../../models/User.js';
import UserShade from '../../models/UserShade.js';
import CatalogItem from '../../models/CatalogItem.js';
import redis from '../../config/redis.js';
import ApiError from '../../utils/ApiError.js';
import { SHADE_IDS } from '../../constants/shades.js';
import { computeMatch } from '../../services/matching/score.js';
import { viewerCanViewFullProfile } from '../../services/users/permissions.js';
import { blockedIdsFor } from '../people/people.service.js';

// Matching (spec §6) on top of the pure scorer: loads both people's shades, the catalogue
// metadata and shade populations, and caches results by (viewer, target, both shade versions),
// so editing a shade invalidates naturally.

const MATCH_TTL = 24 * 60 * 60;
const POPULATION_TTL = 5 * 60;
export const PRIORITIES_MAX = 200;

const ITEM_FIELDS = 'title kind key creatorIds creatorNames genres tags year language userCount';

const cacheGet = async (key) => {
  try {
    const raw = await redis.get(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
};
const cacheSet = async (key, value, ttl) => {
  try {
    await redis.set(key, JSON.stringify(value), 'EX', ttl);
  } catch {
    /* non-fatal */
  }
};

/** People with each shade filled (N in idf). */
export const shadePopulation = async () => {
  const cached = await cacheGet('match:population:v1');
  if (cached) return cached;
  const rows = await UserShade.aggregate([
    { $match: { 'itemIds.0': { $exists: true } } },
    { $group: { _id: '$shade', n: { $sum: 1 } } },
  ]);
  const population = Object.fromEntries(SHADE_IDS.map((s) => [s, 0]));
  rows.forEach((r) => {
    population[r._id] = r.n;
  });
  await cacheSet('match:population:v1', population, POPULATION_TTL);
  return population;
};

/** userId → { shades: { music: [{ itemId, rank }] }, version: 'music:3|film:1' } */
const loadShades = async (userIds) => {
  const docs = await UserShade.find({
    userId: { $in: userIds },
    'itemIds.0': { $exists: true },
  })
    .select('userId shade lists version')
    .lean();
  const out = new Map(userIds.map((id) => [String(id), { shades: {}, versions: [] }]));
  for (const doc of docs) {
    if (!SHADE_IDS.includes(doc.shade)) continue;
    const entry = out.get(String(doc.userId));
    if (!entry) continue;
    const lists = doc.lists instanceof Map ? Object.fromEntries(doc.lists) : doc.lists || {};
    entry.shades[doc.shade] = Object.values(lists)
      .flat()
      .map((e) => ({ itemId: String(e.itemId), rank: e.rank }));
    entry.versions.push(`${doc.shade}:${doc.version}`);
  }
  for (const entry of out.values()) entry.version = entry.versions.sort().join('|');
  return out;
};

const loadItems = async (shadeSets) => {
  const ids = new Set();
  for (const shades of shadeSets) {
    for (const entries of Object.values(shades)) entries.forEach((e) => ids.add(e.itemId));
  }
  const docs = await CatalogItem.find({ _id: { $in: [...ids] } })
    .select(ITEM_FIELDS)
    .lean();
  return new Map(docs.map((d) => [String(d._id), d]));
};

const isId = (id) => mongoose.Types.ObjectId.isValid(id);

/**
 * GET /match/:userId. Only viewers who can open full profiles (an account and a filled shade)
 * get a match; blocked people look like they don't exist.
 */
export const getMatch = async (viewer, targetId) => {
  if (!(await viewerCanViewFullProfile(viewer))) {
    throw new ApiError(403, 'Fill any shade to see your match', [], 'PROFILE_GATE');
  }
  if (!isId(targetId)) throw new ApiError(404, 'User not found');
  const target = await User.findOne({ _id: targetId, isActive: true }).select('_id').lean();
  if (!target || (await blockedIdsFor(viewer._id)).has(String(targetId))) {
    throw new ApiError(404, 'User not found');
  }
  const shades = await loadShades([viewer._id, target._id]);
  const a = shades.get(String(viewer._id));
  const b = shades.get(String(target._id));
  const key = `match:v1:${viewer._id}:${target._id}:${a.version}:${b.version}`;
  const cached = await cacheGet(key);
  if (cached) return cached;
  const items = await loadItems([a.shades, b.shades]);
  const match = computeMatch({
    shadesA: a.shades,
    shadesB: b.shades,
    items,
    population: await shadePopulation(),
  });
  await cacheSet(key, match, MATCH_TTL);
  return match;
};

/**
 * The viewer's best matches among `ids` (the welcome box, Phase 36): up to `limit` people with a
 * score above 0, best first, each with their strongest reason. Same cache as getMatch. The caller
 * has already removed blocked people and the viewer. → [{ id, percent, reason }]
 */
export const bestMatches = async (viewer, ids, limit = 3) => {
  const wanted = [...new Set(ids.map(String))]
    .filter((id) => isId(id) && id !== String(viewer._id))
    .slice(0, PRIORITIES_MAX);
  if (!wanted.length) return [];
  const shades = await loadShades([viewer._id, ...wanted]);
  const mine = shades.get(String(viewer._id));
  const population = await shadePopulation();
  const scored = [];
  const toCompute = [];
  for (const id of wanted) {
    const theirs = shades.get(id);
    const key = `match:v1:${viewer._id}:${id}:${mine.version}:${theirs.version}`;
    const cached = await cacheGet(key);
    if (cached) scored.push({ id, match: cached });
    else toCompute.push({ id, theirs, key });
  }
  if (toCompute.length) {
    const items = await loadItems([mine.shades, ...toCompute.map((t) => t.theirs.shades)]);
    for (const { id, theirs, key } of toCompute) {
      const match = computeMatch({
        shadesA: mine.shades,
        shadesB: theirs.shades,
        items,
        population,
      });
      await cacheSet(key, match, MATCH_TTL);
      scored.push({ id, match });
    }
  }
  return scored
    .filter((s) => s.match.percent > 0)
    .sort((a, b) => b.match.percent - a.match.percent || a.id.localeCompare(b.id))
    .slice(0, limit)
    .map(({ id, match }) => ({ id, percent: match.percent, reason: match.reasons?.[0] || null }));
};

/**
 * POST /match/priorities: { id: percent } for up to 200 people (map label order, spec §7.2).
 * Unqualified viewers get {} (the map keeps its stable random order).
 */
export const getPriorities = async (viewer, ids) => {
  if (!(await viewerCanViewFullProfile(viewer))) return {};
  const blocked = await blockedIdsFor(viewer._id);
  const wanted = [...new Set(ids.map(String))]
    .filter((id) => isId(id) && id !== String(viewer._id) && !blocked.has(id))
    .slice(0, PRIORITIES_MAX);
  if (!wanted.length) return {};
  const shades = await loadShades([viewer._id, ...wanted]);
  const mine = shades.get(String(viewer._id));
  const population = await shadePopulation();
  const result = {};
  const toCompute = [];
  for (const id of wanted) {
    const theirs = shades.get(id);
    const key = `match:v1:${viewer._id}:${id}:${mine.version}:${theirs.version}`;
    const cached = await cacheGet(key);
    if (cached) result[id] = cached.percent;
    else toCompute.push({ id, theirs, key });
  }
  if (toCompute.length) {
    const items = await loadItems([mine.shades, ...toCompute.map((t) => t.theirs.shades)]);
    for (const { id, theirs, key } of toCompute) {
      const match = computeMatch({
        shadesA: mine.shades,
        shadesB: theirs.shades,
        items,
        population,
      });
      result[id] = match.percent;
      await cacheSet(key, match, MATCH_TTL);
    }
  }
  return result;
};
