import { describe, expect, it } from 'vitest';

const { default: Event } = await import('../src/models/Event.js');
const { default: EventType } = await import('../src/models/EventType.js');
const { default: OrganizingGroup } = await import('../src/models/OrganizingGroup.js');
const { default: User } = await import('../src/models/User.js');
const { importEvents, parseRow, istDate, priceOf } =
  await import('../src/services/events/importEvents.js');
const { useTestDb } = await import('./helpers.js');

useTestDb();

const row = (over = {}) => ({
  title: 'Trivia Night',
  description: 'A sitcom-themed trivia night.',
  date: '2026-12-03',
  start: '20:00',
  end: '22:30',
  venueName: 'BeeYoung Brewgarden',
  address: 'T-540, The Panchshila Rendezvous, Malviya Nagar, New Delhi 110017',
  area: 'Malviya Nagar',
  lat: 28.5396,
  lng: 77.2136,
  price: null,
  type: 'Games',
  sourceUrl: 'https://www.instagram.com/p/x/',
  group: 'All Things Fun',
  repeats: 'once',
  ...over,
});

describe('parseRow (pure)', () => {
  it('reads IST times; an end before the start means after midnight', () => {
    expect(istDate('2026-12-03', '20:00').toISOString()).toBe('2026-12-03T14:30:00.000Z');
    expect(istDate('3 Dec', '8pm')).toBeNull();
    const late = parseRow(row({ start: '22:00', end: '01:00' })).body;
    expect(late.endsAt.getTime() - late.startsAt.getTime()).toBe(3 * 3600_000);
  });
  it('price: none is not sure; free; a number is paid', () => {
    expect(priceOf(null).kind).toBe('unknown');
    expect(priceOf('Free').kind).toBe('free');
    expect(priceOf('₹500')).toEqual({ kind: 'paid', amountInr: 500 });
  });
  it('publishes with a spot, drafts without one, and refuses repeats', () => {
    expect(parseRow(row()).body.status).toBe('published');
    expect(parseRow(row({ lat: null, lng: null })).body.status).toBe('draft');
    expect(parseRow(row({ repeats: 'weekly' })).problems.length).toBe(1);
  });
});

describe('importEvents', () => {
  const setup = async () => {
    await OrganizingGroup.create({ name: 'All Things Fun', slug: 'all-things-fun' });
    await EventType.create({ name: 'Food', slug: 'food' });
    const admin = await User.create({
      username: 'owner',
      email: 'owner@example.com',
      role: 'admin',
      ageConfirmedAt: new Date(),
      avatarId: 'av16',
    });
    return admin._id;
  };

  it('dry run writes nothing; apply creates events, types and venues; re-run skips', async () => {
    const adminId = await setup();
    const rows = [row(), row({ title: 'Dinner', type: 'Food', date: '2026-12-02' })];

    const dry = await importEvents(rows, { adminId });
    expect(dry.map((r) => r.action)).toEqual(['create', 'create']);
    expect(await Event.countDocuments()).toBe(0);
    expect(await EventType.countDocuments()).toBe(1); // Games not created yet

    const done = await importEvents(rows, { adminId, apply: true });
    expect(done.map((r) => r.action)).toEqual(['create', 'create']);
    expect(await Event.countDocuments({ origin: 'import', status: 'published' })).toBe(2);
    expect(await EventType.exists({ slug: 'games' })).toBeTruthy();
    const event = await Event.findOne({ title: 'Trivia Night' }).lean();
    expect(event.price.kind).toBe('unknown');
    expect(event.group).toBeTruthy();
    expect(event.location.coordinates).toEqual([77.2136, 28.5396]);

    const again = await importEvents(rows, { adminId, apply: true });
    expect(again.map((r) => r.action)).toEqual(['skip', 'skip']);
    expect(await Event.countDocuments()).toBe(2);
  });

  it('a row without a spot is saved as a draft; bad rows are reported, not thrown', async () => {
    const adminId = await setup();
    const res = await importEvents(
      [row({ lat: null, lng: null }), row({ title: 'x', date: 'soon' })],
      { adminId, apply: true },
    );
    expect(res.map((r) => r.action)).toEqual(['create', 'error']);
    expect((await Event.findOne({ title: 'Trivia Night' })).status).toBe('draft');
  });

  it('stops when the group does not exist', async () => {
    const adminId = await setup();
    await expect(importEvents([row({ group: 'Nope' })], { adminId })).rejects.toThrow(/Nope/);
  });
});
