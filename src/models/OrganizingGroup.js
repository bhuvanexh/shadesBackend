import mongoose from 'mongoose';

// An organising group (spec §13, Phase 11): the community behind events (a run club, a book
// circle, a gig collective). Not a group of Shades users: a public page with a description and
// links (Instagram, WhatsApp invite, website). Admins create them; a submitter can suggest a new
// one with their event, and it goes live when that event is approved.

export const GROUP_STATUS = Object.freeze({
  ACTIVE: 'active',
  PENDING: 'pending', // suggested with a submission, waiting for that event's review
  REJECTED: 'rejected', // its only event was rejected
  HIDDEN: 'hidden', // taken down by an admin
});

const organizingGroupSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 80 },
    slug: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
      match: /^[a-z0-9-]{2,60}$/,
    },
    description: { type: String, default: '', maxlength: 600 },
    emoji: { type: String, default: '✨', maxlength: 8 },
    color: { type: String, default: '#ffb547', match: /^#[0-9a-fA-F]{6}$/ },
    // The logo's content hash (Phase 39), '' for none. The image lives in GroupLogo; a new hash means
    // a new image, so the public URL can be cached for a year.
    logoHash: { type: String, default: '', maxlength: 32 },
    links: {
      instagram: { type: String, default: '', maxlength: 30 }, // handle, no @
      whatsapp: { type: String, default: '', maxlength: 200 }, // invite or channel link
      website: { type: String, default: '', maxlength: 300 },
    },
    status: {
      type: String,
      enum: Object.values(GROUP_STATUS),
      default: GROUP_STATUS.ACTIVE,
      index: true,
    },
    // Instagram watching (Phase 32): its posts are checked for events 3 times a day unless paused.
    watch: {
      enabled: { type: Boolean, default: true },
      lastCheckedAt: { type: Date, default: null },
      lastPostAt: { type: Date, default: null }, // newest post seen
      lastError: { type: String, default: '', maxlength: 300 },
      lastDrafts: { type: Number, default: 0 }, // drafts made by the last check
      lastSkipped: { type: Number, default: 0 }, // posts left alone as already read (Phase 39)
      lastAutoRejected: { type: Number, default: 0 }, // found but rejected at once (past or duplicate)
    },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    suggestedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true },
);

export default mongoose.model('OrganizingGroup', organizingGroupSchema);
