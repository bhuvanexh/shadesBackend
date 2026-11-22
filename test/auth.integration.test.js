import { describe, expect, it } from 'vitest';
import supertest from 'supertest';
import app from '../src/app.js';
import User from '../src/models/User.js';
import UserShade from '../src/models/UserShade.js';
import { MUMBAI_CELL, profile, SAKET_CELL, useTestDb } from './helpers.js';

useTestDb();
const request = supertest(app);
const bearer = (token) => ({ Authorization: `Bearer ${token}` });

const createGuest = async (overrides) => {
  const res = await request.post('/api/v1/auth/guest').send({ profile: profile(overrides) });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.data;
};

describe('POST /auth/guest', () => {
  it('creates a guest with the full profile and a long-lived token', async () => {
    const { user, token } = await createGuest();
    expect(token).toBeTruthy();
    expect(user).toMatchObject({
      role: 'guest',
      username: 'riya_reads',
      pronouns: 'she/her',
      avatarId: 'av05',
      hasGoogle: false,
      location: { h3Cell: SAKET_CELL, localityName: 'Saket' },
    });
    expect(user.ageConfirmedAt).toBeTruthy();
    expect(user.googleSub).toBeUndefined();
    const payload = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString());
    expect(payload.exp - payload.iat).toBe(365 * 24 * 60 * 60);
  });

  it('allows skipping location', async () => {
    const { user } = await createGuest({ h3Cell: null });
    expect(user.location).toBeUndefined();
  });

  it.each([
    [{ ageConfirmed: false }, 400],
    [{ avatarId: 'av99' }, 400],
    [{ username: 'admin' }, 409],
    [{ username: 'shit_99' }, 409],
    [{ pronouns: 'x'.repeat(30) }, 400],
    [{ h3Cell: MUMBAI_CELL }, 422],
  ])('rejects bad profile %o', async (overrides, status) => {
    const res = await request.post('/api/v1/auth/guest').send({ profile: profile(overrides) });
    expect(res.status).toBe(status);
    expect(await User.countDocuments()).toBe(0);
  });

  it('rejects coordinates anywhere in the payload', async () => {
    const res = await request
      .post('/api/v1/auth/guest')
      .send({ profile: { ...profile(), lat: 28.5, lng: 77.2 } });
    expect(res.status).toBe(400);
    expect(await User.countDocuments()).toBe(0);
  });

  it('rejects a taken username, case-insensitively', async () => {
    await createGuest();
    const res = await request
      .post('/api/v1/auth/guest')
      .send({ profile: profile({ username: 'Riya_Reads' }) });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('USERNAME_UNAVAILABLE');
  });

  it('limits guest creation to 10 per hour per IP', async () => {
    for (let i = 0; i < 10; i += 1) await createGuest({ username: `guest_${i}` });
    const res = await request
      .post('/api/v1/auth/guest')
      .send({ profile: profile({ username: 'guest_x' }) });
    expect(res.status).toBe(429);
  });
});

describe('POST /auth/google', () => {
  it('asks a new Google user for a profile, then creates them', async () => {
    const first = await request
      .post('/api/v1/auth/google')
      .send({ idToken: 'mock:g1:riya@example.com' });
    expect(first.status).toBe(200);
    expect(first.body.data).toEqual({ needsProfile: true });
    expect(await User.countDocuments()).toBe(0);

    const created = await request
      .post('/api/v1/auth/google')
      .send({ idToken: 'mock:g1:riya@example.com', profile: profile() });
    expect(created.status).toBe(201);
    expect(created.body.data.user).toMatchObject({
      role: 'user',
      hasGoogle: true,
      email: 'riya@example.com',
    });
    const payload = JSON.parse(
      Buffer.from(created.body.data.token.split('.')[1], 'base64url').toString(),
    );
    expect(payload.exp - payload.iat).toBe(30 * 24 * 60 * 60);
  });

  it('signs in an existing Google user without a profile', async () => {
    await request
      .post('/api/v1/auth/google')
      .send({ idToken: 'mock:g1:a@example.com', profile: profile() });
    const again = await request
      .post('/api/v1/auth/google')
      .send({ idToken: 'mock:g1:a@example.com' });
    expect(again.status).toBe(200);
    expect(again.body.data.user.username).toBe('riya_reads');
    expect(await User.countDocuments()).toBe(1);
  });

  it('rejects an invalid Google token', async () => {
    const res = await request.post('/api/v1/auth/google').send({ idToken: 'not-a-token' });
    expect(res.status).toBe(401);
  });
});

