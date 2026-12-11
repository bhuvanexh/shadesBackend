import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import supertest from 'supertest';

// Group drafts from Instagram and "Groups you might add" (Phase 33). Meta is stubbed; the AI is
// the mock provider.

const { default: app } = await import('../src/app.js');
const { default: User } = await import('../src/models/User.js');
const { default: OrganizingGroup } = await import('../src/models/OrganizingGroup.js');
const { default: Setting } = await import('../src/models/Setting.js');
const { default: HandleSuggestion } = await import('../src/models/HandleSuggestion.js');
const { setMockResponder } = await import('../src/services/ai/providers/mock.js');
const { encryptSecret } = await import('../src/services/secrets/crypto.js');
const { recordMentions } = await import('../src/modules/groupDrafts/groupDrafts.service.js');
const { signToken } = await import('../src/utils/jwt.js');
const { SAKET_CELL, useTestDb } = await import('./helpers.js');

useTestDb();
const request = supertest(app);
const as = (u) => ({ Authorization: `Bearer ${signToken({ id: String(u._id) })}` });

// 0x89 'PNG' CR LF 0x1a LF, then filler: enough to be recognised as a PNG.
const TINY_PNG = Buffer.from([
  0x89,
  0x50,
  0x4e,
  0x47,
  0x0d,
  0x0a,
  0x1a,
  0x0a,
  ...new Array(32).fill(3),
]);

let prompts;
const profileBody = {
  business_discovery: {
    username: 'lodhireads',
    name: 'Lodhi Reads',
    biography: 'Silent reading in Lodhi Garden, every Sunday',
    website: 'https://lodhireads.in',
    followers_count: 42000,
    profile_picture_url: 'https://scontent-bom1-1.cdninstagram.com/v/t51/lodhi.png',
    media: {
      data: [
        {
          id: 'p',
          caption:
            'PINNED: how it works. Every Sunday 10:30, Lodhi Garden. WhatsApp https://chat.whatsapp.com/xyz',
          media_type: 'IMAGE',
          media_url: 'https://cdn.example/pin.jpg',
          permalink: 'https://www.instagram.com/p/PIN001/',
          timestamp: '2026-06-01T05:00:00+0000',
        },
        {
          id: 'n',
          caption: 'Our 184th edition recap',
          media_type: 'IMAGE',
          media_url: 'https://cdn.example/new.jpg',
          permalink: 'https://www.instagram.com/p/NEW001/',
          timestamp: '2026-12-01T05:00:00+0000',
        },
        {
          id: 'o',
          caption: 'Edition 183',
          media_type: 'IMAGE',
          media_url: 'https://cdn.example/old.jpg',
          permalink: 'https://www.instagram.com/p/OLD001/',
          timestamp: '2026-11-25T05:00:00+0000',
        },
      ],
    },
  },
};

let admin;
beforeEach(async () => {
  prompts = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url) => {
      const u = new URL(String(url));
      if (u.hostname.endsWith('cdninstagram.com'))
        return {
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'image/png' }),
          arrayBuffer: async () =>
            TINY_PNG.buffer.slice(TINY_PNG.byteOffset, TINY_PNG.byteOffset + TINY_PNG.length),
        };
      if (u.hostname === 'cdn.example')
        return {
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'image/jpeg' }),
          arrayBuffer: async () => new Uint8Array([1]).buffer,
        };
      if (/username\(nobody_private\)/.test(u.searchParams.get('fields') || ''))
        return {
          ok: false,
          status: 400,
          json: async () => ({ error: { message: 'Invalid user id', code: 110 } }),
        };
      return { ok: true, status: 200, json: async () => profileBody };
    }),
  );
  admin = await User.create({
    role: 'admin',
    googleSub: 'gd-admin',
    email: 'gd@example.com',
    username: 'gd_admin',
    avatarId: 'av03',
    ageConfirmedAt: new Date(),
    location: { h3Cell: SAKET_CELL, localityName: 'Saket' },
  });
  await Setting.create({
    _id: 'instagram',
    value: {
      tokenEnc: encryptSecret('PAGE_TOKEN'),
      igId: '1784',
      igUsername: 'shades_admin',
      tokenType: 'page',
    },
  });
  setMockResponder(({ prompt, images }) => {
    prompts.push({ prompt, images: images.length });
    return {
      is_organiser: true,
      name: 'Lodhi Reads',
      description: 'A silent reading club that meets in Lodhi Garden on Sunday mornings.',
      emoji: '📚',
      color: '#3e8e41',
      kind: 'book club',
      whatsapp_link: 'https://chat.whatsapp.com/xyz',
      website: null,
      sessions: ['Every Sunday 10:30 am, Lodhi Garden'],
      areas: ['Lodhi Garden'],
      evidence: 'bio, post 1 (pinned)',
    };
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  setMockResponder(null);
});

const draft = (handle = 'https://www.instagram.com/lodhireads/') =>
  request.post('/api/v1/admin/group-drafts').set(as(admin)).send({ handle });

