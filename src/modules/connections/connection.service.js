import ConnectionRequest from '../../models/ConnectionRequest.js';
import Conversation from '../../models/Conversation.js';
import BlockList from '../../models/BlockList.js';
import User from '../../models/User.js';
import ApiError from '../../utils/ApiError.js';
import { CONNECTION_STATUS } from '../../constants/statuses.js';
import { clean as cleanText } from '../../services/moderation/profanity.js';

const MAX_PENDING_OUTGOING = 50;

const isBlockedEitherWay = async (a, b) => {
  const found = await BlockList.findOne({
    $or: [
      { blockerId: a, blockedId: b },
      { blockerId: b, blockedId: a },
    ],
  }).lean();
  return !!found;
};

export const sendRequest = async (fromUserId, { toUserId, note }) => {
  if (String(fromUserId) === String(toUserId)) {
    throw new ApiError(400, "Can't connect to yourself");
  }

  const target = await User.findOne({ _id: toUserId, isActive: true }).select('_id').lean();
  if (!target) throw new ApiError(404, 'User not found');

  if (await isBlockedEitherWay(fromUserId, toUserId)) {
    throw new ApiError(404, 'User not found');
  }

  const existing = await ConnectionRequest.findOne({
    $or: [
      { fromUserId, toUserId },
      { fromUserId: toUserId, toUserId: fromUserId },
    ],
  });
  if (existing) {
    if (existing.status === CONNECTION_STATUS.ACCEPTED) {
      throw new ApiError(409, 'Already connected');
    }
    if (existing.status === CONNECTION_STATUS.PENDING) {
      throw new ApiError(409, 'A request is already pending between you two');
    }
  }

  const pendingCount = await ConnectionRequest.countDocuments({
    fromUserId,
    status: CONNECTION_STATUS.PENDING,
  });
  if (pendingCount >= MAX_PENDING_OUTGOING) {
    throw new ApiError(429, `Max ${MAX_PENDING_OUTGOING} pending outgoing requests`);
  }

  const safeNote = note ? cleanText(note) : note;
  const doc = await ConnectionRequest.create({ fromUserId, toUserId, note: safeNote });
  return doc.toObject();
};

const listFor = async (userId, key) => {
  const filter = { [key]: userId, status: CONNECTION_STATUS.PENDING };
  return ConnectionRequest.find(filter)
    .sort({ createdAt: -1 })
    .populate({
      path: 'fromUserId',
      select: 'username pronouns avatarId location.localityName',
      model: User,
    })
    .populate({
      path: 'toUserId',
      select: 'username pronouns avatarId location.localityName',
      model: User,
    })
    .lean();
};

export const listIncoming = (userId) => listFor(userId, 'toUserId');
export const listOutgoing = (userId) => listFor(userId, 'fromUserId');

export const accept = async (userId, requestId) => {
  const req = await ConnectionRequest.findById(requestId);
  if (!req) throw new ApiError(404, 'Request not found');
  if (String(req.toUserId) !== String(userId)) throw new ApiError(403, 'Not your request');
  if (req.status !== CONNECTION_STATUS.PENDING) throw new ApiError(409, `Already ${req.status}`);

  req.status = CONNECTION_STATUS.ACCEPTED;
  req.respondedAt = new Date();
  await req.save();

  const participants = [req.fromUserId, req.toUserId].sort();
  let conversation = await Conversation.findOne({
    participants: { $all: participants, $size: 2 },
  });
  if (!conversation) {
    conversation = await Conversation.create({ participants });
  }

  return { request: req.toObject(), conversation: conversation.toObject() };
};

export const decline = async (userId, requestId) => {
  const req = await ConnectionRequest.findById(requestId);
  if (!req) throw new ApiError(404, 'Request not found');
  if (String(req.toUserId) !== String(userId)) throw new ApiError(403, 'Not your request');
  if (req.status !== CONNECTION_STATUS.PENDING) throw new ApiError(409, `Already ${req.status}`);

  req.status = CONNECTION_STATUS.DECLINED;
  req.respondedAt = new Date();
  await req.save();
  return req.toObject();
};

export const revokeOrEnd = async (userId, requestId) => {
  const req = await ConnectionRequest.findById(requestId);
  if (!req) throw new ApiError(404, 'Request not found');

  const isParticipant =
    String(req.fromUserId) === String(userId) || String(req.toUserId) === String(userId);
  if (!isParticipant) throw new ApiError(403, 'Not your connection');

  await ConnectionRequest.deleteOne({ _id: req._id });
};

export const areConnected = async (a, b) => {
  if (!a || !b) return false;
  if (String(a) === String(b)) return true;
  const found = await ConnectionRequest.findOne({
    status: CONNECTION_STATUS.ACCEPTED,
    $or: [
      { fromUserId: a, toUserId: b },
      { fromUserId: b, toUserId: a },
    ],
  }).lean();
  return !!found;
};
