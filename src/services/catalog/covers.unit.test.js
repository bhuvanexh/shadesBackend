import { describe, expect, it } from 'vitest';
import { isAppleCover, isSlowCover, needsBetterCover } from './covers.js';

describe('cover sources', () => {
  it('knows Cover Art Archive and archive.org covers are slow', () => {
    expect(isSlowCover('https://coverartarchive.org/release-group/abc/front-250')).toBe(true);
    expect(isSlowCover('https://archive.org/download/mbid-1/mbid-1-2_thumb250.jpg')).toBe(true);
    expect(isSlowCover('https://ia800000.us.archive.org/1/items/x/y.jpg')).toBe(true);
  });
  it('does not call other covers slow', () => {
    expect(isSlowCover('https://is1-ssl.mzstatic.com/image/thumb/a/300x300bb.jpg')).toBe(false);
    expect(isSlowCover('https://image.tmdb.org/t/p/w92/x.jpg')).toBe(false);
    expect(isSlowCover('https://covers.openlibrary.org/b/id/1-S.jpg')).toBe(false);
    expect(isSlowCover('https://example.com/archive.org/x.jpg')).toBe(false);
    expect(isSlowCover(null)).toBe(false);
  });
  it('recognises Apple covers', () => {
    expect(isAppleCover('https://is1-ssl.mzstatic.com/image/thumb/a/300x300bb.jpg')).toBe(true);
    expect(isAppleCover('https://is5-ssl.mzstatic.com/x.jpg')).toBe(true);
    expect(isAppleCover('https://evil.example/is1-ssl.mzstatic.com/x.jpg')).toBe(false);
    expect(isAppleCover('')).toBe(false);
  });
  it('asks Mongo for missing or slow covers', () => {
    expect(needsBetterCover().$or).toHaveLength(3);
  });
});
