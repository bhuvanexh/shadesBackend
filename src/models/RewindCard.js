import mongoose from 'mongoose';
import {
  CARD_TYPES,
  CONFIDENCE,
  ITEM_KINDS,
  LIMITS,
  SCOPES,
  STATUSES,
  TONES,
} from '../services/rewind/format.js';

// Rewind (Phase 40, spec §11.5): one story card of one year. Drafted outside the app, imported as
// a draft, and public only once an admin approves it.

const sourceSchema = new mongoose.Schema(
  { title: { type: String, default: '', maxlength: 200 }, url: { type: String, maxlength: 600 } },
  { _id: false },
);

const rewindCardSchema = new mongoose.Schema(
  {
    // The file's id ("2008-iphone-3g-india"), unique across years.
    cardId: { type: String, required: true, unique: true, maxlength: 80 },
    year: { type: Number, required: true, index: true },
    order: { type: Number, default: 0 },
    type: { type: String, enum: CARD_TYPES, required: true },
    tone: { type: String, enum: TONES, required: true },
    scope: { type: String, enum: SCOPES, required: true },
    title: { type: String, required: true, maxlength: LIMITS.title },
    line: { type: String, required: true, maxlength: LIMITS.line },
    detail: { type: String, default: '', maxlength: LIMITS.detail },
    // YYYY, YYYY-MM or YYYY-MM-DD (as written), or null.
    date: { type: String, default: null },
    item: {
      type: new mongoose.Schema(
        {
          kind: { type: String, enum: ITEM_KINDS },
          title: { type: String, maxlength: 200 },
          creator: { type: String, default: '', maxlength: 200 },
          film: { type: String, default: '', maxlength: 200 },
          year: { type: Number, default: null },
        },
        { _id: false },
      ),
      default: null,
    },
    // The catalogue item the card links to ("Add to my shade"), matched by the importer or by hand.
    catalogItem: { type: mongoose.Schema.Types.ObjectId, ref: 'CatalogItem', default: null },
    // none: no item to match; matched: the importer found it; unmatched: it didn't; manual: an admin set it.
    match: { type: String, enum: ['none', 'matched', 'unmatched', 'manual'], default: 'none' },
    sources: { type: [sourceSchema], default: [] },
    confidence: { type: String, enum: CONFIDENCE, default: 'medium' },
    reviewerNote: { type: String, default: '', maxlength: LIMITS.note },

    status: { type: String, enum: STATUSES, default: 'draft', index: true },
    // Set once an admin edits a field: a re-import never overwrites the card after that.
    edited: { type: Boolean, default: false },
    reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    reviewedAt: { type: Date, default: null },
    // The file it came from (rewind-2008.json), for the import report.
    sourceFile: { type: String, default: '' },
    // Development-only sample content (scripts/seed-rewind-demo.js). Never served in production.
    isDemo: { type: Boolean, default: false },
  },
  { timestamps: true },
);

rewindCardSchema.index({ year: 1, status: 1, order: 1 });

export default mongoose.model('RewindCard', rewindCardSchema);
