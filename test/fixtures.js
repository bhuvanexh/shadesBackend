// Small catalogue for tests, in the adapters' normalised shape (real-looking provider ids).
export const ARTIST_A = {
  kind: 'artist',
  provider: 'musicbrainz',
  providerId: '11111111-1111-1111-1111-111111111111',
  title: 'Prateek Kuhad',
  subtitle: 'IN',
  genres: ['indie folk'],
  tags: ['singer-songwriter'],
  creatorIds: [],
  creatorNames: [],
};
export const ARTIST_B = {
  ...ARTIST_A,
  providerId: '22222222-2222-2222-2222-222222222222',
  title: 'Mitski',
  subtitle: 'US',
  genres: ['indie rock'],
};
export const ALBUM = {
  kind: 'album',
  provider: 'musicbrainz',
  providerId: '33333333-3333-3333-3333-333333333333',
  title: 'cold/mess',
  subtitle: 'Prateek Kuhad · 2018',
  year: 2018,
  creatorIds: [`musicbrainz:artist:${ARTIST_A.providerId}`],
  creatorNames: ['Prateek Kuhad'],
};
const songKey = `kasoor|musicbrainz:artist:${ARTIST_A.providerId}`;
export const SONG_1 = {
  kind: 'song',
  provider: 'musicbrainz',
  providerId: '44444444-4444-4444-4444-444444444444',
  title: 'Kasoor',
  subtitle: 'Prateek Kuhad · 2020',
  creatorIds: [`musicbrainz:artist:${ARTIST_A.providerId}`],
  creatorNames: ['Prateek Kuhad'],
  matchKey: songKey,
};
// Another recording of the same song.
export const SONG_1_LIVE = {
  ...SONG_1,
  providerId: '55555555-5555-5555-5555-555555555555',
  title: 'Kasoor (Live)',
};
export const FILM = {
  kind: 'film',
  provider: 'tmdb',
  providerId: '655',
  title: 'Paris, Texas',
  subtitle: '1984 · Wim Wenders',
  year: 1984,
  language: 'en',
  genres: ['drama'],
  creatorIds: ['tmdb:director:2725'],
  creatorNames: ['Wim Wenders'],
  thumbUrl: 'https://image.tmdb.org/t/p/w92/x.jpg',
};
export const DIRECTOR = {
  kind: 'director',
  provider: 'tmdb',
  providerId: '2725',
  title: 'Wim Wenders',
  subtitle: 'Paris, Texas',
};
export const BOOK = {
  kind: 'book',
  provider: 'openlibrary',
  providerId: 'OL15358691W',
  title: 'The God of Small Things',
  subtitle: 'Arundhati Roy · 1997',
  year: 1997,
  tags: ['india', 'kerala'],
  creatorIds: ['openlibrary:author:OL2626125A'],
  creatorNames: ['Arundhati Roy'],
};

export const TEST_CATALOG = [ARTIST_A, ARTIST_B, ALBUM, SONG_1, SONG_1_LIVE, FILM, DIRECTOR, BOOK];

export const ref = (item) => ({ provider: item.provider, providerId: item.providerId });
