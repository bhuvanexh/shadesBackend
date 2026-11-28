import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import supertest from 'supertest';
import app from '../src/app.js';
import User from '../src/models/User.js';
import UserShade from '../src/models/UserShade.js';
import CatalogItem from '../src/models/CatalogItem.js';
import CatalogMatchReview from '../src/models/CatalogMatchReview.js';
import CatalogImportArtist from '../src/models/CatalogImportArtist.js';
import AdminAction from '../src/models/AdminAction.js';
import { signToken } from '../src/utils/jwt.js';
import { fieldsFromHit } from '../src/services/catalog/index.js';
import { resolveTyped } from '../src/services/catalog/index.js';
import { recountItems } from '../src/services/catalog/index.js';
import { __setFixtures, __setRecentReleases } from '../src/services/catalog/mockProvider.js';
import { __setListenBrainzFixtures } from '../src/services/catalog/listenbrainzMock.js';
import {
  recountTrending,
  checkNewReleases,
  refreshPopularity,
} from '../src/services/catalog/freshness.js';
import { SAKET_CELL, useTestDb } from './helpers.js';
import { ALBUM, ARTIST_A, ARTIST_B, TEST_CATALOG } from './fixtures.js';
import { uuid } from './lbFixtures.js';

useTestDb();
const request = supertest(app);
const as = (u) => ({
  Authorization: `Bearer ${signToken({ id: String(u._id) }, { guest: false })}`,
});
beforeAll(() => __setFixtures(TEST_CATALOG));
beforeEach(() => {
  __setListenBrainzFixtures({});
  __setRecentReleases({});
});

let n = 0;
const person = (over = {}) => {
  n += 1;
  return User.create({
    role: 'user',
    googleSub: `g-${n}`,
    email: `c${n}@example.com`,
    username: `catalog_${n}`,
    avatarId: 'av03',
    ageConfirmedAt: new Date(),
    location: { h3Cell: SAKET_CELL, localityName: 'Saket' },
    ...over,
  });
};
const list = async (user, list, items, extra = {}) => {
  await UserShade.create({
    userId: user._id,
    shade: 'music',
    lists: { [list]: items.map((it, i) => ({ itemId: it._id, rank: i + 1, ...extra })) },
    itemIds: items.map((it) => it._id),
  });
  await recountItems(items.map((it) => it._id));
};
const api = (u) => ({
  get: (p) => request.get(`/api/v1/admin/catalog${p}`).set(as(u)),
  post: (p, body = {}) => request.post(`/api/v1/admin/catalog${p}`).set(as(u)).send(body),
  patch: (p, body) => request.patch(`/api/v1/admin/catalog${p}`).set(as(u)).send(body),
});

