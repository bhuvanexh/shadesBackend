import { beforeEach, describe, expect, it } from 'vitest';
import CatalogItem from '../src/models/CatalogItem.js';
import CatalogCoreArtist from '../src/models/CatalogCoreArtist.js';
import { createFromHit } from '../src/services/catalog/index.js';
import { __setItunesCatalog } from '../src/services/catalog/itunesMock.js';
import {
  addAppleRef,
  coreEntries,
  isMainArtist,
  parseAppleRef,
  pickAlbums,
  pickArtist,
  pickSongs,
  rankPopularity,
  refreshCore,
  runCore,
  syncCoreList,
} from '../src/services/catalog/core.js';
import { useTestDb } from './helpers.js';

useTestDb();

const NOW = new Date('2026-11-29T00:00:00Z').getTime();
const track = (id, name, artist, date = '2015-01-01T00:00:00Z') => ({
  wrapperType: 'track',
  kind: 'song',
  trackId: id,
  trackName: name,
  artistId: 1,
  artistName: artist,
  releaseDate: date,
  artworkUrl100: 'https://is1-ssl.mzstatic.com/image/thumb/a/100x100bb.jpg',
});
const album = (id, name, artist, date = '2015-01-01T00:00:00Z') => ({
  wrapperType: 'collection',
  collectionId: id,
  collectionName: name,
  collectionType: 'Album',
  artistId: 1,
  artistName: artist,
  releaseDate: date,
});

const FILE = {
  tiers: {
    focus: { songs: 3, albums: 2 },
    standard: { songs: 2, albums: 1 },
    limited: { songs: 1, albums: 1 },
  },
  groupTier: { Pop: 'focus', 'South Indian film': 'limited', Punjabi: 'standard' },
  limitedButPopular: ['Sid Sriram'],
  appleIds: {},
  groups: {
    Pop: ['Drake', 'Ed Sheeran'],
    Punjabi: ['Ed Sheeran', 'AP Dhillon'],
    'South Indian film': ['Sid Sriram', 'Chinmayi'],
  },
};

describe('the list', () => {
  it('gives each artist the deepest tier of their groups, and lifts popular limited ones', () => {
    const byName = Object.fromEntries(coreEntries(FILE).map((e) => [e.name, e.tier]));
    expect(byName).toEqual({
      Drake: 'focus',
      'Ed Sheeran': 'focus',
      'AP Dhillon': 'standard',
      'Sid Sriram': 'standard',
      Chinmayi: 'limited',
    });
  });

  it('keeps the real list consistent', async () => {
    const entries = coreEntries();
    expect(entries.length).toBeGreaterThan(400);
    for (const e of entries) expect(['focus', 'standard', 'limited']).toContain(e.tier);
  });
});

describe('choosing songs', () => {
  it('keeps the artist’s own songs in Apple’s order, one per title, no edits or features', () => {
    const results = [
      track(1, 'In My Feelings', 'Drake'),
      track(2, 'In My Feelings', 'Drake'), // the same song again
      track(3, "God's Plan (Slowed + Reverb)", 'Drake'),
      track(4, 'POPSTAR (feat. Drake)', 'DJ Khaled'), // a feature on someone else's song
      track(5, 'Jimmy Cooks (feat. 21 Savage)', 'Drake'),
      track(6, 'Her Loss', 'Drake & 21 Savage'),
      track(7, 'Passionfruit', 'Drake'),
    ];
    const picked = pickSongs(results, 'Drake', { cap: 3, now: NOW });
    expect(picked.map((p) => p.result.trackName)).toEqual([
      'In My Feelings',
      'Jimmy Cooks (feat. 21 Savage)',
      'Her Loss',
    ]);
    expect(picked.map((p) => p.rank)).toEqual([0, 1, 2]);
  });

  it('adds recent songs beyond the cap, but not old ones', () => {
    const results = [
      track(1, 'A', 'Drake', '2010-01-01T00:00:00Z'),
      track(2, 'B', 'Drake', '2011-01-01T00:00:00Z'),
      track(3, 'Old', 'Drake', '2012-01-01T00:00:00Z'),
      track(4, 'Janice STFU', 'Drake', '2026-05-15T00:00:00Z'),
    ];
    const picked = pickSongs(results, 'Drake', { cap: 2, now: NOW });
    expect(picked.map((p) => p.result.trackName)).toEqual(['A', 'B', 'Janice STFU']);
    expect(picked[2].rank).toBeNull();
  });

  it('knows a main artist from a feature, and ranks by Apple position', () => {
    expect(isMainArtist('Drake & 21 Savage', 'Drake')).toBe(true);
    expect(isMainArtist('Tyler, the Creator', 'Tyler, the Creator')).toBe(true);
    expect(isMainArtist('DJ Khaled', 'Drake')).toBe(false);
    expect(isMainArtist('Drake Bell', 'Drake')).toBe(false);
    expect(rankPopularity(0)).toBeGreaterThan(rankPopularity(10));
    expect(rankPopularity(10)).toBeGreaterThan(rankPopularity(100));
  });
});

