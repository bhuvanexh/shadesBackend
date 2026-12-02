import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import supertest from 'supertest';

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
const { default: Venue } = await import('../src/models/Venue.js');
const { default: BlockList } = await import('../src/models/BlockList.js');
const { default: Notification } = await import('../src/models/Notification.js');
const { outbox } = await import('../src/services/email/index.js');
const { signToken } = await import('../src/utils/jwt.js');
const { SAKET_CELL, useTestDb } = await import('./helpers.js');

useTestDb();
const request = supertest(app);
const tokenOf = (u) => signToken({ id: String(u._id) }, { guest: u.role === 'guest' });
const as = (u) => (u ? { Authorization: `Bearer ${tokenOf(u)}` } : {});
const ist = (local) => new Date(`${local}+05:30`);
const at = (local) => vi.setSystemTime(ist(local));

let n = 0;
const person = (over = {}) => {
  n += 1;
  return User.create({
    role: 'user',
    googleSub: `g-${n}`,
    email: `p${n}@example.com`,
    username: `eventgoer_${n}`,
    avatarId: 'av03',
    ageConfirmedAt: new Date(),
    location: { h3Cell: SAKET_CELL, localityName: 'Saket' },
    ...over,
  });
};
const guest = () => person({ role: 'guest', googleSub: undefined, email: undefined });
const admin = () => person({ role: 'admin' });

const PIANO_MAN = {
  name: 'Piano Man Jazz Club',
  address: 'B-6/2, Safdarjung Enclave Market, New Delhi',
  area: 'Safdarjung',
  lng: 77.1956,
  lat: 28.5639,
};
const HKV = [77.1947, 28.5535];
const MUMBAI = {
  name: 'Somewhere',
  address: '1 Linking Rd, Bandra',
  area: 'Bandra',
  lng: 72.8777,
  lat: 19.076,
};

let types;
const makeTypes = async () => {
  const [music, film, comedy] = await EventType.create([
    { name: 'Music', slug: 'music', shade: 'music' },
    { name: 'Film & Art', slug: 'film-art', shade: 'film' },
    { name: 'Comedy', slug: 'comedy', shade: 'other' },
  ]);
  types = { music, film, comedy };
};
const event = (over = {}) =>
  Event.create({
    title: 'Something on',
    type: types.music._id,
    startsAt: ist('2026-11-24T19:00:00'),
    endsAt: ist('2026-11-24T22:00:00'),
    venueName: 'Depot48',
    area: 'Hauz Khas',
    location: { type: 'Point', coordinates: HKV },
    ...over,
  });
// Tuesdays and Saturdays 21:00–23:00 from Tue 17 Nov
const weekly = (over = {}) =>
  event({
    title: 'Jazz Night at Piano Man',
    startsAt: ist('2026-11-17T21:00:00'),
    endsAt: ist('2026-11-17T23:00:00'),
    recurrence: { weekdays: [2, 6], until: null },
    venueName: PIANO_MAN.name,
    area: PIANO_MAN.area,
    location: { type: 'Point', coordinates: [PIANO_MAN.lng, PIANO_MAN.lat] },
    ...over,
  });
const list = (query, u) =>
  request
    .get('/api/v1/events')
    .query(query)
    .set(as(u))
    .then((r) => r.body.data);
