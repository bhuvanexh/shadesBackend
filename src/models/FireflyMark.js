import mongoose from 'mongoose';

// What one phone did with one firefly (Phase 41): caught it, let it fly on, reported it. One row per
// (firefly, device), so a catch, a postmark and a report each count once per phone.
const fireflyMarkSchema = new mongoose.Schema(
  {
    fireflyId: { type: mongoose.Schema.Types.ObjectId, ref: 'Firefly', required: true },
    deviceHash: { type: String, required: true },
    caught: { type: Boolean, default: false },
    flewOn: { type: Boolean, default: false },
    reported: { type: Boolean, default: false },
    // Removed with the firefly's life (8 days is longer than any firefly lasts).
    createdAt: { type: Date, default: Date.now, expires: 8 * 24 * 60 * 60 },
  },
  { versionKey: false },
);

fireflyMarkSchema.index({ fireflyId: 1, deviceHash: 1 }, { unique: true });

export default mongoose.model('FireflyMark', fireflyMarkSchema);
