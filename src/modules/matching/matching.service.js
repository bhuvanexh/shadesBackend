import UserShade from '../../models/UserShade.js';
import User from '../../models/User.js';
import BlockList from '../../models/BlockList.js';
import ApiError from '../../utils/ApiError.js';
import redis from '../../config/redis.js';
import cosineSimilarity from '../../utils/cosineSimilarity.js';
import shadeDefinitions from '../shades/definitions/index.js';
import { AI_MATCH_LIMIT, AI_MATCH_WINDOW_SEC } from '../../constants/rateLimits.js';

const usageKey = (userId, shadeId) => `match_usage:${userId}:${shadeId}`;

export const getUsage = async (userId) => {
  const result = {};
  const now = Date.now();
  const windowStart = now - AI_MATCH_WINDOW_SEC * 1000;

  for (const def of Object.values(shadeDefinitions)) {
    if (!def.aiMatchEnabled) continue;
    const key = usageKey(userId, def.id);
    await redis.zremrangebyscore(key, 0, windowStart);
    const used = await redis.zcard(key);
    result[def.id] = {
      used,
      limit: AI_MATCH_LIMIT,
      remaining: Math.max(0, AI_MATCH_LIMIT - used),
    };
  }
  return result;
};

const blockedUserIds = async (requesterId) => {
  const blocks = await BlockList.find({
    $or: [{ blockerId: requesterId }, { blockedId: requesterId }],
  }).lean();
  const ids = new Set();
  blocks.forEach((b) => {
    const other = String(b.blockerId) === String(requesterId) ? b.blockedId : b.blockerId;
    ids.add(String(other));
  });
  return ids;
};

export const runMatch = async (userId, shadeId) => {
  const definition = shadeDefinitions[shadeId];
  if (!definition) throw new ApiError(400, 'Unknown shade');
  if (!definition.aiMatchEnabled) {
    throw new ApiError(400, 'AI Match is not enabled for this shade');
  }

  const mine = await UserShade.findOne({ userId, shade: shadeId }).lean();
  if (!mine || !Array.isArray(mine.embedding) || !mine.embedding.length) {
    throw new ApiError(400, 'Fill this shade before running AI Match');
  }

  const blocked = await blockedUserIds(userId);

  const others = await UserShade.find({
    shade: shadeId,
    userId: { $ne: userId },
    embedding: { $ne: null, $not: { $size: 0 } },
  })
    .select('userId embedding labelPool')
    .lean();

  const scored = [];
  for (const o of others) {
    if (blocked.has(String(o.userId))) continue;
    try {
      const score = cosineSimilarity(mine.embedding, o.embedding);
      if (Number.isFinite(score)) scored.push({ userId: o.userId, score, labelPool: o.labelPool });
    } catch (_) {
      // Skip on dimension mismatch
    }
  }
  scored.sort((a, b) => b.score - a.score);
  const top = scored.slice(0, 10);

  const users = await User.find({ _id: { $in: top.map((t) => t.userId) }, isActive: true })
    .select('username locationLabel locationGranularity avatar')
    .lean();
  const userMap = new Map(users.map((u) => [String(u._id), u]));

  return top
    .map((t) => {
      const u = userMap.get(String(t.userId));
      if (!u) return null;
      return {
        user: u,
        shade: shadeId,
        labelPool: t.labelPool,
        similarity: Number(t.score.toFixed(4)),
      };
    })
    .filter(Boolean);
};
