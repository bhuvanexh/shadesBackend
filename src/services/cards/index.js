import { createHash } from 'node:crypto';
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
import { fetchCovers } from './covers.js';
import { rarestPick } from './rarityLine.js';
import { renderJpeg, renderPng } from './render.js';
import {
  chaarLinkCard,
  homeLinkCard,
  quizLinkCard,
  roomLinkCard,
  voteLinkCard,
} from './linkTemplates.js';
import {
  SIZES,
  allShadesCard,
  interlinkedCard,
  ogCard,
  rewindCard,
  rewindLifeCard,
  shadeCard,
  starCard,
} from './templates.js';
import { getLife, getYear } from '../../modules/rewind/rewind.service.js';
import Star from '../../models/Star.js';
import TasteQuiz from '../../models/TasteQuiz.js';
import PlanVote from '../../models/PlanVote.js';
import { dateOf, tilesFor, todayNumber } from '../chaar/index.js';

// Card images (spec §11.1–11.4). Every card is cached by a key that includes everything drawn on
// it (shade version, archetype, rarity, avatar, username…), so a change produces a new card.
//   - shade / all-shades cards: the owner only (they carry full ranked lists)
//   - OG images and Interlinked result cards: public, preview-level information only

const CACHE_TTL = 7 * 24 * 60 * 60;
const host = () => appPublicUrl.replace(/^https?:\/\//, '').replace(/\/$/, '');
const hashKey = (parts) => createHash('sha1').update(JSON.stringify(parts)).digest('hex');

// A card missing some covers (slow or failed fetch) is kept only briefly, so they come back soon.
const PARTIAL_TTL = 10 * 60;

// `draw` returns the element tree, or { tree, partial } when some covers couldn't be fetched.
const cached = async (kind, parts, draw, size, render = renderPng) => {
  // The avatar set version is in the key, so new avatar art re-renders every card. v2: cards no
  // longer show a location, and carry cover tiles and the new status line.
  const key = `card:v2:${AVATAR_SET_VERSION}:${kind}:${hashKey(parts)}`;
  try {
    const hit = await redis.get(key);
    if (hit) return { png: Buffer.from(hit, 'base64'), cached: true };
  } catch {
    /* render */
  }
  const drawn = await draw();
  const png = await render(drawn?.tree || drawn, size);
  try {
    await redis.set(key, png.toString('base64'), 'EX', drawn?.partial ? PARTIAL_TTL : CACHE_TTL);
  } catch {
    /* non-fatal */
  }
  return { png, cached: false };
};

// Items as drawn: title, cover URL (turned into image data when the card is drawn) and how many
// people list it (for the "Only N people in Delhi have…" line).
const flattenLists = (shade) =>
  Object.entries(shade.lists).map(([id, entries]) => ({
    id,
    items: entries.map((e) => ({
      title: e.item.title,
      thumbUrl: e.item.thumbUrl || null,
      userCount: e.item.userCount ?? null,
    })),
  }));

/** Swap each item's cover URL for fetched image data (or null). → { items, missed } per card. */
const withCovers = async (itemLists) => {
  const urls = itemLists.flatMap((items) => items.map((i) => i.thumbUrl));
  const { covers, missed } = await fetchCovers(urls);
  const drawn = itemLists.map((items) =>
    items.map(({ title, thumbUrl }) => ({ title, cover: covers.get(thumbUrl) || null })),
  );
  return { drawn, missed };
};

const statusOf = async (user, shade, items) => {
  const r = shade === 'all' ? { percent: null } : await rarityFor(user._id, shade);
  return {
    rarity: r.percent,
    rarest: rarestPick(items),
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
    link: `${host()}/u/${user.username}`,
  };
  if (shade === 'all') {
    if (!filled.length) throw new ApiError(404, 'Fill a shade first', [], 'NO_SHADES');
    const items = await Promise.all(
      filled.map(async (s) => ({
        shade: s.shade,
        all: flattenLists(s).flatMap((l) => l.items),
        top: flattenLists(s)
          .flatMap((l) => l.items)
          .slice(0, 3),
        archetype: (await archetypeFor(user._id, s.shade))?.archetype || null,
      })),
    );
    const status = await statusOf(
      user,
      'all',
      items.flatMap((i) => i.all),
    );
    const data = {
      ...common,
      ...status,
      shades: items.map(({ shade: id, top, archetype }) => ({ shade: id, top, archetype })),
    };
    const parts = [
      user._id,
      filled.map((s) => `${s.shade}:${s.version}`),
      items.map((i) => i.archetype?.id),
      data,
    ];
    return cached(
      'all',
      parts,
      async () => {
        const { drawn, missed } = await withCovers(data.shades.map((s) => s.top));
        const shades = data.shades.map((s, i) => ({ ...s, top: drawn[i] }));
        return { tree: allShadesCard({ ...data, shades }), partial: missed > 0 };
      },
      SIZES.story,
    );
  }
  if (!SHADE_IDS.includes(shade)) throw new ApiError(404, 'Unknown shade');
  const s = filled.find((x) => x.shade === shade);
  if (!s) throw new ApiError(404, 'Fill this shade first', [], 'NO_SHADE');
  const archetype = (await archetypeFor(user._id, shade))?.archetype || null;
  const lists = flattenLists(s);
  const status = await statusOf(
    user,
    shade,
    lists.flatMap((l) => l.items),
  );
  const data = { ...common, ...status, shade, lists, archetype };
  return cached(
    'shade',
    [user._id, shade, s.version, archetype?.id, data],
    async () => {
      const { drawn, missed } = await withCovers(lists.map((l) => l.items));
      const drawnLists = lists.map((l, i) => ({ id: l.id, items: drawn[i] }));
      return { tree: shadeCard({ ...data, lists: drawnLists }), partial: missed > 0 };
    },
    SIZES.story,
  );
};

const PICK_KIND = {
  artists: 'On repeat',
  albums: 'On repeat',
  songs: 'On repeat',
  films: 'On screen',
  directors: 'On screen',
  books: 'By the bed',
  authors: 'By the bed',
};

/** Public OG image for a profile: preview-level information only (#1 per shade). */
export const ogProfile = async (username) => {
  const user = await User.findOne({
    username: String(username).toLowerCase(),
    isActive: true,
  }).lean();
  if (!user) return ogDefault();
  const shades = await getShadesFor(user._id);
  const picks = shades
    .filter((s) => s.itemCount > 0)
    .map((s) => {
      const [list, entries] = Object.entries(s.lists).find(([, e]) => e.length) || [];
      const item = entries?.[0]?.item;
      return item && { kind: PICK_KIND[list], title: item.title, thumbUrl: item.thumbUrl || null };
    })
    .filter(Boolean);
  const data = { skin: user.roomSkin || 'night', username: user.username, picks };
  return cached(
    'og-room',
    [data],
    async () => {
      const { drawn, missed } = await withCovers([picks]);
      const withArt = picks.map((p, i) => ({ ...p, cover: drawn[0][i].cover }));
      return { tree: roomLinkCard({ ...data, picks: withArt }), partial: missed > 0 };
    },
    SIZES.og,
    renderJpeg,
  );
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

/** Someone's friend quiz (Phase 55): their name, light and how many questions. Never the questions. */
export const ogQuiz = async (code) => {
  const quiz = await TasteQuiz.findOne({ code: String(code).toLowerCase() }).lean();
  const owner = quiz && (await User.findOne({ _id: quiz.ownerId, isActive: true }).lean());
  if (!owner) return ogDefault();
  const data = {
    skin: owner.roomSkin || 'night',
    username: owner.username,
    total: quiz.questions.length,
  };
  return cached('og-quiz', [data], () => quizLinkCard(data), SIZES.og, renderJpeg);
};

/** A group vote (Phase 55): the plans on it. Never who voted. */
export const ogVote = async (code) => {
  const vote = await PlanVote.findOne({
    code: String(code).toLowerCase(),
    expiresAt: { $gt: new Date() },
  }).lean();
  if (!vote) return ogDefault();
  const data = {
    options: vote.options.map((o) => ({
      title: o.title,
      venueName: o.venueName,
      when: formatWhen(o.startsAt),
    })),
  };
  return cached('og-vote', [data], () => voteLinkCard(data), SIZES.og);
};

/** A Chaar board (Phase 55): its sixteen tiles, never the groups. Only boards that are out. */
export const ogChaar = async (n) => {
  const today = todayNumber();
  const board = Number.isInteger(n) && n >= 1 && n <= today ? n : today;
  const day = new Intl.DateTimeFormat('en-IN', {
    timeZone: 'UTC', // dateOf is already the IST date
    day: 'numeric',
    month: 'short',
  }).format(new Date(`${dateOf(board)}T00:00Z`));
  const data = { n: board, day, tiles: tilesFor(board) };
  return cached('og-chaar', [data], () => chaarLinkCard(data), SIZES.og);
};

export const ogDefault = () =>
  cached('og-home', ['v1'], () => homeLinkCard(), SIZES.og, renderJpeg);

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

// ── Rewind (Phase 40, spec §11.5): public, approved content only ───────────

/** GET /cards/rewind/card/:cardId.png */
export const rewindShareCard = async (cardId) => {
  const year = Number(String(cardId).slice(0, 4));
  let data;
  try {
    data = await getYear(year);
  } catch {
    throw new ApiError(404, 'Card not found');
  }
  const card = data.cards.find((c) => c.id === cardId);
  // Losses and tragedies stay in the story but get no share image (Phase 40, owner's tone rule).
  if (!card || card.type === 'loss' || card.type === 'tragedy')
    throw new ApiError(404, 'Card not found');
  const thumbUrl = card.item?.catalog?.thumbUrl || null;
  const parts = {
    year: card.year,
    type: card.type,
    tone: card.tone,
    title: card.title,
    line: card.line,
    creator: card.item?.creator || '',
    thumbUrl,
    link: `${host()}/rewind/${card.year}`,
  };
  return cached(
    'rewind-card',
    [parts],
    async () => {
      if (!thumbUrl) return rewindCard({ ...parts, cover: null });
      const { covers, missed } = await fetchCovers([thumbUrl]);
      return {
        tree: rewindCard({ ...parts, cover: covers.get(thumbUrl) || null }),
        partial: missed > 0,
      };
    },
    SIZES.story,
  );
};

/** GET /cards/star/:id.png — a live shooting star (Phase 43); hidden or burnt-out ones 404. */
export const starShareCard = async (id) => {
  const star = await Star.findOne({
    _id: id,
    hidden: false,
    expiresAt: { $gt: new Date() },
  }).lean();
  if (!star) throw new ApiError(404, 'Card not found');
  const data = {
    title: star.title,
    line: star.line,
    catches: star.catches,
    link: `${host()}/sky/${id}`,
  };
  return cached('star', [data], () => starCard(data), SIZES.story);
};

/** GET /cards/rewind/life/:born.png */
export const rewindLifeShareCard = async (born) => {
  const life = await getLife(Number(born));
  const data = {
    born: life.born,
    stops: life.stops.map((s) => ({
      year: s.year,
      age: s.age,
      label: s.label,
      title: s.cards[0]?.title || '',
    })),
    link: `${host()}/rewind/life`,
  };
  return cached('rewind-life', [data], () => rewindLifeCard(data), SIZES.story);
};
