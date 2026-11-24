import { createHash } from 'node:crypto';
import { cellToLatLng, cellToParent } from 'h3-js';
import User from '../../models/User.js';
import { findOccurrence } from '../../modules/events/events.query.js';
import InterlinkedTest from '../../models/InterlinkedTest.js';
import InterlinkedResult from '../../models/InterlinkedResult.js';
import BlockList from '../../models/BlockList.js';
import redis from '../../config/redis.js';
import { appPublicUrl } from '../../config/env.js';
import ApiError from '../../utils/ApiError.js';
import { SHADE_IDS } from '../../constants/shades.js';
import { AVATAR_SET_VERSION } from '../../constants/profile.js';
import { getShadesFor } from '../../modules/shades/shade.service.js';
import { getStats } from '../../modules/people/people.service.js';
import { archetypeFor } from '../archetypes/index.js';
import { rarityFor } from '../rarity/index.js';
import { renderPng } from './render.js';
import { SIZES, allShadesCard, interlinkedCard, ogCard, shadeCard } from './templates.js';

// Card images (spec §11.1–11.4). Every card is cached by a key that includes everything drawn on
// it (shade version, archetype, rarity, avatar, username…), so a change produces a new card.
//   - shade / all-shades cards: the owner only (they carry full ranked lists)
//   - OG images and Interlinked result cards: public, preview-level information only

const CACHE_TTL = 7 * 24 * 60 * 60;
const host = () => appPublicUrl.replace(/^https?:\/\//, '').replace(/\/$/, '');
const hashKey = (parts) => createHash('sha1').update(JSON.stringify(parts)).digest('hex');

const cached = async (kind, parts, draw, size) => {
  // The avatar set version is in the key, so new avatar art re-renders every card.
  const key = `card:v1:${AVATAR_SET_VERSION}:${kind}:${hashKey(parts)}`;
  try {
    const hit = await redis.get(key);
    if (hit) return { png: Buffer.from(hit, 'base64'), cached: true };
  } catch {
    /* render */
  }
  const png = await renderPng(draw(), size);
  try {
    await redis.set(key, png.toString('base64'), 'EX', CACHE_TTL);
  } catch {
    /* non-fatal */
  }
  return { png, cached: false };
};

/** The person's AREA (res-6 group, ~3 km), never their own cell, for the glowing outline. */
const areaOf = (user) => {
  const cell = user.location?.h3Cell;
  if (!cell) return null;
  const [lat, lng] = cellToLatLng(cellToParent(cell, 6));
  return [lng, lat];
};

const flattenLists = (shade) =>
  Object.entries(shade.lists).map(([id, entries]) => ({
    id,
    items: entries.map((e) => e.item.title),
  }));

const statusOf = async (user, shade) => {
  const r = shade === 'all' ? { percent: null } : await rarityFor(user._id, shade);
  return {
    rarity: r.percent,
    foundingNumber: user.foundingNumber || null,
    population: (await getStats()).dotsLit,
  };
};

/** GET /cards/me/:shade.png — shade = music | film | books | all */
export const myCard = async (user, shade) => {
  const shades = await getShadesFor(user._id);
  const filled = shades.filter((s) => s.itemCount > 0);
  const common = {
    username: user.username,
    avatarId: user.avatarId,
    locality: user.location?.localityName || 'Delhi NCR',
    area: areaOf(user),
    link: `${host()}/u/${user.username}`,
  };
  if (shade === 'all') {
    if (!filled.length) throw new ApiError(404, 'Fill a shade first', [], 'NO_SHADES');
    const items = await Promise.all(
      filled.map(async (s) => ({
        shade: s.shade,
        top: flattenLists(s)
          .flatMap((l) => l.items)
          .slice(0, 3),
        archetype: (await archetypeFor(user._id, s.shade))?.archetype || null,
      })),
    );
    const status = await statusOf(user, 'all');
    const data = { ...common, ...status, shades: items };
    const parts = [
      user._id,
      filled.map((s) => `${s.shade}:${s.version}`),
      items.map((i) => i.archetype?.id),
      data,
    ];
    return cached('all', parts, () => allShadesCard(data), SIZES.story);
  }
  if (!SHADE_IDS.includes(shade)) throw new ApiError(404, 'Unknown shade');
  const s = filled.find((x) => x.shade === shade);
  if (!s) throw new ApiError(404, 'Fill this shade first', [], 'NO_SHADE');
  const archetype = (await archetypeFor(user._id, shade))?.archetype || null;
  const status = await statusOf(user, shade);
  const data = { ...common, ...status, shade, lists: flattenLists(s), archetype };
  return cached(
    'shade',
    [user._id, shade, s.version, archetype?.id, data],
    () => shadeCard(data),
    SIZES.story,
  );
};

/** Public OG image for a profile: preview-level information only (#1 per shade). */
export const ogProfile = async (username) => {
  const user = await User.findOne({
    username: String(username).toLowerCase(),
    isActive: true,
  }).lean();
  if (!user) return ogDefault();
  const shades = await getShadesFor(user._id);
  const lines = shades
    .filter((s) => s.itemCount > 0)
    .map((s) => {
      const first = Object.values(s.lists).find((e) => e.length)?.[0]?.item?.title;
      return first ? `${s.shade[0].toUpperCase()}${s.shade.slice(1)}: ${first}` : null;
    })
    .filter(Boolean);
  const data = {
    kind: 'profile',
    avatarId: user.avatarId,
    title: `@${user.username} on Shades`,
    lines: lines.length ? lines : ['Taste-first people map of Delhi NCR'],
    footer: `${user.location?.localityName || 'Delhi NCR'} · Delhi NCR`,
  };
  return cached('og-u', [data, shades.map((s) => s.version)], () => ogCard(data), SIZES.og);
};

export const ogTest = async (code) => {
  const test = await InterlinkedTest.findOne({ code: String(code).toLowerCase() }).lean();
  const owner = test && (await User.findOne({ _id: test.ownerId, isActive: true }).lean());
  if (!owner) return ogDefault();
  const data = {
    kind: 'test',
    avatarId: owner.avatarId,
    title: `How interlinked are you with @${owner.username}?`,
    lines: ['Fill one shade. See your match.', 'The Interlinked test on Shades'],
    footer: `${host()}/i/${test.code}`,
  };
  return cached('og-i', [data], () => ogCard(data), SIZES.og);
};

const formatWhen = (date) =>
  new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
  }).format(new Date(date));

