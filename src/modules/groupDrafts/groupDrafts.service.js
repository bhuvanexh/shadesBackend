import mongoose from 'mongoose';
import GroupDraft, { GROUP_DRAFT_STATUS } from '../../models/GroupDraft.js';
import HandleSuggestion from '../../models/HandleSuggestion.js';
import OrganizingGroup from '../../models/OrganizingGroup.js';
import EventType from '../../models/EventType.js';
import ApiError from '../../utils/ApiError.js';
import { aiDrafts } from '../../config/env.js';
import { runAi } from '../../services/ai/index.js';
import { accountPosts, explain } from '../../services/instagram/client.js';
import { getConnection } from '../../services/instagram/connection.js';
import { normalizeInstagram } from '../../services/groups/groupLinks.js';
import {
  assertGroupShape,
  buildGroupPrompt,
  GROUP_SCHEMA,
  normalizeGroup,
  taggedHandles,
} from '../../services/groups/groupDraft.js';
import { createGroup } from '../groups/groups.service.js';
import { attachRemoteLogo } from '../../services/groups/groupLogo.js';
import { imagesFor } from '../drafts/drafts.service.js';

// Group drafts from Instagram (Phase 33) and "Groups you might add". Nothing is created without
// the admin.

export const SUGGEST_MIN = 2; // shown once tagged this many times (owner: 2–3)
// Owner, Phase 34: 6 posts; images as for an event read (AI_MAX_IMAGES, 4 by default), one from
// each of the latest posts. Captions are cheap; images cost ~1,100 tokens each.
const POSTS_READ = 6;

const groupHandles = async () =>
  (
    await OrganizingGroup.find({ 'links.instagram': { $nin: ['', null] } })
      .select('links.instagram')
      .lean()
  ).map((g) => g.links.instagram.toLowerCase());

/** Read an account and draft its group. */
export const draftFromInstagram = async (admin, { handle: raw }) => {
  if (!aiDrafts.enabled)
    throw new ApiError(503, 'AI drafts are switched off on the server', [], 'AI_OFF');
  const handle = normalizeInstagram(raw);
  if (!handle)
    throw new ApiError(400, 'That isn’t an Instagram handle or profile link', [], 'BAD_HANDLE');
  if ((await groupHandles()).includes(handle))
    throw new ApiError(409, `@${handle} is already a group`, [], 'GROUP_EXISTS');
  const open = await GroupDraft.findOne({ handle, status: GROUP_DRAFT_STATUS.OPEN })
    .select('_id')
    .lean();
  if (open)
    throw new ApiError(409, `There’s already a draft for @${handle}`, [], 'DRAFT_EXISTS', {
      draftId: String(open._id),
    });
  const conn = await getConnection();
  if (!conn) throw new ApiError(409, 'Connect Instagram first (Admin → AI)', [], 'NOT_CONNECTED');

  let profile;
  let posts;
  try {
    ({ profile, posts } = await accountPosts({
      igId: conn.igId,
      token: conn.token,
      handle,
      limit: POSTS_READ,
    }));
  } catch (err) {
    throw new ApiError(502, explain(err), [], 'INSTAGRAM_FAILED');
  }
  const chosen = posts.slice(0, POSTS_READ);
  // One image from each of the latest posts (imagesFor stops at AI_MAX_IMAGES).
  const images = await imagesFor(chosen.flatMap((p) => p.media.slice(0, 1)));
  const kinds = (await EventType.find({ active: true }).select('name').lean()).map((t) => t.name);

  let result;
  try {
    result = await runAi(
      {
        prompt: buildGroupPrompt({ profile, posts: chosen, imageCount: images.length, kinds }),
        images,
        schema: GROUP_SCHEMA,
      },
      { validate: assertGroupShape },
    );
  } catch (err) {
    throw new ApiError(502, err.message, [], 'AI_FAILED');
  }
  const { fields, meta } = normalizeGroup(result.data, { handle, profile });
  const draft = await GroupDraft.create({
    handle,
    fields,
    meta: {
      ...meta,
      profile: {
        name: profile.name || '',
        biography: profile.biography || '',
        website: profile.website || '',
        followers: profile.followers_count ?? null,
        posts: profile.media_count ?? null,
        picture: profile.profile_picture_url || '', // admin only; Instagram's link expires
      },
      postsRead: chosen.length,
      imagesSent: images.length,
      provider: result.provider,
      model: result.model,
      tokens: result.promptTokens + result.outputTokens,
    },
    createdBy: admin._id,
  });
  await HandleSuggestion.updateOne({ handle }, { $set: { status: 'drafted' } });
  return draft.toObject();
};

