// The local music index importer (spec §5.5). Resumable and slow on purpose.
//
// 1. Work list: ListenBrainz sitewide top artists (several ranges) plus the artists behind the
//    sitewide top songs and albums, and the starter list (constants/catalogSeedArtists.json).
// 2. Every pending artist gets a listener count (batched, 1,000 per call); seed and admin rows go
//    first, then the most listened.
// 3. For each artist: their top albums/EPs and top songs (2 ListenBrainz calls), written into the
//    catalogue with listeners and cover URLs. Artists they record with join the work list.
// 4. Stops at CATALOG_INDEX_TARGET music items, a deadline, or an artist limit. Run it again and
//    it carries on.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import CatalogItem from '../../models/CatalogItem.js';
import CatalogImportArtist, { priorityFor } from '../../models/CatalogImportArtist.js';
import { catalog as catalogConfig } from '../../config/env.js';
import * as lbLive from './listenbrainz.js';
import * as lbMock from './listenbrainzMock.js';
import * as musicbrainz from './musicbrainz.js';
import * as mockProvider from './mockProvider.js';
import { albumFromEntry, artistFromEntries, songFromEntry } from './listenbrainz.js';
import { fieldsFromHit } from './index.js';
import { derivedFields } from './derived.js';
import { cleanText } from './normalize.js';
import { getJobState, setJobState, withJobLock } from './jobLock.js';

const lb = () => (catalogConfig.mock ? lbMock : lbLive);
const mb = () => (catalogConfig.mock ? mockProvider : musicbrainz);

export const SITEWIDE_RANGES = ['all_time', 'year', 'half_yearly', 'quarter', 'month', 'week'];
// How much of each artist is imported. Indian artists get more: ListenBrainz counts for them are
// small (an Indian artist's 20th song has ~100 listeners), and their catalogues are long. There is
// no listener floor on purpose (Phase 12, owner): the target and the listener order bound the index.
export const LIMITS = {
  global: { albums: 12, songs: 20 },
  indian: { albums: 20, songs: 50 },
};
// South Asian artists by MusicBrainz area. The starter list is Indian whatever its area says.
export const INDIAN_AREAS = new Set(['India', 'Pakistan']);
export const isIndianArtist = (row, artist) =>
  row.source === 'seed' || INDIAN_AREAS.has(artist?.subtitle);
const COLLABS_FROM_TOP = 50;
const SITEWIDE_EVERY_MS = 7 * 24 * 3600 * 1000;
const MUSIC = ['artist', 'album', 'song'];
// Placeholder artists ListenBrainz credits but nobody "likes".
const SKIP_ARTISTS = new Set([
  '89ad4ac3-39f7-470e-963a-56509c546377', // Various Artists
  '125ec42a-7229-4250-afc5-e057484327fe', // [unknown]
  'f731ccc4-e22a-43af-a747-64213329e088', // [anonymous]
  '33cf029c-63b0-41a0-9855-be2a3665fb3b', // [data]
  '314e1c25-dde7-4e4d-b2f4-0a7b9f7c56dc', // [dialogue]
  '9be7f096-97ec-4615-8957-8d40b5dcbc41', // Traditional
]);
const MBID = /^[0-9a-f-]{36}$/i;
const JOB = 'catalog-import';

const SEED_FILE = join(
  dirname(fileURLToPath(import.meta.url)),
  '../../constants/catalogSeedArtists.json',
);
export const seedArtistNames = () => JSON.parse(readFileSync(SEED_FILE, 'utf8')).artists || [];

export const countIndexed = () =>
  CatalogItem.countDocuments({ kind: { $in: MUSIC }, source: { $in: ['import', 'admin'] } });

// --- writing items ----------------------------------------------------------------------------

/**
 * Insert new index items and refresh existing ones (listeners, cover, missing tags) without
 * touching picks, boosts or aliases. Songs already stored under another recording of the same
 * song are refreshed instead of duplicated. Returns { inserted, updated }.
 */
