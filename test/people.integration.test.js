import { afterEach, describe, expect, it } from 'vitest';
import supertest from 'supertest';
import mongoose from 'mongoose';
import { latLngToCell } from 'h3-js';
import app from '../src/app.js';
import redis from '../src/config/redis.js';
import User from '../src/models/User.js';
import UserShade from '../src/models/UserShade.js';
import CatalogItem from '../src/models/CatalogItem.js';
import BlockList from '../src/models/BlockList.js';
import Counter from '../src/models/Counter.js';
import { getDots } from '../src/modules/people/people.service.js';
import { FOUNDING_MAX, assignFoundingNumber } from '../src/services/people/founding.js';
import { dotPosition } from '../src/services/people/position.js';
import { signToken } from '../src/utils/jwt.js';
import { SAKET_CELL, useTestDb } from './helpers.js';

useTestDb();
const request = supertest(app);
const bearer = (user) => ({
  Authorization: `Bearer ${signToken({ id: String(user._id) }, { guest: user.role === 'guest' })}`,
});
const NOIDA_CELL = latLngToCell(28.57, 77.326, 7);
const DAY = 86_400_000;

let n = 0;
const item = (title, kind) =>
  CatalogItem.create({
    kind,
    provider: 'text',
    providerId: title.toLowerCase(),
    key: `text:${kind}:${title.toLowerCase()}`,
    title,
    verified: false,
  });

/** A person straight in the database. shades: { music: { artists: [item] }, … } */
const person = async ({ shades = {}, cell = SAKET_CELL, ...over } = {}) => {
  n += 1;
  const user = await User.create({
    role: 'user',
    username: `person_${n}`,
    avatarId: 'av03',
    pronouns: 'they/them',
    ageConfirmedAt: new Date(),
    location: cell ? { h3Cell: cell, localityName: 'Saket' } : undefined,
    isDemo: false,
    ...over,
  });
  for (const [shade, lists] of Object.entries(shades)) {
    const stored = {};
    const itemIds = [];
    for (const [list, items] of Object.entries(lists)) {
      stored[list] = items.map((it, i) => ({ itemId: it._id, rank: i + 1 }));
      itemIds.push(...items.map((it) => it._id));
    }
    await UserShade.create({ userId: user._id, shade, lists: stored, itemIds });
  }
  return user;
};

// Phase 23: the people endpoints need an account. A reader has no dot of their own.
const reader = async () => bearer(await person({ cell: null, username: `reader_${++n}` }));
const dots = async (viewer, shade = 'all') => {
  const res = await request
    .get(`/api/v1/people/dots?shade=${shade}`)
    .set(viewer ? bearer(viewer) : await reader());
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.body.data;
};
const usernames = (payload) => payload.people.map((row) => row[1]).sort();

afterEach(async () => {
  await redis.flushall();
});

describe('visitors (Phase 23)', () => {
  it('need an account for the dots, the areas and the picks (the stats count stays public)', async () => {
    const url = [
      '/api/v1/people/dots',
      '/api/v1/people/areas?shade=music',
      '/api/v1/people/picks?shade=music&ids=abc',
    ];
    for (const u of url) expect((await request.get(u)).status, u).toBe(401);
    expect((await request.get('/api/v1/people/stats')).status).toBe(200);
  });
});

