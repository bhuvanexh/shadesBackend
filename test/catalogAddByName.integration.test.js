import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import supertest from 'supertest';
import app from '../src/app.js';
import User from '../src/models/User.js';
import CatalogItem from '../src/models/CatalogItem.js';
import CatalogCoreArtist from '../src/models/CatalogCoreArtist.js';
import { signToken } from '../src/utils/jwt.js';
import { createFromHit } from '../src/services/catalog/index.js';
import { __setFixtures } from '../src/services/catalog/mockProvider.js';
import * as itunesMock from '../src/services/catalog/itunesMock.js';
import { SAKET_CELL, useTestDb } from './helpers.js';
import { ALBUM, ARTIST_A, BOOK, DIRECTOR, FILM, SONG_1, TEST_CATALOG } from './fixtures.js';

useTestDb();
const request = supertest(app);
const as = (u) => ({
  Authorization: `Bearer ${signToken({ id: String(u._id) }, { guest: false })}`,
});

let n = 0;
const person = (over = {}) => {
  n += 1;
  return User.create({
    role: 'user',
    googleSub: `gn-${n}`,
    email: `n${n}@example.com`,
    username: `byname_${n}`,
    avatarId: 'av03',
    ageConfirmedAt: new Date(),
    location: { h3Cell: SAKET_CELL, localityName: 'Saket' },
    ...over,
  });
};
const api = (u) => ({
  lookup: (kind, q) => request.get('/api/v1/admin/catalog/lookup').query({ kind, q }).set(as(u)),
  add: (body) => request.post('/api/v1/admin/catalog/add-by-name').set(as(u)).send(body),
});

// Apple's side: Drake with a few songs and albums.
const ARTIST = {
  wrapperType: 'artist',
  artistId: 271256,
  artistName: 'Drake',
  primaryGenreName: 'Hip-Hop/Rap',
};
const track = (id, name, date = '2018-01-19T08:00:00Z') => ({
  wrapperType: 'track',
  kind: 'song',
  trackId: id,
  trackName: name,
  artistId: 271256,
  artistName: 'Drake',
  releaseDate: date,
  primaryGenreName: 'Hip-Hop/Rap',
  artworkUrl100: 'https://is1-ssl.mzstatic.com/image/thumb/a/100x100bb.jpg',
});
const collection = (id, name, date = '2018-06-29T07:00:00Z') => ({
  wrapperType: 'collection',
  collectionId: id,
  collectionName: name,
  collectionType: 'Album',
  artistId: 271256,
  artistName: 'Drake',
  releaseDate: date,
  primaryGenreName: 'Hip-Hop/Rap',
});
const GODS_PLAN = track(1406109863, "God's Plan");
const SCORPION = collection(1406109769, 'Scorpion');

beforeAll(() => __setFixtures(TEST_CATALOG));
beforeEach(() => {
  itunesMock.__setItunesFixtures({
    results: [ARTIST, GODS_PLAN, SCORPION, track(5, 'Nice For What')],
  });
  itunesMock.__setItunesCatalog({
    artists: [ARTIST],
    catalog: {
      '271256:song': [GODS_PLAN, track(5, 'Nice For What'), track(6, 'In My Feelings')],
      '271256:album': [SCORPION, collection(7, 'Take Care', '2011-11-15T08:00:00Z')],
      // Apple lists the album itself first, then its songs.
      [`${SCORPION.collectionId}:song`]: [SCORPION, GODS_PLAN, track(5, 'Nice For What')],
      [`${GODS_PLAN.trackId}:self`]: [GODS_PLAN],
    },
  });
});

