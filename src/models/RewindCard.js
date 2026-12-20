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
import { TEMPLATE_IDS } from '../services/rewind/visuals.js';

// Rewind (Phase 40, spec §11.5): one story card of one year. Drafted outside the app, imported as
// a draft, and public only once an admin approves it.

const sourceSchema = new mongoose.Schema(
  { title: { type: String, default: '', maxlength: 200 }, url: { type: String, maxlength: 600 } },
  { _id: false },
);

// Rewind visuals (Phase 44): a hotlinked image with its credit (Commons or GIPHY; never copied).
const imageSchema = new mongoose.Schema(
  {
    source: { type: String, enum: ['commons', 'giphy'], required: true },
    title: { type: String, default: '', maxlength: 300 },
    url: { type: String, required: true, maxlength: 800 },
    mp4: { type: String, default: null, maxlength: 800 },
    pageUrl: { type: String, default: '', maxlength: 800 },
    giphyId: { type: String, default: null, maxlength: 40 },
    width: { type: Number, default: null },
    height: { type: Number, default: null },
    author: { type: String, default: '', maxlength: 200 },
    licence: { type: String, default: '', maxlength: 60 },
  },
  { _id: false },
);
const visualSchema = new mongoose.Schema(
  {
    template: { type: String, enum: TEMPLATE_IDS, required: true },
    params: { type: mongoose.Schema.Types.Mixed, default: {} },
    image: { type: imageSchema, default: null },
    youtubeId: { type: String, default: null, maxlength: 20 },
    // From the visuals file, for the reviewer: a GIF search to try, and why this visual.
    giphyQuery: { type: String, default: '', maxlength: 100 },
    note: { type: String, default: '', maxlength: 600 },
  },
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
    // Phase 44: the card's animated template and image. visualEdited: an admin changed it, so a
    // re-import of the visuals file keeps it.
    visual: { type: visualSchema, default: null },
    visualEdited: { type: Boolean, default: false },
    // Development-only sample content (scripts/seed-rewind-demo.js). Never served in production.
    isDemo: { type: Boolean, default: false },
  },
  { timestamps: true },
);

rewindCardSchema.index({ year: 1, status: 1, order: 1 });

export default mongoose.model('RewindCard', rewindCardSchema);
