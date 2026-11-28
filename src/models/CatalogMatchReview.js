import mongoose from 'mongoose';
import { ITEM_KINDS } from '../constants/shades.js';

// The admin "possible matches" list (spec §5.5). The nightly reconcile writes one row per typed
// item it couldn't merge with confidence, plus one row per automatic merge so an admin can undo it.
//
// type 'match'     — a typed item and verified candidates (from the index or MusicBrainz)
// type 'duplicate' — two typed items that look like one thing typed twice (never auto-merged)

const candidateSchema = new mongoose.Schema(
  {
    // Set when the candidate is already a CatalogItem (index item, picked item, or a typed item
    // for 'duplicate' rows).
    itemId: { type: mongoose.Schema.Types.ObjectId, ref: 'CatalogItem', default: null },
    // A live MusicBrainz hit not yet in the catalogue: enough to create it on merge.
    hit: { type: mongoose.Schema.Types.Mixed, default: null },
    title: { type: String, default: '' },
    subtitle: { type: String, default: '' },
    popularity: { type: Number, default: 0 },
    // 'exact' (same cleaned title and artist), 'title' (same title, other artist or none typed),
    // 'close' (a near spelling), 'typo' (duplicate rows).
    reason: { type: String, enum: ['exact', 'title', 'close', 'typo'], required: true },
  },
  { _id: true },
);

// One user list entry the merge changed, so undo can put it back exactly.
const moveSchema = new mongoose.Schema(
  {
    userShadeId: { type: mongoose.Schema.Types.ObjectId, required: true },
    list: { type: String, required: true },
    rank: { type: Number, required: true },
    addedAt: { type: Date, default: null },
    // The person already listed the target too, so the typed entry was dropped, not replaced.
    hadTarget: { type: Boolean, default: false },
  },
  { _id: false },
);

const catalogMatchReviewSchema = new mongoose.Schema(
  {
    type: { type: String, enum: ['match', 'duplicate'], required: true },
    kind: { type: String, enum: ITEM_KINDS, required: true },
    // The typed item under review.
    itemId: { type: mongoose.Schema.Types.ObjectId, ref: 'CatalogItem', required: true },
    candidates: { type: [candidateSchema], default: [] },
    status: {
      type: String,
      enum: ['pending', 'merged', 'dismissed', 'auto-merged', 'undone'],
      default: 'pending',
    },
    // After a merge: the item the typed one went into, and what changed (for undo).
    mergedTo: { type: mongoose.Schema.Types.ObjectId, ref: 'CatalogItem', default: null },
    moves: { type: [moveSchema], default: [] },
    decidedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    decidedAt: { type: Date, default: null },
  },
  { timestamps: true },
);

catalogMatchReviewSchema.index({ status: 1, kind: 1, createdAt: -1 });
// At most one open row per typed item and type.
catalogMatchReviewSchema.index(
  { itemId: 1, type: 1 },
  { unique: true, partialFilterExpression: { status: 'pending' } },
);

export default mongoose.model('CatalogMatchReview', catalogMatchReviewSchema);
