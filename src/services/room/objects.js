// Taste-built rooms (Phase 55, spec §8): each favourite can bring one object into its owner's room, so
// two people's rooms never look the same. Fixed rules on the genres and tags the catalogue already
// has: no AI (TMDb's terms forbid it on their data) and no guesses. A song, film or book that says nothing
// about itself (yet) brings the plain thing for its kind, as the builder shows it (Phase 56). The room
// (frontend, diorama/objects.js) decides which ones fit where.
import { plainTitle, starterFor } from './starters.js';

const RULES = {
  music: [
    ['harmonium', /ghazal|sufi|qawwali|devotional|bhajan/],
    ['tabla', /hindustani|carnatic|raga|raag|indian classical|world fusion|indian folk|tabla/],
    ['dhol', /punjabi|bhangra/],
    ['boombox', /hip.?hop|\brap\b|trap|drill|grime|desi hip/],
    [
      'decks',
      /house|techno|\bedm\b|electronic|electronica|trance|drum and bass|dubstep|\bdance\b|\bidm\b|downtempo/,
    ],
    ['mic', /soul|r&b|r and b|jazz|blues|funk|gospel/],
    ['amp', /rock|metal|punk|grunge|shoegaze|hardcore|alternative/],
    ['guitar', /folk|singer.?songwriter|acoustic|country|\bindie\b/],
    [
      'radio',
      /bollywood|filmi|soundtrack|film score|hindi|\bindian\b|regional indian|tamil|telugu/,
    ],
    ['disco', /disco|\bpop\b|synth|k-pop/],
    ['tabla', /classical/],
  ],
  film: [
    ['rocket', /science fiction|sci-fi/],
    ['camera', /documentary/],
    ['kite', /animation|family/],
    ['lantern', /horror|fantasy/],
    ['hatstand', /crime|mystery|thriller/],
    ['mic', /music/],
    ['flowers', /romance/],
    ['telescope', /adventure/],
    ['popcorn', /comedy/],
    ['projector', /drama|action|history|war|western/],
  ],
  books: [
    ['rocket', /science fiction/],
    ['lantern', /magic realism|magical realism|fantasy|ghost|horror|gothic|fairy tale/],
    ['hatstand', /detective|mystery|crime|thriller|murder/],
    ['chess', /philosoph|existential|psycholog|politic|absurd|stoic/],
    ['bonsai', /japan/],
    ['chai', /\bindia\b|india,|hindi|pakistan|urdu|bengal|delhi/],
    ['flowers', /poetry|love stories|romance/],
    ['typewriter', /fiction|literature|novel|classics|essays|memoir/],
  ],
};

const SHADE_OF = {
  artist: 'music',
  album: 'music',
  song: 'music',
  film: 'film',
  director: 'film',
  book: 'books',
  author: 'books',
};

// TMDb has no "sport" genre, and a cricket set is too good to miss.
const CRICKET = new Set([
  'lagaan',
  'lagaan once upon a time in india',
  '83',
  'iqbal',
  'm s dhoni the untold story',
  'ms dhoni the untold story',
  'kai po che',
  'jersey',
  'azhar',
  'patiala house',
  'ghoomer',
  'mr and mrs mahi',
]);
/** The frontend's PLAIN_OBJECT (pages/build/starterCrate.js) says the same. */
const PLAIN = { song: 'radio', film: 'projector', book: 'typewriter' };

/** Every object a favourite can bring, for tests and the frontend to agree on. */
export const OBJECT_IDS = Object.freeze([
  ...new Set([
    ...Object.values(RULES)
      .flat()
      .map(([id]) => id),
    'cricket',
  ]),
]);

/** One catalogue item → the id of the object it brings, or null. Pure. */
export const objectFor = (item) => {
  const shade = SHADE_OF[item?.kind];
  if (!shade) return null;
  const starter = starterFor(item);
  if (starter) return starter.object;
  if (item.kind === 'film' && CRICKET.has(plainTitle(item.title))) return 'cricket';
  const words = [...(item.genres || []), ...(item.tags || [])].join(' | ').toLowerCase();
  const found = words && RULES[shade].find(([, pattern]) => pattern.test(words));
  if (found) return found[0];
  // No genres yet (typed or fresh items): the language still says something about songs and books.
  if (shade === 'music' && ['hi', 'ur', 'ta', 'te', 'bn'].includes(item.language)) return 'radio';
  if (shade === 'books' && item.language === 'ja') return 'bonsai';
  if (shade === 'books' && ['hi', 'ur', 'bn'].includes(item.language)) return 'chai';
  return PLAIN[item.kind] || null;
};
