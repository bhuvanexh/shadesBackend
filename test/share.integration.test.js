import { beforeEach, describe, expect, it, vi } from 'vitest';
import supertest from 'supertest';

// The Interlinked flag is switchable per test (the real flags are frozen at boot).
const flags = vi.hoisted(() => ({ interlinkedTest: true }));
vi.mock('../src/config/features.js', async (importOriginal) => {
  const real = await importOriginal();
  return { ...real, isFeatureEnabled: (f) => (f in flags ? flags[f] : real.isFeatureEnabled(f)) };
});

const { default: app } = await import('../src/app.js');
const { default: User } = await import('../src/models/User.js');
const { default: UserShade } = await import('../src/models/UserShade.js');
const { default: CatalogItem } = await import('../src/models/CatalogItem.js');
const { default: Event } = await import('../src/models/Event.js');
const { default: EventType } = await import('../src/models/EventType.js');
const { default: BlockList } = await import('../src/models/BlockList.js');
const { default: Notification } = await import('../src/models/Notification.js');
const { signToken } = await import('../src/utils/jwt.js');
const { outbox } = await import('../src/services/email/index.js');
const { rarityPercentiles, rarityFor, recomputeRarity } =
  await import('../src/services/rarity/index.js');
const { rulePick, geminiPick, archetypesFor, ARCHETYPES } =
  await import('../src/services/archetypes/index.js');
const { verdictFor } = await import('../src/modules/interlinked/interlinked.service.js');
const { escapeHtml, injectMeta } = await import('../src/modules/previews/previews.js');
const { SAKET_CELL, useTestDb } = await import('./helpers.js');

useTestDb();
const request = supertest(app);
const as = (u) => ({
  Authorization: `Bearer ${signToken({ id: String(u._id) }, { guest: u.role === 'guest' })}`,
});

let n = 0;
const item = (title, kind, extra = {}) =>
  CatalogItem.create({
    kind,
    provider: 'text',
    providerId: `${title}-${(n += 1)}`.toLowerCase(),
    key: `text:${kind}:${title}-${n}`.toLowerCase(),
    title,
    verified: false,
    userCount: 2,
    ...extra,
  });
