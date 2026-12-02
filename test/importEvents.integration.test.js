import { describe, expect, it } from 'vitest';

const { default: Event } = await import('../src/models/Event.js');
const { default: EventType } = await import('../src/models/EventType.js');
const { default: OrganizingGroup } = await import('../src/models/OrganizingGroup.js');
const { default: User } = await import('../src/models/User.js');
const { importEvents, parseRow, istDate, priceOf, recurrenceOf } =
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
    expect(priceOf('₹500')).toMatchObject({ kind: 'paid', amountInr: 500 });
    // other text becomes the price note
    expect(priceOf('Monthly pass ₹399')).toEqual({
      kind: 'paid',
      amountInr: null,
      note: 'Monthly pass ₹399',
    });
    expect(priceOf('Pay what you like')).toMatchObject({
      kind: 'unknown',
      note: 'Pay what you like',
    });
  });
  it('publishes with a spot, drafts without one, and refuses repeats', () => {
    expect(parseRow(row()).body.status).toBe('published');
    expect(parseRow(row({ lat: null, lng: null })).body.status).toBe('draft');
    expect(parseRow(row({ repeats: 'fortnightly' })).problems.length).toBe(1);
  });
  it('repeats: daily, weekly (the date weekday) or listed weekdays, with an optional end', () => {
    expect(recurrenceOf('daily', '2026-12-05').recurrence.weekdays).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(recurrenceOf('weekly', '2026-12-05').recurrence.weekdays).toEqual([6]); // a Saturday
    expect(recurrenceOf('mon, wed', '2026-12-05', '2027-03-01').recurrence).toEqual({
      weekdays: [1, 3],
      until: '2027-03-01',
    });
    expect(recurrenceOf('once').recurrence).toBeNull();
    expect(parseRow(row({ repeats: 'daily' })).body.recurrence.until).toBeNull();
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

  it('a daily row with a price note creates one recurring event', async () => {
    const adminId = await setup();
    const res = await importEvents(
      [row({ title: 'Board Gaming Night', repeats: 'daily', price: 'Monthly pass ₹399' })],
      { adminId, apply: true },
    );
    expect(res[0].action).toBe('create');
    const e = await Event.findOne({ title: 'Board Gaming Night' }).lean();
    expect(e.recurrence.weekdays).toHaveLength(7);
    expect(e.price).toMatchObject({ kind: 'paid', amountInr: null, note: 'Monthly pass ₹399' });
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

// The files live in the root repo (../../import); skip when the backend is checked out on its own.
const { existsSync } = await import('node:fs');
const shipped = existsSync(new URL('../../import/board-gaming.json', import.meta.url));

describe('the shipped import files', () => {
  it.skipIf(!shipped)(
    'all-things-fun, takeover and board-gaming import cleanly (and board gaming repeats daily)',
    async () => {
      const fs = await import('node:fs');
      const load = (n) =>
        JSON.parse(fs.readFileSync(new URL(`../../import/${n}.json`, import.meta.url), 'utf8'));
      for (const name of [
        'All Things Fun',
        'Takeover',
        'Board Gaming | ATF',
        'Lodhi Reads',
        'Misfits | Gurgaon',
      ])
        await OrganizingGroup.create({
          name,
          slug: name.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
        });
      const admin = await User.create({
        username: 'owner',
        email: 'owner@example.com',
        role: 'admin',
        ageConfirmedAt: new Date(),
        avatarId: 'av16',
      });
      for (const [file, count] of [
        ['all-things-fun', 8],
        ['takeover', 2],
        ['board-gaming', 5],
        ['lodhi-reads', 1],
        ['misfits-korea', 1],
      ]) {
        const res = await importEvents(load(file), { adminId: admin._id, apply: true });
        expect(
          res.filter((r) => r.action === 'error'),
          file,
        ).toEqual([]);
        expect(res.filter((r) => r.action === 'create')).toHaveLength(count);
      }
      expect(await Event.countDocuments({ status: 'published' })).toBe(17);
      const korea = await Event.findOne({ title: 'Gurgaon, Korea Is Calling' }).lean();
      expect(korea.price).toMatchObject({ kind: 'paid', amountInr: 499 });
      expect(korea.recurrence ?? null).toBeNull();
      expect(korea.startsAt.toISOString()).toBe('2026-12-06T11:30:00.000Z'); // 5 PM IST
      const reads = await Event.findOne({ title: 'Sunday Reading at Lodhi Garden' }).lean();
      expect(reads.recurrence).toEqual({ weekdays: [0], until: null }); // Sundays, no end
      expect(reads.price.kind).toBe('free');
      expect(reads.endsAt.toISOString()).toBe('2026-12-06T08:00:00.000Z'); // 13:30 IST
      const night = await Event.findOne({ venueName: "OG's Pizza & Grill" }).lean();
      expect(night.recurrence.weekdays).toHaveLength(7);
      expect(night.price).toMatchObject({ kind: 'paid', note: 'Monthly pass ₹399' });
      expect(night.endsAt.toISOString()).toBe('2026-12-05T18:00:00.000Z'); // 23:30 IST
    },
  );
});
