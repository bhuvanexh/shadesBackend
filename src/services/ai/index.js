import AiProvider from '../../models/AiProvider.js';
import AiUsage from '../../models/AiUsage.js';
import { aiDrafts, gemini } from '../../config/env.js';
import { dayKey } from '../events/time.js';
import { decryptSecret } from '../secrets/crypto.js';
import { AiCallError, isRetryable } from './errors.js';
import { geminiClient } from './providers/gemini.js';
import { openAiCompatibleClient } from './providers/openaiCompatible.js';
import { mockClient } from './providers/mock.js';

// AI provider chain (Phase 31). The admin's providers run in their order; when one fails (rate
// limit, outage, bad key, unreadable answer) the next one gets the same request. GEMINI_API_KEY from
// the environment runs last when it's set. Every call is counted per provider per IST day.

export const ENV_GEMINI_ID = 'env:gemini';

/** Build the client for one AiProvider row (decrypting its key). */
export const clientFor = (row) => {
  const common = {
    id: String(row._id),
    label: row.label,
    type: row.type,
    apiKey: decryptSecret(row.apiKeyEnc),
    model: row.model,
    visionModel: row.visionModel || '',
    baseUrl: row.baseUrl || '',
  };
  return row.type === 'gemini' ? geminiClient(common) : openAiCompatibleClient(common);
};

const envGemini = () =>
  gemini.apiKey
    ? geminiClient({
        id: ENV_GEMINI_ID,
        label: 'Gemini (server .env)',
        apiKey: gemini.apiKey,
        model: aiDrafts.geminiModel,
      })
    : null;

/** The clients to try, in order, each with its daily cap. */
export const loadChain = async () => {
  if (aiDrafts.mock) return [{ client: mockClient(), cap: 0 }];
  const rows = await AiProvider.find({ enabled: true }).sort({ order: 1, createdAt: 1 }).lean();
  const chain = [];
  for (const row of rows) {
    try {
      chain.push({ client: clientFor(row), cap: row.dailyCap || 0 });
    } catch (err) {
      console.warn(`[ai] skipping provider "${row.label}": ${err.message}`);
    }
  }
  const env = envGemini();
  if (env) chain.push({ client: env, cap: 0 });
  return chain;
};

const bump = async (client, inc, now = new Date()) => {
  try {
    await AiUsage.updateOne(
      { day: dayKey(now), provider: client.id },
      { $inc: inc, $set: { label: client.label } },
      { upsert: true },
    );
  } catch (err) {
    console.warn(`[ai] usage not recorded: ${err.message}`);
  }
};

const callsToday = async (client, now = new Date()) =>
  (await AiUsage.findOne({ day: dayKey(now), provider: client.id }).lean())?.calls || 0;

/** The first JSON object in a model's answer (tolerates code fences and stray text). */
export const parseJson = (text) => {
  const raw = String(text || '').trim().replace(/^```(?:json)?\s*|\s*```$/g, '');
  try {
    return JSON.parse(raw);
  } catch {
    const start = raw.search(/[[{]/);
    const end = Math.max(raw.lastIndexOf('}'), raw.lastIndexOf(']'));
    if (start >= 0 && end > start) return JSON.parse(raw.slice(start, end + 1));
    throw new Error('not JSON');
  }
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Try `chain` in order until one returns readable JSON.
 * → { data, provider, providerId, model, promptTokens, outputTokens, ms, attempts }
 * Throws AiCallError (with .attempts) when every provider failed. `retryDelayMs` is for tests.
 */
export const runChain = async (
  chain,
  request,
  { now = new Date(), retryDelayMs = 2000, record = true, validate = null } = {},
) => {
  const attempts = [];
  if (!chain.length)
    throw Object.assign(
      new AiCallError('No AI provider is set up. Add one in Admin → AI (or set GEMINI_API_KEY).', 503),
      { attempts },
    );
  for (const { client, cap } of chain) {
    const model = client.modelFor((request.images || []).length > 0);
    if (cap && (await callsToday(client, now)) >= cap) {
      attempts.push({ provider: client.label, model, error: `daily cap of ${cap} reached` });
      continue;
    }
    for (let tryNo = 0; tryNo < 2; tryNo += 1) {
      const t0 = Date.now();
      try {
        const out = await client.generate(request);
        const data = parseJson(out.text);
        if (validate) validate(data);
        if (record)
          await bump(client, {
            calls: 1,
            promptTokens: out.promptTokens,
            outputTokens: out.outputTokens,
            images: (request.images || []).length,
          }, now);
        return {
          data,
          provider: client.label,
          providerId: client.id,
          model: out.model || model,
          promptTokens: out.promptTokens,
          outputTokens: out.outputTokens,
          ms: Date.now() - t0,
          attempts,
        };
      } catch (err) {
        if (record) await bump(client, { calls: 1, failures: 1 }, now);
        const message =
          err instanceof AiCallError ? err.message : `unreadable answer (${err.message})`;
        attempts.push({ provider: client.label, model, error: message.slice(0, 300) });
        // One retry on the same provider for a passing outage; anything else moves on.
        if (tryNo === 0 && isRetryable(err)) {
          await sleep(retryDelayMs);
          continue;
        }
        break;
      }
    }
  }
  const summary = attempts.map((a) => `${a.provider}: ${a.error}`).join(' · ');
  throw Object.assign(new AiCallError(`Every AI provider failed. ${summary}`, 502), { attempts });
};

/** Run a request through the configured chain. */
export const runAi = async (request, options) => runChain(await loadChain(), request, options);