describe('GET /people/dots', () => {
  it('shows people with a location and a filled shade', async () => {
    const mitski = await item('Mitski', 'artist');
    await person({ username: 'has_both', shades: { music: { artists: [mitski] } } });
    await person({ username: 'no_shade' });
    await person({ username: 'no_location', cell: null, shades: { music: { artists: [mitski] } } });
    await person({ username: 'empty_shade', shades: { music: { artists: [] } } });
    expect(usernames(await dots())).toEqual(['has_both']);
  });

  it('hides guests inactive for more than 14 days and disabled accounts', async () => {
    const film = await item('Paris, Texas', 'film');
    const shades = { film: { films: [film] } };
    await person({ username: 'fresh_guest', role: 'guest', lastActiveAt: new Date(), shades });
    await person({
      username: 'stale_guest',
      role: 'guest',
      lastActiveAt: new Date(Date.now() - 15 * DAY),
      shades,
    });
    await person({ username: 'old_google', lastActiveAt: new Date(Date.now() - 90 * DAY), shades });
    await person({ username: 'disabled', isActive: false, shades });
    expect(usernames(await dots())).toEqual(['fresh_guest', 'old_google']);
  });

  it('excludes demo users in production only', async () => {
    const book = await item('Ice Candy Man', 'book');
    await person({ username: 'real_one', shades: { books: { books: [book] } } });
    await person({ username: 'demo_one', isDemo: true, shades: { books: { books: [book] } } });
    expect(usernames(await dots())).toEqual(['demo_one', 'real_one']);
    await redis.flushall();
    const env = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    try {
      expect(usernames(await getDots('all'))).toEqual(['real_one']);
    } finally {
      process.env.NODE_ENV = env;
    }
  });

  it('sends a compact row per person with pos only; positions are identical across reloads', async () => {
    const [a1, al, f1] = [
      await item('Prateek Kuhad', 'artist'),
      await item('cold/mess', 'album'),
      await item('Masaan', 'film'),
    ];
    const p = await person({
      username: 'riya',
      foundingNumber: 7,
      shades: { music: { albums: [al], artists: [a1] }, film: { films: [f1] } },
    });
    const first = await dots();
    const row = first.people[0];
    const [id, username, avatarId, lng, lat, mask, tops, founding, guest, pronouns, loc, area] =
      row;
    expect({ id, username, avatarId, founding, guest, pronouns }).toEqual({
      id: String(p._id),
      username: 'riya',
      avatarId: 'av03',
      founding: 7,
      guest: 0,
      pronouns: 'they/them',
    });
    expect([lng, lat]).toEqual(dotPosition(String(p._id), SAKET_CELL));
    expect(mask).toBe(0b011); // music + film
    // Music's top item is the first list in definition order (artists), rank 1.
    expect(first.items[tops[0]]).toEqual(['Prateek Kuhad', 'artist']);
    expect(first.items[tops[1]]).toEqual(['Masaan', 'film']);
    expect(tops[2]).toBe(-1);
    expect(first.localities[loc]).toBe('Saket');
    expect(first.areas[area]).toHaveLength(15);

    const text = JSON.stringify(first);
    expect(text).not.toContain(SAKET_CELL);
    expect(text).not.toMatch(/h3Cell|email|googleSub|"lat"|"lng"/);

    await redis.flushall();
    expect((await dots()).people[0].slice(3, 5)).toEqual([lng, lat]);
  });

  it('filters by shade', async () => {
    const a = await item('Mitski', 'artist');
    const f = await item('Masaan', 'film');
    await person({ username: 'music_only', shades: { music: { artists: [a] } } });
    await person({ username: 'film_only', shades: { film: { films: [f] } } });
    expect(usernames(await dots(null, 'music'))).toEqual(['music_only']);
    expect(usernames(await dots(null, 'film'))).toEqual(['film_only']);
    expect(usernames(await dots(null, 'all'))).toEqual(['film_only', 'music_only']);
    expect((await request.get('/api/v1/people/dots?shade=other').set(await reader())).status).toBe(
      400,
    );
  });

  it('hides blocked people both ways, after the shared cache', async () => {
    const a = await item('Mitski', 'artist');
    const shades = { music: { artists: [a] } };
    const ana = await person({ username: 'ana', shades });
    const ben = await person({ username: 'ben', shades });
    const cy = await person({ username: 'cyra', shades });
    await BlockList.create({ blockerId: ana._id, blockedId: ben._id });

    expect(usernames(await dots())).toEqual(['ana', 'ben', 'cyra']); // fills the cache
    expect(usernames(await dots(ana))).toEqual(['ana', 'cyra']);
    expect(usernames(await dots(ben))).toEqual(['ben', 'cyra']);
    expect(usernames(await dots(cy))).toEqual(['ana', 'ben', 'cyra']);

    const areas = async (viewer) =>
      request
        .get('/api/v1/people/areas?shade=music')
        .set(viewer ? bearer(viewer) : await reader())
        .then((r) => r.body.data.areas[0].count);
    expect(await areas()).toBe(3);
    expect(await areas(ana)).toBe(2);
    expect(await areas(ben)).toBe(2);
  });

  it('moves a dot and the area counts straight after the location changes', async () => {
    const mitski = await item('Mitski', 'artist');
    const shades = { music: { artists: [mitski] } };
    const mover = await person({ username: 'mover', shades });
    await person({ username: 'stayer', shades });
    const counts = async () =>
      (
        await request.get('/api/v1/people/areas?shade=music').set(await reader())
      ).body.data.areas.map((a) => a.count);
    expect(await counts()).toEqual([2]); // fills the areas cache
    expect((await dots()).people).toHaveLength(2);

    const res = await request
      .put('/api/v1/users/me/location')
      .set(bearer(mover))
      .send({ h3Cell: NOIDA_CELL });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect((await counts()).sort()).toEqual([1, 1]);
  });

  it('shows a new dot straight after the shade is saved (cache invalidated)', async () => {
    await dots(); // empty, cached
    const res = await request
      .put('/api/v1/users/me/shades/music')
      .set(bearer(await person({ username: 'late_joiner' })))
      .send({ lists: { artists: [{ text: 'Mitski' }] } });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(usernames(await dots())).toEqual(['late_joiner']);
  });
});

