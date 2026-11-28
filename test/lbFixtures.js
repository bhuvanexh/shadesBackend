// ListenBrainz-shaped fixtures (copied from the real response shapes, trimmed), for the importer
// and reconcile tests. Ids are made up but valid UUIDs.
export const RADIOHEAD = 'a74b1b7f-71a5-4011-9441-d0b5e4122711';
export const KUHAD = '11111111-1111-1111-1111-111111111111';
export const GUEST = '99999999-9999-9999-9999-999999999999';

const uuid = (n) => `00000000-0000-0000-0000-${String(n).padStart(12, '0')}`;

export const releaseGroupEntry = ({
  mbid,
  name,
  type = 'Album',
  date = '2007-10-10',
  users = 1000,
  artist = { mbid: RADIOHEAD, name: 'Radiohead', area: 'United Kingdom' },
  caa = true,
}) => ({
  artist: {
    artists: [{ artist_mbid: artist.mbid, name: artist.name, area: artist.area, join_phrase: '' }],
    name: artist.name,
  },
  release_group: {
    name,
    type,
    date,
    caa_id: caa ? 14926982777 : null,
    caa_release_mbid: caa ? '1a33443c-3fff-450f-8298-efbc65659d32' : null,
  },
  release_group_mbid: mbid,
  tag: {
    artist: [
      { artist_mbid: artist.mbid, count: 3, genre_mbid: uuid(900), tag: 'alternative rock' },
      { artist_mbid: artist.mbid, count: 1, tag: 'british' },
    ],
    release_group: [{ count: 2, genre_mbid: uuid(901), tag: 'art rock' }],
  },
  total_listen_count: users * 10,
  total_user_count: users,
});

export const recordingEntry = ({
  mbid,
  name,
  users = 500,
  artists = [{ mbid: RADIOHEAD, name: 'Radiohead' }],
}) => ({
  artist_mbids: artists.map((a) => a.mbid),
  artist_name: artists.map((a) => a.name).join(' & '),
  artists: artists.map((a, i) => ({
    artist_credit_name: a.name,
    artist_mbid: a.mbid,
    join_phrase: i < artists.length - 1 ? ' & ' : '',
  })),
  caa_id: 43287476628,
  caa_release_mbid: '30702389-5c67-4438-9ea0-2351c8de0f1d',
  recording_mbid: mbid,
  recording_name: name,
  tags: [
    { count: 13, genre_mbid: uuid(902), tag: 'alternative rock' },
    { count: 1, tag: 'lush' },
  ],
  total_listen_count: users * 10,
  total_user_count: users,
});

export { uuid };
