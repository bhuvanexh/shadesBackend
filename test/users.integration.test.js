import { describe, expect, it } from 'vitest';
import supertest from 'supertest';
import app from '../src/app.js';
import User from '../src/models/User.js';
import UserShade from '../src/models/UserShade.js';
import Event from '../src/models/Event.js';
import EventGoing from '../src/models/EventGoing.js';
import { MUMBAI_CELL, profile, SAKET_CELL, useTestDb } from './helpers.js';

useTestDb();
const request = supertest(app);
const bearer = (token) => ({ Authorization: `Bearer ${token}` });

const guest = async (overrides) => {
  const res = await request.post('/api/v1/auth/guest').send({ profile: profile(overrides) });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.data;
};

describe('GET /users/username-available', () => {
  it('works without an account and explains why a name is unavailable', async () => {
    await guest();
    const taken = await request.get('/api/v1/users/username-available?u=Riya_Reads');
    expect(taken.body.data).toMatchObject({ available: false, username: 'riya_reads' });
    const free = await request.get('/api/v1/users/username-available?u=kabir.films');
    expect(free.body.data).toEqual({ available: true, username: 'kabir.films' });
    const bad = await request.get('/api/v1/users/username-available?u=ab');
    expect(bad.body.data.available).toBe(false);
    expect(bad.body.data.reason).toMatch(/3–20/);
  });
});

describe('PUT /users/me/location', () => {
  it('accepts only a resolution-7 cell inside NCR', async () => {
    const { token } = await guest({ h3Cell: null });

    const coords = await request
      .put('/api/v1/users/me/location')
      .set(bearer(token))
      .send({ h3Cell: SAKET_CELL, lat: 28.52, lng: 77.2 });
    expect(coords.status).toBe(400);

    const onlyCoords = await request
      .put('/api/v1/users/me/location')
      .set(bearer(token))
      .send({ lat: 28.52, lng: 77.2 });
    expect(onlyCoords.status).toBe(400);

    const outside = await request
      .put('/api/v1/users/me/location')
      .set(bearer(token))
      .send({ h3Cell: MUMBAI_CELL });
    expect(outside.status).toBe(422);
    expect(outside.body.code).toBe('OUTSIDE_NCR');

    const ok = await request
      .put('/api/v1/users/me/location')
      .set(bearer(token))
      .send({ h3Cell: SAKET_CELL });
    expect(ok.status).toBe(200);
    expect(ok.body.data.location).toMatchObject({ h3Cell: SAKET_CELL, localityName: 'Saket' });

    const stored = await User.findById(ok.body.data._id).lean();
    expect(JSON.stringify(stored)).not.toMatch(/"lat"|"lng"|coordinates/);
  });

  it('can remove the location', async () => {
    const { token } = await guest();
    const res = await request.delete('/api/v1/users/me/location').set(bearer(token));
    expect(res.status).toBe(200);
    expect(res.body.data.location).toBeUndefined();
  });
});

describe('PATCH /users/me', () => {
  it('updates pronouns, avatar and socials', async () => {
    const { token } = await guest();
    const res = await request
      .patch('/api/v1/users/me')
      .set(bearer(token))
      .send({
        pronouns: '',
        avatarId: 'av12',
        socials: { instagram: '@riya.reads', spotify: 'https://open.spotify.com/user/riya' },
      });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      pronouns: null,
      avatarId: 'av12',
      socials: { instagram: 'riya.reads', spotify: 'https://open.spotify.com/user/riya' },
    });
  });

  it('rejects invalid socials with per-field errors', async () => {
    const { token } = await guest();
    const res = await request
      .patch('/api/v1/users/me')
      .set(bearer(token))
      .send({ socials: { spotify: 'https://example.com/x' } });
    expect(res.status).toBe(400);
    expect(res.body.details.fields).toHaveProperty('spotify');
  });

  it('allows one username change per 30 days', async () => {
    const { token } = await guest();
    const first = await request
      .patch('/api/v1/users/me')
      .set(bearer(token))
      .send({ username: 'riya.films' });
    expect(first.status).toBe(200);
    expect(first.body.data.username).toBe('riya.films');

    const second = await request
      .patch('/api/v1/users/me')
      .set(bearer(token))
      .send({ username: 'riya.books' });
    expect(second.status).toBe(429);
    expect(second.body.code).toBe('USERNAME_COOLDOWN');

    // Setting the same name again is not a change.
    const same = await request
      .patch('/api/v1/users/me')
      .set(bearer(token))
      .send({ username: 'riya.films' });
    expect(same.status).toBe(200);
  });
});

