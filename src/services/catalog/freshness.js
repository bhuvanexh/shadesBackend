// Keeping the music index fresh (spec §5.5):
//   - daily:  trendingCount = picks in the last 7 days
//   - weekly: ListenBrainz listener counts for every music item (1,000 ids per call)
//   - weekly: MusicBrainz albums/EPs from the last 14 days by the top indexed and picked artists
//   - admin:  add an item by MusicBrainz link or id; boost an item 0–3
import axios from 'axios';
import CatalogItem from '../../models/CatalogItem.js';
import UserShade from '../../models/UserShade.js';
import ApiError from '../../utils/ApiError.js';
import redis from '../../config/redis.js';
import { catalog as catalogConfig } from '../../config/env.js';
import * as musicbrainz from './musicbrainz.js';
import * as mockProvider from './mockProvider.js';
import * as lbLive from './listenbrainz.js';
import * as lbMock from './listenbrainzMock.js';
import { createFromHit } from './index.js';
import { BOOST_MAX, derivedFields, rankScore } from './derived.js';
import { queueArtist, upsertIndexItems } from './importer.js';
import { addAppleRef } from './core.js';
import { withJobLock, setJobState } from './jobLock.js';
import { userAgent } from './http.js';

const mb = () => (catalogConfig.mock ? mockProvider : musicbrainz);
const lb = () => (catalogConfig.mock ? lbMock : lbLive);
const MUSIC = ['artist', 'album', 'song'];
const DAY = 24 * 3600 * 1000;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export const clearListCaches = async (kind) => {
  try {
    await redis.del(`catalog:popular:${kind}`);
  } catch {
    /* non-fatal */
  }
};

/** Picks in the last 7 days per item (list entries' addedAt). */
export const recountTrending = async ({ now = new Date() } = {}) =>
  withJobLock('catalog-trending', 30 * 60 * 1000, async () => {
    const since = new Date(now.getTime() - 7 * DAY);
    const rows = await UserShade.aggregate([
      { $project: { lists: { $objectToArray: '$lists' } } },
      { $unwind: '$lists' },
      { $unwind: '$lists.v' },
      { $match: { 'lists.v.addedAt': { $gte: since } } },
      { $group: { _id: '$lists.v.itemId', n: { $sum: 1 } } },
    ]);
    await CatalogItem.updateMany({ trendingCount: { $gt: 0 } }, { $set: { trendingCount: 0 } });
    if (rows.length) {
      await CatalogItem.bulkWrite(
        rows.map((r) => ({
          updateOne: { filter: { _id: r._id }, update: { $set: { trendingCount: r.n } } },
        })),
      );
    }
    await Promise.all(MUSIC.concat(['film', 'director', 'book', 'author']).map(clearListCaches));
    const summary = { items: rows.length, at: now };
    await setJobState('catalog-trending', { lastRun: summary });
    return summary;
  });

/** Weekly listener refresh for every MusicBrainz-backed item, walking by _id. */
export const refreshPopularity = async ({ deadlineMs = 2 * 3600 * 1000 } = {}) =>
  withJobLock('catalog-refresh', deadlineMs + 10 * 60 * 1000, async () => {
    const started = Date.now();
    const summary = { checked: 0, updated: 0, startedAt: new Date(started) };
    for (const kind of MUSIC) {
      let after = null;
      for (;;) {
        if (Date.now() - started > deadlineMs) break;
        const batch = await CatalogItem.find({
          kind,
          provider: 'musicbrainz',
          ...(after && { _id: { $gt: after } }),
        })
          .sort({ _id: 1 })
          .limit(lbLive.BATCH_MAX)
          .select('providerId boost popularity chartRank')
          .lean();
        if (!batch.length) break;
        after = batch[batch.length - 1]._id;
        const counts = await lb().popularity(
          kind,
          batch.map((i) => i.providerId),
        );
        const now = new Date();
        await CatalogItem.bulkWrite(
          batch.map((item) => {
            const known = counts.get(item.providerId);
            const popularity = known ?? item.popularity ?? 0;
            if (known != null && known !== item.popularity) summary.updated += 1;
            return {
              updateOne: {
                filter: { _id: item._id },
                update: {
                  $set: {
                    popularity,
                    popularityAt: now,
                    rankScore: rankScore(popularity, item.boost, item.chartRank),
                  },
                },
              },
            };
          }),
        );
        summary.checked += batch.length;
      }
      await clearListCaches(kind);
    }
    summary.finishedAt = new Date();
    await setJobState('catalog-refresh', { lastRun: summary });
    return summary;
  });

/**
 * Weekly: albums/EPs released in the last `days` by the top indexed artists and every picked
 * artist, about 1.5 s per artist with a little jitter (MusicBrainz asks background jobs to spread
 * their calls out).
 */