export const upsertIndexItems = async (hits, { source = 'import' } = {}) => {
  const valid = hits.filter((h) => h && MBID.test(h.providerId) && h.title);
  if (!valid.length) return { inserted: 0, updated: 0 };
  const keys = valid.map((h) => `${h.provider}:${h.kind}:${h.providerId}`);
  const matchKeys = valid.map((h) => h.matchKey).filter(Boolean);
  const existing = await CatalogItem.find({
    $or: [
      { key: { $in: keys } },
      ...(matchKeys.length ? [{ kind: 'song', matchKey: { $in: matchKeys }, verified: true }] : []),
    ],
  })
    .select(
      'key kind matchKey title creatorNames aliases boost popularity thumbUrl genres tags subtitle',
    )
    .lean();
  const byKey = new Map(existing.map((e) => [e.key, e]));
  const bySong = new Map(existing.filter((e) => e.matchKey).map((e) => [e.matchKey, e]));

  const ops = [];
  const seen = new Set();
  let inserted = 0;
  let updated = 0;
  for (const hit of valid) {
    const key = `${hit.provider}:${hit.kind}:${hit.providerId}`;
    const current = byKey.get(key) || (hit.matchKey && bySong.get(hit.matchKey));
    const marker = current ? String(current._id) : hit.matchKey || key;
    if (seen.has(marker)) continue;
    seen.add(marker);
    if (!current) {
      const fields = fieldsFromHit(hit, { source });
      // ListenBrainz already gave genres/tags: no MusicBrainz enrichment needed on first pick.
      if (fields.genres.length || fields.tags.length) fields.enrichedAt = new Date();
      ops.push({ updateOne: { filter: { key }, update: { $setOnInsert: fields }, upsert: true } });
      inserted += 1;
      continue;
    }
    const popularity = Math.max(current.popularity || 0, hit.popularity || 0);
    const set = {
      popularity,
      popularityAt: new Date(),
      ...(!current.thumbUrl && hit.thumbUrl && { thumbUrl: hit.thumbUrl }),
      ...(!current.genres?.length && hit.genres?.length && { genres: hit.genres }),
      ...(!current.tags?.length && hit.tags?.length && { tags: hit.tags }),
      ...(!current.subtitle && hit.subtitle && { subtitle: String(hit.subtitle).slice(0, 200) }),
    };
    const derived = derivedFields({
      kind: current.kind,
      provider: 'musicbrainz',
      title: current.title,
      creatorNames: current.creatorNames?.length ? current.creatorNames : hit.creatorNames,
      aliases: current.aliases,
      popularity,
      boost: current.boost,
    });
    set.rankScore = derived.rankScore;
    if (!current.creatorNames?.length && hit.creatorNames?.length) {
      set.creatorNames = hit.creatorNames;
      set.creatorIds = hit.creatorIds;
      set.searchKeys = derived.searchKeys;
    }
    ops.push({ updateOne: { filter: { _id: current._id }, update: { $set: set } } });
    updated += 1;
  }
  if (ops.length) await CatalogItem.bulkWrite(ops, { ordered: false });
  return { inserted, updated };
};

// --- the work list ------------------------------------------------------------------------------

const addArtists = async (rows) => {
  const ops = rows
    .filter((r) => r.mbid && MBID.test(r.mbid) && !SKIP_ARTISTS.has(r.mbid))
    .map((r) => ({
      updateOne: {
        filter: { mbid: r.mbid },
        update: {
          $setOnInsert: {
            mbid: r.mbid,
            name: String(r.name || '').slice(0, 200),
            source: r.source,
            popularity: r.popularity ?? null,
            priority: priorityFor(r.source, r.popularity),
            // 'in' = probably Indian (starter list, or recorded with an Indian artist). Confirmed
            // by MusicBrainz's area when the artist is imported.
            region: r.region || null,
            status: 'pending',
          },
        },
        upsert: true,
      },
    }));
  if (!ops.length) return 0;
  const res = await CatalogImportArtist.bulkWrite(ops, { ordered: false });
  return res.upsertedCount || 0;
};

