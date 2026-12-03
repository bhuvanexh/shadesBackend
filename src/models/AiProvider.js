import mongoose from 'mongoose';

// An AI provider the admin added in the panel (Phase 31): which service, its key (encrypted with
// SECRETS_KEY, never sent back in full), the models to use and its place in the fallback order.
// Gemini can also come from GEMINI_API_KEY in the environment without a row here.

export const AI_PROVIDER_TYPES = Object.freeze(['gemini', 'groq', 'openrouter', 'openai_compatible']);

const aiProviderSchema = new mongoose.Schema(
  {
    type: { type: String, enum: AI_PROVIDER_TYPES, required: true },
    label: { type: String, required: true, trim: true, maxlength: 40 },
    // AES-256-GCM: { iv, tag, data } as base64 (services/secrets/crypto.js).
    apiKeyEnc: {
      iv: { type: String, required: true },
      tag: { type: String, required: true },
      data: { type: String, required: true },
    },
    apiKeyLast4: { type: String, default: '' },
    baseUrl: { type: String, default: '', maxlength: 300 }, // openai_compatible only
    model: { type: String, required: true, trim: true, maxlength: 120 }, // text-only posts
    visionModel: { type: String, default: '', trim: true, maxlength: 120 }, // posts with images
    enabled: { type: Boolean, default: true },
    order: { type: Number, default: 0 },
    dailyCap: { type: Number, default: 0, min: 0 }, // 0 = no cap of our own
    lastTest: {
      ok: { type: Boolean, default: null },
      at: { type: Date, default: null },
      message: { type: String, default: '', maxlength: 300 },
    },
  },
  { timestamps: true },
);

export default mongoose.model('AiProvider', aiProviderSchema);
