import { describe, expect, it } from 'vitest';
import { cleanForMatch, hasEmail, hasPhoneNumber, hasSlur, lightCheck } from './lightFilter.js';

describe('light filter', () => {
  it('lets everyday swearing through', () => {
    for (const t of [
      'this album is fucking perfect',
      'holy shit what a film',
      'the villain is such an asshole',
      'bc kya gaana hai',
      'class act, assassin vibes',
      'watch it, you will cry like hell',
    ])
      expect(lightCheck(t)).toBeNull();
  });

  it('blocks slurs, with letter swaps and stretched letters', () => {
    expect(hasSlur('you f4gg0t')).toBe(true);
    expect(hasSlur('FAGGGGOT')).toBe(true);
    expect(hasSlur('such a retard')).toBe(true);
    expect(hasSlur('chamar')).toBe(true);
    expect(lightCheck('i will rape you')).toBe('slur');
  });

  it('does not match slurs inside other words', () => {
    expect(hasSlur('a classic Scunthorpe problem')).toBe(false);
    expect(hasSlur('cocoon')).toBe(false);
    expect(hasSlur('a film about rape and justice')).toBe(false);
  });

  it('blocks Indian phone numbers in any format', () => {
    for (const t of [
      'call 9876543210',
      '+91 98765 43210',
      '098765-43210',
      'whatsapp 98.765.432.10',
      'landline 011-2345 6789',
    ])
      expect(hasPhoneNumber(t)).toBe(true);
  });

  it('allows years, prices and short numbers', () => {
    for (const t of ['released in 1998', '₹399 a month', 'track 12 of 14', 'top 5', '2008-2012'])
      expect(hasPhoneNumber(t)).toBe(false);
  });

  it('blocks email addresses but allows links', () => {
    expect(hasEmail('mail me at riya@example.com')).toBe(true);
    expect(lightCheck('listen https://youtu.be/abc123 on loop')).toBeNull();
    expect(lightCheck('@riya_sings on insta')).toBeNull();
  });

  it('cleans text for matching', () => {
    expect(cleanForMatch('  Ré-TARD!!  ')).toBe('retard');
    expect(hasSlur('f.a.g')).toBe(true);
    expect(hasSlur('n1gg@')).toBe(true);
  });
});
