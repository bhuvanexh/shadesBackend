import UserShade from '../../models/UserShade.js';
import CatalogItem from '../../models/CatalogItem.js';
import redis from '../../config/redis.js';
import { idf } from '../matching/score.js';

// Rarity for shade cards (spec §6.3): for each person's shade, the mean idf of their items, then
// the share of other people with that shade whose mean is lower: "Rarer than 84% of Delhi".
// Shown only once the shade has at least 30 people; before that, founding status.
// Recomputed hourly (worker) and cached; development computes on demand.

export const RARITY_MIN_POPULATION = 30;
const CACHE_KEY = 'rarity:v1';
const CACHE_TTL = 60 * 60;

/**
 * Pure. shades: [{ userId, itemIds }], counts: Map(itemId → userCount), N: people with the shade.
 * → Map(userId → percent 0–100): the share of OTHER people whose shade is less rare.
 */
export const rarityPercentiles = (shades, counts, N) => {
  const scored = shades
    .map(({ userId, itemIds }) => {
      const ids = itemIds.map(String);
      const mean = ids.length
        ? ids.reduce((s, id) => s + idf(N, counts.get(id) || 1), 0) / ids.length
        : 0;
      return { userId: String(userId), mean };
    })
    .sort((a, b) => a.mean - b.mean);
  const out = new Map();
  const others = Math.max(1, scored.length - 1);
  let below = 0;
  for (let i = 0; i < scored.length; i += 1) {
    // Ties count as "not rarer than": people with the same mean share the lower percentile.
    if (i > 0 && scored[i].mean > scored[i - 1].mean) below = i;
    out.set(scored[i].userId, Math.round((100 * below) / others));
  }
  return out;
};

/** Recompute every shade's percentiles and cache them. → { music: { N, byUser } … } */
export const recomputeRarity = async () => {
  const docs = await UserShade.find({ 'itemIds.0': { $exists: true } })
    .select('userId shade itemIds')
    .lean();
  const byShade = new Map();
  docs.forEach((d) => {
    if (!byShade.has(d.shade)) byShade.set(d.shade, []);
    byShade.get(d.shade).push(d);
  });
  const ids = [...new Set(docs.flatMap((d) => d.itemIds.map(String)))];
  const counts = new Map(
    (
      await CatalogItem.find({ _id: { $in: ids } })
        .select('userCount')
        .lean()
    ).map((i) => [String(i._id), i.userCount || 1]),
  );
  const result = {};
  for (const [shade, shades] of byShade) {
    result[shade] = {
      N: shades.length,
      byUser: Object.fromEntries(rarityPercentiles(shades, counts, shades.length)),
    };
  }
  try {
    await redis.set(CACHE_KEY, JSON.stringify(result), 'EX', CACHE_TTL);
  } catch {
    /* non-fatal */
  }
  return result;
};

const load = async () => {
  try {
    const raw = await redis.get(CACHE_KEY);
    if (raw) return JSON.parse(raw);
  } catch {
    /* fall through */
  }
  return recomputeRarity();
};

/** → { population, percent | null } — percent is null until the shade has 30+ people. */
export const rarityFor = async (userId, shade) => {
  const all = await load();
  const entry = all[shade];
  const population = entry?.N || 0;
  const percent = entry?.byUser?.[String(userId)];
  return {
    population,
    percent: population >= RARITY_MIN_POPULATION && percent !== undefined ? percent : null,
  };
};
