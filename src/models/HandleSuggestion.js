import mongoose from 'mongoose';

// Instagram accounts tagged in posts we read that aren't groups yet (Phase 33): "Groups you might
// add". Shown once tagged at least twice.
const handleSuggestionSchema = new mongoose.Schema(
  {
    handle: { type: String, required: true, unique: true, lowercase: true, trim: true, maxlength: 30 },
    count: { type: Number, default: 0 },
    // Where it was seen (the last few): the account that tagged it and the post link.
    seenIn: [
      {
        by: { type: String, default: '' },
        permalink: { type: String, default: '' },
        at: { type: Date, default: null },
        _id: false,
      },
    ],
    // Posts already counted, so a re-run doesn't count a post twice.
    posts: { type: [String], default: [] },
    status: { type: String, enum: ['open', 'ignored', 'drafted'], default: 'open', index: true },
    lastSeenAt: { type: Date, default: null },
  },
  { timestamps: true },
);

handleSuggestionSchema.index({ status: 1, count: -1 });

export default mongoose.model('HandleSuggestion', handleSuggestionSchema);
