import crypto from 'node:crypto';
import mongoose from 'mongoose';
import EventDraft, { DRAFT_STATUS } from '../../models/EventDraft.js';
import SocialPost from '../../models/SocialPost.js';
import EventType from '../../models/EventType.js';
import OrganizingGroup from '../../models/OrganizingGroup.js';
import AiProvider from '../../models/AiProvider.js';
import { EVENT_ORIGIN, EVENT_STATUS } from '../../models/Event.js';
import ApiError from '../../utils/ApiError.js';
import { aiDrafts } from '../../config/env.js';
import { clientFor, loadChain, runChain } from '../../services/ai/index.js';
import {
  assertExtractionShape,
  buildPrompt,
  EXTRACTION_SCHEMA,
} from '../../services/drafts/prompt.js';
import { imageBudget } from '../../services/drafts/lineup.js';
import { normalizeEvent } from '../../services/drafts/normalize.js';
import { suggestPlace } from '../../services/drafts/place.js';
import { draftMatches } from '../../services/drafts/duplicates.js';
import { autoReject } from '../../services/drafts/autoReject.js';
import { DAY_MS, dayKey, istMidnight } from '../../services/events/time.js';
import { occurrencesBetween } from '../events/events.query.js';
import { createEvent } from '../events/events.admin.service.js';
import { findPost } from '../../services/instagram/posts.js';
import { explain, fetchImage } from '../../services/instagram/client.js';

// AI event drafts (Phase 31): a post (pasted by the admin now; Instagram watching in Phase 32) is
// read by the AI provider chain, checked by our own rules, matched to a place, compared with what's
// already listed, and kept as drafts for the admin to publish, edit or reject. Nothing is ever
// published without the admin.

const OPEN = [DRAFT_STATUS.READY, DRAFT_STATUS.INCOMPLETE];
const PAGE = 20;

const assertEnabled = () => {
  if (!aiDrafts.enabled)
    throw new ApiError(
      503,
      'AI drafts are switched off on the server (AI_DRAFTS_ENABLED=false)',
      [],
      'AI_OFF',
    );
};

/** "https://www.instagram.com/p/ABC123/?igsh=…" → "ABC123" (posts and reels). */
export const instagramCode = (link) => {
  const m = /instagram\.com\/(?:[^/]+\/)?(?:p|reel|reels|tv)\/([A-Za-z0-9_-]{5,})/.exec(
    String(link || ''),
  );
  return m ? m[1] : null;
};

const groupForHandle = async (handle) =>
  handle
    ? OrganizingGroup.findOne({
        'links.instagram': new RegExp(`^${handle.replace(/[^a-z0-9._]/gi, '')}$`, 'i'),
        status: 'active',
      })
        .select('_id')
        .lean()
    : null;

// ── Duplicates ───────────────────────────────────────────────────────────

const coordsOf = (place) =>
  Number.isFinite(place?.lng) && Number.isFinite(place?.lat) ? [place.lng, place.lat] : undefined;

const duplicatesFor = async (fields, place, { excludeDraft = null, excludePost = null } = {}) => {
  if (!fields.date) return [];
  const from = istMidnight(fields.date).getTime();
  const occs = await occurrencesBetween(from, from + DAY_MS, {
    statuses: [EVENT_STATUS.PUBLISHED, EVENT_STATUS.DRAFT],
  });
  const events = occs.map((o) => ({
    kind: 'event',
    id: String(o.event._id),
    status: o.event.status,
    title: o.event.title,
    date: o.date,
    start: new Date(o.startsAt.getTime() + 5.5 * 3600_000).toISOString().slice(11, 16),
    venueName: o.event.venueName,
    coordinates: o.event.location?.coordinates,
  }));
  const drafts = (
    await EventDraft.find({
      status: { $in: OPEN },
      'fields.date': fields.date,
      ...(excludeDraft ? { _id: { $ne: excludeDraft } } : {}),
      ...(excludePost ? { post: { $ne: excludePost } } : {}),
    })
      .select('fields meta.place status')
      .lean()
  ).map((d) => ({
    kind: 'draft',
    id: String(d._id),
    status: d.status,
    title: d.fields.title,
    date: d.fields.date,
    start: d.fields.start,
    venueName: d.fields.venueName,
    coordinates: coordsOf(d.meta?.place),
  }));
  return draftMatches(
    {
      title: fields.title,
      date: fields.date,
      start: fields.start,
      venueName: fields.venueName,
      coordinates: coordsOf(place),
    },
    [...events, ...drafts],
  )
    .slice(0, 5)
    .map(({ coordinates: _c, ...rest }) => rest);
};

// ── Reading a post ───────────────────────────────────────────────────────

