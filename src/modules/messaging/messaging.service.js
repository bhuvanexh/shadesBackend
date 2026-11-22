import Conversation from '../../models/Conversation.js';
import Message from '../../models/Message.js';
import BlockList from '../../models/BlockList.js';
import User from '../../models/User.js';
import ApiError from '../../utils/ApiError.js';
import { isProfane } from '../../services/moderation/profanity.js';

const DEFAULT_LIMIT = 30;
const MAX_LIMIT = 100;

const assertParticipant = (conversation, userId) => {
  const isParticipant = conversation.participants.some((p) => String(p) === String(userId));
  if (!isParticipant) throw new ApiError(403, 'Not a participant in this conversation');
};

const otherParticipant = (conversation, userId) =>
  conversation.participants.find((p) => String(p) !== String(userId));

const isBlockedEitherWay = async (a, b) => {
  const found = await BlockList.findOne({
    $or: [
      { blockerId: a, blockedId: b },
      { blockerId: b, blockedId: a },
    ],
  }).lean();
  return !!found;
};

export const listConversations = async (userId) => {
  const convos = await Conversation.find({ participants: userId })
    .sort({ lastMessageAt: -1, updatedAt: -1 })
    .populate({
      path: 'participants',
      select: 'username pronouns avatarId location.localityName',
      model: User,
    })
    .lean();

  const enriched = await Promise.all(
    convos.map(async (c) => {
      const last = await Message.findOne({ conversationId: c._id })
        .sort({ createdAt: -1 })
        .select('body senderId createdAt')
        .lean();
      return {
        _id: c._id,
        participants: c.participants,
        otherParticipant: c.participants.find((p) => String(p._id) !== String(userId)),
        lastMessage: last,
        lastMessageAt: c.lastMessageAt,
        updatedAt: c.updatedAt,
      };
    }),
  );
  return enriched;
};

export const listMessages = async (userId, conversationId, { before, limit } = {}) => {
  const conversation = await Conversation.findById(conversationId);
  if (!conversation) throw new ApiError(404, 'Conversation not found');
  assertParticipant(conversation, userId);

  const other = otherParticipant(conversation, userId);
  if (other && (await isBlockedEitherWay(userId, other))) {
    throw new ApiError(403, 'Conversation unavailable');
  }

  const lim = Math.min(MAX_LIMIT, Math.max(1, Number(limit) || DEFAULT_LIMIT));
  const filter = { conversationId };
  if (before) {
    const cursor = new Date(before);
    if (Number.isNaN(cursor.getTime())) throw new ApiError(400, 'Invalid `before` cursor');
    filter.createdAt = { $lt: cursor };
  }

  const messages = await Message.find(filter).sort({ createdAt: -1 }).limit(lim).lean();
  return { items: messages, hasMore: messages.length === lim };
};

export const sendMessage = async (userId, conversationId, { body }) => {
  const conversation = await Conversation.findById(conversationId);
  if (!conversation) throw new ApiError(404, 'Conversation not found');
  assertParticipant(conversation, userId);

  const other = otherParticipant(conversation, userId);
  if (other && (await isBlockedEitherWay(userId, other))) {
    throw new ApiError(403, 'Cannot send messages in this conversation');
  }

  if (isProfane(body)) {
    throw new ApiError(400, 'Message contains disallowed language');
  }

  const message = await Message.create({ conversationId, senderId: userId, body });
  conversation.lastMessageAt = message.createdAt;
  await conversation.save();
  return message.toObject();
};
