import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import UserShade from '../../models/UserShade.js';
import CatalogItem from '../../models/CatalogItem.js';
import redis from '../../config/redis.js';
import { gemini } from '../../config/env.js';

// Archetypes for shade cards (spec §11.1). A fixed list (archetypes.json, DRAFT, owner rewrites).
// Gemini picks one id given the items and tags, as strict JSON constrained to the list's ids; the
// pick is cached per shade version. A rule-based pick (tag overlap) is used when Gemini is off,
// fails, is slow, or returns anything else. Film shades are rule-based only: TMDb reserves AI uses
// of its data (DECISIONS, Phase 6). Nothing about the person is ever sent, only items.

const { archetypes: ALL } = JSON.parse(
  readFileSync(new URL('../../constants/archetypes.json', import.meta.url), 'utf8'),
);
export const ARCHETYPES = ALL;
export const archetypesFor = (shade) => ALL.filter((a) => a.shade === shade);
export const archetypeById = (id) => ALL.find((a) => a.id === id) || null;

export const AI_SHADES = new Set(['music', 'books']);
const AI_PROVIDERS = new Set(['musicbrainz', 'openlibrary', 'text']);
const CACHE_TTL = 30 * 24 * 60 * 60;
const GEMINI_TIMEOUT_MS = 8000;
const MODEL = process.env.GEMINI_TEXT_MODEL || 'gemini-3.5-flash-lite';
const cacheKey = (userId, shade, version) => `archetype:v1:${userId}:${shade}:${version}`;

const lower = (s) => String(s).trim().toLowerCase();

/**
 * Pure rule-based pick: the archetype whose signal tags best overlap the items' genres/tags (a tag
 * matches when either contains the other, e.g. "indie" ~ "indie folk"). Ties break by a hash of
 * the item ids, so the same shade always gets the same answer. No tags at all → the shade's
 * catch-all (the archetype with no tags).
 */
export const rulePick = (shade, items) => {
  const candidates = archetypesFor(shade);
  const itemTags = items.flatMap((i) => [...(i.genres || []), ...(i.tags || [])].map(lower));
  const score = (a) =>
    a.tags.reduce(
      (s, t) => s + itemTags.filter((it) => it.includes(lower(t)) || lower(t).includes(it)).length,
      0,
    );
  const seed = createHash('sha256')
    .update(items.map((i) => String(i._id)).join(','))
    .digest();
  const ranked = candidates
    .map((a, i) => ({ a, s: score(a), tie: seed[i % seed.length] }))
    .sort((x, y) => y.s - x.s || y.tie - x.tie);
  if (!ranked.length) return null;
  if (ranked[0].s === 0) return candidates.find((a) => !a.tags.length) || ranked[0].a;
  return ranked[0].a;
};

/** Gemini structured output: one id from the shade's list, or null on any problem. */
export const geminiPick = async (shade, items, { fetchImpl = fetch } = {}) => {
  if (!gemini.apiKey || !AI_SHADES.has(shade)) return null;
  const safe = items.filter((i) => AI_PROVIDERS.has(i.provider));
  if (!safe.length) return null;
  const options = archetypesFor(shade);
  const listing = options.map((a) => `- ${a.id}: ${a.name} — ${a.line}`).join('\n');
  const picks = safe
    .map((i) => {
      const tags = [...(i.genres || []), ...(i.tags || [])].slice(0, 6).join(', ');
      return `- ${i.kind}: ${i.title}${i.subtitle ? ` (${i.subtitle})` : ''}${tags ? ` [${tags}]` : ''}`;
    })
    .join('\n');
  const input = `Pick the single archetype that best fits this ${shade} taste. Judge only the taste.\n\nTaste:\n${picks}\n\nArchetypes:\n${listing}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), GEMINI_TIMEOUT_MS);
  try {
    const res = await fetchImpl('https://generativelanguage.googleapis.com/v1beta/interactions', {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': gemini.apiKey,
        'Api-Revision': '2026-05-20',
      },
      body: JSON.stringify({
        model: MODEL,
        input,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: { id: { type: 'string', enum: options.map((a) => a.id) } },
            required: ['id'],
          },
        },
      }),
    });
    if (!res.ok) return null;
    const body = await res.json();
    const text = (body.steps || [])
      .filter((s) => s.type === 'model_output')
      .flatMap((s) => s.content || [])
      .map((c) => c.text || '')
      .join('');
    const id = JSON.parse(text)?.id;
    const picked = archetypeById(id);
    return picked?.shade === shade ? picked : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
};

const loadShade = async (userId, shade) => {
  const doc = await UserShade.findOne({ userId, shade, 'itemIds.0': { $exists: true } })
    .select('itemIds version')
    .lean();
  if (!doc) return null;
  const items = await CatalogItem.find({ _id: { $in: doc.itemIds } })
    .select('kind provider title subtitle genres tags')
    .lean();
  return { version: doc.version, items };
};

/**
 * Compute and cache the archetype for one shade (Gemini first where allowed, then rules).
 * Called in the background after a shade is saved. → { archetype, source }
 */
export const refreshArchetype = async (userId, shade, opts = {}) => {
  const loaded = await loadShade(userId, shade);
  if (!loaded) return null;
  const ai = await geminiPick(shade, loaded.items, opts);
  const archetype = ai || rulePick(shade, loaded.items);
  const result = { id: archetype.id, source: ai ? 'ai' : 'rules' };
  try {
    await redis.set(
      cacheKey(userId, shade, loaded.version),
      JSON.stringify(result),
      'EX',
      CACHE_TTL,
    );
  } catch {
    /* non-fatal */
  }
  return { archetype, source: result.source };
};

/**
 * For rendering: the cached pick if there is one, otherwise the rule-based pick right away (and a
 * background refresh, so the next render has the AI pick). Never waits for Gemini.
 */
export const archetypeFor = async (userId, shade) => {
  const loaded = await loadShade(userId, shade);
  if (!loaded) return null;
  try {
    const raw = await redis.get(cacheKey(userId, shade, loaded.version));
    if (raw) {
      const { id, source } = JSON.parse(raw);
      const archetype = archetypeById(id);
      if (archetype) return { archetype, source };
    }
  } catch {
    /* fall through to rules */
  }
  if (AI_SHADES.has(shade) && gemini.apiKey) {
    refreshArchetype(userId, shade).catch(() => {});
  }
  return { archetype: rulePick(shade, loaded.items), source: 'rules' };
};
