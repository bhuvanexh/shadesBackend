import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import supertest from 'supertest';
import app from '../src/app.js';
import redis from '../src/config/redis.js';
import User from '../src/models/User.js';
import UserShade from '../src/models/UserShade.js';
import CatalogItem from '../src/models/CatalogItem.js';
import BlockList from '../src/models/BlockList.js';
import Event from '../src/models/Event.js';
import EventType from '../src/models/EventType.js';
import EventGoing from '../src/models/EventGoing.js';
import { topPicks } from '../src/services/people/topPicks.js';
import { sharedPick } from '../src/modules/events/events.query.js';
import { signToken } from '../src/utils/jwt.js';
import { SAKET_CELL, useTestDb } from './helpers.js';

// Phase 37: the stats panel (top picks, who picked one) and "N going also love X" on events.
useTestDb();
const request = supertest(app);
const as = (u) => ({
  Authorization: `Bearer ${signToken({ id: String(u._id) }, { guest: u.role === 'guest' })}`,
});

let n = 0;
const item = (title, kind = 'artist') =>
  CatalogItem.create({
    kind,
    provider: 'text',
    providerId: title.toLowerCase(),
    key: `text:${kind}:${title.toLowerCase()}`,
    title,
    verified: false,
  });
/** shades: { music: { artists: [item, …] } }; addedAt: when the entries were added. */
const person = async ({ shades = {}, cell = SAKET_CELL, addedAt = new Date(), ...over } = {}) => {
  n += 1;
  const user = await User.create({
    role: 'user',
    username: `stats_${n}`,
    avatarId: 'av03',
    ageConfirmedAt: new Date(),
    location: cell ? { h3Cell: cell, localityName: 'Saket' } : undefined,
    isDemo: false,
    ...over,
  });
  for (const [shade, lists] of Object.entries(shades)) {
    const stored = {};
    const itemIds = [];
    for (const [list, items] of Object.entries(lists)) {
      stored[list] = items.map((it, i) => ({ itemId: it._id, rank: i + 1, addedAt }));
      itemIds.push(...items.map((it) => it._id));
    }
    await UserShade.create({ userId: user._id, shade, lists: stored, itemIds });
  }
  return user;
};

afterEach(async () => {
  await redis.flushall();
});

describe('topPicks (pure)', () => {
  const doc = (artists, addedAt = new Date()) => ({
    lists: { artists: artists.map((id, i) => ({ itemId: id, rank: i + 1, addedAt })) },
  });
  it('counts people per item, keeps 2+ only, top 5, best first', () => {
    const docs = [doc(['a', 'b', 'c']), doc(['a', 'b']), doc(['a', 'd']), doc(['e'])];
    expect(topPicks(docs, ['artists'])).toEqual({
      artists: [
        { itemId: 'a', count: 3 },
        { itemId: 'b', count: 2 },
      ],
    });
  });
  it('counts only recent entries for this week', () => {
    const old = new Date('2026-01-01');
    const docs = [doc(['a'], old), doc(['a'], old), doc(['b']), doc(['b'])];
    const since = new Date(Date.now() - 7 * 86_400_000);
    expect(topPicks(docs, ['artists'], { since }).artists.map((r) => r.itemId)).toEqual(['b']);
  });
  it('caps at 5 per list', () => {
    const ids = ['a', 'b', 'c', 'd', 'e', 'f'];
    const docs = [doc(ids), doc(ids)];
    expect(topPicks(docs, ['artists']).artists).toHaveLength(5);
  });
});

describe('sharedPick (pure)', () => {
  it('takes the viewer pick most goers share, the higher-ranked one on a tie', () => {
    const goers = [new Set(['x', 'y']), new Set(['y']), new Set(['x'])];
    expect(sharedPick(['x', 'y'], goers)).toEqual({ itemId: 'x', count: 2 });
    expect(sharedPick(['z'], goers)).toBeNull();
  });
});

