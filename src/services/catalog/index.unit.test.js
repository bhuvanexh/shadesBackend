import { describe, expect, it } from 'vitest';
import {
  cleanText,
  cleanTitle,
  editDistance,
  isNearDuplicate,
  queryTokens,
  searchKeysFor,
  splitTyped,
  typedKey,
} from './normalize.js';
import { derivedFields, rankScore } from './derived.js';

describe('stronger cleaning (Phase 12)', () => {
  it('drops case, accents, punctuation, a leading "the" and turns & into and', () => {
    expect(cleanText('The Local Train')).toBe('local train');
    expect(cleanText('Simon & Garfunkel')).toBe('simon and garfunkel');
    expect(cleanText('Beyoncé!')).toBe('beyonce');
    expect(cleanText('The')).toBe('the');
    expect(cleanText('Theme')).toBe('theme');
  });

  it('removes version noise and featured artists from songs and albums only', () => {
    expect(cleanTitle('song', 'Kasoor (Remastered)')).toBe('kasoor');
    expect(cleanTitle('song', 'Holocene - 2011 Remastered')).toBe('holocene');
    expect(cleanTitle('song', 'Brown Munde ft. Gurinder Gill')).toBe('brown munde');
    expect(cleanTitle('song', 'Excuses (feat. Gurlez Akhtar)')).toBe('excuses');
    expect(cleanTitle('artist', 'Live')).toBe('live');
  });

  it('splits typed "title - artist" and "title by artist"', () => {
    expect(splitTyped('song', 'Kasoor - Prateek Kuhad')).toEqual({
      title: 'kasoor',
      artist: 'prateek kuhad',
    });
    expect(splitTyped('album', 'In Rainbows – Radiohead')).toEqual({
      title: 'in rainbows',
      artist: 'radiohead',
    });
    expect(splitTyped('song', 'Kasoor by Prateek Kuhad')).toEqual({
      title: 'kasoor',
      artist: 'prateek kuhad',
    });
    expect(splitTyped('song', 'Holocene - 2011 Remastered')).toBeNull();
    expect(splitTyped('artist', 'Shankar - Ehsaan - Loy')).toBeNull();
    expect(splitTyped('song', 'Yesterday')).toBeNull();
  });

  it('gives the same typed key for the same thing written differently', () => {
    expect(typedKey('song', 'Kasoor - Prateek Kuhad')).toBe(
      typedKey('song', 'kasoor by prateek kuhad'),
    );
    expect(typedKey('song', 'KASOOR (Live) — Prateek Kuhad')).toBe('kasoor|prateek kuhad');
    expect(typedKey('artist', 'The Local Train')).toBe(typedKey('artist', 'local train!'));
    expect(typedKey('song', 'Yesterday')).toBe('yesterday');
  });
});

describe('prefix search keys', () => {
  it('indexes 1–10 character prefixes of every word of title, artists and aliases', () => {
    const keys = searchKeysFor(['Karma Police', 'Radiohead']);
    for (const k of ['k', 'ka', 'karma', 'p', 'police', 'r', 'radio', 'radiohead']) {
      expect(keys).toContain(k);
    }
    expect(keys).not.toContain('radiohead ');
    expect(searchKeysFor(['Supercalifragilistic'])).toContain('supercalif');
    expect(searchKeysFor(['Supercalifragilistic'])).not.toContain('supercalifr');
    expect(searchKeysFor(['Simon & Garfunkel'])).toContain('and');
  });

  it('keeps Devanagari prefixes consistent between indexing and querying', () => {
    const keys = searchKeysFor(['गोदान']);
    for (const token of queryTokens('गोद')) expect(keys).toContain(token);
  });

  it('turns a query into unique tokens, longest first, capped at 10 characters', () => {
    expect(queryTokens('in rainb')).toEqual(['rainb', 'in']);
    expect(queryTokens('  Radiohead   radiohead ')).toEqual(['radiohead']);
    expect(queryTokens('supercalifragilistic')).toEqual(['supercalif']);
    expect(queryTokens('')).toEqual([]);
  });
});

describe('near duplicates', () => {
  it('measures edit distance with an early exit', () => {
    expect(editDistance('kuhad', 'kuhaad')).toBe(1);
    expect(editDistance('kitten', 'sitting')).toBe(3);
    expect(editDistance('a', 'abcdefgh', 2)).toBe(3);
  });

  it('flags typos, not different short names', () => {
    expect(isNearDuplicate('prateek kuhad', 'prateek kuhaad')).toBe(true);
    expect(isNearDuplicate('arijit singh', 'arjit sing')).toBe(true);
    expect(isNearDuplicate('ritviz', 'ritvizz')).toBe(true);
    expect(isNearDuplicate('kk', 'kd')).toBe(false);
    expect(isNearDuplicate('raag', 'raga')).toBe(false);
    expect(isNearDuplicate('same', 'same')).toBe(false);
  });
});

describe('derived fields', () => {
  it('ranks by listeners, lifted by boost levels, never below the no-data floor', () => {
    expect(rankScore(0, 0)).toBe(100);
    expect(rankScore(900, 0)).toBe(1000);
    expect(rankScore(900, 1)).toBe(10000);
    expect(rankScore(900, 9)).toBe(rankScore(900, 3));
    expect(rankScore(-5, -1)).toBe(100);
  });

  it('gives typed items no search keys but a cleaned title', () => {
    const typed = derivedFields({ kind: 'song', provider: 'text', title: 'Kasoor (Live)' });
    expect(typed.searchKeys).toEqual([]);
    expect(typed.cleanTitle).toBe('kasoor');
    const verified = derivedFields({
      kind: 'song',
      provider: 'musicbrainz',
      title: 'Kasoor',
      creatorNames: ['Prateek Kuhad'],
      aliases: ['kasur'],
    });
    expect(verified.searchKeys).toEqual(expect.arrayContaining(['kas', 'prateek', 'kasur']));
  });
});