/** Sitewide top artists and the artists behind the top songs and albums. Weekly at most. */
export const seedFromSitewide = async ({ force = false } = {}) => {
  const state = await getJobState(JOB);
  if (!force && state.sitewideAt && Date.now() - new Date(state.sitewideAt) < SITEWIDE_EVERY_MS) {
    return 0;
  }
  let added = 0;
  for (const range of SITEWIDE_RANGES) {
    const artists = await lb().sitewide('artists', { range });
    added += await addArtists(
      artists.map((a) => ({ mbid: a.artist_mbid, name: a.artist_name, source: 'sitewide' })),
    );
  }
  for (const entity of ['recordings', 'release-groups']) {
    for (const range of ['all_time', 'year']) {
      const rows = await lb().sitewide(entity, { range });
      added += await addArtists(
        rows.flatMap((r) => (r.artist_mbids || []).map((mbid) => ({ mbid, source: 'sitewide' }))),
      );
    }
  }
  await setJobState(JOB, { sitewideAt: new Date() });
  return added;
};

/**
 * The starter list: each name is looked up on MusicBrainz once. Only an exact (cleaned) name
 * match counts; when several artists share the name, a single Indian one wins, else it's skipped.
 */
export const resolveArtistName = (name, hits) => {
  const want = cleanText(name);
  const exact = hits.filter((h) => h.kind === 'artist' && cleanText(h.title) === want);
  if (exact.length === 1) return exact[0];
  const indian = exact.filter((h) => h.country === 'IN');
  return indian.length === 1 ? indian[0] : null;
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// MusicBrainz answers 503 when this IP goes over about one call a second, and then stays
// unfriendly for a while (Phase 12 live run: 14 of 52 starter names failed at once). Wait it out
// with growing pauses instead of skipping the name.
const searchWithBackoff = async (name, backoffMs) => {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await mb().search('artist', name);
    } catch (err) {
      if (err.code !== 'CATALOG_BUSY' || attempt >= 3) throw err;
      await sleep(backoffMs * (attempt + 1));
    }
  }
};

export const seedFromStarterList = async ({ backoffMs = 20_000 } = {}) => {
  const state = await getJobState(JOB);
  const done = new Set(state.seededNames || []);
  const unresolved = new Set(state.unresolvedNames || []);
  let added = 0;
  for (const name of seedArtistNames()) {
    if (done.has(name)) continue;
    let hit = null;
    try {
      hit = resolveArtistName(name, await searchWithBackoff(name, backoffMs));
    } catch (err) {
      console.warn(`[catalog-import] starter "${name}": ${err.message}`);
      continue; // try again next run
    }
    done.add(name);
    if (!hit) {
      unresolved.add(name);
      continue;
    }
    unresolved.delete(name);
    added += await addArtists([
      { mbid: hit.providerId, name: hit.title, source: 'seed', region: 'in' },
    ]);
    // Already on the list from sitewide stats: still move it to the front.
    await CatalogImportArtist.updateOne(
      { mbid: hit.providerId, status: 'pending', source: { $ne: 'seed' } },
      { $set: { source: 'seed', region: 'in', priority: priorityFor('seed', 0) } },
    );
  }
  await setJobState(JOB, { seededNames: [...done], unresolvedNames: [...unresolved] });
  return added;
};

/** Fill listener counts for pending artists that don't have one (1,000 per call). */
export const fillArtistPopularity = async ({ batches = 5 } = {}) => {
  let filled = 0;
  for (let b = 0; b < batches; b += 1) {
    const rows = await CatalogImportArtist.find({ status: 'pending', popularity: null })
      .limit(lbLive.BATCH_MAX)
      .select('mbid source')
      .lean();
    if (!rows.length) break;
    const counts = await lb().popularity(
      'artist',
      rows.map((r) => r.mbid),
    );
    await CatalogImportArtist.bulkWrite(
      rows.map((r) => {
        const popularity = counts.get(r.mbid) ?? 0;
        return {
          updateOne: {
            filter: { _id: r._id },
            update: { $set: { popularity, priority: priorityFor(r.source, popularity) } },
          },
        };
      }),
    );
    filled += rows.length;
  }
  return filled;
};

