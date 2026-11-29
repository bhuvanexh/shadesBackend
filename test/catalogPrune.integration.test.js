import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import CatalogItem from '../src/models/CatalogItem.js';
import CatalogImportArtist from '../src/models/CatalogImportArtist.js';
import UserShade from '../src/models/UserShade.js';
import {
  applyPlan,
  buildPlan,
  cachedSignals,
  decide,
  isFamous,
  isPlaceholder,
  restoreBackup,
} from '../src/services/catalog/prune.js';
import { useTestDb } from './helpers.js';
import { uuid } from './lbFixtures.js';

useTestDb();

const base = {
  mbid: uuid(1),
  name: 'Nobody',
  area: 'Sweden',
  listeners: 50,
  checked: true,
  subs: null,
  wikiViews: 0,
};

describe('decide', () => {
  it('removes an artist that is weak on every signal', () => {
    expect(decide(base)).toEqual({ remove: true, reason: 'obscure' });
  });

  it('keeps an artist as soon as one signal is strong', () => {
    expect(decide({ ...base, listeners: 20_000 }).remove).toBe(false);
    expect(decide({ ...base, subs: 10_000 }).reason).toBe('youtube');
    expect(decide({ ...base, wikiViews: 5000 }).reason).toBe('wikipedia');
    expect(decide({ ...base, hidden: true, channelViews: 6_000_000 }).reason).toBe('youtube-views');
  });

  it('never judges South Asia, unknown areas, protected or unchecked artists', () => {
    expect(decide({ ...base, area: 'India' }).reason).toBe('south-asia');
    expect(decide({ ...base, area: 'Bangladesh' }).reason).toBe('south-asia');
    expect(decide({ ...base, area: '' }).reason).toBe('area-unknown');
    expect(decide({ ...base, area: 'Chennai' }).reason).toBe('area-not-a-country');
    expect(decide({ ...base, area: 'Chicago' }).remove).toBe(false);
    expect(decide({ ...base, protectedBy: 'picked' }).reason).toBe('picked');
    expect(decide({ ...base, checked: false }).reason).toBe('unchecked');
  });

  it('removes placeholders, whatever else is true of them', () => {
    expect(isPlaceholder({ name: 'Traditional', mbid: uuid(2) })).toBe(true);
    expect(isPlaceholder({ name: '[unknown]', mbid: uuid(3) })).toBe(true);
    expect(isPlaceholder({ name: 'Radiohead', mbid: uuid(4) })).toBe(false);
    expect(decide({ ...base, name: 'Traditional', area: 'India', listeners: 9e6 })).toEqual({
      remove: true,
      reason: 'placeholder',
    });
  });
});

const makeArtist = async (
  n,
  { name, area = 'Sweden', listeners = 50, source = 'collab', region = null },
) => {
  const mbid = uuid(n);
  await CatalogImportArtist.create({
    mbid,
    name,
    source,
    region,
    popularity: listeners,
    status: 'done',
    items: 2,
  });
  const artist = await CatalogItem.create({
    kind: 'artist',
    provider: 'musicbrainz',
    providerId: mbid,
    key: `musicbrainz:artist:${mbid}`,
    title: name,
    subtitle: area,
    source: 'import',
    verified: true,
    creatorIds: [`musicbrainz:artist:${mbid}`],
  });
  const song = await CatalogItem.create({
    kind: 'song',
    provider: 'musicbrainz',
    providerId: uuid(n + 1000),
    key: `musicbrainz:song:${uuid(n + 1000)}`,
    title: `${name} song`,
    subtitle: name,
    source: 'import',
    verified: true,
    creatorIds: [`musicbrainz:artist:${mbid}`],
  });
  return { mbid, artist, song };
};

const noSignals = {
  wikidataFor: async () => new Map(),
  youtubeStats: async () => new Map(),
  wikipediaViews: async () => 0,
};

