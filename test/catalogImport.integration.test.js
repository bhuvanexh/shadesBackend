import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import CatalogItem from '../src/models/CatalogItem.js';
import CatalogImportArtist from '../src/models/CatalogImportArtist.js';
import { __setFixtures } from '../src/services/catalog/mockProvider.js';
import { __setListenBrainzFixtures, calls } from '../src/services/catalog/listenbrainzMock.js';
import {
  countIndexed,
  resolveArtistName,
  runImport,
  upsertIndexItems,
} from '../src/services/catalog/importer.js';
import { withJobLock } from '../src/services/catalog/jobLock.js';
import { fieldsFromHit } from '../src/services/catalog/index.js';
import { useTestDb } from './helpers.js';
import { TEST_CATALOG } from './fixtures.js';
import { GUEST, KUHAD, RADIOHEAD, recordingEntry, releaseGroupEntry, uuid } from './lbFixtures.js';

useTestDb();
beforeAll(() => __setFixtures(TEST_CATALOG)); // TEST_CATALOG has Prateek Kuhad (KUHAD) as an artist

const KUHAD_ARTIST = { mbid: KUHAD, name: 'Prateek Kuhad', area: 'India' };

const fixtures = () => ({
  sitewide: {
    artists: {
      all_time: [
        { artist_mbid: RADIOHEAD, artist_name: 'Radiohead', listen_count: 600000 },
        { artist_mbid: '89ad4ac3-39f7-470e-963a-56509c546377', artist_name: 'Various Artists' },
      ],
    },
    recordings: { all_time: [{ artist_mbids: [KUHAD], recording_mbid: uuid(70) }] },
  },
  releaseGroups: {
    [RADIOHEAD]: [
      releaseGroupEntry({ mbid: uuid(1), name: 'OK Computer', users: 357000 }),
      releaseGroupEntry({ mbid: uuid(2), name: 'In Rainbows', users: 277000 }),
      releaseGroupEntry({ mbid: uuid(3), name: 'Creep', type: 'Single', users: 90000 }),
      // Someone else's album that credits Radiohead second: not Radiohead's.
      releaseGroupEntry({
        mbid: uuid(4),
        name: 'Tribute',
        users: 10,
        artist: { mbid: GUEST, name: 'Guest' },
      }),
    ],
    [KUHAD]: [
      releaseGroupEntry({ mbid: uuid(20), name: 'cold/mess', users: 4000, artist: KUHAD_ARTIST }),
    ],
  },
  recordings: {
    [RADIOHEAD]: [
      recordingEntry({ mbid: uuid(10), name: 'Karma Police', users: 283000 }),
      recordingEntry({ mbid: uuid(11), name: 'Karma Police (Live)', users: 1000 }),
      recordingEntry({
        mbid: uuid(12),
        name: 'Duet',
        users: 500,
        artists: [
          { mbid: RADIOHEAD, name: 'Radiohead' },
          { mbid: GUEST, name: 'Guest' },
        ],
      }),
    ],
    [KUHAD]: [
      recordingEntry({
        mbid: uuid(21),
        name: 'cold/mess',
        users: 3000,
        artists: [{ mbid: KUHAD, name: 'Prateek Kuhad' }],
      }),
    ],
  },
  popularity: { artist: { [RADIOHEAD]: 300000, [KUHAD]: 5000, [GUEST]: 100 } },
});

beforeEach(() => __setListenBrainzFixtures(fixtures()));

