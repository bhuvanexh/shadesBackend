// The core set (spec §5.5, Phase 12b): artists from constants/catalogCoreArtists.json whose best
// songs and albums live in our own database, so common searches answer instantly and still work
// when Apple's catalogue can't be reached. Built from Apple's India catalogue, which lists an
// artist's songs in popularity order and includes brand-new releases.
//
// Per artist: find them on Apple (exact name; `appleIds` in the list pins a wrong match), keep
// their own songs (not features on other people's) in Apple's order up to the tier's depth plus
// every song of the last 18 months, and their albums (no singles, no karaoke/tribute, one per
// title). Weekly, `refreshCore` adds what was released since the last look.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import CatalogItem from '../../models/CatalogItem.js';
import CatalogCoreArtist from '../../models/CatalogCoreArtist.js';
import ApiError from '../../utils/ApiError.js';
import { catalog as catalogConfig } from '../../config/env.js';
import { withJobLock } from './jobLock.js';
import { rankScore } from './derived.js';
import { fieldsFromHit } from './index.js';
import { upgradeTwinCovers } from './coverUpgrade.js';
import { normalizeText, songTitleKey } from './normalize.js';
import * as itunesReal from './itunes.js';
import * as itunesMock from './itunesMock.js';
import { hitFromResult } from './itunes.js';

const JOB = 'catalog-core';
const REFRESH_JOB = 'catalog-core-refresh';
const LIST_FILE = join(
  dirname(fileURLToPath(import.meta.url)),
  '../../constants/catalogCoreArtists.json',
);
const apple = () => (catalogConfig.mock ? itunesMock : itunesReal);

const RECENT_MONTHS = 18;
const RECENT_SONG_EXTRAS = 15;
const RECENT_ALBUM_EXTRAS = 5;
const ARTIST_POPULARITY = 70_000;
const RECENT_POPULARITY = 30_000;
// Versions and look-alikes that are not "the song": karaoke, tributes, sped-up edits …
const NOT_THE_SONG =
  /\b(karaoke|instrumental|tribute|8d audio|slowed|reverb|sped up|nightcore|workout|originally performed|made famous|lullaby)\b/i;
const NOT_THE_ALBUM =
  /\b(karaoke|tribute|instrumental|essentials|workout|lullaby|made famous|originally performed)\b/i;

// ── the list ─────────────────────────────────────────────────────────────────────────────────

const TIER_RANK = { limited: 0, standard: 1, focus: 2 };

export const readCoreFile = () => JSON.parse(fs.readFileSync(LIST_FILE, 'utf8'));

/** The list as one entry per artist: { name, key, group, tier }. Deepest tier wins; pure. */
export const coreEntries = (file = readCoreFile()) => {
  const popular = new Set((file.limitedButPopular || []).map(normalizeText));
  const byKey = new Map();
  for (const [group, names] of Object.entries(file.groups || {})) {
    for (const name of names) {
      const key = normalizeText(name);
      let tier = file.groupTier?.[group] || 'standard';
      if (tier === 'limited' && popular.has(key)) tier = 'standard';
      const prev = byKey.get(key);
      if (!prev || TIER_RANK[tier] > TIER_RANK[prev.tier])
        byKey.set(key, { name, key, group, tier });
    }
  }
  return [...byKey.values()];
};

/** Make the work list match the file (new names added, tiers and groups updated). */
export const syncCoreList = async (file = readCoreFile()) => {
  const entries = coreEntries(file);
  await CatalogCoreArtist.bulkWrite(
    entries.map((e) => ({
      updateOne: {
        filter: { key: e.key },
        update: {
          $set: { name: e.name, group: e.group, tier: e.tier },
          $setOnInsert: { key: e.key, status: 'pending' },
        },
        upsert: true,
      },
    })),
    { ordered: false },
  );
  return entries.length;
};

// ── choosing what to keep (pure) ─────────────────────────────────────────────────────────────

/** The Apple artist whose name is exactly `name` (accents, case and punctuation aside), or null. */
export const pickArtist = (name, candidates) => {
  const want = normalizeText(name);
  return candidates.find((c) => normalizeText(c.artistName) === want) || null;
};

