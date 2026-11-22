// Deterministic demo people for development (spec Phase 2 seed). Pure: same input, same output.
//
// About 60 people spread over Delhi NCR, each drawing most picks from a "taste cluster" (Indian
// indie, Bollywood classics, hip-hop, western indie, pop; arthouse / Indian new wave / mainstream
// film; Indian / world / popular books) and some from anywhere, so matching has real overlaps,
// rare items and a few one-shade people to test against later.
import { latLngToCell } from 'h3-js';
import { AVATAR_IDS, PRONOUN_PRESETS } from '../../src/constants/profile.js';
import { H3_PERSON_RESOLUTION, NCR_LOCALITIES } from '../../src/constants/ncr.js';
import { pointInRing } from '../../src/services/geo/personCell.js';

// The ten people the earlier demo already had (same usernames and areas).
export const NAMED_PEOPLE = [
  { username: 'sana_sketches', area: 'Hauz Khas', point: [77.1943, 28.5535] },
  { username: 'arjun_afterhours', area: 'Connaught Place', point: [77.219, 28.6325] },
  { username: 'mira_reads', area: 'Khan Market', point: [77.2273, 28.6003] },
  { username: 'kabir_onfilm', area: 'Saket', point: [77.2066, 28.5245] },
  { username: 'leena_latebrunch', area: 'GK', point: [77.243, 28.549] },
  { username: 'dev_builds', area: 'Noida', point: [77.365, 28.62] },
  { username: 'nisha_nature', area: 'Lodhi', point: [77.219, 28.593] },
  { username: 'rohan_cooks', area: 'Cyber Hub', point: [77.088, 28.495] },
  { username: 'tara_tunes', area: 'Mayur Vihar', point: [77.295, 28.608] },
  { username: 'iman_wanders', area: 'Mehrauli', point: [77.1855, 28.5183] },
];

const FIRST = [
  'aanya',
  'aarav',
  'ishaan',
  'meher',
  'kabir',
  'zoya',
  'vihaan',
  'anika',
  'rehan',
  'tanvi',
  'nikhil',
  'aisha',
  'parth',
  'riya',
  'yash',
  'noor',
  'arnav',
  'diya',
  'samar',
  'kiara',
  'veer',
  'myra',
  'aditya',
  'saanvi',
  'farhan',
];
const SUFFIX = [
  'reads',
  'tunes',
  'frames',
  'walks',
  'notes',
  'loops',
  'reels',
  'pages',
  'vinyl',
  'nights',
];

