import { beforeAll, describe, expect, it } from 'vitest';
import supertest from 'supertest';
import app from '../src/app.js';
import User from '../src/models/User.js';
import CatalogItem from '../src/models/CatalogItem.js';
import UserShade from '../src/models/UserShade.js';
import { __setFixtures } from '../src/services/catalog/mockProvider.js';
import { profile, useTestDb } from './helpers.js';
import {
  ALBUM,
  ARTIST_A,
  ARTIST_B,
  BOOK,
  DIRECTOR,
  FILM,
  SONG_1,
  SONG_1_LIVE,
  TEST_CATALOG,
  ref,
} from './fixtures.js';

useTestDb();
const request = supertest(app);
const bearer = (token) => ({ Authorization: `Bearer ${token}` });

beforeAll(() => __setFixtures(TEST_CATALOG));

let n = 0;
const signUp = async () => {
  n += 1;
  const res = await request
    .post('/api/v1/auth/guest')
    .send({ profile: profile({ username: `tester_${n}`, h3Cell: null }) });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.data;
};
const save = (token, shade, lists) =>
  request.put(`/api/v1/users/me/shades/${shade}`).set(bearer(token)).send({ lists });
const item = (it) =>
  CatalogItem.findOne({ provider: it.provider, providerId: it.providerId }).lean();

describe('GET /shades', () => {
  it('describes Music, Film, Books and the coming-soon Other shade, publicly', async () => {
    const res = await request.get('/api/v1/shades');
    expect(res.status).toBe(200);
    expect(res.body.data.shades.map((s) => s.id)).toEqual(['music', 'film', 'books']);
    expect(res.body.data.shades[0].lists.map((l) => l.id)).toEqual(['artists', 'albums', 'songs']);
    expect(res.body.data.comingSoon).toEqual([{ id: 'other', name: 'Other', comingSoon: true }]);
  });
});

describe('GET /catalog/search', () => {
  it('is open to someone making their room, and returns public item fields', async () => {
    const res = await request.get('/api/v1/catalog/search?kind=film&q=paris');
    expect(res.status).toBe(200);
    expect(res.body.data[0]).toMatchObject({
      kind: 'film',
      provider: 'tmdb',
      providerId: '655',
      title: 'Paris, Texas',
      thumbUrl: FILM.thumbUrl,
    });
    expect(res.body.data[0]).not.toHaveProperty('creatorIds');
  });

  it('rejects unknown kinds', async () => {
    const { token } = await signUp();
    const res = await request.get('/api/v1/catalog/search?kind=podcast&q=x').set(bearer(token));
    expect(res.status).toBe(400);
  });
});

