import mongoose from 'mongoose';
import UserShade from '../../models/UserShade.js';
import User from '../../models/User.js';
import BlockList from '../../models/BlockList.js';
import ApiError from '../../utils/ApiError.js';
import { SHADE_IDS } from '../../constants/shades.js';

const PAGE_SIZE = 30;

const toArr = (val) => {
  if (val === undefined || val === null || val === '') return [];
  if (Array.isArray(val)) return val;
  return String(val)
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
};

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

export const listFeed = async ({ shade, country, state, city, page, search, requesterId }) => {
  if (!SHADE_IDS.includes(shade)) throw new ApiError(400, 'Unknown shade');

  const pageNum = Math.max(1, Number(page) || 1);
  const skip = (pageNum - 1) * PAGE_SIZE;

  const blockedIds = await blockedUserIds(requesterId);

  // Filter users by location label (substring match per country/state/city token)
  const labelTokens = [...toArr(country), ...toArr(state), ...toArr(city)];
  const userFilter = { isActive: true };
  if (blockedIds.length) userFilter._id = { $nin: blockedIds };
  if (labelTokens.length) {
    userFilter.$and = labelTokens.map((tok) => ({
      'location.localityName': {
        $regex: tok.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'),
        $options: 'i',
      },
    }));
  }

  const matchingUsers = await User.find(userFilter).select('_id').lean();
  const userIds = matchingUsers.map((u) => u._id);
  if (!userIds.length) return { page: pageNum, pageSize: PAGE_SIZE, items: [], hasMore: false };

  const shadeFilter = { userId: { $in: userIds }, shade };
  if (search && search.trim()) {
    shadeFilter.$text = { $search: search.trim() };
  }

  const total = await UserShade.countDocuments(shadeFilter);
  const docs = await UserShade.find(shadeFilter)
    .select('-embedding')
    .sort({ updatedAt: -1 })
    .skip(skip)
    .limit(PAGE_SIZE)
    .populate({
      path: 'userId',
      select: 'username pronouns avatarId location.localityName',
      model: User,
    })
    .lean();

  const items = docs.map((d) => ({
    user: d.userId,
    shade: d.shade,
    labelPool: d.labelPool,
    data: d.data,
    updatedAt: d.updatedAt,
  }));

  return {
    page: pageNum,
    pageSize: PAGE_SIZE,
    total,
    hasMore: skip + docs.length < total,
    items,
  };
};
