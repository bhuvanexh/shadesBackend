import { beforeEach, describe, expect, it, vi } from 'vitest';
import supertest from 'supertest';
import { SAKET_CELL, profile, useTestDb } from './helpers.js';

const flags = vi.hoisted(() => ({ nightRadio: true }));
vi.mock('../src/config/features.js', async (importOriginal) => {
  const real = await importOriginal();
  return { ...real, isFeatureEnabled: (f) => (f in flags ? flags[f] : real.isFeatureEnabled(f)) };
});

const { default: app } = await import('../src/app.js');
const { default: CatalogItem } = await import('../src/models/CatalogItem.js');
const { default: UserShade } = await import('../src/models/UserShade.js');

useTestDb();
const request = supertest(app);
const bearer = (token) => ({ Authorization: `Bearer ${token}` });

beforeEach(() => {
  flags.nightRadio = true;
});

describe('Phase 51: GET /people/radio (Delhi Night Radio)', () => {
  it('is not there while the nightRadio flag is off (Phase 55)', async () => {
    flags.nightRadio = false;
    expect((await request.get('/api/v1/people/radio')).status).toBe(404);
  });

  it('hides usernames and coordinates from anonymous visitors while serving unblocked broadcasts to accounts', async () => {
    const hostRes = await request
      .post('/api/v1/auth/guest')
      .send({ profile: profile({ username: 'radio_saket', h3Cell: SAKET_CELL }) });
    const listenerRes = await request
      .post('/api/v1/auth/guest')
      .send({ profile: profile({ username: 'night_listener', h3Cell: SAKET_CELL }) });

    const song = await CatalogItem.create({
      kind: 'song',
      provider: 'itunes',
      providerId: '900100',
      key: 'itunes:song:900100',
      title: 'Memory Box',
      subtitle: 'Peter Cat Recording Co. · 2019',
      verified: true,
    });
    await UserShade.create({
      userId: hostRes.body.data.user._id,
      shade: 'music',
      itemIds: [song._id],
      lists: { songs: [{ itemId: song._id, rank: 1 }] },
    });

    // Visitor: count only, zero usernames or positions leaked.
    const anon = await request.get('/api/v1/people/radio');
    expect(anon.status).toBe(200);
    expect(anon.body.data).toEqual({
      authed: false,
      roomBroadcasts: 1,
      tracks: [],
    });

    // Signed-in listener: sees the room broadcast with locality & jittered cell position (no h3Cell).
    const authed = await request
      .get('/api/v1/people/radio')
      .set(bearer(listenerRes.body.data.token));
    expect(authed.status).toBe(200);
    expect(authed.body.data.authed).toBe(true);
    expect(authed.body.data.tracks).toHaveLength(1);
    expect(authed.body.data.tracks[0]).toMatchObject({
      title: 'Memory Box',
      username: 'radio_saket',
      locality: 'Saket',
    });
    expect(Array.isArray(authed.body.data.tracks[0].pos)).toBe(true);
    expect(JSON.stringify(authed.body)).not.toMatch(/h3Cell/);
  });
});
