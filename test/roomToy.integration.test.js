import { describe, expect, it } from 'vitest';
import supertest from 'supertest';
import app from '../src/app.js';
import RoomNote from '../src/models/RoomNote.js';
import { profile, useTestDb } from './helpers.js';

useTestDb();
const request = supertest(app);
const bearer = (token) => ({ Authorization: `Bearer ${token}` });

const createGuest = async (overrides = {}) => {
  const res = await request.post('/api/v1/auth/guest').send({ profile: profile(overrides) });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.data;
};

describe('Phase 50: Room skins & corkboard sticky notes', () => {
  it('updates roomSkin and exposes it on public profile previews', async () => {
    const host = await createGuest({ username: 'wong_kar_wai' });
    const patch = await request
      .patch('/api/v1/users/me')
      .set(bearer(host.token))
      .send({ roomSkin: 'rain' });
    expect(patch.status).toBe(200);
    expect(patch.body.data.roomSkin).toBe('rain');

    const bad = await request
      .patch('/api/v1/users/me')
      .set(bearer(host.token))
      .send({ roomSkin: 'cyberpunk9999' });
    expect(bad.status).toBe(400);

    const pub = await request.get('/api/v1/users/wong_kar_wai');
    expect(pub.status).toBe(200);
    expect(pub.body.data.roomSkin).toBe('rain');
    expect(pub.body.data.roomPreview).toEqual({
      nowPlaying: null,
      film: null,
      book: null,
    });
  });

  it('lets anonymous visitors drop sticky notes as pending and the owner approve or delete them', async () => {
    const host = await createGuest({ username: 'barsati_host' });

    // Profanity / phone numbers are blocked on sticky notes.
    const phone = await request
      .post('/api/v1/users/barsati_host/notes')
      .set('x-device-id', 'visitor-phone-1')
      .send({ text: 'call me 9876543210', color: 'pink' });
    expect(phone.status).toBe(400);

    // Anonymous visitor drops a clean note -> pending.
    const created = await request
      .post('/api/v1/users/barsati_host/notes')
      .set('x-device-id', 'visitor-phone-1')
      .send({ text: 'elite film wall ngl', authorName: 'from ig', color: 'pink' });
    expect(created.status).toBe(201);
    expect(created.body.data).toMatchObject({
      text: 'elite film wall ngl',
      authorName: 'from ig',
      color: 'pink',
      status: 'pending',
    });

    // Nobody can sign as someone else: a typed "@name" loses its @.
    const faked = await request
      .post('/api/v1/users/barsati_host/notes')
      .set('x-device-id', 'visitor-phone-2')
      .send({ text: 'hi from me', authorName: '@barsati_host' });
    expect(faked.body.data.authorName).toBe('barsati_host');
    await RoomNote.deleteOne({ _id: faked.body.data.id });

    // Public visitors cannot see unapproved notes yet.
    const beforeApprove = await request.get('/api/v1/users/barsati_host/notes');
    expect(beforeApprove.status).toBe(200);
    expect(beforeApprove.body.data.approved).toEqual([]);
    expect(beforeApprove.body.data.pending).toBeUndefined();

    // Owner sees pending notes.
    const ownerView = await request.get('/api/v1/users/barsati_host/notes').set(bearer(host.token));
    expect(ownerView.body.data.pending).toHaveLength(1);
    const noteId = ownerView.body.data.pending[0].id;

    // Owner approves the note -> now visible to everyone!
    const approved = await request
      .patch(`/api/v1/users/me/notes/${noteId}/approve`)
      .set(bearer(host.token));
    expect(approved.status).toBe(200);
    expect(approved.body.data.status).toBe('approved');

    const afterApprove = await request.get('/api/v1/users/barsati_host/notes');
    expect(afterApprove.body.data.approved).toHaveLength(1);
    expect(afterApprove.body.data.approved[0].text).toBe('elite film wall ngl');

    // Owner deletes the note.
    const del = await request.delete(`/api/v1/users/me/notes/${noteId}`).set(bearer(host.token));
    expect(del.status).toBe(200);
    expect(await RoomNote.countDocuments({ hostId: host.user._id })).toBe(0);
  });

  it('cleans up sticky notes when the account is deleted', async () => {
    const host = await createGuest({ username: 'temp_room' });
    await request
      .post('/api/v1/users/temp_room/notes')
      .set(bearer(host.token))
      .send({ text: 'my own reminder note', color: 'yellow' })
      .expect(201);
    expect(await RoomNote.countDocuments({ hostId: host.user._id })).toBe(1);

    await request.delete('/api/v1/users/me').set(bearer(host.token)).expect(200);
    expect(await RoomNote.countDocuments({ hostId: host.user._id })).toBe(0);
  });
});
