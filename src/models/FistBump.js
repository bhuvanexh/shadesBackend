import mongoose from 'mongoose';

// A fist bump (spec §9): how two people connect. Replaces ConnectionRequest (migration 005).
//   pending   — sent, waiting; the recipient can accept or silently ignore
//   accepted  — connected: both see each other's socials
//   withdrawn — the sender took it back (or a block ended it while pending)
//   expired   — nobody answered within 30 days
//   ended     — a connection removed by either side, or by a block
export const BUMP_STATUS = Object.freeze({
  PENDING: 'pending',
  ACCEPTED: 'accepted',
  WITHDRAWN: 'withdrawn',
  EXPIRED: 'expired',
  ENDED: 'ended',
});
export const BUMP_NOTE_MAX = 140;

/** One key per pair regardless of direction, so a pair has at most one live bump. */
export const pairKeyOf = (a, b) => [String(a), String(b)].sort().join(':');

const fistBumpSchema = new mongoose.Schema(
  {
    fromUserId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    toUserId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    pairKey: { type: String, required: true },
    note: { type: String, trim: true, maxlength: BUMP_NOTE_MAX, default: '' },
    status: {
      type: String,
      enum: Object.values(BUMP_STATUS),
      default: BUMP_STATUS.PENDING,
      index: true,
    },
    // true while pending or accepted: at most one live bump per pair (unique partial index).
    live: { type: Boolean, default: true },
    respondedAt: { type: Date, default: null },
  },
  { timestamps: true },
);

fistBumpSchema.index(
  { pairKey: 1 },
  { unique: true, partialFilterExpression: { live: true }, name: 'one_live_bump_per_pair' },
);
fistBumpSchema.index({ fromUserId: 1, createdAt: -1 });
fistBumpSchema.index({ toUserId: 1, status: 1, createdAt: -1 });
fistBumpSchema.index({ fromUserId: 1, status: 1 });

export default mongoose.model('FistBump', fistBumpSchema);
