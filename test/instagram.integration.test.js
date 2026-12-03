import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import supertest from 'supertest';

// Instagram connection and watching (Phase 32). Meta's Graph API and the image CDN are stubbed with
// a fake fetch; the AI is the mock provider.

const { default: app } = await import('../src/app.js');
const { default: User } = await import('../src/models/User.js');
const { default: EventType } = await import('../src/models/EventType.js');
const { default: OrganizingGroup } = await import('../src/models/OrganizingGroup.js');
const { default: SocialPost } = await import('../src/models/SocialPost.js');
const { default: EventDraft } = await import('../src/models/EventDraft.js');
const { default: Setting } = await import('../src/models/Setting.js');
const { default: AdminAction } = await import('../src/models/AdminAction.js');
const { setMockResponder } = await import('../src/services/ai/providers/mock.js');
const { scanGroup, watchAll, expirePastDrafts } = await import('../src/services/instagram/watch.js');
const { signToken } = await import('../src/utils/jwt.js');
const { SAKET_CELL, useTestDb } = await import('./helpers.js');

useTestDb();
const request = supertest(app);
const as = (u) => ({ Authorization: `Bearer ${signToken({ id: String(u._id) })}` });
const ist = (local) => new Date(`${local}+05:30`);

const SECRET = 'app_secret_0123456789abcdef';
const media = [
  {
    id: '1',
    caption: 'Chess Social. Sunday 6th Dec, 3 PM, Flow Brew & Dine, Saket',
    media_type: 'CAROUSEL_ALBUM',
    permalink: 'https://www.instagram.com/p/CHESS01/',
    timestamp: '2026-12-02T10:00:00+0000',
    children: { data: [{ media_type: 'IMAGE', media_url: 'https://cdn.example/chess.jpg' }] },
  },
  {
    id: '2',
    caption: 'What a night! Thank you for coming',
    media_type: 'IMAGE',
    media_url: 'https://cdn.example/recap.jpg',
    permalink: 'https://www.instagram.com/p/RECAP01/',
    timestamp: '2026-12-01T10:00:00+0000',
  },
];

let calls;
const graph = (url) => {
  const u = new URL(url);
  if (u.hostname === 'cdn.example')
    return { ok: true, status: 200, headers: new Headers({ 'content-type': 'image/jpeg' }), arrayBuffer: async () => new Uint8Array([255, 216, 255]).buffer };
  const path = u.pathname.replace(/^\/v[\d.]+\//, '');
  let body;
  if (path === 'oauth/access_token') body = { access_token: 'LONG_USER_TOKEN', expires_in: 5_184_000 };
  else if (path === 'me/accounts')
    body = { data: [{ name: 'Shade in shade', access_token: 'PAGE_TOKEN', instagram_business_account: { id: '1784', username: 'shades_admin' } }] };
  else if (path === 'debug_token') body = { data: { is_valid: true, type: 'PAGE', expires_at: 0 } };
  else if (path === '1784') {
    if (u.searchParams.get('access_token') !== 'PAGE_TOKEN') body = { error: { message: 'bad token', code: 190 } };
    else if (/username\(private_one\)/.test(u.searchParams.get('fields')))
      body = { error: { message: 'Invalid user id', code: 110 } };
    else body = { business_discovery: { username: 'allthingsfun.in', name: 'ATF', media: { data: media } } };
  } else body = { error: { message: `unexpected ${path}` } };
  return { ok: !body.error, status: body.error ? 400 : 200, headers: new Headers(), json: async () => body };
};

let admin;
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(ist('2026-12-03T12:00:00'));
  calls = [];
  vi.stubGlobal('fetch', vi.fn(async (url) => {
    calls.push(String(url));
    return graph(String(url));
  }));
  admin = await User.create({
    role: 'admin',
    googleSub: 'ig-admin',
    email: 'ig@example.com',
    username: 'ig_admin',
    avatarId: 'av03',
    ageConfirmedAt: new Date(),
    location: { h3Cell: SAKET_CELL, localityName: 'Saket' },
  });
  await EventType.create({ name: 'Games', slug: 'games', shade: 'other' });
  setMockResponder(({ prompt }) =>
    /Thank you for coming/.test(prompt)
      ? { post_kind: 'recap', events: [] }
      : {
          post_kind: 'announcement',
          events: [{ kind: 'announcement', title: 'Chess Social', date: '2026-12-06', start_time: '15:00', venue_name: 'Flow Brew & Dine', area: 'Saket', type: 'Games', missing: [], confidence: { date: 1, venue: 1 } }],
        },
  );
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  setMockResponder(null);
});

