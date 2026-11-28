import { describe, expect, it } from 'vitest';
import {
  albumFromEntry,
  artistFromEntries,
  coverUrl,
  songFromEntry,
  splitTags,
} from './listenbrainz.js';
import {
  RADIOHEAD,
  GUEST,
  recordingEntry,
  releaseGroupEntry,
  uuid,
} from '../../../test/lbFixtures.js';

describe('ListenBrainz mapping', () => {
  it('builds a Cover Art Archive thumbnail URL from ids, or null', () => {
    expect(coverUrl('1a33443c-3fff-450f-8298-efbc65659d32', 14926982777)).toBe(
      'https://coverartarchive.org/release/1a33443c-3fff-450f-8298-efbc65659d32/14926982777-250.jpg',
    );
    expect(coverUrl(null, 1)).toBeNull();
  });

  it('splits tags with a genre id into genres, the rest into tags, by votes', () => {
    expect(
      splitTags([
        { tag: 'Lush', count: 1 },
        { tag: 'rock', count: 3, genre_mbid: 'x' },
        { tag: 'art rock', count: 9, genre_mbid: 'y' },
      ]),
    ).toEqual({ genres: ['art rock', 'rock'], tags: ['lush'] });
  });

  it('maps albums and EPs, and skips singles and broadcasts', () => {
    const album = albumFromEntry(
      releaseGroupEntry({ mbid: uuid(1), name: 'In Rainbows', users: 277665 }),
    );
    expect(album).toMatchObject({
      kind: 'album',
      provider: 'musicbrainz',
      providerId: uuid(1),
      title: 'In Rainbows',
      subtitle: 'Radiohead · 2007',
      year: 2007,
      genres: ['art rock'],
      creatorIds: [`musicbrainz:artist:${RADIOHEAD}`],
      creatorNames: ['Radiohead'],
      popularity: 277665,
    });
    expect(album.thumbUrl).toContain('coverartarchive.org/release/');
    expect(
      albumFromEntry(releaseGroupEntry({ mbid: uuid(2), name: 'EP', type: 'EP' })),
    ).not.toBeNull();
    expect(
      albumFromEntry(releaseGroupEntry({ mbid: uuid(3), name: 'Creep', type: 'Single' })),
    ).toBeNull();
    expect(
      albumFromEntry(releaseGroupEntry({ mbid: uuid(4), name: 'BBC', type: 'Broadcast' })),
    ).toBeNull();
    expect(
      albumFromEntry(releaseGroupEntry({ mbid: uuid(5), name: 'No cover', caa: false })).thumbUrl,
    ).toBeNull();
  });

  it('takes the artist record (name, area, genres) from their release groups', () => {
    const artist = artistFromEntries(RADIOHEAD, [
      releaseGroupEntry({ mbid: uuid(1), name: 'In Rainbows' }),
    ]);
    expect(artist).toMatchObject({
      kind: 'artist',
      providerId: RADIOHEAD,
      title: 'Radiohead',
      subtitle: 'United Kingdom',
      genres: ['alternative rock'],
      tags: ['british'],
    });
    expect(artistFromEntries(GUEST, [releaseGroupEntry({ mbid: uuid(1), name: 'x' })])).toBeNull();
  });

  it('maps songs with every credited artist and the same-song key of the main one', () => {
    const song = songFromEntry(
      recordingEntry({
        mbid: uuid(10),
        name: 'Karma Police (Live)',
        users: 283512,
        artists: [
          { mbid: RADIOHEAD, name: 'Radiohead' },
          { mbid: GUEST, name: 'Guest' },
        ],
      }),
    );
    expect(song).toMatchObject({
      kind: 'song',
      providerId: uuid(10),
      subtitle: 'Radiohead & Guest',
      creatorIds: [`musicbrainz:artist:${RADIOHEAD}`, `musicbrainz:artist:${GUEST}`],
      matchKey: `karma police|musicbrainz:artist:${RADIOHEAD}`,
      popularity: 283512,
    });
    expect(song.thumbUrl).toContain('-250.jpg');
  });
});
