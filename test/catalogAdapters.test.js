// Provider adapters with HTTP mocked: response mapping, de-duplication, User-Agent, error codes.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const get = vi.fn();
vi.mock('axios', () => ({ default: { get: (...args) => get(...args) } }));

const mb = await import('../src/services/catalog/musicbrainz.js');
const tmdb = await import('../src/services/catalog/tmdb.js');
const ol = await import('../src/services/catalog/openlibrary.js');

const artistCredit = (id, name) => [{ name, joinphrase: '', artist: { id, name } }];
const A = '11111111-1111-1111-1111-111111111111';

beforeEach(() => {
  get.mockClear();
  get.mockImplementation(() => Promise.resolve({ data: {} }));
});

describe('MusicBrainz', () => {
  it('maps artists and sends a contact User-Agent', async () => {
    get.mockResolvedValue({
      data: {
        artists: [
          { id: A, name: 'Prateek Kuhad', country: 'IN', tags: [{ name: 'Indie', count: 3 }] },
        ],
      },
    });
    const [artist] = await mb.search('artist', 'prateek');
    expect(artist).toMatchObject({
      kind: 'artist',
      provider: 'musicbrainz',
      providerId: A,
      title: 'Prateek Kuhad',
      subtitle: 'IN',
      tags: ['indie'],
    });
    const [, options] = get.mock.calls[0];
    expect(options.headers['User-Agent']).toMatch(/^Shades\/0\.3 \( tests@example\.com \)$/);
  });

  it('keeps one result per song when many recordings exist', async () => {
    const rec = (id, title) => ({ id, title, 'artist-credit': artistCredit(A, 'Prateek Kuhad') });
    get.mockResolvedValue({
      data: {
        recordings: [
          rec('44444444-4444-4444-4444-444444444444', 'Kasoor'),
          rec('55555555-5555-5555-5555-555555555555', 'Kasoor (Live)'),
          rec('66666666-6666-6666-6666-666666666666', 'cold/mess'),
        ],
      },
    });
    const songs = await mb.search('song', 'kasoor');
    expect(songs.map((s) => s.title)).toEqual(['Kasoor', 'cold/mess']);
    expect(songs[0].creatorIds).toEqual([`musicbrainz:artist:${A}`]);
  });

  it('rejects malformed ids without calling the API', async () => {
    expect(await mb.lookup('artist', 'not-an-mbid')).toBeNull();
    expect(get).not.toHaveBeenCalled();
  });

  it('turns a 503 into CATALOG_BUSY after one retry', async () => {
    get.mockImplementation(() => Promise.reject({ response: { status: 503 } }));
    let caught;
    try {
      await mb.search('artist', 'x y');
    } catch (err) {
      caught = err;
    }
    expect(caught?.code).toBe('CATALOG_BUSY');
    expect(get).toHaveBeenCalledTimes(2);
  }, 15_000);
});

describe('TMDb', () => {
  it('fails clearly without a token', async () => {
    await expect(tmdb.search('film', 'paris')).rejects.toMatchObject({
      code: 'CATALOG_UNAVAILABLE',
    });
  });
});

describe('Open Library', () => {
  it('maps works with authors, subjects and a cover', async () => {
    get.mockResolvedValue({
      data: {
        docs: [
          {
            key: '/works/OL15358691W',
            title: 'The God of Small Things',
            author_name: ['Arundhati Roy'],
            author_key: ['OL2626125A'],
            first_publish_year: 1997,
            cover_i: 12345,
            language: ['eng'],
            subject: ['India', 'Kerala'],
          },
        ],
      },
    });
    const [book] = await ol.search('book', 'god of small things');
    expect(book).toMatchObject({
      providerId: 'OL15358691W',
      year: 1997,
      language: 'eng',
      tags: ['india', 'kerala'],
      creatorIds: ['openlibrary:author:OL2626125A'],
      thumbUrl: 'https://covers.openlibrary.org/b/id/12345-S.jpg',
    });
  });
});

describe('MusicBrainz query for songs and albums', () => {
  it('requires every typed word in the title or the artist, in any order', () => {
    const q = mb.queryFor('song', 'not you too drake');
    for (const word of ['not', 'you', 'too', 'drake']) {
      expect(q).toContain(`(recording:${word} OR artist:${word})`);
    }
    expect(q).toContain('recording:"not you too drake"^4');
    expect(q).toContain('AND video:false');
    expect(mb.queryFor('album', 'blonde ocean')).toContain('(releasegroup:ocean OR artist:ocean)');
  });

  it('escapes Lucene syntax in what was typed', () => {
    expect(mb.queryFor('song', 'a:b (live)')).not.toMatch(/recording:a:b/);
  });
});
