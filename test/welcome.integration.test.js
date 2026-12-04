import { afterEach, describe, expect, it } from 'vitest';
import supertest from 'supertest';
import app from '../src/app.js';
import redis from '../src/config/redis.js';
import User from '../src/models/User.js';
import UserShade from '../src/models/UserShade.js';
import CatalogItem from '../src/models/CatalogItem.js';
import BlockList from '../src/models/BlockList.js';
import { orderedItems, pickCommon } from '../src/modules/shades/welcome.service.js';
import { SHADES } from '../src/constants/shades.js';
import { signToken } from '../src/utils/jwt.js';
import { SAKET_CELL, useTestDb } from './helpers.js';

// Phase 36: the welcome box after the first shade.
useTestDb();
const request = supertest(app);
const bearer = (user) => ({
  Authorization: `Bearer ${signToken({ id: String(user._id) }, { guest: user.role === 'guest' })}`,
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

const person = async ({ shades = {}, cell = SAKET_CELL, ...over } = {}) => {
  n += 1;
  const user = await User.create({
    role: 'user',
    username: `welcome_${n}`,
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
      stored[list] = items.map((it, i) => ({ itemId: it._id, rank: i + 1 }));
      itemIds.push(...items.map((it) => it._id));
    }
    await UserShade.create({ userId: user._id, shade, lists: stored, itemIds });
  }
  return user;
};

const welcome = async (user, shade = 'music') => {
  const res = await request.get(`/api/v1/users/me/shades/${shade}/welcome`).set(bearer(user));
  return res;
};

afterEach(async () => {
  await redis.flushall();
});

describe('pickCommon (pure)', () => {
  it('takes the pick shared with the most others, the higher-ranked one on a tie', () => {
    const items = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
    expect(
      pickCommon(
        items,
        new Map([
          ['b', 2],
          ['c', 5],
        ]),
      ),
    ).toEqual({ item: { id: 'c' }, others: 5 });
    expect(
      pickCommon(
        items,
        new Map([
          ['b', 3],
          ['c', 3],
        ]),
      ),
    ).toEqual({ item: { id: 'b' }, others: 3 });
    expect(pickCommon(items, new Map())).toBeNull();
  });

  it('orders a shade rank by rank across its lists', () => {
    const shade = {
      lists: {
        artists: [{ item: { id: 'a1' } }, { item: { id: 'a2' } }],
        albums: [{ item: { id: 'b1' } }],
        songs: [],
      },
    };
    expect(orderedItems(shade, SHADES.music).map((i) => i.id)).toEqual(['a1', 'b1', 'a2']);
  });
});

describe('GET /users/me/shades/:shade/welcome', () => {
  it('needs an account and a filled shade', async () => {
    expect((await request.get('/api/v1/users/me/shades/music/welcome')).status).toBe(401);
    const empty = await person();
    expect((await welcome(empty)).status).toBe(404);
    expect((await welcome(empty, 'nope')).status).toBe(404);
  });

  it('names the pick most others share, counts only people on the globe, and skips blocks', async () => {
    const drake = await item('Drake');
    const kayan = await item('Kayan');
    const me = await person({ shades: { music: { artists: [kayan, drake] } } });
    await person({ shades: { music: { artists: [drake] } } });
    await person({ shades: { music: { artists: [drake] } } });
    await person({ shades: { music: { artists: [kayan] } } });
    // Not on the globe: no location, or inactive. Never counted.
    await person({ cell: null, shades: { music: { artists: [drake] } } });
    await person({ isActive: false, shades: { music: { artists: [drake] } } });
    // Blocked either way: never counted, never a match.
    const blocked = await person({ shades: { music: { artists: [drake] } } });
    await BlockList.create({ blockerId: blocked._id, blockedId: me._id });

    const res = await welcome(me);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const data = res.body.data;
    expect(data.common).toMatchObject({ others: 2, item: { title: 'Drake', kind: 'artist' } });
    expect(data.hasDot).toBe(true);
    expect(data.taste.line).toEqual(expect.any(String));
    expect(data.matches.length).toBeGreaterThan(0);
    expect(data.matches.length).toBeLessThanOrEqual(3);
    expect(data.matches.map((m) => m.username)).not.toContain(blocked.username);
    expect(data.matches[0]).toEqual(
      expect.objectContaining({ percent: expect.any(Number), avatarId: 'av03' }),
    );
    // Preview fields only: nothing about location beyond the locality name.
    expect(Object.keys(data.matches[0]).sort()).toEqual(
      ['avatarId', 'id', 'locality', 'percent', 'pronouns', 'reason', 'username'].sort(),
    );
  });

  it('has no shared pick when nobody else lists one, and says when there is no dot yet', async () => {
    const lonely = await item('Obscure Band');
    const me = await person({ cell: null, shades: { music: { artists: [lonely] } } });
    await person({ shades: { music: { artists: [await item('Someone Else')] } } });
    const res = await welcome(me);
    expect(res.status).toBe(200);
    expect(res.body.data.common).toBeNull();
    expect(res.body.data.hasDot).toBe(false);
  });
});
