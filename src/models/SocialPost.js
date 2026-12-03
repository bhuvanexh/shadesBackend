import mongoose from 'mongoose';

// One social media post the AI read (Phase 31), whatever came of it: the source behind event
// drafts, and the log that stops a post being drafted twice (Phase 32 watches Instagram).
// 'manual' posts are ones the admin pasted in; their screenshots are sent to the AI, not kept.

export const POST_OUTCOMES = Object.freeze([
  'pending',
  'events', // one or more drafts made
  'teaser', // an event is mentioned but its details are elsewhere (story, DM, link in bio)
  'recap',
  'not_event',
  'error',
]);

const socialPostSchema = new mongoose.Schema(
  {
    platform: { type: String, enum: ['instagram', 'manual'], required: true },
    // Instagram media id; manual posts get a random one.
    postId: { type: String, required: true },
    handle: { type: String, default: '', maxlength: 60 },
    group: { type: mongoose.Schema.Types.ObjectId, ref: 'OrganizingGroup', default: null },
    permalink: { type: String, default: '', maxlength: 500 },
    caption: { type: String, default: '', maxlength: 5000 },
    mediaType: { type: String, default: '' },
    // Image links on the platform's CDN (Instagram's expire after some days). Admin-only.
    media: [
      { url: { type: String, maxlength: 2000 }, kind: { type: String, default: 'IMAGE' }, _id: false },
    ],
    imagesSent: { type: Number, default: 0 },
    postedAt: { type: Date, default: null },
    outcome: { type: String, enum: POST_OUTCOMES, default: 'pending', index: true },
    error: { type: String, default: '', maxlength: 500 },
    // AI reads tried (Phase 34): a post every provider failed on is retried at the next checks,
    // up to MAX_TRIES, then left alone.
    tries: { type: Number, default: 0 },
    ai: {
      provider: { type: String, default: '' },
      model: { type: String, default: '' },
      promptTokens: { type: Number, default: 0 },
      outputTokens: { type: Number, default: 0 },
      ms: { type: Number, default: 0 },
      attempts: [{ provider: String, model: String, error: String, _id: false }],
      raw: { type: mongoose.Schema.Types.Mixed, default: null },
    },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true },
);

socialPostSchema.index({ platform: 1, postId: 1 }, { unique: true });
socialPostSchema.index({ createdAt: -1 });

export default mongoose.model('SocialPost', socialPostSchema);