/** Is `name` the main artist of a credit like "Drake & 21 Savage"? (Not a feature on someone else's.) */
export const isMainArtist = (credit, name) => {
  const text = String(credit || '');
  if (normalizeText(text) === normalizeText(name)) return true;
  // "Drake & 21 Savage" and "Drake feat. X" are Drake's; "Drake Bell" is someone else.
  const rest = text.slice(name.length);
  return (
    normalizeText(text.slice(0, name.length)) === normalizeText(name) &&
    /^\s*(?:&|,|\+|\/|\band\b|\bx\b|\bfeat\b\.?|\bft\b\.?|\bwith\b)/i.test(rest)
  );
};

/** Is the artist one of the credited names ("Lata Mangeshkar & Mohd. Rafi" credits Mohd. Rafi)? */
const isCredited = (credit, name) =>
  isMainArtist(credit, name) ||
  String(credit || '')
    .split(/\s*(?:&|,|\+|\/|\band\b|\bx\b|\bfeat\b\.?|\bft\b\.?|\bwith\b)\s*/i)
    .some((part) => normalizeText(part) === normalizeText(name));

/**
 * Is this Apple song or album the artist's own? Its primary artist id is theirs (spellings differ:
 * "Mohd. Rafi", "Dr. L. Subramaniam"), or they are among the credited names. A feature on
 * someone else's song has that other artist's id and credit, and is left out.
 */
const isOwn = (r, artistName, artistId) =>
  (artistId && String(r.artistId) === String(artistId)) || isCredited(r.artistName, artistName);

const monthsAgo = (date, now) =>
  date ? (now - new Date(date)) / (30.44 * 24 * 3600 * 1000) : Infinity;

/** Apple's popularity order → a number search can sort by (60k at the top, 4k at 100th). */
export const rankPopularity = (rank) => Math.round(60_000 / (1 + rank / 8));

/**
 * Songs to keep from an artist's lookup, in Apple's order: their own songs, one per title, none of
 * the karaoke/slowed edits; `cap` of them plus the newest few beyond the cap.
 */
export const pickSongs = (results, artistName, { cap, now = Date.now(), artistId = null }) => {
  const seen = new Set();
  const kept = [];
  const recent = [];
  for (const r of results) {
    if (r.wrapperType !== 'track' || r.kind !== 'song') continue;
    if (!isOwn(r, artistName, artistId) || NOT_THE_SONG.test(r.trackName || '')) continue;
    const key = songTitleKey(r.trackName);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    if (kept.length < cap) kept.push({ result: r, rank: kept.length });
    else if (recent.length < RECENT_SONG_EXTRAS && monthsAgo(r.releaseDate, now) <= RECENT_MONTHS) {
      recent.push({ result: r, rank: null });
    }
  }
  return [...kept, ...recent];
};

/** Albums and EPs to keep: no singles, no look-alikes, one per title, `cap` plus the newest. */
export const pickAlbums = (results, artistName, { cap, now = Date.now(), artistId = null }) => {
  const seen = new Set();
  const kept = [];
  const recent = [];
  for (const r of results) {
    if (r.wrapperType !== 'collection' || !isOwn(r, artistName, artistId)) continue;
    const name = r.collectionName || '';
    if (/ - Single$/.test(name) || NOT_THE_ALBUM.test(name)) continue;
    // Deluxe and anniversary editions are the same album: ignore anything in brackets.
    const key = normalizeText(
      name
        .replace(/\s*[([].*?[)\]]/g, '')
        .replace(/ - EP$/, '')
        .replace(/\b(deluxe|expanded|anniversary|edition|remastered)\b.*$/i, ''),
    );
    if (!key || seen.has(key)) continue;
    seen.add(key);
    if (kept.length < cap) kept.push({ result: r, rank: kept.length });
    else if (
      recent.length < RECENT_ALBUM_EXTRAS &&
      monthsAgo(r.releaseDate, now) <= RECENT_MONTHS
    ) {
      recent.push({ result: r, rank: null });
    }
  }
  return [...kept, ...recent];
};

// ── writing ──────────────────────────────────────────────────────────────────────────────────

/** What the catalogue already holds from other providers, so a picked song isn't added twice. */
const knownElsewhere = async () => {
  const items = await CatalogItem.find({
    kind: { $in: ['song', 'album'] },
    verified: true,
    provider: { $ne: 'itunes' },
  })
    .select('kind cleanTitle creatorNames')
    .lean();
  return new Set(
    items.map((i) => `${i.kind}|${i.cleanTitle}|${normalizeText(i.creatorNames?.[0] || '')}`),
  );
};

