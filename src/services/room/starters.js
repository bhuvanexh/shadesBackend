// The favourites /build offers first (frontend, pages/build/starterCrate.js) and what each brings into the
// room (Phase 56). The builder shows the room before anything is saved, so the saved room must match it,
// whatever a provider's genres say and before they arrive. Books that are only filed under their original
// titles (Die Verwandlung) are kept as words, so their covers are named here too. Keep both in step.
const STARTERS = Object.freeze({
  'song:chaiyya chaiyya': { object: 'radio' },
  'song:memory box': { object: 'mic' },
  'song:kun faya kun': { object: 'harmonium' },
  'song:namastute': { object: 'boombox' },
  'song:weird fishes arpeggi': { object: 'amp' },
  'song:kabhi kabhi aditi': { object: 'guitar' },
  'song:pink white': { object: 'mic' },
  'song:labon ko': { object: 'radio' },
  'film:in the mood for love': { object: 'flowers' },
  'film:tamasha': { object: 'flowers' },
  'film:gangs of wasseypur': { object: 'hatstand' },
  'film:before sunrise': { object: 'flowers' },
  'film:rockstar': { object: 'mic' },
  'film:dil chahta hai': { object: 'popcorn' },
  'film:fight club': { object: 'projector' },
  'film:piku': { object: 'popcorn' },
  'book:kafka on the shore': {
    object: 'bonsai',
    thumbUrl: 'https://covers.openlibrary.org/b/id/4982600-S.jpg',
  },
  'book:white nights': {
    object: 'flowers',
    thumbUrl: 'https://covers.openlibrary.org/b/id/14598226-S.jpg',
  },
  'book:the god of small things': { object: 'chai' },
  'book:gunahon ka devta': { object: 'chai' },
  'book:norwegian wood': {
    object: 'bonsai',
    thumbUrl: 'https://covers.openlibrary.org/b/id/13613167-S.jpg',
  },
  'book:the metamorphosis': {
    object: 'chess',
    thumbUrl: 'https://covers.openlibrary.org/b/id/12820198-S.jpg',
  },
  'book:the white tiger': { object: 'chai' },
  'book:the bell jar': { object: 'typewriter' },
});

export const plainTitle = (s) =>
  String(s || '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

/** → { object, thumbUrl? } or undefined. */
export const starterFor = (item) => STARTERS[`${item?.kind}:${plainTitle(item?.title)}`];
