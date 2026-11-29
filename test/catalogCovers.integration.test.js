import { describe, expect, it, vi } from 'vitest';
import CatalogItem from '../src/models/CatalogItem.js';
import { createFromHit, fieldsFromHit } from '../src/services/catalog/index.js';
import * as itunesMock from '../src/services/catalog/itunesMock.js';
import {
  applyCoverUpgrades,
  planCoverUpgrades,
  restoreCovers,
  upgradeTwinCovers,
} from '../src/services/catalog/coverUpgrade.js';
import { useTestDb } from './helpers.js';

useTestDb();

const SLOW = 'https://coverartarchive.org/release-group/abc/front-250';
const APPLE = 'https://is1-ssl.mzstatic.com/image/thumb/x/300x300bb.jpg';
const mb = (over = {}) => ({
  kind: 'album',
  provider: 'musicbrainz',
  providerId: '33333333-3333-3333-3333-333333333333',
  title: 'good kid, m.A.A.d city',
  subtitle: 'Kendrick Lamar · 2012',
  creatorNames: ['Kendrick Lamar'],
  creatorIds: [],
  thumbUrl: SLOW,
  ...over,
});
const apple = (over = {}) => ({
  kind: 'album',
  provider: 'itunes',
  providerId: '1440860389',
  title: 'good kid, m.A.A.d city',
  subtitle: 'Kendrick Lamar · 2012',
  creatorNames: ['Kendrick Lamar'],
  creatorIds: ['itunes:artist:1'],
  thumbUrl: APPLE,
  ...over,
});
// Apple's items are written straight in by the core importer (createFromHit would reuse the
// MusicBrainz copy someone picked).
const addApple = (over) => CatalogItem.create(fieldsFromHit(apple(over), { source: 'core' }));
const cover = async (id) => (await CatalogItem.findById(id).lean()).thumbUrl;

describe('the one-off pass', () => {
  it('plans only slow or missing MusicBrainz covers that Apple can replace', async () => {
    // Made before Apple's copies exist, so each keeps what it came with.
    const slow = await createFromHit(mb({ providerId: 'a1' }));
    const noCover = await createFromHit(mb({ providerId: 'nocover', thumbUrl: null }));
    const other = await createFromHit(mb({ providerId: 'b2', title: 'Some Other Album' }));
    const fastAlready = await createFromHit(
      mb({ providerId: 'c3', title: 'Fast One', thumbUrl: 'https://example.com/ok.jpg' }),
    );
    await addApple();
    await addApple({ providerId: 'a9', title: 'Fast One' });

    const { total, plan } = await planCoverUpgrades();
    const ids = plan.map((p) => String(p.id));
    expect(ids).toContain(String(slow._id));
    expect(ids).toContain(String(noCover._id));
    expect(ids).not.toContain(String(other._id)); // Apple has no twin
    expect(ids).not.toContain(String(fastAlready._id)); // already a fast cover
    expect(total).toBe(3); // slow, no cover, other (still slow)
    expect(plan.find((p) => String(p.id) === String(slow._id))).toMatchObject({
      from: SLOW,
      to: APPLE,
      title: 'good kid, m.A.A.d city',
    });
    expect(plan.find((p) => String(p.id) === String(noCover._id)).from).toBeNull();
  });

  it('needs the same main artist, and an Apple cover to give', async () => {
    await createFromHit(mb());
    await addApple({ creatorNames: ['Someone Else'], providerId: 'z1' });
    await addApple({ providerId: 'z2', title: 'Other', thumbUrl: null });
    expect((await planCoverUpgrades()).plan).toEqual([]);
  });

  it('applies the plan, keeps everything else, and restores the old covers', async () => {
    const item = await createFromHit(mb());
    await CatalogItem.updateOne({ _id: item._id }, { $set: { userCount: 3, boost: 1 } });
    await addApple();
    const { plan } = await planCoverUpgrades();
    expect(await applyCoverUpgrades(plan)).toBe(1);
    const after = await CatalogItem.findById(item._id).lean();
    expect(after).toMatchObject({
      thumbUrl: APPLE,
      provider: 'musicbrainz',
      userCount: 3,
      boost: 1,
      key: item.key,
    });
    // Running it again finds nothing to do.
    expect((await planCoverUpgrades()).plan).toEqual([]);
    // Restore puts the old cover back.
    expect(
      await restoreCovers(plan.map((p) => ({ id: String(p.id), from: p.from, to: p.to }))),
    ).toBe(1);
    expect(await cover(item._id)).toBe(SLOW);
  });

  it('skips a row whose cover changed after the plan was made', async () => {
    const item = await createFromHit(mb());
    await addApple();
    const { plan } = await planCoverUpgrades();
    await CatalogItem.updateOne(
      { _id: item._id },
      { $set: { thumbUrl: 'https://example.com/n.jpg' } },
    );
    expect(await applyCoverUpgrades(plan)).toBe(0);
    expect(await cover(item._id)).toBe('https://example.com/n.jpg');
  });
});

