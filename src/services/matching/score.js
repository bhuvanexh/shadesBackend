// Taste matching (spec §6). Pure: no database. The caller supplies both people's shades, the
// catalogue metadata of every item involved, and how many people have each shade.
//
// Per shade both people have filled:
//   1. Same item   — idf-weighted (rarer = stronger), rank-aware (higher ranks count a bit more).
//   2. Same creator — A lists an artist and B an album by them, or both list films by one
//      director: about half a shared item.
//   3. Same corner — overlap of genres/tags, modulated by era and language. Low weight.
// The overall percent is the mean over shades both have filled. The formula and its calibration
// targets are written into spec §6.2; the tests in score.test.js enforce them.

export const WEIGHTS = Object.freeze({
  rankBoost: 0.25, // rank 1 counts 1.25×, rank 5 counts 1×
  creator: 0.5, // a shared creator is worth half a shared item
  // A single rare shared item should feel significant on its own (≥ 50%):
  // floor = base + scale · rarity^power, rarity = 1 − ln(n)/ln(N) for an item n of N people list.
  floorBase: 0.1,
  floorScale: 0.65,
  floorPower: 1.5,
  corner: 0.35, // "same corner" alone tops out at 35%
  onlyFewMax: 10, // "Only N people in Delhi did" when N ≤ 10 …
  onlyFewMinPopulation: 30, // … and at least 30 people have that shade (DECISIONS, Phase 5)
});

/** idf(item) = ln((N + 1) / (n + 1)) + 1 (spec §6.1). */
export const idf = (N, n) => Math.log((N + 1) / (Math.max(0, n) + 1)) + 1;

/** 1.25 for rank 1 down to 1 for rank 5. */
export const rankWeight = (rank) =>
  1 + (WEIGHTS.rankBoost * (5 - Math.min(5, Math.max(1, rank)))) / 4;

/** 0 for an item everyone lists, approaching 1 for one only two people list. */
export const rarity = (N, n) => {
  if (N < 2) return 0;
  const count = Math.max(2, Math.min(N, n));
  return Math.max(0, Math.min(1, 1 - Math.log(count) / Math.log(N)));
};

const floorFor = (r) => WEIGHTS.floorBase + WEIGHTS.floorScale * r ** WEIGHTS.floorPower;

const lower = (s) => String(s).trim().toLowerCase();
const decade = (year) => (Number.isFinite(year) ? Math.floor(year / 10) * 10 : null);

/** Blend of Jaccard and overlap coefficient: forgiving when one person lists fewer tags. */
export const setSimilarity = (a, b) => {
  if (!a.size || !b.size) return 0;
  let both = 0;
  for (const x of a) if (b.has(x)) both += 1;
  const jaccard = both / (a.size + b.size - both);
  const overlap = both / Math.min(a.size, b.size);
  return 0.5 * jaccard + 0.5 * overlap;
};

const cornerOf = (entries, items) => {
  const tags = new Map(); // tag → how many of their items carry it
  const decades = new Set();
  const languages = new Set();
  for (const { itemId } of entries) {
    const item = items.get(String(itemId));
    if (!item) continue;
    for (const t of new Set([...(item.genres || []), ...(item.tags || [])].map(lower))) {
      if (t) tags.set(t, (tags.get(t) || 0) + 1);
    }
    const d = decade(item.year);
    if (d) decades.add(d);
    if (item.language) languages.add(lower(item.language));
  }
  return { tags, decades, languages };
};

/** 0–1: tag overlap, modulated by era and language (which alone mean nothing). */
export const cornerSimilarity = (a, b) => {
  const tagSim = setSimilarity(new Set(a.tags.keys()), new Set(b.tags.keys()));
  if (!tagSim) return 0;
  const era = setSimilarity(a.decades, b.decades);
  const lang = setSimilarity(a.languages, b.languages);
  return tagSim * (0.6 + 0.25 * era + 0.15 * lang);
};

/** The creators an item stands for: itself if it is a creator, plus its listed creators. */
const creatorKeys = (item) => {
  const keys = new Set(item.creatorIds || []);
  if (['artist', 'director', 'author'].includes(item.kind) && item.key) keys.add(item.key);
  return keys;
};

const creatorName = (key, items, viaItems) => {
  for (const item of items.values()) if (item.key === key) return item.title;
  for (const item of viaItems) {
    const i = (item.creatorIds || []).indexOf(key);
    if (i >= 0 && item.creatorNames?.[i]) return item.creatorNames[i];
  }
  return null;
};

/**
 * Score one shade.
 *   a, b: [{ itemId, rank }] (every list of the shade, flattened)
 *   items: Map(itemId → { title, kind, key, creatorIds, creatorNames, genres, tags, year,
 *          language, userCount })
 *   N: people with this shade
 * → { score (0–1), shared: [{ itemId, n, weight }], creators: [{ key, name, weight }], corner, tags }
 */
