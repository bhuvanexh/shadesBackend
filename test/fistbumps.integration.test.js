import { beforeEach, describe, expect, it } from 'vitest';
import http from 'node:http';
import supertest from 'supertest';
import { io as ioClient } from 'socket.io-client';
import app from '../src/app.js';
import redis from '../src/config/redis.js';
import User from '../src/models/User.js';
import UserShade from '../src/models/UserShade.js';
import CatalogItem from '../src/models/CatalogItem.js';
import FistBump from '../src/models/FistBump.js';
import Notification from '../src/models/Notification.js';
import Conversation from '../src/models/Conversation.js';
import { signToken } from '../src/utils/jwt.js';
import { closeSocket, initSocket } from '../src/realtime/socket.js';
import { expireStale, LIMITS } from '../src/modules/fistbumps/fistbump.service.js';
import { DAILY_EMAIL_CAP, outbox } from '../src/services/email/index.js';
import { SAKET_CELL, useTestDb } from './helpers.js';

useTestDb();
const request = supertest(app);
const DAY = 86_400_000;
const tokenOf = (u) => signToken({ id: String(u._id) }, { guest: u.role === 'guest' });
const as = (u) => ({ Authorization: `Bearer ${tokenOf(u)}` });

let n = 0;
const person = (over = {}) => {
  n += 1;
  return User.create({
    role: 'user',
    googleSub: `g-${n}`,
    email: `p${n}@example.com`,
    username: `person_${n}`,
    avatarId: 'av03',
    ageConfirmedAt: new Date(),
    location: { h3Cell: SAKET_CELL, localityName: 'Saket' },
    socials: { instagram: `insta_${n}` },
    ...over,
  });
};
const guest = (over = {}) =>
  person({ role: 'guest', googleSub: undefined, email: undefined, ...over });
const bump = (from, to, body = {}) =>
  request
    .post('/api/v1/fistbumps')
    .set(as(from))
    .send({ toUserId: String(to._id), ...body });
const backdate = (filter, days) =>
  FistBump.collection.updateMany(filter, {
    $set: { createdAt: new Date(Date.now() - days * DAY) },
  });

beforeEach(() => {
  outbox.length = 0;
});

describe('who can fist-bump (spec §9)', () => {
  it('visitors need an account; guests can’t send', async () => {
    const b = await person();
    expect((await request.post('/api/v1/fistbumps').send({ toUserId: String(b._id) })).status).toBe(
      401,
    );
    const g = await guest();
    const res = await bump(g, b);
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('GOOGLE_REQUIRED');
  });

  it('guests can’t receive: the attempt is counted per person and the guest is nudged', async () => {
    const [a, b, g] = [await person(), await person(), await guest()];
    const res = await bump(a, g);
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('GUEST_CANNOT_RECEIVE');
    await bump(a, g); // same person again: still one
    await bump(b, g);
    expect((await User.findById(g._id).lean()).bumpAttempts).toHaveLength(2);
    const bell = await request.get('/api/v1/notifications').set(as(g));
    expect(bell.body.data.items).toHaveLength(1);
    expect(bell.body.data.items[0]).toMatchObject({ type: 'bump_attempt', data: { count: 2 } });
    const self = await request.get(`/api/v1/users/${g.username}`).set(as(g));
    expect(self.body.data.bumpAttempts).toBe(2);
    expect(await FistBump.countDocuments()).toBe(0);
  });

  it('upgrading the guest to Google unlocks bumps', async () => {
    const a = await person();
    const g = await guest();
    await bump(a, g);
    const up = await request
      .post('/api/v1/auth/upgrade')
      .set(as(g))
      .send({ idToken: 'mock:g-up:guest@example.com' });
    expect(up.status).toBe(200);
    expect((await bump(a, g)).status).toBe(201);
  });

  it('needs a social before the first bump, a clean note ≤ 140 chars, and not yourself', async () => {
    const [a, b] = [await person({ socials: {} }), await person()];
    expect((await bump(a, b)).body.code).toBe('SOCIALS_REQUIRED');
    await User.updateOne({ _id: a._id }, { $set: { 'socials.x': 'a_on_x' } });
    expect((await bump(a, b, { note: 'x'.repeat(141) })).body.code).toBe('NOTE_TOO_LONG');
    expect((await bump(a, b, { note: 'you are a shit' })).body.code).toBe('NOTE_PROFANE');
    expect((await bump(a, a)).body.code).toBe('SELF_BUMP');
    expect((await bump(a, b, { note: 'loved your film picks' })).status).toBe(201);
  });
});