describe('asking Apple by name', () => {
  const collection = (over = {}) => ({
    wrapperType: 'collection',
    collectionId: 1440860389,
    collectionName: 'good kid, m.A.A.d city (Deluxe Version)',
    collectionType: 'Album',
    artistId: 1,
    artistName: 'Kendrick Lamar',
    releaseDate: '2012-10-22T07:00:00Z',
    artworkUrl100: 'https://is1-ssl.mzstatic.com/image/thumb/x/100x100bb.jpg',
    ...over,
  });

  it('finds the cover on Apple when the catalogue holds no Apple copy (the usual case)', async () => {
    const item = await createFromHit(mb());
    itunesMock.__setItunesFixtures({ results: [collection()] });
    expect((await planCoverUpgrades()).plan).toEqual([]); // local only: nothing to borrow
    const { plan, total, failed } = await planCoverUpgrades({ search: true });
    expect(total).toBe(1);
    expect(failed).toBe(0);
    expect(plan).toHaveLength(1);
    expect(plan[0]).toMatchObject({ id: item._id, from: SLOW });
    expect(plan[0].to).toMatch(/mzstatic\.com.*300x300bb\.jpg$/);
    await applyCoverUpgrades(plan);
    expect(await cover(item._id)).toBe(plan[0].to);
  });

  it('never borrows a cover from a look-alike: same title and main artist only', async () => {
    await createFromHit(mb());
    itunesMock.__setItunesFixtures({
      results: [
        collection({ artistName: 'Someone Else' }),
        collection({ collectionId: 3, collectionName: 'Good Kid' }),
      ],
    });
    expect((await planCoverUpgrades({ search: true })).plan).toEqual([]);
  });

  it('counts a lookup that fails and carries on with the rest', async () => {
    await createFromHit(mb({ providerId: 'f1' }));
    await createFromHit(mb({ providerId: 'f2', title: 'Another Album' }));
    itunesMock.__setItunesFixtures({ results: [collection()] });
    const spy = vi
      .spyOn(itunesMock, 'searchApple')
      .mockRejectedValueOnce(new Error('limited'))
      .mockImplementation(async () => []);
    const out = await planCoverUpgrades({ search: true });
    spy.mockRestore();
    expect(out.failed).toBe(1);
  });

  it('reports progress', async () => {
    await createFromHit(mb({ providerId: 'p1' }));
    await createFromHit(mb({ providerId: 'p2', title: 'Second' }));
    itunesMock.__setItunesFixtures({ results: [] });
    const seen = [];
    await planCoverUpgrades({ search: true, onProgress: (d, t) => seen.push([d, t]) });
    expect(seen).toEqual([
      [1, 2],
      [2, 2],
    ]);
  });
});

describe('going forward', () => {
  it('a new MusicBrainz pick takes the cover of the Apple copy that is already there', async () => {
    await addApple();
    const item = await createFromHit(mb());
    expect(await cover(item._id)).toBe(APPLE);
  });

  it('leaves a MusicBrainz pick alone when Apple has nothing to match', async () => {
    const item = await createFromHit(mb({ title: 'Obscure Record' }));
    expect(await cover(item._id)).toBe(SLOW);
  });

  it('an Apple import that skips a picked album upgrades the picked copy', async () => {
    const picked = await createFromHit(mb());
    await upgradeTwinCovers([apple()]);
    expect(await cover(picked._id)).toBe(APPLE);
  });

  it('does not touch songs of another artist or covers that are already fast', async () => {
    const other = await createFromHit(mb({ providerId: 'q1', creatorNames: ['Other Person'] }));
    const fast = await createFromHit(
      mb({ providerId: 'q2', title: 'Fast', thumbUrl: 'https://example.com/ok.jpg' }),
    );
    await upgradeTwinCovers([apple(), apple({ providerId: 'q3', title: 'Fast' })]);
    expect(await cover(other._id)).toBe(SLOW);
    expect(await cover(fast._id)).toBe('https://example.com/ok.jpg');
  });

  it('an admin adding an album that already exists under MusicBrainz gives it the faster cover', async () => {
    const picked = await createFromHit(mb());
    itunesMock.__setItunesFixtures({
      results: [
        {
          wrapperType: 'collection',
          collectionId: 1440860389,
          collectionName: 'good kid, m.A.A.d city (Deluxe Version)',
          collectionType: 'Album',
          artistId: 1,
          artistName: 'Kendrick Lamar',
          releaseDate: '2012-10-22T07:00:00Z',
          artworkUrl100: 'https://is1-ssl.mzstatic.com/image/thumb/x/100x100bb.jpg',
        },
      ],
    });
    const { addByName } = await import('../src/services/catalog/adminAdd.js');
    const out = await addByName({ kind: 'album', provider: 'itunes', providerId: '1440860389' });
    expect(out.created).toBe(false);
    expect(String(out.item._id)).toBe(String(picked._id));
    expect(await cover(picked._id)).toMatch(/mzstatic\.com/);
  });
});