export const ogEvent = async (key) => {
  let occ;
  try {
    occ = await findOccurrence(key); // published only; '<id>' or '<id>_<YYYYMMDD>'
  } catch {
    return ogDefault();
  }
  const { event } = occ;
  const data = {
    kind: 'event',
    title: event.title,
    lines: [event.venueName, formatWhen(occ.startsAt), event.type?.name].filter(Boolean),
    footer: `${host()} · plans around Delhi`,
  };
  return cached('og-e', [data, event.updatedAt], () => ogCard(data), SIZES.og);
};

export const ogDefault = () => {
  const data = {
    kind: 'profile',
    title: 'Shades · Delhi NCR',
    lines: ['A taste-first map of Delhi NCR.', 'Fill a shade. Light your dot.'],
    footer: host(),
  };
  return cached('og-default', [data], () => ogCard(data), SIZES.og);
};

/** Interlinked result card, public by its unguessable slug. Hidden if either person blocked the
 *  viewer (when a viewer is known) or an account is gone. */
export const interlinkedResultCard = async (slug, viewerId = null) => {
  const result = await InterlinkedResult.findOne({ slug: String(slug) }).lean();
  if (!result) throw new ApiError(404, 'Result not found');
  const [owner, taker, test] = await Promise.all([
    User.findOne({ _id: result.ownerId, isActive: true }).lean(),
    User.findOne({ _id: result.takerId, isActive: true }).lean(),
    InterlinkedTest.findById(result.testId).lean(),
  ]);
  if (!owner || !taker) throw new ApiError(404, 'Result not found');
  if (viewerId) {
    const blocked = await BlockList.exists({
      $or: [
        { blockerId: { $in: [owner._id, taker._id] }, blockedId: viewerId },
        { blockerId: viewerId, blockedId: { $in: [owner._id, taker._id] } },
      ],
    });
    if (blocked) throw new ApiError(404, 'Result not found');
  }
  const data = {
    owner: { username: owner.username, avatarId: owner.avatarId },
    taker: { username: taker.username, avatarId: taker.avatarId },
    percent: result.percent,
    verdict: result.verdict,
    shared: result.shared.map((s) => s.title),
    reason: result.reason,
    link: `${host()}/i/${test?.code || ''}`,
  };
  return cached('interlinked', [data, result.updatedAt], () => interlinkedCard(data), SIZES.story);
};