describe('add by name: search (Phase 12d)', () => {
  it('is admin only and needs a kind and a name', async () => {
    const user = await person();
    expect((await api(user).lookup('song', 'drake')).status).toBe(403);
    const boss = await person({ role: 'admin' });
    expect((await api(boss).lookup('nope', 'drake')).status).toBe(400);
    expect((await api(boss).lookup('song', '')).status).toBe(400);
  });

  it('finds Apple songs and marks the ones the database already has', async () => {
    const boss = await person({ role: 'admin' });
    const before = await api(boss).lookup('song', "god's plan");
    expect(before.body.data.results[0]).toMatchObject({
      provider: 'itunes',
      title: "God's Plan",
      existing: null,
    });
    const mine = await createFromHit({
      kind: 'song',
      provider: 'itunes',
      providerId: String(GODS_PLAN.trackId),
      title: "God's Plan",
      creatorNames: ['Drake'],
    });
    const after = await api(boss).lookup('song', "god's plan");
    expect(after.body.data.results[0].existing).toMatchObject({ id: String(mine._id) });
  });

  it('adds MusicBrainz matches that Apple lacks, without repeating what both have', async () => {
    const boss = await person({ role: 'admin' });
    const res = await api(boss).lookup('artist', 'prateek');
    const { results } = res.body.data;
    expect(results.map((r) => r.provider)).toEqual(['musicbrainz']);
    expect(results[0].title).toBe('Prateek Kuhad');
    const mixed = await api(boss).lookup('artist', 'drake');
    expect(mixed.body.data.results.filter((r) => r.title === 'Drake')).toHaveLength(1);
  });

  it('still answers from MusicBrainz when Apple is not answering', async () => {
    const boss = await person({ role: 'admin' });
    const spy = vi.spyOn(itunesMock, 'searchApple').mockRejectedValue(new Error('limited'));
    const res = await api(boss).lookup('artist', 'prateek');
    spy.mockRestore();
    expect(res.status).toBe(200);
    expect(res.body.data.unavailable).toEqual(['apple']);
    expect(res.body.data.results[0].title).toBe('Prateek Kuhad');
  });

  it('searches films and books too', async () => {
    const boss = await person({ role: 'admin' });
    expect((await api(boss).lookup('film', 'paris')).body.data.results[0]).toMatchObject({
      provider: 'tmdb',
      title: 'Paris, Texas',
    });
    expect((await api(boss).lookup('book', 'small things')).body.data.results[0].provider).toBe(
      'openlibrary',
    );
  });
});