const ids = (items) => items.map((e) => e._id);
const submission = (over = {}) => ({
  title: 'Indie night at Depot48',
  type: String(types.music._id),
  startsAt: ist('2026-11-28T20:00:00').toISOString(),
  endsAt: ist('2026-11-28T23:00:00').toISOString(),
  place: {
    name: 'Depot48',
    address: 'Hauz Khas Village, New Delhi',
    area: 'Hauz Khas',
    lng: HKV[0],
    lat: HKV[1],
    source: 'search',
  },
  price: { kind: 'paid', amountInr: 499 },
  sourceUrl: 'https://instagram.com/p/abc',
  note: 'Found this on their page',
  ...over,
});
const submit = (u, body) => request.post('/api/v1/events/submissions').set(as(u)).send(body);

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  at('2026-11-24T20:00:00'); // Tuesday evening, IST
  flags.eventSubmissions = true;
  outbox.length = 0;
  await makeTypes();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('windows and recurrence over HTTP (spec §7.4, §13; fixed clocks)', () => {
  it('a repeating event shows only its next two dates in a long window (Phase 20)', async () => {
    const daily = await weekly({
      title: 'Game night',
      startsAt: ist('2026-11-20T20:00:00'),
      endsAt: ist('2026-11-20T23:30:00'),
      recurrence: { weekdays: [0, 1, 2, 3, 4, 5, 6], until: null },
    });
    const next = await list({ window: 'upcoming' });
    expect(ids(next).filter((id) => id.startsWith(String(daily._id)))).toEqual([
      `${daily._id}_20261124`,
      `${daily._id}_20261125`,
    ]);
    // today's window still shows today's date
    expect(ids(await list({ window: 'today' }))).toContain(`${daily._id}_20261124`);
  });

  it('a weekly event appears on the right dates across window edges', async () => {
    const w = await weekly();
    const late = await weekly({
      title: 'Late set',
      startsAt: ist('2026-11-21T23:30:00'), // Saturdays 23:30 → 02:00
      endsAt: ist('2026-11-22T02:00:00'),
      recurrence: { weekdays: [6], until: null },
    });

    expect(ids(await list({}))).toEqual([`${w._id}_20261124`]); // default: today
    expect(ids(await list({ window: 'tomorrow' }))).toEqual([]);
    expect(ids(await list({ window: 'weekend' }))).toEqual([
      `${w._id}_20261128`,
      `${late._id}_20261128`,
    ]);

    // Ended occurrences drop out of today
    at('2026-11-24T23:30:00');
    expect(ids(await list({ window: 'today' }))).toEqual([]);

    // Just past IST midnight on Sunday: Saturday's late set is still running, today and "this
    // weekend" (= today on a Sunday) both show it
    at('2026-11-29T01:00:00');
    expect(ids(await list({ window: 'today' }))).toEqual([`${late._id}_20261128`]);
    expect(ids(await list({ window: 'weekend' }))).toEqual([`${late._id}_20261128`]);
    at('2026-11-29T02:30:00');
    expect(ids(await list({ window: 'weekend' }))).toEqual([]);
  });

  it('a 00:15 IST start belongs to the next IST day', async () => {
    const e = await event({
      startsAt: ist('2026-11-25T00:15:00'),
      endsAt: ist('2026-11-25T01:30:00'),
    });
    expect(ids(await list({ window: 'today' }))).toEqual([]);
    expect(ids(await list({ window: 'tomorrow' }))).toEqual([String(e._id)]);
    at('2026-11-25T00:00:00');
    expect(ids(await list({ window: 'today' }))).toEqual([String(e._id)]);
  });

  it('upcoming returns every present and future plan, not what has already ended', async () => {
    const soon = await event({ title: 'Tonight' });
    const later = await event({
      title: 'Next month',
      startsAt: ist('2026-12-20T19:00:00'),
      endsAt: ist('2026-12-20T22:00:00'),
    });
    await event({
      title: 'Already over',
      startsAt: ist('2026-11-24T10:00:00'),
      endsAt: ist('2026-11-24T12:00:00'),
    });
    const got = ids(await list({ window: 'upcoming' }));
    expect(got).toEqual([String(soon._id), String(later._id)]);
  });

  it('end dates and cancelled dates are respected', async () => {
    const w = await weekly({ recurrence: { weekdays: [2, 6], until: '2026-11-24' } });
    expect(ids(await list({ window: 'today' }))).toEqual([`${w._id}_20261124`]);
    expect(ids(await list({ window: 'weekend' }))).toEqual([]);
    await Event.updateOne(
      { _id: w._id },
      { recurrence: { weekdays: [2, 6], until: null }, exceptions: ['2026-11-28'] },
    );
    expect(ids(await list({ window: 'weekend' }))).toEqual([]);
  });

  it('from/to ranges and validation', async () => {
    const w = await weekly();
    const r = await list({
      from: ist('2026-11-24T00:00:00').toISOString(),
      to: ist('2026-12-02T00:00:00').toISOString(),
    });
    expect(r.map((e) => e.date)).toEqual(['2026-11-24', '2026-11-28', '2026-12-01']);
    expect(r[0].eventId).toBe(String(w._id));
    expect(r[0].recurrence).toEqual({ weekdays: [2, 6], until: null });
    const tooLong = await request
      .get('/api/v1/events')
      .query({ from: '2026-11-01T00:00:00Z', to: '2027-01-01T00:00:00Z' });
    expect(tooLong.status).toBe(400);
    const both = await request
      .get('/api/v1/events')
      .query({ window: 'today', from: '2026-11-24T00:00:00Z' });
    expect(both.status).toBe(400);
  });

  it('shade chips filter by the type’s shade; drafts never show', async () => {
    const m = await event({ title: 'Gig' });
    await event({ title: 'Screening', type: types.film._id });
    await event({ title: 'Standup', type: types.comedy._id });
    await event({ title: 'Draft gig', status: 'draft' });
    expect((await list({})).map((e) => e.title).sort()).toEqual(['Gig', 'Screening', 'Standup']);
    expect(ids(await list({ shade: 'music' }))).toEqual([String(m._id)]);
    expect((await list({ shade: 'other' })).map((e) => e.title)).toEqual(['Standup']);
    expect((await list({}))[0].type.shade).toBeDefined();
  });
});

