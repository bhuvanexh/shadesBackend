import mongoose from 'mongoose';

// An event the AI found in a post, waiting for the admin (Phase 31). Kept apart from Event: a
// teaser often has no date or venue (which an Event requires), and drafts must never reach a public
// query. Publishing creates a real Event through the admin create path (all its checks apply).
//
// `fields` is the editable event; `meta` is reference only (what the AI read, teaser details, its
// confidence and evidence) and is never copied into the event by itself (owner, Phase 31).

export const DRAFT_STATUS = Object.freeze({
  READY: 'ready', // name, date, start time and venue all read
  INCOMPLETE: 'incomplete', // something important is missing (teasers land here)
  PUBLISHED: 'published',
  REJECTED: 'rejected',
});

export const REJECT_REASONS = Object.freeze([
  'not_event',
  'duplicate',
  'past',
  'wrong',
  'other',
]);

const fieldsSchema = new mongoose.Schema(
  {
    title: { type: String, default: '', maxlength: 120 },
    description: { type: String, default: '', maxlength: 3000 },
    type: { type: mongoose.Schema.Types.ObjectId, ref: 'EventType', default: null },
    group: { type: mongoose.Schema.Types.ObjectId, ref: 'OrganizingGroup', default: null },
    date: { type: String, default: null }, // YYYY-MM-DD, IST
    start: { type: String, default: null }, // HH:MM, IST
    end: { type: String, default: null },
    // { weekdays: [0-6], until } like Event.recurrence, or null for a one-off
    recurrence: { type: mongoose.Schema.Types.Mixed, default: null },
    venueName: { type: String, default: '', maxlength: 150 },
    address: { type: String, default: '', maxlength: 300 },
    area: { type: String, default: '', maxlength: 120 },
    price: {
      kind: { type: String, enum: ['free', 'paid', 'unknown'], default: 'unknown' },
      amountInr: { type: Number, default: null },
      note: { type: String, default: '', maxlength: 80 },
    },
    sourceUrl: { type: String, default: '', maxlength: 500 },
  },
  { _id: false },
);

const eventDraftSchema = new mongoose.Schema(
  {
    post: { type: mongoose.Schema.Types.ObjectId, ref: 'SocialPost', required: true, index: true },
    index: { type: Number, default: 0 }, // which event of the post (a weekly line-up has several)
    status: {
      type: String,
      enum: Object.values(DRAFT_STATUS),
      default: DRAFT_STATUS.INCOMPLETE,
      index: true,
    },
    fields: { type: fieldsSchema, default: () => ({}) },
    meta: {
      kind: { type: String, default: '' }, // announcement | teaser
      read: { type: mongoose.Schema.Types.Mixed, default: {} }, // the AI's own values, as read
      howToJoin: { type: String, default: '' },
      teaserNote: { type: String, default: '' },
      missing: { type: [String], default: [] },
      unsure: { type: [String], default: [] },
      warnings: { type: [String], default: [] },
      evidence: { type: String, default: '' },
      confidence: { type: mongoose.Schema.Types.Mixed, default: {} },
      typeGuess: { type: String, default: '' },
      // Where the venue probably is: one of our places, an OpenStreetMap match or an area centre.
      place: { type: mongoose.Schema.Types.Mixed, default: null },
      duplicates: { type: [mongoose.Schema.Types.Mixed], default: [] },
      provider: { type: String, default: '' },
      model: { type: String, default: '' },
    },
    event: { type: mongoose.Schema.Types.ObjectId, ref: 'Event', default: null },
    rejectReason: { type: String, enum: [...REJECT_REASONS, null], default: null },
    rejectNote: { type: String, default: '', maxlength: 300 },
    reviewedAt: { type: Date, default: null },
  },
  { timestamps: true },
);

eventDraftSchema.index({ status: 1, createdAt: -1 });

export default mongoose.model('EventDraft', eventDraftSchema);