/** Insert new items; lift the popularity of ones already there. → { added, updated }. */
const writeHits = async (hits, known) => {
  if (!hits.length) return { added: 0, updated: 0 };
  const keys = hits.map((h) => fieldsFromHit(h, { source: 'core' }).key);
  const existing = new Map(
    (
      await CatalogItem.find({ key: { $in: keys } })
        .select('key popularity boost chartRank')
        .lean()
    ).map((i) => [i.key, i]),
  );
  const fresh = [];
  const ops = [];
  const skipped = [];
  for (const hit of hits) {
    const fields = fieldsFromHit(hit, { source: 'core' });
    const have = existing.get(fields.key);
    if (have) {
      const popularity = Math.max(have.popularity || 0, hit.popularity || 0);
      ops.push({
        updateOne: {
          filter: { key: fields.key },
          update: {
            $set: { popularity, rankScore: rankScore(popularity, have.boost, have.chartRank) },
          },
        },
      });
    } else {
      const twin = `${hit.kind}|${fields.cleanTitle}|${normalizeText(hit.creatorNames?.[0] || '')}`;
      if (hit.kind !== 'artist' && known.has(twin)) {
        skipped.push(hit); // someone already picked this song
        continue;
      }
      fresh.push(fields);
    }
  }
  if (fresh.length)
    await CatalogItem.insertMany(fresh, { ordered: false }).catch((err) => {
      if (err.code !== 11000 && !err.writeErrors) throw err; // duplicates are fine
    });
  if (ops.length) await CatalogItem.bulkWrite(ops, { ordered: false });
  // The copy someone picked from MusicBrainz keeps its place; it gets Apple's faster cover.
  if (skipped.length) await upgradeTwinCovers(skipped);
  return { added: fresh.length, updated: ops.length };
};

const withPopularity = (picked, base = null) =>
  picked
    .map(({ result, rank }) => {
      const hit = hitFromResult(result);
      if (!hit) return null;
      hit.popularity = rank === null ? RECENT_POPULARITY : (base ?? rankPopularity)(rank);
      return hit;
    })
    .filter(Boolean);

// ── one artist ───────────────────────────────────────────────────────────────────────────────

/**
 * Find (if needed) and import one core artist. Returns the row's new fields, or throws an
 * ApiError CATALOG_UNAVAILABLE when Apple is limiting requests (the run stops and resumes later).
 */
export const importCoreArtist = async (
  row,
  file = readCoreFile(),
  { known, now = Date.now() } = {},
) => {
  const tier = file.tiers[row.tier];
  let appleId = row.appleArtistId || file.appleIds?.[row.name] || null;
  let songRows = null;
  if (!appleId) {
    // Apple often has several entries under one name, and the first can be an empty stub (the
    // real "Mohammed Rafi" has 200 songs, the first match had none): of the exact matches, take
    // the one with the most songs.
    const exact = (await apple().searchArtists(row.name)).filter(
      (c) => normalizeText(c.artistName) === normalizeText(row.name),
    );
    if (!exact.length) return { status: 'unmatched' };
    let best = null;
    for (const candidate of exact.slice(0, 3)) {
      const rows = await apple().lookupRaw({ id: candidate.artistId, entity: 'song', limit: 200 });
      const count = rows.filter((r) => r.wrapperType === 'track').length;
      if (!best || count > best.count) best = { candidate, rows, count };
      if (count >= 40) break; // clearly the real one; don't spend more calls
    }
    appleId = String(best.candidate.artistId);
    songRows = best.rows;
  }
  songRows ||= await apple().lookupRaw({ id: appleId, entity: 'song', limit: 200 });
  const albumRows = await apple().lookupRaw({ id: appleId, entity: 'album', limit: 100 });
  const artistRow = [...songRows, ...albumRows].find((r) => r.wrapperType === 'artist') || {};
  // The name Apple credits ("Jung Kook", "S.S. Thaman"), which songs are matched against.
  const appleName = artistRow.artistName || row.appleName || row.name;

  const songs = withPopularity(
    pickSongs(songRows, appleName, { cap: tier.songs, now, artistId: appleId }),
  );
  const albums = withPopularity(
    pickAlbums(albumRows, appleName, { cap: tier.albums, now, artistId: appleId }),
  );
  const artistHit = hitFromResult({
    wrapperType: 'artist',
    artistId: appleId,
    artistName: appleName,
    primaryGenreName: artistRow.primaryGenreName,
  });
  artistHit.popularity = ARTIST_POPULARITY;
  const skip = known || (await knownElsewhere());
  await writeHits([artistHit, ...albums, ...songs], skip);
  return {
    status: 'done',
    appleArtistId: appleId,
    appleName,
    genre: artistRow.primaryGenreName || '',
    songs: songs.length,
    albums: albums.length,
    sample: songs.slice(0, 4).map((s) => s.title),
    doneAt: new Date(),
    checkedAt: new Date(),
  };
};

