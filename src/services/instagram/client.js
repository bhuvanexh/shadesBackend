import { instagram } from '../../config/env.js';

// Meta's Instagram Graph API (Phase 32): the token exchange, our own Instagram professional account
// (through its Facebook Page) and Business Discovery, which reads the public profile and recent posts
// of other business and creator accounts. Personal and private accounts, and Stories, are not
// available. Tests stub fetch.

const BASE = () => `https://graph.facebook.com/${instagram.graphVersion}`;

export class GraphError extends Error {
  constructor(message, { code = null, subcode = null, status = null } = {}) {
    super(message);
    this.name = 'GraphError';
    this.code = code;
    this.subcode = subcode;
    this.status = status;
  }
}

const get = async (path, params, { timeoutMs = 20_000 } = {}) => {
  const url = new URL(`${BASE()}/${path}`);
  url.search = new URLSearchParams(params).toString();
  let res;
  try {
    res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
  } catch (err) {
    throw new GraphError(err?.name === 'TimeoutError' ? 'Instagram timed out' : 'Couldn’t reach Instagram');
  }
  const body = await res.json().catch(() => ({}));
  if (!res.ok || body.error) {
    const e = body.error || {};
    throw new GraphError(e.error_user_msg || e.message || `HTTP ${res.status}`, {
      code: e.code ?? null,
      subcode: e.error_subcode ?? null,
      status: res.status,
    });
  }
  return body;
};

/** Plain words for the errors people will actually see. */
export const explain = (err) => {
  if (!(err instanceof GraphError)) return String(err?.message || err);
  if (err.code === 190) return 'The Instagram connection has expired or was revoked: connect it again in Admin → AI.';
  if (err.code === 4 || err.code === 17 || err.code === 32 || err.code === 613)
    return 'Instagram’s hourly limit was reached: it will be tried again at the next check.';
  if (err.code === 110 || /cannot be found|Invalid user id|does not exist/i.test(err.message))
    return 'This account can’t be read: it may be personal or private, or the handle is wrong.';
  return err.message;
};

/** A short-lived user token → a long-lived one (about 60 days). Needs the app id and secret. */
export const exchangeToken = async ({ appId, appSecret, token }) => {
  const body = await get('oauth/access_token', {
    grant_type: 'fb_exchange_token',
    client_id: appId,
    client_secret: appSecret,
    fb_exchange_token: token,
  });
  return {
    token: body.access_token,
    expiresAt: body.expires_in ? new Date(Date.now() + body.expires_in * 1000) : null,
  };
};

/**
 * Our Instagram professional account, through the Pages this user token can see. A Page token got
 * from a long-lived user token doesn't expire, so that's what we keep when there is one.
 */
export const findAccount = async (token) => {
  const body = await get('me/accounts', {
    access_token: token,
    fields: 'name,access_token,instagram_business_account{id,username}',
  });
  const page = (body.data || []).find((p) => p.instagram_business_account);
  if (!page)
    throw new GraphError(
      (body.data || []).length
        ? 'None of your Facebook Pages has an Instagram professional account linked to it.'
        : 'The token can’t see any Facebook Page. Generate it again and tick your Page and Instagram account.',
    );
  return {
    pageName: page.name,
    pageToken: page.access_token || null,
    igId: page.instagram_business_account.id,
    igUsername: page.instagram_business_account.username,
  };
};

/** Whether a token still works, and until when (the Graph API's own answer). */
export const tokenInfo = async (token) => {
  const body = await get('debug_token', { input_token: token, access_token: token });
  const d = body.data || {};
  return {
    valid: Boolean(d.is_valid),
    type: d.type || '',
    expiresAt: d.expires_at ? new Date(d.expires_at * 1000) : null, // 0 = never
    scopes: d.scopes || [],
  };
};

const MEDIA_FIELDS =
  'id,caption,media_type,media_url,permalink,timestamp,children{media_type,media_url}';
const PROFILE_FIELDS =
  'username,name,biography,website,followers_count,media_count,profile_picture_url';

const shortcodeOf = (permalink) =>
  (/instagram\.com\/(?:[^/]+\/)?(?:p|reel|reels|tv)\/([A-Za-z0-9_-]{5,})/.exec(permalink || '') || [])[1] ||
  null;

/**
 * Pure: posts as the API lists them (newest first, except pinned ones, which Instagram shows first
 * whatever their date) → our shape, with `pinned` guessed from date order: a post at the top that is
 * older than one listed after it. Meta documents no pinned field, so this is a best guess.
 */
export const toPosts = (media = []) => {
  const list = media.map((m) => ({
    id: m.id,
    shortcode: shortcodeOf(m.permalink),
    caption: m.caption || '',
    mediaType: m.media_type || '',
    permalink: m.permalink || '',
    postedAt: m.timestamp ? new Date(m.timestamp) : null,
    media:
      m.media_type === 'CAROUSEL_ALBUM'
        ? (m.children?.data || [])
            .filter((c) => c.media_url)
            .map((c) => ({ url: c.media_url, kind: c.media_type || 'IMAGE' }))
        : m.media_url
          ? [{ url: m.media_url, kind: m.media_type || 'IMAGE' }]
          : [],
    pinned: false,
  }));
  // Pinned posts sit at the top (Instagram allows 3). Walk from the top while a post is older than
  // the newest of everything below it.
  for (let i = 0; i < Math.min(3, list.length - 1); i += 1) {
    const below = list.slice(i + 1).map((p) => p.postedAt?.getTime() || 0);
    if ((list[i].postedAt?.getTime() || 0) < Math.max(...below)) list[i].pinned = true;
    else break;
  }
  return list;
};

/** A business or creator account's profile and its latest `limit` posts (Business Discovery). */
export const accountPosts = async ({ igId, token, handle, limit = 10 }) => {
  const username = String(handle || '').replace(/^@/, '').trim();
  if (!/^[A-Za-z0-9._]{1,30}$/.test(username)) throw new GraphError('That isn’t an Instagram handle');
  const body = await get(`${igId}`, {
    access_token: token,
    fields: `business_discovery.username(${username}){${PROFILE_FIELDS},media.limit(${Math.min(50, limit)}){${MEDIA_FIELDS}}}`,
  });
  const bd = body.business_discovery || {};
  const { media, ...profile } = bd;
  return { profile, posts: toPosts(media?.data || []) };
};

/** Download one image for the AI (null on any failure: the caption is still read). */
export const fetchImage = async (url, { timeoutMs = 15_000, maxBytes = 6_000_000 } = {}) => {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) return null;
    const type = (res.headers.get('content-type') || '').split(';')[0];
    if (!/^image\/(jpeg|png|webp)$/.test(type)) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > maxBytes) return null;
    return { mimeType: type, base64: buf.toString('base64') };
  } catch {
    return null;
  }
};