// --- one artist ----------------------------------------------------------------------------------

const primaryIs = (mbid) => (hit) => hit.creatorIds?.[0] === `musicbrainz:artist:${mbid}`;

/** Fetch and store one artist's top albums and songs. Returns the hits written. */
export const importArtist = async (row) => {
  const [groups, recordings] = [
    await lb().topReleaseGroupsForArtist(row.mbid),
    await lb().topRecordingsForArtist(row.mbid),
  ];

  let artist = artistFromEntries(row.mbid, groups);
  if (!artist) {
    const credit = recordings
      .flatMap((r) => r.artists || [])
      .find((a) => a.artist_mbid === row.mbid);
    const name = credit?.artist_credit_name || row.name;
    // No album credits them: build the artist record from the name alone.
    if (name) {
      artist = artistFromEntries(row.mbid, [
        { artist: { artists: [{ artist_mbid: row.mbid, name }] } },
      ]);
    }
  }
  if (artist) artist.popularity = row.popularity || 0;
  const indian = isIndianArtist(row, artist);
  const limit = indian ? LIMITS.indian : LIMITS.global;

  const albums = groups
    .map(albumFromEntry)
    .filter((h) => h && primaryIs(row.mbid)(h))
    .sort((a, b) => b.popularity - a.popularity)
    .slice(0, limit.albums);

  const bySong = new Map();
  for (const hit of recordings.map(songFromEntry)) {
    if (!hit || !primaryIs(row.mbid)(hit)) continue;
    const key = hit.matchKey || hit.providerId;
    const prev = bySong.get(key);
    if (!prev || hit.popularity > prev.popularity) bySong.set(key, hit);
  }
  const songs = [...bySong.values()]
    .sort((a, b) => b.popularity - a.popularity)
    .slice(0, limit.songs);

  // Artists they record with join the work list, with the name they're credited under. Those
  // recorded with an Indian artist are queued as probably Indian (Bollywood and Punjabi music is
  // very collaborative), so the Indian share of the index fills from real neighbours.
  const collaborators = new Map();
  for (const r of recordings.slice(0, COLLABS_FROM_TOP)) {
    for (const a of r.artists || []) {
      if (a.artist_mbid && a.artist_mbid !== row.mbid && !collaborators.has(a.artist_mbid)) {
        collaborators.set(a.artist_mbid, a.artist_credit_name || '');
      }
    }
  }
  await addArtists(
    [...collaborators].map(([mbid, name]) => ({
      mbid,
      name,
      source: 'collab',
      region: indian ? 'in' : null,
    })),
  );

  const hits = [artist, ...albums, ...songs].filter(Boolean);
  const written = await upsertIndexItems(hits, {
    source: row.source === 'admin' ? 'admin' : 'import',
  });
  return { hits, inserted: written.inserted, indian };
};

// --- the run -----------------------------------------------------------------------------------

/**
 * One importer run. Options: maxArtists, deadlineMs (wall clock budget), target (music items).
 * Returns a summary; also saved as the job's lastRun for the admin status.
 */
