import mongoose from 'mongoose';
import { CONNECTION_STATUS, CONNECTION_STATUS_VALUES } from '../constants/statuses.js';

const connectionRequestSchema = new mongoose.Schema(
  {
    fromUserId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    toUserId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    note: { type: String, maxLength: 280 },
    status: { type: String, enum: CONNECTION_STATUS_VALUES, default: CONNECTION_STATUS.PENDING },
    respondedAt: Date,
  },
  { timestamps: true },
);

connectionRequestSchema.index({ fromUserId: 1, toUserId: 1 }, { unique: true });

export default mongoose.model('ConnectionRequest', connectionRequestSchema);
