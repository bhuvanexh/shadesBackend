import { describe, expect, it } from 'vitest';
import supertest from 'supertest';
import app from '../src/app.js';
import CatalogItem from '../src/models/CatalogItem.js';
import UserShade from '../src/models/UserShade.js';
import { SAKET_CELL, profile, useTestDb } from './helpers.js';

useTestDb();
const request = supertest(app);
const bearer = (token) => ({ Authorization: `Bearer ${token}` });

describe('Phase 51: GET /people/radio (Delhi Night Radio)', () => {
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