const connect = () =>
  request
    .put('/api/v1/admin/instagram/connection')
    .set(as(admin))
    .send({ appId: '123456789', appSecret: SECRET, token: 'SHORT_TOKEN_abcdefghijklmnop' });
const atf = () =>
  OrganizingGroup.create({ name: 'All Things Fun', slug: 'atf', links: { instagram: 'allthingsfun.in' } });

describe('connection', () => {
  it('keeps a page token, never shows the secret or token, and scans new groups', async () => {
    const group = await atf();
    const res = await connect().expect(200);
    expect(res.body.data.connection).toMatchObject({ connected: true, igUsername: 'shades_admin', tokenType: 'page', expiresAt: null });
    expect(res.body.data.scansQueued).toBe(1);
    const stored = JSON.stringify(await Setting.findById('instagram').lean());
    expect(stored).not.toContain('PAGE_TOKEN');
    expect(stored).not.toContain(SECRET);
    const status = await request.get('/api/v1/admin/instagram/status').set(as(admin)).expect(200);
    expect(JSON.stringify(status.body)).not.toMatch(/PAGE_TOKEN|app_secret/);
    expect(JSON.stringify(await AdminAction.find().lean())).not.toMatch(/SHORT_TOKEN|app_secret/);
    // The first-run scan (inline in tests) read both posts: one event, one recap.
    const fresh = await OrganizingGroup.findById(group._id).lean();
    expect(fresh.watch).toMatchObject({ lastDrafts: 1, lastError: '' });
    expect(await EventDraft.countDocuments()).toBe(1);
  });

  it('explains a Meta error', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 400, json: async () => ({ error: { message: 'Error validating client secret.', code: 1 } }) })));
    const res = await connect().expect(400);
    expect(res.body.message).toMatch(/client secret/);
  });
});

