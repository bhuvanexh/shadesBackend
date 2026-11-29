// Admin "add by name" (Phase 12d): search every source for a name, show what is already in the
// database, then add the chosen result with what belongs to it. Items an admin adds are lifted a
// notch in ranking (they are expected to be popular): boost ADMIN_BOOST, never lowered.
import CatalogItem, { catalogKey } from '../../models/CatalogItem.js';
import ApiError from '../../utils/ApiError.js';
import { catalog as catalogConfig } from '../../config/env.js';
import { rankScore } from './derived.js';
import { normalizeText } from './normalize.js';
import { MUSIC_KINDS } from './search.js';
import { addAppleItem } from './core.js';
import { upgradeTwinCovers } from './coverUpgrade.js';
import { addToIndex, clearListCaches } from './freshness.js';
import {
  adapterForProvider,
  createFromHit,
  liveSearch,
  providerAllowed,
  sameItemElsewhere,
} from './index.js';
import * as itunesReal from './itunes.js';
import * as itunesMock from './itunesMock.js';

const apple = () => (catalogConfig.mock ? itunesMock : itunesReal);

/** One notch (×10 in ranking): "slightly higher", not a pin to the top. */
export const ADMIN_BOOST = 1;
export const TIERS = ['focus', 'standard', 'limited'];
const PERSON_KIND = { tmdb: 'director', openlibrary: 'author' };
const FIELDS = '_id key kind title boost popularity chartRank verified creatorIds';

/** The same song or album under two providers: same title and first artist. */
const thingKey = (hit) =>
  `${hit.kind}|${normalizeText(hit.title)}|${
    hit.kind === 'artist' ? '' : normalizeText(hit.creatorNames?.[0] || '')
  }`;

/** What the database already has for each hit: { id, userCount, boost, source } or null. */
const withExisting = async (hits) => {
  const keys = hits.map((h) => catalogKey(h.provider, h.kind, h.providerId));
  const have = new Map(
    (
      await CatalogItem.find({ key: { $in: keys } })
        .select('key userCount boost source')
        .lean()
    ).map((i) => [i.key, i]),
  );
  return Promise.all(
    hits.map(async (hit, i) => {
      let found = have.get(keys[i]);
      // An Apple song or album someone already picked under another provider.
      if (!found && hit.provider === 'itunes' && hit.kind !== 'artist') {
        found = await sameItemElsewhere(hit);
      }
      return {
        ...hit,
        existing: found
          ? {
              id: String(found._id),
              userCount: found.userCount || 0,
              boost: found.boost || 0,
              source: found.source || 'pick',
            }
          : null,
      };
    }),
  );
};

/**
 * Search one kind by name. Music: Apple's India catalogue first, then MusicBrainz for what Apple
 * lacks; film and books: their provider. → { results, unavailable: ['apple', …] }
 */
export const searchForAdmin = async (kind, q) => {
  const text = String(q || '')
    .trim()
    .slice(0, 100);
  if (!text) return { results: [], unavailable: [] };
  const unavailable = [];
  let hits;
  if (MUSIC_KINDS.has(kind)) {
    const [fromApple, fromMb] = await Promise.all([
      apple()
        .searchApple(kind, text, 8)
        .catch(() => {
          unavailable.push('apple');
          return [];
        }),
      liveSearch(kind, text).catch(() => {
        unavailable.push('musicbrainz');
        return [];
      }),
    ]);
    const seen = new Set(fromApple.map(thingKey));
    hits = [...fromApple, ...fromMb.filter((h) => !seen.has(thingKey(h)))];
  } else {
    hits = await liveSearch(kind, text);
  }
  return { results: await withExisting(hits.slice(0, 12)), unavailable };
};

/** Lift items to ADMIN_BOOST (typed items never; higher boosts stay). → how many were lifted. */
const raiseBoost = async (items) => {
  const ops = items
    .filter((i) => i && i.verified !== false && (i.boost || 0) < ADMIN_BOOST)
    .map((i) => ({
      updateOne: {
        filter: { _id: i._id },
        update: {
          $set: {
            boost: ADMIN_BOOST,
            rankScore: rankScore(i.popularity || 0, ADMIN_BOOST, i.chartRank),
          },
        },
      },
    }));
  if (ops.length) await CatalogItem.bulkWrite(ops, { ordered: false });
  return ops.length;
};

