import mongoose from 'mongoose';
import AiProvider from '../../models/AiProvider.js';
import AiUsage from '../../models/AiUsage.js';
import ApiError from '../../utils/ApiError.js';
import { aiDrafts, gemini } from '../../config/env.js';
import { encryptSecret, secretsKeyProblem } from '../../services/secrets/crypto.js';
import { clientFor, ENV_GEMINI_ID, runChain } from '../../services/ai/index.js';
import { addDays, dayKey } from '../../services/events/time.js';

// Admin → AI (Phase 31): the providers the drafts use, their keys (encrypted; only the last four
// characters ever leave the server), their order, a test call, and usage per day.

export const DEFAULT_MODELS = Object.freeze({
  gemini: { model: aiDrafts.geminiModel, visionModel: '' },
  groq: { model: 'llama-3.3-70b-versatile', visionModel: 'meta-llama/llama-4-scout-17b-16e-instruct' },
  openrouter: { model: '', visionModel: '' },
  openai_compatible: { model: '', visionModel: '' },
});

const toPublic = (p) => ({
  _id: String(p._id),
  type: p.type,
  label: p.label,
  apiKey: p.apiKeyLast4 ? `••••${p.apiKeyLast4}` : '••••',
  baseUrl: p.baseUrl || '',
  model: p.model,
  visionModel: p.visionModel || '',
  enabled: p.enabled,
  order: p.order,
  dailyCap: p.dailyCap || 0,
  lastTest: p.lastTest || null,
});

const sealKey = (apiKey) => {
  const problem = secretsKeyProblem();
  if (problem) throw new ApiError(503, problem, [], 'NO_SECRETS_KEY');
  return { apiKeyEnc: encryptSecret(apiKey), apiKeyLast4: apiKey.slice(-4) };
};

export const status = () => ({
  enabled: aiDrafts.enabled,
  mock: aiDrafts.mock,
  canStoreKeys: !secretsKeyProblem(),
  secretsKeyProblem: secretsKeyProblem(),
  envGemini: Boolean(gemini.apiKey),
  envGeminiModel: aiDrafts.geminiModel,
  maxImages: aiDrafts.maxImages,
  defaults: DEFAULT_MODELS,
});

export const list = async () =>
  (await AiProvider.find().sort({ order: 1, createdAt: 1 }).lean()).map(toPublic);

const load = async (id) => {
  if (!mongoose.isValidObjectId(id)) throw new ApiError(404, 'Provider not found');
  const p = await AiProvider.findById(id);
  if (!p) throw new ApiError(404, 'Provider not found');
  return p;
};

export const create = async (body) => {
  const { apiKey, ...rest } = body;
  if (rest.type === 'openai_compatible' && !rest.baseUrl)
    throw new ApiError(400, 'A custom provider needs its base URL', [], 'BASE_URL_REQUIRED');
  const last = await AiProvider.findOne().sort({ order: -1 }).select('order').lean();
  const p = await AiProvider.create({ ...rest, ...sealKey(apiKey), order: (last?.order ?? -1) + 1 });
  return toPublic(p.toObject());
};

export const update = async (id, body) => {
  const p = await load(id);
  const { apiKey, ...rest } = body;
  p.set(rest);
  if (apiKey) p.set(sealKey(apiKey));
  if (p.type === 'openai_compatible' && !p.baseUrl)
    throw new ApiError(400, 'A custom provider needs its base URL', [], 'BASE_URL_REQUIRED');
  await p.save();
  return toPublic(p.toObject());
};

export const remove = async (id) => {
  const p = await load(id);
  await p.deleteOne();
  return { deleted: true };
};

/** ids in their new order (first runs first). */
export const reorder = async ({ ids }) => {
  await Promise.all(ids.map((id, i) => AiProvider.updateOne({ _id: id }, { $set: { order: i } })));
  return list();
};

/** A tiny real call, plus the provider's model list when it offers one. */
export const test = async (id, now = new Date()) => {
  const p = await load(id);
  let client;
  try {
    client = clientFor(p.toObject());
  } catch (err) {
    throw new ApiError(503, err.message, [], 'KEY_UNREADABLE');
  }
  let ok = false;
  let message = '';
  try {
    const r = await runChain(
      [{ client, cap: 0 }],
      { prompt: 'Reply with this JSON only: {"ok": true}' },
      { now, retryDelayMs: 500 },
    );
    ok = r.data?.ok === true;
    message = ok ? `Works (${r.model}, ${r.ms} ms)` : 'Answered, but not with the JSON asked for';
  } catch (err) {
    message = (err.attempts?.[err.attempts.length - 1]?.error || err.message).slice(0, 300);
  }
  let models = [];
  try {
    models = (await client.listModels()).slice(0, 300);
  } catch {
    /* not every key may list models */
  }
  p.lastTest = { ok, at: now, message };
  await p.save();
  return { ok, message, models };
};

export const usage = async ({ days = 7 }, now = new Date()) => {
  const from = addDays(dayKey(now), -(days - 1));
  const rows = await AiUsage.find({ day: { $gte: from } }).sort({ day: -1, provider: 1 }).lean();
  return rows.map((r) => ({
    day: r.day,
    provider: r.provider === ENV_GEMINI_ID ? 'env' : r.provider,
    label: r.label,
    calls: r.calls,
    failures: r.failures,
    promptTokens: r.promptTokens,
    outputTokens: r.outputTokens,
    images: r.images,
  }));
};
