import { describe, expect, it } from 'vitest';
import supertest from 'supertest';

const { default: app } = await import('../src/app.js');
const { default: User } = await import('../src/models/User.js');
const { default: Area } = await import('../src/models/Area.js');
const { default: Firefly } = await import('../src/models/Firefly.js');
const { default: Notification } = await import('../src/models/Notification.js');
const { default: BlockList } = await import('../src/models/BlockList.js');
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
    googleSub: `ff-${n}`,
    email: `ff${n}@example.com`,
    username: `flyer_${n}`,
    avatarId: 'av03',
    ageConfirmedAt: new Date(),
    ...over,
  });
};
const seedAreas = () =>
  Area.create([
    {
      key: 'delhi--saket',
      name: 'Saket',
      label: 'Saket',
      city: 'delhi',
      location: { coordinates: [77.2167, 28.5245] },
    },
    {
      key: 'delhi--dwarka',
      name: 'Dwarka',
      label: 'Dwarka',
      city: 'delhi',
      location: { coordinates: [77.046, 28.5921] },
    },
  ]);
const text = (over = {}) => ({
  item: { kind: 'song', text: 'Kho Gaye Hum Kahan' },
  note: 'play it at 2am',
  ...over,
});
const release = (body, headers = dev(1)) =>
  request.post('/api/v1/fireflies').set(headers).send(body);

describe('fireflies', () => {
  it('anyone can release one; it shows in the sky without its text', async () => {
    await seedAreas();
    const res = await release(text({ areaKey: 'delhi--saket' })).expect(200);
    expect(res.body.data).toMatchObject({
      item: { kind: 'song', title: 'Kho Gaye Hum Kahan', catalog: null },
      note: 'play it at 2am',
      signature: { kind: 'anon' },
      originLabel: 'Saket',
      catches: 0,
      mine: true,
    });
    const sky = await request.get('/api/v1/fireflies').expect(200);
    expect(sky.body.data.fireflies).toHaveLength(1);
    expect(sky.body.data.fireflies[0]).not.toHaveProperty('note');
    expect(sky.body.data.fireflies[0].origin).toHaveLength(2);
  });

  it('needs a device id to release, catch or report', async () => {
    await request.post('/api/v1/fireflies').send(text()).expect(400);
  });

  it('allows swearing and links; blocks slurs, phone numbers and emails', async () => {
    await seedAreas();
    await release(text({ note: 'fucking masterpiece https://youtu.be/x1' })).expect(200);
    const slur = await release(text({ note: 'for every retard out there' })).expect(400);
    expect(slur.body.errorCode || slur.body.code || JSON.stringify(slur.body)).toMatch(
      /FIREFLY_SLUR/,
    );
    await release(text({ note: 'call 98765 43210' })).expect(400);
    await release(text({ note: 'mail a@b.co' })).expect(400);
    await release(text({ sign: 'nickname', nickname: 'chamar' })).expect(400);
  });

  it('signs with a nickname (no @) or a username (signed in only)', async () => {
    await seedAreas();
    const nick = await release(text({ sign: 'nickname', nickname: '@@midnight_rider' })).expect(
      200,
    );
    expect(nick.body.data.signature).toEqual({ kind: 'nickname', nickname: 'midnight_rider' });
    await release(text({ sign: 'user' }), dev(2)).expect(401);
    const user = await person();
    const signed = await release(text({ sign: 'user' }), { ...dev(3), ...as(user) }).expect(200);
    expect(signed.body.data.signature).toMatchObject({ kind: 'user', username: user.username });

    // Blocked either way: the name disappears for that viewer.
    const other = await person();
    await BlockList.create({ blockerId: user._id, blockedId: other._id });
    const seen = await request
      .get(`/api/v1/fireflies/${signed.body.data.id}`)
      .set({ ...dev(4), ...as(other) })
      .expect(200);
    expect(seen.body.data.signature).toEqual({ kind: 'anon' });
  });

  it('counts a catch once per phone, stamps postmarks, and tells a signed-in sender', async () => {
    await seedAreas();
    const user = await person();
    const { body } = await release(text({ sign: 'user', areaKey: 'delhi--dwarka' }), {
      ...dev(1),
      ...as(user),
    });
    const id = body.data.id;

    // Opening your own doesn't count.
    await request.post(`/api/v1/fireflies/${id}/catch`).set(dev(1)).expect(200);
    const c1 = await request.post(`/api/v1/fireflies/${id}/catch`).set(dev(2)).expect(200);
    expect(c1.body.data).toMatchObject({ catches: 1, you: { caught: true } });
    await request.post(`/api/v1/fireflies/${id}/catch`).set(dev(2)).expect(200);
    expect((await Firefly.findById(id)).catches).toBe(1);
    expect(await Notification.countDocuments({ userId: user._id, type: 'firefly_caught' })).toBe(1);

    const on = await request.post(`/api/v1/fireflies/${id}/fly-on`).set(dev(2)).expect(200);
    expect(on.body.data.postmarks).toEqual([{ label: 'Dwarka', at: expect.any(String) }]);
    await request.post(`/api/v1/fireflies/${id}/fly-on`).set(dev(2)).expect(200);
    expect((await Firefly.findById(id)).postmarks).toHaveLength(1);
    await request.post(`/api/v1/fireflies/${id}/fly-on`).set(dev(1)).expect(400); // your own

    const mine = await request.get('/api/v1/fireflies/mine').set(dev(1)).expect(200);
    expect(mine.body.data[0]).toMatchObject({ id, catches: 1, postmarks: 1, flying: true });
  });

  it('hides a firefly after 3 phones report it; an admin can restore it', async () => {
    await seedAreas();
    const { body } = await release(text());
    const id = body.data.id;
    for (const d of [2, 3, 3, 4])
      await request.post(`/api/v1/fireflies/${id}/report`).set(dev(d)).expect(200);
    expect(await Firefly.findById(id)).toMatchObject({
      reports: 3,
      hidden: true,
      hiddenReason: 'reports',
    });
    await request.get(`/api/v1/fireflies/${id}`).expect(404);
    expect((await request.get('/api/v1/fireflies')).body.data.fireflies).toHaveLength(0);

    const admin = await person({ role: 'admin' });
    await request
      .get('/api/v1/fireflies/admin/all')
      .set(as(await person()))
      .expect(403);
    const list = await request.get('/api/v1/fireflies/admin/all').set(as(admin)).expect(200);
    expect(list.body.data[0]).toMatchObject({ id, reports: 3, hidden: true });
    await request
      .post(`/api/v1/fireflies/admin/${id}/hidden`)
      .set(as(admin))
      .send({ hidden: false })
      .expect(200);
    await request.get(`/api/v1/fireflies/${id}`).expect(200);
  });

  it('limits releases to 5 a day per phone', async () => {
    await seedAreas();
    for (let i = 0; i < 5; i += 1) await release(text(), dev(9)).expect(200);
    await release(text(), dev(9)).expect(429);
  });

  it('expired fireflies leave the sky', async () => {
    await seedAreas();
    const { body } = await release(text());
    await Firefly.updateOne({ _id: body.data.id }, { expiresAt: new Date(Date.now() - 1000) });
    expect((await request.get('/api/v1/fireflies')).body.data.fireflies).toHaveLength(0);
    await request.get(`/api/v1/fireflies/${body.data.id}`).expect(404);
  });
});