export const runImport = async ({
  maxArtists = Infinity,
  deadlineMs = 25 * 60 * 1000,
  target = catalogConfig.indexTarget,
  indianShare = catalogConfig.indianShare,
  log = () => {},
} = {}) =>
  withJobLock(JOB, deadlineMs + 10 * 60 * 1000, async () => {
    const started = Date.now();
    const summary = { artists: 0, failed: 0, items: 0, startedAt: new Date(started) };
    summary.sitewideAdded = await seedFromSitewide();
    summary.starterAdded = await seedFromStarterList();
    log(`starter list: ${(await getJobState(JOB)).unresolvedNames?.length || 0} names unresolved`);
    await fillArtistPopularity({ batches: 5 });
    let indexed = await countIndexed();
    // Items written so far by Indian and other artists, to keep the Indian share (spec §5.5).
    const share = { in: 0, other: 0 };
    for (const g of await CatalogImportArtist.aggregate([
      { $match: { status: 'done' } },
      { $group: { _id: '$region', n: { $sum: '$items' } } },
    ])) {
      share[g._id === 'in' ? 'in' : 'other'] += g.n;
    }
    log(
      `work list ready; ${indexed} music items indexed (${share.in} Indian-artist items), ` +
        `target ${target}, Indian share ${Math.round(indianShare * 100)}%`,
    );

    // Listener counts for newly found artists. A hiccup here must not end a multi-hour run: the
    // artists simply wait for the next fill. Returns how many artists got counts (0 on a hiccup).
    const fill = async () => {
      try {
        return await fillArtistPopularity({ batches: 1 });
      } catch (err) {
        log(`popularity fill skipped: ${err.message}`);
        return 0;
      }
    };

    // An artist that fails is retried on a later run, not straight away.
    const skip = [];
    const next = (filter) =>
      CatalogImportArtist.findOne({
        status: 'pending',
        popularity: { $ne: null },
        _id: { $nin: skip },
        ...filter,
      })
        .sort({ priority: -1 })
        .lean();
    while (indexed < target && summary.artists < maxArtists && Date.now() - started < deadlineMs) {
      // Starter and admin artists first. Then Indian and other artists are interleaved so that
      // Indian artists hold about `indianShare` of what's been imported at every point; either side
      // gives way to the other when it has nobody left.
      let row = await next({ source: { $in: ['seed', 'admin'] } });
      if (!row) {
        const total = share.in + share.other;
        const wantIndian = indianShare >= 1 || share.in < indianShare * Math.max(total, 1);
        const indian = () => next({ region: 'in' });
        const other = () => next({ region: { $ne: 'in' } });
        row = wantIndian
          ? (await indian()) || (await other())
          : (await other()) || (await indian());
      }
      if (!row) {
        if (!(await fill())) break; // nothing left to import
        continue;
      }
      try {
        const { hits, inserted, indian } = await importArtist(row);
        await CatalogImportArtist.updateOne(
          { _id: row._id },
          {
            $set: {
              status: 'done',
              items: hits.length,
              region: indian ? 'in' : null,
              doneAt: new Date(),
            },
            $inc: { attempts: 1 },
          },
        );
        summary.items += hits.length;
        share[indian ? 'in' : 'other'] += hits.length;
        indexed += inserted;
        // Their new collaborators are queued as probably Indian: give them listener counts now so
        // they can be picked next rather than waiting for the periodic fill.
        if (indian) await fill();
      } catch (err) {
        // No (valid) token: every artist would fail the same way. Stop without marking them.
        if (err.code === 'LISTENBRAINZ_TOKEN_REQUIRED') {
          summary.stopped = err.message;
          log(err.message);
          break;
        }
        summary.failed += 1;
        skip.push(row._id);
        await CatalogImportArtist.updateOne(
          { _id: row._id },
          { $set: { status: row.attempts >= 2 ? 'failed' : 'pending' }, $inc: { attempts: 1 } },
        );
        log(`artist ${row.mbid} failed: ${err.message}`);
      }
      summary.artists += 1;
      // Collaborators found along the way get their listener counts, so they rank fairly.
      if (summary.artists % 25 === 0) await fill();
      if (summary.artists % 10 === 0) {
        indexed = await countIndexed();
        log(`${summary.artists} artists this run; ${indexed} music items indexed`);
      }
    }
    summary.indexed = await countIndexed();
    summary.indianItems = share.in;
    summary.otherItems = share.other;
    summary.finishedAt = new Date();
    summary.reachedTarget = summary.indexed >= target;
    await setJobState(JOB, { lastRun: summary });
    return summary;
  });

/** Admin "add to index" for an artist: jump the queue (their top albums and songs follow). */
export const queueArtist = (mbid, name, source = 'admin') =>
  addArtists([{ mbid, name, source }]).then(() =>
    CatalogImportArtist.updateOne(
      { mbid },
      { $set: { status: 'pending', source, priority: priorityFor(source, 0) } },
    ),
  );
