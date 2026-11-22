import mongoose from 'mongoose';
import {
  REPORT_STATUS,
  REPORT_STATUS_VALUES,
  REPORT_TARGET_TYPE_VALUES,
} from '../constants/statuses.js';

const reportSchema = new mongoose.Schema(
  {
    reporterId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    targetType: { type: String, enum: REPORT_TARGET_TYPE_VALUES, required: true },
    targetId: { type: mongoose.Schema.Types.ObjectId, required: true },
    reason: { type: String, required: true },
    status: { type: String, enum: REPORT_STATUS_VALUES, default: REPORT_STATUS.PENDING },
  },
  { timestamps: true },
);

export default mongoose.model('Report', reportSchema);