describe('music index importer (spec §5.5)', () => {
  it('imports top albums and songs per artist with listeners, covers and search keys', async () => {
    const summary = await runImport({ target: 1000 });
    expect(summary.failed).toBe(0);

    const items = await CatalogItem.find().lean();
    const titles = items.map((i) => `${i.kind}:${i.title}`).sort();
    expect(titles).toEqual(
      [
        'artist:Radiohead',
        'album:OK Computer',
        'album:In Rainbows',
        'song:Karma Police',
        'song:Duet',
        'artist:Prateek Kuhad',
        'album:cold/mess',
        'song:cold/mess',
        'artist:Guest', // a collaborator, imported from the work list
      ].sort(),
    );

    const ok = items.find((i) => i.title === 'OK Computer');
    expect(ok).toMatchObject({
      source: 'import',
      verified: true,
      popularity: 357000,
      userCount: 0,
      genres: ['art rock'],
      creatorNames: ['Radiohead'],
    });
    expect(ok.thumbUrl).toMatch(/^https:\/\/coverartarchive\.org\/release\/.+-250\.jpg$/);
    expect(ok.searchKeys).toEqual(expect.arrayContaining(['ok', 'comp', 'radiohead']));
    expect(ok.enrichedAt).toBeInstanceOf(Date);

    // One row per song: the live recording is the same song.
    const karma = items.filter((i) => i.kind === 'song' && i.cleanTitle === 'karma police');
    expect(karma).toHaveLength(1);
    expect(karma[0].providerId).toBe(uuid(10));

    expect(items.find((i) => i.kind === 'artist' && i.title === 'Radiohead')).toMatchObject({
      subtitle: 'United Kingdom',
      popularity: 300000,
    });
    expect(await CatalogImportArtist.countDocuments({ status: 'done' })).toBe(3);
    // Placeholder artists never join the work list.
    expect(await CatalogImportArtist.countDocuments({ name: 'Various Artists' })).toBe(0);
  });

  it('puts the starter list first and records names it could not resolve', async () => {
    await runImport({ target: 1000, maxArtists: 1 });
    const firstFetched = calls.find((c) => c[0] === 'release-groups');
    expect(firstFetched[1]).toBe(KUHAD); // seed beats the far more listened Radiohead
    const seed = await CatalogImportArtist.findOne({ mbid: KUHAD }).lean();
    expect(seed.source).toBe('seed');
  });

  it('resolves starter names only on an exact match, preferring a single Indian artist', () => {
    const hit = (title, country, id) => ({ kind: 'artist', title, country, providerId: id });
    expect(resolveArtistName('KK', [hit('KK', 'US', 'a'), hit('KK', 'IN', 'b')]).providerId).toBe(
      'b',
    );
    expect(resolveArtistName('KK', [hit('KK', 'US', 'a'), hit('KK', 'GB', 'b')])).toBeNull();
    expect(resolveArtistName('The Local Train', [hit('Local Train', 'IN', 'c')]).providerId).toBe(
      'c',
    );
    expect(resolveArtistName('Agam', [hit('Agami', 'IN', 'd')])).toBeNull();
  });

  it('is resumable: a second run carries on without refetching finished artists', async () => {
    await runImport({ target: 1000, maxArtists: 1 });
    expect(await CatalogImportArtist.countDocuments({ status: 'done' })).toBe(1);
    __setListenBrainzFixtures(fixtures());
    await runImport({ target: 1000 });
    const fetched = calls.filter((c) => c[0] === 'release-groups').map((c) => c[1]);
    expect(fetched).not.toContain(KUHAD);
    expect(fetched).toContain(RADIOHEAD);
  });

  it('stops at the target', async () => {
    await runImport({ target: 2 });
    expect(await CatalogImportArtist.countDocuments({ status: 'done' })).toBe(1);
    expect(await countIndexed()).toBeGreaterThanOrEqual(2);
  });

  it('refreshes items people already picked without losing picks, boosts or aliases', async () => {
    // A song someone picked through live search, under another recording of the same song.
    const picked = await CatalogItem.create({
      ...fieldsFromHit({
        kind: 'song',
        provider: 'musicbrainz',
        providerId: uuid(99),
        title: 'Karma Police',
        creatorIds: [`musicbrainz:artist:${RADIOHEAD}`],
        creatorNames: ['Radiohead'],
        matchKey: `karma police|musicbrainz:artist:${RADIOHEAD}`,
      }),
      userCount: 3,
      boost: 1,
      aliases: ['karma polise'],
    });
    await upsertIndexItems([
      {
        kind: 'song',
        provider: 'musicbrainz',
        providerId: uuid(10),
        title: 'Karma Police',
        creatorIds: [`musicbrainz:artist:${RADIOHEAD}`],
        creatorNames: ['Radiohead'],
        matchKey: `karma police|musicbrainz:artist:${RADIOHEAD}`,
        thumbUrl: 'https://coverartarchive.org/release/x/1-250.jpg',
        popularity: 283000,
      },
    ]);
    const songs = await CatalogItem.find({ kind: 'song' }).lean();
    expect(songs).toHaveLength(1);
    expect(songs[0]).toMatchObject({
      _id: picked._id,
      userCount: 3,
      boost: 1,
      aliases: ['karma polise'],
      popularity: 283000,
      rankScore: (283000 + 100) * 10,
      thumbUrl: 'https://coverartarchive.org/release/x/1-250.jpg',
    });
  });

  it('retries a failed artist on a later run, not straight away', async () => {
    __setListenBrainzFixtures({ ...fixtures(), fail: { [KUHAD]: 'error' } });
    const summary = await runImport({ target: 1000 });
    expect(summary.failed).toBe(1);
    expect(calls.filter((c) => c[0] === 'release-groups' && c[1] === KUHAD)).toHaveLength(1);
    expect(await CatalogImportArtist.findOne({ mbid: KUHAD }).lean()).toMatchObject({
      status: 'pending',
      attempts: 1,
    });
  });

  it('stops without marking artists when ListenBrainz wants a token', async () => {
    __setListenBrainzFixtures({ ...fixtures(), fail: { '*': 'token' } });
    const summary = await runImport({ target: 1000 });
    expect(summary).toMatchObject({ artists: 0, failed: 0 });
    expect(summary.stopped).toMatch(/token/);
    expect(await CatalogImportArtist.countDocuments({ attempts: { $gt: 0 } })).toBe(0);
  });

  it('runs one import at a time', async () => {
    await expect(
      withJobLock('catalog-import', 60_000, () => runImport({ target: 1000 })),
    ).rejects.toThrow(/already running/);
  });
});
