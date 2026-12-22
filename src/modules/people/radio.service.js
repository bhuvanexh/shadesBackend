import User from '../../models/User.js';
import UserShade from '../../models/UserShade.js';
import CatalogItem from '../../models/CatalogItem.js';
import { dotPosition } from '../../services/people/position.js';
import { blockedIdsFor } from './people.service.js';

const isProduction = () => (process.env.NODE_ENV || 'development') === 'production';
const ACTIVE_WINDOW_MS = 14 * 24 * 60 * 60 * 1000;

const pickRoomTrackId = (lists = {}) => {
  const map = lists instanceof Map ? Object.fromEntries(lists) : lists;
  for (const key of ['songs', 'albums']) {
    const arr = map?.[key] || [];
    if (arr.length) {
      const top = [...arr].sort((a, b) => a.rank - b.rank)[0];
      if (top?.itemId) return String(top.itemId);
    }
  }
  return null;
};

/**
 * Phase 51: GET /people/radio — live #1 songs/albums broadcasting from active Delhi rooms.
 * Privacy invariant (Phase 23 & spec §18):
 *   - Visitors (no account) receive only `{ authed: false, roomBroadcasts: count, tracks: [] }`
 *     (never usernames or dot positions; their tuner plays the curated Pirate Crate).
 *   - Signed-in accounts receive up to 24 unblocked room broadcasts with ~1 km cell-jittered `pos`
 *     (never raw coordinates or h3Cell).
 */
export const getNightRadio = async (viewer = null) => {
  const cutoff = new Date(Date.now() - ACTIVE_WINDOW_MS);
  const userFilter = {
    isActive: true,
    $or: [{ role: { $ne: 'guest' } }, { lastActiveAt: { $gte: cutoff } }],
    ...(isProduction() ? { isDemo: { $ne: true } } : {}),
  };

  const users = await User.find(userFilter)
    .sort({ lastActiveAt: -1 })
    .limit(120)
    .select('username avatarId location lastActiveAt')
    .lean();

  if (!users.length) {
    return { authed: Boolean(viewer), roomBroadcasts: 0, tracks: [] };
  }

  const shadeDocs = await UserShade.find({
    userId: { $in: users.map((u) => u._id) },
    shade: 'music',
    'itemIds.0': { $exists: true },
  })
    .select('userId lists')
    .lean();

  const itemIdByUser = new Map();
  for (const doc of shadeDocs) {
    const picked = pickRoomTrackId(doc.lists);
    if (picked) itemIdByUser.set(String(doc.userId), picked);
  }

  if (!itemIdByUser.size) {
    return { authed: Boolean(viewer), roomBroadcasts: 0, tracks: [] };
  }

  if (!viewer) {
    return { authed: false, roomBroadcasts: itemIdByUser.size, tracks: [] };
  }

  const blocked = await blockedIdsFor(viewer._id);
  const items = await CatalogItem.find({ _id: { $in: [...new Set(itemIdByUser.values())] } })
    .select('title subtitle kind thumbUrl provider providerId')
    .lean();
  const itemById = new Map(items.map((it) => [String(it._id), it]));

  const tracks = [];
  for (const u of users) {
    const uid = String(u._id);
    if (blocked.has(uid)) continue;
    const itemId = itemIdByUser.get(uid);
    const item = itemId && itemById.get(itemId);
    if (!item) continue;
    const cell = u.location?.h3Cell;
    tracks.push({
      id: `room:${u.username}:${itemId}`,
      title: item.title,
      subtitle: item.subtitle || '',
      kind: item.kind,
      thumbUrl: item.thumbUrl || null,
      provider: item.provider || null,
      providerId: item.providerId || null,
      username: u.username,
      avatarId: u.avatarId,
      locality: u.location?.localityName || 'Delhi NCR',
      pos: cell ? dotPosition(uid, cell) : null,
    });
    if (tracks.length >= 24) break;
  }

  return {
    authed: true,
    roomBroadcasts: tracks.length,
    tracks,
  };
};
