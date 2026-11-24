import { describe, expect, it, vi } from 'vitest';
import supertest from 'supertest';

const flags = vi.hoisted(() => ({ interlinkedTest: true, baseChat: true }));
vi.mock('../src/config/features.js', async (importOriginal) => {
  const real = await importOriginal();
  return { ...real, isFeatureEnabled: (f) => (f in flags ? flags[f] : real.isFeatureEnabled(f)) };
});

const { default: app } = await import('../src/app.js');
const { default: User } = await import('../src/models/User.js');
const { default: UserShade } = await import('../src/models/UserShade.js');
const { default: CatalogItem } = await import('../src/models/CatalogItem.js');
const { default: AdminAction } = await import('../src/models/AdminAction.js');
const { default: Report } = await import('../src/models/Report.js');
const { default: BaseMessage } = await import('../src/models/BaseMessage.js');
const { default: FistBump } = await import('../src/models/FistBump.js');
const { default: InterlinkedTest } = await import('../src/models/InterlinkedTest.js');
const { default: Notification } = await import('../src/models/Notification.js');
const { chartData } = await import('../src/modules/admin/charts.service.js');
const { signToken } = await import('../src/utils/jwt.js');
const { SAKET_CELL, useTestDb } = await import('./helpers.js');

useTestDb();
const request = supertest(app);
const as = (u) => ({
  Authorization: `Bearer ${signToken({ id: String(u._id) }, { guest: u.role === 'guest' })}`,
});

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
    ...over,
  });
};
const admin = () => person({ role: 'admin' });

let item = 0;
const catalog = (title, kind = 'artist') => {
  item += 1;
  return CatalogItem.create({
    kind,
    provider: 'musicbrainz',
    providerId: `p${item}`,
    key: `musicbrainz:${kind}:p${item}`,
    title,
    creatorNames: kind === 'artist' ? [] : ['Someone'],
  });
};
const fill = (user, shade, items) =>
  UserShade.create({
    userId: user._id,
    shade,
    lists: { artists: items.map((i, idx) => ({ itemId: i._id, rank: idx + 1 })) },
    itemIds: items.map((i) => i._id),
  });

describe('admin access', () => {
  it('needs the admin role for every /admin route', async () => {
    const user = await person();
    for (const path of ['/board', '/users', '/reports', '/audit', '/charts']) {
      expect((await request.get(`/api/v1/admin${path}`)).status).toBe(401);
      expect((await request.get(`/api/v1/admin${path}`).set(as(user))).status).toBe(403);
    }
  });
});