describe('the bump lifecycle', () => {
  it('send → incoming + notification + email → accept → connected, socials both ways, sender notified', async () => {
    const [a, b] = [await person(), await person()];
    const sent = await bump(a, b, { note: 'hi' });
    expect(sent.status).toBe(201);
    const incoming = await request.get('/api/v1/fistbumps/incoming').set(as(b));
    expect(incoming.body.data).toHaveLength(1);
    expect(incoming.body.data[0]).toMatchObject({ note: 'hi', user: { username: a.username } });
    expect(incoming.body.data[0].user).not.toHaveProperty('socials');
    expect((await request.get('/api/v1/fistbumps/outgoing').set(as(a))).body.data).toHaveLength(1);
    expect(outbox.map((m) => [m.to, m.type])).toEqual([[b.email, 'bump_received']]);
    expect(outbox[0].text).toContain('hi');
    expect(outbox[0].headers['List-Unsubscribe']).toMatch(/unsubscribe\?token=/);

    const profileBefore = await request.get(`/api/v1/users/${b.username}`).set(as(a));
    expect(profileBefore.body.data.fistBump.state).toBe('sent');
    expect(profileBefore.body.data).not.toHaveProperty('socials');

    const acc = await request
      .post(`/api/v1/fistbumps/${sent.body.data.bump._id}/accept`)
      .set(as(b));
    expect(acc.status).toBe(200);
    expect(acc.body.data.status).toBe('accepted');
    expect(await Conversation.countDocuments()).toBe(1);

    const aSees = await request.get(`/api/v1/users/${b.username}`).set(as(a));
    expect(aSees.body.data.socials.instagram).toBe(b.socials.instagram);
    expect(aSees.body.data.fistBump.state).toBe('connected');
    const bConns = await request.get('/api/v1/connections').set(as(b));
    expect(bConns.body.data[0].user.socials.instagram).toBe(a.socials.instagram);
    const aBell = await request.get('/api/v1/notifications').set(as(a));
    expect(aBell.body.data.items[0]).toMatchObject({
      type: 'bump_accepted',
      actor: { username: b.username },
    });
    expect(outbox.map((m) => m.type)).toEqual(['bump_received', 'bump_accepted']);
    // B's "received" notification is gone once handled.
    expect(await Notification.countDocuments({ userId: b._id, type: 'bump_received' })).toBe(0);
  });

  it('only the recipient can accept; ignoring is silent', async () => {
    const [a, b, c] = [await person(), await person(), await person()];
    const id = (await bump(a, b)).body.data.bump._id;
    expect((await request.post(`/api/v1/fistbumps/${id}/accept`).set(as(c))).status).toBe(404);
    expect((await request.post(`/api/v1/fistbumps/${id}/accept`).set(as(a))).status).toBe(404);
    expect(await Notification.countDocuments({ userId: a._id })).toBe(0);
  });

  it('two people bumping each other connect at once', async () => {
    const [a, b] = [await person(), await person()];
    await bump(a, b);
    const back = await bump(b, a);
    expect(back.status).toBe(200);
    expect(back.body.data).toMatchObject({ status: 'accepted', mutual: true });
    expect((await request.get('/api/v1/connections').set(as(a))).body.data).toHaveLength(1);
  });

  it('withdraw: the sender takes it back and the recipient’s notification disappears; then a 30-day cooldown', async () => {
    const [a, b] = [await person(), await person()];
    const id = (await bump(a, b)).body.data.bump._id;
    expect(await Notification.countDocuments({ userId: b._id })).toBe(1);
    expect((await request.delete(`/api/v1/fistbumps/${id}`).set(as(b))).status).toBe(404);
    expect((await request.delete(`/api/v1/fistbumps/${id}`).set(as(a))).status).toBe(200);
    expect(await Notification.countDocuments({ userId: b._id })).toBe(0);
    expect((await request.get('/api/v1/fistbumps/incoming').set(as(b))).body.data).toHaveLength(0);
    const again = await bump(a, b);
    expect(again.status).toBe(429);
    expect(again.body.code).toBe('BUMP_COOLDOWN');
  });

  it('pending bumps expire after 30 days (mocked time): hidden, can’t be accepted, the job marks them, a new bump is allowed', async () => {
    const [a, b] = [await person(), await person()];
    const id = (await bump(a, b)).body.data.bump._id;
    await backdate({}, LIMITS.expiryDays + 1);
    expect((await request.get('/api/v1/fistbumps/incoming').set(as(b))).body.data).toHaveLength(0);
    const late = await request.post(`/api/v1/fistbumps/${id}/accept`).set(as(b));
    expect(late.status).toBe(409);
    expect(await expireStale()).toBe(1);
    expect((await FistBump.findById(id).lean()).status).toBe('expired');
    expect((await bump(a, b)).status).toBe(201);
  });

  it('removing a connection ends it quietly', async () => {
    const [a, b] = [await person(), await person()];
    await bump(a, b);
    await bump(b, a);
    expect((await request.delete(`/api/v1/connections/${b._id}`).set(as(a))).status).toBe(200);
    expect((await request.get('/api/v1/connections').set(as(b))).body.data).toHaveLength(0);
  });
});

