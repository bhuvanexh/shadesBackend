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
  it('still blocks swearing', () => {
    expect(isProfane('what the fuck')).toBe(true);
    expect(isProfane('')).toBe(false);
  });
});
