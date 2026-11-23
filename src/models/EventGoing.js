import mongoose from 'mongoose';

// "I'm in" for one occurrence of an event (spec §7.4): weekly events reset each date.
// `date` is the occurrence's IST start date ('YYYY-MM-DD'); one-off events use their start date.
const eventGoingSchema = new mongoose.Schema(
  {
    eventId: { type: mongoose.Schema.Types.ObjectId, ref: 'Event', required: true },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    date: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
  },
  { timestamps: true },
);
eventGoingSchema.index({ eventId: 1, date: 1, userId: 1 }, { unique: true });

export default mongoose.model('EventGoing', eventGoingSchema);
