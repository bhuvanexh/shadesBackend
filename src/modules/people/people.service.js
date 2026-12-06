import User from '../../models/User.js';
import UserShade from '../../models/UserShade.js';
import CatalogItem from '../../models/CatalogItem.js';
import BlockList from '../../models/BlockList.js';
import redis from '../../config/redis.js';
import { SHADES, SHADE_IDS } from '../../constants/shades.js';
import { areaOf, dotPosition } from '../../services/people/position.js';
import { groupAreas } from '../../services/people/areas.js';
import { nextMilestone, visibleUserFilter } from '../../services/people/visibility.js';
import { FOUNDING_MAX, foundingCount } from '../../services/people/founding.js';
import { WEEK_MS, topPicks } from '../../services/people/topPicks.js';
import ApiError from '../../utils/ApiError.js';

// The People globe (spec §7.2–7.3). One shared "base" snapshot of every visible person is built
// from the database and cached briefly; the dots, areas and stats responses are derived from it.
// Blocks are per viewer, so they are applied AFTER the shared caches.
//
// Nothing more precise than a dot's `pos` (a deterministic point inside the ~1 km cell) ever
// leaves this module; the cell itself is not sent.

const BASE_KEY = 'people:base:v1';
const DOTS_KEY = (shade) => `people:dots:v1:${shade}`;
const AREAS_KEY = (shade) => `people:areas:v2:${shade}`; // v2: items carry their id
const BASE_TTL = 60;
const DOTS_TTL = 60;
const AREAS_TTL = 5 * 60;
const TOP_KEY = (shade, period) => `people:top:v1:${shade}:${period}`;
const TOP_TTL = 10 * 60;
export const TOP_PERIODS = ['all', 'week'];

export const PEOPLE_SHADES = ['all', ...SHADE_IDS];
// Bit per shade in a dot's `shadesFilled`.
export const SHADE_BIT = Object.fromEntries(SHADE_IDS.map((id, i) => [id, 1 << i]));

// Read at call time (not import time) so the production rule is testable.
const isProduction = () => (process.env.NODE_ENV || 'development') === 'production';

