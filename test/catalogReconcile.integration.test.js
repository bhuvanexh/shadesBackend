import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import supertest from 'supertest';
import app from '../src/app.js';
import CatalogItem from '../src/models/CatalogItem.js';
import CatalogMatchReview from '../src/models/CatalogMatchReview.js';
import UserShade from '../src/models/UserShade.js';
import AdminAction from '../src/models/AdminAction.js';
import { fieldsFromHit } from '../src/services/catalog/index.js';
import { runReconcile, findNearDuplicates } from '../src/services/catalog/reconcile.js';
import { undoMerge } from '../src/services/catalog/merge.js';
import { __setFixtures } from '../src/services/catalog/mockProvider.js';
import { __setListenBrainzFixtures } from '../src/services/catalog/listenbrainzMock.js';
import { profile, useTestDb } from './helpers.js';
import { ARTIST_A, ARTIST_B, TEST_CATALOG } from './fixtures.js';
import { uuid } from './lbFixtures.js';

useTestDb();
const request = supertest(app);
const bearer = (token) => ({ Authorization: `Bearer ${token}` });

beforeAll(() => __setFixtures(TEST_CATALOG));
beforeEach(() => __setListenBrainzFixtures({}));

let n = 0;
const signUp = async () => {
  n += 1;
  const res = await request
    .post('/api/v1/auth/guest')
    .send({ profile: profile({ username: `typist_${n}`, h3Cell: null }) });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.data;
};
const saveMusic = (token, lists) =>
  request.put('/api/v1/users/me/shades/music').set(bearer(token)).send({ lists });
const ref = (it) => ({ provider: it.provider, providerId: it.providerId });

const indexItem = (hit, popularity) =>
  CatalogItem.create(fieldsFromHit({ ...hit, popularity }, { source: 'import' }));

const KASOOR = {
  kind: 'song',
  provider: 'musicbrainz',
  providerId: uuid(50),
  title: 'Kasoor',
  subtitle: 'Prateek Kuhad',
  creatorIds: [`musicbrainz:artist:${ARTIST_A.providerId}`],
  creatorNames: ['Prateek Kuhad'],
  matchKey: `kasoor|musicbrainz:artist:${ARTIST_A.providerId}`,
};

const listOf = async (userId, list) => {
  const shade = await UserShade.findOne({ userId, shade: 'music' }).lean();
  const ids = (shade.lists[list] || []).sort((a, b) => a.rank - b.rank).map((e) => e.itemId);
  const items = await CatalogItem.find({ _id: { $in: ids } }).lean();
  const byId = new Map(items.map((i) => [String(i._id), i]));
  return { version: shade.version, titles: ids.map((id) => byId.get(String(id))?.title), shade };
};

