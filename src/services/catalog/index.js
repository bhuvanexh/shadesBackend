// Catalogue service (spec §5.2–5.3): search, resolve picks into shared CatalogItems, keep
// userCount exact, and enrich new items with genres/tags/creators.
import mongoose from 'mongoose';
import CatalogItem, { catalogKey } from '../../models/CatalogItem.js';
import UserShade from '../../models/UserShade.js';
import ApiError from '../../utils/ApiError.js';
import redis from '../../config/redis.js';
import { catalog as catalogConfig } from '../../config/env.js';
import { ITEM_KINDS } from '../../constants/shades.js';
import { isProfane } from '../moderation/profanity.js';
import { normalizeText } from './normalize.js';
import * as musicbrainz from './musicbrainz.js';
import * as tmdb from './tmdb.js';
import * as openlibrary from './openlibrary.js';
import * as mockProvider from './mockProvider.js';

export const PROVIDER_FOR_KIND = Object.freeze({
  artist: 'musicbrainz',
  album: 'musicbrainz',
  song: 'musicbrainz',
  film: 'tmdb',
  director: 'tmdb',
  book: 'openlibrary',
  author: 'openlibrary',
});
const ADAPTERS = { musicbrainz, tmdb, openlibrary };
const adapterFor = (kind) =>
  catalogConfig.mock ? mockProvider : ADAPTERS[PROVIDER_FOR_KIND[kind]];

const SEARCH_TTL_SEC = 24 * 60 * 60;
const REF_TTL_SEC = 24 * 60 * 60;
const TEXT_MAX = 120;

const assertKind = (kind) => {
  if (!ITEM_KINDS.includes(kind)) throw new ApiError(400, 'Unknown item kind', [], 'INVALID_KIND');
};

// What the client sees for a search hit or a list entry. Never includes internal fields.
export const toPublicItem = (item) => ({
  ...(item._id && { id: String(item._id) }),
  kind: item.kind,
  provider: item.provider,
  providerId: item.providerId,
  title: item.title,
  subtitle: item.subtitle || '',
  year: item.year ?? null,
  thumbUrl: item.thumbUrl || null,
  verified: item.verified !== false,
  ...(item.userCount !== undefined && { userCount: item.userCount }),
});

const refKey = (provider, kind, id) => `catalog:ref:${provider}:${kind}:${id}`;

/**
 * Search one kind. Items Shades users already picked come first (MusicBrainz has no popularity
 * signal), then provider results. Results are cached 24 h and each hit is remembered so a later
 * save can resolve it without trusting anything the browser sends back.
 */
export const searchCatalog = async (kind, rawQuery) => {
  assertKind(kind);
  const q = String(rawQuery ?? '')
    .trim()
    .slice(0, 100);
  if (normalizeText(q).length < 2) return [];
  const cacheKey = `catalog:search:${catalogConfig.mock ? 'mock' : 'live'}:${kind}:${normalizeText(q)}`;

  const needle = normalizeText(q);
  const known = await CatalogItem.find({ kind, verified: true, userCount: { $gt: 0 } })
    .sort({ userCount: -1 })
    .limit(200)
    .lean();
  const local = known
    .filter((item) =>
      normalizeText(`${item.title} ${item.creatorNames.join(' ')}`).includes(needle),
    )
    .slice(0, 3);

  let providerHits;
  const cached = await redis.get(cacheKey);
  if (cached) providerHits = JSON.parse(cached);
  else {
    try {
      providerHits = await adapterFor(kind).search(kind, q);
    } catch (err) {
      // Provider busy or down: still offer what Shades users already picked.
      if (local.length) return local.map(toPublicItem);
      throw err;
    }
    await redis.set(cacheKey, JSON.stringify(providerHits), 'EX', SEARCH_TTL_SEC);
    await Promise.all(
      providerHits.map((hit) =>
        redis.set(
          refKey(hit.provider, kind, hit.providerId),
          JSON.stringify(hit),
          'EX',
          REF_TTL_SEC,
        ),
      ),
    );
  }

  const seen = new Set(local.map((i) => i.key));
  const merged = [
    ...local,
    ...providerHits.filter((hit) => !seen.has(catalogKey(hit.provider, kind, hit.providerId))),
  ];
  return merged.slice(0, 8).map(toPublicItem);
};

