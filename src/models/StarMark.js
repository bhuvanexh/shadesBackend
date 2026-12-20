import mongoose from 'mongoose';

// What one phone did with one star (Phase 43): caught it, reported it. One row per (star, device),
// so a catch and a report each count once per phone.
const starMarkSchema = new mongoose.Schema(
  {
    starId: { type: mongoose.Schema.Types.ObjectId, ref: 'Star', required: true },
    deviceHash: { type: String, required: true },
    caught: { type: Boolean, default: false },
    reported: { type: Boolean, default: false },
    // Removed with the star's life (8 days is longer than any star lasts).
    createdAt: { type: Date, default: Date.now, expires: 8 * 24 * 60 * 60 },
  },
  { versionKey: false },
);

starMarkSchema.index({ starId: 1, deviceHash: 1 }, { unique: true });
starMarkSchema.index({ deviceHash: 1, caught: 1 });

export default mongoose.model('StarMark', starMarkSchema);
