import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import supertest from 'supertest';

// AI providers and AI event drafts (Phase 31). The AI is the mock provider (AI_PROVIDER_MOCK) with
// per-test canned answers; OpenStreetMap is off (NOMINATIM_MOCK); real providers are never called.

const { default: app } = await import('../src/app.js');
const { default: User } = await import('../src/models/User.js');
const { default: Event } = await import('../src/models/Event.js');
const { default: EventType } = await import('../src/models/EventType.js');
const { default: Venue } = await import('../src/models/Venue.js');
const { default: OrganizingGroup } = await import('../src/models/OrganizingGroup.js');
const { default: AiProvider } = await import('../src/models/AiProvider.js');
const { default: AdminAction } = await import('../src/models/AdminAction.js');
const { default: EventDraft } = await import('../src/models/EventDraft.js');
const { setMockResponder } = await import('../src/services/ai/providers/mock.js');
const { signToken } = await import('../src/utils/jwt.js');
const { SAKET_CELL, useTestDb } = await import('./helpers.js');

useTestDb();
const request = supertest(app);
const as = (u) => ({ Authorization: `Bearer ${signToken({ id: String(u._id) })}` });
const ist = (local) => new Date(`${local}+05:30`);

let n = 0;
const person = (over = {}) => {
  n += 1;
  return User.create({
    role: 'user',
    googleSub: `dr-${n}`,
    email: `dr${n}@example.com`,
    username: `drafter_${n}`,
    avatarId: 'av03',
    ageConfirmedAt: new Date(),
    location: { h3Cell: SAKET_CELL, localityName: 'Saket' },
    ...over,
  });
};

const FLOW = [77.2167, 28.5245];
const chessAnswer = {
  post_kind: 'announcement',
  events: [
    {
      kind: 'announcement',
      title: 'Chess Social',
      summary: 'Chess, beers and new people.',
      type: 'Games',
      date: '2026-12-06',
      start_time: '15:00',
      end_time: null,
      repeat: 'once',
      venue_name: 'Flow Brew & Dine',
      address: null,
      area: 'Saket',
      city: 'Delhi',
      price_text: '₹499',
      how_to_join: 'Comment CHESS',
      missing: ['end_time'],
      confidence: { date: 1, venue: 1 },
      evidence: 'caption',
    },
  ],
};

let admin;
let games;
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(ist('2026-12-03T12:00:00'));
  admin = await person({ role: 'admin' });
  games = await EventType.create({ name: 'Games', slug: 'games', shade: 'other' });
  await Venue.create({
    name: 'Flow Brew & Dine',
    nameKey: 'flow brew & dine',
    area: 'Saket',
    address: 'Saket District Centre',
    location: { type: 'Point', coordinates: FLOW },
  });
  setMockResponder(() => chessAnswer);
});
afterEach(() => {
  vi.useRealTimers();
  setMockResponder(null);
});

const paste = (body, user = admin) =>
  request.post('/api/v1/admin/drafts/from-post').set(as(user)).send(body);

describe('access', () => {
  it('is admin-only on the server', async () => {
    const user = await person();
    await request.get('/api/v1/admin/drafts').expect(401);
    await request.get('/api/v1/admin/drafts').set(as(user)).expect(403);
    await paste({ caption: 'x' }, user).expect(403);
    await request.get('/api/v1/admin/ai/providers').set(as(user)).expect(403);
  });
});

