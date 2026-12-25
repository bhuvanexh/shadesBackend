// Hard delete of everything a user owns (spec §18 rule 6). Shared by DELETE /users/me, the
// guest → Google "switch account" path and the 90-day guest cleanup job.
//
// Kept on purpose: reports *about* this user (they belong to the reporter and to moderation),
// events this user created as an admin and their approved submissions (they belong to the public
// calendar; the link to the submitter is removed).
import User from '../../models/User.js';
import UserShade from '../../models/UserShade.js';
import FistBump from '../../models/FistBump.js';
import Notification from '../../models/Notification.js';
import BaseMessage from '../../models/BaseMessage.js';
import Conversation from '../../models/Conversation.js';
import Message from '../../models/Message.js';
import BlockList from '../../models/BlockList.js';
import Report from '../../models/Report.js';
import Event from '../../models/Event.js';
import EventGoing from '../../models/EventGoing.js';
import EventSolo from '../../models/EventSolo.js';
import StarMark from '../../models/StarMark.js';
import RoomNote from '../../models/RoomNote.js';
import TasteQuiz from '../../models/TasteQuiz.js';
import TasteQuizPlay from '../../models/TasteQuizPlay.js';
import { recountItems } from '../catalog/index.js';

export const deleteUserCompletely = async (userId) => {
  const conversations = await Conversation.find({ participants: userId }).select('_id').lean();
  const conversationIds = conversations.map((c) => c._id);
  // Their picks stop counting towards catalogue counts (spec §18 rule 6).
  const shades = await UserShade.find({ userId }).select('itemIds').lean();
  const itemIds = shades.flatMap((s) => s.itemIds || []);

  await Promise.all([
    UserShade.deleteMany({ userId }),
    FistBump.deleteMany({ $or: [{ fromUserId: userId }, { toUserId: userId }] }),
    Notification.deleteMany({ $or: [{ userId }, { actorId: userId }] }),
    BaseMessage.deleteMany({ userId }),
    User.updateMany({ 'bumpAttempts.userId': userId }, { $pull: { bumpAttempts: { userId } } }),
    BlockList.deleteMany({ $or: [{ blockerId: userId }, { blockedId: userId }] }),
    Message.deleteMany({ conversationId: { $in: conversationIds } }),
    Conversation.deleteMany({ _id: { $in: conversationIds } }),
    Report.deleteMany({ reporterId: userId }),
    EventGoing.deleteMany({ userId }),
    EventSolo.deleteMany({ userId }),
    StarMark.deleteMany({ userId }),
    RoomNote.deleteMany({ $or: [{ hostId: userId }, { authorId: userId }] }),
    TasteQuiz.deleteMany({ ownerId: userId }),
    TasteQuizPlay.deleteMany({ ownerId: userId }),
    Event.deleteMany({ submittedBy: userId, status: { $in: ['draft', 'rejected'] } }),
  ]);
  await Event.updateMany({ submittedBy: userId }, { $set: { submittedBy: null } });

  const { deletedCount } = await User.deleteOne({ _id: userId });
  await recountItems(itemIds);
  return deletedCount === 1;
};

export const GUEST_RETENTION_DAYS = 90;

/** Delete guests inactive for 90 days. Returns how many were removed. */
export const cleanupInactiveGuests = async ({ now = new Date(), batchSize = 500 } = {}) => {
  const cutoff = new Date(now.getTime() - GUEST_RETENTION_DAYS * 24 * 60 * 60 * 1000);
  let removed = 0;
  for (;;) {
    const stale = await User.find({ role: 'guest', lastActiveAt: { $lt: cutoff } })
      .select('_id')
      .limit(batchSize)
      .lean();
    if (!stale.length) break;
    for (const { _id } of stale) {
      if (await deleteUserCompletely(_id)) removed += 1;
    }
    if (stale.length < batchSize) break;
  }
  return removed;
};
