import mongoose from 'mongoose';
import { CONFIDENCE, LIMITS, SERIES_IDS, STATUSES } from '../services/rewind/format.js';

// Rewind (Phase 40, spec §11.5): one yearly value of a price series (petrol in Delhi, the dollar,
// gold). Imported as a draft; public only once an admin approves it.

const rewindPriceSchema = new mongoose.Schema(
  {
    series: { type: String, enum: SERIES_IDS, required: true },
    year: { type: Number, required: true },
    value: { type: Number, required: true, min: 0 },
    asOf: { type: String, default: null },
    method: { type: String, default: '', maxlength: 400 },
    source: {
      title: { type: String, default: '', maxlength: 200 },
      url: { type: String, default: '', maxlength: 600 },
    },
    confidence: { type: String, enum: CONFIDENCE, default: 'medium' },
    note: { type: String, default: '', maxlength: LIMITS.note },
    status: { type: String, enum: STATUSES, default: 'draft' },
    edited: { type: Boolean, default: false },
    reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    reviewedAt: { type: Date, default: null },
    isDemo: { type: Boolean, default: false },
  },
  { timestamps: true },
);

rewindPriceSchema.index({ series: 1, year: 1 }, { unique: true });

export default mongoose.model('RewindPrice', rewindPriceSchema);