describe('deep links (spec §13)', () => {
  it('GET /events/:key resolves one date, or the next date of a weekly event', async () => {
    const w = await weekly();
    const sat = await request.get(`/api/v1/events/${w._id}_20261128`);
    expect(sat.status).toBe(200);
    expect(new Date(sat.body.data.startsAt).toISOString()).toBe(
      ist('2026-11-28T21:00:00').toISOString(),
    );
    expect(sat.body.data.nextDates.slice(0, 3)).toEqual(['2026-11-24', '2026-11-28', '2026-12-01']);
    expect((await request.get(`/api/v1/events/${w._id}_20261125`)).status).toBe(404);
    expect((await request.get(`/api/v1/events/${w._id}`)).body.data._id).toBe(`${w._id}_20261124`);
    const draft = await event({ status: 'draft' });
    expect((await request.get(`/api/v1/events/${draft._id}`)).status).toBe(404);
    expect((await request.get('/api/v1/events/nope_123')).status).toBe(404);
  });

  it('/e/:key link previews show the date; drafts get the defaults', async () => {
    const w = await weekly();
    const page = await request.get(`/e/${w._id}_20261128`);
    expect(page.text).toContain('Jazz Night at Piano Man · Shades');
    expect(page.text).toContain('Sat, 28 Nov');
    expect(page.text).toContain(`/api/v1/cards/og/e/${w._id}_20261128.png`);
    const draft = await event({ title: 'Secret draft', status: 'draft' });
    const hidden = await request.get(`/e/${draft._id}`);
    expect(hidden.text).not.toContain('Secret draft');
  });
});

