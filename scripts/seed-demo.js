import 'dotenv/config';
import { createHash } from 'node:crypto';
import mongoose from 'mongoose';
import { latLngToCell } from 'h3-js';
import User from '../src/models/User.js';
import Event from '../src/models/Event.js';
import EventType from '../src/models/EventType.js';
import UserShade from '../src/models/UserShade.js';
import { AVATAR_IDS } from '../src/constants/profile.js';
import { H3_PERSON_RESOLUTION } from '../src/constants/ncr.js';

// Demo accounts have no password and no Google identity: they are reachable only through the
// development "log in as demo user" picker (POST /auth/dev-login), which does not exist in
// production. They are marked isDemo so production code paths exclude them (spec §18 rule 7).
// Fixture points become ~1 km cells here, as a real device would do on sign-up.
const demoLocation = ([lng, lat], area) => ({
  h3Cell: latLngToCell(lat, lng, H3_PERSON_RESOLUTION),
  localityName: area,
  updatedAt: new Date(),
});

// Deliberately ignores MONGO_URI: demo credentials and fixtures belong locally.
const uri = process.env.MONGO_LOCAL_URI || 'mongodb://127.0.0.1:27017/shades';
if (
  process.env.NODE_ENV === 'production' ||
  !/^mongodb:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?\/[a-zA-Z0-9_-]+(?:\?.*)?$/.test(uri)
) {
  throw new Error(
    'Demo seeding requires a loopback MONGO_LOCAL_URI and a non-production environment.',
  );
}
const idFor = (key) =>
  new mongoose.Types.ObjectId(
    createHash('sha256')
      .update('shades-local-demo-v1:' + key)
      .digest('hex')
      .slice(0, 24),
  );
