import OrganizingGroup from '../../models/OrganizingGroup.js';
import SocialPost from '../../models/SocialPost.js';
import EventDraft, { DRAFT_STATUS } from '../../models/EventDraft.js';
import { aiDrafts, instagram } from '../../config/env.js';
import { dayKey, DAY_MS } from '../events/time.js';
import { accountPosts, explain, GraphError } from './client.js';
import { clearError, getConnection, noteError } from './connection.js';
import { imagesFor, readPost } from '../../modules/drafts/drafts.service.js';

// Watching groups' Instagram accounts (Phase 32). Scheduled checks read the newest 10 posts of
// each active group with a handle (3 times a day); a scan (a new group, or "Scan now") reads its
// last 5 posts. A post read before, by either route, is never read again (so a check of an account
// with nothing new uses no AI tokens).

export const SCHEDULED_LIMIT = 10;
export const SCAN_LATEST = 5;
// A scheduled check ignores posts older than this (a group added long after it posted).
export const MAX_AGE_DAYS = 21;
// A post every AI provider failed on is tried again at the next checks, this many times in all.
export const MAX_TRIES = 3;

/** Pure: which posts to read. mode 'scheduled' | 'scan'. */
export const pickPosts = (posts, mode, now = new Date()) => {
  if (mode === 'scan') {
    return posts.slice(0, SCAN_LATEST);
  }
  return posts
    .filter((p) => !p.postedAt || now - p.postedAt < MAX_AGE_DAYS * DAY_MS)
    .slice(0, SCHEDULED_LIMIT);
};

const postIdOf = (p) => `ig:${p.shortcode || p.id}`;
const PENDING_STUCK_MS = 30 * 60 * 1000;

/**
 * Should a post that is already logged be read again? Never once it has been read. Only a read that
 * failed (outcome 'error', up to MAX_TRIES), or one that started and never finished (still
 * 'pending' after 30 minutes: the server stopped mid-read), is tried again.
 */
