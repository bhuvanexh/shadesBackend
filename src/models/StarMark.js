import mongoose from 'mongoose';

// What one phone did with one star (Phase 43): caught it, reported it. One row per (star, device),
// so a catch and a report each count once per phone.
const starMarkSchema = new mongoose.Schema(
  {
    starId: { type: mongoose.Schema.Types.ObjectId, ref: 'Star', required: true },
    deviceHash: { type: String, required: true },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    caught: { type: Boolean, default: false },
    caughtAt: { type: Date, default: null },
    reported: { type: Boolean, default: false },
    // Retain marks beyond the longest star lifetime, including the star's one-day TTL grace.
    createdAt: { type: Date, default: Date.now, expires: 47 * 24 * 60 * 60 },
  },
  { versionKey: false },
);

starMarkSchema.index({ starId: 1, deviceHash: 1 }, { unique: true });
starMarkSchema.index({ deviceHash: 1, caught: 1 });
starMarkSchema.index({ userId: 1, caught: 1, createdAt: -1 });

export default mongoose.model('StarMark', starMarkSchema);
