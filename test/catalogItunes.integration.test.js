import { beforeEach, describe, expect, it } from 'vitest';
import CatalogItem from '../src/models/CatalogItem.js';
import { createFromHit, rememberApplePicks, resolveEntry } from '../src/services/catalog/index.js';
import { artwork, hitFromResult } from '../src/services/catalog/itunes.js';
import { __setItunesFixtures, calls } from '../src/services/catalog/itunesMock.js';
import { refreshIndiaCharts } from '../src/services/catalog/charts.js';
import { CHART_FLOOR, rankScore } from '../src/services/catalog/derived.js';
import { saveShadeSchema } from '../src/validation/shadeSchema.js';
import { useTestDb } from './helpers.js';

useTestDb();
beforeEach(() => __setItunesFixtures());

const GODS_PLAN = '1406109863';

describe('Apple results', () => {
  it('maps a song, an album (without " - Single") and an artist', () => {
    const song = hitFromResult({
      wrapperType: 'track',
      kind: 'song',
      trackId: 1,
      trackName: 'Janice STFU',
      artistId: 9,
      artistName: 'Drake',
      releaseDate: '2026-05-15T07:00:00Z',
      primaryGenreName: 'Hip-Hop/Rap',
      artworkUrl100: 'https://is1-ssl.mzstatic.com/image/thumb/a/100x100bb.jpg',
    });
    expect(song).toMatchObject({
      kind: 'song',
      provider: 'itunes',
      providerId: '1',
      title: 'Janice STFU',
      subtitle: 'Drake · 2026',
      year: 2026,
      creatorNames: ['Drake'],
      thumbUrl: 'https://is1-ssl.mzstatic.com/image/thumb/a/300x300bb.jpg',
    });
    const album = hitFromResult({
      wrapperType: 'collection',
      collectionId: 2,
      collectionName: 'Signs - Single',
      artistName: 'Drake',
    });
    expect(album.title).toBe('Signs');
    expect(
      hitFromResult({ wrapperType: 'artist', artistId: 3, artistName: 'Drake' }),
    ).toMatchObject({ kind: 'artist', thumbUrl: null });
    expect(hitFromResult({ wrapperType: 'track', kind: 'music-video' })).toBeNull();
    expect(artwork(null)).toBeNull();
  });
});

describe('picking from Apple', () => {
  it('accepts an Apple id for music, looks it up, and takes the title from Apple', async () => {
    expect(
      saveShadeSchema.validate({
        lists: { songs: [{ provider: 'itunes', providerId: GODS_PLAN }] },
      }).error,
    ).toBeUndefined();
    const item = await resolveEntry('song', { provider: 'itunes', providerId: GODS_PLAN });
    expect(item).toMatchObject({ provider: 'itunes', title: "God's Plan", verified: true });
    expect(item.thumbUrl).toContain('mzstatic.com');
    expect(calls.lookup).toBe(1);
    // The same pick again reuses the item without asking Apple.
    const again = await resolveEntry('song', { provider: 'itunes', providerId: GODS_PLAN });
    expect(String(again._id)).toBe(String(item._id));
    expect(calls.lookup).toBe(1);
  });

  it('asks Apple once for a whole list', async () => {
    const picks = [
      { kind: 'song', entry: { provider: 'itunes', providerId: GODS_PLAN } },
      { kind: 'album', entry: { provider: 'itunes', providerId: '1406109769' } },
      { kind: 'song', entry: { text: 'typed' } },
    ];
    await rememberApplePicks(picks);
    expect(calls.lookup).toBe(1);
    expect((await resolveEntry(picks[0].kind, picks[0].entry)).title).toBe("God's Plan");
    expect((await resolveEntry(picks[1].kind, picks[1].entry)).title).toBe('Scorpion');
    expect(calls.lookup).toBe(1);
    await rememberApplePicks(picks); // all known now
    expect(calls.lookup).toBe(1);
  });

  it('refuses Apple ids for films and books, and unknown ids', async () => {
    await expect(
      resolveEntry('film', { provider: 'itunes', providerId: GODS_PLAN }),
    ).rejects.toMatchObject({ statusCode: 400 });
    await expect(
      resolveEntry('song', { provider: 'itunes', providerId: '42' }),
    ).rejects.toMatchObject({ statusCode: 400 });
  });

  it('reuses the item someone picked from MusicBrainz when it is the same song', async () => {
    const mb = await createFromHit({
      kind: 'song',
      provider: 'musicbrainz',
      providerId: 'mb-gods-plan',
      title: 'God’s Plan',
      subtitle: 'Drake · 2018',
      creatorNames: ['Drake'],
      creatorIds: ['musicbrainz:artist:drake'],
    });
    const viaApple = await resolveEntry('song', { provider: 'itunes', providerId: GODS_PLAN });
    expect(String(viaApple._id)).toBe(String(mb._id));
    expect(await CatalogItem.countDocuments({ kind: 'song' })).toBe(1);
  });

  it('does not merge songs with the same title by another artist', async () => {
    await createFromHit({
      kind: 'song',
      provider: 'musicbrainz',
      providerId: 'mb-other',
      title: "God's Plan",
      subtitle: 'Bars and Melody',
      creatorNames: ['Bars and Melody'],
    });
    const viaApple = await resolveEntry('song', { provider: 'itunes', providerId: GODS_PLAN });
    expect(viaApple.provider).toBe('itunes');
    expect(await CatalogItem.countDocuments({ kind: 'song' })).toBe(2);
  });
});

