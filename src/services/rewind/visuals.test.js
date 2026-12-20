import { describe, expect, it } from 'vitest';
import {
  TEMPLATE_IDS,
  checkParams,
  commonsTitle,
  giphyIdFrom,
  isFreeLicence,
  templateFor,
  youtubeId,
} from './visuals.js';

describe('rewind visuals: templates', () => {
  it('has the 13 templates', () => {
    expect(TEMPLATE_IDS).toHaveLength(13);
  });
  it('checks parameters and fills defaults', () => {
    expect(checkParams('ticker', { to: 500, unit: 'episodes' })).toMatchObject({
      ok: true,
      value: { from: 0, to: 500, unit: 'episodes', label: '' },
    });
    expect(checkParams('metro', { line: 'red', stations: ['Shahdara'] }).ok).toBe(false);
    expect(checkParams('metro', { line: 'purple', stations: ['a', 'b'] }).ok).toBe(false);
    expect(checkParams('scoreboard', { left: 'India', score: '143', effect: 'sandstorm' }).ok).toBe(
      true,
    );
    expect(checkParams('nope', {}).ok).toBe(false);
  });
  it('drops parameters a template does not take', () => {
    expect(checkParams('record', { anything: 1 }).value).toEqual({});
  });
  it('losses and tragedies are always remember', () => {
    expect(templateFor('loss', 'sticker')).toBe('remember');
    expect(templateFor('tragedy', 'ticker')).toBe('remember');
    expect(templateFor('film', 'poster')).toBe('poster');
  });
});

describe('rewind visuals: links and licences', () => {
  it('free licences only', () => {
    for (const l of ['CC0', 'Public domain', 'CC BY-SA 4.0', 'CC BY 2.0', 'PD-USGov'])
      expect(isFreeLicence(l)).toBe(true);
    for (const l of ['Fair use', 'Non-free', '', 'All rights reserved', 'CC BY-NC 2.0'])
      expect(isFreeLicence(l)).toBe(false);
  });
  it('reads ids from YouTube, GIPHY and Commons links', () => {
    expect(youtubeId('https://www.youtube.com/watch?v=9yGukg6SSZ4')).toBe('9yGukg6SSZ4');
    expect(youtubeId('https://youtu.be/9yGukg6SSZ4')).toBe('9yGukg6SSZ4');
    expect(youtubeId('https://www.youtube.com/watch?v=short')).toBeNull();
    expect(giphyIdFrom('https://giphy.com/gifs/coffee-whisk-AbC123xyz')).toBe('AbC123xyz');
    expect(giphyIdFrom('https://giphy.com/gifs/AbC123xyz')).toBe('AbC123xyz');
    expect(giphyIdFrom('https://example.com/x')).toBeNull();
    expect(commonsTitle('https://commons.wikimedia.org/wiki/File:Dalgona_coffee.jpg')).toBe(
      'File:Dalgona coffee.jpg',
    );
    expect(commonsTitle('https://en.wikipedia.org/wiki/File:X.jpg')).toBeNull();
  });
});