describe('POST /auth/upgrade', () => {
  it('links Google to the same guest and keeps username, avatar and location', async () => {
    const { user: guest, token } = await createGuest();
    await UserShade.create({ userId: guest._id, shade: 'music', data: {}, labelPool: ['Mitski'] });

    const res = await request
      .post('/api/v1/auth/upgrade')
      .set(bearer(token))
      .send({ idToken: 'mock:g2:riya@example.com' });
    expect(res.status).toBe(200);
    expect(res.body.data.switched).toBe(false);
    expect(res.body.data.user).toMatchObject({
      _id: guest._id,
      role: 'user',
      hasGoogle: true,
      username: guest.username,
      avatarId: guest.avatarId,
      location: { h3Cell: guest.location.h3Cell },
    });
    expect(await UserShade.countDocuments({ userId: guest._id })).toBe(1);
  });

  it('returns a conflict when that Google account already has a dot, then switches on confirm', async () => {
    await request
      .post('/api/v1/auth/google')
      .send({ idToken: 'mock:g3:kabir@example.com', profile: profile({ username: 'kabir' }) });
    const { user: guest, token } = await createGuest({ username: 'temp_guest' });

    const conflict = await request
      .post('/api/v1/auth/upgrade')
      .set(bearer(token))
      .send({ idToken: 'mock:g3:kabir@example.com' });
    expect(conflict.status).toBe(409);
    expect(conflict.body).toMatchObject({
      code: 'GOOGLE_ACCOUNT_EXISTS',
      details: { username: 'kabir' },
    });
    expect(await User.exists({ _id: guest._id })).toBeTruthy();

    const switched = await request
      .post('/api/v1/auth/upgrade')
      .set(bearer(token))
      .send({ idToken: 'mock:g3:kabir@example.com', confirmSwitch: true });
    expect(switched.status).toBe(200);
    expect(switched.body.data).toMatchObject({ switched: true, user: { username: 'kabir' } });
    expect(await User.exists({ _id: guest._id })).toBeNull();
  });

  it('refuses to upgrade an account that already has Google', async () => {
    const created = await request
      .post('/api/v1/auth/google')
      .send({ idToken: 'mock:g4:x@example.com', profile: profile() });
    const res = await request
      .post('/api/v1/auth/upgrade')
      .set(bearer(created.body.data.token))
      .send({ idToken: 'mock:g5:y@example.com' });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('ALREADY_GOOGLE');
  });
});

describe('dev login (development only)', () => {
  it('lists and signs in demo users only', async () => {
    const demo = await User.create({
      ...profile({ username: 'demo_person' }),
      h3Cell: undefined,
      role: 'user',
      isDemo: true,
      ageConfirmedAt: new Date(),
    });
    const { user: real } = await createGuest({ username: 'real_person' });

    const list = await request.get('/api/v1/auth/dev-users');
    expect(list.body.data.map((u) => u.username)).toEqual(['demo_person']);

    const ok = await request.post('/api/v1/auth/dev-login').send({ userId: String(demo._id) });
    expect(ok.status).toBe(200);
    expect(ok.body.data.user.username).toBe('demo_person');

    const denied = await request.post('/api/v1/auth/dev-login').send({ userId: real._id });
    expect(denied.status).toBe(404);
  });
});

describe('old password routes', () => {
  it.each(['/register', '/login', '/change-password'])('%s is gone', async (path) => {
    const res = await request.post(`/api/v1/auth${path}`).send({});
    expect(res.status).toBe(404);
  });
});