export const checkNewReleases = async ({
  days = 14,
  maxArtists = 2000,
  deadlineMs = 2 * 3600 * 1000,
  jitterMs = catalogConfig.mock ? 0 : 800,
  now = new Date(),
} = {}) =>
  withJobLock('catalog-releases', deadlineMs + 10 * 60 * 1000, async () => {
    const started = Date.now();
    const since = new Date(now.getTime() - days * DAY).toISOString().slice(0, 10);
    const base = { kind: 'artist', provider: 'musicbrainz', verified: true };
    const [top, picked] = await Promise.all([
      CatalogItem.find(base).sort({ rankScore: -1 }).limit(maxArtists).select('providerId').lean(),
      CatalogItem.find({ ...base, userCount: { $gt: 0 } })
        .select('providerId')
        .lean(),
    ]);
    const mbids = [...new Set([...picked, ...top].map((a) => a.providerId))];
    const summary = { artists: 0, found: 0, inserted: 0, since };
    for (const mbid of mbids) {
      if (Date.now() - started > deadlineMs) break;
      try {
        const hits = await mb().recentReleaseGroups(mbid, since);
        if (hits.length) {
          // New releases have few listeners yet; whatever ListenBrainz knows helps them rank.
          const counts = await lb()
            .popularity(
              'album',
              hits.map((h) => h.providerId),
            )
            .catch(() => new Map());
          for (const h of hits) h.popularity = counts.get(h.providerId) || 0;
          const { inserted } = await upsertIndexItems(hits, { source: 'import' });
          summary.found += hits.length;
          summary.inserted += inserted;
        }
      } catch (err) {
        console.warn(`[catalog-releases] ${mbid}: ${err.message}`);
      }
      summary.artists += 1;
      if (jitterMs) await sleep(Math.random() * jitterMs);
    }
    await clearListCaches('album');
    summary.finishedAt = new Date();
    await setJobState('catalog-releases', { lastRun: summary });
    return summary;
  });

// --- admin -----------------------------------------------------------------------------------

const MB_LINK =
  /musicbrainz\.org\/(artist|release-group|recording)\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i;
const KIND_FOR_ENTITY = { artist: 'artist', 'release-group': 'album', recording: 'song' };
const MBID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** "https://musicbrainz.org/release-group/<id>" or { kind, id } → { kind, mbid }. */
export const parseMusicBrainzRef = (ref, kind) => {
  const link = String(ref || '').match(MB_LINK);
  if (link) return { kind: KIND_FOR_ENTITY[link[1].toLowerCase()], mbid: link[2].toLowerCase() };
  const id = String(ref || '').trim();
  if (MBID.test(id) && MUSIC.includes(kind)) return { kind, mbid: id.toLowerCase() };
  throw new ApiError(
    400,
    'Paste a MusicBrainz artist, release group or recording link, or an id with its kind',
    [],
    'INVALID_MUSICBRAINZ_REF',
  );
};

/** Album cover by release group, checked once (Cover Art Archive redirects when one exists). */
const releaseGroupCover = async (mbid) => {
  if (catalogConfig.mock) return null;
  const url = `https://coverartarchive.org/release-group/${mbid}/front-250`;
  try {
    const res = await axios.head(url, {
      maxRedirects: 0,
      timeout: 5000,
      validateStatus: (s) => s < 500,
      headers: { 'User-Agent': userAgent() },
    });
    return res.status === 307 || res.status === 302 || res.status === 200 ? url : null;
  } catch {
    return null;
  }
};

/**
 * Admin "add to index". Artists also jump the importer's queue so their top albums and songs
 * follow on the next import run. Returns the stored item.
 */
export const addToIndex = async ({ ref, kind }) => {
  // A music.apple.com link: artist (joins the core set), album (with its songs) or song.
  const fromApple = await addAppleRef(ref);
  if (fromApple) {
    await clearListCaches(fromApple.kind);
    return fromApple;
  }
  const parsed = parseMusicBrainzRef(ref, kind);
  const hit = await mb().lookup(parsed.kind, parsed.mbid);
  if (!hit) throw new ApiError(404, 'MusicBrainz doesn’t know that id', [], 'ITEM_NOT_FOUND');
  try {
    const counts = await lb().popularity(parsed.kind, [parsed.mbid]);
    hit.popularity = counts.get(parsed.mbid) || 0;
  } catch {
    hit.popularity = 0;
  }
  if (parsed.kind === 'album' && !hit.thumbUrl) hit.thumbUrl = await releaseGroupCover(parsed.mbid);
  const item = await createFromHit(hit, { source: 'admin' });
  await CatalogItem.updateOne(
    { _id: item._id },
    {
      $set: {
        popularity: Math.max(item.popularity || 0, hit.popularity || 0),
        popularityAt: new Date(),
        rankScore: rankScore(
          Math.max(item.popularity || 0, hit.popularity || 0),
          item.boost,
          item.chartRank,
        ),
        ...(!item.thumbUrl && hit.thumbUrl && { thumbUrl: hit.thumbUrl }),
      },
    },
  );
  if (parsed.kind === 'artist') await queueArtist(parsed.mbid, hit.title, 'admin');
  await clearListCaches(parsed.kind);
  return CatalogItem.findById(item._id).lean();
};

/** Admin boost (0–3, each level ×10 in ranking). */
export const setBoost = async (itemId, boost) => {
  const level = Math.max(0, Math.min(BOOST_MAX, Math.round(Number(boost) || 0)));
  const item = await CatalogItem.findById(itemId).lean();
  if (!item) throw new ApiError(404, 'Item not found');
  if (!item.verified) throw new ApiError(400, 'Typed items can’t be boosted', [], 'TYPED_ITEM');
  const derived = derivedFields({ ...item, boost: level });
  await CatalogItem.updateOne(
    { _id: item._id },
    { $set: { boost: level, rankScore: derived.rankScore } },
  );
  await clearListCaches(item.kind);
  return CatalogItem.findById(item._id).lean();
};