describe('GET /users/me and profiles', () => {
  it('returns email only to the user themselves', async () => {
    const owner = await request
      .post('/api/v1/auth/google')
      .send({ idToken: 'mock:g1:riya@example.com', profile: profile() });
    const viewer = await guest({ username: 'kabir' });

    const me = await request.get('/api/v1/users/me').set(bearer(owner.body.data.token));
    expect(me.body.data.email).toBe('riya@example.com');

    const theirs = await request.get('/api/v1/users/riya_reads').set(bearer(viewer.token));
    expect(theirs.status).toBe(200);
    expect(JSON.stringify(theirs.body)).not.toMatch(/riya@example\.com|googleSub|h3Cell/);
    expect(theirs.body.data.socials).toBeUndefined();
    expect(theirs.body.data.localityName).toBe('Saket');
  });
});

describe('DELETE /users/me', () => {
  it('removes the user and what they own', async () => {
    const { user, token } = await guest();
    await UserShade.create({ userId: user._id, shade: 'music', data: {}, labelPool: [] });
    const event = await Event.create({
      title: 'Gig',
      type: user._id,
      startsAt: new Date(),
      endsAt: new Date(Date.now() + 3_600_000),
      venueName: 'Venue',
      area: 'Saket',
      location: { type: 'Point', coordinates: [77.2, 28.5] },
      createdBy: user._id,
    });
    await EventGoing.create({ eventId: event._id, userId: user._id, date: '2026-11-24' });
    // A pending submission of theirs goes; an approved one stays on the calendar, unlinked.
    const fields = {
      type: user._id,
      startsAt: new Date(),
      endsAt: new Date(Date.now() + 3_600_000),
      venueName: 'Venue',
      area: 'Saket',
      location: { type: 'Point', coordinates: [77.2, 28.5] },
      origin: 'submission',
      submittedBy: user._id,
    };
    const draft = await Event.create({ ...fields, title: 'Pending', status: 'draft' });
    const approved = await Event.create({ ...fields, title: 'Approved', status: 'published' });

    const res = await request.delete('/api/v1/users/me').set(bearer(token));
    expect(res.status).toBe(200);
    expect(await User.exists({ _id: user._id })).toBeNull();
    expect(await UserShade.countDocuments({ userId: user._id })).toBe(0);
    expect(await EventGoing.countDocuments({ userId: user._id })).toBe(0);
    expect(await Event.exists({ _id: event._id })).toBeTruthy();
    expect(await Event.exists({ _id: draft._id })).toBeNull();
    expect((await Event.findById(approved._id)).submittedBy).toBeNull();

    const after = await request.get('/api/v1/users/me').set(bearer(token));
    expect(after.status).toBe(401);
  });
});

describe('activity tracking', () => {
  it('stamps lastActiveAt on authenticated requests, at most every 10 minutes', async () => {
    const { user, token } = await guest();
    const old = new Date(Date.now() - 60 * 60 * 1000);
    await User.updateOne({ _id: user._id }, { lastActiveAt: old });

    await request.get('/api/v1/users/me').set(bearer(token));
    await new Promise((r) => setTimeout(r, 50));
    const stamped = (await User.findById(user._id)).lastActiveAt;
    expect(stamped.getTime()).toBeGreaterThan(old.getTime());

    await request.get('/api/v1/users/me').set(bearer(token));
    await new Promise((r) => setTimeout(r, 50));
    expect((await User.findById(user._id)).lastActiveAt.getTime()).toBe(stamped.getTime());
  });
});
