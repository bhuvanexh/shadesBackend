import mongoose from 'mongoose';

// A group the AI drafted from an Instagram account (Phase 33), waiting for the admin. Creating it
// goes through the normal group create path. `meta` is reference only (the profile, what the AI read).

export const GROUP_DRAFT_STATUS = Object.freeze({
  OPEN: 'open',
  CREATED: 'created',
  REJECTED: 'rejected',
});

const groupDraftSchema = new mongoose.Schema(
  {
    handle: { type: String, required: true, lowercase: true, trim: true, maxlength: 30, index: true },
    status: {
      type: String,
      enum: Object.values(GROUP_DRAFT_STATUS),
      default: GROUP_DRAFT_STATUS.OPEN,
      index: true,
    },
    fields: {
      name: { type: String, default: '', maxlength: 80 },
      description: { type: String, default: '', maxlength: 600 },
      emoji: { type: String, default: '✨', maxlength: 8 },
      color: { type: String, default: '#ffb547' },
      links: {
        instagram: { type: String, default: '' },
        whatsapp: { type: String, default: '' },
        website: { type: String, default: '' },
      },
    },
    meta: {
      profile: { type: mongoose.Schema.Types.Mixed, default: {} }, // name, bio, website, followers, picture
      kind: { type: String, default: '' },
      sessions: { type: [String], default: [] }, // "Every Sunday 10:30, Lodhi Garden"
      areas: { type: [String], default: [] },
      evidence: { type: String, default: '' },
      warnings: { type: [String], default: [] },
      pinned: { type: Number, default: 0 },
      postsRead: { type: Number, default: 0 },
      imagesSent: { type: Number, default: 0 },
      provider: { type: String, default: '' },
      model: { type: String, default: '' },
      tokens: { type: Number, default: 0 },
    },
    group: { type: mongoose.Schema.Types.ObjectId, ref: 'OrganizingGroup', default: null },
    rejectNote: { type: String, default: '', maxlength: 300 },
    reviewedAt: { type: Date, default: null },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true },
);

export default mongoose.model('GroupDraft', groupDraftSchema);