describe('limits (spec §9)', () => {
  it(`at most ${LIMITS.perDay} sent per Delhi day`, async () => {
    const a = await person();
    const targets = await Promise.all(Array.from({ length: LIMITS.perDay + 1 }, () => person()));
    for (const t of targets.slice(0, LIMITS.perDay)) expect((await bump(a, t)).status).toBe(201);
    const over = await bump(a, targets[LIMITS.perDay]);
    expect(over.status).toBe(429);
    expect(over.body.code).toBe('DAILY_LIMIT');
  });

  it(`at most ${LIMITS.pending} waiting`, async () => {
    const a = await person();
    const targets = await Promise.all(Array.from({ length: LIMITS.pending + 1 }, () => person()));
    // 50 sent over the last few days (so the daily limit doesn't apply).
    await FistBump.collection.insertMany(
      targets.slice(0, LIMITS.pending).map((t, i) => ({
        fromUserId: a._id,
        toUserId: t._id,
        pairKey: [String(a._id), String(t._id)].sort().join(':'),
        note: '',
        status: 'pending',
        live: true,
        createdAt: new Date(Date.now() - (2 + (i % 20)) * DAY),
        updatedAt: new Date(),
      })),
    );
    const over = await bump(a, targets[LIMITS.pending]);
    expect(over.status).toBe(429);
    expect(over.body.code).toBe('PENDING_LIMIT');
  });
});

describe('blocks (spec §18 rule 3)', () => {
  it('blocked either way: can’t bump; a block ends pending bumps and connections', async () => {
    const [a, b, c] = [await person(), await person(), await person()];
    await request.post(`/api/v1/moderation/block/${b._id}`).set(as(a));
    expect((await bump(b, a)).status).toBe(404);
    expect((await bump(a, b)).status).toBe(404);

    await bump(a, c);
    await bump(c, a); // connected
    const pendingFromC = await person();
    await bump(pendingFromC, a);
    await request.post(`/api/v1/moderation/block/${a._id}`).set(as(c));
    await request.post(`/api/v1/moderation/block/${pendingFromC._id}`).set(as(a));
    expect((await request.get('/api/v1/connections').set(as(a))).body.data).toHaveLength(0);
    expect((await request.get('/api/v1/fistbumps/incoming').set(as(a))).body.data).toHaveLength(0);
    expect(await FistBump.countDocuments({ live: true })).toBe(0);
  });
});

