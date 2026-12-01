import { describe, expect, it } from 'vitest';
import { normalizeInstagram, normalizeWebsite, normalizeWhatsapp, slugify } from './groupLinks.js';

describe('normalizeInstagram', () => {
  it('accepts handles and profile links', () => {
    expect(normalizeInstagram('@Delhi.Runners')).toBe('delhi.runners');
    expect(normalizeInstagram('delhi_runners')).toBe('delhi_runners');
    expect(normalizeInstagram('https://www.instagram.com/delhi.runners/?hl=en')).toBe(
      'delhi.runners',
    );
    expect(normalizeInstagram('instagram.com/books.and.chai')).toBe('books.and.chai');
    expect(normalizeInstagram('')).toBe('');
  });
  it('rejects anything else', () => {
    expect(normalizeInstagram('https://evil.example/delhi')).toBeNull();
    expect(normalizeInstagram('has space')).toBeNull();
    expect(normalizeInstagram('.dot')).toBeNull();
    expect(normalizeInstagram('a'.repeat(31))).toBeNull();
  });
});

describe('normalizeWhatsapp', () => {
  it('accepts group invites and channels over https', () => {
    expect(normalizeWhatsapp('https://chat.whatsapp.com/AbCdEf1234567890')).toBe(
      'https://chat.whatsapp.com/AbCdEf1234567890',
    );
    expect(normalizeWhatsapp('https://whatsapp.com/channel/0029VaAbCdEf12345')).toBe(
      'https://whatsapp.com/channel/0029VaAbCdEf12345',
    );
    expect(normalizeWhatsapp('')).toBe('');
  });
  it('accepts any http(s) link', () => {
    expect(normalizeWhatsapp('https://wa.me/919999999999')).toBe('https://wa.me/919999999999');
    expect(normalizeWhatsapp('https://t.me/delhiruns')).toBe('https://t.me/delhiruns');
    expect(normalizeWhatsapp('http://example.com/join')).toBe('http://example.com/join');
  });
  it('rejects non-web schemes and junk', () => {
    expect(normalizeWhatsapp('javascript:alert(1)')).toBeNull();
    expect(normalizeWhatsapp('not a link')).toBeNull();
  });
});

describe('normalizeWebsite and slugify', () => {
  it('keeps https sites only', () => {
    expect(normalizeWebsite('https://runclub.in/about')).toBe('https://runclub.in/about');
    expect(normalizeWebsite('http://runclub.in')).toBeNull();
    expect(normalizeWebsite('javascript:alert(1)')).toBeNull();
    expect(normalizeWebsite('')).toBe('');
  });
  it('makes url-safe slugs', () => {
    expect(slugify('Delhi Run Club!')).toBe('delhi-run-club');
    expect(slugify('  Café   Poetry  ')).toBe('cafe-poetry');
    expect(slugify('!!!')).toBe('group');
  });
});