const username = 'shades_demo_admin';
const adminId = idFor('admin');
const types = [
  ['Music', 'music', '🎸', '#8b6bff'],
  ['Comedy', 'comedy', '🎤', '#ff7a3d'],
  ['Film & Art', 'film-art', '🎨', '#ff4fa3'],
  ['Books', 'books', '📚', '#1fc7b0'],
  ['Food', 'food', '🍜', '#ffcf1f'],
  ['Move', 'move', '🏃', '#2fcf6a'],
  ['Tech', 'tech', '💻', '#2fa8ff'],
  ['Walks', 'walks', '🏛️', '#e0a060'],
];
// Fictional gatherings at plausible map positions; these are not real listings.
const plans = [
  ['Rooftop Jam', 'music', 'Hauz Khas', 77.1945, 28.553, 350],
  ['Indie Unplugged', 'music', 'Connaught Place', 77.219, 28.6325, 250],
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
const demoPeople = [
  {
    username: 'sana_sketches',
    area: 'Hauz Khas',
    point: [77.1943, 28.5535],
    shades: {
      music: {
        artists: ['Prateek Kuhad', 'The Local Train'],
        genres: ['indie', 'acoustic'],
        moodDescription: 'soft songs for a long walk',
      },
      mood: {
        mood: 'Open to new things',
        description: 'Looking for a low-key plan and kind people.',
      },
      hobbies: {
        hobbies: ['sketching', 'slow walks'],
        placesVisited: ['Lodhi Garden'],
        bucketList: ['old Delhi food walk'],
        oneLiner: 'Usually carrying a sketchbook.',
      },
    },
  },
  {
    username: 'arjun_afterhours',
    area: 'Connaught Place',
    point: [77.219, 28.6325],
    shades: {
      music: {
        artists: ['A.R. Rahman', 'FKJ'],
        genres: ['electronic', 'film scores'],
        moodDescription: 'one more song before heading home',
      },
      cinema: {
        films: ['The Lunchbox', 'Her'],
        directors: ['Ritesh Batra', 'Sofia Coppola'],
        genres: ['indie', 'romance'],
        line: 'Big feelings, quiet films.',
      },
      mood: { mood: 'Curious', description: 'Always up for a good conversation.' },
    },
  },
  {
    username: 'mira_reads',
    area: 'Khan Market',
    point: [77.2273, 28.6003],
    shades: {
      books: {
        books: ['The Namesake', 'Tomorrow, and Tomorrow, and Tomorrow'],
        authors: ['Jhumpa Lahiri', 'Gabrielle Zevin'],
        genres: ['literary fiction'],
        currentlyReading: 'A book I promised to return',
      },
      mood: { mood: 'Cozy', description: 'Tea, a corner table, and no rush.' },
    },
  },
  {
    username: 'kabir_onfilm',
    area: 'Saket',
    point: [77.2066, 28.5245],
    shades: {
      cinema: {
        films: ['Piku', 'Before Sunrise'],
        directors: ['Shoojit Sircar', 'Richard Linklater'],
        genres: ['drama', 'slice of life'],
        line: 'I like films that feel like a good chat.',
      },
      hobbies: {
        hobbies: ['street photography', 'movie nights'],
        placesVisited: ['India Gate'],
        bucketList: ['film club'],
        oneLiner: 'Photographs the chai break too.',
      },
    },
  },
  {
    username: 'leena_latebrunch',
    area: 'Greater Kailash',
    point: [77.243, 28.549],
    shades: {
      music: {
        artists: ['Lifafa', 'Ritviz'],
        genres: ['indie', 'electronic'],
        moodDescription: 'bright beats and late brunches',
      },
      books: {
        books: ['Crying in H Mart', 'The God of Small Things'],
        authors: ['Michelle Zauner', 'Arundhati Roy'],
        genres: ['memoir', 'literary fiction'],
        currentlyReading: 'A story with complicated sisters',
      },
      mood: { mood: 'Sunny', description: 'Here for food recs and friendly faces.' },
    },
  },
  {
    username: 'dev_builds',
    area: 'Sector 62',
    point: [77.365, 28.62],
    shades: {
      music: {
        artists: ['Nucleya', 'Daft Punk'],
        genres: ['dance', 'electronic'],
        moodDescription: 'shipping a side project, taking a dance break',
      },
      hobbies: {
        hobbies: ['tiny apps', 'badminton'],
        placesVisited: ['Noida'],
        bucketList: ['build night with strangers'],
        oneLiner: 'Mostly here to make something together.',
      },
    },
  },
  {
    username: 'nisha_nature',
    area: 'Lodhi Garden',
    point: [77.219, 28.593],
    shades: {
      books: {
        books: ['Braiding Sweetgrass', 'A Field Guide to Getting Lost'],
        authors: ['Robin Wall Kimmerer', 'Rebecca Solnit'],
        genres: ['nature writing'],
        currentlyReading: 'Something borrowed from a friend',
      },
      mood: { mood: 'Grounded', description: 'An outdoor plan is usually a yes.' },
    },
  },
  {
    username: 'rohan_cooks',
    area: 'Cyber Hub',
    point: [77.088, 28.495],
    shades: {
      hobbies: {
        hobbies: ['cooking', 'finding small cafes'],
        placesVisited: ['Old Delhi', 'Gurugram'],
        bucketList: ['host a supper club'],
        oneLiner: 'I bring too much food.',
      },
      mood: { mood: 'Social', description: 'New friends welcome, spice tolerance negotiable.' },
    },
  },
  {
    username: 'tara_tunes',
    area: 'Mayur Vihar',
    point: [77.295, 28.608],
    shades: {
      music: {
        artists: ['Arooj Aftab', 'Anuv Jain'],
        genres: ['indie', 'jazz'],
        moodDescription: 'something gentle playing in the background',
      },
      cinema: {
        films: ['Past Lives', 'The Farewell'],
        directors: ['Celine Song', 'Lulu Wang'],
        genres: ['drama'],
        line: 'The walk home after a film is part of the film.',
      },
    },
  },
  {
    username: 'iman_wanders',
    area: 'Mehrauli',
    point: [77.1855, 28.5183],
    shades: {
      hobbies: {
        hobbies: ['heritage walks', 'film photography'],
        placesVisited: ['Mehrauli Archaeological Park'],
        bucketList: ['see the city before it gets hot'],
        oneLiner: 'Slow walking speed, many photo stops.',
      },
      mood: { mood: 'Unhurried', description: 'One nice plan is enough.' },
    },
  },
];

try {
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 5000 });
  // Refuse to take over a username that belongs to a non-demo account.
  const assertFree = async (_id, name) => {
    const existing = await User.findOne({ $or: [{ username: name }, { _id }] }).lean();
    if (existing && (String(existing._id) !== String(_id) || existing.username !== name)) {
      throw new Error('Demo account ' + name + ' conflicts with another account. Nothing changed.');
    }
  };
  await assertFree(adminId, username);
  for (const [index, profile] of demoPeople.entries()) {
    await assertFree(idFor('person-' + index), profile.username);
  }

  // Fields from the v1/v2 account model, removed if this database predates migration 002.
  const LEGACY_UNSET = {
    email: '',
    passwordHash: '',
    locationPlaceName: '',
    h3Cells: '',
    avatar: '',
    socialHandles: '',
    lastSeenAt: '',
  };
  const demoAccount = (index, extra) => ({
    isDemo: true,
    isActive: true,
    avatarId: AVATAR_IDS[index % AVATAR_IDS.length],
    pronouns: null,
    ageConfirmedAt: new Date('2026-01-01T00:00:00Z'),
    lastActiveAt: new Date(),
    ...extra,
  });

  await User.findOneAndUpdate(
    { _id: adminId },
    {
      $set: demoAccount(23, {
        username,
        role: 'admin',
        location: demoLocation([77.219, 28.6325], 'Connaught Place'),
      }),
      $unset: LEGACY_UNSET,
    },
    { upsert: true, runValidators: true },
  );

  for (const [index, profile] of demoPeople.entries()) {
    const profileId = idFor('person-' + index);
    await User.findOneAndUpdate(
      { _id: profileId },
      {
        $set: demoAccount(index, {
          username: profile.username,
          role: 'user',
          pronouns: ['she/her', 'he/him', 'they/them', null][index % 4],
          location: demoLocation(profile.point, profile.area),
          unlockedShades: Object.keys(profile.shades),
        }),
        $unset: LEGACY_UNSET,
      },
      { upsert: true, runValidators: true },
    );
    for (const [shade, data] of Object.entries(profile.shades)) {
      const labelPool =
        shade === 'music'
          ? data.artists
          : shade === 'cinema'
            ? data.films
            : shade === 'books'
              ? data.books
              : shade === 'hobbies'
                ? data.hobbies
                : [data.mood];
      await UserShade.findOneAndUpdate(
        { userId: profileId, shade },
        {
          $set: {
            data,
            labelPool,
            analysisStatus: 'ready',
            // These local fixtures need a non-null vector for the people globe. A
            // compact marked demo vector intentionally won't match real embedding
            // dimensions, so AI matching naturally skips these demo-only profiles.
            embedding: [0.001, 0.002, 0.003],
          },
        },
        { upsert: true, runValidators: true },
      );
    }
  }

  const typeIds = new Map();
  for (const [index, [name, slug, emoji, color]] of types.entries()) {
    // Preserve admin edits to existing master data.
    const type = await EventType.findOneAndUpdate(
      { slug },
      { $setOnInsert: { name, slug, emoji, color, sortOrder: (index + 1) * 10, active: true } },
      { upsert: true, returnDocument: 'after', runValidators: true },
    );
    if (!type.active)
      throw new Error('Enable the event type "' + name + '" before seeding demo events.');
    typeIds.set(slug, type._id);
  }
  const now = Date.now();
  const istOffset = 330 * 60_000;
  const midnight = Math.floor((now + istOffset) / 86_400_000) * 86_400_000 - istOffset;
  const dayEnd = midnight + 86_400_000 - 1;
  const remaining = dayEnd - now;
  let ongoing = 0;
  for (const [index, [title, slug, area, lng, lat, amount]] of plans.entries()) {
    const _id = idFor('event-' + index);
    const existing = await Event.findById(_id);
    if (existing && String(existing.createdBy) !== String(adminId))
      throw new Error('Demo event ID collision; refusing to replace another author’s event.');
    const isOngoing = index % 3 === 0;
    if (isOngoing) ongoing++;
    const startsAt = isOngoing
      ? Math.max(midnight, now - 45 * 60_000)
      : now + remaining * (0.1 + (index / plans.length) * 0.65);
    const endsAt = Math.min(
      dayEnd,
      isOngoing
        ? now + Math.min(remaining * 0.65, 150 * 60_000)
        : startsAt + Math.min(remaining * 0.2, 120 * 60_000),
    );
    await Event.findOneAndUpdate(
      { _id },
      {
        $set: {
          title,
          type: typeIds.get(slug),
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
          startsAt: new Date(startsAt),
          endsAt: new Date(endsAt),
          location: { type: 'Point', coordinates: [lng, lat] },
          price: { kind: amount ? 'paid' : 'free', amountInr: amount || null },
          sourceUrl: '',
          status: 'published',
          createdBy: adminId,
        },
      },
      { upsert: true, runValidators: true },
    );
  }
  console.log(
    'Local demo ready: ' +
      plans.length +
      ' events (' +
      ongoing +
      ' ongoing, ' +
      (plans.length - ongoing) +
      ' upcoming), 8 event types, ' +
      demoPeople.length +
      ' demo people with ' +
      demoPeople.reduce((count, person) => count + Object.keys(person.shades).length, 0) +
      ' filled shades.',
  );
  console.log('Date (IST): ' + new Date(now + istOffset).toISOString().slice(0, 10));
  console.log(
    'Sign in with "Log in as demo user" on the sign-in sheet (development only). Admin: @' +
      username,
  );
  console.log('Rerun npm run seed:demo on another day to refresh the same demo events.');
} catch (error) {
  console.error('Demo seed failed: ' + error.message);
  process.exitCode = 1;
} finally {
  await mongoose.disconnect();
}