/** A film's directors or a book's authors, as items of their own (failures are skipped). */
const addPeople = async (item) => {
  const out = [];
  for (const id of item.creatorIds || []) {
    const [provider, kind, providerId] = String(id).split(':');
    if (PERSON_KIND[provider] !== kind || !providerId) continue;
    try {
      let person = await CatalogItem.findOne({ key: catalogKey(provider, kind, providerId) })
        .select(FIELDS)
        .lean();
      let created = false;
      if (!person) {
        const hit = await adapterForProvider(kind, provider).lookup(kind, providerId);
        if (!hit) continue;
        person = await createFromHit(hit, { source: 'admin' });
        created = true;
      }
      out.push({ item: person, created });
    } catch {
      /* the film or book is added; a person who can't be fetched is left out */
    }
  }
  return out;
};

const lookupOrFail = async (kind, provider, id) => {
  const hit = await adapterForProvider(kind, provider).lookup(kind, id);
  if (!hit) throw new ApiError(404, 'That item wasn’t found', [], 'ITEM_NOT_FOUND');
  return hit;
};

/**
 * Add one search result. → { created, item, related: [{ item, created }], counts, boosted }.
 *   Apple artist: joins the core list at `tier` with their songs and albums; album: with its songs;
 *   song: alone. MusicBrainz items: as the paste-a-link flow. Film / book: with director / author.
 */
export const addByName = async ({ kind, provider, providerId, tier = 'standard' }) => {
  const id = String(providerId || '');
  if (!providerAllowed(kind, provider) || !id || id.length > 200) {
    throw new ApiError(400, 'That item can’t be added here', [], 'INVALID_ITEM');
  }
  const before = await CatalogItem.findOne({ key: catalogKey(provider, kind, id) })
    .select('_id')
    .lean();
  let item;
  let created = !before;
  let counts = null;
  let lift = [];
  let related = [];

  if (provider === 'itunes' && kind === 'artist') {
    const out = await addAppleItem({ kind, id }, { tier });
    item = out.item;
    counts = out.row ? { songs: out.row.songs || 0, albums: out.row.albums || 0 } : null;
    lift = await CatalogItem.find({ verified: true, creatorIds: `itunes:artist:${id}` })
      .select(FIELDS)
      .lean();
  } else if (provider === 'itunes') {
    const hit = await lookupOrFail(kind, provider, id);
    const same = before || (await sameItemElsewhere(hit));
    if (same) {
      // Already here under MusicBrainz: keep that item, give it Apple's faster cover.
      await upgradeTwinCovers([hit]);
      item = await CatalogItem.findById(same._id).lean();
      created = false;
    } else {
      const out = await addAppleItem({ kind, id });
      item = out.item;
      lift = await CatalogItem.find({ key: { $in: out.keys } })
        .select(FIELDS)
        .lean();
      if (kind === 'album') counts = { songs: Math.max(0, out.keys.length - 1) };
    }
  } else if (provider === 'musicbrainz') {
    item = await addToIndex({ ref: id, kind });
  } else {
    item = before
      ? await CatalogItem.findOne({ key: catalogKey(provider, kind, id) }).lean()
      : await createFromHit(await lookupOrFail(kind, provider, id), { source: 'admin' });
    related = await addPeople(item);
  }
  if (!item) throw new ApiError(404, 'That item wasn’t found', [], 'ITEM_NOT_FOUND');

  const boosted = await raiseBoost([item, ...lift, ...related.map((r) => r.item)]);
  await clearListCaches(kind);
  // Read back after the boost, so the answer shows what is stored now.
  const fresh = new Map(
    (await CatalogItem.find({ _id: { $in: related.map((r) => r.item._id) } }).lean()).map((i) => [
      String(i._id),
      i,
    ]),
  );
  return {
    created,
    item: await CatalogItem.findById(item._id).lean(),
    related: related.map((r) => ({ ...r, item: fresh.get(String(r.item._id)) || r.item })),
    counts,
    boosted,
  };
};
