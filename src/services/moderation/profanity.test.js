import { describe, expect, it } from 'vitest';
import { isProfane } from './profanity.js';

describe('isProfane', () => {
  it('lets kind, everyday messages through (God bless you)', () => {
    expect(
      isProfane(
        'i found my soul mate from this platform. thank you who ever the owner is, god bless you 😄',
      ),
    ).toBe(false);
    expect(isProfane('oh my god, what a gig')).toBe(false);
  });
  it('lets the mild everyday words through', () => {
    for (const w of ['hell', 'damn', 'crap', 'bloody', 'poop', 'butt', 'sex', 'sexy', 'ass'])
      expect(isProfane(`well, that was ${w} good`), w).toBe(false);
  });
  it('still blocks swearing', () => {
    expect(isProfane('what the fuck')).toBe(true);
    expect(isProfane('you asshole')).toBe(true);
    expect(isProfane('')).toBe(false);
  });
});
