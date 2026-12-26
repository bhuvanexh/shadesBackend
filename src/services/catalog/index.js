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
import { cleanTitle, normalizeText, typedKey } from './normalize.js';
import { derivedFields } from './derived.js';
import { isAppleCover, isSlowCover } from './covers.js';
import { objectFor } from '../room/objects.js';
import { starterFor } from '../room/starters.js';
import { MUSIC_KINDS, popularItems, searchLocal } from './search.js';
import * as musicbrainz from './musicbrainz.js';
import * as itunes from './itunes.js';
import * as itunesMock from './itunesMock.js';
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

// Music can also be picked from Apple's catalogue (Phase 12b): the browser searches it, the
// server looks picks up. Everything else has one provider per kind.
const MUSIC_PROVIDERS = new Set(['musicbrainz', 'itunes']);
export const providerAllowed = (kind, provider) =>
  MUSIC_KINDS.has(kind) ? MUSIC_PROVIDERS.has(provider) : provider === PROVIDER_FOR_KIND[kind];
export const adapterForProvider = (kind, provider) => {
  if (provider === 'itunes') return catalogConfig.mock ? itunesMock : itunes;
  return adapterFor(kind);
};

const SEARCH_TTL_SEC = 24 * 60 * 60;
const REF_TTL_SEC = 24 * 60 * 60;
const TEXT_MAX = 120;

const assertKind = (kind) => {
  if (!ITEM_KINDS.includes(kind)) throw new ApiError(400, 'Unknown item kind', [], 'INVALID_KIND');
};

const withObject = (item) => {
  const object = objectFor(item);
  return object ? { object } : {};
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
  thumbUrl: item.thumbUrl || starterFor(item)?.thumbUrl || null,
  verified: item.verified !== false,
  ...(item.userCount !== undefined && { userCount: item.userCount }),
  // On Apple's India most-played chart now (the picker ranks these higher).
  ...(item.chartRank && { charted: true }),
  // What it brings into its owner's 3D room (Phase 55).
  ...withObject(item),
});

const refKey = (provider, kind, id) => `catalog:ref:${provider}:${kind}:${id}`;

/** Live provider search, cached 24 h; each hit is remembered so a later save can resolve it. */
export const liveSearch = async (kind, q) => {
  const cacheKey = `catalog:search:${catalogConfig.mock ? 'mock' : 'live'}:${kind}:${normalizeText(q)}`;
  const cached = await redis.get(cacheKey);
  if (cached) return JSON.parse(cached);
  const hits = await adapterFor(kind).search(kind, q);
  await redis.set(cacheKey, JSON.stringify(hits), 'EX', SEARCH_TTL_SEC);
  await Promise.all(
    hits.map((hit) =>
      redis.set(refKey(hit.provider, kind, hit.providerId), JSON.stringify(hit), 'EX', REF_TTL_SEC),
    ),
  );
  return hits;
};

// Music: the local index answers; MusicBrainz fills in only when it finds fewer than this.
export const LIVE_FALLBACK_BELOW = 3;
// Past this the live fallback gives up quietly (the request keeps going and fills the cache).
export const LIVE_TIMEOUT_MS = 2500;
const RESULT_LIMIT = 8;

const quietly = (promise, ms) =>
  Promise.race([
    promise.catch(() => []),
    new Promise((resolve) => {
      setTimeout(() => resolve([]), ms).unref?.();
    }),
  ]);

const sameAs = (local) => {
  const keys = new Set(local.map((i) => catalogKey(i.provider, i.kind, i.providerId)));
  const songs = new Set(local.map((i) => i.matchKey).filter(Boolean));
  return (hit) =>
    keys.has(catalogKey(hit.provider, hit.kind, hit.providerId)) ||
    (hit.matchKey && songs.has(hit.matchKey));
};

/**
 * Search one kind (spec §5.5).
 * - source 'local': the local index only, instant (the picker calls this on every keystroke).
 * - source 'live':  the provider only, silent on failure or after 2.5 s ([]).
 * - default (music): local, plus live below it only when local finds fewer than 3; live
 *   failures are silent.
 * - default (film, books): picked items first (up to 3), then the provider, as before; a provider
 *   failure with nothing local is an error the picker turns into "Add as text".
 */
