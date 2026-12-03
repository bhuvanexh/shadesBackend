import { describe, expect, it, vi } from 'vitest';
import supertest from 'supertest';

// Phase 13 (deployment): visitor IPs behind the proxy, one pacing budget per outside API across
// processes, and production refusing laptop-only settings.

// Trust the proxy as production does (the API sits behind Caddy on a private Docker network).
vi.stubEnv('TRUST_PROXY', 'loopback, linklocal, uniquelocal');

const { default: app } = await import('../src/app.js');
const { createPacer, reserveSharedSlot } = await import('../src/services/catalog/http.js');
const { default: redis } = await import('../src/config/redis.js');
const { profile, useTestDb } = await import('./helpers.js');

useTestDb();
const request = supertest(app);

describe('visitor IPs behind the proxy', () => {
  const signUp = (ip, n) =>
    request
      .post('/api/v1/auth/guest')
      .set('X-Forwarded-For', ip)
      .send({ profile: profile({ username: `visitor_${n}` }) });

  it('limits each visitor separately, not everyone together', async () => {
    // Twelve different people: with the proxy untrusted they would all look like one IP and the
    // 11th would be refused (limit 10 per IP per hour).
    for (let i = 0; i < 12; i += 1) {
      const res = await signUp(`203.0.113.${i + 1}`, i);
      expect(res.status, JSON.stringify(res.body)).toBe(201);
    }
  });

  it('still limits one visitor making many sign-ups', async () => {
    const codes = [];
    for (let i = 0; i < 11; i += 1) codes.push((await signUp('198.51.100.7', 100 + i)).status);
    expect(codes.slice(0, 10).every((c) => c === 201)).toBe(true);
    expect(codes[10]).toBe(429);
  });
});

describe('shared pacing across processes', () => {
  it('hands out slots one gap apart from Redis, whoever asks', async () => {
    await redis.flushall();
    const now = 1_000_000;
    // Two "processes" (the API and the worker) asking for the same provider at the same moment.
    const a = await reserveSharedSlot('TestProvider', 3500, now);
    const b = await reserveSharedSlot('TestProvider', 3500, now);
    const c = await reserveSharedSlot('TestProvider', 3500, now + 100);
    expect([a, b, c]).toEqual([now, now + 3500, now + 7000]);
    // Another provider has its own budget.
    expect(await reserveSharedSlot('OtherProvider', 3500, now)).toBe(now);
  });

  it('two pacers with the same name wait for each other', async () => {
    await redis.flushall();
    const api = createPacer({ name: 'Shared', minIntervalMs: 60, shared: true });
    const worker = createPacer({ name: 'Shared', minIntervalMs: 60, shared: true });
    const times = [];
    const t0 = Date.now();
    await Promise.all([
      api(async () => times.push(Date.now() - t0)),
      worker(async () => times.push(Date.now() - t0)),
      api(async () => times.push(Date.now() - t0)),
    ]);
    times.sort((x, y) => x - y);
    expect(times[1] - times[0]).toBeGreaterThanOrEqual(45);
    expect(times[2] - times[1]).toBeGreaterThanOrEqual(45);
  });
});

describe('production settings', () => {
  it('refuses to start with mocked Google sign-in, a mocked catalogue or a mocked AI', async () => {
    vi.resetModules();
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('GOOGLE_AUTH_MOCK', 'true');
    await expect(import('../src/config/env.js')).rejects.toThrow(/GOOGLE_AUTH_MOCK=true/);
    vi.resetModules();
    vi.stubEnv('GOOGLE_AUTH_MOCK', 'false');
    vi.stubEnv('CATALOG_PROVIDER_MOCK', 'true');
    await expect(import('../src/config/env.js')).rejects.toThrow(/CATALOG_PROVIDER_MOCK=true/);
    vi.resetModules();
    vi.stubEnv('CATALOG_PROVIDER_MOCK', 'false');
    vi.stubEnv('AI_PROVIDER_MOCK', 'true');
    await expect(import('../src/config/env.js')).rejects.toThrow(/AI_PROVIDER_MOCK=true/);
    vi.resetModules();
    vi.stubEnv('AI_PROVIDER_MOCK', 'false');
    const env = await import('../src/config/env.js');
    expect(env.trustProxy).toBe('loopback, linklocal, uniquelocal');
    vi.unstubAllEnvs();
  });
});

describe('headers', () => {
  it("lets Google's sign-in popup talk back to the page", async () => {
    const res = await request.get('/api/v1/health');
    expect(res.headers['cross-origin-opener-policy']).toBe('same-origin-allow-popups');
  });
});