describe('India chart', () => {
  const chartSong = (id, title, artist, rank) => ({
    kind: 'song',
    provider: 'itunes',
    providerId: id,
    title,
    subtitle: artist,
    creatorNames: [artist],
    creatorIds: [],
    chartRank: rank,
  });

  it('adds chart songs, lifts ones already known, and drops them when they leave', async () => {
    const known = await createFromHit({
      kind: 'song',
      provider: 'musicbrainz',
      providerId: 'mb-ashke',
      title: 'Ashke',
      subtitle: 'Karan Aujla',
      creatorNames: ['Karan Aujla'],
      popularity: 50,
    });
    __setItunesFixtures({
      chart: [
        chartSong('101', 'Ashke', 'Karan Aujla', 1),
        chartSong('102', 'Luxury', 'Cheema Y', 2),
      ],
    });
    const first = await refreshIndiaCharts();
    expect(first).toMatchObject({ charted: 2, added: 1, dropped: 0 });
    const lifted = await CatalogItem.findById(known._id).lean();
    expect(lifted.chartRank).toBe(1);
    expect(lifted.rankScore).toBe(rankScore(50, 0, 1));
    expect(lifted.rankScore).toBeGreaterThan(CHART_FLOOR(100));
    const added = await CatalogItem.findOne({ provider: 'itunes', providerId: '102' }).lean();
    expect(added).toMatchObject({ source: 'chart', chartRank: 2 });

    // Next day Ashke is off the chart: back to its own rank.
    __setItunesFixtures({ chart: [chartSong('102', 'Luxury', 'Cheema Y', 1)] });
    const second = await refreshIndiaCharts();
    expect(second.dropped).toBe(1);
    const back = await CatalogItem.findById(known._id).lean();
    expect(back.chartRank).toBeNull();
    expect(back.rankScore).toBe(rankScore(50, 0));
  });

  it('keeps yesterday’s chart when the feed returns nothing', async () => {
    __setItunesFixtures({ chart: [chartSong('102', 'Luxury', 'Cheema Y', 1)] });
    await refreshIndiaCharts();
    __setItunesFixtures({ chart: [] });
    expect(await refreshIndiaCharts()).toMatchObject({ charted: 0 });
    expect((await CatalogItem.findOne({ providerId: '102' }).lean()).chartRank).toBe(1);
  });
});