/**
 * Build the core set: every pending artist, deepest tier first, resumable. Stops (cleanly) when
 * Apple starts refusing, at the deadline, or at `maxArtists`; run again to carry on.
 */
export const runCore = async ({
  deadlineMs = 3 * 3600 * 1000,
  maxArtists = Infinity,
  only = null,
  log = () => {},
} = {}) =>
  withJobLock(JOB, deadlineMs + 10 * 60 * 1000, async () => {
    const file = readCoreFile();
    await syncCoreList(file);
    const filter = { status: 'pending', ...(only && { key: normalizeText(only) }) };
    const rows = await CatalogCoreArtist.find(filter).lean();
    rows.sort((a, b) => TIER_RANK[b.tier] - TIER_RANK[a.tier]);
    const known = await knownElsewhere();
    const started = Date.now();
    const summary = { done: 0, unmatched: 0, songs: 0, albums: 0, stopped: null };
    for (const row of rows) {
      if (summary.done + summary.unmatched >= maxArtists || Date.now() - started > deadlineMs)
        break;
      try {
        const result = await importCoreArtist(row, file, { known });
        await CatalogCoreArtist.updateOne({ _id: row._id }, { $set: result });
        if (result.status === 'done') {
          summary.done += 1;
          summary.songs += result.songs;
          summary.albums += result.albums;
        } else {
          summary.unmatched += 1;
          log(`no exact Apple match for "${row.name}"`);
        }
      } catch (err) {
        if (err.code === 'CATALOG_UNAVAILABLE' || err instanceof ApiError) {
          summary.stopped = err.message;
          log(`stopped: ${err.message}`);
          break;
        }
        throw err;
      }
      if ((summary.done + summary.unmatched) % 10 === 0) {
        log(
          `${summary.done} imported, ${summary.unmatched} unmatched (${summary.songs} songs, ${summary.albums} albums)`,
        );
      }
    }
    summary.pending = await CatalogCoreArtist.countDocuments({ status: 'pending' });
    return summary;
  });

// ── staying current ──────────────────────────────────────────────────────────────────────────

/**
 * Weekly: for each core artist (least recently checked first), add what was released since the
 * last look: new singles and albums, with their songs. One Apple call per artist plus one per new
 * release.
 */
export const refreshCore = async ({
  deadlineMs = 2 * 3600 * 1000,
  maxArtists = Infinity,
  log = () => {},
  now = Date.now(),
} = {}) =>
  withJobLock(REFRESH_JOB, deadlineMs + 10 * 60 * 1000, async () => {
    const rows = await CatalogCoreArtist.find({ status: 'done' }).sort({ checkedAt: 1 }).lean();
    const known = await knownElsewhere();
    const started = Date.now();
    const summary = { artists: 0, releases: 0, songs: 0, albums: 0, stopped: null };
    for (const row of rows) {
      if (summary.artists >= maxArtists || Date.now() - started > deadlineMs) break;
      try {
        const since = new Date(
          (row.checkedAt || row.doneAt || new Date(now)).getTime() - 3 * 24 * 3600 * 1000,
        );
        const recent = await apple().lookupRaw({
          id: row.appleArtistId,
          entity: 'album',
          sort: 'recent',
          limit: 15,
        });
        const fresh = recent.filter(
          (r) =>
            r.wrapperType === 'collection' &&
            isOwn(r, row.appleName || row.name, row.appleArtistId) &&
            new Date(r.releaseDate) > since &&
            !NOT_THE_ALBUM.test(r.collectionName || ''),
        );
        for (const release of fresh) {
          const tracks = await apple().lookupRaw({
            id: release.collectionId,
            entity: 'song',
            limit: 60,
          });
          const songs = withPopularity(
            pickSongs(tracks, row.appleName || row.name, {
              cap: 40,
              now,
              artistId: row.appleArtistId,
            }),
            () => RECENT_POPULARITY,
          ).map((h) => ({ ...h, popularity: RECENT_POPULARITY }));
          const hits = [...songs];
          if (!/ - Single$/.test(release.collectionName || '')) {
            const album = hitFromResult(release);
            album.popularity = RECENT_POPULARITY;
            hits.push(album);
            summary.albums += 1;
          }
          const { added } = await writeHits(hits, known);
          summary.songs += songs.length ? added : 0;
          summary.releases += 1;
        }
        await CatalogCoreArtist.updateOne({ _id: row._id }, { $set: { checkedAt: new Date(now) } });
        summary.artists += 1;
        if (summary.artists % 25 === 0)
          log(`${summary.artists} artists checked, ${summary.releases} new releases`);
      } catch (err) {
        if (err instanceof ApiError) {
          summary.stopped = err.message;
          log(`stopped: ${err.message}`);
          break;
        }
        throw err;
      }
    }
    return summary;
  });

