import { describe, expect, it } from 'vitest';
import { checkPronouns, checkSocials, checkUsername } from './profileRules.js';

describe('checkUsername', () => {
  it('accepts lowercase letters, numbers, _ and . and normalises case', () => {
    expect(checkUsername('Riya_Reads.22')).toEqual({ ok: true, username: 'riya_reads.22' });
  });

  it.each([
    ['ab', 'too short'],
    ['a'.repeat(21), 'too long'],
    ['riya reads', 'space'],
    ['riya-reads', 'hyphen'],
    ['rïya', 'non-ascii'],
    ['_riya', 'leading underscore'],
    ['riya.', 'trailing dot'],
    ['ri..ya', 'repeated separator'],
  ])('rejects %s (%s)', (name) => {
    expect(checkUsername(name).ok).toBe(false);
  });

  it('rejects reserved names, including with separators', () => {
    expect(checkUsername('admin').ok).toBe(false);
    expect(checkUsername('ad_min').ok).toBe(false);
    expect(checkUsername('shades').ok).toBe(false);
  });

  it('rejects profanity even when glued to separators or digits', () => {
    expect(checkUsername('shit').ok).toBe(false);
    expect(checkUsername('shit_99').ok).toBe(false);
    expect(checkUsername('big.shit').ok).toBe(false);
  });
});

describe('checkPronouns', () => {
  it('accepts presets, custom values and empty', () => {
    expect(checkPronouns('They/Them')).toEqual({ ok: true, pronouns: 'they/them' });
    expect(checkPronouns('she/they')).toEqual({ ok: true, pronouns: 'she/they' });
    expect(checkPronouns('')).toEqual({ ok: true, pronouns: null });
    expect(checkPronouns(null)).toEqual({ ok: true, pronouns: null });
  });

  it('rejects long, odd-character or profane pronouns', () => {
    expect(checkPronouns('x'.repeat(21)).ok).toBe(false);
    expect(checkPronouns('<b>hi</b>').ok).toBe(false);
    expect(checkPronouns('shit/head').ok).toBe(false);
  });
});

describe('checkSocials', () => {
  it('normalises handles pasted as @names or profile URLs', () => {
    const result = checkSocials({
      instagram: '@riya.reads',
      letterboxd: 'https://letterboxd.com/riyafilms/',
      x: 'https://x.com/riya_x',
      discord: 'Riya.Disc',
    });
    expect(result).toEqual({
      ok: true,
      socials: {
        instagram: 'riya.reads',
        letterboxd: 'riyafilms',
        x: 'riya_x',
        discord: 'riya.disc',
      },
    });
  });

  it('accepts Spotify profile/playlist and Goodreads URLs, and clears with empty strings', () => {
    const result = checkSocials({
      spotify: 'https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M?si=abc',
      goodreads: 'https://www.goodreads.com/user/show/12345-riya',
      other: '',
    });
    expect(result.ok).toBe(true);
    expect(result.socials.other).toBe('');
  });

  it('accepts Apple Music profile and playlist links in the music field', () => {
    for (const url of [
      'https://music.apple.com/profile/riya.listens',
      'https://music.apple.com/in/playlist/late-night/pl.u-abc123',
      'https://music.apple.com/playlist/pl.u-abc123?l=en',
    ]) {
      expect(checkSocials({ spotify: url })).toEqual({ ok: true, socials: { spotify: url } });
    }
  });

  it('rejects other Apple Music links and lookalike hosts, with a helpful message', () => {
    for (const url of [
      'https://music.apple.com/in/album/x/1234',
      'https://music.apple.com/',
      'http://music.apple.com/profile/riya',
      'https://evil.example/music.apple.com/profile/riya',
    ]) {
      const result = checkSocials({ spotify: url });
      expect(result.ok).toBe(false);
      expect(result.errors.spotify).toMatch(/Spotify or Apple Music/);
    }
  });

  it('rejects wrong hosts, bad handles and unknown keys', () => {
    const result = checkSocials({
      spotify: 'https://evil.example/playlist/1',
      x: 'this_handle_is_way_too_long',
      tiktok: 'riya',
    });
    expect(result.ok).toBe(false);
    expect(Object.keys(result.errors).sort()).toEqual(['spotify', 'tiktok', 'x']);
  });
});
