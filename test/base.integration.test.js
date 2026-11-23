import { beforeEach, describe, expect, it, vi } from 'vitest';
import http from 'node:http';
import supertest from 'supertest';
import { io as ioClient } from 'socket.io-client';

const flags = vi.hoisted(() => ({ baseChat: true }));
vi.mock('../src/config/features.js', async (importOriginal) => {
  const real = await importOriginal();
  return { ...real, isFeatureEnabled: (f) => (f in flags ? flags[f] : real.isFeatureEnabled(f)) };
});

const { default: app } = await import('../src/app.js');
const { default: redis } = await import('../src/config/redis.js');
const { default: User } = await import('../src/models/User.js');
const { default: BaseMessage, BASE_RETENTION_DAYS } = await import('../src/models/BaseMessage.js');
const { default: Report } = await import('../src/models/Report.js');
const { signToken } = await import('../src/utils/jwt.js');
const { initSocket, closeSocket } = await import('../src/realtime/socket.js');
const { cleanText, LIMITS } = await import('../src/modules/base/base.service.js');
const { useTestDb } = await import('./helpers.js');

useTestDb();
const request = supertest(app);
const tokenOf = (u) => signToken({ id: String(u._id) }, { guest: u.role === 'guest' });
const as = (u) => ({ Authorization: `Bearer ${tokenOf(u)}` });

let n = 0;
const person = (over = {}) => {
  n += 1;
  return User.create({
    role: 'user',
    googleSub: `g-${n}`,
    username: `chatter_${n}`,
    avatarId: 'av02',
    ageConfirmedAt: new Date(),
    isDemo: false,
    ...over,
  });
};
const guest = () => person({ role: 'guest', googleSub: undefined });
const admin = () => person({ role: 'admin' });
const post = (u, text) => request.post('/api/v1/base/messages').set(as(u)).send({ text });
const history = (u) =>
  request
    .get('/api/v1/base/messages')
    .set(u ? as(u) : {})
    .then((r) => r.body.data.items.map((m) => m.text));
// The 3-second burst limit is real; tests that post twice clear it instead of waiting.
const clearBurst = (u) => redis.del(`base:burst:${u._id}`);

beforeEach(() => {
  flags.baseChat = true;
});

describe('access (spec §4.1, §12)', () => {
  it('is hidden while the flag is off', async () => {
    flags.baseChat = false;
    expect((await request.get('/api/v1/base/messages')).status).toBe(404);
  });

  it('visitors can read but not post or report, even calling the API', async () => {
    const g = await guest();
    const sent = await post(g, 'hello from a guest');
    expect(sent.status).toBe(201);
    const read = await request.get('/api/v1/base/messages');
    expect(read.status).toBe(200);
    expect(read.body.data.items[0]).toMatchObject({
      text: 'hello from a guest',
      user: { username: g.username },
    });
    expect((await request.post('/api/v1/base/messages').send({ text: 'hi' })).status).toBe(401);
    expect(
      (await request.post(`/api/v1/base/messages/${sent.body.data._id}/report`).send({})).status,
    ).toBe(401);
    expect((await request.get('/api/v1/base/state')).body.data).toMatchObject({
      canPost: false,
      mute: null,
    });
    expect((await request.get('/api/v1/base/latest')).body.data.latestAt).toBe(
      sent.body.data.createdAt,
    );
  });
});

