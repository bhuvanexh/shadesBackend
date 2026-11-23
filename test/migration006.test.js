import { describe, expect, it } from 'vitest';
import mongoose from 'mongoose';
import EventType from '../src/models/EventType.js';
import EventGoing from '../src/models/EventGoing.js';
import Venue from '../src/models/Venue.js';
import migration006 from '../src/seed/migrations/006-v3-events.js';
import { useTestDb } from './helpers.js';

useTestDb();

describe('migration 006: events v3', () => {
  it('shades types, marks origin, moves interested lists, fills the venue library; idempotent', async () => {
    const db = mongoose.connection.db;
    const id = () => new mongoose.Types.ObjectId();
    await db.collection('eventtypes').insertMany(
      ['music', 'comedy', 'film-art', 'books', 'food', 'move', 'tech', 'walks'].map((slug) => ({
        name: slug,
        slug,
      })),
    );
    const [u1, u2, type] = [id(), id(), id()];
    const point = (lng, lat) => ({ type: 'Point', coordinates: [lng, lat] });
    await db.collection('events').insertMany([
      {
        title: 'Gig',
        type,
        status: 'published',
        // 20:00 UTC = 01:30 IST on the 25th: the going date is the IST date
        startsAt: new Date('2026-11-24T20:00:00Z'),
        endsAt: new Date('2026-11-24T22:00:00Z'),
        venueName: 'Depot48',
        area: 'Hauz Khas',
        location: point(77.1947, 28.5535),
        interested: [u1, u2],
      },
      {
        title: 'Another gig',
        type,
        status: 'cancelled',
        startsAt: new Date('2026-11-26T14:00:00Z'),
        endsAt: new Date('2026-11-26T16:00:00Z'),
        venueName: 'depot48 ', // same venue, slightly different spelling, 20 m away
        area: 'Hauz Khas',
        location: point(77.1949, 28.5535),
        interested: [],
      },
      {
        title: 'Elsewhere',
        type,
        status: 'published',
        startsAt: new Date('2026-11-27T14:00:00Z'),
        endsAt: new Date('2026-11-27T16:00:00Z'),
        venueName: 'Lodhi Garden',
        area: 'Lodhi',
        location: point(77.2197, 28.5931),
      },
    ]);

    await migration006();
    await migration006();

    const shades = Object.fromEntries(
      (await EventType.find().lean()).map((t) => [t.slug, t.shade]),
    );
    expect(shades).toEqual({
      music: 'music',
      comedy: 'other',
      'film-art': 'film',
      books: 'books',
      food: 'other',
      move: 'other',
      tech: 'other',
      walks: 'other',
    });
    const events = await db.collection('events').find().sort({ startsAt: 1 }).toArray();
    expect(events.map((e) => [e.origin, e.status, 'interested' in e])).toEqual([
      ['admin', 'published', false],
      ['admin', 'cancelled', false],
      ['admin', 'published', false],
    ]);
    const going = await EventGoing.find().lean();
    expect(going.map((g) => g.date)).toEqual(['2026-11-25', '2026-11-25']);
    expect(await Venue.countDocuments()).toBe(2);
    expect(String(events[0].venue)).toBe(String(events[1].venue));
    expect(String(events[2].venue)).not.toBe(String(events[0].venue));
  });
});
