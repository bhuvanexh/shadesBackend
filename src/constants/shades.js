// Shades v3 (spec §5.1). A shade is a set of ranked lists; each list holds one kind of item.
// Adding a shade or list is data here, not a rewrite.

export const LIST_MAX = 5;
export const SHADE_MIN_ITEMS = 1;

export const SHADES = Object.freeze({
  music: {
    id: 'music',
    name: 'Music',
    lists: [
      { id: 'artists', kind: 'artist', label: 'Artists' },
      { id: 'albums', kind: 'album', label: 'Albums' },
      { id: 'songs', kind: 'song', label: 'Songs' },
    ],
  },
  film: {
    id: 'film',
    name: 'Film',
    lists: [
      { id: 'films', kind: 'film', label: 'Films' },
      { id: 'directors', kind: 'director', label: 'Directors' },
    ],
  },
  books: {
    id: 'books',
    name: 'Books',
    lists: [
      { id: 'books', kind: 'book', label: 'Books' },
      { id: 'authors', kind: 'author', label: 'Authors' },
    ],
  },
});

// "Other" is a placeholder card only (spec §5.1); it can't be filled.
export const COMING_SOON_SHADES = Object.freeze([{ id: 'other', name: 'Other', comingSoon: true }]);

export const SHADE_IDS = Object.freeze(Object.keys(SHADES));

export const ITEM_KINDS = Object.freeze(
  SHADE_IDS.flatMap((id) => SHADES[id].lists.map((list) => list.kind)),
);

/** kind → shade id, e.g. 'director' → 'film'. */
export const SHADE_FOR_KIND = Object.freeze(
  Object.fromEntries(SHADE_IDS.flatMap((id) => SHADES[id].lists.map((l) => [l.kind, id]))),
);

export const listsOf = (shadeId) => SHADES[shadeId]?.lists || [];