describe("I'm in, who's going, Save (spec §7.4, §18 rule 3)", () => {
  it('going is per date; visitors see counts, people see block-aware avatars', async () => {
    const w = await weekly();
    const [a, b, c] = [await person(), await person(), await person()];
    await BlockList.create({ blockerId: a._id, blockedId: c._id });
    const key = `${w._id}_20261124`;
    const r = await request.post(`/api/v1/events/${key}/interest`).set(as(a));
    expect(r.body.data).toEqual({ interested: true, count: 1 });
    expect(await EventGoing.countDocuments({ eventId: w._id, date: '2026-11-24' })).toBe(1);

    const visitor = (await list({ window: 'today' }))[0];
    expect(visitor).toMatchObject({ interestCount: 1, isInterested: false, going: [] });
    const forB = (await list({ window: 'today' }, b))[0];
    expect(forB.going.map((g) => g.username)).toEqual([a.username]);
    const forC = (await list({ window: 'today' }, c))[0];
    expect(forC).toMatchObject({ interestCount: 1, going: [] });
    expect((await list({ window: 'today' }, a))[0].isInterested).toBe(true);
    // Saturday is a different date: nobody yet
    expect((await list({ window: 'weekend' }))[0].interestCount).toBe(0);

    const people = await request.get(`/api/v1/events/${key}/people`).set(as(c));
    expect(people.body.data).toEqual([]);
    expect((await request.get(`/api/v1/events/${key}/people`).set(as(b))).body.data).toHaveLength(
      1,
    );
    // toggles off
    expect(
      (await request.post(`/api/v1/events/${key}/interest`).set(as(a))).body.data.interested,
    ).toBe(false);
    expect((await request.post(`/api/v1/events/${key}/interest`)).status).toBe(401);
  });

  it('Save keeps the whole series; saved lists show the next date', async () => {
    const w = await weekly();
    const a = await person();
    await request.post(`/api/v1/events/${w._id}_20261128/save`).set(as(a));
    expect((await User.findById(a._id)).savedEvents.map(String)).toEqual([String(w._id)]);
    at('2026-11-25T10:00:00');
    const saved = await request.get('/api/v1/events/saved/mine').set(as(a));
    expect(saved.body.data.map((e) => e._id)).toEqual([`${w._id}_20261128`]);
    expect(saved.body.data[0].isSaved).toBe(true);
  });
});

