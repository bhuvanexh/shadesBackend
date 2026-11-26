import { createHash } from 'node:crypto';
import mongoose from 'mongoose';
import { addDays, dayKey, istMidnight, windowFor } from '../events/time.js';

// Local demo events (development only, spec §18 rule 7). Shared by `npm run seed:demo` and the
// dev-only refresh that `npm run dev:local` runs on start, so the demo always has plans for
// Today, Tomorrow and This weekend. Fictional gatherings at plausible map positions.

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** Stable ids, the same as the seed has always used. */
export const demoId = (key) =>
  new mongoose.Types.ObjectId(
    createHash('sha256')
      .update('shades-local-demo-v1:' + key)
      .digest('hex')
      .slice(0, 24),
  );
export const DEMO_ADMIN_ID = demoId('admin');

export const DEMO_TYPES = [
  ['Music', 'music', '🎸', '#8b6bff'],
  ['Comedy', 'comedy', '🎤', '#ff7a3d'],
  ['Film & Art', 'film-art', '🎨', '#ff4fa3'],
  ['Books', 'books', '📚', '#1fc7b0'],
  ['Food', 'food', '🍜', '#ffcf1f'],
  ['Move', 'move', '🏃', '#2fcf6a'],
  ['Tech', 'tech', '💻', '#2fa8ff'],
  ['Walks', 'walks', '🏛️', '#e0a060'],
];

// [title, type slug, area, lng, lat, IST weekdays (0 = Sun), start hour, end hour]
// Every weekday has at least two series.
export const DEMO_SERIES = [
  ['Demo Jazz Tuesdays & Saturdays', 'music', 'Hauz Khas', 77.1947, 28.5535, [2, 6], 20, 22.5],
  ['Demo Sunday Heritage Walk', 'walks', 'Mehrauli', 77.1855, 28.5183, [0], 7, 9],
  ['Demo Weekday Book Club', 'books', 'Khan Market', 77.2273, 28.6003, [1, 3, 5], 18.5, 20],
  ['Demo Late Film Club', 'film-art', 'Lodhi', 77.2253, 28.5893, [4, 6], 21, 23.5],
  ['Demo Monday Comedy Night', 'comedy', 'Saket', 77.2152, 28.5283, [1], 20, 22],
  ['Demo Wednesday Builders', 'tech', 'Nehru Place', 77.2518, 28.5487, [3], 19, 21],
  ['Demo Thursday Food Walk', 'food', 'Chandni Chowk', 77.2303, 28.6562, [4], 18, 20],
  ['Demo Friday Indie Night', 'music', 'Connaught Place', 77.2195, 28.6318, [5], 21, 23],
  ['Demo Sunday Park Run', 'move', 'Lodhi Garden', 77.2197, 28.5933, [0], 6.5, 8],
  ['Demo Saturday Sketch Club', 'film-art', 'Lodhi Colony', 77.2232, 28.5835, [6], 11, 13],
  ['Demo Tuesday Side Projects', 'tech', 'Sector 16', 77.3142, 28.5801, [2], 19, 21],
];

// [title, type slug, area, lng, lat, price in ₹ (0 = free)] — three per type.
export const DEMO_PLANS = [
  ['Rooftop Jam', 'music', 'Hauz Khas', 77.1945, 28.553, 350],
  ['Indie Unplugged', 'music', 'Hauz Khas', 77.1945, 28.553, 250], // same venue as Rooftop Jam
  ['Jazz & Chai', 'music', 'Cyber Hub', 77.088, 28.495, 0],
  ['Open Mic Club', 'comedy', 'Saket', 77.215, 28.528, 199],
  ['Laugh Local', 'comedy', 'Sector 18', 77.326, 28.57, 299],
  ['First-Timers Mic', 'comedy', 'Dwarka', 77.06, 28.592, 0],
  ['Sketch & Sip', 'film-art', 'Lodhi Colony', 77.223, 28.583, 499],
  ['Short Film Club', 'film-art', 'Mandi House', 77.233, 28.626, 0],
  ['Clay Play', 'film-art', 'Sushant Lok', 77.079, 28.461, 650],
  ['Quiet Book Club', 'books', 'Khan Market', 77.227, 28.6, 0],
  ['Poetry Corner', 'books', 'Kamla Nagar', 77.202, 28.681, 100],
  ['Swap a Story', 'books', 'Sector 62', 77.365, 28.62, 0],
  ['Street Food Hop', 'food', 'Chandni Chowk', 77.23, 28.655, 300],
  ['Sunday Supper', 'food', 'Greater Kailash', 77.243, 28.549, 800],
  ['Chai & New Faces', 'food', 'Sector 29', 77.067, 28.468, 0],
  ['Park Run Crew', 'move', 'Lodhi Garden', 77.219, 28.593, 0],
  ['Badminton Buddies', 'move', 'Mayur Vihar', 77.303, 28.606, 200],
  ['Stretch Together', 'move', 'Sector 50', 77.362, 28.57, 0],
  ['Build & Brew', 'tech', 'Nehru Place', 77.252, 28.548, 0],
  ['Design Hangout', 'tech', 'Golf Course Road', 77.098, 28.448, 150],
  ['Side Project Club', 'tech', 'Sector 16', 77.314, 28.58, 0],
  ['Heritage Stroll', 'walks', 'Mehrauli', 77.185, 28.521, 200],
  ['Photo Walk', 'walks', 'India Gate', 77.2295, 28.6129, 0],
  ['Birdsong Trail', 'walks', 'Okhla', 77.309, 28.552, 0],
];