describe('profile gate (spec §8): enforced server-side', () => {
  const withShade = async (u) => {
    const item = await CatalogItem.create({
      kind: 'film',
      provider: 'text',
      providerId: `film-${u.username}`,
      key: `text:film:film-${u.username}`,
      title: 'Masaan',
      verified: false,
    });
    await UserShade.create({
      userId: u._id,
      shade: 'film',
      lists: { films: [{ itemId: item._id, rank: 1 }] },
      itemIds: [item._id],
    });
  };

  it('anyone with the link sees an open room’s lists, never the match, socials or account details', async () => {
    const b = await person();
    await withShade(b);
    const visitor = await request.get(`/api/v1/users/${b.username}`);
    expect(visitor.status).toBe(200);
    expect(visitor.body.data.canViewFull).toBe(false);
    expect(visitor.body.data.shades[0].lists.films[0].item.title).toBe('Masaan');
    expect(visitor.body.data).not.toHaveProperty('socials');
    expect(JSON.stringify(visitor.body)).not.toMatch(
      /email|googleSub|h3Cell|bumpAttempts|itemIds|embedding|openRoom/,
    );
    expect((await request.get(`/api/v1/match/${b._id}`)).status).toBe(401);
  });

  it('a closed room gives visitors and shade-less viewers the preview only, even calling the API directly', async () => {
    const b = await person();
    await withShade(b);
    const closed = await request.patch('/api/v1/users/me').set(as(b)).send({ openRoom: false });
    expect(closed.body.data.openRoom).toBe(false);
    const visitor = await request.get(`/api/v1/users/${b.username}`);
    expect(visitor.status).toBe(200);
    expect(visitor.body.data).toMatchObject({
      username: b.username,
      canViewFull: false,
      topItems: { film: { title: 'Masaan' } },
    });
    expect(visitor.body.data).not.toHaveProperty('shades');
    expect(visitor.body.data).not.toHaveProperty('socials');
    expect(JSON.stringify(visitor.body)).not.toMatch(/email|googleSub|h3Cell|bumpAttempts/);

    const noShade = await guest();
    const gated = await request.get(`/api/v1/users/${b.username}`).set(as(noShade));
    expect(gated.body.data).not.toHaveProperty('shades');
    expect((await request.get(`/api/v1/match/${b._id}`).set(as(noShade))).status).toBe(403);

    await withShade(noShade);
    const full = await request.get(`/api/v1/users/${b.username}`).set(as(noShade));
    expect(full.body.data.canViewFull).toBe(true);
    expect(full.body.data.shades[0].lists.films[0].item.title).toBe('Masaan');
    expect(full.body.data).not.toHaveProperty('socials');
    expect(full.body.data.fistBump).toMatchObject({
      state: 'none',
      viewerCanBump: false,
      targetCanReceive: true,
    });
  });

  it('match: percent, reasons and shared items for qualified viewers; priorities for many', async () => {
    const [a, b, c] = [await person(), await person(), await person()];
    const item = await CatalogItem.create({
      kind: 'film',
      provider: 'text',
      providerId: 'paris texas',
      key: 'text:film:paris texas',
      title: 'Paris, Texas',
      verified: false,
      userCount: 2,
    });
    for (const u of [a, b]) {
      await UserShade.create({
        userId: u._id,
        shade: 'film',
        lists: { films: [{ itemId: item._id, rank: 1 }] },
        itemIds: [item._id],
      });
    }
    await withShade(c);
    const m = await request.get(`/api/v1/match/${b._id}`).set(as(a));
    expect(m.status).toBe(200);
    expect(m.body.data.percent).toBe(100);
    expect(m.body.data.shared[0].title).toBe('Paris, Texas');
    expect(m.body.data.reasons[0]).toBe('You both put *Paris, Texas* in your top 5.');
    const pr = await request
      .post('/api/v1/match/priorities')
      .set(as(a))
      .send({ ids: [String(b._id), String(c._id), String(a._id)] });
    expect(pr.body.data).toEqual({ [b._id]: 100, [c._id]: 0 });
  });
});

