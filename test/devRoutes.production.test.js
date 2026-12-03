import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import supertest from 'supertest';

// The dev-login routes must not exist at all in production (spec §4.3). Routes are registered at
// import time, so load a fresh app with NODE_ENV=production.
describe('dev login in production', () => {
  let request;
  const saved = {
    NODE_ENV: process.env.NODE_ENV, GOOGLE_AUTH_MOCK: process.env.GOOGLE_AUTH_MOCK,
    CATALOG_PROVIDER_MOCK: process.env.CATALOG_PROVIDER_MOCK,
    AI_PROVIDER_MOCK: process.env.AI_PROVIDER_MOCK,
  };

  beforeAll(async () => {
    process.env.NODE_ENV = 'production';
    process.env.GOOGLE_AUTH_MOCK = 'false';
    // Production refuses to start with mock providers (Phase 13).
    process.env.CATALOG_PROVIDER_MOCK = 'false';
    process.env.AI_PROVIDER_MOCK = 'false';
    vi.resetModules();
    // Production wiring would connect to a real Redis; this test only checks route registration.
    const { default: RedisMock } = await import('ioredis-mock');
    vi.doMock('../src/config/redis.js', () => ({ default: new RedisMock(), isRedisMock: true }));
    vi.doMock('rate-limit-redis', () => ({ default: class {} }));
    vi.doMock('express-rate-limit', () => ({ default: () => (_req, _res, next) => next() }));
    const { default: app } = await import('../src/app.js');
    request = supertest(app);
  });

  afterAll(() => {
    Object.assign(process.env, saved);
    vi.doUnmock('../src/config/redis.js');
    vi.doUnmock('rate-limit-redis');
    vi.doUnmock('express-rate-limit');
    vi.resetModules();
  });

  it('POST /auth/dev-login returns 404', async () => {
    const res = await request.post('/api/v1/auth/dev-login').send({ userId: 'a'.repeat(24) });
    expect(res.status).toBe(404);
  });

  it('GET /auth/dev-users returns 404', async () => {
    expect((await request.get('/api/v1/auth/dev-users')).status).toBe(404);
  });

  it('the Google mock refuses to load in production', async () => {
    process.env.GOOGLE_AUTH_MOCK = 'true';
    vi.resetModules();
    await expect(import('../src/services/auth/google.js')).rejects.toThrow(/GOOGLE_AUTH_MOCK|must not be enabled/);
    process.env.GOOGLE_AUTH_MOCK = 'false';
  });
});
