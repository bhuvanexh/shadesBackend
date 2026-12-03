import mongoose from 'mongoose';

// AI calls per provider per IST day (Phase 31): for the usage table and the optional daily cap.
// `provider` is an AiProvider id, or 'env:gemini' for the key from the environment.
const aiUsageSchema = new mongoose.Schema(
  {
    day: { type: String, required: true }, // YYYY-MM-DD, IST
    provider: { type: String, required: true },
    label: { type: String, default: '' },
    calls: { type: Number, default: 0 },
    failures: { type: Number, default: 0 },
    promptTokens: { type: Number, default: 0 },
    outputTokens: { type: Number, default: 0 },
    images: { type: Number, default: 0 },
  },
  { timestamps: false },
);

aiUsageSchema.index({ day: 1, provider: 1 }, { unique: true });

export default mongoose.model('AiUsage', aiUsageSchema);