export const scoreShade = (a, b, items, N) => {
  const weigh = (entries) => {
    const m = new Map();
    for (const { itemId, rank } of entries) {
      const item = items.get(String(itemId));
      if (!item) continue;
      m.set(String(itemId), idf(N, item.userCount || 1) * rankWeight(rank));
    }
    return m;
  };
  const wa = weigh(a);
  const wb = weigh(b);
  const totalA = [...wa.values()].reduce((s, w) => s + w, 0);
  const totalB = [...wb.values()].reduce((s, w) => s + w, 0);
  const norm = Math.sqrt(totalA * totalB) || 1;

  // 1. Same item
  const shared = [];
  let itemSum = 0;
  let floor = 0;
  for (const [id, w] of wa) {
    if (!wb.has(id)) continue;
    const pair = Math.sqrt(w * wb.get(id));
    itemSum += pair;
    const n = items.get(id).userCount || 2;
    floor = Math.max(floor, floorFor(rarity(N, n)));
    shared.push({ itemId: id, n, weight: pair });
  }

  // 2. Same creator, only from pairs of DIFFERENT items (a shared album isn't also a shared artist)
  const creators = new Map();
  for (const idA of wa.keys()) {
    const itemA = items.get(idA);
    const keysA = creatorKeys(itemA);
    if (!keysA.size) continue;
    for (const idB of wb.keys()) {
      if (idA === idB) continue;
      const itemB = items.get(idB);
      for (const key of creatorKeys(itemB)) {
        if (!keysA.has(key)) continue;
        const pair = WEIGHTS.creator * Math.sqrt(wa.get(idA) * wb.get(idB));
        const n = Math.max(itemA.userCount || 2, itemB.userCount || 2);
        const prev = creators.get(key);
        if (!prev || pair > prev.weight) {
          creators.set(key, {
            key,
            name: creatorName(key, items, [itemA, itemB]),
            weight: pair,
            floor: WEIGHTS.creator * floorFor(rarity(N, n)),
          });
        }
      }
    }
  }
  let creatorSum = 0;
  for (const c of creators.values()) {
    creatorSum += c.weight;
    floor = Math.max(floor, c.floor);
  }

  const itemsPart = Math.max(Math.min(1, (itemSum + creatorSum) / norm), floor);

  // 3. Same corner
  const ca = cornerOf(a, items);
  const cb = cornerOf(b, items);
  const corner = cornerSimilarity(ca, cb);
  const sharedTags = [...ca.tags.keys()]
    .filter((t) => cb.tags.has(t))
    .sort((x, y) => cb.tags.get(y) + ca.tags.get(y) - (cb.tags.get(x) + ca.tags.get(x)));

  const score = 1 - (1 - itemsPart) * (1 - WEIGHTS.corner * corner);
  return {
    score: Math.max(0, Math.min(1, score)),
    shared: shared.sort((x, y) => y.weight - x.weight),
    creators: [...creators.values()].sort((x, y) => y.weight - x.weight),
    corner,
    tags: sharedTags,
  };
};

const SHADE_ORDER = ['music', 'film', 'books'];
const em = (title) => `*${title}*`;
const joinTags = (tags) => (tags.length > 1 ? `${tags[0]} and ${tags[1]}` : tags[0]);

/**
 * Whole match between viewer A and person B.
 *   shadesA / shadesB: { music: [{ itemId, rank }], … } (only filled shades)
 *   population: { music: N, … }
 * → { percent, perShade: { music: n }, reasons: [string], shared: [{ itemId, title, kind, shade, n }] }
 */
export const computeMatch = ({ shadesA, shadesB, items, population }) => {
  const common = SHADE_ORDER.filter((s) => shadesA[s]?.length && shadesB[s]?.length);
  const perShade = {};
  const candidates = []; // { strength, text }
  const shared = [];
  for (const shade of common) {
    const N = population[shade] || 2;
    const r = scoreShade(shadesA[shade], shadesB[shade], items, N);
    perShade[shade] = Math.round(100 * r.score);
    for (const s of r.shared) {
      const item = items.get(s.itemId);
      const few =
        s.n <= WEIGHTS.onlyFewMax && N >= WEIGHTS.onlyFewMinPopulation
          ? ` Only ${s.n} ${s.n === 1 ? 'person' : 'people'} in Delhi did.`
          : '';
      candidates.push({
        strength: s.weight,
        text: `You both put ${em(item.title)} in your top 5.${few}`,
      });
      shared.push({ itemId: s.itemId, title: item.title, kind: item.kind, shade, n: s.n });
    }
    for (const c of r.creators) {
      if (c.name) candidates.push({ strength: c.weight, text: `You both love ${c.name}.` });
    }
    if (!r.shared.length && r.corner >= 0.25 && r.tags.length) {
      candidates.push({
        strength: r.corner * 0.5,
        text: `Different picks, same corner: ${joinTags(r.tags)}.`,
      });
    }
  }
  const percent = common.length
    ? Math.round(common.reduce((s, shade) => s + perShade[shade], 0) / common.length)
    : 0;
  return {
    percent,
    perShade,
    reasons: candidates.sort((x, y) => y.strength - x.strength).map((c) => c.text),
    shared,
  };
};