const person = async ({ shades = {}, ...over } = {}) => {
  n += 1;
  const user = await User.create({
    role: 'user',
    googleSub: `g-${n}`,
    email: `p${n}@example.com`,
    username: `person_${n}`,
    avatarId: 'av05',
    ageConfirmedAt: new Date(),
    location: { h3Cell: SAKET_CELL, localityName: 'Saket' },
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
// PNG IHDR: width and height are big-endian at bytes 16–23.
const pngSize = (buf) => ({ width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) });
// JPEG: height then width in the baseline frame header (0xff 0xc0).
const jpegSize = (buf) => {
  const at = buf.indexOf(Buffer.from([0xff, 0xc0]));
  return { width: buf.readUInt16BE(at + 7), height: buf.readUInt16BE(at + 5) };
};
const binary = (res, cb) => {
  res.setEncoding('binary');
  let data = '';
  res.on('data', (c) => (data += c));
  res.on('end', () => cb(null, Buffer.from(data, 'binary')));
};

beforeEach(() => {
  flags.interlinkedTest = true;
  outbox.length = 0;
});

describe('rarity (spec §6.3)', () => {
  it('ranks people by the mean rarity of their items; ties share the lower percentile', () => {
    const counts = new Map([
      ['common', 50],
      ['mid', 10],
      ['rare', 2],
    ]);
    const p = rarityPercentiles(
      [
        { userId: 'a', itemIds: ['common'] },
        { userId: 'b', itemIds: ['common'] },
        { userId: 'c', itemIds: ['mid'] },
        { userId: 'd', itemIds: ['rare'] },
        { userId: 'e', itemIds: ['rare', 'mid'] },
      ],
      counts,
      60,
    );
    expect(p.get('a')).toBe(0);
    expect(p.get('b')).toBe(0);
    expect(p.get('c')).toBe(50);
    expect(p.get('e')).toBe(75);
    expect(p.get('d')).toBe(100);
  });

  it('is hidden until a shade has 30 people', async () => {
    const it1 = await item('Masaan', 'film');
    const u = await person({ shades: { film: { films: [it1] } } });
    await recomputeRarity();
    expect(await rarityFor(u._id, 'film')).toEqual({ population: 1, percent: null });
  });
});

describe('archetypes (spec §11.1)', () => {
  it('has ~30 draft archetypes, about taste only, each with id, name, line and tags', () => {
    expect(ARCHETYPES.length).toBeGreaterThanOrEqual(30);
    for (const a of ARCHETYPES) {
      expect(a).toMatchObject({
        id: expect.any(String),
        shade: expect.stringMatching(/^(music|film|books)$/),
        name: expect.any(String),
        line: expect.any(String),
      });
    }
    for (const s of ['music', 'film', 'books'])
      expect(archetypesFor(s).length).toBeGreaterThanOrEqual(8);
  });

  it('rule-based pick follows the tags, with a catch-all when there are none', () => {
    expect(rulePick('music', [{ _id: 'x', tags: ['shoegaze', 'dream pop'] }]).id).toBe(
      'dream-drifter',
    );
    expect(rulePick('books', [{ _id: 'y', genres: ['Fantasy'] }]).id).toBe('world-builder');
    expect(rulePick('film', [{ _id: 'z', tags: [] }]).id).toBe('rewatch-royalty');
  });

  it('Gemini: strict JSON id from the list; anything else → null (rules take over); film never asked', async () => {
    const { gemini } = await import('../src/config/env.js');
    const key = gemini.apiKey;
    gemini.apiKey = 'test-key';
    try {
      const reply = (text, ok = true) =>
        vi.fn(async () => ({
          ok,
          json: async () => ({
            steps: [{ type: 'model_output', content: [{ type: 'text', text }] }],
          }),
        }));
      const items = [
        {
          _id: '1',
          provider: 'musicbrainz',
          kind: 'artist',
          title: 'Slowdive',
          tags: ['shoegaze'],
        },
      ];
      const good = reply('{"id":"beat-scholar"}');
      expect((await geminiPick('music', items, { fetchImpl: good })).id).toBe('beat-scholar');
      const sent = JSON.parse(good.mock.calls[0][1].body);
      expect(sent.response_format.schema.properties.id.enum).toContain('dream-drifter');
      expect(sent.input).not.toMatch(/person_|@|Saket/);
      expect(
        await geminiPick('music', items, { fetchImpl: reply('{"id":"festival-insider"}') }),
      ).toBeNull();
      expect(await geminiPick('music', items, { fetchImpl: reply('not json') })).toBeNull();
      expect(await geminiPick('music', items, { fetchImpl: reply('', false) })).toBeNull();
      const filmCall = reply('{"id":"after-dark"}');
      expect(
        await geminiPick('film', [{ ...items[0], provider: 'tmdb' }], { fetchImpl: filmCall }),
      ).toBeNull();
      expect(filmCall).not.toHaveBeenCalled();
      const tmdbOnly = reply('{"id":"beat-scholar"}');
      expect(
        await geminiPick('music', [{ ...items[0], provider: 'tmdb' }], { fetchImpl: tmdbOnly }),
      ).toBeNull();
    } finally {
      gemini.apiKey = key;
    }
  });
});

describe('cards (spec §11.1)', () => {
  it('your shade card: owner only, 1080×1920, cached; long and Devanagari titles render', async () => {
    const long = 'A Really Very Long Album Title That Goes On And On Forever (Deluxe Edition)';
    const u = await person({
      shades: {
        music: {
          artists: [await item('Prateek Kuhad', 'artist', { tags: ['indie folk'] })],
          albums: [await item(long, 'album'), await item('मेरे गली में', 'album')],
        },
      },
    });
    expect((await request.get('/api/v1/cards/me/music.png')).status).toBe(401);
    let t = Date.now();
    const first = await request
      .get('/api/v1/cards/me/music.png')
      .set(as(u))
      .buffer(true)
      .parse(binary);
    const uncachedMs = Date.now() - t;
    expect(first.status).toBe(200);
    expect(first.headers['content-type']).toBe('image/png');
    expect(first.headers['cache-control']).toMatch(/private/);
    expect(first.headers['x-card-cache']).toBe('miss');
    expect(pngSize(first.body)).toEqual({ width: 1080, height: 1920 });
    t = Date.now();
    const second = await request
      .get('/api/v1/cards/me/music.png')
      .set(as(u))
      .buffer(true)
      .parse(binary);
    const cachedMs = Date.now() - t;
    expect(second.headers['x-card-cache']).toBe('hit');
    expect(cachedMs).toBeLessThan(500);
    expect(uncachedMs).toBeLessThan(4000); // first render also loads fonts; ~0.3 s after warm-up
    expect((await request.get('/api/v1/cards/me/film.png').set(as(u))).status).toBe(404);
    const all = await request.get('/api/v1/cards/me/all.png').set(as(u)).buffer(true).parse(binary);
    expect(pngSize(all.body)).toEqual({ width: 1080, height: 1920 });
  });

  it('OG images are public, 1200×630, and fall back to a default for unknown targets', async () => {
    const u = await person({ shades: { film: { films: [await item('Masaan', 'film')] } } });
    for (const path of [
      `/api/v1/cards/og/u/${u.username}.jpg`,
      `/api/v1/cards/og/u/${u.username}.png`, // the address links had before Phase 55
      '/api/v1/cards/og/u/nobody_here.jpg',
      '/api/v1/cards/og/e/123.png',
      '/api/v1/cards/og/default.jpg',
      '/api/v1/cards/og/default.png',
    ]) {
      const res = await request.get(path).buffer(true).parse(binary);
      expect(res.status, path).toBe(200);
      expect(res.headers['cache-control']).toMatch(/public/);
      // The room is a picture, so it's a JPEG: as a PNG it is too heavy for a chat preview.
      expect(res.headers['content-type']).toBe('image/jpeg');
      expect(jpegSize(res.body)).toEqual({ width: 1200, height: 630 });
      expect(res.body.length).toBeLessThan(300_000);
    }
  });
});

describe('link previews (spec §11.4)', () => {
  it('escapes every injected value', () => {
    const html = injectMeta(
      '<html><head><title>x</title><meta name="description" content="d" /></head></html>',
      {
        title: '"><script>alert(1)</script>',
        description: `Tom & Jerry's <b>`,
        image: '/img.png',
        url: 'http://localhost/u/x',
      },
    );
    expect(html).not.toContain('<script>');
    expect(html).toContain('&quot;&gt;&lt;script&gt;');
    expect(html).toContain('Tom &amp; Jerry&#39;s &lt;b&gt;');
    expect(escapeHtml(`<'">&`)).toBe('&lt;&#39;&quot;&gt;&amp;');
  });

  it('/u/:username, /i/:code and /e/:id serve index.html with og tags; unknown → defaults', async () => {
    const evil = await item('"/><script>x</script>', 'film');
    const u = await person({ shades: { film: { films: [evil] } } });
    const profile = await request.get(`/u/${u.username}`);
    expect(profile.status).toBe(200);
    expect(profile.headers['content-type']).toMatch(/html/);
    expect(profile.text).toContain(
      `<meta property="og:title" content="@${u.username}’s room on Shades" />`,
    );
    expect(profile.text).toContain(`/api/v1/cards/og/u/${u.username}.jpg`);
    expect(profile.text).toContain('<meta name="twitter:card" content="summary_large_image" />');
    expect(profile.text).not.toContain('<script>x</script>');

    const code = (await request.post('/api/v1/interlinked').set(as(u))).body.data.code;
    const test = await request.get(`/i/${code}`);
    expect(test.text).toContain(`How interlinked are you with @${u.username}?`);

    const type = await EventType.create({
      name: 'Music',
      slug: 'music',
      emoji: '🎸',
      color: '#8b6bff',
    });
    const ev = await Event.create({
      title: 'Rooftop & Jam',
      type: type._id,
      startsAt: new Date('2026-11-28T14:00:00Z'),
      endsAt: new Date('2026-11-28T17:00:00Z'),
      venueName: 'Hauz Khas Social',
      area: 'Hauz Khas',
      location: { type: 'Point', coordinates: [77.19, 28.55] },
      createdBy: u._id,
    });
    const event = await request.get(`/e/${ev._id}`);
    expect(event.text).toContain('content="Rooftop &amp; Jam · Shades"');
    expect(event.text).toContain('Hauz Khas Social');

    const missing = await request.get('/u/nobody_at_all');
    expect(missing.text).toContain('content="Shades · Delhi NCR"');
  });
});

describe('Interlinked test (spec §11.2)', () => {
  it('verdict thresholds', () => {
    expect([100, 70, 69, 40, 39, 0].map(verdictFor)).toEqual([
      'Interlinked',
      'Interlinked',
      'Within baseline',
      'Within baseline',
      'Off baseline',
      'Off baseline',
    ]);
  });

  it('is hidden while the flag is off', async () => {
    flags.interlinkedTest = false;
    const u = await person();
    expect((await request.post('/api/v1/interlinked').set(as(u))).status).toBe(404);
  });

  it('full flow: create (needs a shade) → open publicly → take (needs a shade) → result, owner notified + emailed', async () => {
    const shared = await item('Paris, Texas', 'film', { userCount: 2 });
    const owner = await person({
      shades: { film: { films: [shared, await item('Masaan', 'film')] } },
    });
    const empty = await person();
    expect((await request.post('/api/v1/interlinked').set(as(empty))).body.code).toBe(
      'NEEDS_SHADE',
    );

    const created = await request.post('/api/v1/interlinked').set(as(owner));
    expect(created.status).toBe(201);
    const { code } = created.body.data;
    expect(code).toMatch(/^[a-z2-9]{8}$/);
    expect((await request.post('/api/v1/interlinked').set(as(owner))).body.data).toEqual({
      code,
      created: false,
    });

    const visitor = await request.get(`/api/v1/interlinked/${code}`);
    expect(visitor.body.data).toMatchObject({
      code,
      owner: { username: owner.username, shades: ['film'] },
      isOwner: false,
      canTake: false,
    });
    expect((await request.post(`/api/v1/interlinked/${code}/take`).set(as(owner))).body.code).toBe(
      'OWN_TEST',
    );

    const guest = await person({ role: 'guest', googleSub: undefined, email: undefined });
    expect((await request.post(`/api/v1/interlinked/${code}/take`).set(as(guest))).body.code).toBe(
      'PROFILE_GATE',
    );
    await UserShade.create({
      userId: guest._id,
      shade: 'film',
      lists: { films: [{ itemId: shared._id, rank: 1 }] },
      itemIds: [shared._id],
    });
    expect(
      (await request.get(`/api/v1/interlinked/${code}`).set(as(guest))).body.data.canTake,
    ).toBe(true);

    const taken = await request.post(`/api/v1/interlinked/${code}/take`).set(as(guest));
    expect(taken.status).toBe(200);
    expect(taken.body.data).toMatchObject({
      verdict: verdictFor(taken.body.data.percent),
      owner: { username: owner.username },
      taker: { username: guest.username },
    });
    expect(taken.body.data.shared[0].title).toBe('Paris, Texas');
    expect(taken.body.data.id).toMatch(/^[a-z2-9]{14}$/);

    const note = await Notification.findOne({ userId: owner._id }).lean();
    expect(note).toMatchObject({
      type: 'interlinked_result',
      data: { resultId: taken.body.data.id },
    });
    expect(outbox.map((m) => [m.to, m.type])).toEqual([[owner.email, 'interlinked_result']]);

    const result = await request.get(`/api/v1/interlinked/results/${taken.body.data.id}`);
    expect(result.body.data).toMatchObject({ percent: taken.body.data.percent, code });
    const card = await request
      .get(`/api/v1/cards/interlinked/${taken.body.data.id}.png`)
      .buffer(true)
      .parse(binary);
    expect(pngSize(card.body)).toEqual({ width: 1080, height: 1920 });

    // Taking again replaces the result (one per taker).
    const again = await request.post(`/api/v1/interlinked/${code}/take`).set(as(guest));
    expect(again.body.data.id).toBe(taken.body.data.id);
  });

  it('blocked either way → the test is not found', async () => {
    const owner = await person({ shades: { film: { films: [await item('Masaan', 'film')] } } });
    const other = await person({ shades: { film: { films: [await item('Lootera', 'film')] } } });
    const { code } = (await request.post('/api/v1/interlinked').set(as(owner))).body.data;
    await BlockList.create({ blockerId: owner._id, blockedId: other._id });
    expect((await request.get(`/api/v1/interlinked/${code}`).set(as(other))).status).toBe(404);
    expect((await request.post(`/api/v1/interlinked/${code}/take`).set(as(other))).status).toBe(
      404,
    );
  });
});
