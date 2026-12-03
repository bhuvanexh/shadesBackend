import { AiCallError } from '../errors.js';

// Any service with an OpenAI-style chat completions API: Groq, OpenRouter, or a custom base URL.
// Images go as data: URLs. JSON is asked for with response_format; a model that refuses that
// option is asked again without it (the prompt still demands JSON only).

export const BASE_URLS = Object.freeze({
  groq: 'https://api.groq.com/openai/v1',
  openrouter: 'https://openrouter.ai/api/v1',
});

const post = async (url, apiKey, body, timeoutMs) => {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: ctrl.signal,
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok || json.error) {
      const msg = json?.error?.message || json?.message || `HTTP ${res.status}`;
      throw new AiCallError(String(msg).slice(0, 300), res.ok ? json?.error?.code || 500 : res.status);
    }
    return json;
  } catch (err) {
    if (err instanceof AiCallError) throw err;
    throw new AiCallError(err?.name === 'AbortError' ? 'timed out' : String(err?.message || err), 504);
  } finally {
    clearTimeout(timer);
  }
};

export const openAiCompatibleClient = ({
  id,
  type,
  label,
  apiKey,
  baseUrl,
  model,
  visionModel,
}) => {
  const base = (baseUrl || BASE_URLS[type] || '').replace(/\/+$/, '');
  return {
    id,
    label,
    type,
    modelFor: (hasImages) => (hasImages && visionModel) || model,
    async generate({ prompt, images = [], timeoutMs = 60_000 }) {
      if (!base) throw new AiCallError('No base URL set for this provider', 400);
      const name = this.modelFor(images.length > 0);
      const content = images.length
        ? [
            { type: 'text', text: prompt },
            ...images.map((i) => ({
              type: 'image_url',
              image_url: { url: `data:${i.mimeType};base64,${i.base64}` },
            })),
          ]
        : prompt;
      const body = {
        model: name,
        temperature: 0,
        messages: [{ role: 'user', content }],
        response_format: { type: 'json_object' },
      };
      let json;
      try {
        json = await post(`${base}/chat/completions`, apiKey, body, timeoutMs);
      } catch (err) {
        if (err.status !== 400 || !/response_format|json/i.test(err.message)) throw err;
        delete body.response_format;
        json = await post(`${base}/chat/completions`, apiKey, body, timeoutMs);
      }
      const text = json.choices?.[0]?.message?.content;
      if (!text) throw new AiCallError('The provider returned no text', 502);
      return {
        text: Array.isArray(text) ? text.map((t) => t.text || '').join('') : text,
        model: json.model || name,
        promptTokens: json.usage?.prompt_tokens || 0,
        outputTokens: json.usage?.completion_tokens || 0,
      };
    },
    async listModels() {
      if (!base) throw new AiCallError('No base URL set for this provider', 400);
      const res = await fetch(`${base}/models`, { headers: { Authorization: `Bearer ${apiKey}` } });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new AiCallError(body?.error?.message || `HTTP ${res.status}`, res.status);
      return (body.data || []).map((m) => m.id).filter(Boolean);
    },
  };
};
