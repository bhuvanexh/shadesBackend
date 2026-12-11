import mongoose from 'mongoose';
import OrganizingGroup from '../../models/OrganizingGroup.js';
import ApiError from '../../utils/ApiError.js';
import { instagram } from '../../config/env.js';
import { instagramWatchQueue } from '../../queues/index.js';
import { dispatchJob } from '../../services/jobs/dispatch.js';
import { explain, tokenInfo } from '../../services/instagram/client.js';
import {
  connect as saveConnection,
  disconnect as dropConnection,
  getConnection,
  publicConnection,
} from '../../services/instagram/connection.js';
import { expirePastDrafts, scanGroup, watchAll } from '../../services/instagram/watch.js';

// Admin → Instagram (Phase 32): the connection, group scans and the check status.

const groupStatus = (g) => ({
  _id: String(g._id),
  name: g.name,
  emoji: g.emoji,
  handle: g.links?.instagram || '',
  status: g.status,
  watch: {
    enabled: g.watch?.enabled !== false,
    lastCheckedAt: g.watch?.lastCheckedAt || null,
    lastPostAt: g.watch?.lastPostAt || null,
    lastError: g.watch?.lastError || '',
    lastDrafts: g.watch?.lastDrafts || 0,
    lastSkipped: g.watch?.lastSkipped || 0,
    lastAutoRejected: g.watch?.lastAutoRejected || 0,
  },
});

export const status = async () => {
  const groups = await OrganizingGroup.find({ 'links.instagram': { $nin: ['', null] } })
    .sort({ name: 1 })
    .lean();
  return {
    connection: await publicConnection(),
    watchEnabled: instagram.watchEnabled,
    schedule: ['09:00', '14:00', '20:00'],
    groups: groups.map(groupStatus),
  };
};

const queueScan = (groupId) =>
  dispatchJob(instagramWatchQueue, 'scan-group', { groupId: String(groupId) }, (d) =>
    scanGroup(d.groupId, { mode: 'scan' }),
  );

/** Connect, then scan every group never checked before (the first run). */
export const connect = async (body) => {
  let connection;
  try {
    connection = await saveConnection(body);
  } catch (err) {
    throw new ApiError(err.status || 400, explain(err), [], 'INSTAGRAM_CONNECT');
  }
  const fresh = await OrganizingGroup.find({
    status: 'active',
    'links.instagram': { $nin: ['', null] },
    'watch.lastCheckedAt': null,
    'watch.enabled': { $ne: false },
  })
    .select('_id')
    .lean();
  if (instagram.watchEnabled) for (const g of fresh) await queueScan(g._id);
  return { connection, scansQueued: instagram.watchEnabled ? fresh.length : 0 };
};

export const disconnect = () => dropConnection();

export const test = async () => {
  const conn = await getConnection();
  if (!conn) throw new ApiError(409, 'Instagram isn’t connected', [], 'NOT_CONNECTED');
  try {
    const info = await tokenInfo(conn.token);
    return {
      ok: info.valid,
      message: info.valid
        ? `Connected as @${conn.igUsername}${info.expiresAt ? `, token valid until ${info.expiresAt.toISOString().slice(0, 10)}` : ', token doesn’t expire'}`
        : 'The token is no longer valid: connect again',
      expiresAt: info.expiresAt,
    };
  } catch (err) {
    return { ok: false, message: explain(err) };
  }
};

export const scan = async (id) => {
  if (!mongoose.isValidObjectId(id)) throw new ApiError(404, 'Group not found');
  const group = await OrganizingGroup.findById(id).select('links status').lean();
  if (!group) throw new ApiError(404, 'Group not found');
  if (!group.links?.instagram)
    throw new ApiError(400, 'This group has no Instagram handle', [], 'NO_HANDLE');
  if (!(await getConnection()))
    throw new ApiError(409, 'Connect Instagram first (Admin → AI)', [], 'NOT_CONNECTED');
  await queueScan(id);
  return { queued: true };
};

export const checkAll = async () => {
  await dispatchJob(instagramWatchQueue, 'check-all', {}, () => watchAll());
  return { queued: true };
};

export const expireNow = () => expirePastDrafts();
