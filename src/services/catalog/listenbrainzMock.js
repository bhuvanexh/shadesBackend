// Offline ListenBrainz for tests and development without network (CATALOG_PROVIDER_MOCK=true).
// Same function names and response shapes as listenbrainz.js. Empty until a test sets fixtures.

let fixtures = { sitewide: {}, releaseGroups: {}, recordings: {}, popularity: {} };
export const calls = [];

export const BATCH_MAX = 1000;

export const sitewide = async (entity, { range = 'all_time', offset = 0 } = {}) => {
  calls.push(['sitewide', entity, range]);
  if (offset > 0) return [];
  return fixtures.sitewide?.[entity]?.[range] || fixtures.sitewide?.[entity]?.all_time || [];
};

export const topReleaseGroupsForArtist = async (mbid) => {
  calls.push(['release-groups', mbid]);
  return fixtures.releaseGroups?.[mbid] || [];
};

export const topRecordingsForArtist = async (mbid) => {
  calls.push(['recordings', mbid]);
  return fixtures.recordings?.[mbid] || [];
};

export const popularity = async (kind, mbids) => {
  calls.push(['popularity', kind, mbids.length]);
  const table = fixtures.popularity?.[kind] || {};
  return new Map(mbids.filter((id) => table[id] != null).map((id) => [id, table[id]]));
};

/** Test hook. */
export const __setListenBrainzFixtures = (next) => {
  fixtures = { sitewide: {}, releaseGroups: {}, recordings: {}, popularity: {}, ...next };
  calls.length = 0;
};