describe('posting rules (spec §12)', () => {
  it('text only, ≤ 500 chars, not empty, filtered; control characters removed; links stay text', async () => {
    const u = await person();
    expect((await post(u, '   ')).body.code).toBe('EMPTY');
    await clearBurst(u);
    expect((await post(u, 'x'.repeat(501))).body.code).toBe('TOO_LONG');
    await clearBurst(u);
    expect((await post(u, 'what the shit')).body.code).toBe('PROFANE');
    await clearBurst(u);
    const ok = await post(u, 'see https://example.com\u0007 ‮ok');
    expect(ok.status).toBe(201);
    expect(ok.body.data.text).toBe('see https://example.com ok');
    expect(cleanText('a\n\n\n\nb')).toBe('a\n\nb');
    await clearBurst(u);
    expect((await post(u, 'y'.repeat(500))).status).toBe(201);
  });

  it(`rate limits: 1 per ${LIMITS.burstSeconds} s and ${LIMITS.windowMax} per 10 min, with retryAfter`, async () => {
    const u = await person();
    expect((await post(u, 'one')).status).toBe(201);
    const fast = await post(u, 'two');
    expect(fast.status).toBe(429);
    expect(fast.body.code).toBe('RATE_LIMITED');
    expect(fast.body.details.retryAfter).toBeGreaterThanOrEqual(1);
    await clearBurst(u);
    await redis.set(`base:window:${u._id}`, String(LIMITS.windowMax), 'EX', 600);
    const many = await post(u, 'thirty-first');
    expect(many.status).toBe(429);
    expect(many.body.message).toMatch(/30 messages in 10 minutes/);
  });

  it('slow mode (admin only): one message every 30 s per person, server-enforced', async () => {
    const [a, u] = [await admin(), await person()];
    expect(
      (await request.put('/api/v1/base/settings').set(as(u)).send({ slowMode: true })).status,
    ).toBe(403);
    expect(
      (await request.put('/api/v1/base/settings').set(as(a)).send({ slowMode: true })).body.data,
    ).toEqual({
      slowMode: true,
      slowModeSeconds: 30,
    });
    expect((await post(u, 'first')).status).toBe(201);
    await clearBurst(u);
    const slow = await post(u, 'second');
    expect(slow.status).toBe(429);
    expect(slow.body.message).toMatch(/Slow mode/);
    expect(slow.body.details.retryAfter).toBeGreaterThan(20);
    await request.put('/api/v1/base/settings').set(as(a)).send({ slowMode: false });
  });

  it('mute 24 h / permanent / off (admin only); muted people can’t post', async () => {
    const [a, u] = [await admin(), await person()];
    expect(
      (await request.post(`/api/v1/base/mute/${u._id}`).set(as(u)).send({ duration: '24h' }))
        .status,
    ).toBe(403);
    const m = await request.post(`/api/v1/base/mute/${u._id}`).set(as(a)).send({ duration: '24h' });
    expect(m.body.data).toMatchObject({ muted: true, permanent: false });
    const blocked = await post(u, 'hello?');
    expect(blocked.status).toBe(403);
    expect(blocked.body.code).toBe('MUTED');
    expect((await request.get('/api/v1/base/state').set(as(u))).body.data.mute.muted).toBe(true);
    await request.post(`/api/v1/base/mute/${u._id}`).set(as(a)).send({ duration: 'permanent' });
    expect((await post(u, 'still?')).body.details).toMatchObject({ muted: true, permanent: true });
    await request.post(`/api/v1/base/mute/${u._id}`).set(as(a)).send({ duration: 'off' });
    expect((await post(u, 'back')).status).toBe(201);
  });
});