describe('PUT /users/me/shades/:shade', () => {
  it('saves with one item, rejects zero, and keeps userCount exact across users', async () => {
    const a = await signUp();
    const b = await signUp();

    expect((await save(a.token, 'music', {})).body.code).toBe('SHADE_EMPTY');
    expect((await save(a.token, 'music', { artists: [] })).status).toBe(400);

    const first = await save(a.token, 'music', { artists: [ref(ARTIST_A)] });
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    expect(first.body.data).toMatchObject({ shade: 'music', version: 1, itemCount: 1 });
    expect(first.body.data.lists.artists[0]).toMatchObject({
      rank: 1,
      item: { title: 'Prateek Kuhad' },
    });

    await save(b.token, 'music', { artists: [ref(ARTIST_A), ref(ARTIST_B)] });
    const shared = await item(ARTIST_A);
    expect(shared.userCount).toBe(2);
    expect(await CatalogItem.countDocuments({ providerId: ARTIST_A.providerId })).toBe(1);
    expect((await item(ARTIST_B)).userCount).toBe(1);

    const user = await User.findById(a.user._id).lean();
    expect(user.unlockedShades).toEqual(['music']);
  });

  it('reorder keeps counts, removal decrements, delete and account deletion decrement', async () => {
    const a = await signUp();
    const b = await signUp();
    await save(a.token, 'music', { artists: [ref(ARTIST_A), ref(ARTIST_B)], albums: [ref(ALBUM)] });
    await save(b.token, 'music', { artists: [ref(ARTIST_A)] });

    const reordered = await save(a.token, 'music', {
      artists: [ref(ARTIST_B), ref(ARTIST_A)],
      albums: [ref(ALBUM)],
    });
    expect(reordered.body.data.version).toBe(2);
    expect(reordered.body.data.lists.artists.map((e) => e.item.title)).toEqual([
      'Mitski',
      'Prateek Kuhad',
    ]);
    expect((await item(ARTIST_A)).userCount).toBe(2);

    await save(a.token, 'music', { artists: [ref(ARTIST_B)] });
    expect((await item(ARTIST_A)).userCount).toBe(1);
    expect((await item(ALBUM)).userCount).toBe(0);

    const del = await request.delete('/api/v1/users/me/shades/music').set(bearer(a.token));
    expect(del.status).toBe(200);
    expect((await item(ARTIST_B)).userCount).toBe(0);
    expect((await User.findById(a.user._id).lean()).unlockedShades).toEqual([]);

    await request.delete('/api/v1/users/me').set(bearer(b.token));
    expect((await item(ARTIST_A)).userCount).toBe(0);
  });

  it('two different recordings of the same song resolve to one catalogue item', async () => {
    const a = await signUp();
    const b = await signUp();
    await save(a.token, 'music', { songs: [ref(SONG_1)] });
    const res = await save(b.token, 'music', { songs: [ref(SONG_1_LIVE)] });
    expect(res.body.data.lists.songs[0].item.providerId).toBe(SONG_1.providerId);
    expect(await CatalogItem.countDocuments({ kind: 'song' })).toBe(1);
    expect((await item(SONG_1)).userCount).toBe(2);
  });

  it('adds unverified text items, shared by normalised text, and filters profanity', async () => {
    const a = await signUp();
    const b = await signUp();
    await save(a.token, 'books', { books: [{ text: 'Raag Darbari' }] });
    const res = await save(b.token, 'books', { books: [{ text: '  raag   DARBARI! ' }] });
    expect(res.body.data.lists.books[0].item).toMatchObject({
      title: 'Raag Darbari',
      verified: false,
    });
    expect(await CatalogItem.countDocuments({ provider: 'text' })).toBe(1);
    const bad = await save(a.token, 'books', { authors: [{ text: 'shit' }] });
    expect(bad.status).toBe(400);
  });

  it('rejects bad input: too many, duplicates, wrong list, wrong provider, unknown ids, Other', async () => {
    const { token } = await signUp();
    const six = Array.from({ length: 6 }, () => ({ text: 'x' }));
    expect((await save(token, 'music', { artists: six })).status).toBe(400);
    expect(
      (await save(token, 'music', { artists: [ref(ARTIST_A), ref(ARTIST_A)] })).body.code,
    ).toBe('DUPLICATE_ITEM');
    expect((await save(token, 'music', { films: [ref(FILM)] })).body.code).toBe('UNKNOWN_LIST');
    expect((await save(token, 'film', { films: [ref(ARTIST_A)] })).body.code).toBe('INVALID_ITEM');
    expect(
      (await save(token, 'film', { films: [{ provider: 'tmdb', providerId: '999999' }] })).body
        .code,
    ).toBe('ITEM_NOT_FOUND');
    // The answer names the entry, so the builder can keep the others.
    const oneBad = await save(token, 'film', {
      films: [ref(FILM), { provider: 'tmdb', providerId: '999999' }],
    });
    expect(oneBad.body.details).toEqual({ list: 'films', index: 1 });
    expect((await save(token, 'other', { things: [{ text: 'x' }] })).status).toBe(400);
    // Nothing was saved and nothing counts towards any item.
    expect(await UserShade.countDocuments()).toBe(0);
    expect(await CatalogItem.countDocuments({ userCount: { $gt: 0 } })).toBe(0);
  });

  it('never trusts a title sent by the client', async () => {
    const { token } = await signUp();
    await save(token, 'film', { films: [{ ...ref(FILM), title: 'Forged title' }] });
    expect((await item(FILM)).title).toBe('Paris, Texas');
  });

  it('enriches new items with genres and creators', async () => {
    const { token } = await signUp();
    await save(token, 'film', { films: [ref(FILM)], directors: [ref(DIRECTOR)] });
    const film = await item(FILM);
    expect(film.enrichedAt).toBeTruthy();
    expect(film).toMatchObject({
      genres: ['drama'],
      creatorIds: ['tmdb:director:2725'],
      year: 1984,
    });
  });

  it('shows populated shades on GET /users/me/shades and on profiles', async () => {
    const a = await signUp();
    const b = await signUp();
    await save(a.token, 'books', { books: [ref(BOOK)] });
    await save(a.token, 'film', { films: [ref(FILM)] });
    const mine = await request.get('/api/v1/users/me/shades').set(bearer(a.token));
    expect(mine.body.data.map((s) => s.shade)).toEqual(['film', 'books']);
    // b has no filled shade yet: an open room shows its lists, a closed one the preview only (spec §8).
    const open = await request.get(`/api/v1/users/${a.user.username}`).set(bearer(b.token));
    expect(open.body.data.canViewFull).toBe(false);
    expect(open.body.data.shades.map((s) => s.shade)).toEqual(['film', 'books']);
    await request.patch('/api/v1/users/me').set(bearer(a.token)).send({ openRoom: false });
    const gated = await request.get(`/api/v1/users/${a.user.username}`).set(bearer(b.token));
    expect(gated.body.data.canViewFull).toBe(false);
    expect(gated.body.data).not.toHaveProperty('shades');
    expect(gated.body.data.topItems.books.title).toBe('The God of Small Things');

    await save(b.token, 'music', { artists: [ref(ARTIST_A)] });
    const profileRes = await request.get(`/api/v1/users/${a.user.username}`).set(bearer(b.token));
    expect(profileRes.body.data.shades[1].lists.books[0].item.title).toBe(
      'The God of Small Things',
    );
    expect(JSON.stringify(profileRes.body)).not.toMatch(/itemIds|embedding/);
    expect(await UserShade.countDocuments()).toBe(3);
  });
});