/**
 * Run the AI on a post and replace its open drafts with what it finds now.
 *   images       [{ mimeType, base64 }] sent to the AI (pasted screenshots are not stored)
 *   providerId   only this provider (re-run); otherwise the whole chain
 */
export const readPost = async (post, { images = [], providerId = null, now = new Date() } = {}) => {
  const types = await EventType.find({ active: true }).select('name slug').lean();
  // Usually AI_MAX_IMAGES; more for a line-up carousel (Phase 34).
  const sent = images.slice(0, budgetFor(post.caption, images.length));
  post.tries = (post.tries || 0) + 1;
  const prompt = buildPrompt({
    handle: post.handle,
    postedAt: post.postedAt,
    now,
    types: types.map((t) => t.name),
    caption: post.caption,
    imageCount: sent.length,
  });

  let chain;
  if (providerId) {
    const row = await AiProvider.findById(providerId).lean();
    if (!row) throw new ApiError(404, 'That AI provider no longer exists');
    chain = [{ client: clientFor(row), cap: row.dailyCap || 0 }];
  } else chain = await loadChain();

  let result;
  try {
    result = await runChain(
      chain,
      { prompt, images: sent, schema: EXTRACTION_SCHEMA },
      { now, validate: assertExtractionShape },
    );
  } catch (err) {
    post.outcome = 'error';
    post.error = String(err.message || err).slice(0, 500);
    post.ai = { ...(post.ai || {}), attempts: err.attempts || [] };
    await post.save();
    throw new ApiError(502, post.error, [], 'AI_FAILED');
  }

  const { data } = result;
  post.imagesSent = sent.length;
  post.error = '';
  post.ai = {
    provider: result.provider,
    model: result.model,
    promptTokens: result.promptTokens,
    outputTokens: result.outputTokens,
    ms: result.ms,
    attempts: result.attempts,
    raw: data,
  };

  // A re-run replaces the post's open drafts; published and rejected ones stay as they were.
  await EventDraft.deleteMany({ post: post._id, status: { $in: OPEN } });

  const made = [];
  const found = ['recap', 'not_event'].includes(data.post_kind) ? [] : data.events.slice(0, 12);
  for (const [index, ai] of found.entries()) {
    const { fields, meta, status } = normalizeEvent(ai, {
      postedAt: post.postedAt,
      now,
      types,
      group: post.group,
      permalink: post.permalink,
    });
    if (!fields.title && !fields.date && !fields.venueName) continue; // nothing usable
    const place = await suggestPlace({
      venueName: fields.venueName,
      area: fields.area,
      city: meta.read.city,
    }).catch(() => null);
    if (place?.address) place.address = place.address.slice(0, 300);
    const duplicates = await duplicatesFor(fields, place, { excludePost: post._id });
    // Certain duplicates and past events are rejected at once (Phase 39); the admin can restore any.
    const auto = autoReject(fields, duplicates, dayKey(now));
    made.push(
      await EventDraft.create({
        post: post._id,
        index,
        status: auto ? DRAFT_STATUS.REJECTED : status,
        ...(auto ? { rejectReason: auto.reason, rejectNote: auto.note, reviewedAt: now } : {}),
        fields,
        meta: { ...meta, place, duplicates, provider: result.provider, model: result.model },
      }),
    );
  }
  // Phase 33: handles this post tags feed "Groups you might add" (never fails the read).
  await import('../groupDrafts/groupDrafts.service.js')
    .then((m) => m.recordMentions(post, now))
    .catch((err) => console.warn(`[drafts] mentions not recorded: ${err.message}`));
  post.outcome = made.length ? 'events' : data.post_kind === 'teaser' ? 'teaser' : data.post_kind;
  if (post.outcome === 'announcement') post.outcome = 'not_event'; // announced, but nothing readable
  await post.save();
  return { post: post.toObject(), drafts: made.map((d) => d.toObject()) };
};