describe('drafts from a pasted post', () => {
  it('turns an announcement into a ready draft matched to our place', async () => {
    const res = await paste({
      caption: 'Chess Social 📅 Sunday 6th Dec ⏰ 3 PM 📍 Flow Brew & Dine, Saket',
      permalink: 'https://www.instagram.com/p/CHESS123/?igsh=abc',
      handle: '@allthingsfun.in',
    }).expect(200);
    const { post, drafts } = res.body.data;
    expect(post.outcome).toBe('events');
    expect(post.postId).toBe('ig:CHESS123');
    expect(drafts).toHaveLength(1);
    const [d] = drafts;
    expect(d.status).toBe('ready');
    expect(d.fields).toMatchObject({
      title: 'Chess Social',
      date: '2026-12-06',
      start: '15:00',
      venueName: 'Flow Brew & Dine',
      type: String(games._id),
    });
    expect(d.fields.price).toMatchObject({ kind: 'paid', amountInr: 499 });
    expect(d.meta.place).toMatchObject({ source: 'library', confidence: 'high', lng: FLOW[0] });
    expect(d.meta.howToJoin).toBe('Comment CHESS');
    expect(d.meta.provider).toBe('Mock AI');
  });

  it('attaches the group that owns the Instagram handle', async () => {
    const atf = await OrganizingGroup.create({
      name: 'All Things Fun',
      slug: 'all-things-fun',
      links: { instagram: 'allthingsfun.in' },
    });
    const res = await paste({ caption: 'Chess', handle: 'allthingsfun.in' }).expect(200);
    expect(res.body.data.drafts[0].fields.group).toBe(String(atf._id));
  });

  it('makes no drafts for a recap, and refuses the same Instagram post twice', async () => {
    setMockResponder(() => ({ post_kind: 'recap', events: [] }));
    const link = 'https://www.instagram.com/p/RECAP1/';
    const res = await paste({ caption: 'What a night!', permalink: link }).expect(200);
    expect(res.body.data.post.outcome).toBe('recap');
    expect(res.body.data.drafts).toEqual([]);
    const again = await paste({ caption: 'What a night!', permalink: link }).expect(409);
    expect(again.body.code).toBe('POST_SEEN');
  });

  it('needs a caption or a screenshot, and rejects non-image uploads', async () => {
    await paste({ caption: '' }).expect(400);
    await paste({ images: [{ mimeType: 'application/pdf', base64: 'AAAA' }] }).expect(400);
    await paste({ images: [{ mimeType: 'image/png', base64: 'iVBORw0KGgo=' }] }).expect(200);
  });

  it('records a failed read and explains it', async () => {
    setMockResponder(() => 'not json at all');
    const res = await paste({ caption: 'Something' }).expect(502);
    expect(res.body.message).toMatch(/Every AI provider failed/);
  });

  it('rejects the same event posted twice at once, keeping the first and saying why (Phase 39)', async () => {
    await paste({ caption: 'first' }).expect(200);
    const res = await paste({ caption: 'second' }).expect(200);
    const second = res.body.data.drafts[0];
    expect(second).toMatchObject({ status: 'rejected', rejectReason: 'duplicate' });
    expect(second.rejectNote).toContain('Chess Social');
    const counts = await request.get('/api/v1/admin/drafts/counts').set(as(admin)).expect(200);
    expect(counts.body.data).toMatchObject({ ready: 1, open: 1 });
    // The admin can bring it back.
    const back = await request
      .post(`/api/v1/admin/drafts/${second._id}/restore`)
      .set(as(admin))
      .expect(200);
    expect(back.body.data.status).toBe('ready');
  });

  it('only warns when it is not certain: same event, but two hours apart', async () => {
    await paste({ caption: 'first' }).expect(200);
    setMockResponder(() => ({
      ...chessAnswer,
      events: [{ ...chessAnswer.events[0], start_time: '17:00' }],
    }));
    const res = await paste({ caption: 'later start' }).expect(200);
    expect(res.body.data.drafts[0].status).not.toBe('rejected');
    expect(res.body.data.drafts[0].meta.duplicates[0]).toMatchObject({
      kind: 'draft',
      title: 'Chess Social',
    });
    const counts = await request.get('/api/v1/admin/drafts/counts').set(as(admin)).expect(200);
    expect(counts.body.data).toMatchObject({ ready: 2, duplicates: 1, open: 2 });
  });

  it('rejects an event whose date has passed at once, as "past" (Phase 39)', async () => {
    setMockResponder(() => ({
      ...chessAnswer,
      events: [{ ...chessAnswer.events[0], date: '2026-12-01' }],
    }));
    const res = await paste({ caption: 'old poster' }).expect(200);
    expect(res.body.data.drafts[0]).toMatchObject({ status: 'rejected', rejectReason: 'past' });
    const counts = await request.get('/api/v1/admin/drafts/counts').set(as(admin)).expect(200);
    expect(counts.body.data.open).toBe(0);
  });
});