describe('nightly reconcile (spec §5.5)', () => {
  it('merges typed items into the verified item, de-duplicates, recounts and keeps an alias', async () => {
    const verifiedArtist = await indexItem(ARTIST_A, 5000);
    const verifiedSong = await indexItem(KASOOR, 3000);
    const a = await signUp();
    const b = await signUp();
    const c = await signUp();
    // A typed the artist; B listed the real artist AND typed it again; C typed the song.
    await saveMusic(a.token, { artists: [{ text: 'prateek kuhad' }, ref(ARTIST_B)] });
    await saveMusic(b.token, {
      artists: [{ text: 'Prateek Kuhad!' }, ref(ARTIST_B), ref(ARTIST_A)],
    });
    await saveMusic(c.token, { songs: [{ text: 'Kasoor - Prateek Kuhad' }] });
    const before = await listOf(b.user._id, 'artists');

    const summary = await runReconcile({ mbBudget: 0 });
    expect(summary).toMatchObject({ merged: 2, reviews: 0 });

    expect((await listOf(a.user._id, 'artists')).titles).toEqual(['Prateek Kuhad', 'Mitski']);
    const after = await listOf(b.user._id, 'artists');
    expect(after.titles).toEqual(['Mitski', 'Prateek Kuhad']);
    expect(after.version).toBe(before.version + 1);
    expect(after.shade.itemIds.map(String)).toHaveLength(2);
    expect((await listOf(c.user._id, 'songs')).titles).toEqual(['Kasoor']);

    const artist = await CatalogItem.findById(verifiedArtist._id).lean();
    expect(artist.userCount).toBe(2);
    expect(artist.aliases).toContain('prateek kuhad');
    const typed = await CatalogItem.findOne({ provider: 'text', kind: 'artist' }).lean();
    expect(typed).toMatchObject({ userCount: 0, mergedInto: verifiedArtist._id });
    expect((await CatalogItem.findById(verifiedSong._id).lean()).userCount).toBe(1);

    const reviews = await CatalogMatchReview.find({ status: 'auto-merged' }).lean();
    expect(reviews).toHaveLength(2);
    expect(await AdminAction.countDocuments({ via: 'job' })).toBe(2);

    // Typing the same text again now goes straight to the verified item.
    const d = await signUp();
    const res = await saveMusic(d.token, { artists: [{ text: 'PRATEEK  KUHAD' }] });
    expect(res.body.data.lists.artists[0].item.provider).toBe('musicbrainz');
  });

  it('undo puts every entry back where it was', async () => {
    const verified = await indexItem(ARTIST_A, 5000);
    const a = await signUp();
    const b = await signUp();
    await saveMusic(a.token, { artists: [{ text: 'prateek kuhad' }] });
    await saveMusic(b.token, {
      artists: [{ text: 'Prateek Kuhad' }, ref(ARTIST_B), ref(ARTIST_A)],
    });
    await runReconcile({ mbBudget: 0 });
    const review = await CatalogMatchReview.findOne({ status: 'auto-merged' }).lean();

    await undoMerge({ fromId: review.itemId, toId: review.mergedTo, moves: review.moves });
    const typedTitle = (await CatalogItem.findById(review.itemId).lean()).title;
    expect((await listOf(a.user._id, 'artists')).titles).toEqual([typedTitle]);
    expect((await listOf(b.user._id, 'artists')).titles).toEqual([
      typedTitle,
      'Mitski',
      'Prateek Kuhad',
    ]);
    expect((await CatalogItem.findById(verified._id).lean()).userCount).toBe(1);
    const typed = await CatalogItem.findById(review.itemId).lean();
    expect(typed).toMatchObject({ userCount: 2, mergedInto: null });
    expect((await CatalogItem.findById(verified._id).lean()).aliases).not.toContain(
      'prateek kuhad',
    );
  });

  it('uses MusicBrainz for what the index lacks, within the budget', async () => {
    const a = await signUp();
    await saveMusic(a.token, { artists: [{ text: 'Mitski' }] });
    // TEST_CATALOG (the mock MusicBrainz) knows Mitski; nothing is indexed locally.
    __setListenBrainzFixtures({ popularity: { artist: { [ARTIST_B.providerId]: 40000 } } });
    const summary = await runReconcile({ mbBudget: 5 });
    expect(summary).toMatchObject({ merged: 1, liveSearches: 1 });
    const created = await CatalogItem.findOne({
      provider: 'musicbrainz',
      providerId: ARTIST_B.providerId,
    }).lean();
    expect(created).toMatchObject({ userCount: 1, popularity: 40000, verified: true });
  });

  it('holds songs typed without artist for review, and waits when MusicBrainz is out of budget', async () => {
    await indexItem({ ...KASOOR, providerId: uuid(51) }, 3000);
    await indexItem(
      {
        ...KASOOR,
        providerId: uuid(52),
        creatorNames: ['Someone'],
        creatorIds: [],
        matchKey: 'kasoor|other',
      },
      2000,
    );
    const a = await signUp();
    await saveMusic(a.token, { songs: [{ text: 'Kasoor' }] });

    expect(await runReconcile({ mbBudget: 0 })).toMatchObject({ merged: 0, reviews: 0 });
    const waiting = await CatalogItem.findOne({ provider: 'text' }).lean();
    expect(waiting.reconcile.checkedAt).toBeNull();

    expect(await runReconcile({ mbBudget: 5 })).toMatchObject({ merged: 0, reviews: 1 });
    const review = await CatalogMatchReview.findOne({ status: 'pending' }).lean();
    expect(review.candidates.map((x) => x.reason)).toEqual(['exact', 'exact']);
    // Pending reviews aren't re-checked until an admin decides.
    expect(await runReconcile({ mbBudget: 5 })).toMatchObject({ checked: 0 });
  });

  it('lists typed near-duplicates for review and never merges them', async () => {
    const a = await signUp();
    const b = await signUp();
    const c = await signUp();
    await saveMusic(a.token, { artists: [{ text: 'Lokal Trainn' }] });
    await saveMusic(b.token, { artists: [{ text: 'Lokal Train' }] });
    await saveMusic(c.token, { artists: [{ text: 'Lokal Train' }] });
    const summary = await runReconcile({ mbBudget: 0 });
    expect(summary.duplicates).toBe(1);
    const review = await CatalogMatchReview.findOne({ type: 'duplicate' }).lean();
    const minor = await CatalogItem.findById(review.itemId).lean();
    expect(minor.title).toBe('Lokal Trainn');
    expect(review.candidates[0]).toMatchObject({ reason: 'typo', title: 'Lokal Train' });
    expect(await CatalogItem.countDocuments({ mergedInto: { $ne: null } })).toBe(0);

    // A dismissed pair doesn't come back.
    await CatalogMatchReview.updateOne({ _id: review._id }, { $set: { status: 'dismissed' } });
    await findNearDuplicates();
    expect(await CatalogMatchReview.countDocuments({ type: 'duplicate', status: 'pending' })).toBe(
      0,
    );
  });
});