// Taste clusters by item title (must match scripts/fixtures/catalog.json titles).
export const CLUSTERS = {
  music: {
    indie_in: {
      artist: [
        'Prateek Kuhad',
        'The Local Train',
        'Anuv Jain',
        'When Chai Met Toast',
        'Peter Cat Recording Co.',
        'Lifafa',
        'Parvaaz',
        'Ritviz',
      ],
      album: ['Kandisa'],
      song: ['cold / mess', 'cold/mess', 'Kasoor', 'Choo Lo', 'Baarishein', 'Udd Gaye'],
    },
    classics: {
      artist: [
        'Kishore Kumar',
        'Lata Mangeshkar',
        'Lucky Ali',
        'A. R. Rahman',
        'Arijit Singh',
        'Nusrat Fateh Ali Khan',
      ],
      album: [],
      song: ['Tum Hi Ho', 'O Sanam', 'Mere Sapnon Ki Rani'],
    },
    hiphop: {
      artist: ['Seedhe Maut', 'Hanumankind', 'Kendrick Lamar', 'Nucleya', 'Frank Ocean'],
      album: ['To Pimp a Butterfly', 'Blonde'],
      song: ['Big Dawgs'],
    },
    western_indie: {
      artist: [
        'Mitski',
        'Phoebe Bridgers',
        'Bon Iver',
        'Big Thief',
        'Sufjan Stevens',
        'Radiohead',
        'Beach House',
        'Slowdive',
        'Cocteau Twins',
      ],
      album: [
        'In Rainbows',
        'Punisher',
        'Be the Cowboy',
        'For Emma, Forever Ago',
        'Souvlaki',
        'Heaven or Las Vegas',
        'Depression Cherry',
        'OK Computer',
      ],
      song: [
        'Holocene',
        'Motion Sickness',
        'Washing Machine Heart',
        'Space Song',
        'Weird Fishes / Arpeggi',
      ],
    },
    pop: {
      artist: [
        'Taylor Swift',
        'Billie Eilish',
        'Arctic Monkeys',
        'Tame Impala',
        'The Beatles',
        'FKJ',
      ],
      album: ['AM', 'Currents', 'Abbey Road'],
      song: ['Let It Happen', 'When I Was Your Man'],
    },
  },
  film: {
    arthouse: {
      film: [
        'Paris, Texas',
        'In the Mood for Love',
        'Chungking Express',
        'Portrait of a Lady on Fire',
        'Past Lives',
        'Aftersun',
        'Anatomy of a Fall',
        'Before Sunrise',
        'Lost in Translation',
        'Her',
      ],
      director: [
        'Wong Kar-wai',
        'Wim Wenders',
        'Céline Sciamma',
        'Richard Linklater',
        'Sofia Coppola',
        'Greta Gerwig',
      ],
    },
    indian_new_wave: {
      film: [
        'Masaan',
        'The Lunchbox',
        'Super Deluxe',
        'Kumbalangi Nights',
        'Andhadhun',
        'Pather Panchali',
        'Charulata',
        'Jaane Bhi Do Yaaro',
      ],
      director: [
        'Satyajit Ray',
        'Anurag Kashyap',
        'Neeraj Ghaywan',
        'Ritesh Batra',
        'Vetrimaaran',
        'Sriram Raghavan',
        'Mani Ratnam',
      ],
    },
    mainstream: {
      film: [
        'Dil Chahta Hai',
        'Zindagi Na Milegi Dobara',
        'Rang De Basanti',
        'Swades',
        'Interstellar',
        'Parasite',
        'The Grand Budapest Hotel',
        'Spirited Away',
        'Moonlight',
      ],
      director: [
        'Christopher Nolan',
        'Wes Anderson',
        'Bong Joon Ho',
        'Hayao Miyazaki',
        'Zoya Akhtar',
      ],
    },
  },
  books: {
    indian: {
      book: [
        'The God of Small Things',
        "Midnight's Children",
        'A Suitable Boy',
        'The White Tiger',
        'Train to Pakistan',
        'Godaan',
        'The Palace of Illusions',
        'The Namesake',
      ],
      author: [
        'Arundhati Roy',
        'Salman Rushdie',
        'Vikram Seth',
        'Premchand',
        'Ruskin Bond',
        'Amitav Ghosh',
        'Jhumpa Lahiri',
        'Perumal Murugan',
      ],
    },
    world: {
      book: [
        'Norwegian Wood',
        'One Hundred Years of Solitude',
        'The Bell Jar',
        'Normal People',
        'Pachinko',
        'The Secret History',
        'Never Let Me Go',
        'The Remains of the Day',
        'Siddhartha',
      ],
      author: [
        'Haruki Murakami',
        'Sally Rooney',
        'Kazuo Ishiguro',
        'Gabriel García Márquez',
        'Toni Morrison',
        'Virginia Woolf',
        'Donna Tartt',
        'Elena Ferrante',
      ],
    },
    popular: {
      book: ['The Alchemist', 'Atomic Habits', 'Siddhartha', 'Norwegian Wood'],
      author: ['Ruskin Bond', 'Haruki Murakami'],
    },
  },
};

// Things people type when the catalogue doesn't have them (unverified text items).
const TEXT_ITEMS = {
  artist: ['Ankur Tewari', 'The F16s', 'Kayan'],
  book: ['Raag Darbari', 'Gunahon Ka Devta'],
  film: ['Court'],
};

