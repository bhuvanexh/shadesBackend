import { describe, expect, it } from 'vitest';
import { canViewFullProfile } from './permissions.js';

describe('canViewFullProfile', () => {
  it('needs an account and at least one filled shade', () => {
    expect(canViewFullProfile(null, { filledShades: 3 })).toBe(false);
    expect(canViewFullProfile({ role: 'guest' }, { filledShades: 0 })).toBe(false);
    expect(canViewFullProfile({ role: 'guest' }, { filledShades: 1 })).toBe(true);
    expect(canViewFullProfile({ role: 'user' }, { filledShades: 2 })).toBe(true);
    expect(canViewFullProfile({ role: 'admin' }, { filledShades: 1 })).toBe(true);
  });

  it('refuses disabled accounts and unknown roles', () => {
    expect(canViewFullProfile({ role: 'user', isActive: false }, { filledShades: 1 })).toBe(false);
    expect(canViewFullProfile({ role: 'visitor' }, { filledShades: 1 })).toBe(false);
  });
});