describe('submissions (spec §13)', () => {
  it('needs the flag and a signed-in account (a guest can submit, and hears back in the app)', async () => {
    const g = await guest();
    const u = await person();
    const sent = await submit(g, submission());
    expect(sent.status).toBe(201);
    const adm = await admin();
    const ok = await request
      .post(`/api/v1/events/admin/events/${sent.body.data._id}/approve`)
      .set(as(adm));
    expect(ok.status).toBe(200);
    expect(await Notification.findOne({ userId: g._id, type: 'submission_approved' })).toBeTruthy();
    expect((await submit(null, submission())).status).toBe(401);
    flags.eventSubmissions = false;
    expect((await submit(u, submission())).status).toBe(404);
  });

  it('validates: source link required, profanity, Delhi NCR, times', async () => {
    const u = await person();
    const { sourceUrl: _drop, ...noSource } = submission();
    expect((await submit(u, noSource)).status).toBe(400);
    expect((await submit(u, submission({ title: 'Shit show' }))).body.code).toBe('PROFANE');
    expect((await submit(u, submission({ note: 'what the fuck' }))).body.code).toBe('PROFANE');
    expect((await submit(u, submission({ place: MUMBAI }))).body.code).toBe('OUTSIDE_NCR');
    const past = submission({
      startsAt: ist('2026-11-20T20:00:00').toISOString(),
      endsAt: ist('2026-11-20T22:00:00').toISOString(),
    });
    expect((await submit(u, past)).body.code).toBe('IN_PAST');
    // Submissions are one-off events: a repeat rule is dropped, not stored.
    const once = await submit(u, submission({ recurrence: { weekdays: [6] } }));
    expect((await Event.findById(once.body.data._id)).recurrence).toBeNull();
  });

  it('becomes a hidden draft; admins are told in the app and by email', async () => {
    const u = await person();
    const adm = await admin();
    const r = await submit(u, submission());
    expect(r.status).toBe(201);
    expect(r.body.data).toMatchObject({ status: 'draft', title: 'Indie night at Depot48' });
    const saved = await Event.findById(r.body.data._id).lean();
    expect(saved).toMatchObject({
      origin: 'submission',
      submitterNote: 'Found this on their page',
      venue: null,
    });
    expect(await list({ window: 'weekend' })).toEqual([]);
    expect(await Notification.countDocuments({ userId: adm._id, type: 'submission_new' })).toBe(1);
    expect(outbox.map((m) => [m.to, m.type])).toEqual([[adm.email, 'submission_new']]);
    const mine = await request.get('/api/v1/events/submissions/mine').set(as(u));
    expect(mine.body.data.map((s) => s.status)).toEqual(['draft']);
  });

  it('at most 5 a day (IST); the count resets at IST midnight', async () => {
    const u = await person();
    for (let i = 0; i < 5; i += 1)
      expect((await submit(u, submission({ title: `Gig number ${i + 1}` }))).status).toBe(201);
    const sixth = await submit(u, submission({ title: 'One too many' }));
    expect(sixth.status).toBe(429);
    expect(sixth.body.code).toBe('SUBMISSION_LIMIT');
    expect(sixth.body.details.retryAfter).toBe(4 * 3600);
    at('2026-11-25T00:00:01');
    expect((await submit(u, submission({ title: 'Next day gig' }))).status).toBe(201);
  });

  it('approve → on the map → submitter told; reject → told with the reason', async () => {
    const u = await person();
    const adm = await admin();
    const first = (await submit(u, submission())).body.data;
    const second = (await submit(u, submission({ title: 'Poetry jam' }))).body.data;
    outbox.length = 0;

    expect(
      (await request.post(`/api/v1/events/admin/events/${first._id}/approve`).set(as(u))).status,
    ).toBe(403);
    const ok = await request
      .post(`/api/v1/events/admin/events/${first._id}/approve`)
      .set(as(adm))
      .send({ edits: { title: 'Indie Night at Depot48' } });
    expect(ok.status).toBe(200);
    expect(ok.body.data).toMatchObject({ status: 'published', title: 'Indie Night at Depot48' });
    expect((await list({ window: 'weekend' })).map((e) => e.title)).toEqual([
      'Indie Night at Depot48',
    ]);
    const told = await Notification.findOne({ userId: u._id, type: 'submission_approved' }).lean();
    expect(told.data).toMatchObject({ eventId: first._id });
    expect(outbox[0]).toMatchObject({ to: u.email, type: 'submission_decision' });
    expect(outbox[0].text).toContain(`/e/${first._id}`);
    // Already reviewed
    expect(
      (await request.post(`/api/v1/events/admin/events/${first._id}/approve`).set(as(adm))).body
        .code,
    ).toBe('NOT_A_DRAFT');

    const noReason = await request
      .post(`/api/v1/events/admin/events/${second._id}/reject`)
      .set(as(adm))
      .send({});
    expect(noReason.status).toBe(400);
    const rej = await request
      .post(`/api/v1/events/admin/events/${second._id}/reject`)
      .set(as(adm))
      .send({ reason: 'We couldn’t find this event at the source link' });
    expect(rej.body.data.status).toBe('rejected');
    const no = await Notification.findOne({ userId: u._id, type: 'submission_rejected' }).lean();
    expect(no.data.reason).toBe('We couldn’t find this event at the source link');
    expect(outbox[1].text).toContain('We couldn’t find this event at the source link');
    const mine = await request.get('/api/v1/events/submissions/mine').set(as(u));
    expect(mine.body.data.find((s) => s._id === second._id)).toMatchObject({
      status: 'rejected',
      reason: 'We couldn’t find this event at the source link',
    });
  });
});