describe('notifications', () => {
  it('lists newest first with the unread count; mark one or all read', async () => {
    const [a, b, c] = [await person(), await person(), await person()];
    await bump(a, c);
    await bump(b, c);
    const list = await request.get('/api/v1/notifications').set(as(c));
    expect(list.body.data.unread).toBe(2);
    expect(list.body.data.items.map((i) => i.actor.username)).toEqual([b.username, a.username]);
    const one = await request
      .post('/api/v1/notifications/read')
      .set(as(c))
      .send({ ids: [list.body.data.items[0]._id] });
    expect(one.body.data.unread).toBe(1);
    const all = await request.post('/api/v1/notifications/read').set(as(c)).send({ all: true });
    expect(all.body.data.unread).toBe(0);
  });

  it('arrive live over the socket; connecting needs a valid token', async () => {
    const server = http.createServer(app);
    initSocket(server);
    await new Promise((r) => server.listen(0, r));
    const url = `http://127.0.0.1:${server.address().port}`;
    try {
      const bad = ioClient(url, { auth: { token: 'nope' }, transports: ['websocket'] });
      const err = await new Promise((r) => bad.on('connect_error', r));
      expect(err.message).toBe('UNAUTHORIZED');
      bad.close();

      const [a, b] = [await person(), await person()];
      const client = ioClient(url, { auth: { token: tokenOf(b) }, transports: ['websocket'] });
      await new Promise((r) => client.on('connect', r));
      const got = new Promise((r) => client.on('notification', r));
      await bump(a, b, { note: 'live!' });
      const payload = await got;
      expect(payload).toMatchObject({
        type: 'bump_received',
        data: { note: 'live!' },
        actor: { username: a.username },
      });
      client.close();
    } finally {
      await closeSocket();
      await new Promise((r) => server.close(r));
    }
  });
});

describe('email rules (spec §10)', () => {
  it(`Google users only, per-type opt-out, at most ${DAILY_EMAIL_CAP} a day`, async () => {
    const b = await person();
    const noEmail = await person({ email: undefined });
    const senders = await Promise.all(Array.from({ length: DAILY_EMAIL_CAP + 2 }, () => person()));
    await bump(senders[0], noEmail);
    expect(outbox).toHaveLength(0);
    for (const s of senders) await bump(s, b);
    expect(outbox.filter((m) => m.to === b.email)).toHaveLength(DAILY_EMAIL_CAP);
    // Notifications are never capped.
    expect(await Notification.countDocuments({ userId: b._id })).toBe(DAILY_EMAIL_CAP + 2);
  });

  it('the unsubscribe link turns that email type off; settings can turn it back on', async () => {
    const [a, b] = [await person(), await person()];
    await bump(a, b);
    const link = outbox[0].headers['List-Unsubscribe'].slice(1, -1);
    const res = await request.get(link.replace(/^https?:\/\/[^/]+/, ''));
    expect(res.status).toBe(200);
    expect(res.text).toContain('Unsubscribed');
    expect((await User.findById(b._id).lean()).emailOptOut).toEqual(['bump_received']);
    expect((await request.get('/api/v1/email/unsubscribe?token=forged.token')).status).toBe(400);

    await redis.flushall();
    outbox.length = 0;
    await bump(await person(), b);
    expect(outbox).toHaveLength(0);
    await request.patch('/api/v1/users/me').set(as(b)).send({ emailOptOut: [] });
    await bump(await person(), b);
    expect(outbox).toHaveLength(1);
  });
});