describe('watching', () => {
  it('never reads a post twice and attaches the group', async () => {
    await connect();
    const group = await atf();
    const first = await scanGroup(group._id, { mode: 'scan', gapMs: 0 });
    expect(first).toMatchObject({ read: 2, drafts: 1 });
    const draft = await EventDraft.findOne().lean();
    expect(String(draft.fields.group)).toBe(String(group._id));
    const post = await SocialPost.findById(draft.post).lean();
    expect(post).toMatchObject({ platform: 'instagram', postId: 'ig:CHESS01', imagesSent: 1 });
    const again = await watchAll({ gapMs: 0 });
    expect(again.results[0]).toMatchObject({ read: 0, skipped: 2 });
  });

  it('skips paused groups and records a private account', async () => {
    await connect();
    await OrganizingGroup.create({ name: 'Paused', slug: 'paused', links: { instagram: 'allthingsfun.in' }, watch: { enabled: false } });
    const priv = await OrganizingGroup.create({ name: 'Private', slug: 'private', links: { instagram: 'private_one' } });
    const r = await watchAll({ gapMs: 0 });
    expect(r.groups).toBe(1);
    expect((await OrganizingGroup.findById(priv._id).lean()).watch.lastError).toMatch(/personal or private/);
  });

  it('pauses a group from the admin panel and scans it on request', async () => {
    await connect();
    const group = await atf();
    await request
      .patch(`/api/v1/groups/admin/${group._id}`)
      .set(as(admin))
      .send({ watch: { enabled: false } })
      .expect(200);
    expect((await OrganizingGroup.findById(group._id).lean()).watch.enabled).toBe(false);
    await request.post(`/api/v1/admin/instagram/groups/${group._id}/scan`).set(as(admin)).expect(200);
    expect(await SocialPost.countDocuments()).toBe(2);
  });

  it('stops when every AI provider fails, and retries those posts at the next check (3 tries)', async () => {
    await connect();
    const first = await atf();
    const second = await OrganizingGroup.create({ name: 'Second', slug: 'second', links: { instagram: 'allthingsfun.in' } });
    setMockResponder(() => 'not json'); // every provider "fails"
    const down = await watchAll({ gapMs: 0 });
    expect(down).toMatchObject({ stopped: 'every AI provider failed', left: 1 });
    expect(down.results[0]).toMatchObject({ aiDown: true, read: 0 });
    expect((await OrganizingGroup.findById(second._id).lean()).watch.lastCheckedAt).toBeNull();
    const failed = await SocialPost.findOne({ postId: 'ig:CHESS01' }).lean();
    expect(failed).toMatchObject({ outcome: 'error', tries: 1 });

    setMockResponder(() => ({ post_kind: 'recap', events: [] })); // providers are back
    const back = await scanGroup(first._id, { gapMs: 0 });
    expect(back).toMatchObject({ retried: 1, read: 2 });
    expect((await SocialPost.findOne({ postId: 'ig:CHESS01' }).lean())).toMatchObject({ outcome: 'recap', tries: 2 });

    // A post that keeps failing is left alone after 3 tries.
    await SocialPost.updateOne({ postId: 'ig:RECAP01' }, { $set: { outcome: 'error', tries: 3 } });
    expect((await scanGroup(first._id, { gapMs: 0 })).read).toBe(0);
  });

  it('reads up to 12 slides of a line-up carousel, 4 of an ordinary one', async () => {
    const slides = (n) => ({
      data: Array.from({ length: n }, (_, i) => ({ media_type: 'IMAGE', media_url: `https://cdn.example/s${i}.jpg` })),
    });
    media.unshift(
      { id: '3', caption: 'This week, Delhi NCR has plans… brunch Sunday, trivia Thursday', media_type: 'CAROUSEL_ALBUM', permalink: 'https://www.instagram.com/p/WEEK01/', timestamp: '2026-12-02T12:00:00+0000', children: slides(16) },
      { id: '4', caption: 'Chess Social, 6 Dec, 3 PM', media_type: 'CAROUSEL_ALBUM', permalink: 'https://www.instagram.com/p/CHESS02/', timestamp: '2026-12-02T11:00:00+0000', children: slides(9) },
    );
    try {
      await connect();
      const group = await atf();
      await scanGroup(group._id, { mode: 'scan', gapMs: 0 });
      expect((await SocialPost.findOne({ postId: 'ig:WEEK01' }).lean()).imagesSent).toBe(12);
      expect((await SocialPost.findOne({ postId: 'ig:CHESS02' }).lean()).imagesSent).toBe(4);
    } finally {
      media.splice(0, 2);
    }
  });
});

describe('a pasted link', () => {
  it('fetches the caption and images itself', async () => {
    await connect();
    await atf();
    const res = await request
      .post('/api/v1/admin/drafts/from-post')
      .set(as(admin))
      .send({ permalink: 'https://www.instagram.com/p/CHESS01/?igsh=x', handle: 'allthingsfun.in' })
      .expect(200);
    expect(res.body.data).toMatchObject({ fetched: true });
    expect(res.body.data.post).toMatchObject({ platform: 'instagram', imagesSent: 1 });
    expect(res.body.data.drafts[0].fields.title).toBe('Chess Social');
  });

  it('explains when it can’t fetch and nothing else was pasted', async () => {
    const res = await request
      .post('/api/v1/admin/drafts/from-post')
      .set(as(admin))
      .send({ permalink: 'https://www.instagram.com/p/NOPE01/', handle: 'allthingsfun.in' })
      .expect(400);
    expect(res.body.message).toMatch(/isn’t connected.*Paste the caption/);
  });
});

describe('expiring drafts', () => {
  it('rejects one-off drafts whose date passed, not repeating ones', async () => {
    const post = await SocialPost.create({ platform: 'manual', postId: 'manual:x' });
    await EventDraft.create([
      { post: post._id, status: 'ready', fields: { title: 'Old', date: '2026-12-01' } },
      { post: post._id, status: 'ready', fields: { title: 'Weekly', date: '2026-12-01', recurrence: { weekdays: [2], until: null } } },
      { post: post._id, status: 'ready', fields: { title: 'Soon', date: '2026-12-06' } },
    ]);
    expect(await expirePastDrafts(new Date())).toEqual({ expired: 1 });
    expect(await EventDraft.findOne({ 'fields.title': 'Old' }).lean()).toMatchObject({ status: 'rejected', rejectReason: 'past' });
  });
});