describe('GET /people/picks', () => {
  const picks = async (viewer, shade, ids) =>
    request
      .get(`/api/v1/people/picks?shade=${shade}&ids=${ids.map(String).join(',')}`)
      .set(viewer ? bearer(viewer) : await reader());

  it('gives the top 3 titles of each list in the shade, titles only', async () => {
    const artists = await Promise.all(
      ['Frank Ocean', 'Mitski', 'FKJ', 'Bon Iver'].map((t) => item(t, 'artist')),
    );
    const album = await CatalogItem.create({
      kind: 'album',
      provider: 'text',
      providerId: 'blonde',
      key: 'text:album:blonde',
      title: 'Blonde',
      subtitle: 'Frank Ocean · 2016',
      verified: false,
    });
    const film = await item('Masaan', 'film');
    const ana = await person({
      username: 'ana',
      shades: { music: { artists, albums: [album] }, film: { films: [film] } },
    });
    const res = await picks(null, 'music', [ana._id]);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const { lists, items, people } = res.body.data;
    expect(lists).toEqual(['artists', 'albums', 'songs']);
    expect(people[String(ana._id)].map((list) => list.map((i) => items[i][0]))).toEqual([
      ['Frank Ocean', 'Mitski', 'FKJ'],
      ['Blonde'],
      [],
    ]);
    expect(JSON.stringify(res.body.data)).not.toContain('2016'); // no subtitles
  });

  it('adds cover URLs only when asked (the person preview), and only where an item has one', async () => {
    const withCover = await CatalogItem.create({
      kind: 'album',
      provider: 'musicbrainz',
      providerId: 'blonde-mbid',
      key: 'musicbrainz:album:blonde-mbid',
      title: 'Blonde',
      thumbUrl: 'https://coverartarchive.org/release/x/1-250.jpg',
      verified: true,
    });
    const without = await item('Mitski', 'artist');
    const ana = await person({
      username: 'ana',
      shades: { music: { artists: [without], albums: [withCover] } },
    });
    const url = async (extra = '') =>
      request.get(`/api/v1/people/picks?shade=music&ids=${ana._id}${extra}`).set(await reader());
    const plain = (await url()).body.data;
    expect(plain.items.every((row) => row.length === 2)).toBe(true);
    expect(JSON.stringify(plain)).not.toContain('coverartarchive');

    const covered = (await url('&covers=1')).body.data;
    const rows = Object.fromEntries(covered.items.map((row) => [row[0], row]));
    expect(rows.Blonde[2]).toBe('https://coverartarchive.org/release/x/1-250.jpg');
    expect(rows.Mitski).toHaveLength(2);
    expect((await url('&covers=maybe')).status).toBe(400);
  });

  it('answers only people on the globe in that shade, and applies blocks both ways', async () => {
    const a = await item('Mitski', 'artist');
    const f = await item('Masaan', 'film');
    const ana = await person({ username: 'ana', shades: { music: { artists: [a] } } });
    const ben = await person({ username: 'ben', shades: { music: { artists: [a] } } });
    const filmOnly = await person({ username: 'film_only', shades: { film: { films: [f] } } });
    const hidden = await person({
      username: 'no_dot',
      cell: null,
      shades: { music: { artists: [a] } },
    });
    await BlockList.create({ blockerId: ben._id, blockedId: ana._id });

    const ids = [ana._id, ben._id, filmOnly._id, hidden._id];
    expect(Object.keys((await picks(null, 'music', ids)).body.data.people).sort()).toEqual(
      [String(ana._id), String(ben._id)].sort(),
    );
    expect(Object.keys((await picks(ana, 'music', ids)).body.data.people)).toEqual([
      String(ana._id),
    ]);
  });

  it('rejects "all", other shades, bad ids and more than 100 ids', async () => {
    const id = new mongoose.Types.ObjectId();
    expect((await picks(null, 'all', [id])).status).toBe(400);
    expect((await picks(null, 'other', [id])).status).toBe(400);
    expect((await picks(null, 'music', ['nope'])).status).toBe(400);
    const many = Array.from({ length: 101 }, () => new mongoose.Types.ObjectId());
    expect((await picks(null, 'music', many)).status).toBe(400);
    expect((await picks(null, 'music', many.slice(0, 100))).status).toBe(200);
  });
});

