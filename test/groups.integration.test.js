import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import supertest from 'supertest';

// Organising groups, plans on profiles, and type counts (Phase 11).

const flags = vi.hoisted(() => ({ eventSubmissions: true }));
vi.mock('../src/config/features.js', async (importOriginal) => {
  const real = await importOriginal();
  return { ...real, isFeatureEnabled: (f) => (f in flags ? flags[f] : real.isFeatureEnabled(f)) };
});

const { default: app } = await import('../src/app.js');
const { default: User } = await import('../src/models/User.js');
const { default: Event } = await import('../src/models/Event.js');
const { default: EventType } = await import('../src/models/EventType.js');
const { default: EventGoing } = await import('../src/models/EventGoing.js');
const { default: OrganizingGroup } = await import('../src/models/OrganizingGroup.js');
const { default: BlockList } = await import('../src/models/BlockList.js');
const { signToken } = await import('../src/utils/jwt.js');
const { DAY_MS, dayKey } = await import('../src/services/events/time.js');
const { SAKET_CELL, useTestDb } = await import('./helpers.js');

useTestDb();
const request = supertest(app);
const as = (u) =>
  u
    ? { Authorization: `Bearer ${signToken({ id: String(u._id) }, { guest: u.role === 'guest' })}` }
    : {};
const ist = (local) => new Date(`${local}+05:30`);

let n = 0;
const person = (over = {}) => {
  n += 1;
  return User.create({
    role: 'user',
    googleSub: `gg-${n}`,
    email: `gp${n}@example.com`,
    username: `grouper_${n}`,
    avatarId: 'av03',
    ageConfirmedAt: new Date(),
    location: { h3Cell: SAKET_CELL, localityName: 'Saket' },
    ...over,
  });
};
const admin = () => person({ role: 'admin' });
const HKV = [77.1947, 28.5535];

let types;
const event = (over = {}) =>
  Event.create({
    title: 'Sunday run',
    type: types.run._id,
    startsAt: ist('2026-11-29T07:00:00'),
    endsAt: ist('2026-11-29T09:00:00'),
    venueName: 'Lodhi Garden',
    area: 'Lodhi',
    location: { type: 'Point', coordinates: HKV },
    ...over,
  });
const group = (over = {}) =>
  OrganizingGroup.create({ name: 'Delhi Run Club', slug: 'delhi-run-club', ...over });

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(ist('2026-11-26T12:00:00'));
  const [run, books, film] = await EventType.create([
    { name: 'Running', slug: 'running' },
    { name: 'Book club', slug: 'book-club' },
    { name: 'Screening', slug: 'screening' },
  ]);
  types = { run, books, film };
});
afterEach(() => vi.useRealTimers());

describe('admin manages organising groups', () => {
  it('creates a group with checked links and a unique slug; only admins can', async () => {
    const adm = await admin();
    const body = {
      name: 'Delhi Run Club',
      description: 'Easy 5k every Sunday',
      links: {
        instagram: 'https://instagram.com/Delhi.RunClub/',
        whatsapp: 'https://chat.whatsapp.com/AbCdEf1234567890',
        website: 'https://drc.example.in',
      },
    };
    expect(
      (
        await request
          .post('/api/v1/groups/admin')
          .set(as(await person()))
          .send(body)
      ).status,
    ).toBe(403);
    const a = await request.post('/api/v1/groups/admin').set(as(adm)).send(body);
    expect(a.status, JSON.stringify(a.body)).toBe(201);
    expect(a.body.data).toMatchObject({
      slug: 'delhi-run-club',
      links: { instagram: 'delhi.runclub' },
    });
    const b = await request.post('/api/v1/groups/admin').set(as(adm)).send(body);
    expect(b.body.data.slug).toBe('delhi-run-club-2');
  });

  it('refuses bad links and unclean names', async () => {
    const adm = await admin();
    const bad = await request
      .post('/api/v1/groups/admin')
      .set(as(adm))
      .send({ name: 'Run Club', links: { whatsapp: 'javascript:alert(1)' } });
    expect(bad.status).toBe(400);
    expect(bad.body.code || bad.body.errors).toBeTruthy();
  });

  it('assigns a group to an event; events carry a small summary only while the group is live', async () => {
    const adm = await admin();
    const g = await group();
    const e = await event();
    const set = await request
      .patch(`/api/v1/events/admin/events/${e._id}`)
      .set(as(adm))
      .send({ group: String(g._id) });
    expect(set.status, JSON.stringify(set.body)).toBe(200);
    const day = {
      from: ist('2026-11-29T00:00:00').toISOString(),
      to: ist('2026-11-30T00:00:00').toISOString(),
    };
    let [item] = (await request.get('/api/v1/events').query(day)).body.data;
    expect(item.group).toEqual({
      slug: 'delhi-run-club',
      name: 'Delhi Run Club',
      emoji: '✨',
      logoHash: '', // no logo yet (Phase 39)
      color: '#ffb547',
      links: { instagram: '', whatsapp: '', website: '' }, // where to join officially (Phase 28)
    });
    await request.patch(`/api/v1/groups/admin/${g._id}`).set(as(adm)).send({ status: 'hidden' });
    [item] = (await request.get('/api/v1/events').query(day)).body.data;
    expect(item.group).toBeNull();
  });
});

