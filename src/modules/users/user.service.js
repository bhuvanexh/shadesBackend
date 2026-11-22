import crypto from 'crypto';
import { S3Client, PutObjectCommand, DeleteObjectCommand } from '@aws-sdk/client-s3';
import User from '../../models/User.js';
import UserShade from '../../models/UserShade.js';
import ConnectionRequest from '../../models/ConnectionRequest.js';
import Conversation from '../../models/Conversation.js';
import Message from '../../models/Message.js';
import BlockList from '../../models/BlockList.js';
import ApiError from '../../utils/ApiError.js';
import { reverseGeocode } from '../../services/geo/geocoding.js';
import { computeAllCells } from '../../services/geo/h3.js';
import { normalizeSocialHandles } from '../../utils/socialHandle.js';
import { s3 as s3Config } from '../../config/env.js';
import { CONNECTION_STATUS } from '../../constants/statuses.js';

const ALLOWED_MIME = new Set(['image/jpeg', 'image/png', 'image/webp']);
const MAX_AVATAR_BYTES = 2 * 1024 * 1024;

let s3Client = null;
const getS3 = () => {
  if (s3Client) return s3Client;
  if (!s3Config.bucket || !s3Config.region) {
    throw new ApiError(503, 'Avatar uploads are not configured');
  }
  s3Client = new S3Client({
    region: s3Config.region,
    credentials:
      s3Config.accessKeyId && s3Config.secretAccessKey
        ? { accessKeyId: s3Config.accessKeyId, secretAccessKey: s3Config.secretAccessKey }
        : undefined,
  });
  return s3Client;
};

const sanitize = (userDoc) => {
  const u = userDoc.toObject ? userDoc.toObject() : { ...userDoc };
  delete u.passwordHash;
  return u;
};

const areConnected = async (userIdA, userIdB) => {
  if (!userIdA || !userIdB) return false;
  if (String(userIdA) === String(userIdB)) return true;
  const req = await ConnectionRequest.findOne({
    status: CONNECTION_STATUS.ACCEPTED,
    $or: [
      { fromUserId: userIdA, toUserId: userIdB },
      { fromUserId: userIdB, toUserId: userIdA },
    ],
  }).lean();
  return !!req;
};

export const getMe = async (userId) => {
  const user = await User.findById(userId);
  if (!user) throw new ApiError(404, 'User not found');
  return sanitize(user);
};

export const updateMe = async (userId, patch) => {
  const allowed = {};
  if (patch.socialHandles) {
    // normalizeSocialHandles strips leading @ on non-website fields. Per-field
    // regex validation is enforced by Mongoose validators on save.
    allowed.socialHandles = normalizeSocialHandles(patch.socialHandles);
  }
  const user = await User.findByIdAndUpdate(
    userId,
    { $set: allowed },
    {
      new: true,
      runValidators: true,
    },
  );
  if (!user) throw new ApiError(404, 'User not found');
  return sanitize(user);
};

export const updateLocation = async (userId, { lng, lat, placeName }) => {
  // Same fallback as register — accept either a client-resolved name or do
  // the reverse lookup server-side.
  let resolvedName = (placeName || '').trim();
  if (!resolvedName) {
    const reverse = await reverseGeocode(lng, lat);
    resolvedName = reverse?.placeName || `${lat.toFixed(3)}, ${lng.toFixed(3)}`;
  }

  const h3Cells = computeAllCells(lat, lng);
  const user = await User.findByIdAndUpdate(
    userId,
    {
      $set: {
        location: { type: 'Point', coordinates: [lng, lat] },
        locationPlaceName: resolvedName,
        h3Cells,
      },
    },
    { new: true },
  );
  if (!user) throw new ApiError(404, 'User not found');
  return sanitize(user);
};

// Public profile. After the location overhaul, the user IS the source of
// truth for what precision they're sharing — they explicitly picked the pin —
// so coordinates + place name are returned to all viewers. Social handles
// remain gated: only self or accepted connections see them.
export const getPublicProfile = async (username, requesterId) => {
  const user = await User.findOne({ username, isActive: true });
  if (!user) throw new ApiError(404, 'User not found');

  if (requesterId && String(requesterId) !== String(user._id)) {
    const blocked = await BlockList.findOne({
      $or: [
        { blockerId: user._id, blockedId: requesterId },
        { blockerId: requesterId, blockedId: user._id },
      ],
    }).lean();
    if (blocked) throw new ApiError(404, 'User not found');
  }

  const shades = await UserShade.find({ userId: user._id }).select('-embedding').lean();

  const isSelf = requesterId && String(requesterId) === String(user._id);
  const connected = !isSelf && (await areConnected(requesterId, user._id));
  const canSeePrivate = isSelf || connected;

  const profile = {
    _id: user._id,
    username: user.username,
    locationPlaceName: user.locationPlaceName,
    location: user.location,
    avatar: user.avatar,
    unlockedShades: user.unlockedShades,
    shades: shades.map((s) => ({
      shade: s.shade,
      data: s.data,
      labelPool: s.labelPool,
      analysisStatus: s.analysisStatus,
      updatedAt: s.updatedAt,
    })),
    isConnected: connected,
    isSelf,
  };

  if (canSeePrivate) {
    profile.socialHandles = user.socialHandles;
    if (isSelf) profile.email = user.email;
  }

  return profile;
};

export const uploadAvatar = async (userId, file) => {
  if (!file) throw new ApiError(400, 'No file provided');
  if (!ALLOWED_MIME.has(file.mimetype)) {
    throw new ApiError(400, 'Avatar must be JPEG, PNG, or WebP');
  }
  if (file.size > MAX_AVATAR_BYTES) {
    throw new ApiError(400, 'Avatar must be 2MB or smaller');
  }

  const client = getS3();
  const ext = file.mimetype.split('/')[1];
  const key = `avatars/${userId}/${crypto.randomUUID()}.${ext}`;

  await client.send(
    new PutObjectCommand({
      Bucket: s3Config.bucket,
      Key: key,
      Body: file.buffer,
      ContentType: file.mimetype,
    }),
  );

  const url = `https://${s3Config.bucket}.s3.${s3Config.region}.amazonaws.com/${key}`;

  const user = await User.findById(userId);
  if (!user) throw new ApiError(404, 'User not found');

  const oldKey = user.avatar?.key;
  user.avatar = { url, key };
  await user.save();

  if (oldKey && oldKey !== key) {
    try {
      await client.send(new DeleteObjectCommand({ Bucket: s3Config.bucket, Key: oldKey }));
    } catch (_) {
      // best-effort cleanup
    }
  }

  return sanitize(user);
};

export const deleteMe = async (userId) => {
  const conversations = await Conversation.find({ participants: userId }).select('_id').lean();
  const conversationIds = conversations.map((c) => c._id);

  await Promise.all([
    UserShade.deleteMany({ userId }),
    ConnectionRequest.deleteMany({ $or: [{ fromUserId: userId }, { toUserId: userId }] }),
    BlockList.deleteMany({ $or: [{ blockerId: userId }, { blockedId: userId }] }),
    Message.deleteMany({ conversationId: { $in: conversationIds } }),
    Conversation.deleteMany({ _id: { $in: conversationIds } }),
  ]);

  await User.deleteOne({ _id: userId });
};