const readCache = async (key) => {
  try {
    const raw = await redis.get(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null; // a cache failure is a miss, never an error
  }
};
const writeCache = async (key, value, ttl) => {
  try {
    await redis.set(key, JSON.stringify(value), 'EX', ttl);
  } catch {
    /* non-fatal */
  }
};

/** #1 item of a shade: rank 1 of its first non-empty list, in definition order. */
const topItemOf = (shadeId, lists) => {
  for (const { id } of SHADES[shadeId].lists) {
    const entries = lists?.[id] || [];
    if (entries.length) return String([...entries].sort((a, b) => a.rank - b.rank)[0].itemId);
  }
  return null;
};

const buildBase = async () => {
  const users = await User.find(visibleUserFilter({ production: isProduction() }))
    .select('username avatarId pronouns location role foundingNumber isDemo')
    .lean();
  const byId = new Map(users.map((u) => [String(u._id), u]));

  const shadeDocs = await UserShade.find({
    userId: { $in: users.map((u) => u._id) },
    'itemIds.0': { $exists: true },
  })
    .select('userId shade lists itemIds')
    .lean();

  const shadesOf = new Map();
  const itemIds = new Set();
  for (const doc of shadeDocs) {
    if (!SHADES[doc.shade]) continue;
    const id = String(doc.userId);
    if (!shadesOf.has(id)) shadesOf.set(id, {});
    const items = doc.itemIds.map(String);
    items.forEach((itemId) => itemIds.add(itemId));
    shadesOf.get(id)[doc.shade] = { top: topItemOf(doc.shade, doc.lists), items };
  }

  const items = {};
  const catalog = await CatalogItem.find({ _id: { $in: [...itemIds] } })
    .select('title kind')
    .lean();
  catalog.forEach((item) => {
    items[String(item._id)] = [item.title, item.kind];
  });

  const people = [];
  for (const [id, shades] of shadesOf) {
    const user = byId.get(id);
    if (!user) continue;
    const cell = user.location.h3Cell;
    people.push({
      id,
      username: user.username,
      avatarId: user.avatarId,
      pronouns: user.pronouns || '',
      locality: user.location.localityName || 'Delhi NCR',
      founding: user.foundingNumber || 0,
      guest: user.role === 'guest',
      demo: Boolean(user.isDemo),
      pos: dotPosition(id, cell),
      area: areaOf(cell),
      shades,
    });
  }
  // Stable order (by id) so payloads and tests are deterministic.
  people.sort((a, b) => a.id.localeCompare(b.id));
  return { builtAt: new Date().toISOString(), people, items };
};

// Concurrent misses share one build.
let building = null;
export const loadBase = async () => {
  const cached = await readCache(BASE_KEY);
  if (cached) return cached;
  if (!building) {
    building = buildBase()
      .then(async (base) => {
        await writeCache(BASE_KEY, base, BASE_TTL);
        return base;
      })
      .finally(() => {
        building = null;
      });
  }
  return building;
};

/** Drop the short-lived caches after a change that adds, moves or removes a dot. */
export const invalidatePeople = async () => {
  try {
    await redis.del(
      BASE_KEY,
      ...PEOPLE_SHADES.map(DOTS_KEY),
      ...PEOPLE_SHADES.map(AREAS_KEY),
      ...SHADE_IDS.flatMap((shade) => TOP_PERIODS.map((period) => TOP_KEY(shade, period))),
    );
  } catch {
    /* non-fatal */
  }
};

/** Ids of people the viewer blocked or was blocked by. */
export const blockedIdsFor = async (viewerId) => {
  if (!viewerId) return new Set();
  const blocks = await BlockList.find({ $or: [{ blockerId: viewerId }, { blockedId: viewerId }] })
    .select('blockerId blockedId')
    .lean();
  return new Set(
    blocks.map((b) => String(String(b.blockerId) === String(viewerId) ? b.blockedId : b.blockerId)),
  );
};

const inShade = (shade) => (person) => shade === 'all' || Boolean(person.shades[shade]);

/** Interning table: value → index, for the compact payloads. */
const table = () => {
  const index = new Map();
  const values = [];
  return {
    values,
    of(value) {
      if (!index.has(value)) {
        index.set(value, values.length);
        values.push(value);
      }
      return index.get(value);
    },
  };
};

/**
 * Dots payload. Each row:
 *   [id, username, avatarId, lng, lat, shadesFilled (bit per shade), tops (item index per shade,
 *    -1 if none, in SHADE_IDS order), foundingNumber (0 = none), isGuest (0/1), pronouns,
 *    locality index, area index]
 */
const buildDots = (base, shade) => {
  const items = table();
  const localities = table();
  const areas = table();
  const people = base.people.filter(inShade(shade)).map((p) => {
    let mask = 0;
    const tops = SHADE_IDS.map((id) => {
      const s = p.shades[id];
      if (!s) return -1;
      mask |= SHADE_BIT[id];
      return s.top && base.items[s.top] ? items.of(s.top) : -1;
    });
    return [
      p.id,
      p.username,
      p.avatarId,
      p.pos[0],
      p.pos[1],
      mask,
      tops,
      p.founding,
      p.guest ? 1 : 0,
      p.pronouns,
      localities.of(p.locality),
      areas.of(p.area),
    ];
  });
  return {
    v: 1,
    shade,
    shades: SHADE_IDS,
    items: items.values.map((id) => base.items[id]),
    localities: localities.values,
    areas: areas.values,
    people,
  };
};

export const getDots = async (shade, viewerId) => {
  let dots = await readCache(DOTS_KEY(shade));
  if (!dots) {
    dots = buildDots(await loadBase(), shade);
    await writeCache(DOTS_KEY(shade), dots, DOTS_TTL);
  }
  const blocked = await blockedIdsFor(viewerId);
  if (blocked.size) dots.people = dots.people.filter((row) => !blocked.has(row[0]));
  return dots;
};

const buildAreas = (base, shade, blocked) => {
  const members = base.people
    .filter((p) => !blocked.has(p.id))
    .filter(inShade(shade))
    .map((p) => ({
      id: p.id,
      pos: p.pos,
      area: p.area,
      locality: p.locality,
      items: (shade === 'all' ? SHADE_IDS : [shade]).flatMap((id) => p.shades[id]?.items || []),
    }));
  const items = table();
  const areas = groupAreas(members).map((group) => ({
    id: group.id,
    center: group.center,
    count: group.count,
    locality: group.locality,
    items: group.items.filter((id) => base.items[id]).map((id) => items.of(id)),
  }));
  // Each item is [title, kind, id]; the id lets an area's picks open "who picked it" (Phase 37).
  return { v: 1, shade, items: items.values.map((id) => [...base.items[id], id]), areas };
};

export const getAreas = async (shade, viewerId) => {
  const blocked = await blockedIdsFor(viewerId);
  if (blocked.size) return buildAreas(await loadBase(), shade, blocked);
  let areas = await readCache(AREAS_KEY(shade));
  if (!areas) {
    areas = buildAreas(await loadBase(), shade, blocked);
    await writeCache(AREAS_KEY(shade), areas, AREAS_TTL);
  }
  return areas;
};

/**
 * HUD numbers (spec §7.3). Counts are real people only; in development demo users are added
 * to `dotsLit` and reported separately in `demoIncluded` so the HUD can say so (DECISIONS).
 */
export const getStats = async () => {
  const base = await loadBase();
  const real = base.people.filter((p) => !p.demo).length;
  const demo = isProduction() ? 0 : base.people.length - real;
  const dotsLit = real + demo;
  return {
    dotsLit,
    demoIncluded: demo,
    founding: await foundingCount(),
    foundingMax: FOUNDING_MAX,
    nextMilestone: nextMilestone(dotsLit),
  };
};

/** Most people a single picks request covers (one screenful of a virtualised list, with room). */
export const PICKS_MAX = 100;

/** Titles per list a picks row can show. */
export const PICKS_PER_LIST = 3;

/**
 * People-list rows for one shade (spec §7.2, Phase 10): for each person, the top titles of every
 * list in that shade (Music: artists, albums, songs), up to PICKS_PER_LIST each, titles only.
 * Public like the dots (owner, Phase 10: visitors see the same rows). Only people on the globe in
 * that shade are answered; blocks apply. Payload:
 *   { v: 2, shade, items: [[title, kind]…], people: { <id>: [[item index…] per list…] } }
 * with lists in the shade's definition order (empty arrays for empty lists). With `covers`, an item
 * that has a cover image is [title, kind, thumbUrl] (the person preview asks for these; the long
 * people list doesn't, to keep its payload small).
 */
export const getPicks = async (shade, ids, viewerId, { covers = false } = {}) => {
  const base = await loadBase();
  const blocked = await blockedIdsFor(viewerId);
  const onGlobe = new Set(
    base.people.filter((p) => p.shades[shade] && !blocked.has(p.id)).map((p) => p.id),
  );
  const wanted = [...new Set(ids)].filter((id) => onGlobe.has(id)).slice(0, PICKS_MAX);
  const lists = SHADES[shade].lists.map((l) => l.id);
  if (!wanted.length) return { v: 2, shade, lists, items: [], people: {} };

  const docs = await UserShade.find({ userId: { $in: wanted }, shade })
    .select('userId lists')
    .lean();
  const picksOf = new Map();
  const itemIds = new Set();
  for (const doc of docs) {
    const perList = lists.map((id) =>
      [...(doc.lists?.[id] || [])]
        .sort((a, b) => a.rank - b.rank)
        .slice(0, PICKS_PER_LIST)
        .map((entry) => String(entry.itemId)),
    );
    perList.flat().forEach((itemId) => itemIds.add(itemId));
    picksOf.set(String(doc.userId), perList);
  }

  const catalog = new Map(
    (
      await CatalogItem.find({ _id: { $in: [...itemIds] } })
        .select('title kind thumbUrl')
        .lean()
    ).map((item) => [
      String(item._id),
      covers && item.thumbUrl ? [item.title, item.kind, item.thumbUrl] : [item.title, item.kind],
    ]),
  );
  const items = table();
  const people = {};
  for (const id of wanted) {
    const perList = picksOf.get(id) || lists.map(() => []);
    people[id] = perList.map((list) =>
      list.filter((itemId) => catalog.has(itemId)).map((itemId) => items.of(itemId)),
    );
  }
  return { v: 2, shade, lists, items: items.values.map((id) => catalog.get(id)), people };
};

/**
 * Stats panel (Phase 37): each list's top picks among the people on the globe, with how many list
 * them (2+ only, top 5 per list). period 'week' counts picks added in the last 7 days. Counts are
 * the same for every viewer (shared cache); nothing here names a person.
 *   → { shade, period, lists: [{ id, items: [{ id, kind, title, subtitle, thumbUrl, count }] }] }
 */
export const getTopPicks = async (shade, period = 'all') => {
  const cached = await readCache(TOP_KEY(shade, period));
  if (cached) return cached;
  const base = await loadBase();
  const ids = base.people.filter((p) => p.shades[shade]).map((p) => p.id);
  const listIds = SHADES[shade].lists.map((l) => l.id);
  const docs = ids.length
    ? await UserShade.find({ userId: { $in: ids }, shade })
        .select('userId lists')
        .lean()
    : [];
  const since = period === 'week' ? new Date(Date.now() - WEEK_MS) : null;
  const ranked = topPicks(docs, listIds, { since });
  const itemIds = Object.values(ranked).flatMap((list) => list.map((r) => r.itemId));
  const catalog = new Map(
    (
      await CatalogItem.find({ _id: { $in: itemIds } })
        .select('kind title subtitle thumbUrl')
        .lean()
    ).map((item) => [String(item._id), item]),
  );
  const result = {
    shade,
    period,
    lists: listIds.map((id) => ({
      id,
      items: ranked[id]
        .filter((r) => catalog.has(r.itemId))
        .map((r) => {
          const item = catalog.get(r.itemId);
          return {
            id: r.itemId,
            kind: item.kind,
            title: item.title,
            subtitle: item.subtitle || '',
            thumbUrl: item.thumbUrl || null,
            count: r.count,
          };
        }),
    })),
  };
  await writeCache(TOP_KEY(shade, period), result, TOP_TTL);
  return result;
};

/** Most people one "who picked it" answer lists (a virtualised list on the device). */
export const BY_ITEM_MAX = 500;

/**
 * Who picked an item (Phase 37): the people on the globe who list it, minus blocks either way,
 * with the rank they gave it, best rank first. Only ids, ranks and the list: the app already has
 * these people's preview rows from the dots it loaded.
 *   → { item: { id, kind, title, subtitle, thumbUrl }, people: [{ id, rank, list }] }
 */
export const getByItem = async (itemId, viewerId) => {
  const item = await CatalogItem.findById(itemId).select('kind title subtitle thumbUrl').lean();
  if (!item) throw new ApiError(404, 'That pick wasn’t found', [], 'ITEM_NOT_FOUND');
  const base = await loadBase();
  const blocked = await blockedIdsFor(viewerId);
  const onGlobe = new Set(
    base.people
      .filter(
        (p) =>
          !blocked.has(p.id) &&
          Object.values(p.shades).some((s) => s.items?.includes(String(itemId))),
      )
      .map((p) => p.id),
  );
  const docs = onGlobe.size
    ? await UserShade.find({ itemIds: item._id, userId: { $in: [...onGlobe] } })
        .select('userId lists')
        .lean()
    : [];
  const people = [];
  for (const doc of docs) {
    for (const [list, entries] of Object.entries(doc.lists || {})) {
      const entry = (entries || []).find((e) => String(e.itemId) === String(itemId));
      if (entry) {
        people.push({ id: String(doc.userId), rank: entry.rank, list });
        break;
      }
    }
  }
  people.sort((a, b) => a.rank - b.rank || a.id.localeCompare(b.id));
  return {
    item: {
      id: String(item._id),
      kind: item.kind,
      title: item.title,
      subtitle: item.subtitle || '',
      thumbUrl: item.thumbUrl || null,
    },
    people: people.slice(0, BY_ITEM_MAX),
  };
};