const LISTS = {
  music: [
    ['artists', 'artist'],
    ['albums', 'album'],
    ['songs', 'song'],
  ],
  film: [
    ['films', 'film'],
    ['directors', 'director'],
  ],
  books: [
    ['books', 'book'],
    ['authors', 'author'],
  ],
};

/** Small seeded PRNG (mulberry32) so the demo is identical on every run. */
export const rng = (seed) => {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

const pickOne = (rand, list) => list[Math.floor(rand() * list.length)];
const shuffle = (rand, list) => {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rand() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
};

const normalise = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '');

/**
 * Build `count` people from the fixture items.
 * Returns [{ username, area, h3Cell, pronouns, avatarId, shades: { music: { artists: [ref…] } } }]
 * where a ref is { provider, providerId } or { text }.
 */
export const buildDemoPeople = (fixtureItems, { count = 60, seed = 2026 } = {}) => {
  const rand = rng(seed);
  const byKindTitle = new Map(fixtureItems.map((i) => [`${i.kind}:${normalise(i.title)}`, i]));
  const allOfKind = (kind) => fixtureItems.filter((i) => i.kind === kind);
  const find = (kind, title) => byKindTitle.get(`${kind}:${normalise(title)}`);
  const ref = (item) => ({ provider: item.provider, providerId: item.providerId });

  const usernames = new Set(NAMED_PEOPLE.map((p) => p.username));
  const people = NAMED_PEOPLE.map((p) => ({ ...p }));
  while (people.length < count) {
    const name = `${pickOne(rand, FIRST)}.${pickOne(rand, SUFFIX)}`;
    if (usernames.has(name)) continue;
    usernames.add(name);
    const [area, lng, lat] = pickOne(rand, NCR_LOCALITIES);
    people.push({ username: name, area, point: [lng, lat] });
  }

  return people.map((person, index) => {
    // Spread people around their area so they land in different ~1 km cells.
    let lng;
    let lat;
    do {
      lng = person.point[0] + (rand() - 0.5) * 0.03;
      lat = person.point[1] + (rand() - 0.5) * 0.03;
    } while (!pointInRing(lng, lat));

    // 20% one shade, 40% two, 40% all three.
    const roll = rand();
    const shadeCount = roll < 0.2 ? 1 : roll < 0.6 ? 2 : 3;
    const shadeIds = shuffle(rand, ['music', 'film', 'books']).slice(0, shadeCount);

    const shades = {};
    for (const shade of shadeIds) {
      const cluster = pickOne(rand, Object.values(CLUSTERS[shade]));
      const lists = {};
      for (const [listId, kind] of LISTS[shade]) {
        const size = Math.floor(rand() * 6); // 0–5
        const chosen = new Map();
        for (let i = 0; i < size * 3 && chosen.size < size; i += 1) {
          let item;
          const r = rand();
          if (r < 0.75 && cluster[kind]?.length) item = find(kind, pickOne(rand, cluster[kind]));
          else if (r < 0.95) item = pickOne(rand, allOfKind(kind));
          else if (TEXT_ITEMS[kind]) {
            const text = pickOne(rand, TEXT_ITEMS[kind]);
            chosen.set(`text:${text}`, { text });
            continue;
          }
          if (item) chosen.set(`${item.provider}:${item.providerId}`, ref(item));
        }
        if (chosen.size) lists[listId] = [...chosen.values()];
      }
      // Every saved shade needs at least one item.
      if (!Object.keys(lists).length) {
        const [listId, kind] = LISTS[shade][0];
        lists[listId] = [ref(find(kind, cluster[kind][0]) || allOfKind(kind)[0])];
      }
      shades[shade] = lists;
    }

    return {
      username: person.username,
      area: person.area,
      h3Cell: latLngToCell(lat, lng, H3_PERSON_RESOLUTION),
      pronouns: rand() < 0.7 ? pickOne(rand, PRONOUN_PRESETS) : null,
      avatarId: AVATAR_IDS[index % AVATAR_IDS.length],
      shades,
    };
  });
};