/** The admin pasted a post (caption, link, screenshots). */
export const fromPost = async (admin, body, now = new Date()) => {
  assertEnabled();
  const {
    caption = '',
    permalink = '',
    handle = '',
    group = null,
    postedAt = null,
    images = [],
  } = body;
  const code = instagramCode(permalink);
  const postId = code ? `ig:${code}` : `manual:${crypto.randomUUID()}`;
  if (code) {
    const seen = await SocialPost.findOne({ postId }).select('_id outcome').lean();
    // A post every provider failed on before is simply read again (Phase 34).
    if (seen?.outcome === 'error') await SocialPost.deleteOne({ _id: seen._id });
    else if (seen)
      throw new ApiError(
        409,
        'This post has been read before. Open its drafts, or re-run it from there.',
        [],
        'POST_SEEN',
        { postId: String(seen._id) },
      );
  }
  const picked = group ? await OrganizingGroup.findById(group).select('links').lean() : null;
  if (group && !picked) throw new ApiError(400, 'Choose a group from the list', [], 'BAD_GROUP');
  const cleanHandle =
    String(handle || '')
      .replace(/^@/, '')
      .trim() ||
    picked?.links?.instagram ||
    '';

  // Phase 32: with Instagram connected, a post link brings the caption and the images itself.
  let fetched = null;
  let fetchNote = '';
  if (code) {
    try {
      const found = await findPost({ permalink, handle: cleanHandle });
      if (found.post) fetched = found.post;
      else fetchNote = found.reason;
    } catch (err) {
      fetchNote = explain(err);
    }
  }
  if (!fetched && !caption && !images.length)
    throw new ApiError(
      400,
      `${fetchNote || 'Couldn’t fetch that post'}. Paste the caption or add screenshots instead.`,
      [],
      'FETCH_FAILED',
    );
  const apiImages = fetched ? await imagesFor(fetched.media, { caption: fetched.caption }) : [];

  const post = await SocialPost.create({
    platform: fetched ? 'instagram' : 'manual',
    postId,
    handle: cleanHandle,
    group: group || (await groupForHandle(cleanHandle))?._id || null,
    permalink: fetched?.permalink || permalink,
    caption: fetched ? [fetched.caption, caption].filter(Boolean).join('\n\n') : caption,
    mediaType: fetched?.mediaType || '',
    media: fetched?.media || [],
    postedAt: fetched?.postedAt || (postedAt ? new Date(postedAt) : now),
    createdBy: admin._id,
  });
  const out = await readPost(post, { images: [...apiImages, ...images], now });
  return { ...out, fetched: Boolean(fetched), fetchNote };
};

const budgetFor = (caption, imageCount) =>
  imageBudget({
    caption,
    imageCount,
    max: aiDrafts.maxImages,
    lineupMax: aiDrafts.lineupMaxImages,
  });

/**
 * The post's images, downloaded for the AI (videos and failed downloads are skipped): the usual
 * AI_MAX_IMAGES, or more when `caption` reads like a line-up and there are more slides (Phase 34).
 */
export const imagesFor = async (media = [], { caption = '' } = {}) => {
  const out = [];
  const limit = budgetFor(caption, media.filter((m) => m.kind !== 'VIDEO').length);
  for (const m of media) {
    if (out.length >= limit) break;
    if (m.kind === 'VIDEO') continue;
    const img = await fetchImage(m.url);
    if (img) out.push(img);
  }
  return out;
};

/**
 * Read a post again, optionally with one chosen provider. An Instagram post's images are fetched
 * again (their links expire); pasted screenshots aren't kept.
 */
export const rerun = async (postId, { providerId = null, images = [] } = {}, now = new Date()) => {
  assertEnabled();
  if (!mongoose.isValidObjectId(postId)) throw new ApiError(404, 'Post not found');
  const post = await SocialPost.findById(postId);
  if (!post) throw new ApiError(404, 'Post not found');
  let apiImages = [];
  if (post.permalink && post.handle) {
    const fresh = await refreshMedia(post).catch(() => null);
    if (fresh) apiImages = await imagesFor(post.media, { caption: post.caption });
  }
  return readPost(post, { images: [...apiImages, ...images], providerId, now });
};

/** Fresh image links for an Instagram post (they expire after some days). → true when updated. */
export const refreshMedia = async (post) => {
  if (!instagramCode(post.permalink) || !post.handle) return false;
  const found = await findPost({ permalink: post.permalink, handle: post.handle });
  if (!found.post) return false;
  post.media = found.post.media;
  if (post.platform === 'manual') post.platform = 'instagram';
  await post.save();
  return true;
};

/** Admin: refresh a post's image links, for the draft page. */
export const refreshPostMedia = async (postId) => {
  if (!mongoose.isValidObjectId(postId)) throw new ApiError(404, 'Post not found');
  const post = await SocialPost.findById(postId);
  if (!post) throw new ApiError(404, 'Post not found');
  let ok = false;
  try {
    ok = await refreshMedia(post);
  } catch (err) {
    throw new ApiError(502, explain(err), [], 'INSTAGRAM_FAILED');
  }
  return { refreshed: ok, media: post.media };
};

// ── The inbox ────────────────────────────────────────────────────────────

const POPULATE = [
  {
    path: 'post',
    select:
      'platform handle permalink caption media postedAt outcome imagesSent ai.provider ai.model ai.promptTokens ai.outputTokens',
  },
  { path: 'fields.type', select: 'name emoji' },
  { path: 'fields.group', select: 'name emoji status' },
];