describe('duplicate warnings in the queue (spec §13)', () => {
  it('fire for near-identical events and not for distinct ones', async () => {
    const u = await person();
    const adm = await admin();
    const w = await weekly(); // Saturdays 21:00 at Piano Man
    const pianoMan = { ...PIANO_MAN, source: 'search' };
    const near = { ...pianoMan, lat: PIANO_MAN.lat + 0.001 }; // ~110 m away
    const sat = (h, m = '00') => ist(`2026-11-28T${h}:${m}:00`).toISOString();
    await submit(
      u,
      submission({
        title: 'Jazz night — Piano Man',
        place: near,
        startsAt: sat(22),
        endsAt: sat(23, 30),
      }),
    );
    await submit(
      u,
      submission({ title: 'Blues jam', place: near, startsAt: sat(22), endsAt: sat(23, 30) }),
    );
    await submit(
      u,
      submission({
        title: 'Jazz Night at Piano Man',
        place: pianoMan,
        startsAt: sat(23),
        endsAt: sat(23, 45),
      }),
    );
    await submit(
      u,
      submission({
        title: 'Jazz Night at Piano Man',
        place: pianoMan,
        startsAt: sat(21),
        endsAt: sat(23),
        type: String(types.film._id),
      }),
    );

    const q = (await request.get('/api/v1/events/admin/queue').set(as(adm))).body.data;
    const byTitle = (t, i = 0) => q.filter((d) => d.title === t)[i];
    // The two jazz music submissions match the weekly series' Saturday (and each other)
    expect(byTitle('Jazz night — Piano Man').duplicates.map((d) => d._id)).toContain(
      `${w._id}_20261128`,
    );
    expect(byTitle('Jazz night — Piano Man').duplicates[0]).toMatchObject({
      status: 'published',
      minutesApart: 60,
    });
    expect(byTitle('Blues jam').duplicates).toEqual([]); // different title
    expect(byTitle('Jazz Night at Piano Man', 0).duplicates.map((d) => d.eventId)).not.toContain(
      String(w._id),
    ); // 23:00 is 120 min after 21:00
    expect(byTitle('Jazz Night at Piano Man', 1).duplicates).toEqual([]); // film, not music
    expect(q[0].submittedBy.username).toBe(u.username);
  });
});

describe('admin events (spec §14)', () => {
  it('admins only', async () => {
    const u = await person();
    expect((await request.get('/api/v1/events/admin/events').set(as(u))).status).toBe(403);
    expect((await request.get('/api/v1/events/admin/queue')).status).toBe(401);
  });

  it('create from a venue search result or pin (saved to the library), weekly, cancel a date', async () => {
    const adm = await admin();
    const created = await request
      .post('/api/v1/events/admin/events')
      .set(as(adm))
      .send({
        title: 'Tuesday standup',
        type: String(types.comedy._id),
        startsAt: ist('2026-11-24T21:00:00').toISOString(),
        endsAt: ist('2026-11-24T22:30:00').toISOString(),
        place: { ...PIANO_MAN, source: 'pin' },
        recurrence: { weekdays: [2], until: '2026-12-29' },
        price: { kind: 'free' },
      });
    expect(created.status).toBe(201);
    const ev = created.body.data;
    expect(ev).toMatchObject({ status: 'published', origin: 'admin', venueName: PIANO_MAN.name });
    expect(await Venue.countDocuments()).toBe(1);
    expect(String(ev.venue._id)).toBe(String((await Venue.findOne())._id));

    // Picking the saved venue next time reuses it
    const again = await request
      .post('/api/v1/events/admin/events')
      .set(as(adm))
      .send({
        title: 'One-off',
        type: String(types.music._id),
        startsAt: ist('2026-11-26T19:00:00').toISOString(),
        endsAt: ist('2026-11-26T21:00:00').toISOString(),
        venueId: String(ev.venue._id),
      });
    expect(again.body.data.location.coordinates).toEqual([PIANO_MAN.lng, PIANO_MAN.lat]);
    expect(await Venue.countDocuments()).toBe(1);

    const detail = await request.get(`/api/v1/events/admin/events/${ev._id}`).set(as(adm));
    expect(detail.body.data.dates.slice(0, 2).map((d) => d.date)).toEqual([
      '2026-11-24',
      '2026-12-01',
    ]);
    await request
      .post(`/api/v1/events/admin/events/${ev._id}/exceptions`)
      .set(as(adm))
      .send({ date: '2026-12-01' });
    const range = {
      from: ist('2026-11-30T00:00:00').toISOString(),
      to: ist('2026-12-09T00:00:00').toISOString(),
      shade: 'other',
    };
    expect((await list(range)).map((e) => e.date)).toEqual(['2026-12-08']);
    expect((await request.get(`/api/v1/events/${ev._id}_20261201`)).status).toBe(404);
    const bad = await request
      .post(`/api/v1/events/admin/events/${ev._id}/exceptions`)
      .set(as(adm))
      .send({ date: '2026-12-02' });
    expect(bad.status).toBe(400);
    await request
      .delete(`/api/v1/events/admin/events/${ev._id}/exceptions/2026-12-01`)
      .set(as(adm));
    expect((await list(range)).map((e) => e.date)).toEqual(['2026-12-01', '2026-12-08']);

    // Cancel the whole event
    await request.post(`/api/v1/events/admin/events/${ev._id}/cancel`).set(as(adm));
    expect(await list(range)).toEqual([]);
    const listed = await request
      .get('/api/v1/events/admin/events')
      .query({ status: 'cancelled' })
      .set(as(adm));
    expect(listed.body.data.items.map((e) => e.title)).toEqual(['Tuesday standup']);
  });

  it('rejects places outside NCR and too-long weekly occurrences', async () => {
    const adm = await admin();
    const body = {
      title: 'Far away',
      type: String(types.music._id),
      startsAt: ist('2026-11-26T19:00:00').toISOString(),
      endsAt: ist('2026-11-26T21:00:00').toISOString(),
      place: MUMBAI,
    };
    expect(
      (await request.post('/api/v1/events/admin/events').set(as(adm)).send(body)).body.code,
    ).toBe('OUTSIDE_NCR');
    const long = await request
      .post('/api/v1/events/admin/events')
      .set(as(adm))
      .send({
        ...body,
        place: PIANO_MAN,
        endsAt: ist('2026-11-28T19:00:00').toISOString(),
        recurrence: { weekdays: [4] },
      });
    expect(long.body.code).toBe('TOO_LONG');
  });

  it('event types carry a shade the admin can change', async () => {
    const adm = await admin();
    const t = await request
      .post('/api/v1/events/admin/types')
      .set(as(adm))
      .send({ name: 'Poetry', emoji: '🪶', shade: 'books' });
    expect(t.body.data).toMatchObject({ slug: 'poetry', shade: 'books' });
    const changed = await request
      .patch(`/api/v1/events/admin/types/${types.comedy._id}`)
      .set(as(adm))
      .send({ shade: 'film' });
    expect(changed.body.data.shade).toBe('film');
    const bad = await request
      .patch(`/api/v1/events/admin/types/${types.comedy._id}`)
      .set(as(adm))
      .send({ shade: 'cats' });
    expect(bad.status).toBe(400);
    const pub = await request.get('/api/v1/events/types');
    expect(pub.body.data.find((x) => x.slug === 'poetry').shade).toBe('books');
  });
});

