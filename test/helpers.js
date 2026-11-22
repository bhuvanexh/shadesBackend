import { afterAll, afterEach, beforeAll } from 'vitest';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { latLngToCell } from 'h3-js';
import redis from '../src/config/redis.js';

/** In-memory MongoDB for one test file; collections are emptied after each test. */
export const useTestDb = () => {
  let mongod;
  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    await mongoose.connect(mongod.getUri());
    await Promise.all(Object.values(mongoose.models).map((model) => model.syncIndexes()));
  });
  afterEach(async () => {
    const collections = await mongoose.connection.db.collections();
    await Promise.all(collections.map((c) => c.deleteMany({})));
    // Rate-limit buckets live in the (mock) Redis; reset them so tests don't share limits.
    await redis.flushall();
  });
  afterAll(async () => {
    await mongoose.disconnect();
    await mongod?.stop();
  });
};

// Test fixtures computed in the test, as the user's device would.
export const SAKET_CELL = latLngToCell(28.5245, 77.2066, 7);
export const MUMBAI_CELL = latLngToCell(19.076, 72.8777, 7);

export const profile = (overrides = {}) => ({
  username: 'riya_reads',
  avatarId: 'av05',
  pronouns: 'she/her',
  h3Cell: SAKET_CELL,
  ageConfirmed: true,
  ...overrides,
});
