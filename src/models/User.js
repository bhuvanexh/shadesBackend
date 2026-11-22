import mongoose from 'mongoose';
import { SHADE_IDS } from '../constants/shades.js';

// Per-platform handle validators. Match the regex in the matching Joi schema
// (validation/userSchema.js). Stripping `@` happens server-side in the service
// layer before we hit these — see utils/socialHandle.js.
const handle = (regex, label) => ({
  type: String,
  trim: true,
  validate: {
    validator: (v) => !v || regex.test(v),
    message: `Invalid ${label} handle`,
  },
});

const userSchema = new mongoose.Schema(
  {
    email: { type: String, required: true, unique: true, lowercase: true, trim: true, index: true },
    username: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      index: true,
      match: /^[a-zA-Z0-9_]{3,20}$/,
    },
    passwordHash: { type: String, required: true },
    role: { type: String, enum: ['user', 'admin'], default: 'user', index: true },

    // Coordinates are the source of truth — the user explicitly picked this
    // point on the map. There is no granularity enum anymore: precision is
    // whatever pin the user dropped. See docs/PRODUCT.md §4.2.
    location: {
      type: { type: String, enum: ['Point'], default: 'Point' },
      coordinates: { type: [Number], required: true },
    },
    locationPlaceName: { type: String, required: true, maxLength: 300 },

    h3Cells: {
      res1: String,
      res2: String,
      res3: String,
      res4: String,
      res5: String,
      res6: String,
      res7: String,
      res8: String,
      res9: String,
    },

    avatar: { url: String, key: String },

    // Handles, not URLs. Frontend builds the URL via utils/socialUrls.js.
    // Website is the lone exception — kept as a URL since websites don't have
    // a "handle" form.
    socialHandles: {
      instagram: handle(/^[a-zA-Z0-9_.-]{1,30}$/, 'Instagram'),
      twitter: handle(/^[a-zA-Z0-9_.-]{1,30}$/, 'Twitter'),
      discord: handle(/^[a-z0-9_.]{2,32}$/, 'Discord'),
      linkedin: handle(/^[a-zA-Z0-9-]{3,100}$/, 'LinkedIn'),
      snapchat: handle(/^[a-zA-Z0-9_.-]{1,30}$/, 'Snapchat'),
      github: handle(/^[a-zA-Z0-9-]{1,40}$/, 'GitHub'),
      website: {
        type: String,
        trim: true,
        maxLength: 200,
        validate: {
          validator: (v) => !v || /^https?:\/\/.+/.test(v),
          message: 'Website must start with http:// or https://',
        },
      },
    },

    unlockedShades: { type: [{ type: String, enum: SHADE_IDS }], default: [] },
    savedEvents: { type: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Event' }], default: [] },

    isActive: { type: Boolean, default: true },
    lastSeenAt: Date,
  },
  { timestamps: true },
);

userSchema.index({ location: '2dsphere' });

export default mongoose.model('User', userSchema);