export const searchCatalog = async (kind, rawQuery, { source } = {}) => {
  assertKind(kind);
  const q = String(rawQuery ?? '')
    .trim()
    .slice(0, 100);
  if (normalizeText(q).length < 2) return [];

  const local = source === 'live' ? [] : await searchLocal(kind, q, { limit: RESULT_LIMIT });
  if (source === 'local') return local.map(toPublicItem);
  if (source === 'live') {
    const hits = await quietly(liveSearch(kind, q), LIVE_TIMEOUT_MS);
    const known = sameAs(await searchLocal(kind, q, { limit: RESULT_LIMIT }));
    return hits
      .filter((hit) => !known(hit))
      .slice(0, RESULT_LIMIT)
      .map(toPublicItem);
  }

  if (MUSIC_KINDS.has(kind)) {
    if (local.length >= LIVE_FALLBACK_BELOW) return local.map(toPublicItem);
    const hits = await quietly(liveSearch(kind, q), LIVE_TIMEOUT_MS);
    const known = sameAs(local);
    return [...local, ...hits.filter((hit) => !known(hit))]
      .slice(0, RESULT_LIMIT)
      .map(toPublicItem);
  }

  const picked = local.filter((item) => item.userCount > 0).slice(0, 3);
  let hits;
  try {
    hits = await liveSearch(kind, q);
  } catch (err) {
    // Provider busy or down: still offer what Shades users already picked.
    if (picked.length) return picked.map(toPublicItem);
    throw err;
  }
  const known = sameAs(picked);
  return [...picked, ...hits.filter((hit) => !known(hit))].slice(0, RESULT_LIMIT).map(toPublicItem);
};

/** "Popular on Shades" for one kind (before the person types). */
export const popularCatalog = async (kind) => {
  assertKind(kind);
  return (await popularItems(kind, { limit: RESULT_LIMIT })).map(toPublicItem);
};

/** Every field a new CatalogItem gets from a provider hit (picks, imports, admin adds). */
export const fieldsFromHit = (hit, { source = 'pick' } = {}) => {
  const title = String(hit.title).slice(0, 200);
  const popularity = Math.max(0, hit.popularity || 0);
  return {
    key: catalogKey(hit.provider, hit.kind, hit.providerId),
    kind: hit.kind,
    provider: hit.provider,
    providerId: hit.providerId,
    title,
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
    source,
    popularity,
    popularityAt: hit.popularity != null ? new Date() : null,
    ...derivedFields({ ...hit, title, popularity, boost: 0, aliases: [] }),
  };
};

/**
 * The same song, album or artist already in the catalogue under another provider (an Apple pick
 * of a song someone picked from MusicBrainz, or the index has): same cleaned title and same main
 * artist name. Picks of one song must be one item, or matching and rarity break.
 */
export const sameItemElsewhere = async (hit) => {
  const clean = cleanTitle(hit.kind, hit.title);
  if (!clean) return null;
  const candidates = await CatalogItem.find({
    kind: hit.kind,
    cleanTitle: clean,
    verified: true,
    mergedInto: null,
    provider: { $ne: hit.provider },
  })
    .sort({ userCount: -1, popularity: -1 })
    .limit(20);
  if (hit.kind === 'artist') return candidates[0] || null;
  const artist = normalizeText(hit.creatorNames?.[0] || '');
  if (!artist) return null;
  return candidates.find((c) => normalizeText(c.creatorNames?.[0] || '') === artist) || null;
};

export const createFromHit = async (hit, { source = 'pick' } = {}) => {
  if (hit.provider === 'itunes') {
    const same = await sameItemElsewhere(hit);
    if (same) return same;
  }
  // A MusicBrainz album or song whose cover is missing or slow (Cover Art Archive takes ~3 s,
  // Apple ~60 ms) takes Apple's cover when Apple's catalogue already has the same one.
  if (
    hit.provider === 'musicbrainz' &&
    (hit.kind === 'album' || hit.kind === 'song') &&
    (!hit.thumbUrl || isSlowCover(hit.thumbUrl))
  ) {
    const twin = await sameItemElsewhere(hit);
    if (twin?.provider === 'itunes' && isAppleCover(twin.thumbUrl)) {
      hit = { ...hit, thumbUrl: twin.thumbUrl };
    }
  }
  // Many recordings, one song: reuse the song another user already picked (same title + artist).
  if (hit.kind === 'song' && hit.matchKey) {
    const same = await CatalogItem.findOne({
      kind: 'song',
      matchKey: hit.matchKey,
      verified: true,
    });
    if (same) return same;
  }
  const fields = fieldsFromHit(hit, { source });
  return CatalogItem.findOneAndUpdate(
    { key: fields.key },
    { $setOnInsert: fields },
    { upsert: true, new: true },
  );
};