// ── adding one by hand (admin) ───────────────────────────────────────────────────────────────

const APPLE_LINK =
  /music\.apple\.com\/[a-z]{2}\/(artist|album|song)\/(?:[^/?#]+\/)?(\d+)(?:[^#]*[?&]i=(\d+))?/i;

/** "https://music.apple.com/in/artist/drake/271256" (or album / song, or album?i=song) → { kind, id }. */
export const parseAppleRef = (ref) => {
  const m = String(ref || '').match(APPLE_LINK);
  if (!m) return null;
  const type = m[1].toLowerCase();
  if (type === 'album' && m[3]) return { kind: 'song', id: m[3] };
  return { kind: type, id: m[2] };
};

/**
 * Add one Apple item for an admin. An artist joins the core list at `tier` (the chosen depth) and is
 * imported at once; an album brings its songs; a song is added alone.
 * → { item, row, keys }: the item added (or found); for an artist its work-list row (songs, albums);
 * otherwise the keys of everything written.
 */
export const addAppleItem = async ({ kind, id }, { tier = 'standard' } = {}) => {
  if (kind === 'artist') {
    const found = (await apple().lookupRaw({ id })).find((r) => r.wrapperType === 'artist');
    if (!found) throw new ApiError(404, 'Apple doesn’t know that artist', [], 'ITEM_NOT_FOUND');
    const key = normalizeText(found.artistName);
    const row = await CatalogCoreArtist.findOneAndUpdate(
      { key },
      {
        $set: {
          name: found.artistName,
          appleArtistId: String(found.artistId),
          appleName: found.artistName,
          tier,
        },
        $setOnInsert: { key, group: 'Added by an admin', status: 'pending' },
      },
      { upsert: true, new: true },
    ).lean();
    const result = await importCoreArtist(row);
    await CatalogCoreArtist.updateOne({ _id: row._id }, { $set: result });
    return {
      item: await CatalogItem.findOne({ key: `itunes:artist:${id}` }).lean(),
      row: result,
      keys: [],
    };
  }
  const rows = await apple().lookupRaw({
    id,
    entity: kind === 'album' ? 'song' : undefined,
  });
  const main = rows.find((r) => r.wrapperType === (kind === 'album' ? 'collection' : 'track'));
  if (!main) throw new ApiError(404, 'Apple doesn’t know that item', [], 'ITEM_NOT_FOUND');
  const hits = [hitFromResult(main)];
  if (kind === 'album') {
    hits.push(
      ...rows
        .filter((r) => r.wrapperType === 'track' && r.kind === 'song')
        .slice(0, 40)
        .map(hitFromResult),
    );
  }
  const clean = hits.filter(Boolean).map((h) => ({ ...h, popularity: RECENT_POPULARITY }));
  await writeHits(clean, new Set());
  return {
    item: await CatalogItem.findOne({
      key: `itunes:${clean[0].kind}:${clean[0].providerId}`,
    }).lean(),
    row: null,
    // Everything written: the item itself and (for an album) its songs.
    keys: clean.map((h) => fieldsFromHit(h, { source: 'core' }).key),
  };
};

/** Admin "add to index" for an Apple link (artist, album or song): see addAppleItem. */
export const addAppleRef = async (ref) => {
  const parsed = parseAppleRef(ref);
  return parsed ? (await addAppleItem(parsed)).item : null;
};
