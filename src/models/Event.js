import mongoose from 'mongoose';

// Events (spec §13). A recurring event is one document (a weekly series); its occurrences are
// expanded at query time (services/events/recurrence.js). startsAt/endsAt are the first
// occurrence. "Who's going" lives in EventGoing, per occurrence.

export const EVENT_STATUS = Object.freeze({
  DRAFT: 'draft',
  PUBLISHED: 'published',
  REJECTED: 'rejected',
  CANCELLED: 'cancelled',
});
export const EVENT_ORIGIN = Object.freeze({
  ADMIN: 'admin',
  SUBMISSION: 'submission',
  IMPORT: 'import',
  AI: 'ai', // published from an AI draft of an organiser's post (Phase 31)
});
const DAY = /^\d{4}-\d{2}-\d{2}$/;

const recurrenceSchema = new mongoose.Schema(
  {
    // IST weekdays, 0 = Sunday … 6 = Saturday
    weekdays: {
      type: [{ type: Number, min: 0, max: 6 }],
      validate: (v) => v.length > 0 && v.length <= 7,
    },
    until: { type: String, match: DAY, default: null }, // last IST date, inclusive
  },
  { _id: false },
);

const reviewSchema = new mongoose.Schema(
  {
    by: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    at: { type: Date },
    reason: { type: String, maxlength: 300, default: '' },
  },
  { _id: false },
);

const pointSchema = new mongoose.Schema(
  {
    type: { type: String, enum: ['Point'], default: 'Point' },
    coordinates: { type: [Number], required: true },
  },
  { _id: false },
);

const eventSchema = new mongoose.Schema(
  {
    title: { type: String, required: true, trim: true, maxlength: 120 },
    description: { type: String, default: '', maxlength: 3000 },
    type: { type: mongoose.Schema.Types.ObjectId, ref: 'EventType', required: true, index: true },
    // The organising group behind it (Phase 11), if known.
    group: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'OrganizingGroup',
      default: null,
      index: true,
    },
    startsAt: { type: Date, required: true, index: true },
    endsAt: { type: Date, required: true, index: true },
    recurrence: { type: recurrenceSchema, default: null },
    exceptions: { type: [{ type: String, match: DAY }], default: [] }, // cancelled IST dates
    // Where: a saved venue when there is one, and always a copy for the map.
    venue: { type: mongoose.Schema.Types.ObjectId, ref: 'Venue', default: null },
    venueName: { type: String, required: true, trim: true, maxlength: 150 },
    area: { type: String, required: true, trim: true, maxlength: 120 },
    areaKey: { type: String, default: null }, // our areas list (Phase 14)
    address: { type: String, default: '', trim: true, maxlength: 300 },
    // Absent while nobody has placed it: a submission that gave neither a map link, a pin nor one of
    // our areas. A draft only; publishing needs a point (Phase 15; events.admin.service).
    location: { type: pointSchema, default: undefined },
    // The point is the area's centre, or missing, not the venue (a venue typed in by a submitter
    // without a map link). Directions then use the name and address; admins set the exact spot.
    approximate: { type: Boolean, default: false },
    price: {
      kind: { type: String, enum: ['free', 'paid', 'unknown'], default: 'unknown' },
      amountInr: { type: Number, min: 0, default: null },
      // Free text for ranges and passes ("Monthly pass ₹399"); shown instead of the amount (Phase 18).
      note: { type: String, default: '', trim: true, maxlength: 80 },
    },
    sourceUrl: { type: String, default: '', maxlength: 500 },
    status: {
      type: String,
      enum: Object.values(EVENT_STATUS),
      default: EVENT_STATUS.PUBLISHED,
      index: true,
    },
    origin: { type: String, enum: Object.values(EVENT_ORIGIN), default: EVENT_ORIGIN.ADMIN },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    // Submissions (spec §13)
    submittedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    submitterNote: { type: String, default: '', maxlength: 500 },
    review: { type: reviewSchema, default: null },
  },
  { timestamps: true },
);
eventSchema.index({ location: '2dsphere' });
eventSchema.index({ status: 1, startsAt: 1, endsAt: 1 });
eventSchema.index({ status: 1, 'recurrence.until': 1 });
eventSchema.index({ submittedBy: 1, createdAt: -1 });
eventSchema.index({ status: 1, origin: 1, createdAt: 1 });

export default mongoose.model('Event', eventSchema);
