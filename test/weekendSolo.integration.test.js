import { describe, expect, it } from 'vitest';
import supertest from 'supertest';
import app from '../src/app.js';
import Event from '../src/models/Event.js';
import EventType from '../src/models/EventType.js';
import EventSolo from '../src/models/EventSolo.js';
import { profile, useTestDb } from './helpers.js';

useTestDb();
const request = supertest(app);
const bearer = (token) => ({ Authorization: `Bearer ${token}` });

const guest = async (username) => {
  const res = await request.post('/api/v1/auth/guest').send({ profile: profile({ username }) });
  expect(res.status).toBe(201);
  return res.body.data;
};

describe('Phase 52: Discrete "Going Solo" soft lobbies', () => {
  it('hides counts from visitors, unlocks the crew only when >= 2 join, and cleans up on account delete', async () => {
    const a = await guest('solo_arjun');
    const b = await guest('solo_meera');
    const type = await EventType.create({
      name: 'Screening',
      slug: 'screening',
      emoji: '🎬',
      color: '#ff4f96',
      shade: 'film',
    });
    const starts = new Date(Date.now() + 4 * 3600_000);
    const ev = await Event.create({
      title: 'Chungking Express 35mm Screening',
      type: type._id,
      startsAt: starts,
      endsAt: new Date(starts.getTime() + 2 * 3600_000),
      venueName: 'India Habitat Centre',
      area: 'Lodhi Road',
      location: { type: 'Point', coordinates: [77.225, 28.589] },
      price: { kind: 'free' },
      status: 'published',
    });

    // Before anyone opts in: count is 0, unlocked is false, crew endpoint returns 403.
    const initial = await request.get(`/api/v1/events/${ev._id}`).set(bearer(a.token));
    expect(initial.body.data.solo).toEqual({ mine: false, count: 0, unlocked: false });
    await request.get(`/api/v1/events/${ev._id}/solo`).set(bearer(a.token)).expect(403);

    // First person opts in: count is 1, still locked until a 2nd person joins.
    const opt1 = await request.post(`/api/v1/events/${ev._id}/solo`).set(bearer(a.token));
    expect(opt1.status).toBe(200);
    expect(opt1.body.data).toEqual({ mine: true, count: 1, unlocked: false });
    await request.get(`/api/v1/events/${ev._id}/solo`).set(bearer(a.token)).expect(403);

    // Anonymous visitors NEVER see solo counts (Phase 23 privacy rule).
    const anon = await request.get(`/api/v1/events/${ev._id}`);
    expect(anon.body.data.solo).toEqual({ mine: false, count: 0, unlocked: false });

    // Second person sees "1 open to company" before tapping, then taps and unlocks the table!
    const bBefore = await request.get(`/api/v1/events/${ev._id}`).set(bearer(b.token));
    expect(bBefore.body.data.solo).toEqual({ mine: false, count: 1, unlocked: false });

    const opt2 = await request.post(`/api/v1/events/${ev._id}/solo`).set(bearer(b.token));
    expect(opt2.body.data).toEqual({ mine: true, count: 2, unlocked: true });

    const crew = await request.get(`/api/v1/events/${ev._id}/solo`).set(bearer(a.token));
    expect(crew.status).toBe(200);
    expect(crew.body.data.map((u) => u.username)).toEqual(['solo_arjun', 'solo_meera']);

    // Account deletion cleans up EventSolo rows.
    await request.delete('/api/v1/users/me').set(bearer(b.token)).expect(200);
    expect(await EventSolo.countDocuments({ userId: b.user._id })).toBe(0);
  });
});