describe('spellings that differ from the artist name', () => {
  it('keeps songs whose primary artist id is the artist’s, and duets they are credited on', () => {
    const own = (id, name, credit) => ({ ...track(id, name, credit), artistId: 18056692 });
    const results = [
      own(1, 'Baar Baar Din Ye Aaye', 'Mohd. Rafi'),
      { ...track(2, 'Duet', 'Lata Mangeshkar & Mohd. Rafi'), artistId: 99 },
      { ...track(3, 'Someone Else', 'Kishore Kumar'), artistId: 7 },
    ];
    const kept = pickSongs(results, 'Mohd. Rafi', { cap: 10, now: NOW, artistId: 18056692 });
    expect(kept.map((p) => p.result.trackName)).toEqual(['Baar Baar Din Ye Aaye', 'Duet']);
    // Even when the credit is spelled another way, the id says it is theirs.
    expect(
      pickSongs(results, 'Mohammed Rafi', { cap: 10, now: NOW, artistId: 18056692 }),
    ).toHaveLength(1);
  });
});

describe('choosing albums', () => {
  it('skips singles, tributes and repeats, keeps EPs', () => {
    const picked = pickAlbums(
      [
        album(1, 'Scorpion', 'Drake'),
        album(2, 'Scorpion (Deluxe)', 'Drake'),
        album(3, 'Signs - Single', 'Drake'),
        album(4, 'A Tribute to Drake', 'Drake'),
        album(5, 'Care Package - EP', 'Drake'),
        album(6, 'Other Artist Album', 'Someone Else'),
      ],
      'Drake',
      { cap: 5, now: NOW },
    );
    expect(picked.map((p) => p.result.collectionName)).toEqual(['Scorpion', 'Care Package - EP']);
  });
});

describe('matching an artist', () => {
  it('needs the exact name, ignoring case, accents and punctuation', () => {
    const list = [{ artistName: 'Drake Bell' }, { artistName: 'Drake' }];
    expect(pickArtist('drake', list)).toBe(list[1]);
    expect(pickArtist('Shankar–Ehsaan–Loy', [{ artistName: 'Shankar-Ehsaan-Loy' }])).not.toBeNull();
    expect(pickArtist('Prateek Kuhad', list)).toBeNull();
  });
});