describe('admin catalogue API (spec §5.5)', () => {
  it('is admin only', async () => {
    const user = await person();
    expect((await request.get('/api/v1/admin/catalog/status')).status).toBe(401);
    expect((await api(user).get('/status')).status).toBe(403);
    expect((await api(user).post('/jobs/reconcile')).status).toBe(403);
  });

  it('reports index, typed items, reviews and jobs', async () => {
    const boss = await person({ role: 'admin' });
    await CatalogItem.create(fieldsFromHit({ ...ARTIST_A, popularity: 9 }, { source: 'import' }));
    await resolveTyped('artist', 'Some Band');
    const res = await api(boss).get('/status');
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      target: 50000,
      musicIndexed: 1,
      indexed: { artist: { total: 1, bySource: { import: 1 } } },
      typed: { artist: { total: 1, listed: 0, merged: 0 } },
      jobs: { import: { lastRun: null, running: false } },
    });
  });

  it('merges a pending review into the picked candidate, then undoes it', async () => {
    const boss = await person({ role: 'admin' });
    const fan = await person();
    const verified = await CatalogItem.create(fieldsFromHit(ARTIST_A, { source: 'import' }));
    const typed = await resolveTyped('artist', 'P. Kuhad');
    await list(fan, 'artists', [typed]);
    const review = await CatalogMatchReview.create({
      type: 'match',
      kind: 'artist',
      itemId: typed._id,
      candidates: [{ itemId: verified._id, title: 'Prateek Kuhad', reason: 'close' }],
    });

    const listed = await api(boss).get('/reviews');
    expect(listed.body.data.total).toBe(1);
    expect(listed.body.data.reviews[0]).toMatchObject({
      type: 'match',
      typed: { title: 'P. Kuhad', userCount: 1 },
      candidates: [{ reason: 'close', item: { title: 'Prateek Kuhad' } }],
    });

    const candidateId = listed.body.data.reviews[0].candidates[0].id;
    const merged = await api(boss).post(`/reviews/${review._id}/merge`, { candidateId });
    expect(merged.status, JSON.stringify(merged.body)).toBe(200);
    expect(merged.body.data).toMatchObject({
      status: 'merged',
      mergedTo: { title: 'Prateek Kuhad' },
    });
    expect((await CatalogItem.findById(verified._id).lean()).userCount).toBe(1);
    // Admin merges are audited by the admin middleware, not as a job.
    expect(await AdminAction.countDocuments({ via: 'api', action: /reviews\/:id\/merge/ })).toBe(1);
    expect(await AdminAction.countDocuments({ via: 'job' })).toBe(0);

    expect((await api(boss).post(`/reviews/${review._id}/merge`, { candidateId })).status).toBe(
      409,
    );

    const undone = await api(boss).post(`/reviews/${review._id}/undo`);
    expect(undone.status).toBe(200);
    expect(await CatalogItem.findById(typed._id).lean()).toMatchObject({
      userCount: 1,
      mergedInto: null,
      reconcile: { attempts: 99 },
    });
  });

  it('dismisses a review so the typed item is not checked again', async () => {
    const boss = await person({ role: 'admin' });
    const typed = await resolveTyped('artist', 'Garage Band');
    const review = await CatalogMatchReview.create({
      type: 'match',
      kind: 'artist',
      itemId: typed._id,
      candidates: [{ hit: { ...ARTIST_B }, title: 'Mitski', reason: 'close' }],
    });
    const res = await api(boss).post(`/reviews/${review._id}/dismiss`);
    expect(res.body.data.status).toBe('dismissed');
    expect((await CatalogItem.findById(typed._id).lean()).reconcile.attempts).toBe(99);
    expect((await api(boss).post('/reviews/not-an-id/dismiss')).status).toBe(404);
  });

  it('adds to the index by MusicBrainz link and boosts items', async () => {
    const boss = await person({ role: 'admin' });
    __setListenBrainzFixtures({ popularity: { artist: { [ARTIST_A.providerId]: 777 } } });
    const added = await api(boss).post('/index', {
      ref: `https://musicbrainz.org/artist/${ARTIST_A.providerId}`,
    });
    expect(added.status, JSON.stringify(added.body)).toBe(200);
    expect(added.body.data).toMatchObject({
      title: 'Prateek Kuhad',
      source: 'admin',
      popularity: 777,
    });
    // Artists jump the importer's queue so their top albums and songs follow.
    expect(await CatalogImportArtist.findOne({ mbid: ARTIST_A.providerId }).lean()).toMatchObject({
      source: 'admin',
      status: 'pending',
    });
    expect((await api(boss).post('/index', { ref: 'not a link' })).status).toBe(400);
    expect(
      (await api(boss).post('/index', { ref: ALBUM.providerId, kind: 'album' })).body.data.title,
    ).toBe('cold/mess');

    const found = await api(boss).get('/items?kind=artist&q=prat');
    expect(found.body.data.map((i) => i.title)).toEqual(['Prateek Kuhad']);
    const boosted = await api(boss).patch(`/items/${added.body.data.id}`, { boost: 2 });
    expect(boosted.body.data.boost).toBe(2);
    expect((await CatalogItem.findById(added.body.data.id).lean()).rankScore).toBe(
      (777 + 100) * 100,
    );
    expect((await api(boss).patch(`/items/${added.body.data.id}`, { boost: 7 })).status).toBe(400);
  });

  it('runs jobs on demand (inline without a worker) and rejects unknown ones', async () => {
    const boss = await person({ role: 'admin' });
    const res = await api(boss).post('/jobs/trending');
    expect(res.body.data).toMatchObject({ job: 'trending', result: { items: 0 } });
    expect((await api(boss).post('/jobs/nope')).status).toBe(404);
  });
});

describe('freshness jobs', () => {
  it('counts picks of the last 7 days as trending', async () => {
    const a = await person();
    const b = await person();
    const item = await CatalogItem.create(fieldsFromHit(ARTIST_A));
    const old = await CatalogItem.create(fieldsFromHit(ARTIST_B));
    await list(a, 'artists', [item], { addedAt: new Date() });
    await list(b, 'artists', [item, old], { addedAt: new Date(Date.now() - 30 * 86400000) });
    await CatalogItem.updateOne({ _id: old._id }, { $set: { trendingCount: 5 } });
    expect(await recountTrending()).toMatchObject({ items: 1 });
    expect((await CatalogItem.findById(item._id).lean()).trendingCount).toBe(1);
    expect((await CatalogItem.findById(old._id).lean()).trendingCount).toBe(0);
  });

  it('refreshes listeners and keeps boosts in the rank', async () => {
    const item = await CatalogItem.create({ ...fieldsFromHit(ARTIST_A), boost: 1 });
    __setListenBrainzFixtures({ popularity: { artist: { [ARTIST_A.providerId]: 4900 } } });
    expect(await refreshPopularity()).toMatchObject({ checked: 1, updated: 1 });
    expect(await CatalogItem.findById(item._id).lean()).toMatchObject({
      popularity: 4900,
      rankScore: 50000,
    });
  });

  it('adds new albums by indexed and picked artists', async () => {
    await CatalogItem.create(fieldsFromHit(ARTIST_A, { source: 'import' }));
    __setRecentReleases({
      [ARTIST_A.providerId]: [{ ...ALBUM, providerId: uuid(77), title: 'New Record' }],
    });
    expect(await checkNewReleases()).toMatchObject({ artists: 1, found: 1, inserted: 1 });
    expect(await CatalogItem.findOne({ title: 'New Record' }).lean()).toMatchObject({
      kind: 'album',
      source: 'import',
    });
  });
});