describe('reviewing drafts', () => {
  const draftId = async () =>
    (await paste({ caption: 'Chess' }).expect(200)).body.data.drafts[0]._id;

  it('lists by tab, edits, rejects and restores', async () => {
    const id = await draftId();
    const list = await request.get('/api/v1/admin/drafts?tab=ready').set(as(admin)).expect(200);
    expect(list.body.data.items[0].post.caption).toBe('Chess');
    const edited = await request
      .patch(`/api/v1/admin/drafts/${id}`)
      .set(as(admin))
      .send({ start: null })
      .expect(200);
    expect(edited.body.data.status).toBe('incomplete');
    await request
      .post(`/api/v1/admin/drafts/${id}/reject`)
      .set(as(admin))
      .send({ reason: 'not_event' })
      .expect(200);
    await request
      .patch(`/api/v1/admin/drafts/${id}`)
      .set(as(admin))
      .send({ title: 'x' })
      .expect(409);
    const back = await request
      .post(`/api/v1/admin/drafts/${id}/restore`)
      .set(as(admin))
      .expect(200);
    expect(back.body.data.status).toBe('incomplete');
  });

  it('publishes through the admin create path, which still needs the exact spot', async () => {
    const id = await draftId();
    const body = {
      title: 'Chess Social',
      type: String(games._id),
      startsAt: ist('2026-12-06T15:00:00').toISOString(),
      endsAt: ist('2026-12-06T17:00:00').toISOString(),
      price: { kind: 'paid', amountInr: 499, note: '' },
      place: { name: 'Flow Brew & Dine', address: 'Saket District Centre', area: 'Saket' },
    };
    const noSpot = await request
      .post(`/api/v1/admin/drafts/${id}/publish`)
      .set(as(admin))
      .send(body)
      .expect(409);
    expect(noSpot.body.code).toBe('LOCATION_REQUIRED');
    const venue = await Venue.findOne().lean();
    const res = await request
      .post(`/api/v1/admin/drafts/${id}/publish`)
      .set(as(admin))
      .send({ ...body, place: undefined, venueId: String(venue._id) })
      .expect(200);
    expect(res.body.data.draft.status).toBe('published');
    const event = await Event.findById(res.body.data.event._id).lean();
    expect(event).toMatchObject({ status: 'published', origin: 'ai', title: 'Chess Social' });
    await request.post(`/api/v1/admin/drafts/${id}/publish`).set(as(admin)).send(body).expect(409);
  });

  it('re-reads a post, replacing its open drafts but keeping rejected ones', async () => {
    const first = (await paste({ caption: 'Chess' }).expect(200)).body.data;
    const id = first.drafts[0]._id;
    await request
      .post(`/api/v1/admin/drafts/${id}/reject`)
      .set(as(admin))
      .send({ reason: 'wrong' })
      .expect(200);
    await request
      .post(`/api/v1/admin/drafts/posts/${first.post._id}/rerun`)
      .set(as(admin))
      .send({})
      .expect(200);
    expect(await EventDraft.countDocuments({ post: first.post._id })).toBe(2);
    expect(await EventDraft.countDocuments({ post: first.post._id, status: 'rejected' })).toBe(1);
  });
});

describe('AI providers', () => {
  const create = (body) =>
    request
      .post('/api/v1/admin/ai/providers')
      .set(as(admin))
      .send({
        type: 'groq',
        label: 'Groq free',
        apiKey: 'gsk_live_secret_abcd1234',
        model: 'llama-x',
        ...body,
      });

  it('stores the key encrypted and only ever shows its last four characters', async () => {
    const res = await create().expect(200);
    expect(res.body.data.apiKey).toBe('••••1234');
    const row = await AiProvider.findOne().lean();
    expect(JSON.stringify(row)).not.toContain('gsk_live_secret');
    const list = await request.get('/api/v1/admin/ai/providers').set(as(admin)).expect(200);
    expect(JSON.stringify(list.body)).not.toContain('gsk_live_secret');
    const audit = await AdminAction.find().lean();
    expect(JSON.stringify(audit)).not.toContain('gsk_live_secret');
  });

  it('needs a base URL for a custom provider, and reorders', async () => {
    await create({ type: 'openai_compatible', label: 'Custom' }).expect(400);
    const a = (await create({ label: 'Alpha' }).expect(200)).body.data;
    const b = (await create({ label: 'Beta', type: 'openrouter' }).expect(200)).body.data;
    const res = await request
      .post('/api/v1/admin/ai/providers/order')
      .set(as(admin))
      .send({ ids: [b._id, a._id] })
      .expect(200);
    expect(res.body.data.map((p) => p.label)).toEqual(['Beta', 'Alpha']);
  });

  it('tests a provider with one real-shaped call (fetch stubbed)', async () => {
    const p = (await create().expect(200)).body.data;
    const fetchMock = vi.fn(async (url) => ({
      ok: true,
      status: 200,
      json: async () =>
        String(url).endsWith('/models')
          ? { data: [{ id: 'llama-x' }, { id: 'llama-y' }] }
          : {
              choices: [{ message: { content: '{"ok": true}' } }],
              usage: { prompt_tokens: 9, completion_tokens: 3 },
            },
    }));
    vi.stubGlobal('fetch', fetchMock);
    try {
      const res = await request
        .post(`/api/v1/admin/ai/providers/${p._id}/test`)
        .set(as(admin))
        .expect(200);
      expect(res.body.data).toMatchObject({ ok: true, models: ['llama-x', 'llama-y'] });
      const [url, init] = fetchMock.mock.calls[0];
      expect(url).toBe('https://api.groq.com/openai/v1/chat/completions');
      expect(init.headers.Authorization).toBe('Bearer gsk_live_secret_abcd1234');
    } finally {
      vi.unstubAllGlobals();
    }
    const usage = await request.get('/api/v1/admin/ai/usage').set(as(admin)).expect(200);
    expect(usage.body.data[0]).toMatchObject({ label: 'Groq free', calls: 1, promptTokens: 9 });
  });

  it('reports its status', async () => {
    const res = await request.get('/api/v1/admin/ai/status').set(as(admin)).expect(200);
    expect(res.body.data).toMatchObject({ enabled: true, canStoreKeys: true });
  });
});