// Organising groups (Phase 11): [slug, name, emoji, colour, what they do, instagram].
export const DEMO_GROUPS = [
  [
    'sur-collective',
    'Sur Collective',
    '🎷',
    '#ffb547',
    'Jazz, indie and open jams around South Delhi.',
    'sur.collective',
  ],
  [
    'laugh-local',
    'Laugh Local',
    '🎤',
    '#ff4f96',
    'Open mics for first-timers and regulars.',
    'laughlocal.delhi',
  ],
  [
    'pages-and-chai',
    'Pages & Chai',
    '📚',
    '#3de8ff',
    'Slow book clubs, poetry and story swaps.',
    'pagesandchai',
  ],
  [
    'delhi-run-crew',
    'Delhi Run Crew',
    '🏃',
    '#7ee787',
    'Easy runs and games, all paces welcome.',
    'delhiruncrew',
  ],
  [
    'old-delhi-walkers',
    'Old Delhi Walkers',
    '🚶',
    '#f0c48c',
    'Heritage, food and photo walks.',
    'olddelhiwalkers',
  ],
  [
    'frame-by-frame',
    'Frame by Frame',
    '🎞️',
    '#c9a1ff',
    'Film clubs and sketch sessions.',
    'framebyframe.ncr',
  ],
  [
    'builders-ncr',
    'Builders NCR',
    '🛠️',
    '#9ea7b6',
    'Side projects, design and tech hangouts.',
    'builders.ncr',
  ],
];
// Which group hosts which demo event (by title); the rest have no group.
const GROUP_OF = {
  'Demo Jazz Tuesdays & Saturdays': 'sur-collective',
  'Demo Friday Indie Night': 'sur-collective',
  'Rooftop Jam': 'sur-collective',
  'Indie Unplugged': 'sur-collective',
  'Jazz & Chai': 'sur-collective',
  'Demo Monday Comedy Night': 'laugh-local',
  'Open Mic Club': 'laugh-local',
  'Laugh Local': 'laugh-local',
  'First-Timers Mic': 'laugh-local',
  'Demo Weekday Book Club': 'pages-and-chai',
  'Quiet Book Club': 'pages-and-chai',
  'Poetry Corner': 'pages-and-chai',
  'Swap a Story': 'pages-and-chai',
  'Demo Sunday Park Run': 'delhi-run-crew',
  'Park Run Crew': 'delhi-run-crew',
  'Badminton Buddies': 'delhi-run-crew',
  'Demo Sunday Heritage Walk': 'old-delhi-walkers',
  'Demo Thursday Food Walk': 'old-delhi-walkers',
  'Heritage Stroll': 'old-delhi-walkers',
  'Street Food Hop': 'old-delhi-walkers',
  'Photo Walk': 'old-delhi-walkers',
  'Demo Late Film Club': 'frame-by-frame',
  'Demo Saturday Sketch Club': 'frame-by-frame',
  'Sketch & Sip': 'frame-by-frame',
  'Short Film Club': 'frame-by-frame',
  'Demo Wednesday Builders': 'builders-ncr',
  'Demo Tuesday Side Projects': 'builders-ncr',
  'Build & Brew': 'builders-ncr',
  'Design Hangout': 'builders-ncr',
};

/** Upsert the demo groups → Map(slug → _id). Development only (callers check). */
export const writeDemoGroups = async (Group) => {
  const ids = new Map();
  for (const [slug, name, emoji, color, about, instagram] of DEMO_GROUPS) {
    const _id = demoId('group-' + slug);
    await Group.findOneAndUpdate(
      { _id },
      {
        $set: {
          slug,
          name,
          emoji,
          color,
          description: about + ' Demo group: fictional, for exploring Shades.',
          links: { instagram, whatsapp: '', website: '' },
          status: 'active',
          createdBy: DEMO_ADMIN_ID,
        },
      },
      { upsert: true, runValidators: true },
    );
    ids.set(slug, _id);
  }
  return ids;
};
const groupFor = (title, groupIds) => (groupIds && groupIds.get(GROUP_OF[title])) || null;

/**
 * Pure: dates for the one-off demo plans around `now`. Of each type's three plans, one is on
 * now, one later today, and one on a later day (alternately tomorrow and the weekend, or the day
 * after tomorrow when there's no later weekend day). → [{ index, startsAt, endsAt }]
 */