describe('GET /people/areas', () => {
  it('groups people by area with honest counts, locality and distinctive items', async () => {
    const [shared, local] = [await item('Mitski', 'artist'), await item('Local Band', 'artist')];
    for (let i = 0; i < 5; i += 1)
      await person({ shades: { music: { artists: [shared, local] } } });
    for (let i = 0; i < 6; i += 1)
      await person({ cell: NOIDA_CELL, shades: { music: { artists: [shared] } } });
    const res = await request.get('/api/v1/people/areas?shade=music').set(await reader());
    expect(res.status).toBe(200);
    const { areas, items } = res.body.data;
    expect(areas.map((a) => a.count)).toEqual([6, 5]);
    const saket = areas[1];
    expect(saket.locality).toBe('Saket');
    expect(items[saket.items[0]].slice(0, 2)).toEqual(['Local Band', 'artist']);
    expect(saket.center).toHaveLength(2);
    // Small groups (< 5) rotate through all their items instead.
    expect(items[areas[0].items[0]].slice(0, 2)).toEqual(['Mitski', 'artist']);
    // Phase 37: each item also carries its id, so an area's picks can open "who picked it".
    expect(items[areas[0].items[0]][2]).toMatch(/^[a-f0-9]{24}$/);
  });
});

describe('GET /people/stats', () => {
  it('counts lit dots, founding numbers and the next milestone; demo users are reported separately', async () => {
    const a = await item('Mitski', 'artist');
    await person({ shades: { music: { artists: [a] } }, foundingNumber: 1 });
    await person({ isDemo: true, shades: { music: { artists: [a] } } });
    const res = await request.get('/api/v1/people/stats');
    expect(res.body.data).toEqual({
      dotsLit: 2,
      demoIncluded: 1,
      founding: 1,
      foundingMax: 100,
      nextMilestone: 50,
    });
  });
});

describe('founding numbers (spec §7.3)', () => {
  it('hands out exactly 1–100 when 150 people finish at once', async () => {
    const users = await User.insertMany(
      Array.from({ length: 150 }, (_, i) => ({
        role: 'user',
        googleSub: `g${i}`,
        username: `founder_${i}`,
        avatarId: 'av01',
        ageConfirmedAt: new Date(),
        isDemo: false,
      })),
    );
    const numbers = await Promise.all(users.map((u) => assignFoundingNumber(u._id)));
    const given = numbers.filter(Boolean).sort((a, b) => a - b);
    expect(given).toEqual(Array.from({ length: FOUNDING_MAX }, (_, i) => i + 1));
    expect(numbers.filter((x) => x === null)).toHaveLength(50);
    expect((await Counter.findById('founding').lean()).seq).toBe(100);
    const stored = await User.find({ foundingNumber: { $type: 'number' } }).countDocuments();
    expect(stored).toBe(100);
  });

  it('gives one person one number even when they save several times at once', async () => {
    const u = await person({ googleSub: 'gx' });
    const results = await Promise.all(Array.from({ length: 8 }, () => assignFoundingNumber(u._id)));
    expect(results.filter(Boolean)).toEqual([1]);
    expect((await User.findById(u._id).lean()).foundingNumber).toBe(1);
  });

  it('skips guests and demo users; a guest gets one on upgrade if they already have a shade', async () => {
    const guest = await person({ role: 'guest' });
    const demo = await person({ isDemo: true });
    expect(await assignFoundingNumber(guest._id)).toBeNull();
    expect(await assignFoundingNumber(demo._id)).toBeNull();

    const saved = await request
      .put('/api/v1/users/me/shades/books')
      .set(bearer(guest))
      .send({ lists: { books: [{ text: 'Train to Pakistan' }] } });
    expect(saved.status).toBe(200);
    expect((await User.findById(guest._id).lean()).foundingNumber).toBeNull();

    const up = await request
      .post('/api/v1/auth/upgrade')
      .set(bearer(guest))
      .send({ idToken: 'mock:g-up:guest@example.com' });
    expect(up.status, JSON.stringify(up.body)).toBe(200);
    expect(up.body.data.user.foundingNumber).toBe(1);
  });

  it('a Google user gets the next number when their first shade is saved', async () => {
    const u = await person({ googleSub: 'g-first' });
    const res = await request
      .put('/api/v1/users/me/shades/film')
      .set(bearer(u))
      .send({ lists: { films: [{ text: 'Masaan' }] } });
    expect(res.status).toBe(200);
    expect((await User.findById(u._id).lean()).foundingNumber).toBe(1);
    expect(mongoose.connection.readyState).toBe(1);
  });
});
