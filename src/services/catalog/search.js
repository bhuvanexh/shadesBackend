// Local catalogue search (spec §5.5): word-prefix keys in one indexed field, no search service.
//
// Order: items Shades users picked come first (most picked first), then everything else by
// rank (ListenBrainz listeners × admin boost). Within each group an exact title match counts like
// 10× the listeners and a title that starts with the query like ~3×, so "creep" puts the song
// called Creep above songs that only have "creep" in the artist's name.
import CatalogItem from '../../models/CatalogItem.js';
import redis from '../../config/redis.js';
import { cleanText, normalizeText, queryTokens } from './normalize.js';

export const MUSIC_KINDS = new Set(['artist', 'album', 'song']);
const LOCAL_TTL_SEC = 2 * 60;
const POPULAR_TTL_SEC = 10 * 60;
const PICKED_LIMIT = 20;
const RANKED_LIMIT = 40;

// Everything toPublicItem and the ordering need; never the (large) searchKeys array.
const FIELDS =
  'kind provider providerId title subtitle year thumbUrl verified userCount rankScore cleanTitle matchKey creatorNames chartRank';

const titleBonus = (item, needle) => {
  if (!needle || !item.cleanTitle) return 0;
  if (item.cleanTitle === needle) return 1;
  return item.cleanTitle.startsWith(needle) ? 0.5 : 0;
};

/** Pure ordering, exported for tests: picked first (by picks), then rank, title match as a lift. */
export const orderResults = (items, q) => {
  const needle = cleanText(q);
  const score = (item) => Math.log10(Math.max(1, item.rankScore || 100)) + titleBonus(item, needle);
  const seen = new Set();
  return [...items]
    .sort((a, b) => {
      const pa = a.userCount > 0 ? 1 : 0;
      const pb = b.userCount > 0 ? 1 : 0;
      if (pa !== pb) return pb - pa;
      if (pa && a.userCount !== b.userCount) return b.userCount - a.userCount;
      return score(b) - score(a);
    })
    .filter((item) => {
      // One row per song even if two recordings were ever stored.
      const key = item.matchKey || String(item._id);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
};

const filterFor = (kind, tokens) => ({
  kind,
  verified: true,
  searchKeys: tokens.length === 1 ? tokens[0] : { $all: tokens },
});

/** Local results for one kind, ordered, cached ~10 min. [] for queries under 2 characters. */
export const searchLocal = async (kind, q, { limit = 8 } = {}) => {
  const norm = normalizeText(q);
  if (norm.length < 2) return [];
  const tokens = queryTokens(norm);
  const cacheKey = `catalog:local:${kind}:${norm}`;
  const cached = await redis.get(cacheKey);
  if (cached) return JSON.parse(cached).slice(0, limit);

  const filter = filterFor(kind, tokens);
  const [picked, ranked] = await Promise.all([
    CatalogItem.find({ ...filter, userCount: { $gt: 0 } })
      .sort({ userCount: -1 })
      .limit(PICKED_LIMIT)
      .select(FIELDS)
      .lean(),
    CatalogItem.find(filter).sort({ rankScore: -1 }).limit(RANKED_LIMIT).select(FIELDS).lean(),
  ]);
  const byId = new Map([...ranked, ...picked].map((item) => [String(item._id), item]));
  const results = orderResults([...byId.values()], norm).slice(0, 20);
  await redis.set(cacheKey, JSON.stringify(results), 'EX', LOCAL_TTL_SEC);
  return results.slice(0, limit);
};

/**
 * "Popular on Shades", shown before typing: trending picks (last 7 days), then most picked,
 * then (music) the most-listened index items to fill the list.
 */
export const popularItems = async (kind, { limit = 8 } = {}) => {
  const cacheKey = `catalog:popular:${kind}`;
  const cached = await redis.get(cacheKey);
  if (cached) return JSON.parse(cached).slice(0, limit);

  const picked = await CatalogItem.find({ kind, verified: true, userCount: { $gt: 0 } })
    .sort({ trendingCount: -1, userCount: -1 })
    .limit(limit)
    .select(FIELDS)
    .lean();
  let results = picked;
  if (picked.length < limit && MUSIC_KINDS.has(kind)) {
    const fill = await CatalogItem.find({
      kind,
      verified: true,
      _id: { $nin: picked.map((i) => i._id) },
    })
      .sort({ rankScore: -1 })
      .limit(limit - picked.length)
      .select(FIELDS)
      .lean();
    results = [...picked, ...fill];
  }
  await redis.set(cacheKey, JSON.stringify(results), 'EX', POPULAR_TTL_SEC);
  return results;
};
