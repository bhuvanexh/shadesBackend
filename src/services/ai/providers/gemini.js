import { GoogleGenerativeAI } from '@google/generative-ai';
import { AiCallError } from '../errors.js';

// Google Gemini through the SDK the backend already uses. JSON is enforced with responseSchema.

const statusOf = (err) => {
  const m = /\[(\d{3})[^\]]*\]/.exec(err?.message || '');
  return err?.status || (m ? Number(m[1]) : null);
};

export const geminiClient = ({ apiKey, model, visionModel, label = 'Gemini', id = 'gemini' }) => ({
  id,
  label,
  type: 'gemini',
  modelFor: (hasImages) => (hasImages && visionModel) || model,
  async generate({ prompt, images = [], schema, timeoutMs = 60_000 }) {
    const name = this.modelFor(images.length > 0);
    const m = new GoogleGenerativeAI(apiKey).getGenerativeModel(
      {
        model: name,
        generationConfig: {
          temperature: 0,
          responseMimeType: 'application/json',
          ...(schema?.gemini ? { responseSchema: schema.gemini } : {}),
        },
      },
      { timeout: timeoutMs },
    );
    const parts = [
      { text: prompt },
      ...images.map((i) => ({ inlineData: { mimeType: i.mimeType, data: i.base64 } })),
    ];
    try {
      const res = await m.generateContent(parts);
      const u = res.response.usageMetadata || {};
      return {
        text: res.response.text(),
        model: name,
        promptTokens: u.promptTokenCount || 0,
        outputTokens: u.candidatesTokenCount || 0,
      };
    } catch (err) {
      throw new AiCallError(String(err?.message || err).slice(0, 300), statusOf(err));
    }
  },
  async listModels() {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models?pageSize=200&key=${encodeURIComponent(apiKey)}`,
    );
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new AiCallError(body?.error?.message || `HTTP ${res.status}`, res.status);
    return (body.models || [])
      .filter((x) => (x.supportedGenerationMethods || []).includes('generateContent'))
      .map((x) => x.name.replace(/^models\//, ''));
  },
});