describe('add by name: adding (Phase 12d)', () => {
  it('adds an Apple artist with their songs and albums at the chosen depth, slightly boosted', async () => {
    const boss = await person({ role: 'admin' });
    const res = await api(boss).add({
      kind: 'artist',
      provider: 'itunes',
      providerId: '271256',
      tier: 'limited',
    });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      created: true,
      item: { title: 'Drake', kind: 'artist', boost: 1 },
    });
    expect(res.body.data.counts.songs).toBeGreaterThan(0);
    const row = await CatalogCoreArtist.findOne({ appleArtistId: '271256' }).lean();
    expect(row).toMatchObject({ tier: 'limited', status: 'done' });
    const items = await CatalogItem.find({ creatorIds: 'itunes:artist:271256' }).lean();
    expect(items.length).toBeGreaterThan(0);
    expect(items.every((i) => i.boost === 1)).toBe(true);
    expect(res.body.data.boosted).toBeGreaterThanOrEqual(items.length + 1);
  });

  it('a deeper depth for an artist already there brings more of their catalogue', async () => {
    const boss = await person({ role: 'admin' });
    const body = { kind: 'artist', provider: 'itunes', providerId: '271256' };
    await api(boss).add({ ...body, tier: 'limited' });
    const small = await CatalogItem.countDocuments({ creatorIds: 'itunes:artist:271256' });
    await api(boss).add({ ...body, tier: 'focus' });
    const big = await CatalogItem.countDocuments({ creatorIds: 'itunes:artist:271256' });
    expect(big).toBeGreaterThanOrEqual(small);
    expect((await CatalogCoreArtist.findOne({ appleArtistId: '271256' }).lean()).tier).toBe(
      'focus',
    );
  });

  it('adds an Apple song alone, and an album with its songs', async () => {
    const boss = await person({ role: 'admin' });
    const song = await api(boss).add({
      kind: 'song',
      provider: 'itunes',
      providerId: String(GODS_PLAN.trackId),
    });
    expect(song.body.data).toMatchObject({
      created: true,
      item: { title: "God's Plan", boost: 1 },
    });
    expect(await CatalogItem.countDocuments({ kind: 'song' })).toBe(1);

    const rec = await api(boss).add({
      kind: 'album',
      provider: 'itunes',
      providerId: String(SCORPION.collectionId),
    });
    expect(rec.body.data).toMatchObject({ created: true, item: { title: 'Scorpion' } });
    expect(rec.body.data.counts.songs).toBe(2);
    expect(await CatalogItem.countDocuments({ kind: 'song' })).toBe(2);
  });

  it('adding what exists reports it, adds nothing and never lowers a higher boost', async () => {
    const boss = await person({ role: 'admin' });
    const body = { kind: 'song', provider: 'itunes', providerId: String(GODS_PLAN.trackId) };
    const first = await api(boss).add(body);
    await CatalogItem.updateOne({ _id: first.body.data.item.id }, { $set: { boost: 3 } });
    const again = await api(boss).add(body);
    expect(again.body.data).toMatchObject({ created: false, item: { boost: 3 }, boosted: 0 });
    expect(await CatalogItem.countDocuments({ kind: 'song' })).toBe(1);
  });

  it('reuses a song someone already picked under another provider', async () => {
    const boss = await person({ role: 'admin' });
    const picked = await createFromHit(SONG_1);
    itunesMock.__setItunesFixtures({
      results: [
        track(900, 'Kasoor'),
        { ...track(900, 'Kasoor'), artistName: 'Prateek Kuhad', artistId: 3 },
      ],
    });
    const res = await api(boss).add({ kind: 'song', provider: 'itunes', providerId: '900' });
    expect(res.status).toBe(200);
    expect(res.body.data.created).toBe(false);
    expect(res.body.data.item.id).toBe(String(picked._id));
    expect(await CatalogItem.countDocuments({ kind: 'song' })).toBe(1);
  });

  it('adds a film with its director, both slightly boosted', async () => {
    const boss = await person({ role: 'admin' });
    const res = await api(boss).add({
      kind: 'film',
      provider: 'tmdb',
      providerId: FILM.providerId,
    });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      created: true,
      item: { title: 'Paris, Texas', boost: 1, source: 'admin' },
    });
    expect(res.body.data.related).toHaveLength(1);
    expect(res.body.data.related[0]).toMatchObject({
      created: true,
      item: { title: DIRECTOR.title, kind: 'director', boost: 1 },
    });
    const again = await api(boss).add({
      kind: 'film',
      provider: 'tmdb',
      providerId: FILM.providerId,
    });
    expect(again.body.data.created).toBe(false);
    expect(again.body.data.related[0].created).toBe(false);
    expect(await CatalogItem.countDocuments({ kind: 'director' })).toBe(1);
  });

  it('adds a book; an author the source cannot give is left out, not an error', async () => {
    const boss = await person({ role: 'admin' });
    const res = await api(boss).add({
      kind: 'book',
      provider: 'openlibrary',
      providerId: BOOK.providerId,
    });
    expect(res.status).toBe(200);
    expect(res.body.data.item).toMatchObject({ title: BOOK.title, boost: 1 });
    expect(res.body.data.related).toEqual([]);
  });

  it('adds a MusicBrainz result the same way as pasting its link', async () => {
    const boss = await person({ role: 'admin' });
    const res = await api(boss).add({
      kind: 'album',
      provider: 'musicbrainz',
      providerId: ALBUM.providerId,
    });
    expect(res.status).toBe(200);
    expect(res.body.data.item).toMatchObject({ title: 'cold/mess', boost: 1 });
    const artist = await api(boss).add({
      kind: 'artist',
      provider: 'musicbrainz',
      providerId: ARTIST_A.providerId,
    });
    expect(artist.body.data.item.title).toBe('Prateek Kuhad');
  });

  it('refuses a provider that does not serve the kind, and an id that does not exist', async () => {
    const boss = await person({ role: 'admin' });
    expect(
      (await api(boss).add({ kind: 'film', provider: 'itunes', providerId: '1' })).status,
    ).toBe(400);
    expect(
      (await api(boss).add({ kind: 'film', provider: 'tmdb', providerId: '999999' })).status,
    ).toBe(404);
    expect(
      (await api(boss).add({ kind: 'song', provider: 'itunes', providerId: '424242' })).status,
    ).toBe(404);
    expect(
      (await api(boss).add({ kind: 'artist', provider: 'itunes', providerId: '1', tier: 'huge' }))
        .status,
    ).toBe(400);
  });

  it('is admin only', async () => {
    const user = await person();
    const res = await api(user).add({
      kind: 'film',
      provider: 'tmdb',
      providerId: FILM.providerId,
    });
    expect(res.status).toBe(403);
  });
});
