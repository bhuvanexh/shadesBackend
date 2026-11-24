import UserShade from '../../models/UserShade.js';
import User from '../../models/User.js';
import CatalogItem from '../../models/CatalogItem.js';
import ApiError from '../../utils/ApiError.js';
import { SHADES, SHADE_IDS } from '../../constants/shades.js';
import { visibleUserFilter } from '../../services/people/visibility.js';
import { renderPng } from '../../services/cards/render.js';
import { chartCard, newDotsCard, SIZES } from '../../services/cards/templates.js';

// "Delhi's shade" charts (spec §11.3): weekly images for the owner's Instagram. Only items listed
// by at least 3 people appear, and an area needs 3 people in the shade, so nobody is singled out.

export const MIN_PEOPLE = 3;
export const CHART_ROWS = 8;
export const CHART_KINDS = ['top', 'rare', 'new'];
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const isProduction = () => (process.env.NODE_ENV || 'development') === 'production';

/**
 * Pure: [{ itemId, people }] → the rows a chart may show.
 *   order 'top' (most people first) or 'rare' (fewest people first, still ≥ MIN_PEOPLE).
 */
export const chartRows = (counts, { order = 'top', limit = CHART_ROWS, min = MIN_PEOPLE } = {}) =>
  counts
    .filter((c) => c.people >= min)
    .sort((a, b) =>
      order === 'rare'
        ? a.people - b.people || String(a.itemId).localeCompare(String(b.itemId))
        : b.people - a.people || String(a.itemId).localeCompare(String(b.itemId)),
    )
    .slice(0, limit);

/** Pure: area counts → the areas with enough people to chart, biggest first. */
export const eligibleAreas = (areaCounts, min = MIN_PEOPLE) =>
  areaCounts
    .filter((a) => a.area && a.people >= min)
    .sort((a, b) => b.people - a.people || a.area.localeCompare(b.area));

/** People who count: on the globe (visible), demo users only outside production. */
const countedUsers = async (extra = {}) =>
  User.find({ ...visibleUserFilter({ production: isProduction() }), ...extra })
    .select('_id location.localityName createdAt')
    .lean();

const assertShade = (shade) => {
  if (!SHADE_IDS.includes(shade)) throw new ApiError(400, 'Pick a shade');
};

const itemCounts = async (shade, userIds, kind) => {
  const rows = await UserShade.aggregate([
    { $match: { shade, userId: { $in: userIds } } },
    { $unwind: '$itemIds' },
    { $group: { _id: '$itemIds', users: { $addToSet: '$userId' } } },
    { $project: { people: { $size: '$users' } } },
  ]);
  let counts = rows.map((r) => ({ itemId: r._id, people: r.people }));
  if (kind) {
    const ofKind = new Set(
      (
        await CatalogItem.find({ _id: { $in: counts.map((c) => c.itemId) }, kind }).distinct('_id')
      ).map(String),
    );
    counts = counts.filter((c) => ofKind.has(String(c.itemId)));
  }
  return counts;
};

/** GET /admin/charts — what can be charted: shades, kinds, and areas with enough people. */
export const options = async () => {
  const users = await countedUsers();
  const filled = await UserShade.find({
    userId: { $in: users.map((u) => u._id) },
    'itemIds.0': { $exists: true },
  })
    .select('userId shade')
    .lean();
  const areaOf = new Map(users.map((u) => [String(u._id), u.location?.localityName || null]));
  const shades = SHADE_IDS.map((id) => {
    const byArea = new Map();
    for (const s of filled.filter((f) => f.shade === id)) {
      const area = areaOf.get(String(s.userId));
      if (area) byArea.set(area, (byArea.get(area) || 0) + 1);
    }
    return {
      id,
      name: SHADES[id].name,
      people: filled.filter((f) => f.shade === id).length,
      kinds: SHADES[id].lists.map((l) => ({ id: l.kind, label: l.label })),
      areas: eligibleAreas([...byArea].map(([area, people]) => ({ area, people }))).map(
        (a) => a.area,
      ),
    };
  });
  return { minPeople: MIN_PEOPLE, shades };
};

/** Data for one chart. Exported for tests; the route renders it. */
export const chartData = async ({ kind, shade, area = '', list = '', now = new Date() }) => {
  if (!CHART_KINDS.includes(kind)) throw new ApiError(404, 'Unknown chart');
  if (kind === 'new') {
    const since = new Date(now.getTime() - WEEK_MS);
    const recent = await countedUsers({ createdAt: { $gte: since } });
    // A dot needs a filled shade too (spec §7.3).
    const filled = new Set(
      (
        await UserShade.distinct('userId', {
          userId: { $in: recent.map((u) => u._id) },
          'itemIds.0': { $exists: true },
        })
      ).map(String),
    );
    const users = recent.filter((u) => filled.has(String(u._id)));
    const byArea = new Map();
    for (const u of users) {
      const a = u.location?.localityName;
      if (a) byArea.set(a, (byArea.get(a) || 0) + 1);
    }
    return {
      kind,
      total: users.length,
      areas: eligibleAreas([...byArea].map(([a, people]) => ({ area: a, people }))).slice(0, 6),
      since,
      now,
    };
  }
  assertShade(shade);
  const users = await countedUsers(area ? { 'location.localityName': area } : {});
  const ids = users.map((u) => u._id);
  const inShade = await UserShade.countDocuments({
    shade,
    userId: { $in: ids },
    'itemIds.0': { $exists: true },
  });
  if (area && inShade < MIN_PEOPLE)
    throw new ApiError(400, `Fewer than ${MIN_PEOPLE} people in this area`, [], 'TOO_FEW');
  const rows = chartRows(await itemCounts(shade, ids, list || null), { order: kind });
  const items = new Map(
    (
      await CatalogItem.find({ _id: { $in: rows.map((r) => r.itemId) } })
        .select('title subtitle creatorNames kind')
        .lean()
    ).map((i) => [String(i._id), i]),
  );
  const label = list ? SHADES[shade].lists.find((l) => l.kind === list)?.label : null;
  return {
    kind,
    shade,
    area: area || null,
    list: label,
    people: inShade,
    rows: rows
      .map((r) => {
        const item = items.get(String(r.itemId));
        if (!item) return null;
        return {
          title: item.title,
          by: item.creatorNames?.[0] || item.subtitle || '',
          people: r.people,
        };
      })
      .filter(Boolean),
    now,
  };
};

/** → PNG Buffer, Instagram portrait (1080×1350). */
export const renderChart = async (query) => {
  const data = await chartData(query);
  const element = data.kind === 'new' ? newDotsCard(data) : chartCard(data);
  return renderPng(element, SIZES.post);
};
