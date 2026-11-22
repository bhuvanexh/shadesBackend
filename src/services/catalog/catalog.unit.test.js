import { describe, expect, it } from 'vitest';
import { normalizeText, songMatchKey, songTitleKey, topNames, yearFrom } from './normalize.js';
import { queryFor } from './musicbrainz.js';
import { buildEmbeddingText } from '../shades/embeddingText.js';
import { createPacer } from './http.js';

describe('normalisation', () => {
  it('normalises text for "add as text" and caching', () => {
    expect(normalizeText('  Pâris, Texas! ')).toBe('paris texas');
    expect(normalizeText('Raag   DARBARI')).toBe('raag darbari');
    // Devanagari vowel signs survive.
    expect(normalizeText('गोदान')).toBe('गोदान');
  });

  it('treats versions of a song as the same song', () => {
    expect(songTitleKey('Kasoor (Live)')).toBe('kasoor');
    expect(songTitleKey('Holocene - 2011 Remastered')).toBe('holocene');
    expect(songTitleKey('Let It Happen')).toBe('let it happen');
    expect(songMatchKey('Kasoor (Acoustic)', 'mb:a')).toBe(songMatchKey('Kasoor', 'mb:a'));
    expect(songMatchKey('Kasoor', null)).toBeNull();
  });

  it('parses years and ranks tag names', () => {
    expect(yearFrom('1984-05-19')).toBe(1984);
    expect(yearFrom('')).toBeNull();
    expect(
      topNames([
        { name: 'Rock', count: 1 },
        { name: 'indie', count: 5 },
        { name: 'rock', count: 0 },
      ]),
    ).toEqual(['indie', 'rock']);
  });
});

describe('MusicBrainz query building', () => {
  it('escapes Lucene syntax and boosts the exact phrase', () => {
    const q = queryFor('album', 'in rainbows');
    expect(q).toContain('releasegroup:"in rainbows"^4');
    expect(q).toContain('primarytype:album');
    expect(queryFor('song', 'ac/dc: (live)')).not.toMatch(/[^\\][/:()]live/);
    expect(queryFor('artist', 'radioh')).toContain('artist:(radioh*)');
  });
});

describe('embedding text (only used when SHADE_EMBEDDINGS=true)', () => {
  it('excludes TMDb items, whose terms reserve AI uses', () => {
    const items = [
      { _id: 'a', provider: 'musicbrainz', title: 'Mitski', creatorNames: [], genres: ['indie'] },
      { _id: 'f', provider: 'tmdb', title: 'Paris, Texas', creatorNames: ['Wim Wenders'] },
    ];
    const text = buildEmbeddingText(
      { lists: { artists: [{ itemId: 'a', rank: 1 }], films: [{ itemId: 'f', rank: 1 }] } },
      items,
    );
    expect(text).toContain('Mitski');
    expect(text).not.toContain('Paris');
  });
});

describe('provider pacing', () => {
  it('spaces calls and fails fast when too many are waiting', async () => {
    const pace = createPacer({ name: 'Test', minIntervalMs: 30, maxQueue: 2 });
    const times = [];
    const call = () => pace(async () => times.push(Date.now()));
    const runs = [call(), call()];
    await expect(call()).rejects.toMatchObject({ code: 'CATALOG_BUSY' });
    await Promise.all(runs);
    expect(times[1] - times[0]).toBeGreaterThanOrEqual(25);
  });
});