export const counts = async () => {
  const rows = await EventDraft.aggregate([{ $group: { _id: '$status', n: { $sum: 1 } } }]);
  const by = Object.fromEntries(rows.map((r) => [r._id, r.n]));
  const duplicates = await EventDraft.countDocuments({
    status: { $in: OPEN },
    'meta.duplicates.0': { $exists: true },
  });
  return {
    ready: by.ready || 0,
    incomplete: by.incomplete || 0,
    published: by.published || 0,
    rejected: by.rejected || 0,
    duplicates,
    open: (by.ready || 0) + (by.incomplete || 0),
  };
};

/** tab: ready | incomplete | duplicates | published | rejected; or every draft of one post. */
export const list = async ({ tab = 'ready', page = 1, post = null } = {}) => {
  const filter = post
    ? { post }
    : tab === 'duplicates'
      ? { status: { $in: OPEN }, 'meta.duplicates.0': { $exists: true } }
      : { status: tab };
  const sort =
    OPEN.includes(tab) || tab === 'duplicates'
      ? { 'fields.date': 1, createdAt: -1 }
      : { reviewedAt: -1 };
  const [items, total] = await Promise.all([
    EventDraft.find(filter)
      .sort(sort)
      .skip((page - 1) * PAGE)
      .limit(PAGE)
      .populate(POPULATE)
      .lean(),
    EventDraft.countDocuments(filter),
  ]);
  return { items, total, page, pageSize: PAGE, counts: await counts() };
};

const load = async (id) => {
  if (!mongoose.isValidObjectId(id)) throw new ApiError(404, 'Draft not found');
  const draft = await EventDraft.findById(id);
  if (!draft) throw new ApiError(404, 'Draft not found');
  return draft;
};

export const get = async (id) => {
  await load(id);
  return EventDraft.findById(id).populate(POPULATE).lean();
};

const assertOpen = (draft) => {
  if (!OPEN.includes(draft.status))
    throw new ApiError(409, `This draft is already ${draft.status}`, [], 'DRAFT_CLOSED');
};

const statusFor = (f, now = new Date()) =>
  f.title && f.date && f.start && f.venueName && f.date >= dayKey(now)
    ? DRAFT_STATUS.READY
    : DRAFT_STATUS.INCOMPLETE;

/** Save edits to the draft's fields (not published yet). */
export const update = async (id, body, now = new Date()) => {
  const draft = await load(id);
  assertOpen(draft);
  for (const [k, v] of Object.entries(body)) draft.set(`fields.${k}`, v);
  draft.status = statusFor(draft.fields, now);
  if (['title', 'date', 'start', 'venueName'].some((k) => k in body))
    draft.meta.duplicates = await duplicatesFor(draft.fields, draft.meta.place, {
      excludeDraft: draft._id,
    });
  draft.markModified('meta');
  await draft.save();
  return get(id);
};

export const reject = async (id, { reason, note = '' }, now = new Date()) => {
  const draft = await load(id);
  assertOpen(draft);
  draft.status = DRAFT_STATUS.REJECTED;
  draft.rejectReason = reason;
  draft.rejectNote = note;
  draft.reviewedAt = now;
  await draft.save();
  return get(id);
};

/** Back to the inbox (a rejection undone). */
export const restore = async (id, now = new Date()) => {
  const draft = await load(id);
  if (draft.status !== DRAFT_STATUS.REJECTED)
    throw new ApiError(409, 'Only a rejected draft can be restored', [], 'NOT_REJECTED');
  draft.status = statusFor(draft.fields, now);
  draft.rejectReason = null;
  draft.rejectNote = '';
  draft.reviewedAt = null;
  await draft.save();
  return get(id);
};

/**
 * Publish: the admin's final event (the same body as Admin → Add an event) is created through the
 * admin create path, so every check applies, including the exact map spot.
 */
export const publish = async (id, body, adminId, now = new Date()) => {
  const draft = await load(id);
  assertOpen(draft);
  const event = await createEvent({ ...body, status: EVENT_STATUS.PUBLISHED }, adminId, {
    origin: EVENT_ORIGIN.AI,
  });
  draft.status = DRAFT_STATUS.PUBLISHED;
  draft.event = event._id;
  draft.reviewedAt = now;
  await draft.save();
  return { draft: await get(id), event };
};

/** Recent posts the AI read, with what came of each (the post log). */
export const posts = async ({ page = 1 } = {}) => {
  const [items, total] = await Promise.all([
    SocialPost.find()
      .sort({ createdAt: -1 })
      .skip((page - 1) * PAGE)
      .limit(PAGE)
      .select('-ai.raw')
      .populate('group', 'name emoji')
      .lean(),
    SocialPost.countDocuments(),
  ]);
  return { items, total, page, pageSize: PAGE };
};