describe('group drafts', () => {
  it('drafts a group from its profile and latest posts (6 at most, one image each up to 4), then creates it', async () => {
    const res = await draft().expect(200);
    const d = res.body.data;
    expect(d.fields).toMatchObject({
      name: 'Lodhi Reads',
      emoji: '📚',
      links: {
        instagram: 'lodhireads',
        whatsapp: 'https://chat.whatsapp.com/xyz',
        website: 'https://lodhireads.in/',
      },
    });
    expect(d.meta).toMatchObject({
      postsRead: 3,
      imagesSent: 3,
      sessions: ['Every Sunday 10:30 am, Lodhi Garden'],
    });
    expect(d.meta.pinned).toBeUndefined();
    expect(d.meta.profile).toMatchObject({
      biography: 'Silent reading in Lodhi Garden, every Sunday',
      followers: 42000,
    });
    expect(prompts[0].prompt).toContain('POST 1, 2026-06-01');
    expect(prompts[0].prompt).not.toContain('(PINNED)');
    expect(prompts[0].images).toBe(3);

    await draft().expect(409); // one open draft per handle
    const made = await request
      .post(`/api/v1/admin/group-drafts/${d._id}/create`)
      .set(as(admin))
      .send({ ...d.fields, description: 'Silent reading, Sundays at Lodhi Garden.' })
      .expect(200);
    expect(made.body.data.draft.status).toBe('created');
    const g = await OrganizingGroup.findOne({ 'links.instagram': 'lodhireads' }).lean();
    expect(g).toMatchObject({
      name: 'Lodhi Reads',
      status: 'active',
      description: 'Silent reading, Sundays at Lodhi Garden.',
    });
    const again = await draft().expect(409);
    expect(again.body.code).toBe('GROUP_EXISTS');
  });

  it('takes the Instagram picture as the logo only when the admin confirms it (Phase 39)', async () => {
    const { default: GroupLogo } = await import('../src/models/GroupLogo.js');
    const d = (await draft().expect(200)).body.data;
    expect(d.meta.profile.picture).toContain('cdninstagram.com');
    const made = await request
      .post(`/api/v1/admin/group-drafts/${d._id}/create`)
      .set(as(admin))
      .send({ ...d.fields, description: 'Silent reading.', useLogo: true })
      .expect(200);
    expect(made.body.data.logo).toBe('attached');
    const g = await OrganizingGroup.findOne({ 'links.instagram': 'lodhireads' }).lean();
    expect(g.logoHash).not.toBe('');
    expect((await GroupLogo.findOne({ group: g._id }).lean()).source).toBe('instagram');
  });

  it('makes the group without a logo when the admin does not ask for one', async () => {
    const d = (await draft().expect(200)).body.data;
    const made = await request
      .post(`/api/v1/admin/group-drafts/${d._id}/create`)
      .set(as(admin))
      .send({ ...d.fields, description: 'Silent reading.' })
      .expect(200);
    expect(made.body.data.logo).toBe('none');
    expect(
      (await OrganizingGroup.findOne({ 'links.instagram': 'lodhireads' }).lean()).logoHash,
    ).toBe('');
  });

  it('explains private accounts and needs a connection', async () => {
    const res = await draft('nobody_private').expect(502);
    expect(res.body.message).toMatch(/personal or private/);
    await Setting.deleteMany({});
    expect((await draft().expect(409)).body.code).toBe('NOT_CONNECTED');
  });

  it('rejects, and is admin-only', async () => {
    const d = (await draft().expect(200)).body.data;
    await request
      .post(`/api/v1/admin/group-drafts/${d._id}/reject`)
      .set(as(admin))
      .send({ note: 'brand page' })
      .expect(200);
    const user = await User.create({
      role: 'user',
      googleSub: 'u1',
      email: 'u1@example.com',
      username: 'plain_user',
      avatarId: 'av01',
      ageConfirmedAt: new Date(),
    });
    await request.get('/api/v1/admin/group-drafts').set(as(user)).expect(403);
  });
});

describe('groups you might add', () => {
  it('lists handles tagged at least twice, counts a post once, skips groups and ignored ones', async () => {
    await OrganizingGroup.create({
      name: 'Misfits',
      slug: 'misfits',
      links: { instagram: 'misfits_gurgaon' },
    });
    const post = (postId, caption, handle = 'allthingsfun.in') => ({
      postId,
      caption,
      handle,
      permalink: `https://www.instagram.com/p/${postId}/`,
    });
    await recordMentions(post('ig:A', 'with @flowbrew and @misfits_gurgaon'));
    await recordMentions(post('ig:A', 'with @flowbrew')); // same post again: not counted twice
    let list = (
      await request.get('/api/v1/admin/group-drafts/suggestions').set(as(admin)).expect(200)
    ).body.data;
    expect(list).toEqual([]);
    await recordMentions(post('ig:B', 'back at @flowbrew', '_misfits_official'));
    await recordMentions(post('ig:C', 'thanks @oneoff'));
    list = (await request.get('/api/v1/admin/group-drafts/suggestions').set(as(admin)).expect(200))
      .body.data;
    expect(list.map((s) => [s.handle, s.count])).toEqual([['flowbrew', 2]]);
    expect(await HandleSuggestion.countDocuments({ handle: 'misfits_gurgaon' })).toBe(0);
    await request
      .post('/api/v1/admin/group-drafts/suggestions/flowbrew/ignore')
      .set(as(admin))
      .expect(200);
    list = (await request.get('/api/v1/admin/group-drafts/suggestions').set(as(admin)).expect(200))
      .body.data;
    expect(list).toEqual([]);
  });
});