describe('the groups list (Phase 26)', () => {
  it('lists every live group, with or without plans, with the kinds they host', async () => {
    const hosting = await group({ name: 'Runners', slug: 'runners' });
    const readers = await group({ name: 'Readers', slug: 'readers' });
    await group({ name: 'Quiet Club', slug: 'quiet-club' }); // no events at all
    await group({ name: 'Hidden', slug: 'hidden', status: 'rejected' });
    await event({ group: hosting._id }); // 29 Nov, a run
    await event({
      group: readers._id,
      type: types.books._id,
      startsAt: ist('2026-11-10T10:00:00'), // in the past: still counts as a kind they host
      endsAt: ist('2026-11-10T12:00:00'),
    });
    const list = (await request.get('/api/v1/groups')).body.data;
    expect(list.map((g) => g.name).sort()).toEqual(['Quiet Club', 'Readers', 'Runners']);
    const by = Object.fromEntries(list.map((g) => [g.name, g]));
    expect(by.Runners.upcoming).toBe(1);
    expect(by.Runners.types.map((t) => t.name)).toEqual(['Running']);
    expect(by.Readers.upcoming).toBe(0);
    expect(by.Readers.types.map((t) => t.name)).toEqual(['Book club']);
    expect(by['Quiet Club'].types).toEqual([]);
  });
});

describe('group pages', () => {
  it('lists upcoming and past events with counts; unknown or hidden groups are 404', async () => {
    const g = await group();
    await event({ group: g._id });
    await event({
      group: g._id,
      title: 'Last Sunday',
      startsAt: ist('2026-11-22T07:00:00'),
      endsAt: ist('2026-11-22T09:00:00'),
    });
    await event({ title: 'Someone else’s run' });
    const page = await request.get('/api/v1/groups/delhi-run-club');
    expect(page.status, JSON.stringify(page.body)).toBe(200);
    expect(page.body.data.upcoming.map((e) => e.title)).toEqual(['Sunday run']);
    expect(page.body.data.past.map((e) => e.title)).toEqual(['Last Sunday']);
    expect(page.body.data.stats).toMatchObject({ upcoming: 1, held: 1 });
    expect((await request.get('/api/v1/groups/nobody-here')).status).toBe(404);
    await OrganizingGroup.updateOne({ _id: g._id }, { status: 'hidden' });
    expect((await request.get('/api/v1/groups/delhi-run-club')).status).toBe(404);
  });

  it('shows the same upcoming count on the groups list and on the group page', async () => {
    const g = await group();
    // A weekly series (every Sunday, no end), a plan 45 days out (beyond 30), one past plan.
    await event({
      group: g._id,
      title: 'Weekly run',
      recurrence: { weekdays: [0], until: null },
    });
    await event({
      group: g._id,
      title: 'Winter 10k',
      startsAt: ist('2027-01-10T07:00:00'),
      endsAt: ist('2027-01-10T09:00:00'),
    });
    await event({
      group: g._id,
      title: 'Last Sunday',
      startsAt: ist('2026-11-22T07:00:00'),
      endsAt: ist('2026-11-22T09:00:00'),
    });
    const card = (await request.get('/api/v1/groups')).body.data.find((x) => x.slug === g.slug);
    const page = (await request.get(`/api/v1/groups/${g.slug}`)).body.data;
    expect(card.upcoming).toBe(2); // the weekly run's next Sunday plus the winter 10k (Phases 20, 30)
    expect(page.stats.upcoming).toBe(card.upcoming);
    expect(page.upcoming).toHaveLength(card.upcoming);
    expect(page.upcoming.some((e) => e.title === 'Winter 10k')).toBe(true);
  });

  it('ranks groups by how many people are going to their upcoming events', async () => {
    const quiet = await group({ name: 'Quiet Readers', slug: 'quiet-readers' });
    const busy = await group({ name: 'Busy Runners', slug: 'busy-runners' });
    await event({ group: quiet._id });
    const e = await event({ group: busy._id });
    const [a, b] = await Promise.all([person(), person()]);
    await EventGoing.create([
      { eventId: e._id, userId: a._id, date: '2026-11-29' },
      { eventId: e._id, userId: b._id, date: '2026-11-29' },
    ]);
    const list = (await request.get('/api/v1/groups')).body.data;
    expect(list.map((g) => [g.slug, g.going, g.upcoming])).toEqual([
      ['busy-runners', 2, 1],
      ['quiet-readers', 0, 1],
    ]);
  });
});

