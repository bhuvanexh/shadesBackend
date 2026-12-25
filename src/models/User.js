import mongoose from 'mongoose';
import { SHADE_IDS } from '../constants/shades.js';
import {
  AVATAR_IDS,
  PRONOUNS_MAX,
  ROOM_SKINS,
  SOCIAL_KEYS,
  SOCIAL_PATTERNS,
  USERNAME_REGEX,
} from '../constants/profile.js';

// v3 accounts (spec §4). Identity is taste, not a person: no real name, no gender, no photo,
// no password. People are located only by an H3 resolution-7 cell (~1 km) chosen on their
// device; raw coordinates are never stored.

const social = (key) => ({
  type: String,
  trim: true,
  default: '',
  validate: {
    validator: (v) => !v || SOCIAL_PATTERNS[key].test(v),
    message: `Invalid ${key}`,
  },
});

const userSchema = new mongoose.Schema(
  {
    role: { type: String, enum: ['guest', 'user', 'admin'], required: true, index: true },

    // Google identity. Absent for guests and for development demo users.
    googleSub: { type: String },
    // Google users only. Used for notifications, returned only to the user themselves.
    email: { type: String, lowercase: true, trim: true, select: false },

    username: { type: String, required: true, unique: true, trim: true, match: USERNAME_REGEX },
    usernameChangedAt: { type: Date, default: null },
    pronouns: { type: String, trim: true, maxlength: PRONOUNS_MAX, default: null },
    avatarId: { type: String, enum: AVATAR_IDS, required: true },

    // Optional: a user may skip it (outside NCR, or later). No dot without it.
    location: {
      h3Cell: { type: String },
      localityName: { type: String, maxlength: 80 },
      updatedAt: { type: Date },
    },

    // Visible only to accepted fist-bump connections (Phase 5).
    socials: Object.fromEntries(SOCIAL_KEYS.map((key) => [key, social(key)])),

    ageConfirmedAt: { type: Date, required: true },
    lastActiveAt: { type: Date, default: () => new Date() },
    isDemo: { type: Boolean, default: false, index: true },
    // Show the events I'm in on my profile (Phase 11): signed-in viewers only, blocks respected.
    showPlans: { type: Boolean, default: true },
    // Phase 55: anyone who opens my room link sees all my lists; off = only the #1 of each.
    openRoom: { type: Boolean, default: true },
    // Phase 50: the light in someone's room.
    roomSkin: { type: String, enum: ROOM_SKINS, default: 'night' },
    // Which development seed made a demo person ("load" = seed:load). Lets the dev picker and the
    // seed's --remove tell thousands of throwaway people from the hand-made ones. Not sent anywhere.
    demoSet: { type: String, default: null, select: false },
    foundingNumber: { type: Number, default: null },
    // Set while a founding number is being claimed, so one user can't take two (services/people/founding.js).
    foundingClaimAt: { type: Date, default: null, select: false },

    // Guests can't receive fist bumps (spec §9). Who tried, so the guest can be nudged to save their dot.
    bumpAttempts: {
      type: [
        { userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }, at: Date, _id: false },
      ],
      default: [],
    },
    // Base chat mute (spec §12): until a date (24 h) or permanent. Set by admins.
    baseMute: {
      until: { type: Date, default: null },
      permanent: { type: Boolean, default: false },
    },
    // Email types this person unsubscribed from (spec §10). Google users only receive email.
    emailOptOut: { type: [String], default: [] },

    unlockedShades: { type: [{ type: String, enum: SHADE_IDS }], default: [] },
    savedEvents: { type: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Event' }], default: [] },

    isActive: { type: Boolean, default: true },
    // Set when an admin bans the account (spec §14). isActive is false while banned, which every
    // query already filters on; their content is hidden, not deleted, so an unban restores it.
    ban: {
      type: {
        at: Date,
        by: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
        reason: { type: String, maxlength: 300 },
        _id: false,
      },
      default: null,
    },
  },
  { timestamps: true },
);

userSchema.index(
  { googleSub: 1 },
  { unique: true, partialFilterExpression: { googleSub: { $type: 'string' } } },
);
userSchema.index({ 'location.h3Cell': 1 }, { sparse: true });
// Founding numbers 1–100 are unique among real users (demo users may reuse them in development).
userSchema.index(
  { foundingNumber: 1 },
  { unique: true, partialFilterExpression: { foundingNumber: { $type: 'number' }, isDemo: false } },
);
// Guest cleanup (90 days inactive) and the 14-day hide rule in Phase 4.
userSchema.index({ role: 1, lastActiveAt: 1 });

export default mongoose.model('User', userSchema);
