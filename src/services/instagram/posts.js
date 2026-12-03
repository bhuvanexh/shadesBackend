import { accountPosts } from './client.js';
import { getConnection } from './connection.js';

// One post by its link (Phase 32). The API can't open a post by its link, so the account's recent
// posts are read and the one with the same shortcode is picked.

export const shortcodeOf = (link) =>
  (/instagram\.com\/(?:[^/]+\/)?(?:p|reel|reels|tv)\/([A-Za-z0-9_-]{5,})/.exec(String(link || '')) || [])[1] ||
  null;

/** → { post, profile } | { reason } (never throws for "not found"). */
export const findPost = async ({ permalink, handle, limit = 50 }) => {
  const code = shortcodeOf(permalink);
  if (!code) return { reason: 'That isn’t an Instagram post link' };
  if (!handle) return { reason: 'Add the account’s handle (or pick its group) to fetch the post' };
  const conn = await getConnection();
  if (!conn) return { reason: 'Instagram isn’t connected (Admin → AI)' };
  const { posts, profile } = await accountPosts({ igId: conn.igId, token: conn.token, handle, limit });
  const post = posts.find((p) => p.shortcode === code);
  return post
    ? { post, profile }
    : { reason: `That post isn’t among @${handle}'s last ${limit} posts` };
};
