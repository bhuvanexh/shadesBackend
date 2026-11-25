// Believable usernames for the development load-test people (npm run seed:load). Pure and
// deterministic: the same `rand` gives the same names. Every name fits USERNAME_REGEX
// (a–z, 0–9, "_" and ".", 3–20 characters) and never starts with the old "load_" prefix.

const FIRST = [
  'aanya',
  'aarav',
  'aditi',
  'advait',
  'akash',
  'ananya',
  'anika',
  'arjun',
  'arnav',
  'avni',
  'bhavya',
  'chaitra',
  'darsh',
  'dev',
  'diya',
  'eesha',
  'farhan',
  'gauri',
  'harsh',
  'ira',
  'ishaan',
  'ishita',
  'jahnvi',
  'kabir',
  'kavya',
  'kiara',
  'krish',
  'lakshya',
  'madhav',
  'mahi',
  'meera',
  'mehul',
  'myra',
  'naina',
  'neel',
  'nikhil',
  'nisha',
  'om',
  'pari',
  'pranav',
  'prisha',
  'rahul',
  'raghav',
  'rhea',
  'rishi',
  'riya',
  'rohan',
  'saanvi',
  'sahil',
  'samar',
  'sanya',
  'sara',
  'shaan',
  'siddh',
  'sneha',
  'tanvi',
  'tara',
  'uday',
  'vanya',
  'veer',
  'vihaan',
  'yash',
  'yuvraj',
  'zain',
  'zoya',
  'amara',
  'anvi',
  'ayaan',
  'dhruv',
  'esha',
  'ishq',
  'jay',
  'kriti',
  'leela',
  'manav',
  'nandini',
  'palak',
  'rudra',
  'simran',
  'tejas',
];

const LAST = [
  'sharma',
  'verma',
  'gupta',
  'kapoor',
  'mehta',
  'nair',
  'iyer',
  'reddy',
  'bose',
  'sen',
  'khanna',
  'malhotra',
  'bhatia',
  'chopra',
  'joshi',
  'desai',
  'menon',
  'rao',
  'saxena',
  'tandon',
  'arora',
  'bajaj',
  'chawla',
  'dutta',
  'ghosh',
  'jain',
  'kohli',
  'luthra',
  'oberoi',
  'puri',
];

// Things this crowd loves: music, film, books, and the hours they keep.
const THEMES = [
  'reads',
  'tunes',
  'frames',
  'nights',
  'loops',
  'walks',
  'pages',
  'notes',
  'vinyl',
  'beats',
  'plays',
  'reels',
  'stories',
  'sounds',
  'chai',
  'late',
  'indie',
  'sets',
  'verse',
  'cuts',
];

const SEPARATORS = ['.', '_'];
const MAX = 20;

/** One candidate name from the random source (may be taken; the caller checks). */
const candidate = (rand) => {
  const pick = (list) => list[Math.floor(rand() * list.length)];
  const first = pick(FIRST);
  const style = rand();
  let name;
  if (style < 0.34)
    name = `${first}${pick(SEPARATORS)}${pick(THEMES)}`; // aanya.nights
  else if (style < 0.6)
    name = `${first}${pick(SEPARATORS)}${pick(LAST)}`; // riya_sharma
  else if (style < 0.8)
    name = `${first}${String(Math.floor(rand() * 100)).padStart(2, '0')}`; // kabir07
  else if (style < 0.92)
    name = `${first}${pick(SEPARATORS)}${pick(LAST)[0]}`; // dev.k
  else name = `${pick(THEMES)}${pick(SEPARATORS)}${first}`; // vinyl.mahi
  return name.slice(0, MAX);
};

/**
 * `count` unique usernames. `taken` (a Set) holds names that already exist and are left alone;
 * a repeat gets two digits added, so the list always reaches `count`.
 */
export const loadUsernames = (count, rand, taken = new Set()) => {
  const used = new Set(taken);
  const out = [];
  while (out.length < count) {
    let name = candidate(rand);
    if (used.has(name)) {
      const suffix = String(Math.floor(rand() * 100)).padStart(2, '0');
      name = `${name.slice(0, MAX - 2)}${suffix}`;
    }
    if (used.has(name) || name.startsWith('load_')) continue;
    used.add(name);
    out.push(name);
  }
  return out;
};
