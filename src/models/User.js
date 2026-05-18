import mongoose from 'mongoose';
import { LOCATION_GRANULARITY_VALUES } from '../constants/statuses.js';
import { SHADE_IDS } from '../constants/shades.js';

const userSchema = new mongoose.Schema({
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

  locationGranularity: { type: String, enum: LOCATION_GRANULARITY_VALUES, required: true },
  location: {
    type: { type: String, enum: ['Point'], default: 'Point' },
    coordinates: { type: [Number], required: true },
  },
  locationLabel: { type: String, required: true },
  locationVisibleToAll: { type: Boolean, default: false },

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
  socialLinks: {
    instagram: String,
    twitter: String,
    website: String,
    other: String,
  },

  unlockedShades: { type: [{ type: String, enum: SHADE_IDS }], default: [] },

  isActive: { type: Boolean, default: true },
  lastSeenAt: Date,
}, { timestamps: true });

userSchema.index({ location: '2dsphere' });

export default mongoose.model('User', userSchema);
