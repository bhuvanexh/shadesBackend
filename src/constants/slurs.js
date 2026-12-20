// The shooting stars' light filter (Phase 41, DECISIONS 2026-12-20): everyday swearing in English and Hindi is
// allowed; these slurs are not. OWNER: review and edit this list. Matching ignores case, accents,
// common letter swaps (0→o, 1→i, 3→e, 4→a, 5→s, @→a, $→s) and repeated letters ("fagggot").
//
// Single words match whole words only (so "class" never matches "ass"-style substrings).
// Phrases match anywhere after the same clean-up.

export const SLUR_WORDS = Object.freeze([
  // Racial and ethnic
  'nigger',
  'nigga',
  'niggers',
  'niggas',
  'kike',
  'chink',
  'chinki',
  'chinky',
  'gook',
  'spic',
  'wetback',
  'coon',
  'paki',
  'pakis',
  // Region (India)
  'madrasi',
  // Caste
  'chamar',
  'chamaar',
  'bhangi',
  'chuhra',
  'chura',
  'dhed',
  // Religion
  'katua',
  'katwa',
  'kattua',
  'mulle',
  'mulla',
  'sulla',
  'sulle',
  'mleccha',
  // Sexuality and gender
  'faggot',
  'faggots',
  'fag',
  'fags',
  'dyke',
  'tranny',
  'chakka',
  'hijra',
  // Disability
  'retard',
  'retards',
]);

// Threats of sexual violence (as phrases; the word alone can be about a film or the news).
export const SLUR_PHRASES = Object.freeze([
  'rape you',
  'rape her',
  'rape him',
  'will rape',
  'gonna rape',
  'rape kar',
  'rape karunga',
  'rape kar dunga',
]);
