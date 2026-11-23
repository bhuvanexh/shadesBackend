import mongoose from 'mongoose';

// Base: the one public chat room (spec §12). Separate from the 1:1 `Message` model, which belongs
// to conversations and stays parked behind FEATURE_CHAT_1TO1.
export const BASE_TEXT_MAX = 500;
export const BASE_RETENTION_DAYS = 30;

const baseMessageSchema = new mongoose.Schema(
  {
    room: { type: String, enum: ['base'], default: 'base' },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    text: { type: String, required: true, maxlength: BASE_TEXT_MAX },
    deletedAt: { type: Date, default: null },
    deletedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    reports: { type: Number, default: 0 },
  },
  { timestamps: true },
);

baseMessageSchema.index({ room: 1, createdAt: -1 });
// 30-day retention (spec §12): MongoDB's TTL monitor deletes old messages in the background.
baseMessageSchema.index(
  { createdAt: 1 },
  { expireAfterSeconds: BASE_RETENTION_DAYS * 24 * 60 * 60, name: 'base_retention' },
);
baseMessageSchema.index({ reports: -1, createdAt: -1 });

export default mongoose.model('BaseMessage', baseMessageSchema);
