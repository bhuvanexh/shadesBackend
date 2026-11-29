// Which covers are slow, which are fast (Phase 12d). Pure, so it is unit-tested.
//
// Apple's CDN answers in about 60 ms. Cover Art Archive (MusicBrainz's covers) goes through two
// redirects to archive.org and takes about 3 s. An album picked from MusicBrainz keeps its slow
// cover even when Apple has the same album, so those are upgraded to Apple's (coverUpgrade.js).

const SLOW = /(?:^|\/\/)(?:[\w-]+\.)*(?:coverartarchive|archive)\.org\//i;
const APPLE = /^https:\/\/is\d+-ssl\.mzstatic\.com\//i;

export const isSlowCover = (url) => SLOW.test(String(url || ''));
export const isAppleCover = (url) => APPLE.test(String(url || ''));

/** Mongo filter for items whose cover is missing or slow. */
export const needsBetterCover = () => ({
  $or: [{ thumbUrl: null }, { thumbUrl: '' }, { thumbUrl: SLOW }],
});
