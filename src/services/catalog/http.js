// Shared HTTP plumbing for catalogue providers: an identifying User-Agent and per-provider pacing.
import axios from 'axios';
import ApiError from '../../utils/ApiError.js';
import { catalog } from '../../config/env.js';

let warned = false;
export const userAgent = () => {
  if (!catalog.contact && !warned) {
    warned = true;
    console.warn('[catalog] CATALOG_CONTACT is not set; MusicBrainz/Open Library may throttle us.');
  }
  return `Shades/0.3 ( ${catalog.contact || 'contact not configured'} )`;
};

/**
 * Serialise calls to one provider at most once every `minIntervalMs`. When more than `maxQueue`
 * calls are waiting, fail fast with 503 CATALOG_BUSY so the UI can offer "Add as text" instead of
 * hanging.
 */
export const createPacer = ({ name, minIntervalMs, maxQueue = 20 }) => {
  let nextAt = 0;
  let waiting = 0;
  return async (fn) => {
    if (waiting >= maxQueue) {
      throw new ApiError(503, `${name} search is busy. Try again in a moment.`, [], 'CATALOG_BUSY');
    }
    waiting += 1;
    try {
      const now = Date.now();
      const at = Math.max(now, nextAt);
      nextAt = at + minIntervalMs;
      if (at > now) await new Promise((resolve) => setTimeout(resolve, at - now));
      return await fn();
    } finally {
      waiting -= 1;
    }
  };
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * GET JSON with a timeout and our User-Agent. A 429/503 (provider throttling, which MusicBrainz
 * also returns transiently) is retried once after a short wait. Failures become 502/503 ApiErrors.
 */
export const getJson = async (provider, url, { params, headers } = {}, attempt = 0) => {
  try {
    const { data } = await axios.get(url, {
      params,
      timeout: 8000,
      headers: { 'User-Agent': userAgent(), Accept: 'application/json', ...headers },
    });
    return data;
  } catch (err) {
    const status = err?.response?.status;
    if (status === 404) return null;
    const transient = ['ECONNRESET', 'ECONNABORTED', 'ETIMEDOUT', 'EAI_AGAIN'].includes(err?.code);
    if ((status === 429 || status === 503 || transient) && attempt === 0) {
      await sleep(2500);
      return getJson(provider, url, { params, headers }, 1);
    }
    if (status === 429 || status === 503) {
      throw new ApiError(503, `${provider} is busy. Try again in a moment.`, [], 'CATALOG_BUSY');
    }
    console.warn(`[catalog:${provider}] ${status || err.code || 'error'} for ${url}`);
    throw new ApiError(
      502,
      `${provider} search isn’t available right now.`,
      [],
      'CATALOG_UNAVAILABLE',
    );
  }
};
