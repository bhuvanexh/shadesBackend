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
  decide,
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
    expect(decide({ ...base, listeners: 5000 }).remove).toBe(false);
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
    await makeArtist(2, { name: 'Popular Band', listeners: 9000 });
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
