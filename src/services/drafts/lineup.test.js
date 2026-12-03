import { describe, expect, it } from 'vitest';
import { imageBudget, looksLikeLineup } from './lineup.js';

describe('looksLikeLineup', () => {
  it('spots weekly line-ups', () => {
    expect(
      looksLikeLineup(
        'This week, Delhi NCR has plans… and one BIG celebration! From Sunday brunches and badminton sessions to football…',
      ),
    ).toBe(true);
    expect(looksLikeLineup('Swipe for all our plans')).toBe(true);
    expect(looksLikeLineup('Trivia on Thursday, chess on Sunday')).toBe(true);
    expect(looksLikeLineup('Book club 6th Dec, board games 8th December')).toBe(true);
  });
  it('leaves single events and recaps alone', () => {
    expect(looksLikeLineup('📅 Sunday, 6 December ⏰ 5:30 PM 📍 PCO, Vasant Vihar')).toBe(false);
    expect(looksLikeLineup('Our 184th Edition was recapped by one of our readers')).toBe(false);
    expect(looksLikeLineup('')).toBe(false);
  });
});

describe('imageBudget', () => {
  const lineup = 'This week at ATF: something every day';
  it('reads more slides only for a long line-up carousel', () => {
    expect(imageBudget({ caption: lineup, imageCount: 16, max: 4, lineupMax: 12 })).toBe(12);
    expect(imageBudget({ caption: lineup, imageCount: 4, max: 4, lineupMax: 12 })).toBe(4);
    expect(imageBudget({ caption: 'Chess on 6 Dec', imageCount: 16, max: 4, lineupMax: 12 })).toBe(4);
    // AI_MAX_IMAGES=0 means captions only, line-up or not.
    expect(imageBudget({ caption: lineup, imageCount: 16, max: 0, lineupMax: 12 })).toBe(0);
  });
});