const createFromHit = async (hit) => {
  const key = catalogKey(hit.provider, hit.kind, hit.providerId);
  // Many recordings, one song: reuse the song another user already picked (same title + artist).
  if (hit.kind === 'song' && hit.matchKey) {
    const same = await CatalogItem.findOne({ kind: 'song', matchKey: hit.matchKey });
    if (same) return same;
  }
  return CatalogItem.findOneAndUpdate(
    { key },
    {
      $setOnInsert: {
        key,
        kind: hit.kind,
        provider: hit.provider,
        providerId: hit.providerId,
        title: String(hit.title).slice(0, 200),
        subtitle: String(hit.subtitle || '').slice(0, 200),
        year: hit.year ?? null,
        language: hit.language || null,
        genres: hit.genres || [],
        tags: hit.tags || [],
        creatorIds: hit.creatorIds || [],
        creatorNames: hit.creatorNames || [],
        thumbUrl: hit.thumbUrl || null,
        matchKey: hit.matchKey || null,
        verified: true,
      },
    },
    { upsert: true, new: true },
  );
};

/**
 * Turn one list entry from the client into a CatalogItem.
 * entry: { provider, providerId } for a catalogue pick, or { text } for "Add as text".
 */
export const resolveEntry = async (kind, entry) => {
  assertKind(kind);
  if (entry && typeof entry.text === 'string') {
    const title = entry.text.trim().replace(/\s+/g, ' ').slice(0, TEXT_MAX);
    const norm = normalizeText(title);
    if (norm.length < 1)
      throw new ApiError(400, 'Type a name to add it as text', [], 'INVALID_TEXT_ITEM');
    if (isProfane(title))
      throw new ApiError(400, 'Please add something else', [], 'PROFANE_TEXT_ITEM');
    const key = catalogKey('text', kind, norm);
    return CatalogItem.findOneAndUpdate(
      { key },
      {
        $setOnInsert: {
          key,
          kind,
          provider: 'text',
          providerId: norm,
          title,
          verified: false,
          enrichedAt: new Date(),
        },
      },
      { upsert: true, new: true },
    );
  }

  const provider = entry?.provider;
  const providerId = String(entry?.providerId ?? '');
  if (provider !== PROVIDER_FOR_KIND[kind] || !providerId || providerId.length > 200) {
    throw new ApiError(400, 'That item can’t be added here', [], 'INVALID_ITEM');
  }
  const existing = await CatalogItem.findOne({ key: catalogKey(provider, kind, providerId) });
  if (existing) return existing;

  // Prefer the remembered search hit; otherwise look the id up at the provider. Either way the
  // title comes from the provider, never from the request.
  const cached = await redis.get(refKey(provider, kind, providerId));
  const hit = cached ? JSON.parse(cached) : await adapterFor(kind).lookup(kind, providerId);
  if (!hit || hit.kind !== kind)
    throw new ApiError(400, 'That item wasn’t found', [], 'ITEM_NOT_FOUND');
  return createFromHit(hit);
};

/**
 * Recount how many users list each item, from UserShade itself. Idempotent and exact even after
 * races or partial failures, without needing Mongo transactions (spec §5.3).
 */
export const recountItems = async (itemIds) => {
  const ids = [...new Set((itemIds || []).map(String))];
  if (!ids.length) return;
  const counts = await UserShade.aggregate([
    { $match: { itemIds: { $in: ids.map((id) => new mongoose.Types.ObjectId(id)) } } },
    { $unwind: '$itemIds' },
    { $group: { _id: '$itemIds', n: { $sum: 1 } } },
  ]);
  const byId = new Map(counts.map((c) => [String(c._id), c.n]));
  await CatalogItem.bulkWrite(
    ids.map((id) => ({
      updateOne: { filter: { _id: id }, update: { $set: { userCount: byId.get(id) || 0 } } },
    })),
  );
};

/**
 * Fill genres/tags, year, language and creators for items that came from a search (search
 * results don't carry them all). Failures are logged and retried on the next save.
 */
export const enrichItems = async (itemIds) => {
  const items = await CatalogItem.find({
    _id: { $in: itemIds },
    enrichedAt: null,
    provider: { $ne: 'text' },
  });
  let enriched = 0;
  for (const item of items) {
    try {
      const full = await adapterFor(item.kind).lookup(item.kind, item.providerId);
      const update = { enrichedAt: new Date() };
      if (full) {
        for (const field of ['genres', 'tags', 'creatorIds', 'creatorNames']) {
          if (full[field]?.length) update[field] = full[field];
        }
        if (full.year) update.year = full.year;
        if (full.language) update.language = full.language;
        if (full.matchKey && !item.matchKey) update.matchKey = full.matchKey;
      }
      await CatalogItem.updateOne({ _id: item._id }, { $set: update });
      enriched += 1;
    } catch (err) {
      console.warn(`[catalog] enrichment failed for ${item.key}: ${err.message}`);
    }
  }
  return enriched;
};