describe('plan and apply', () => {
  it('plans removals only for unprotected, known-area, weak artists', async () => {
    const weak = await makeArtist(1, { name: 'Weak Band' });
    await makeArtist(2, { name: 'Popular Band', listeners: 25_000 });
    await makeArtist(3, { name: 'Unknown Area', area: '' });
    await makeArtist(4, { name: 'Starter Act', source: 'seed' });
    await makeArtist(5, { name: 'Dhaka Band', area: 'Bangladesh' });
    const picked = await makeArtist(6, { name: 'Picked Band' });
    await CatalogItem.updateOne({ _id: picked.song._id }, { $set: { userCount: 1 } });
    await makeArtist(7, { name: 'Traditional', area: '' });

    const plan = await buildPlan({ signals: noSignals });
    const names = plan.remove.map((a) => a.name).sort();
    expect(names).toEqual(['Traditional', 'Weak Band']);
    expect(plan.remove.find((a) => a.mbid === weak.mbid).reason).toBe('obscure');
    expect(plan.kept.picked).toBe(1);
  });

  it('keeps artists whose lookups say they are known, and those it could not check', async () => {
    await makeArtist(1, { name: 'On YouTube' });
    await makeArtist(2, { name: 'On Wikipedia' });
    await makeArtist(3, { name: 'Lookup Failed' });
    const signals = {
      wikidataFor: async (mbids) => {
        if (mbids.includes(uuid(3))) throw new Error('down');
        return new Map([
          [uuid(1), { youtubeId: 'UCaaaaaaaaaaaaaaaaaaaaaa', enTitle: null, wikis: 0 }],
          [uuid(2), { youtubeId: null, enTitle: 'On Wikipedia', wikis: 5 }],
        ]);
      },
      youtubeStats: async () =>
        new Map([['UCaaaaaaaaaaaaaaaaaaaaaa', { subs: 50_000, hidden: false, views: 1 }]]),
      wikipediaViews: async () => 40_000,
    };
    const plan = await buildPlan({ signals });
    expect(plan.remove).toEqual([]);
  });

  it('applies a plan, protects anything picked since, and restores from the backup', async () => {
    const a = await makeArtist(1, { name: 'Weak Band' });
    const b = await makeArtist(2, { name: 'Weak Too' });
    const plan = await buildPlan({ signals: noSignals });
    expect(plan.remove).toHaveLength(2);

    // Someone lists the second artist's song after the plan was made.
    await UserShade.collection.insertOne({
      userId: a.song._id,
      shadeId: a.song._id,
      itemIds: [b.song._id],
      lists: {},
    });

    const backupFile = path.join(os.tmpdir(), `prune-test-${Date.now()}.ndjson`);
    const res = await applyPlan(plan, { backupFile });
    expect(res.artists).toBe(1);
    expect(await CatalogItem.countDocuments({ providerId: a.mbid })).toBe(0);
    expect(await CatalogItem.exists({ _id: a.song._id })).toBeNull();
    expect(await CatalogItem.exists({ _id: b.song._id })).not.toBeNull(); // picked: stays
    expect(await CatalogItem.exists({ _id: b.artist._id })).not.toBeNull(); // and so does the artist
    expect(res.skippedPicked).toBe(1);
    expect((await CatalogImportArtist.findOne({ mbid: a.mbid })).status).toBe('removed');
    expect((await CatalogImportArtist.findOne({ mbid: b.mbid })).status).toBe('done');

    const back = await restoreBackup(backupFile);
    expect(back.restored).toBe(2);
    expect(await CatalogItem.exists({ _id: a.song._id })).not.toBeNull();
    const restored = await CatalogItem.findById(a.song._id).lean();
    expect(restored.createdAt).toBeInstanceOf(Date);
    expect((await CatalogImportArtist.findOne({ mbid: a.mbid })).status).toBe('done');
    fs.unlinkSync(backupFile);
  });
});