/**
 * A typed ("Add as text") item: the same text always gives the same item (typedKey). Text that
 * reconcile already merged, or that is an alias of a verified item, resolves to that item.
 */
export const resolveTyped = async (kind, title) => {
  const providerId = typedKey(kind, title).slice(0, 200);
  const key = catalogKey('text', kind, providerId);
  const typed = await CatalogItem.findOne({ key });
  if (typed?.mergedInto) {
    const target = await CatalogItem.findById(typed.mergedInto);
    if (target) return target;
  }
  if (!typed) {
    const known = await CatalogItem.findOne({ kind, verified: true, aliases: providerId });
    if (known) return known;
  }
  if (typed) return typed;
  return CatalogItem.findOneAndUpdate(
    { key },
    {
      $setOnInsert: {
        key,
        kind,
        provider: 'text',
        providerId,
        title,
        verified: false,
        enrichedAt: new Date(),
        ...derivedFields({ kind, provider: 'text', title }),
      },
    },
    { upsert: true, new: true },
  );
};

/**
 * Turn one list entry from the client into a CatalogItem.
 * entry: { provider, providerId } for a catalogue pick, or { text } for "Add as text".
 */
/**
 * One Apple call for all the songs, albums and artists in a save (each call waits its turn, so one per
 * song made a new room wait many seconds). What it finds is remembered for resolveEntry.
 */
export const rememberApplePicks = async (picks) => {
  const missing = [];
  for (const { kind, entry } of picks) {
    if (entry?.provider !== 'itunes' || !MUSIC_KINDS.has(kind)) continue;
    const id = String(entry.providerId ?? '');
    const known =
      (await CatalogItem.exists({ key: catalogKey('itunes', kind, id) })) ||
      (await redis.exists(refKey('itunes', kind, id)));
    if (!known) missing.push(id);
  }
  if (missing.length < 2) return;
  const found = await adapterForProvider('song', 'itunes').lookupMany(missing);
  await Promise.all(
    [...found.values()].map((hit) =>
      redis.set(refKey('itunes', hit.kind, hit.providerId), JSON.stringify(hit), 'EX', REF_TTL_SEC),
    ),
  );
};

export const resolveEntry = async (kind, entry) => {
  assertKind(kind);
  if (entry && typeof entry.text === 'string') {
    const title = entry.text.trim().replace(/\s+/g, ' ').slice(0, TEXT_MAX);
    if (normalizeText(title).length < 1)
      throw new ApiError(400, 'Type a name to add it as text', [], 'INVALID_TEXT_ITEM');
    if (isProfane(title))
      throw new ApiError(400, 'Please add something else', [], 'PROFANE_TEXT_ITEM');
    return resolveTyped(kind, title);
  }

  const provider = entry?.provider;
  const providerId = String(entry?.providerId ?? '');
  if (!providerAllowed(kind, provider) || !providerId || providerId.length > 200) {
    throw new ApiError(400, 'That item can’t be added here', [], 'INVALID_ITEM');
  }
  const existing = await CatalogItem.findOne({ key: catalogKey(provider, kind, providerId) });
  if (existing) return existing;

  // Prefer the remembered search hit; otherwise look the id up at the provider. Either way the
  // title comes from the provider, never from the request.
  const cached = await redis.get(refKey(provider, kind, providerId));
  const hit = cached
    ? JSON.parse(cached)
    : await adapterForProvider(kind, provider).lookup(kind, providerId);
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
    // Apple picks arrive complete from the lookup; nothing to enrich.
    provider: { $nin: ['text', 'itunes'] },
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
        // New artist names are new search words.
        if (update.creatorNames) {
          update.searchKeys = derivedFields({
            ...item.toObject(),
            creatorNames: update.creatorNames,
          }).searchKeys;
        }
      }
      await CatalogItem.updateOne({ _id: item._id }, { $set: update });
      enriched += 1;
    } catch (err) {
      console.warn(`[catalog] enrichment failed for ${item.key}: ${err.message}`);
    }
  }
  return enriched;
};
