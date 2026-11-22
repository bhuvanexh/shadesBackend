// Open Library adapter: books (works) and authors (spec §5.2).
// Terms: free, no key. 1 request/second unidentified, 3/second with a contact User-Agent; no bulk
// downloads. Bibliographic data is open; covers come from covers.openlibrary.org.
// https://openlibrary.org/developers/api
import { createPacer, getJson } from './http.js';

const BASE = 'https://openlibrary.org';
const COVER = (id) => `https://covers.openlibrary.org/b/id/${id}-S.jpg`;
const pace = createPacer({ name: 'Open Library', minIntervalMs: 350, maxQueue: 20 });
const PROVIDER = 'openlibrary';
const LIMIT = 8;
const BOOK_FIELDS = 'key,title,author_name,author_key,first_publish_year,cover_i,language,subject';

const lastSegment = (key) =>
  String(key || '')
    .split('/')
    .pop();

const fromWork = (w) => ({
  kind: 'book',
  provider: PROVIDER,
  providerId: lastSegment(w.key),
  title: w.title,
  subtitle: [(w.author_name || []).slice(0, 2).join(', '), w.first_publish_year]
    .filter(Boolean)
    .join(' · '),
  year: w.first_publish_year || null,
  language: (w.language || [])[0] || null,
  genres: [],
  tags: (w.subject || []).slice(0, 8).map((s) => s.toLowerCase()),
  creatorIds: (w.author_key || []).map((k) => `${PROVIDER}:author:${k}`),
  creatorNames: w.author_name || [],
  thumbUrl: w.cover_i ? COVER(w.cover_i) : null,
  matchKey: null,
});

const fromAuthor = (a) => ({
  kind: 'author',
  provider: PROVIDER,
  providerId: lastSegment(a.key),
  title: a.name,
  subtitle: a.top_work || '',
  year: null,
  language: null,
  genres: [],
  tags: (a.top_subjects || []).slice(0, 8).map((s) => s.toLowerCase()),
  creatorIds: [],
  creatorNames: [],
  thumbUrl: null,
  matchKey: null,
});

export const kinds = ['book', 'author'];

export const search = async (kind, q) => {
  if (kind === 'book') {
    const data = await pace(() =>
      getJson('Open Library', `${BASE}/search.json`, {
        params: { q, fields: BOOK_FIELDS, limit: LIMIT },
      }),
    );
    return (data?.docs || []).filter((d) => d.key && d.title).map(fromWork);
  }
  const data = await pace(() =>
    getJson('Open Library', `${BASE}/search/authors.json`, { params: { q, limit: LIMIT } }),
  );
  return (data?.docs || []).filter((d) => d.key && d.name).map(fromAuthor);
};

export const lookup = async (kind, id) => {
  if (kind === 'book') {
    if (!/^OL\d+W$/.test(id)) return null;
    const data = await pace(() =>
      getJson('Open Library', `${BASE}/search.json`, {
        params: { q: `key:/works/${id}`, fields: BOOK_FIELDS, limit: 1 },
      }),
    );
    const doc = data?.docs?.[0];
    return doc ? fromWork(doc) : null;
  }
  if (!/^OL\d+A$/.test(id)) return null;
  const data = await pace(() =>
    getJson('Open Library', `${BASE}/search/authors.json`, {
      params: { q: `key:/authors/${id}`, limit: 1 },
    }),
  );
  const doc = data?.docs?.find((d) => lastSegment(d.key) === id) || data?.docs?.[0];
  return doc ? fromAuthor(doc) : null;
};
