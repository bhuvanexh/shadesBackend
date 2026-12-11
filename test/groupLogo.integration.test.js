import { describe, expect, it } from 'vitest';
import supertest from 'supertest';
import app from '../src/app.js';
import User from '../src/models/User.js';
import OrganizingGroup from '../src/models/OrganizingGroup.js';
import GroupLogo from '../src/models/GroupLogo.js';
import Event from '../src/models/Event.js';
import EventType from '../src/models/EventType.js';
import { attachRemoteLogo, LOGO_MAX_BYTES } from '../src/services/groups/groupLogo.js';
import { signToken } from '../src/utils/jwt.js';
import { SAKET_CELL, useTestDb } from './helpers.js';

// Group logos (Phase 39): stored in the database, set by admins, read by everyone.
useTestDb();
const request = supertest(app);
const as = (u) => ({ Authorization: `Bearer ${signToken({ id: String(u._id) })}` });

const PNG = Buffer.concat([Buffer.from([0x89]), Buffer.from('PNG\r\n\x1a\n'), Buffer.alloc(64, 7)]);
const dataUrl = (buf, type = 'image/png') => `data:${type};base64,${buf.toString('base64')}`;

let n = 0;
const person = (over = {}) => {
  n += 1;
  return User.create({
    role: 'user',
    googleSub: `gl-${n}`,
    email: `gl${n}@example.com`,
    username: `logoer_${n}`,
    avatarId: 'av03',
    ageConfirmedAt: new Date(),
    location: { h3Cell: SAKET_CELL, localityName: 'Saket' },
    ...over,
  });
};
const group = (over = {}) =>
  OrganizingGroup.create({ name: 'Sur Collective', slug: 'sur-collective', emoji: '🎷', ...over });

describe('PUT /groups/admin/:id/logo', () => {
  it('stores the image, shows its hash on the group, and serves it publicly with a long cache', async () => {
    const admin = await person({ role: 'admin' });
    const g = await group();
    const put = await request
      .put(`/api/v1/groups/admin/${g._id}/logo`)
      .set(as(admin))
      .send({ image: dataUrl(PNG) })
      .expect(200);
    const hash = put.body.data.logoHash;
    expect(hash).toMatch(/^[a-f0-9]{16}$/);

    // The public group page and list carry the hash.
    const page = await request.get('/api/v1/groups/sur-collective').expect(200);
    expect(page.body.data.group.logoHash).toBe(hash);
    const list = await request.get('/api/v1/groups').expect(200);
    expect(list.body.data[0].logoHash).toBe(hash);

    // The file: no account needed; typed from the stored bytes; cached for a year; 304 on a repeat.
    const file = await request.get('/api/v1/groups/sur-collective/logo').expect(200);
    expect(file.headers['content-type']).toBe('image/png');
    expect(file.headers['cache-control']).toContain('immutable');
    expect(file.headers['content-security-policy']).toContain('sandbox');
    expect(Buffer.compare(file.body, PNG)).toBe(0);
    await request
      .get('/api/v1/groups/sur-collective/logo')
      .set('If-None-Match', file.headers.etag)
      .expect(304);
  });

  it('is admin-only, and refuses SVG, scripts, junk and big files', async () => {
    const admin = await person({ role: 'admin' });
    const user = await person();
    const g = await group();
    const put = (who, image) =>
      request.put(`/api/v1/groups/admin/${g._id}/logo`).set(as(who)).send({ image });
    await request
      .put(`/api/v1/groups/admin/${g._id}/logo`)
      .send({ image: dataUrl(PNG) })
      .expect(401);
    await put(user, dataUrl(PNG)).expect(403);
    const svg = Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
    );
    expect((await put(admin, dataUrl(svg, 'image/png')).expect(400)).body.code).toBe('LOGO_FORMAT');
    expect((await put(admin, dataUrl(Buffer.from('<html></html>'))).expect(400)).body.code).toBe(
      'LOGO_FORMAT',
    );
    const big = Buffer.concat([PNG, Buffer.alloc(LOGO_MAX_BYTES, 1)]);
    // Over the logo limit but under the request limit: the service says so.
    expect(big.length).toBeGreaterThan(LOGO_MAX_BYTES);
    expect((await put(admin, dataUrl(big)).expect(413)).body.code).toBe('LOGO_TOO_BIG');
    expect(await GroupLogo.countDocuments()).toBe(0);
  });

  it('replacing the logo changes the hash; removing it clears the file and the hash', async () => {
    const admin = await person({ role: 'admin' });
    const g = await group();
    const first = (
      await request
        .put(`/api/v1/groups/admin/${g._id}/logo`)
        .set(as(admin))
        .send({ image: dataUrl(PNG) })
    ).body.data.logoHash;
    const other = Buffer.concat([PNG, Buffer.from('more')]);
    const second = (
      await request
        .put(`/api/v1/groups/admin/${g._id}/logo`)
        .set(as(admin))
        .send({ image: dataUrl(other) })
    ).body.data.logoHash;
    expect(second).not.toBe(first);
    expect(await GroupLogo.countDocuments()).toBe(1);

    await request.delete(`/api/v1/groups/admin/${g._id}/logo`).set(as(admin)).expect(200);
    expect((await OrganizingGroup.findById(g._id).lean()).logoHash).toBe('');
    await request.get('/api/v1/groups/sur-collective/logo').expect(404);
  });

  it('is not served for a hidden group', async () => {
    const admin = await person({ role: 'admin' });
    const g = await group();
    await request
      .put(`/api/v1/groups/admin/${g._id}/logo`)
      .set(as(admin))
      .send({ image: dataUrl(PNG) });
    await request.patch(`/api/v1/groups/admin/${g._id}`).set(as(admin)).send({ status: 'hidden' });
    await request.get('/api/v1/groups/sur-collective/logo').expect(404);
  });
});