export const planDemoDates = (now = new Date()) => {
  const t = now.getTime();
  const today = dayKey(now);
  const midnight = istMidnight(today).getTime();
  const dayEnd = midnight + DAY - 1;
  const remaining = Math.max(dayEnd - t, 30 * 60_000);
  const tomorrow = addDays(today, 1);
  const weekend = windowFor('weekend', now).days.filter((d) => d > tomorrow);
  const later = weekend.length ? weekend : [addDays(today, 2)];
  let future = 0;
  return DEMO_PLANS.map((_, index) => {
    const slot = index % 3;
    if (slot === 0) {
      // On now: started up to 45 min ago, ends within the day.
      const startsAt = Math.max(midnight, t - 45 * 60_000);
      const endsAt = Math.min(dayEnd, t + Math.min(remaining * 0.65, 150 * 60_000));
      return {
        index,
        startsAt: new Date(startsAt),
        endsAt: new Date(Math.max(endsAt, t + 60_000)),
      };
    }
    if (slot === 1) {
      // Later today, spread over what's left of the day.
      const startsAt = Math.min(
        dayEnd - 60_000,
        t + remaining * (0.1 + (index / DEMO_PLANS.length) * 0.65),
      );
      const endsAt = Math.min(dayEnd, startsAt + Math.min(remaining * 0.2, 120 * 60_000));
      return {
        index,
        startsAt: new Date(startsAt),
        endsAt: new Date(Math.max(endsAt, startsAt + 60_000)),
      };
    }
    // A later day, between 10:00 and 22:00 IST.
    const k = future;
    future += 1;
    const day = k % 2 === 0 ? tomorrow : later[Math.floor(k / 2) % later.length];
    const startsAt = istMidnight(day).getTime() + (10 + ((k * 2) % 10)) * HOUR;
    return { index, startsAt: new Date(startsAt), endsAt: new Date(startsAt + 2 * HOUR) };
  });
};

const planFields = ([title, slug, area, lng, lat, amount], typeId) => ({
  title,
  type: typeId,
  area,
  description:
    'Demo event — a fictional gathering for exploring Shades. ' +
    title +
    ' is a relaxed way to meet people around ' +
    area +
    '. Come solo or bring a friend. This is sample data, not a real booking.',
  venueName:
    'Demo ' +
    (slug === 'walks' || slug === 'move' ? 'Meetup Point' : 'Social Space') +
    ' · ' +
    area,
  location: { type: 'Point', coordinates: [lng, lat] },
  price: { kind: amount ? 'paid' : 'free', amountInr: amount || null },
  sourceUrl: '',
  status: 'published',
  origin: 'admin',
  recurrence: null,
  exceptions: [],
  createdBy: DEMO_ADMIN_ID,
});

/**
 * Write the demo events (one-off plans dated around `now`, weekly series that started a week ago).
 * typeIds: Map slug → EventType id. Refuses to replace an event someone else wrote.
 * → { plans, series, ongoing }
 */
export const writeDemoEvents = async (Event, typeIds, now = new Date(), groupIds = null) => {
  const assertOurs = async (_id) => {
    const existing = await Event.findById(_id).select('createdBy').lean();
    if (existing && String(existing.createdBy) !== String(DEMO_ADMIN_ID))
      throw new Error('Demo event ID collision; refusing to replace another author’s event.');
  };
  const dates = planDemoDates(now);
  let ongoing = 0;
  for (const { index, startsAt, endsAt } of dates) {
    const plan = DEMO_PLANS[index];
    const _id = demoId('event-' + index);
    await assertOurs(_id);
    if (startsAt <= now && endsAt > now) ongoing += 1;
    await Event.findOneAndUpdate(
      { _id },
      {
        $set: {
          ...planFields(plan, typeIds.get(plan[1])),
          startsAt,
          endsAt,
          group: groupFor(plan[0], groupIds),
        },
      },
      { upsert: true, runValidators: true },
    );
  }
  const firstDay = istMidnight(dayKey(now)).getTime() - 7 * DAY; // a week ago, IST midnight
  for (const [index, [title, slug, area, lng, lat, weekdays, from, to]] of DEMO_SERIES.entries()) {
    const _id = demoId('series-' + index);
    await assertOurs(_id);
    await Event.findOneAndUpdate(
      { _id },
      {
        $set: {
          title,
          type: typeIds.get(slug),
          group: groupFor(title, groupIds),
          area,
          description:
            'Demo series — a fictional weekly meetup for exploring Shades. This is sample data.',
          venueName: 'Demo Social Space · ' + area,
          startsAt: new Date(firstDay + from * HOUR),
          endsAt: new Date(firstDay + to * HOUR),
          recurrence: { weekdays, until: null },
          exceptions: [],
          location: { type: 'Point', coordinates: [lng, lat] },
          price: { kind: 'free', amountInr: null },
          sourceUrl: '',
          status: 'published',
          origin: 'admin',
          createdBy: DEMO_ADMIN_ID,
        },
      },
      { upsert: true, runValidators: true },
    );
  }
  return { plans: dates.length, series: DEMO_SERIES.length, ongoing };
};

/** Local MongoDB only: the demo never touches a remote database. */
export const isLoopbackUri = (uri = '') =>
  /^mongodb:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?\/[a-zA-Z0-9_-]+(?:\?.*)?$/.test(uri);
