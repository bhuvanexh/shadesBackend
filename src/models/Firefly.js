import mongoose from 'mongoose';
import { ITEM_KINDS } from '../constants/shades.js';

// Fireflies (Phase 41, spec §7.6): a recommendation that drifts over the map for 7 days. Anyone can
// release or catch one, no account needed. Its position is never stored: it is worked out from
// origin, heading, speed and age (services/fireflies/drift.js). The origin is an area's point or a
// random one, never anyone's location (spec §18 rule 1).

const postmarkSchema = new mongoose.Schema(
  { label: { type: String, maxlength: 120 }, at: { type: Date, default: Date.now } },
  { _id: false },
);

const fireflySchema = new mongoose.Schema(
  {
    // What it carries: a catalogue item, or typed text kept on the firefly only (never added to
    // the catalogue).
    kind: { type: String, enum: ITEM_KINDS, required: true },
    catalogItem: { type: mongoose.Schema.Types.ObjectId, ref: 'CatalogItem', default: null },
    text: { type: String, default: '', maxlength: 120 },
    note: { type: String, default: '', maxlength: 100 },
    // anon | user (a signed-in person chose to sign with their @username) | nickname (free text,
    // shown without @ and never linked).
    signature: { type: String, enum: ['anon', 'user', 'nickname'], default: 'anon' },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null, index: true },
    nickname: { type: String, default: '', maxlength: 24 },
    // Who released it: a hash of the browser's random device id (for "your fireflies" and limits).
    deviceHash: { type: String, required: true, index: true },

    origin: { type: [Number], required: true }, // [lng, lat]
    originLabel: { type: String, default: '', maxlength: 120 },
    heading: { type: Number, required: true },
    speedKmh: { type: Number, required: true },
    expiresAt: { type: Date, required: true },

    catches: { type: Number, default: 0 },
    postmarks: { type: [postmarkSchema], default: [] },
    reports: { type: Number, default: 0 },
    // Hidden after 3 reports from different phones, or by an admin; restorable in admin.
    hidden: { type: Boolean, default: false, index: true },
    hiddenReason: { type: String, enum: ['', 'reports', 'admin'], default: '' },
  },
  { timestamps: true },
);

// Gone a day after it lands (kept a little longer so late "your fireflies" views still resolve).
fireflySchema.index({ expiresAt: 1 }, { expireAfterSeconds: 24 * 60 * 60 });
fireflySchema.index({ hidden: 1, expiresAt: 1, createdAt: -1 });

export default mongoose.model('Firefly', fireflySchema);