describe('the logo on an event’s group summary', () => {
  it('carries the hash, so event cards and rows can show it', async () => {
    const admin = await person({ role: 'admin' });
    const g = await group();
    await request
      .put(`/api/v1/groups/admin/${g._id}/logo`)
      .set(as(admin))
      .send({ image: dataUrl(PNG) });
    const type = await EventType.create({ name: 'Music', slug: 'music', shade: 'music' });
    const start = new Date(Date.now() + 2 * 3600_000);
    const ev = await Event.create({
      title: 'Jazz',
      type: type._id,
      group: g._id,
      startsAt: start,
      endsAt: new Date(start.getTime() + 3 * 3600_000),
      venueName: 'Depot48',
      area: 'Hauz Khas',
      location: { type: 'Point', coordinates: [77.1947, 28.5535] },
    });
    const res = await request.get(`/api/v1/events/${ev._id}`).expect(200);
    expect(res.body.data.group).toMatchObject({
      slug: 'sur-collective',
      logoHash: expect.any(String),
    });
    expect(res.body.data.group.logoHash).not.toBe('');
  });
});

describe('attachRemoteLogo (the AI group draft’s Instagram picture)', () => {
  const fetchOf =
    (buf, ok = true) =>
    async () => ({
      ok,
      status: ok ? 200 : 404,
      arrayBuffer: async () => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength),
    });
  const url = 'https://scontent-bom1-1.cdninstagram.com/v/t51/pic.png';

  it('stores a real picture from Instagram’s CDN', async () => {
    const g = await group();
    expect(await attachRemoteLogo(g._id, url, { fetchImpl: fetchOf(PNG) })).toBe('attached');
    expect((await GroupLogo.findOne({ group: g._id }).lean()).source).toBe('instagram');
    expect((await OrganizingGroup.findById(g._id).lean()).logoHash).not.toBe('');
  });

  it('never fetches other hosts, and skips anything that is not a small real image', async () => {
    const g = await group();
    let called = 0;
    const spy = async (...a) => (called++, fetchOf(PNG)(...a));
    expect(
      await attachRemoteLogo(g._id, 'https://evil.example.com/pic.png', { fetchImpl: spy }),
    ).toBe('unavailable');
    expect(
      await attachRemoteLogo(g._id, 'http://scontent.cdninstagram.com/pic.png', { fetchImpl: spy }),
    ).toBe('unavailable');
    expect(called).toBe(0);
    expect(
      await attachRemoteLogo(g._id, url, { fetchImpl: fetchOf(Buffer.from('<svg/>'.repeat(5))) }),
    ).toBe('unavailable');
    expect(await attachRemoteLogo(g._id, url, { fetchImpl: fetchOf(PNG, false) })).toBe(
      'unavailable',
    );
    expect(await attachRemoteLogo(g._id, '', { fetchImpl: spy })).toBe('unavailable');
    expect(await GroupLogo.countDocuments()).toBe(0);
  });
});
