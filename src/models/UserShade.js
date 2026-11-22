import mongoose from 'mongoose';
import { SHADE_IDS } from '../constants/shades.js';
import {
  ANALYSIS_STATUS,
  ANALYSIS_STATUS_VALUES,
  EXTERNAL_SOURCE_TYPE_VALUES,
} from '../constants/statuses.js';

const userShadeSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    shade: { type: String, enum: SHADE_IDS, required: true },

    data: { type: mongoose.Schema.Types.Mixed, required: true },

    externalSource: {
      type: { type: String, enum: EXTERNAL_SOURCE_TYPE_VALUES },
      url: String,
      lastFetchedAt: Date,
    },

    embedding: { type: [Number], default: null },
    labelPool: { type: [String], default: [] },

    analysisStatus: {
      type: String,
      enum: ANALYSIS_STATUS_VALUES,
      default: ANALYSIS_STATUS.READY,
    },
    analysisError: String,
  },
  { timestamps: true },
);

userShadeSchema.index({ userId: 1, shade: 1 }, { unique: true });
userShadeSchema.index({ shade: 1, analysisStatus: 1 });
userShadeSchema.index({ labelPool: 'text' });

export default mongoose.model('UserShade', userShadeSchema);