describe('moderation', () => {
  it('delete (admin only) removes it from history', async () => {
    const [a, u] = [await admin(), await person()];
    const id = (await post(u, 'delete me')).body.data._id;
    expect((await request.delete(`/api/v1/base/messages/${id}`).set(as(u))).status).toBe(403);
    expect((await request.delete(`/api/v1/base/messages/${id}`).set(as(a))).status).toBe(200);
    expect(await history()).not.toContain('delete me');
  });

  it('report: once per person, not your own; admins see the most reported first', async () => {
    const [a, u, v, w] = [await admin(), await person(), await person(), await person()];
    const id = (await post(u, 'questionable')).body.data._id;
    expect(
      (await request.post(`/api/v1/base/messages/${id}/report`).set(as(u)).send({})).body.code,
    ).toBe('OWN_MESSAGE');
    for (const r of [v, v, w])
      await request.post(`/api/v1/base/messages/${id}/report`).set(as(r)).send({ reason: 'spam' });
    expect(await Report.countDocuments({ targetType: 'base_message' })).toBe(2);
    const list = await request.get('/api/v1/base/reports').set(as(a));
    expect(list.body.data[0]).toMatchObject({ text: 'questionable', reports: 2 });
    expect((await request.get('/api/v1/base/reports').set(as(v))).status).toBe(403);
  });

  it('blocked people’s messages are hidden from each other; others see both', async () => {
    const [a, b, c] = [await person(), await person(), await person()];
    await post(a, 'from a');
    await post(b, 'from b');
    await request.post(`/api/v1/moderation/block/${b._id}`).set(as(a));
    expect(await history(a)).toEqual(['from a']);
    expect(await history(b)).toEqual(['from b']);
    expect((await history(c)).sort()).toEqual(['from a', 'from b']);
    expect((await history()).sort()).toEqual(['from a', 'from b']);
  });

  it('pages newest first with ?before=', async () => {
    const u = await person();
    const now = Date.now();
    await BaseMessage.insertMany(
      Array.from({ length: 60 }, (_, i) => ({
        userId: u._id,
        text: `m${i}`,
        createdAt: new Date(now - (60 - i) * 1000),
      })),
    );
    const first = await request.get('/api/v1/base/messages').set(as(u));
    expect(first.body.data.items).toHaveLength(50);
    expect(first.body.data.items[0].text).toBe('m59');
    expect(first.body.data.hasMore).toBe(true);
    const older = await request
      .get(
        `/api/v1/base/messages?before=${encodeURIComponent(first.body.data.items[49].createdAt)}`,
      )
      .set(as(u));
    expect(older.body.data.items.map((m) => m.text)).toEqual([
      'm9',
      'm8',
      'm7',
      'm6',
      'm5',
      'm4',
      'm3',
      'm2',
      'm1',
      'm0',
    ]);
  });

  it(`keeps ${BASE_RETENTION_DAYS} days of history (TTL index)`, async () => {
    const idx = (await BaseMessage.collection.indexes()).find((i) => i.name === 'base_retention');
    expect(idx.expireAfterSeconds).toBe(30 * 24 * 60 * 60);
  });

  it('account deletion removes the person’s messages', async () => {
    const u = await person();
    await post(u, 'bye');
    await request.delete('/api/v1/users/me').set(as(u));
    expect(await BaseMessage.countDocuments({ userId: u._id })).toBe(0);
  });
});

describe('realtime (spec §12)', () => {
  it('two people see each other instantly; a blocked person receives nothing; deletes and mutes broadcast', async () => {
    const server = http.createServer(app);
    initSocket(server);
    await new Promise((r) => server.listen(0, r));
    const url = `http://127.0.0.1:${server.address().port}`;
    const [a, b, c, adm] = [await person(), await person(), await person(), await admin()];
    await request.post(`/api/v1/moderation/block/${a._id}`).set(as(c));
    const connect = async (u) => {
      const s = ioClient(url, { auth: { token: tokenOf(u) }, transports: ['websocket'] });
      await new Promise((r) => s.on('connect', r));
      await new Promise((r) => s.emit('base:join', r));
      s.got = [];
      s.on('base:message', (m) => s.got.push(m.text));
      return s;
    };
    const [sa, sb, sc] = [await connect(a), await connect(b), await connect(c)];
    try {
      const bGot = new Promise((r) => sb.once('base:message', r));
      const id = (await post(a, 'live from a')).body.data._id;
      expect((await bGot).text).toBe('live from a');
      await post(b, 'live from b');
      await new Promise((r) => setTimeout(r, 300));
      expect(sa.got).toEqual(['live from a', 'live from b']);
      expect(sc.got).toEqual(['live from b']); // c blocked a: a's message never reaches c

      const deleted = new Promise((r) => sb.once('base:deleted', r));
      await request.delete(`/api/v1/base/messages/${id}`).set(as(adm));
      expect(await deleted).toEqual({ _id: id });

      const muted = new Promise((r) => sb.once('base:muted', r));
      await request.post(`/api/v1/base/mute/${b._id}`).set(as(adm)).send({ duration: '24h' });
      expect(await muted).toMatchObject({ muted: true });

      const slow = new Promise((r) => sa.once('base:settings', r));
      await request.put('/api/v1/base/settings').set(as(adm)).send({ slowMode: true });
      expect(await slow).toMatchObject({ slowMode: true });
    } finally {
      [sa, sb, sc].forEach((s) => s.close());
      await closeSocket();
      await new Promise((r) => server.close(r));
    }
  });
});
