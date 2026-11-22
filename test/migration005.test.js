import { describe, expect, it } from 'vitest';
import mongoose from 'mongoose';
import FistBump from '../src/models/FistBump.js';
import migration005 from '../src/seed/migrations/005-fist-bumps.js';
import { useTestDb } from './helpers.js';

useTestDb();

describe('migration 005: connection requests → fist bumps', () => {
  it('converts statuses, keeps notes and dates, drops the old collection, and is idempotent', async () => {
    const id = () => new mongoose.Types.ObjectId();
    const [a, b, c, d] = [id(), id(), id(), id()];
    const sent = new Date('2026-10-01T10:00:00Z');
    await mongoose.connection.db.collection('connectionrequests').insertMany([
      { fromUserId: a, toUserId: b, status: 'pending', note: 'hi', createdAt: sent },
      { fromUserId: a, toUserId: c, status: 'accepted', respondedAt: sent, createdAt: sent },
      { fromUserId: d, toUserId: a, status: 'declined', createdAt: sent },
    ]);
    await migration005();
    const bumps = await FistBump.find().sort({ status: 1 }).lean();
    expect(bumps.map((x) => [x.status, x.live])).toEqual([
      ['accepted', true],
      ['expired', false],
      ['pending', true],
    ]);
    expect(bumps.find((x) => x.status === 'pending')).toMatchObject({
      note: 'hi',
      createdAt: sent,
    });
    const names = (await mongoose.connection.db.listCollections().toArray()).map((x) => x.name);
    expect(names).not.toContain('connectionrequests');
    await migration005();
    expect(await FistBump.countDocuments()).toBe(3);
  });
});