describe('tail trim', () => {
  const addAlbums = async (artist, n, { popularity = (i) => 1000 - i } = {}) => {
    const ids = [];
    for (let i = 0; i < n; i += 1) {
      const album = await CatalogItem.create({
        kind: 'album',
        provider: 'musicbrainz',
        providerId: uuid(5000 + artist.n * 100 + i),
        key: `musicbrainz:album:${uuid(5000 + artist.n * 100 + i)}`,
        title: `Album ${i}`,
        subtitle: artist.name,
        source: 'import',
        verified: true,
        popularity: popularity(i),
        creatorIds: [`musicbrainz:artist:${artist.mbid}`],
      });
      ids.push(album);
    }
    return ids;
  };

  it('knows who is famous', () => {
    expect(isFamous({ listeners: 150_000 })).toBe(true);
    expect(isFamous({ listeners: 500, subs: 2_000_000 })).toBe(true);
    expect(isFamous({ listeners: 500, subs: 5000, wikiViews: 900_000 })).toBe(true);
    expect(isFamous({ listeners: 30_000, subs: 50_000, wikiViews: 20_000 })).toBe(false);
  });

  it('plans to cut albums past the best 7 for a mid-level global artist only', async () => {
    const mid = await makeArtist(1, { name: 'Mid Band', listeners: 30_000 });
    const famous = await makeArtist(2, { name: 'Famous Band', listeners: 400_000 });
    const indian = await makeArtist(3, { name: 'Indian Act', area: 'India', listeners: 30_000 });
    const midAlbums = await addAlbums({ ...mid, name: 'Mid Band', n: 1 }, 10);
    await addAlbums({ ...famous, name: 'Famous Band', n: 2 }, 10);
    await addAlbums({ ...indian, name: 'Indian Act', n: 3 }, 10);
    const plan = await buildPlan({ signals: noSignals });
    expect(plan.trim.map((t) => t.name)).toEqual(['Mid Band']);
    const cut = plan.trim[0].albums.map(String);
    expect(cut).toHaveLength(3); // the best 7 stay; albums 8, 9 and 10 go
    for (const album of midAlbums.slice(7)) expect(cut).toContain(String(album._id));
    for (const album of midAlbums.slice(0, 7)) expect(cut).not.toContain(String(album._id));
    expect(plan.trimItems).toBe(3);
  });

  it('leaves an artist whole when anyone has picked something of theirs', async () => {
    const mid = await makeArtist(1, { name: 'Picked Band', listeners: 30_000 });
    const albums = await addAlbums({ ...mid, name: 'Picked Band', n: 1 }, 10);
    await CatalogItem.updateOne({ _id: albums[0]._id }, { $set: { userCount: 1 } });
    const plan = await buildPlan({ signals: noSignals });
    expect(plan.trim).toEqual([]);
  });

  it('deletes the tail on apply, re-checks picks, and restores from the backup', async () => {
    const mid = await makeArtist(1, { name: 'Mid Band', listeners: 30_000 });
    const albums = await addAlbums({ ...mid, name: 'Mid Band', n: 1 }, 10);
    const plan = await buildPlan({ signals: noSignals });
    expect(plan.trim[0].albums).toHaveLength(3);

    // Someone lists one of the tail albums after the plan was made.
    await UserShade.collection.insertOne({
      userId: mid.song._id,
      shadeId: mid.song._id,
      itemIds: [albums[8]._id],
      lists: {},
    });
    const backupFile = path.join(os.tmpdir(), `prune-trim-${Date.now()}.ndjson`);
    const res = await applyPlan(plan, { backupFile });
    expect(res.trimmed).toBe(2);
    expect(await CatalogItem.exists({ _id: albums[7]._id })).toBeNull();
    expect(await CatalogItem.exists({ _id: albums[8]._id })).not.toBeNull();
    expect(await CatalogItem.exists({ _id: albums[6]._id })).not.toBeNull(); // top 7 untouched
    expect((await CatalogImportArtist.findOne({ mbid: mid.mbid })).status).toBe('done');

    const back = await restoreBackup(backupFile);
    expect(back.restored).toBe(2);
    expect(await CatalogItem.exists({ _id: albums[7]._id })).not.toBeNull();
    fs.unlinkSync(backupFile);
  });
});

describe('cachedSignals', () => {
  it('asks the provider only for what it has not seen, and saves as it learns', async () => {
    const calls = { wd: [], views: [] };
    const real = {
      wikidataFor: async (mbids) => {
        calls.wd.push(mbids);
        return new Map(
          mbids
            .filter((m) => m !== uuid(9))
            .map((m) => [m, { youtubeId: null, enTitle: 'T', wikis: 2 }]),
        );
      },
      wikipediaViews: async (title) => {
        calls.views.push(title);
        return 123;
      },
    };
    const cache = { wd: {}, views: {} };
    let saved = 0;
    const signals = cachedSignals(real, cache, () => (saved += 1));

    const first = await signals.wikidataFor([uuid(1), uuid(9)]);
    expect(first.get(uuid(1)).enTitle).toBe('T');
    // An artist Wikidata doesn't know is remembered as "nothing", not asked about again.
    expect(first.get(uuid(9))).toEqual({ youtubeId: null, enTitle: null, wikis: 0 });
    await signals.wikidataFor([uuid(1), uuid(9), uuid(2)]);
    expect(calls.wd).toEqual([[uuid(1), uuid(9)], [uuid(2)]]);
    expect(saved).toBe(2);

    expect(await signals.wikipediaViews('Frank Ocean')).toBe(123);
    expect(await signals.wikipediaViews('Frank Ocean')).toBe(123);
    expect(calls.views).toEqual(['Frank Ocean']);
    // It survives a restart: the cache is plain JSON.
    const again = cachedSignals(real, JSON.parse(JSON.stringify(cache)));
    await again.wikidataFor([uuid(1)]);
    expect(calls.wd).toHaveLength(2);
  });
});
