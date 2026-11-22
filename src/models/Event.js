import mongoose from 'mongoose';

const eventSchema = new mongoose.Schema(
  {
    title: { type: String, required: true, trim: true, maxlength: 120 },
    description: { type: String, default: '', maxlength: 3000 },
    type: { type: mongoose.Schema.Types.ObjectId, ref: 'EventType', required: true, index: true },
    startsAt: { type: Date, required: true, index: true },
    endsAt: { type: Date, required: true, index: true },
    venueName: { type: String, required: true, trim: true, maxlength: 150 },
    area: { type: String, required: true, trim: true, maxlength: 100 },
    location: {
      type: { type: String, enum: ['Point'], default: 'Point' },
      coordinates: { type: [Number], required: true },
    },
    price: {
      kind: { type: String, enum: ['free', 'paid', 'unknown'], default: 'unknown' },
      amountInr: { type: Number, min: 0, default: null },
    },
    sourceUrl: { type: String, default: '', maxlength: 500 },
    status: { type: String, enum: ['published', 'cancelled'], default: 'published', index: true },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    interested: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
  },
  { timestamps: true },
);
eventSchema.index({ location: '2dsphere' });
eventSchema.index({ startsAt: 1, endsAt: 1, status: 1 });

export default mongoose.model('Event', eventSchema);
