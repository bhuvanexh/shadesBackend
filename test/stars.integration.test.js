import { describe, expect, it } from 'vitest';
import supertest from 'supertest';

const { default: app } = await import('../src/app.js');
const { default: User } = await import('../src/models/User.js');
const { default: Star } = await import('../src/models/Star.js');
const { default: CatalogItem } = await import('../src/models/CatalogItem.js');
const { default: StarMark } = await import('../src/models/StarMark.js');
const { deleteUserCompletely } = await import('../src/services/users/accountDeletion.js');
const { default: migration008 } = await import('../src/seed/migrations/008-star-mark-ttl.js');
const { default: Notification } = await import('../src/models/Notification.js');
const { signToken } = await import('../src/utils/jwt.js');
const { useTestDb } = await import('./helpers.js');

useTestDb();
const request = supertest(app);
const dev = (n) => ({ 'X-Shades-Device': `device-${String(n).padStart(12, '0')}` });
const as = (u) => ({ Authorization: `Bearer ${signToken({ id: String(u._id) })}` });

let n = 0;
const person = (over = {}) => {
  n += 1;
  return User.create({
    role: 'user',
    googleSub: `star-${n}`,
    email: `star${n}@example.com`,
    username: `stargazer_${n}`,
    avatarId: 'av03',
    ageConfirmedAt: new Date(),
    ...over,
  });
};
const send = (body, headers = dev(1)) => request.post('/api/v1/stars').set(headers).send(body);
const msg = {
  title: 'Watch Laapataa Ladies',
  line: 'Best film I saw this year. Go with your mom.',
};

