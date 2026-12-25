import mongoose from 'mongoose';

// A group choosing between two to four plans (Phase 55, spec §7.9), at /v/:code. No accounts: voters
// are a typed name and a hash of the phone's random id. It deletes itself after the last plan.
const optionSchema = new mongoose.Schema(
  {
    key: { type: String, required: true }, // '<eventId>' or '<eventId>_<YYYYMMDD>'
    eventId: { type: mongoose.Schema.Types.ObjectId, ref: 'Event', required: true },
    title: { type: String, required: true },
    venueName: { type: String, default: '' },
    area: { type: String, default: '' },
    startsAt: { type: Date, required: true },
    price: { type: mongoose.Schema.Types.Mixed, default: null },
  },
  { _id: false },
);
const voterSchema = new mongoose.Schema(
  {
    deviceHash: { type: String, required: true },
    name: { type: String, required: true, maxlength: 40 },
    choice: { type: Number, required: true },
  },
  { _id: false },
);

const planVoteSchema = new mongoose.Schema(
  {
    code: { type: String, required: true, unique: true },
    options: { type: [optionSchema], required: true },
    voters: { type: [voterSchema], default: [] },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: true },
);
planVoteSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export default mongoose.model('PlanVote', planVoteSchema);