describe('launch board', () => {
  it('counts dots, accounts, shades, tests, bumps and submissions without demo users', async () => {
    const boss = await admin();
    const a = await person();
    const b = await person();
    const g = await person({ role: 'guest', googleSub: undefined, email: undefined });
    const demo = await person({ isDemo: true });
    const noDot = await person({ location: {} });
    const song = await catalog('Song');
    for (const u of [a, b, g, demo, noDot]) await fill(u, 'music', [song]);
    await fill(a, 'film', [await catalog('Film', 'film')]);
    await FistBump.create([
      {
        fromUserId: a._id,
        toUserId: b._id,
        pairKey: 'x1',
        status: 'accepted',
        respondedAt: new Date(),
      },
      { fromUserId: b._id, toUserId: g._id, pairKey: 'x2' },
      { fromUserId: demo._id, toUserId: a._id, pairKey: 'x3' },
    ]);
    await InterlinkedTest.create({ code: 'abcd1234', ownerId: a._id, opens: 4 });

    const res = await request.get('/api/v1/admin/board').set(as(boss));
    expect(res.status).toBe(200);
    const d = res.body.data;
    // a, b, guest have a location + a filled shade; demo and noDot don't count.
    expect(d.dots).toEqual({ total: 3, week: 3 });
    expect(d.accounts.guests.total).toBe(1);
    // a, b, noDot, the admin (demo excluded)
    expect(d.accounts.google.total).toBe(4);
    expect(d.shades.music.total).toBe(4);
    expect(d.shades.film.total).toBe(1);
    expect(d.fistBumps.sent.total).toBe(2);
    expect(d.fistBumps.accepted.total).toBe(1);
    expect(d.interlinked).toMatchObject({ created: { total: 1 }, opened: { total: 4 } });
    expect(d.includesDemo).toBe(false);

    const withDemo = await request.get('/api/v1/admin/board?demo=1').set(as(boss));
    expect(withDemo.body.data.includesDemo).toBe(true);
    expect(withDemo.body.data.fistBumps.sent.total).toBe(3);
  });

  it('never includes demo users in production', async () => {
    const boss = await admin();
    vi.stubEnv('NODE_ENV', 'production');
    try {
      const res = await request.get('/api/v1/admin/board?demo=1').set(as(boss));
      expect(res.body.data.includesDemo).toBe(false);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe('audit log', () => {
  it('records successful admin changes, not reads or failures', async () => {
    const boss = await admin();
    const target = await person();
    await request.get('/api/v1/admin/users').set(as(boss)).expect(200);
    await request
      .post(`/api/v1/admin/users/${target._id}/ban`)
      .set(as(boss))
      .send({ reason: 'spam links in Base' })
      .expect(200);
    // Fails (can't ban yourself): not logged.
    await request.post(`/api/v1/admin/users/${boss._id}/ban`).set(as(boss)).send({}).expect(400);
    // Another module's admin route is covered by the same middleware.
    await request
      .post('/api/v1/events/admin/types')
      .set(as(boss))
      .send({ name: 'Poetry', emoji: '📝', color: '#ffaa00', shade: 'books' })
      .expect(201);

    await vi.waitFor(async () => expect(await AdminAction.countDocuments()).toBe(2));
    const rows = await AdminAction.find().sort({ createdAt: 1 }).lean();
    expect(rows[0]).toMatchObject({
      action: 'POST /admin/users/:id/ban',
      targetId: String(target._id),
      summary: { reason: 'spam links in Base' },
      status: 200,
      via: 'api',
    });
    expect(String(rows[0].actorId)).toBe(String(boss._id));
    expect(rows[1].action).toBe('POST /events/admin/types');

    const list = await request.get('/api/v1/admin/audit').set(as(boss));
    expect(list.body.data.items).toHaveLength(2);
    expect(list.body.data.items[0].actor).toBe(boss.username);
    const filtered = await request.get('/api/v1/admin/audit?q=ban').set(as(boss));
    expect(filtered.body.data.items).toHaveLength(1);
  });
});

describe('ban', () => {
  it('signs the person out, blocks sign-in, hides them, and unban restores everything', async () => {
    const boss = await admin();
    const target = await person({ googleSub: 'mock-mockban' });
    await fill(target, 'music', [await catalog('Song')]);
    await BaseMessage.create({ userId: target._id, text: 'hello base' });
    expect((await request.get(`/api/v1/users/${target.username}`)).status).toBe(200);

    const res = await request
      .post(`/api/v1/admin/users/${target._id}/ban`)
      .set(as(boss))
      .send({ reason: 'harassment' });
    expect(res.body.data.ban).toMatchObject({ reason: 'harassment' });

    const me = await request.get('/api/v1/users/me').set(as(target));
    expect(me.status).toBe(401);
    expect(me.body.code).toBe('ACCOUNT_SUSPENDED');
    expect(me.body.message).toBe('This account is suspended');
    const signIn = await request
      .post('/api/v1/auth/google')
      .send({ idToken: 'mock:mockban:x@example.com' });
    expect(signIn.status).toBe(403);
    expect(signIn.body.code).toBe('ACCOUNT_SUSPENDED');
    expect((await request.get(`/api/v1/users/${target.username}`)).status).toBe(404);
    const base = await request.get('/api/v1/base/messages');
    expect(base.body.data.items.map((m) => m.text)).not.toContain('hello base');
    // Nothing deleted.
    expect(await UserShade.countDocuments({ userId: target._id })).toBe(1);
    expect(await BaseMessage.countDocuments({ userId: target._id })).toBe(1);

    const banned = await request.get('/api/v1/admin/users?filter=banned').set(as(boss));
    expect(banned.body.data.items.map((u) => u.username)).toEqual([target.username]);

    await request.delete(`/api/v1/admin/users/${target._id}/ban`).set(as(boss)).expect(200);
    expect((await request.get('/api/v1/users/me').set(as(target))).status).toBe(200);
    expect((await request.get(`/api/v1/users/${target.username}`)).status).toBe(200);
  });

  it('refuses admins and yourself', async () => {
    const boss = await admin();
    const other = await admin();
    const a = await request.post(`/api/v1/admin/users/${other._id}/ban`).set(as(boss)).send({});
    expect(a.body.code).toBe('IS_ADMIN');
    const b = await request.post(`/api/v1/admin/users/${boss._id}/ban`).set(as(boss)).send({});
    expect(b.body.code).toBe('SELF');
  });
});

describe('force-rename', () => {
  it('checks the rules, profanity and uniqueness, then tells the person', async () => {
    const boss = await admin();
    const target = await person({ username: 'old_name' });
    await person({ username: 'taken_name' });
    const url = `/api/v1/admin/users/${target._id}/rename`;

    expect((await request.post(url).set(as(boss)).send({ username: 'fuck_off' })).status).toBe(409);
    const taken = await request.post(url).set(as(boss)).send({ username: 'taken_name' });
    expect(taken.body.code).toBe('USERNAME_UNAVAILABLE');

    const ok = await request.post(url).set(as(boss)).send({ username: 'New_Name' });
    expect(ok.status).toBe(200);
    expect(ok.body.data.username).toBe('new_name');
    const note = await Notification.findOne({ userId: target._id }).lean();
    expect(note).toMatchObject({
      type: 'username_changed',
      data: { previous: 'old_name', username: 'new_name' },
    });
  });
});

describe('reports', () => {
  it('lists reports with what they point at, and updates their status', async () => {
    const boss = await admin();
    const reporter = await person();
    const bad = await person();
    const msg = await BaseMessage.create({ userId: bad._id, text: 'rude words here' });
    await Report.create([
      { reporterId: reporter._id, targetType: 'user', targetId: bad._id, reason: 'spam' },
      { reporterId: reporter._id, targetType: 'base_message', targetId: msg._id, reason: 'rude' },
    ]);
    const res = await request.get('/api/v1/admin/reports').set(as(boss));
    expect(res.body.data.total).toBe(2);
    const byType = Object.fromEntries(res.body.data.items.map((r) => [r.targetType, r]));
    expect(byType.user.target).toMatchObject({ kind: 'user', username: bad.username });
    expect(byType.base_message.target).toMatchObject({
      text: 'rude words here',
      username: bad.username,
    });
    expect(byType.user.reporter).toBe(reporter.username);

    await request
      .patch(`/api/v1/admin/reports/${byType.user._id}`)
      .set(as(boss))
      .send({ status: 'actioned' })
      .expect(200);
    const pending = await request.get('/api/v1/admin/reports').set(as(boss));
    expect(pending.body.data.total).toBe(1);
    const users = await request.get(`/api/v1/admin/users?q=${bad.username}`).set(as(boss));
    expect(users.body.data.items[0].reports).toBe(1);
  });
});

describe("Delhi's shade charts", () => {
  it('only shows items listed by at least 3 people, and areas with at least 3 people', async () => {
    const boss = await admin();
    const common = await catalog('Common Artist');
    const rare = await catalog('Rare Artist');
    const solo = await catalog('Only Me');
    const people = await Promise.all([1, 2, 3, 4].map(() => person()));
    const elsewhere = await Promise.all(
      [1, 2].map(() => person({ location: { h3Cell: SAKET_CELL, localityName: 'Dwarka' } })),
    );
    await fill(people[0], 'music', [common, rare, solo]);
    await fill(people[1], 'music', [common, rare]);
    await fill(people[2], 'music', [common, rare]);
    await fill(people[3], 'music', [common]);
    for (const u of elsewhere) await fill(u, 'music', [common]);

    const top = await chartData({ kind: 'top', shade: 'music' });
    expect(top.rows.map((r) => [r.title, r.people])).toEqual([
      ['Common Artist', 6],
      ['Rare Artist', 3],
    ]);
    const rarest = await chartData({ kind: 'rare', shade: 'music' });
    expect(rarest.rows[0].title).toBe('Rare Artist');
    expect(rarest.rows.map((r) => r.title)).not.toContain('Only Me');

    const opts = await request.get('/api/v1/admin/charts').set(as(boss));
    const music = opts.body.data.shades.find((s) => s.id === 'music');
    expect(music.areas).toEqual(['Saket']); // Dwarka has 2 people
    const tooFew = await request
      .get('/api/v1/admin/charts/top.png?shade=music&area=Dwarka')
      .set(as(boss));
    expect(tooFew.body.code).toBe('TOO_FEW');

    const img = await request.get('/api/v1/admin/charts/top.png?shade=music').set(as(boss));
    expect(img.status).toBe(200);
    expect(img.headers['content-type']).toMatch(/image\/png/);
    expect(img.body.length).toBeGreaterThan(1000);

    const fresh = await chartData({ kind: 'new' });
    expect(fresh.total).toBe(6);
    expect(fresh.areas).toEqual([{ area: 'Saket', people: 4 }]);
  }, 30_000);
});

describe('Interlinked opens', () => {
  it('counts opens by anyone but the owner', async () => {
    const owner = await person();
    const other = await person();
    await fill(owner, 'music', [await catalog('Song')]);
    await InterlinkedTest.create({ code: 'opencode', ownerId: owner._id });
    await request.get('/api/v1/interlinked/opencode').set(as(owner)).expect(200);
    await request.get('/api/v1/interlinked/opencode').set(as(other)).expect(200);
    await request.get('/api/v1/interlinked/opencode').expect(200);
    await vi.waitFor(async () =>
      expect((await InterlinkedTest.findOne({ code: 'opencode' }).lean()).opens).toBe(2),
    );
  });
});
