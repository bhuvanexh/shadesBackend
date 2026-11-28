import mongoose from 'mongoose';
import { SHADE_IDS } from '../constants/shades.js';

// A person's shade (spec §5): ranked lists of catalogue items, e.g.
// { artists: [{ itemId, rank: 1 }, …], albums: […], songs: […] }.
const entrySchema = new mongoose.Schema(
  {
    itemId: { type: mongoose.Schema.Types.ObjectId, ref: 'CatalogItem', required: true },
    rank: { type: Number, required: true, min: 1 },
    // When this item joined the list; kept across re-saves. Drives "trending" (spec §5.5).
    addedAt: { type: Date, default: null },
  },
  { _id: false },
);

const userShadeSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    shade: { type: String, enum: SHADE_IDS, required: true },
    lists: { type: Map, of: [entrySchema], default: {} },
    // Every item in the shade, flattened: drives exact userCount recounts and matching lookups.
    itemIds: { type: [mongoose.Schema.Types.ObjectId], default: [], index: true },
    // Bumped on every save; caches (matching, shade cards) key on it.
    version: { type: Number, default: 1 },
    // Kept for "same corner" matching; generation is off by default (DECISIONS, Phase 2).
    embedding: { type: [Number], default: null, select: false },
  },
  { timestamps: true },
);

userShadeSchema.index({ userId: 1, shade: 1 }, { unique: true });
userShadeSchema.index({ shade: 1 });

export default mongoose.model('UserShade', userShadeSchema);