export const retriable = (before, now = new Date()) => {
  if ((before.tries || 0) >= MAX_TRIES) return false;
  if (before.outcome === 'error') return true;
  return (
    before.outcome === 'pending' &&
    before.updatedAt &&
    now - new Date(before.updatedAt) > PENDING_STUCK_MS
  );
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Read one group's new posts. → { group, read, drafts, skipped, errors: [..] }
 *   gapMs  pause between AI reads (free tiers allow ~15 a minute)
 */
export const scanGroup = async (
  groupId,
  { mode = 'scheduled', now = new Date(), gapMs = 4500 } = {},
) => {
  const group = await OrganizingGroup.findById(groupId);
  const handle = group?.links?.instagram;
  const summary = {
    group: group?.name || String(groupId),
    read: 0,
    drafts: 0, // new drafts waiting for the admin
    autoRejected: 0, // found, but rejected at once as past or a certain duplicate (Phase 39)
    skipped: 0, // posts read before, left alone
    stuck: 0,
    retried: 0,
    aiDown: false,
    errors: [],
  };
  if (!group || !handle) return { ...summary, errors: ['No Instagram handle'] };
  const conn = await getConnection();
  if (!conn) return { ...summary, errors: ['Instagram isn’t connected'] };

  let posts;
  try {
    ({ posts } = await accountPosts({
      igId: conn.igId,
      token: conn.token,
      handle,
      limit: mode === 'scan' ? SCAN_LATEST : SCHEDULED_LIMIT,
    }));
    await clearError();
  } catch (err) {
    const message = explain(err);
    if (err instanceof GraphError && err.code === 190) await noteError(message, now);
    group.watch.lastCheckedAt = now;
    group.watch.lastError = message.slice(0, 300);
    await group.save();
    return { ...summary, errors: [message] };
  }

  const chosen = pickPosts(posts, mode, now);
  // Posts read before are skipped, except ones every provider failed on (retried, MAX_TRIES in all).
  const known = new Map(
    (
      await SocialPost.find({ postId: { $in: chosen.map(postIdOf) } })
        .select('postId outcome tries updatedAt')
        .lean()
    ).map((p) => [p.postId, p]),
  );
  for (const p of chosen) {
    const before = known.get(postIdOf(p));
    if (before && !retriable(before, now)) {
      summary.skipped += 1;
      continue;
    }
    if (summary.read || summary.errors.length) await sleep(gapMs);
    const post = before
      ? await SocialPost.findById(before._id)
      : await SocialPost.create({
          platform: 'instagram',
          postId: postIdOf(p),
          handle,
          group: group._id,
          permalink: p.permalink,
          caption: p.caption,
          mediaType: p.mediaType,
          media: p.media,
          postedAt: p.postedAt,
        });
    if (before) post.media = p.media; // fresh image links for the retry
    try {
      const out = await readPost(post, {
        images: await imagesFor(p.media, { caption: p.caption }),
        now,
      });
      summary.read += 1;
      const open = out.drafts.filter((d) => d.status !== 'rejected').length;
      summary.drafts += open;
      summary.autoRejected += out.drafts.length - open;
      if (before) summary.retried += 1;
    } catch (err) {
      summary.errors.push(`${p.permalink}: ${err.message}`.slice(0, 300));
      // Not an AI failure (readPost already marks those): a download or database error. Mark the
      // post so it is tried again at the next checks, up to MAX_TRIES, instead of staying
      // "pending" and being skipped for ever (Phase 39).
      if (err.code !== 'AI_FAILED') {
        await SocialPost.updateOne(
          { _id: post._id, outcome: 'pending' },
          {
            $set: { outcome: 'error', error: String(err.message || err).slice(0, 500) },
            $inc: { tries: 1 },
          },
        );
        summary.stuck += 1;
      }
      // Every provider failed (limits, outage, keys): stop here and leave the rest for the next check.
      if (err.code === 'AI_FAILED') {
        summary.aiDown = true;
        break;
      }
    }
  }

  const newest = posts.reduce(
    (m, p) => (p.postedAt && (!m || p.postedAt > m) ? p.postedAt : m),
    null,
  );
  group.watch.lastCheckedAt = now;
  if (newest) group.watch.lastPostAt = newest;
  group.watch.lastDrafts = summary.drafts;
  group.watch.lastSkipped = summary.skipped;
  group.watch.lastAutoRejected = summary.autoRejected;
  group.watch.lastError = summary.errors[0]?.slice(0, 300) || '';
  await group.save();
  return summary;
};

/** Every active group with a handle and watching on, one after another. */
export const watchAll = async ({ now = new Date(), gapMs } = {}) => {
  if (!instagram.watchEnabled || !aiDrafts.enabled) return { skipped: 'switched off' };
  if (!(await getConnection())) return { skipped: 'Instagram isn’t connected' };
  const groups = await OrganizingGroup.find({
    status: 'active',
    'links.instagram': { $nin: ['', null] },
    'watch.enabled': { $ne: false },
  })
    .select('_id')
    .lean();
  const results = [];
  for (const g of groups) {
    const r = await scanGroup(g._id, { mode: 'scheduled', now, gapMs });
    results.push(r);
    // No AI provider can read right now: the other groups wait for the next check (their posts
    // stay unread, so nothing is lost and no calls are wasted).
    if (r.aiDown)
      return {
        groups: results.length,
        results,
        stopped: 'every AI provider failed',
        left: groups.length - results.length,
      };
  }
  return { groups: results.length, results };
};

/** Once a day: one-off drafts whose date has passed are rejected as "past". */
export const expirePastDrafts = async (now = new Date()) => {
  const res = await EventDraft.updateMany(
    {
      status: { $in: [DRAFT_STATUS.READY, DRAFT_STATUS.INCOMPLETE] },
      'fields.date': { $lt: dayKey(now) },
      $or: [{ 'fields.recurrence': null }, { 'fields.recurrence.weekdays.0': { $exists: false } }],
    },
    {
      $set: {
        status: DRAFT_STATUS.REJECTED,
        rejectReason: 'past',
        rejectNote: 'Its date passed (automatic)',
        reviewedAt: now,
      },
    },
  );
  return { expired: res.modifiedCount };
};