describe('GET /people/top', () => {
  it('needs an account', async () => {
    expect((await request.get('/api/v1/people/top?shade=music')).status).toBe(401);
  });

  it('ranks each list among people on the globe, 2+ people only, with item details', async () => {
    const kayan = await item('Kayan');
    const lucky = await item('Lucky Ali');
    const alone = await item('Only Me');
    const masaan = await item('Masaan', 'film');
    await person({ shades: { music: { artists: [kayan, lucky] } } });
    await person({ shades: { music: { artists: [kayan, alone] } } });
    await person({ shades: { music: { artists: [kayan, lucky] } } });
    // Not on the globe (no area): never counted.
    await person({ cell: null, shades: { music: { artists: [alone] } } });
    await person({ shades: { film: { films: [masaan] } } });
    const viewer = await person();

    const res = await request.get('/api/v1/people/top?shade=music').set(as(viewer));
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const artists = res.body.data.lists.find((l) => l.id === 'artists').items;
    expect(artists.map((i) => [i.title, i.count])).toEqual([
      ['Kayan', 3],
      ['Lucky Ali', 2],
    ]);
    expect(artists[0]).toMatchObject({ kind: 'artist', id: String(kayan._id) });
    expect(res.body.data.lists.map((l) => l.id)).toEqual(['artists', 'albums', 'songs']);
  });

  it('this week counts only picks added in the last 7 days', async () => {
    const old = await item('Old Favourite');
    const fresh = await item('New Single');
    const longAgo = new Date(Date.now() - 30 * 86_400_000);
    await person({ addedAt: longAgo, shades: { music: { artists: [old] } } });
    await person({ addedAt: longAgo, shades: { music: { artists: [old] } } });
    await person({ shades: { music: { artists: [fresh] } } });
    const viewer = await person({ shades: { music: { artists: [fresh] } } });
    const res = await request.get('/api/v1/people/top?shade=music&period=week').set(as(viewer));
    const titles = res.body.data.lists[0].items.map((i) => i.title);
    expect(titles).toEqual(['New Single']);
  });

  it('refuses a bad shade or period', async () => {
    const viewer = await person();
    expect((await request.get('/api/v1/people/top?shade=all').set(as(viewer))).status).toBe(400);
    expect(
      (await request.get('/api/v1/people/top?shade=music&period=year').set(as(viewer))).status,
    ).toBe(400);
  });
});

describe('GET /people/by-item/:itemId', () => {
  it('lists who picked it, best rank first, minus blocks and people off the globe', async () => {
    const kayan = await item('Kayan');
    const other = await item('Someone');
    const first = await person({ shades: { music: { artists: [kayan] } } });
    const second = await person({ shades: { music: { artists: [other, kayan] } } });
    await person({ cell: null, shades: { music: { artists: [kayan] } } });
    const blocker = await person({ shades: { music: { artists: [kayan] } } });
    const viewer = await person();
    await BlockList.create({ blockerId: blocker._id, blockedId: viewer._id });

    const res = await request.get(`/api/v1/people/by-item/${kayan._id}`).set(as(viewer));
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.data.item).toMatchObject({ title: 'Kayan', kind: 'artist' });
    expect(res.body.data.people).toEqual([
      { id: String(first._id), rank: 1, list: 'artists' },
      { id: String(second._id), rank: 2, list: 'artists' },
    ]);
  });

  it('needs an account and a real item id', async () => {
    const viewer = await person();
    expect((await request.get('/api/v1/people/by-item/abc')).status).toBe(401);
    expect((await request.get('/api/v1/people/by-item/abc').set(as(viewer))).status).toBe(400);
    expect(
      (await request.get('/api/v1/people/by-item/aaaaaaaaaaaaaaaaaaaaaaaa').set(as(viewer))).status,
    ).toBe(404);
  });
});

describe('events: N going also love X', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-24T12:00:00+05:30'));
  });
  afterEach(() => vi.useRealTimers());

  it('names the viewer pick most goers share, for signed-in viewers with a shade', async () => {
    const type = await EventType.create({ name: 'Music', slug: 'music', shade: 'music' });
    const gig = await Event.create({
      title: 'Indie night',
      type: type._id,
      startsAt: new Date('2026-11-24T19:00:00+05:30'),
      endsAt: new Date('2026-11-24T22:00:00+05:30'),
      venueName: 'Depot48',
      area: 'Hauz Khas',
      location: { type: 'Point', coordinates: [77.1947, 28.5535] },
    });
    const kayan = await item('Kayan');
    const lucky = await item('Lucky Ali');
    const viewer = await person({ shades: { music: { artists: [lucky, kayan] } } });
    const a = await person({ shades: { music: { artists: [kayan] } } });
    const b = await person({ shades: { music: { artists: [kayan, lucky] } } });
    const blocked = await person({ shades: { music: { artists: [kayan] } } });
    await BlockList.create({ blockerId: viewer._id, blockedId: blocked._id });
    for (const u of [a, b, blocked, viewer])
      await EventGoing.create({ eventId: gig._id, userId: u._id, date: '2026-11-24' });

    const listed = (await request.get('/api/v1/events?window=today').set(as(viewer))).body.data;
    expect(listed[0].taste).toEqual({ count: 2, item: { title: 'Kayan', kind: 'artist' } });

    const page = (await request.get(`/api/v1/events/${gig._id}`).set(as(viewer))).body.data;
    expect(page.taste.count).toBe(2);

    // Visitors and viewers without a shade get nothing.
    const visitor = (await request.get('/api/v1/events?window=today')).body.data;
    expect(visitor[0].taste).toBeNull();
    const plain = await person();
    const forPlain = (await request.get('/api/v1/events?window=today').set(as(plain))).body.data;
    expect(forPlain[0].taste).toBeNull();
  });
});