export const list = async ({ status = GROUP_DRAFT_STATUS.OPEN } = {}) =>
  GroupDraft.find({ status })
    .sort({ createdAt: -1 })
    .limit(50)
    .populate('group', 'name slug')
    .lean();

const load = async (id) => {
  if (!mongoose.isValidObjectId(id)) throw new ApiError(404, 'Draft not found');
  const d = await GroupDraft.findById(id);
  if (!d) throw new ApiError(404, 'Draft not found');
  return d;
};
const assertOpen = (d) => {
  if (d.status !== GROUP_DRAFT_STATUS.OPEN)
    throw new ApiError(409, `This draft is already ${d.status}`, [], 'DRAFT_CLOSED');
};

export const update = async (id, body) => {
  const d = await load(id);
  assertOpen(d);
  for (const [k, v] of Object.entries(body)) d.set(`fields.${k}`, v);
  await d.save();
  return d.toObject();
};

export const reject = async (id, { note = '' } = {}, now = new Date()) => {
  const d = await load(id);
  assertOpen(d);
  d.status = GROUP_DRAFT_STATUS.REJECTED;
  d.rejectNote = note;
  d.reviewedAt = now;
  await d.save();
  return d.toObject();
};

/** Create the group (the normal path, with its checks), from the admin's final fields. */
export const create = async (id, body, adminId, now = new Date()) => {
  const d = await load(id);
  assertOpen(d);
  const { useLogo, ...fields } = body;
  const group = await createGroup(
    { ...fields, links: { ...fields.links, instagram: fields.links?.instagram || d.handle } },
    adminId,
  );
  // The admin confirmed the Instagram picture as the logo (Phase 39). The link expires, so it is
  // fetched now; if it can't be, the group is still made and a logo can be added by hand.
  let logo = 'none';
  if (useLogo) {
    logo = await attachRemoteLogo(group._id, d.meta?.profile?.picture);
    if (logo === 'attached') {
      const fresh = await OrganizingGroup.findById(group._id).select('logoHash').lean();
      group.logoHash = fresh?.logoHash || '';
    }
  }
  d.status = GROUP_DRAFT_STATUS.CREATED;
  d.group = group._id;
  d.reviewedAt = now;
  await d.save();
  return { draft: d.toObject(), group, logo };
};

// ── Groups you might add ─────────────────────────────────────────────────

/** Count the handles a post tags (called for every post read; a post is counted once). */
export const recordMentions = async (post, now = new Date()) => {
  const handles = taggedHandles(post.caption, { own: post.handle, skip: await groupHandles() });
  for (const handle of handles.slice(0, 15)) {
    await HandleSuggestion.updateOne(
      { handle, posts: { $ne: post.postId } },
      {
        $inc: { count: 1 },
        $push: {
          posts: { $each: [post.postId], $slice: -50 },
          seenIn: {
            $each: [{ by: post.handle || '', permalink: post.permalink || '', at: now }],
            $slice: -5,
          },
        },
        $set: { lastSeenAt: now },
        $setOnInsert: { handle, status: 'open' },
      },
      { upsert: true },
    ).catch((err) => {
      if (err?.code !== 11000) throw err; // already counted for this post
    });
  }
  return handles;
};

export const suggestions = async () => {
  const skip = await groupHandles();
  return HandleSuggestion.find({
    status: 'open',
    count: { $gte: SUGGEST_MIN },
    handle: { $nin: skip },
  })
    .sort({ count: -1, lastSeenAt: -1 })
    .limit(30)
    .select('handle count seenIn lastSeenAt')
    .lean();
};

export const ignore = async (handle) => {
  await HandleSuggestion.updateOne(
    { handle: String(handle).toLowerCase() },
    { $set: { status: 'ignored' } },
  );
  return { ignored: true };
};
