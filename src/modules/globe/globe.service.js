import crypto from 'crypto';
import mongoose from 'mongoose';
import UserShade from '../../models/UserShade.js';
import User from '../../models/User.js';
import BlockList from '../../models/BlockList.js';
import ApiError from '../../utils/ApiError.js';
import redis from '../../config/redis.js';
import { cellsInBoundingBox, cellCentroid } from '../../services/geo/h3.js';
import { ZOOM_TO_H3 } from '../../constants/h3Resolutions.js';
import { SHADE_IDS } from '../../constants/shades.js';

const CLUSTER_TTL_SEC = 5 * 60;

const parseBbox = (bboxRaw) => {
  if (!bboxRaw) throw new ApiError(400, 'bbox is required');
  const parts = String(bboxRaw).split(',').map((s) => Number(s.trim()));
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n))) {
    throw new ApiError(400, 'bbox must be "minLng,minLat,maxLng,maxLat"');
  }
  return parts;
};

const hashKey = (str) => crypto.createHash('md5').update(str).digest('hex').slice(0, 12);

const blockedUserIds = async (requesterId) => {
  if (!requesterId) return [];
  const blocks = await BlockList.find({
    $or: [{ blockerId: requesterId }, { blockedId: requesterId }],
  }).lean();
  const ids = new Set();
  blocks.forEach((b) => {
    const other = String(b.blockerId) === String(requesterId) ? b.blockedId : b.blockerId;
    ids.add(String(other));
  });
  return [...ids].map((id) => new mongoose.Types.ObjectId(id));
};

export const getClusters = async ({ shade, zoom, bbox, requesterId }) => {
  if (!SHADE_IDS.includes(shade)) throw new ApiError(400, 'Unknown shade');

  const zoomNum = Number(zoom);
  const resolution = ZOOM_TO_H3[zoomNum];
  if (resolution === undefined) throw new ApiError(400, 'Invalid zoom');

  const bboxArr = parseBbox(bbox);
  const cellIds = cellsInBoundingBox(bboxArr, resolution);
  if (!cellIds.length) return [];

  const blockedIds = await blockedUserIds(requesterId);
  const cacheKey = `clusters:${shade}:${resolution}:${hashKey(bboxArr.join(','))}:b${blockedIds.length ? hashKey(blockedIds.join(',')) : '0'}`;
  const cached = await redis.get(cacheKey);
  if (cached) return JSON.parse(cached);

  const cellKey = `h3Cells.res${resolution}`;
  const pipeline = [
    { $match: { shade, embedding: { $ne: null } } },
  ];
  if (blockedIds.length) {
    pipeline.push({ $match: { userId: { $nin: blockedIds } } });
  }
  pipeline.push(
    { $lookup: { from: User.collection.name, localField: 'userId', foreignField: '_id', as: 'user' } },
    { $unwind: '$user' },
    { $match: { [`user.${cellKey}`]: { $in: cellIds }, 'user.isActive': true } },
    {
      $group: {
        _id: `$user.${cellKey}`,
        count: { $sum: 1 },
        labels: { $push: { $arrayElemAt: ['$labelPool', 0] } },
      },
    },
    { $project: { count: 1, labels: { $slice: ['$labels', 20] } } },
  );

  const groups = await UserShade.aggregate(pipeline);
  const clusters = groups.map((g) => ({
    id: g._id,
    centroid: cellCentroid(g._id),
    count: g.count,
    labels: (g.labels || []).filter(Boolean),
  }));

  await redis.set(cacheKey, JSON.stringify(clusters), 'EX', CLUSTER_TTL_SEC);
  return clusters;
};

export const getUserShadeAtPoint = async (userId, shade, requesterId) => {
  if (!SHADE_IDS.includes(shade)) throw new ApiError(400, 'Unknown shade');

  if (requesterId && String(requesterId) !== String(userId)) {
    const blocked = await BlockList.findOne({
      $or: [
        { blockerId: userId, blockedId: requesterId },
        { blockerId: requesterId, blockedId: userId },
      ],
    }).lean();
    if (blocked) throw new ApiError(404, 'User not found');
  }

  const user = await User.findOne({ _id: userId, isActive: true })
    .select('username locationLabel location locationGranularity locationVisibleToAll avatar')
    .lean();
  if (!user) throw new ApiError(404, 'User not found');

  const shadeDoc = await UserShade.findOne({ userId, shade }).select('-embedding').lean();
  if (!shadeDoc) throw new ApiError(404, 'Shade not filled');

  const exposeCoords = String(requesterId) === String(userId) || user.locationVisibleToAll;

  return {
    user: {
      _id: user._id,
      username: user.username,
      locationLabel: user.locationLabel,
      locationGranularity: user.locationGranularity,
      location: exposeCoords ? user.location : undefined,
      avatar: user.avatar,
    },
    shade: {
      shade: shadeDoc.shade,
      data: shadeDoc.data,
      labelPool: shadeDoc.labelPool,
    },
  };
};
