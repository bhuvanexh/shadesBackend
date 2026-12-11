import crypto from 'node:crypto';
import mongoose from 'mongoose';
import GroupLogo from '../../models/GroupLogo.js';
import OrganizingGroup from '../../models/OrganizingGroup.js';
import ApiError from '../../utils/ApiError.js';

// Group logos (Phase 39). Only admins set them; the public reads them from /groups/:slug/logo.
// The file is checked by its own bytes, never by what the sender claims, and SVG is not accepted
// (it can carry script). Pure helpers first (unit-tested), then the database functions.

export const LOGO_MAX_BYTES = 150 * 1024;

/** → 'image/png' | 'image/jpeg' | 'image/webp' | null, from the file's first bytes. */
export const sniffImage = (buf) => {
  if (!buf || buf.length < 12) return null;
  if (buf[0] === 0x89 && buf.toString('latin1', 1, 4) === 'PNG') return 'image/png';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WEBP')
    return 'image/webp';
  return null;
};

// Instagram's picture CDN only (a profile picture link carries no secret, but we never fetch
// arbitrary addresses on an admin's say-so).
const REMOTE_HOSTS = /(^|\.)(cdninstagram\.com|fbcdn\.net)$/i;
export const isAllowedLogoUrl = (raw) => {
  try {
    const u = new URL(String(raw));
    return u.protocol === 'https:' && REMOTE_HOSTS.test(u.hostname);
  } catch {
    return false;
  }
};

/** A data URL or bare base64 → bytes (empty on junk). */
export const decodeBase64Image = (value) => {
  const text = String(value || '').replace(/^data:[^,]*,/, '');
  if (!/^[A-Za-z0-9+/=\s]+$/.test(text)) return Buffer.alloc(0);
  return Buffer.from(text, 'base64');
};

const hashOf = (buf) => crypto.createHash('sha1').update(buf).digest('hex').slice(0, 16);

const loadGroup = async (id) => {
  if (!mongoose.isValidObjectId(id)) throw new ApiError(404, 'Group not found');
  const group = await OrganizingGroup.findById(id);
  if (!group) throw new ApiError(404, 'Group not found');
  return group;
};

/** Store (or replace) a group's logo. → { logoHash } */
export const setLogo = async (groupId, buf, { source = 'upload' } = {}) => {
  const group = await loadGroup(groupId);
  if (!buf?.length) throw new ApiError(400, 'Choose an image', [], 'LOGO_EMPTY');
  if (buf.length > LOGO_MAX_BYTES)
    throw new ApiError(
      413,
      `That image is too big (${Math.ceil(buf.length / 1024)} KB, the limit is ${LOGO_MAX_BYTES / 1024} KB)`,
      [],
      'LOGO_TOO_BIG',
    );
  const mime = sniffImage(buf);
  if (!mime) throw new ApiError(400, 'Use a PNG, JPEG or WebP image', [], 'LOGO_FORMAT');
  const hash = hashOf(buf);
  await GroupLogo.updateOne(
    { group: group._id },
    { $set: { mime, hash, bytes: buf.length, data: buf, source } },
    { upsert: true },
  );
  group.logoHash = hash;
  await group.save();
  return { logoHash: hash };
};

export const removeLogo = async (groupId) => {
  const group = await loadGroup(groupId);
  await GroupLogo.deleteOne({ group: group._id });
  group.logoHash = '';
  await group.save();
  return { logoHash: '' };
};

/** The public file for an active group → { mime, hash, data } | null. */
export const readLogo = async (slug) => {
  const group = await OrganizingGroup.findOne({ slug, status: 'active' }).select('_id').lean();
  if (!group) return null;
  const logo = await GroupLogo.findOne({ group: group._id }).select('mime hash data').lean();
  return logo
    ? {
        mime: logo.mime,
        hash: logo.hash,
        data: logo.data.buffer ? Buffer.from(logo.data.buffer) : logo.data,
      }
    : null;
};

/**
 * The group's Instagram profile picture as its logo (the AI group draft's suggestion, confirmed by
 * the admin). The link is Instagram's and expires, so it is fetched when the group is created.
 * → 'attached' | 'unavailable' (the group is still made without a logo).
 */
export const attachRemoteLogo = async (groupId, url, { fetchImpl = fetch } = {}) => {
  if (!isAllowedLogoUrl(url)) return 'unavailable';
  try {
    const res = await fetchImpl(url, { redirect: 'manual', signal: AbortSignal.timeout(6000) });
    if (!res.ok) return 'unavailable';
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > LOGO_MAX_BYTES || !sniffImage(buf)) return 'unavailable';
    await setLogo(groupId, buf, { source: 'instagram' });
    return 'attached';
  } catch {
    return 'unavailable';
  }
};
