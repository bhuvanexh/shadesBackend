import BlockList from '../../models/BlockList.js';
import Report from '../../models/Report.js';
import User from '../../models/User.js';
import ApiError from '../../utils/ApiError.js';
import { endAllBetween } from '../fistbumps/fistbump.service.js';
import { refreshBlocks } from '../../realtime/socket.js';

export const blockUser = async (blockerId, blockedId) => {
  if (String(blockerId) === String(blockedId)) {
    throw new ApiError(400, "Can't block yourself");
  }
  const target = await User.findOne({ _id: blockedId }).select('_id').lean();
  if (!target) throw new ApiError(404, 'User not found');

  try {
    const doc = await BlockList.create({ blockerId, blockedId });
    // A block ends pending fist bumps and connections both ways (spec §18 rule 3).
    await endAllBetween(blockerId, blockedId);
    // Open Base chats stop receiving each other's messages at once.
    await refreshBlocks([blockerId, blockedId]);
    return doc.toObject();
  } catch (err) {
    if (err.code === 11000) {
      return BlockList.findOne({ blockerId, blockedId }).lean();
    }
    throw err;
  }
};

export const unblockUser = async (blockerId, blockedId) => {
  const result = await BlockList.deleteOne({ blockerId, blockedId });
  if (!result.deletedCount) throw new ApiError(404, 'Not blocked');
  await refreshBlocks([blockerId, blockedId]);
};

export const listBlocked = (blockerId) =>
  BlockList.find({ blockerId })
    .sort({ createdAt: -1 })
    .populate({
      path: 'blockedId',
      select: 'username pronouns avatarId location.localityName',
      model: User,
    })
    .lean();

export const fileReport = async (reporterId, { targetType, targetId, reason }) => {
  const doc = await Report.create({ reporterId, targetType, targetId, reason });
  return doc.toObject();
};