describe('shooting stars', () => {
  it('anyone can send one; it is anonymous and lasts 45 days', async () => {
    const res = await send(msg).expect(200);
    expect(res.body.data).toMatchObject({ ...msg, catches: 0, mine: true });
    const days = (new Date(res.body.data.expiresAt) - new Date(res.body.data.createdAt)) / 864e5;
    expect(Math.round(days)).toBe(45);
    expect(res.body.data).not.toHaveProperty('userId');
    expect(res.body.data).not.toHaveProperty('deviceHash');
  });

  it('needs a device id, a title, and fits the limits', async () => {
    await request.post('/api/v1/stars').send(msg).expect(400);
    await send({ line: 'no title' }).expect(400);
    await send({ title: 'x'.repeat(61) }).expect(400);
    await send({ title: 'ok', line: 'y'.repeat(141) }).expect(400);
    await send({ title: 'Just a title' }).expect(200);
  });

  it('the light filter: swearing and links pass; phone numbers and emails do not', async () => {
    await send({ title: 'Fuck it, go to Hauz Khas', line: 'https://youtu.be/abc' }).expect(200);
    const phone = await send({ title: 'Call me', line: '98765 43210' }).expect(400);
    expect(phone.body.code || phone.body.errorCode || JSON.stringify(phone.body)).toMatch(
      /STAR_PHONE/,
    );
    await send({ title: 'mail me at a.b@example.com' }).expect(400);
  });

  it('the sky leaves out your own stars and the ones you caught, and holds no words', async () => {
    const mine = (await send(msg, dev(1)).expect(200)).body.data;
    const other = (await send({ title: 'Try the momos at Dolma Aunty' }, dev(2)).expect(200)).body
      .data;
    const sky1 = (await request.get('/api/v1/stars/sky').set(dev(1)).expect(200)).body.data;
    expect(sky1.live).toBe(2);
    expect(sky1.stars.map((s) => s.id)).toEqual([other.id]);
    expect(sky1.stars[0]).not.toHaveProperty('title');

    await request.post(`/api/v1/stars/${other.id}/catch`).set(dev(1)).expect(200);
    const sky2 = (await request.get('/api/v1/stars/sky').set(dev(1)).expect(200)).body.data;
    expect(sky2.stars).toEqual([]);
    // No device: everything live.
    const open = (await request.get('/api/v1/stars/sky').expect(200)).body.data;
    expect(open.stars.map((s) => s.id).sort()).toEqual([mine.id, other.id].sort());
  });

  it('a catch counts once per phone, never for your own, and notifies the sender at milestones', async () => {
    const sender = await person();
    const star = (await send(msg, { ...dev(1), ...as(sender) }).expect(200)).body.data;
    const first = await request.post(`/api/v1/stars/${star.id}/catch`).set(dev(2)).expect(200);
    expect(first.body.data).toMatchObject({ title: msg.title, catches: 1, you: { caught: true } });
    await request.post(`/api/v1/stars/${star.id}/catch`).set(dev(2)).expect(200);
    await request.post(`/api/v1/stars/${star.id}/catch`).set(dev(1)).expect(200);
    expect((await Star.findById(star.id)).catches).toBe(1);
    const notes = await Notification.find({ userId: sender._id, type: 'star_caught' });
    expect(notes).toHaveLength(1);
  });

  it('three reports from different phones hide it; an admin can restore it', async () => {
    const star = (await send(msg).expect(200)).body.data;
    for (const d of [2, 3, 4])
      await request.post(`/api/v1/stars/${star.id}/report`).set(dev(d)).expect(200);
    await request.get(`/api/v1/stars/${star.id}`).expect(404);
    const admin = await person({ role: 'admin' });
    await request
      .get('/api/v1/stars/admin/all')
      .set(as(await person()))
      .expect(403);
    const list = (await request.get('/api/v1/stars/admin/all').set(as(admin)).expect(200)).body
      .data;
    expect(list[0]).toMatchObject({ id: star.id, hidden: true, hiddenReason: 'reports' });
    await request
      .post(`/api/v1/stars/admin/${star.id}/hidden`)
      .set(as(admin))
      .send({ hidden: false })
      .expect(200);
    await request.get(`/api/v1/stars/${star.id}`).expect(200);
  });

  it('"your stars" lists this phone’s stars, live or not', async () => {
    await send(msg, dev(5)).expect(200);
    await Star.create({ title: 'old', deviceHash: 'x', expiresAt: new Date(Date.now() - 1000) });
    const mine = (await request.get('/api/v1/stars/mine').set(dev(5)).expect(200)).body.data;
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ title: msg.title, flying: true });
  });

  it('burnt-out stars are gone', async () => {
    const s = await Star.create({
      title: 'old',
      deviceHash: 'x',
      expiresAt: new Date(Date.now() - 1000),
    });
    await request.post(`/api/v1/stars/${s._id}/catch`).set(dev(2)).expect(404);
    await request.get(`/api/v1/cards/star/${s._id}.png`).expect(404);
    const live = (await send(msg).expect(200)).body.data;
    const png = await request.get(`/api/v1/cards/star/${live.id}.png`).expect(200);
    expect(png.headers['content-type']).toMatch(/png/);
  });
  it('returns device and account catches, newest first, including expired but excluding hidden', async () => {
    const user = await person();
    const first = (await send({ title: 'first' }, dev(1))).body.data;
    const second = (await send({ title: 'second' }, dev(1))).body.data;
    await request
      .post(`/api/v1/stars/${first.id}/catch`)
      .set({ ...dev(2), ...as(user) })
      .expect(200);
    await request.post(`/api/v1/stars/${second.id}/catch`).set(dev(3)).expect(200);
    await Star.updateOne({ _id: first.id }, { expiresAt: new Date(Date.now() - 1000) });
    const account = (
      await request
        .get('/api/v1/stars/caught')
        .set({ ...dev(3), ...as(user) })
        .expect(200)
    ).body.data;
    expect(account.map((s) => s.id)).toEqual([second.id, first.id]);
    const accountOnly = (await request.get('/api/v1/stars/caught').set(as(user)).expect(200)).body
      .data;
    expect(accountOnly.map((s) => s.id)).toEqual([first.id]);
    await request.get('/api/v1/stars/caught').expect(400);
    await Star.updateOne({ _id: second.id }, { hidden: true });
    const visible = (
      await request
        .get('/api/v1/stars/caught')
        .set({ ...dev(3), ...as(user) })
        .expect(200)
    ).body.data;
    expect(visible.map((s) => s.id)).toEqual([first.id]);
  });
  it('searches without a token and snapshots a recommendation on the server', async () => {
    const item = await CatalogItem.create({
      kind: 'film',
      provider: 'tmdb',
      providerId: 'test1',
      key: 'tmdb:film:test1',
      title: 'Moon over Delhi',
      subtitle: '2020',
      thumbUrl: 'https://example.com/cover.jpg',
      searchKeys: ['moon'],
      rankScore: 100,
    });
    await CatalogItem.create({
      kind: 'film',
      provider: 'tmdb',
      providerId: 'merged',
      key: 'tmdb:film:merged',
      title: 'Moon duplicate',
      searchKeys: ['moon'],
      rankScore: 100,
      mergedInto: item._id,
    });
    const found = await request
      .get('/api/v1/stars/search?kind=film&q=moon&source=local')
      .expect(200);
    expect(found.body.data[0]).toMatchObject({ id: String(item._id), title: item.title });
    expect(found.body.data).toHaveLength(1);
    const response = await send({
      kind: 'recommend',
      catalogItemId: String(item._id),
      line: 'Lovely film',
    }).expect(200);
    expect(response.body.data).toMatchObject({
      kind: 'recommend',
      title: item.title,
      item: { title: item.title, thumbUrl: item.thumbUrl },
    });
    await send({ kind: 'recommend', catalogItemId: String(item._id), title: 'spoofed' }).expect(
      400,
    );
    await send({ kind: 'recommend', catalogItemId: String(item._id), line: '98765 43210' }).expect(
      400,
    );
    await request.get('/api/v1/stars/search?kind=artist&q=x').expect(400);
  });
  it('public search writes nothing; a provider hit is resolved only when shot', async () => {
    const before = await CatalogItem.countDocuments();
    const hits = (
      await request.get('/api/v1/stars/search?kind=film&q=moon&source=live').expect(200)
    ).body.data;
    expect(hits.length).toBeGreaterThan(0);
    expect(hits[0].id).toBeUndefined();
    expect(await CatalogItem.countDocuments()).toBe(before);
    const hit = hits[0];
    const shot = await send({
      kind: 'recommend',
      itemKind: 'film',
      provider: hit.provider,
      providerId: hit.providerId,
      line: 'Watch it',
    }).expect(200);
    expect(shot.body.data.item).toMatchObject({ title: hit.title, kind: 'film' });
    expect(await CatalogItem.countDocuments()).toBe(before + 1);
    await send({
      kind: 'recommend',
      itemKind: 'film',
      provider: hit.provider,
      providerId: 'does-not-exist-anywhere',
    }).expect(400);
  });
  it('rate limits anonymous public searches per IP', async () => {
    for (let i = 0; i < 15; i += 1)
      await request.get('/api/v1/stars/search?kind=film&q=').expect(200);
    await request.get('/api/v1/stars/search?kind=film&q=').expect(429);
  });
  it('removes account-linked catches when the account is deleted', async () => {
    const user = await person();
    const star = (await send(msg)).body.data;
    await request
      .post(`/api/v1/stars/${star.id}/catch`)
      .set({ ...dev(2), ...as(user) })
      .expect(200);
    expect(await StarMark.countDocuments({ userId: user._id })).toBe(1);
    await deleteUserCompletely(user._id);
    expect(await StarMark.countDocuments({ userId: user._id })).toBe(0);
  });
  it('migrates the existing mark TTL index in place', async () => {
    const db = StarMark.db.db;
    const index = (await StarMark.collection.indexes()).find((i) => i.key.createdAt === 1);
    await db.command({
      collMod: StarMark.collection.name,
      index: { name: index.name, expireAfterSeconds: 8 * 86400 },
    });
    await migration008();
    expect(
      (await StarMark.collection.indexes()).find((i) => i.name === index.name).expireAfterSeconds,
    ).toBe(47 * 86400);
  });
});