describe('suggesting a group with a submission', () => {
  const body = (over = {}) => ({
    title: 'Poetry at Khan Market',
    type: String(types.books._id),
    startsAt: ist('2026-11-28T18:00:00').toISOString(),
    endsAt: ist('2026-11-28T20:00:00').toISOString(),
    place: {
      name: 'Café Turtle',
      address: '2 Khan Market, New Delhi',
      area: 'Khan Market',
      lng: 77.2273,
      lat: 28.6003,
      source: 'search',
    },
    price: { kind: 'free' },
    sourceUrl: 'https://instagram.com/p/xyz',
    ...over,
  });

  it('a new group stays pending and goes live when the event is approved (one review)', async () => {
    const u = await person();
    const adm = await admin();
    const r = await request
      .post('/api/v1/events/submissions')
      .set(as(u))
      .send(body({ newGroup: { name: 'Words & Chai', links: { instagram: '@wordsandchai' } } }));
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    const g = await OrganizingGroup.findOne({ slug: 'words-chai' }).lean();
    expect(g).toMatchObject({ status: 'pending', links: { instagram: 'wordsandchai' } });
    expect((await request.get('/api/v1/groups/words-chai')).status).toBe(404); // not public yet
    const queue = (await request.get('/api/v1/events/admin/queue').set(as(adm))).body.data;
    expect(queue[0].group).toMatchObject({ name: 'Words & Chai', status: 'pending' });
    await request
      .post(`/api/v1/events/admin/events/${r.body.data._id}/approve`)
      .set(as(adm))
      .send({});
    expect((await request.get('/api/v1/groups/words-chai')).status).toBe(200);
  });

  it('a rejected event takes its suggested group with it', async () => {
    const u = await person();
    const adm = await admin();
    const r = await request
      .post('/api/v1/events/submissions')
      .set(as(u))
      .send(body({ newGroup: { name: 'Words & Chai' } }));
    await request
      .post(`/api/v1/events/admin/events/${r.body.data._id}/reject`)
      .set(as(adm))
      .send({ reason: 'Not in NCR' });
    expect((await OrganizingGroup.findOne({ slug: 'words-chai' }).lean()).status).toBe('rejected');
  });

  it('can pick an existing live group, not a pending one; not both', async () => {
    const u = await person();
    const live = await group();
    const pending = await group({ name: 'Pending', slug: 'pending', status: 'pending' });
    expect(
      (
        await request
          .post('/api/v1/events/submissions')
          .set(as(u))
          .send(body({ group: String(live._id) }))
      ).status,
    ).toBe(201);
    const bad = await request
      .post('/api/v1/events/submissions')
      .set(as(u))
      .send(body({ group: String(pending._id) }));
    expect(bad.status).toBe(400);
    const both = await request
      .post('/api/v1/events/submissions')
      .set(as(u))
      .send(body({ group: String(live._id), newGroup: { name: 'X Y' } }));
    expect(both.status).toBe(400);
  });
});