describe('building the core set', () => {
  beforeEach(() => {
    __setItunesCatalog({
      artists: [
        {
          wrapperType: 'artist',
          artistId: 271256,
          artistName: 'Drake',
          primaryGenreName: 'Hip-Hop/Rap',
        },
        { wrapperType: 'artist', artistId: 5, artistName: 'Drake Bell', primaryGenreName: 'Pop' },
      ],
      catalog: {
        '271256:song': [
          track(11, 'In My Feelings', 'Drake'),
          track(12, "God's Plan", 'Drake'),
          track(13, 'POPSTAR (feat. Drake)', 'DJ Khaled'),
          track(14, 'One Dance', 'Drake'),
          track(15, 'Passionfruit', 'Drake'),
        ],
        '271256:album': [
          album(21, 'Scorpion', 'Drake'),
          album(22, 'ICEMAN', 'Drake', '2026-05-15T00:00:00Z'),
        ],
      },
    });
  });

  it('imports an artist with songs in Apple’s order, albums and the artist, and is resumable', async () => {
    const out = await runCore({ only: 'Drake', maxArtists: 5 });
    expect(out).toMatchObject({ done: 1, unmatched: 0 });
    const row = await CatalogCoreArtist.findOne({ key: 'drake' }).lean();
    expect(row).toMatchObject({
      status: 'done',
      appleArtistId: '271256',
      genre: 'Hip-Hop/Rap',
      tier: 'focus',
    });
    expect(row.sample[0]).toBe('In My Feelings');

    const songs = await CatalogItem.find({ kind: 'song', source: 'core' })
      .sort({ popularity: -1 })
      .lean();
    expect(songs.map((s) => s.title)).toEqual([
      'In My Feelings',
      "God's Plan",
      'One Dance',
      'Passionfruit',
    ]);
    expect(songs[0].popularity).toBe(rankPopularity(0));
    expect(songs[0].popularity).toBeGreaterThan(songs[3].popularity);
    expect(await CatalogItem.countDocuments({ kind: 'album', source: 'core' })).toBe(2);
    expect(await CatalogItem.countDocuments({ kind: 'artist', title: 'Drake' })).toBe(1);

    // Running again changes nothing (the row is done) and adds no duplicates.
    expect(await runCore({ only: 'Drake' })).toMatchObject({ done: 0 });
    expect(await CatalogItem.countDocuments({ kind: 'song' })).toBe(4);
  });

  it('marks a name with no exact Apple match as unmatched, not as a wrong artist', async () => {
    await syncCoreList();
    await CatalogCoreArtist.create({ name: 'Nobody Known', key: 'nobody known', tier: 'standard' });
    const out = await runCore({ only: 'Nobody Known' });
    expect(out.unmatched).toBe(1);
    expect((await CatalogCoreArtist.findOne({ key: 'nobody known' })).status).toBe('unmatched');
  });

  it('does not add a song someone already picked from another source', async () => {
    const picked = await createFromHit({
      kind: 'song',
      provider: 'musicbrainz',
      providerId: 'mb-gp',
      title: 'God’s Plan',
      subtitle: 'Drake · 2018',
      creatorNames: ['Drake'],
    });
    await runCore({ only: 'Drake' });
    const plans = await CatalogItem.find({ kind: 'song', cleanTitle: picked.cleanTitle }).lean();
    expect(plans).toHaveLength(1);
    expect(plans[0].provider).toBe('musicbrainz');
  });

  it('adds new releases weekly, with their songs, and leaves old ones alone', async () => {
    await runCore({ only: 'Drake' });
    __setItunesCatalog({
      catalog: {
        '271256:album': [
          { ...album(31, 'New Single - Single', 'Drake', '2026-11-27T00:00:00Z') },
          { ...album(32, 'Old Album', 'Drake', '2020-01-01T00:00:00Z') },
        ],
        '31:song': [track(41, 'New Single', 'Drake', '2026-11-27T00:00:00Z')],
      },
    });
    const out = await refreshCore({ now: NOW });
    expect(out).toMatchObject({ artists: 1, releases: 1 });
    expect(await CatalogItem.exists({ key: 'itunes:song:41' })).not.toBeNull();
    expect(await CatalogItem.exists({ key: 'itunes:album:32' })).toBeNull();
    // Singles are songs, not albums.
    expect(await CatalogItem.exists({ key: 'itunes:album:31' })).toBeNull();
  });
});

describe('adding by hand', () => {
  it('reads Apple links', () => {
    expect(parseAppleRef('https://music.apple.com/in/artist/drake/271256')).toEqual({
      kind: 'artist',
      id: '271256',
    });
    expect(parseAppleRef('https://music.apple.com/us/album/scorpion/1406109769')).toEqual({
      kind: 'album',
      id: '1406109769',
    });
    expect(
      parseAppleRef('https://music.apple.com/in/album/gods-plan/1406109769?i=1406109863'),
    ).toEqual({ kind: 'song', id: '1406109863' });
    expect(parseAppleRef('https://musicbrainz.org/artist/abc')).toBeNull();
  });

  it('adds a song from a link', async () => {
    __setItunesCatalog({
      catalog: { '1406109863:self': [track(1406109863, "God's Plan", 'Drake')] },
    });
    const item = await addAppleRef('https://music.apple.com/in/album/x/1406109769?i=1406109863');
    expect(item).toMatchObject({ provider: 'itunes', kind: 'song', title: "God's Plan" });
  });
});

describe('titles and search words', () => {
  it('finds "God’s Plan" by "gods plan", and cleans deluxe labels from album titles', async () => {
    const { searchKeysFor } = await import('../src/services/catalog/normalize.js');
    const keys = searchKeysFor(["God's Plan", 'Drake']);
    expect(keys).toContain('gods');
    expect(keys).toContain('god');
    const { hitFromResult } = await import('../src/services/catalog/itunes.js');
    expect(hitFromResult(album(1, 'Take Care (Deluxe Version)', 'Drake')).title).toBe('Take Care');
    expect(hitFromResult(album(2, 'Care Package - EP', 'Drake')).title).toBe('Care Package');
    expect(hitFromResult(album(3, 'Dark Lane Demo Tapes', 'Drake')).title).toBe(
      'Dark Lane Demo Tapes',
    );
  });
});
