import { describe, expect, it } from 'vitest';
import mongoose from 'mongoose';
import migration007 from '../src/seed/migrations/007-music-index.js';
import { useTestDb } from './helpers.js';

useTestDb();

describe('migration 007: music index', () => {
  it('backfills index fields, re-keys and merges typed items, dates list entries; idempotent', async () => {
    const db = mongoose.connection.db;
    const id = () => new mongoose.Types.ObjectId();
    const updatedAt = new Date('2026-11-20T10:00:00Z');
    const [artist, typedOld1, typedOld2, typedSong] = [id(), id(), id(), id()];
    await db.collection('catalogitems').insertMany([
      {
        _id: artist,
        kind: 'artist',
        provider: 'musicbrainz',
        providerId: 'a1',
        key: 'musicbrainz:artist:a1',
        title: 'The Local Train',
        creatorNames: [],
        verified: true,
        userCount: 1,
      },
      // Phase 2 keys: "the local train" and "local train" were two items; now they're one.
      {
        _id: typedOld1,
        kind: 'artist',
        provider: 'text',
        providerId: 'the local train',
        key: 'text:artist:the local train',
        title: 'The Local Train',
        verified: false,
        userCount: 2,
      },
      {
        _id: typedOld2,
        kind: 'artist',
        provider: 'text',
        providerId: 'local train',
        key: 'text:artist:local train',
        title: 'Local Train',
        verified: false,
        userCount: 1,
      },
      {
        _id: typedSong,
        kind: 'song',
        provider: 'text',
        providerId: 'kasoor prateek kuhad',
        key: 'text:song:kasoor prateek kuhad',
        title: 'Kasoor - Prateek Kuhad',
        verified: false,
        userCount: 1,
      },
    ]);
    const [u1, u2, u3] = [id(), id(), id()];
    await db.collection('usershades').insertMany([
      {
        userId: u1,
        shade: 'music',
        lists: { artists: [{ itemId: typedOld1, rank: 1 }] },
        itemIds: [typedOld1],
        version: 1,
        updatedAt,
      },
      {
        userId: u2,
        shade: 'music',
        lists: {
          artists: [
            { itemId: typedOld1, rank: 1 },
            { itemId: typedOld2, rank: 2 },
            { itemId: artist, rank: 3 },
          ],
        },
        itemIds: [typedOld1, typedOld2, artist],
        version: 1,
        updatedAt,
      },
      {
        userId: u3,
        shade: 'music',
        lists: { songs: [{ itemId: typedSong, rank: 1 }] },
        itemIds: [typedSong],
        version: 1,
        updatedAt,
      },
    ]);

    await migration007();
    await migration007();

    const items = db.collection('catalogitems');
    const verified = await items.findOne({ _id: artist });
    expect(verified).toMatchObject({
      source: 'pick',
      popularity: 0,
      rankScore: 100,
      cleanTitle: 'local train',
    });
    expect(verified.searchKeys).toEqual(expect.arrayContaining(['the', 'loc', 'train']));

    const one = await items.findOne({ _id: typedOld1 });
    const two = await items.findOne({ _id: typedOld2 });
    expect(one).toMatchObject({
      key: 'text:artist:local train',
      providerId: 'local train',
      userCount: 2,
    });
    expect(two).toMatchObject({ mergedInto: typedOld1, userCount: 0 });
    expect(one.searchKeys).toEqual([]);

    expect(await items.findOne({ _id: typedSong })).toMatchObject({
      providerId: 'kasoor|prateek kuhad',
      key: 'text:song:kasoor|prateek kuhad',
    });

    const shade2 = await db.collection('usershades').findOne({ userId: u2 });
    expect(shade2.lists.artists.map((e) => [String(e.itemId), e.rank])).toEqual([
      [String(typedOld1), 1],
      [String(artist), 2],
    ]);
    expect(shade2.version).toBe(2);
    expect(shade2.lists.artists[1].addedAt).toEqual(expect.any(Date));
    const shade1 = await db.collection('usershades').findOne({ userId: u1 });
    expect(shade1.lists.artists[0].addedAt).toEqual(updatedAt);
  });
});
