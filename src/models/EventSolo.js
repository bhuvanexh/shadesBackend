import mongoose from 'mongoose';

// Phase 52: Discrete "Don't Go Solo" soft lobby opt-in per event occurrence.
// Counts stay hidden when 0 (no dead-town "0 people" badge), and the solo crew list is server-gated
// to people who have opted in themselves once >= 2 non-blocked people join.
const eventSoloSchema = new mongoose.Schema(
  {
    eventId: { type: mongoose.Schema.Types.ObjectId, ref: 'Event', required: true },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    date: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
  },
  { timestamps: true },
);

eventSoloSchema.index({ eventId: 1, date: 1, userId: 1 }, { unique: true });

export default mongoose.model('EventSolo', eventSoloSchema);
