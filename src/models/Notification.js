import mongoose from 'mongoose';

// In-app notifications (spec §10), delivered live over the socket server and listed under the bell.
export const NOTIFICATION_TYPES = Object.freeze({
  BUMP_RECEIVED: 'bump_received',
  BUMP_ACCEPTED: 'bump_accepted',
  BUMP_ATTEMPT: 'bump_attempt', // guests: "N people wanted to fist-bump you"
  INTERLINKED_RESULT: 'interlinked_result', // Phase 6
  SUBMISSION_APPROVED: 'submission_approved', // Phase 8
  SUBMISSION_REJECTED: 'submission_rejected', // Phase 8
  SUBMISSION_NEW: 'submission_new', // Phase 8, admins
  USERNAME_CHANGED: 'username_changed', // Phase 9: an admin renamed the account
  // Phase 41: your firefly was caught. Fireflies became shooting stars in Phase 43; kept so old
  // notifications still read.
  FIREFLY_CAUGHT: 'firefly_caught',
  QUIZ_PLAYED: 'quiz_played', // Phase 55: a friend played your quiz
  STAR_CAUGHT: 'star_caught', // Phase 43: your shooting star was caught (1st, 10th, 50th time)
});
export const NOTIFICATION_TTL_DAYS = 90;

const notificationSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    type: { type: String, enum: Object.values(NOTIFICATION_TYPES), required: true },
    actorId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    // Small, type-specific payload, e.g. { bumpId, note } or { count }.
    data: { type: mongoose.Schema.Types.Mixed, default: {} },
    readAt: { type: Date, default: null },
  },
  { timestamps: true },
);

notificationSchema.index({ userId: 1, createdAt: -1 });
notificationSchema.index({ userId: 1, readAt: 1 });
notificationSchema.index(
  { createdAt: 1 },
  { expireAfterSeconds: NOTIFICATION_TTL_DAYS * 24 * 60 * 60 },
);

export default mongoose.model('Notification', notificationSchema);