describe('venues (spec §13, §14)', () => {
  it('the library is admin-only; search needs an account (a guest’s too) (places list: test/places)', async () => {
    const adm = await admin();
    const u = await person();
    const g = await guest();
    await request.post('/api/v1/venues').set(as(adm)).send(PIANO_MAN);
    expect((await request.get('/api/v1/venues/search?q=piano').set(as(g))).status).toBe(200);
    expect((await request.get('/api/v1/venues').set(as(g))).status).toBe(403);
    const r = await request.get('/api/v1/venues/search?q=piano').set(as(u));
    expect(r.body.data.venues.map((v) => v.name)).toEqual([PIANO_MAN.name]);
    expect((await request.get('/api/v1/venues').set(as(u))).status).toBe(403);
  });

  it('a venue in use can’t be deleted; renaming updates upcoming events', async () => {
    const adm = await admin();
    const v = (await request.post('/api/v1/venues').set(as(adm)).send(PIANO_MAN)).body.data;
    const e = await event({ venue: v._id, venueName: v.name });
    expect((await request.delete(`/api/v1/venues/${v._id}`).set(as(adm))).body.code).toBe(
      'VENUE_IN_USE',
    );
    await request.patch(`/api/v1/venues/${v._id}`).set(as(adm)).send({ name: 'The Piano Man' });
    expect((await Event.findById(e._id)).venueName).toBe('The Piano Man');
    const lib = await request.get('/api/v1/venues').set(as(adm));
    expect(lib.body.data.items[0]).toMatchObject({ name: 'The Piano Man', events: 1 });
  });
});
