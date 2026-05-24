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

// Deep-guard: re-validate even though the controller already did. This service
// must also be safe when called from a worker / test / future internal caller
// that bypasses the HTTP layer.
const validateBbox = (bbox) => {
  if (!Array.isArray(bbox) || bbox.length !== 4) {
    throw new ApiError(400, 'Invalid bbox');
  }
  if (!bbox.every((n) => Number.isFinite(n))) {
    throw new ApiError(400, 'Invalid bbox');
  }
  const [minLng, minLat, maxLng, maxLat] = bbox;
  if (minLng >= maxLng || minLat >= maxLat) {
    throw new ApiError(400, 'Invalid bbox');
  }
  return bbox;
};

const validateZoom = (zoom) => {
  const n = Number(zoom);
  if (!Number.isInteger(n) || n < 0 || n > 5) {
    throw new ApiError(400, 'Invalid zoom');
  }
  return n;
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

  const zoomNum = validateZoom(zoom);
  const resolution = ZOOM_TO_H3[zoomNum];
  if (resolution === undefined) throw new ApiError(400, 'Invalid zoom');

  const bboxArr = validateBbox(bbox);

  // cellsInBoundingBox is defensive — returns [] on oversize input rather than
  // throwing. We treat [] as "nothing renderable at this resolution" and skip
  // the aggregation entirely (saves a Mongo round-trip).
  const cellIds = cellsInBoundingBox(bboxArr, resolution);
  if (!cellIds.length) {
    console.debug(
      `[globe] empty cell set — shade=${shade} zoom=${zoomNum} res=${resolution} bbox=${bboxArr.join(',')}`,
    );
    return [];
  }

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
        // Up to 5 sample userIds per cluster. The frontend uses these so that
        // tapping a dot at max zoom can resolve to a real profile without an
        // extra round trip. Stripped server-side if the requester has blocked
        // (or been blocked by) those users — handled by the upstream $match.
        sampleUserIds: { $push: '$userId' },
      },
    },
    {
      $project: {
        count: 1,
        labels: { $slice: ['$labels', 20] },
        sampleUserIds: { $slice: ['$sampleUserIds', 5] },
      },
    },
  );

  const groups = await UserShade.aggregate(pipeline);
  const clusters = groups.map((g) => ({
    id: g._id,
    centroid: cellCentroid(g._id),
    count: g.count,
    labels: (g.labels || []).filter(Boolean),
    sampleUserIds: (g.sampleUserIds || []).map((id) => id.toString()),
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