describe('plans on profiles', () => {
  it('shows upcoming events someone is in to signed-in viewers; hidden on request; blocks 404', async () => {
    const owner = await person({ username: 'runner_ria' });
    const viewer = await person();
    const e = await event();
    const past = await event({
      title: 'Done',
      startsAt: ist('2026-11-20T07:00:00'),
      endsAt: ist('2026-11-20T09:00:00'),
    });
    await EventGoing.create([
      { eventId: e._id, userId: owner._id, date: '2026-11-29' },
      { eventId: past._id, userId: owner._id, date: '2026-11-20' },
    ]);
    const url = '/api/v1/users/runner_ria/plans';
    expect((await request.get(url)).body.data).toMatchObject({ visible: false, reason: 'signin' });
    const seen = (await request.get(url).set(as(viewer))).body.data;
    expect(seen.visible).toBe(true);
    expect(seen.items.map((i) => i.title)).toEqual(['Sunday run']);

    expect(
      (await request.patch('/api/v1/users/me').set(as(owner)).send({ showPlans: false })).status,
    ).toBe(200);
    expect((await request.get(url).set(as(viewer))).body.data).toMatchObject({
      visible: false,
      reason: 'hidden',
    });
    const own = (await request.get(url).set(as(owner))).body.data;
    expect(own).toMatchObject({ visible: true, hidden: true });
    expect(own.items).toHaveLength(1);

    await BlockList.create({ blockerId: owner._id, blockedId: viewer._id });
    expect((await request.get(url).set(as(viewer))).status).toBe(404);
  });
});

describe('interested and been-to on profiles', () => {
  // Plans relative to now so the test doesn't rot: [start, end] a given number of days away.
  const when = (days, hours = 2) => {
    const startsAt = new Date(Date.now() + days * DAY_MS);
    return { startsAt, endsAt: new Date(startsAt.getTime() + hours * 3_600_000) };
  };

  it('returns going, interested (saves not already going) and been-to, newest first', async () => {
    const viewer = await person();
    const goingEvent = await event({ title: 'Going soon', ...when(2) });
    const savedEvent = await event({ title: 'Saved one', ...when(4) });
    const savedAndGoing = await event({ title: 'Both', ...when(3) });
    const savedOver = await event({ title: 'Saved but over', ...when(-3) });
    const lastWeek = await event({ title: 'Last week', ...when(-7) });
    const lastMonth = await event({ title: 'Last month', ...when(-30) });
    const ancient = await event({ title: 'Ancient', ...when(-90) });
    const cancelled = await event({ title: 'Cancelled', ...when(-5), status: 'cancelled' });
    const owner = await person({
      username: 'wanderer',
      savedEvents: [savedEvent._id, savedAndGoing._id, savedOver._id],
    });
    await EventGoing.create(
      [goingEvent, savedAndGoing, lastWeek, lastMonth, ancient, cancelled].map((e) => ({
        eventId: e._id,
        userId: owner._id,
        date: dayKey(e.startsAt),
      })),
    );

    const url = '/api/v1/users/wanderer/plans';
    const seen = (await request.get(url).set(as(viewer))).body.data;
    expect(seen.items.map((i) => i.title)).toEqual(['Going soon', 'Both']);
    expect(seen.interested.map((i) => i.title)).toEqual(['Saved one']);
    expect(seen.past.map((i) => i.title)).toEqual(['Last week', 'Last month']);

    // Signed out → nothing, with all three lists present.
    expect((await request.get(url)).body.data).toEqual({
      visible: false,
      reason: 'signin',
      items: [],
      interested: [],
      past: [],
    });

    // Hiding covers all three lists for others; the owner still sees them, flagged hidden.
    await request.patch('/api/v1/users/me').set(as(owner)).send({ showPlans: false });
    expect((await request.get(url).set(as(viewer))).body.data).toEqual({
      visible: false,
      reason: 'hidden',
      items: [],
      interested: [],
      past: [],
    });
    const own = (await request.get(url).set(as(owner))).body.data;
    expect(own).toMatchObject({ visible: true, hidden: true });
    expect(own.interested).toHaveLength(1);
    expect(own.past).toHaveLength(2);

    await BlockList.create({ blockerId: owner._id, blockedId: viewer._id });
    expect((await request.get(url).set(as(viewer))).status).toBe(404);
  });
});

describe('event types with upcoming counts', () => {
  it('counts plans in the next 30 days per type', async () => {
    await event();
    await event({ type: types.books._id, title: 'Book swap' });
    await event({
      type: types.film._id,
      title: 'Too far ahead',
      startsAt: ist('2027-02-01T19:00:00'),
      endsAt: ist('2027-02-01T21:00:00'),
    });
    const list = (await request.get('/api/v1/events/types')).body.data;
    const count = Object.fromEntries(list.map((t) => [t.slug, t.upcoming]));
    expect(count).toEqual({ running: 1, 'book-club': 1, screening: 0 });
  });
});
