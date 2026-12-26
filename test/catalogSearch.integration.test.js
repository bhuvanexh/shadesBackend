import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import supertest from 'supertest';
import app from '../src/app.js';
import CatalogItem from '../src/models/CatalogItem.js';
import UserShade from '../src/models/UserShade.js';
import { fieldsFromHit } from '../src/services/catalog/index.js';
import { orderResults } from '../src/services/catalog/search.js';
import {
  __setFixtures,
  __setSearchBehaviour,
  searchStats,
} from '../src/services/catalog/mockProvider.js';
import { profile, useTestDb } from './helpers.js';
import { ARTIST_A, TEST_CATALOG } from './fixtures.js';
import { uuid } from './lbFixtures.js';

useTestDb();
const request = supertest(app);
const bearer = (token) => ({ Authorization: `Bearer ${token}` });

beforeAll(() => __setFixtures(TEST_CATALOG));
afterEach(() => __setSearchBehaviour());

let n = 0;
const signUp = async () => {
  n += 1;
  const res = await request
    .post('/api/v1/auth/guest')
    .send({ profile: profile({ username: `searcher_${n}`, h3Cell: null }) });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.data.token;
};

const indexed = (i, kind, title, popularity, extra = {}) =>
  fieldsFromHit(
    {
      kind,
      provider: 'musicbrainz',
      providerId: uuid(i),
      title,
      subtitle: extra.creatorNames?.join(', ') || '',
      creatorNames: extra.creatorNames || [],
      creatorIds: [],
      popularity,
      ...extra,
    },
    { source: 'import' },
  );

const seedIndex = () =>
  CatalogItem.insertMany([
    indexed(1, 'artist', 'Radiohead', 300000),
    indexed(2, 'artist', 'Radio Moscow', 900),
    indexed(3, 'artist', 'Rage Against the Machine', 150000),
    indexed(4, 'song', 'Karma Police', 283000, { creatorNames: ['Radiohead'] }),
    indexed(5, 'song', 'Creep', 226000, { creatorNames: ['Radiohead'] }),
    indexed(6, 'song', 'Creepin', 50000, { creatorNames: ['Metro Boomin'] }),
    indexed(7, 'song', 'Some Song', 900000, { creatorNames: ['Creepy Nuts'] }),
    indexed(8, 'artist', 'Arijit Singh', 5000, { boost: 0 }),
  ]);

const search = (token, kind, q, source) =>
  request
    .get('/api/v1/catalog/search')
    .query({ kind, q, ...(source && { source }) })
    .set(bearer(token));

describe('local search (spec §5.5)', () => {
  it('finds items by word prefix of title and artist, most listened first', async () => {
    await seedIndex();
    const token = await signUp();
    const res = await search(token, 'artist', 'ra', 'local');
    expect(res.status).toBe(200);
    expect(res.body.data.map((i) => i.title)).toEqual([
      'Radiohead',
      'Rage Against the Machine',
      'Radio Moscow',
    ]);
    // Second-word prefixes and multi-word queries.
    expect((await search(token, 'artist', 'sing', 'local')).body.data[0].title).toBe(
      'Arijit Singh',
    );
    expect((await search(token, 'song', 'karma rad', 'local')).body.data[0].title).toBe(
      'Karma Police',
    );
    // Artist words find songs too.
    expect(
      (await search(token, 'song', 'radiohead', 'local')).body.data.map((i) => i.title),
    ).toEqual(['Karma Police', 'Creep']);
    expect(searchStats.calls).toBe(0);
  });

  it('puts an exact title above a much more listened partial match', async () => {
    await seedIndex();
    const token = await signUp();
    const titles = (await search(token, 'song', 'creep', 'local')).body.data.map((i) => i.title);
    expect(titles[0]).toBe('Creep');
    expect(titles).toContain('Some Song');
  });

  it('lists items Shades users picked first, most picked first', async () => {
    await seedIndex();
    await CatalogItem.updateOne({ providerId: uuid(2) }, { $set: { userCount: 2 } });
    await CatalogItem.updateOne({ providerId: uuid(3) }, { $set: { userCount: 5 } });
    const token = await signUp();
    const titles = (await search(token, 'artist', 'ra', 'local')).body.data.map((i) => i.title);
    expect(titles).toEqual(['Rage Against the Machine', 'Radio Moscow', 'Radiohead']);
  });

  it('never returns typed items and ignores one-character queries', async () => {
    await seedIndex();
    const token = await signUp();
    await request
      .put('/api/v1/users/me/shades/music')
      .set(bearer(token))
      .send({ lists: { artists: [{ text: 'Radio Silence Band' }] } });
    const titles = (await search(token, 'artist', 'radio', 'local')).body.data.map((i) => i.title);
    expect(titles).not.toContain('Radio Silence Band');
    expect((await search(token, 'artist', 'r', 'local')).body.data).toEqual([]);
  });
});

describe('live fallback', () => {
  it('skips the provider when local finds 3 or more', async () => {
    await seedIndex();
    const token = await signUp();
    const res = await search(token, 'artist', 'ra');
    expect(res.body.data).toHaveLength(3);
    expect(searchStats.calls).toBe(0);
  });

  it('fills in from the provider below thin local results, without duplicates', async () => {
    await CatalogItem.create(fieldsFromHit({ ...ARTIST_A, popularity: 100 }, { source: 'import' }));
    const token = await signUp();
    const res = await search(token, 'artist', 'prateek');
    expect(searchStats.calls).toBe(1);
    const keys = res.body.data.map((i) => `${i.provider}:${i.providerId}`);
    expect(keys[0]).toBe(`musicbrainz:${ARTIST_A.providerId}`);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('is silent when the provider fails or is slow', async () => {
    await seedIndex();
    const token = await signUp();
    __setSearchBehaviour({ fail: true });
    const failed = await search(token, 'artist', 'arijit');
    expect(failed.status).toBe(200);
    expect(failed.body.data.map((i) => i.title)).toEqual(['Arijit Singh']);
    expect((await search(token, 'artist', 'zzzz', 'live')).body.data).toEqual([]);

    __setSearchBehaviour({ delayMs: 4000 });
    const started = Date.now();
    const slow = await search(token, 'artist', 'radio m');
    expect(slow.status).toBe(200);
    expect(Date.now() - started).toBeLessThan(3500);
    expect(slow.body.data.map((i) => i.title)).toEqual(['Radio Moscow']);
  });

  it('keeps film and book search as before (picked first, then provider)', async () => {
    const token = await signUp();
    const res = await search(token, 'film', 'paris');
    expect(res.body.data[0]).toMatchObject({ kind: 'film', provider: 'tmdb' });
    expect(searchStats.calls).toBe(1);
  });
});

describe('popular on Shades', () => {
  it('shows trending, then most picked, then most listened', async () => {
    await seedIndex();
    await CatalogItem.updateOne(
      { providerId: uuid(2) },
      { $set: { userCount: 1, trendingCount: 1 } },
    );
    await CatalogItem.updateOne({ providerId: uuid(8) }, { $set: { userCount: 4 } });
    const token = await signUp();
    const res = await request.get('/api/v1/catalog/popular?kind=artist').set(bearer(token));
    expect(res.status).toBe(200);
    expect(res.body.data.map((i) => i.title)).toEqual([
      'Radio Moscow',
      'Arijit Singh',
      'Radiohead',
      'Rage Against the Machine',
    ]);
    expect((await request.get('/api/v1/catalog/popular?kind=artist')).status).toBe(401);
  });
});

describe('searching without an account', () => {
  it('answers, up to 60 provider searches a minute from one address', async () => {
    await seedIndex();
    const url = '/api/v1/catalog/search?kind=artist&q=radio';
    const res = await request.get(url);
    expect(res.status).toBe(200);
    expect(res.body.data.map((i) => i.title)).toContain('Radiohead');
    const statuses = [];
    for (let i = 0; i < 60; i += 1) statuses.push((await request.get(url)).status);
    expect(statuses.filter((s) => s === 200)).toHaveLength(59);
    expect(statuses.at(-1)).toBe(429);
  });
});

describe('typed items and addedAt', () => {
  it('gives the same typed item for the same thing written differently', async () => {
    const token = await signUp();
    const save = (text) =>
      request
        .put('/api/v1/users/me/shades/music')
        .set(bearer(token))
        .send({ lists: { songs: [{ text }] } });
    await save('Kasoor - Prateek Kuhad');
    await save('kasoor by Prateek Kuhad (Live)');
    const typed = await CatalogItem.find({ provider: 'text' }).lean();
    expect(typed).toHaveLength(1);
    expect(typed[0].providerId).toBe('kasoor|prateek kuhad');
    expect(typed[0].title).toBe('Kasoor - Prateek Kuhad');
  });

  it('resolves typed text to the verified item it was merged into', async () => {
    const target = await CatalogItem.create(
      fieldsFromHit({ ...ARTIST_A, popularity: 10 }, { source: 'import' }),
    );
    await CatalogItem.updateOne({ _id: target._id }, { $set: { aliases: ['prateek kuhaad'] } });
    const token = await signUp();
    const res = await request
      .put('/api/v1/users/me/shades/music')
      .set(bearer(token))
      .send({ lists: { artists: [{ text: 'Prateek Kuhaad' }] } });
    expect(res.status).toBe(200);
    expect(res.body.data.lists.artists[0].item).toMatchObject({
      provider: 'musicbrainz',
      verified: true,
    });
  });

  it('keeps when an item joined the list across re-saves', async () => {
    const token = await signUp();
    const put = (artists) =>
      request.put('/api/v1/users/me/shades/music').set(bearer(token)).send({ lists: { artists } });
    await put([{ text: 'First Band' }]);
    const first = (await UserShade.findOne().lean()).lists.artists[0].addedAt;
    expect(first).toBeInstanceOf(Date);
    await new Promise((resolve) => setTimeout(resolve, 20));
    await put([{ text: 'Second Band' }, { text: 'First Band' }]);
    const after = (await UserShade.findOne().lean()).lists.artists;
    expect(after[1].addedAt.getTime()).toBe(first.getTime());
    expect(after[0].addedAt.getTime()).toBeGreaterThan(first.getTime());
  });
});

describe('ordering helper', () => {
  it('keeps one row per song', () => {
    const rows = orderResults(
      [
        { _id: 'a', matchKey: 'x', rankScore: 1000, userCount: 0, cleanTitle: 'x' },
        { _id: 'b', matchKey: 'x', rankScore: 10, userCount: 0, cleanTitle: 'x' },
      ],
      'x',
    );
    expect(rows.map((r) => r._id)).toEqual(['a']);
  });
});
