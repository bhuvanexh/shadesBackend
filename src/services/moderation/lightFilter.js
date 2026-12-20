import { SLUR_PHRASES, SLUR_WORDS } from '../../constants/slurs.js';

// The light filter for shooting stars (Phase 41 fireflies, Phase 43 stars, DECISIONS 2026-12-20). Pure. Unlike the main profanity filter
// (profanity.js, every other field), everyday swearing passes; slurs, threats of sexual violence,
// phone numbers and email addresses do not. Links are allowed.

const LEET = { 0: 'o', 1: 'i', 3: 'e', 4: 'a', 5: 's', 7: 't', '@': 'a', $: 's', '!': 'i' };

/** Lowercase, strip accents, undo letter swaps, squeeze repeated letters. */
export const cleanForMatch = (text) =>
  String(text ?? '')
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    // Letter swaps only in words that have a letter ('1998' stays a year), and a trailing '!!' or
    // '?' stays punctuation.
    .split(/\s+/)
    .map((w) =>
      /[a-z]/.test(w) ? w.replace(/[!?.]+$/, '').replace(/[013457@$!]/g, (c) => LEET[c] || c) : w,
    )
    .join(' ')
    // 're-tard', 'f.a.g': separators between letters don't split a word.
    .replace(/(?<=[a-z])[-._*](?=[a-z])/g, '')
    .replace(/([a-z])\1{2,}/g, '$1$1')
    // Keep Latin letters and Devanagari (Hindi written as Hindi); everything else is a space.
    .replace(/[^a-z\p{Script=Devanagari}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const words = new Set(SLUR_WORDS);
// "faggot" written "fagot" after squeezing three-plus letters to two still matches; also try one.
const single = (w) => w.replace(/([a-z])\1+/g, '$1');
const singleWords = new Set(SLUR_WORDS.map(single));

export const hasSlur = (text) => {
  const clean = cleanForMatch(text);
  if (!clean) return false;
  for (const w of clean.split(' ')) if (words.has(w) || singleWords.has(single(w))) return true;
  const padded = ` ${clean} `;
  return SLUR_PHRASES.some((p) => padded.includes(` ${p} `));
};

// Indian phone numbers: 10 digits starting 6–9, optionally after +91 / 91 / 0, with spaces, dots or
// dashes between digits. Landlines with an STD code (011-2345 6789) too: any run of 10+ digits.
export const hasPhoneNumber = (text) => {
  const s = String(text ?? '');
  // Join digits separated by single spaces, dots, dashes or brackets, then look at digit runs.
  const runs = s.replace(/(?<=\d)[\s.\-()]+(?=\d)/g, '').match(/\+?\d{8,}/g) || [];
  return runs.some((run) => {
    const d = run.replace(/^\+/, '');
    if (/^(?:91|0)?[6-9]\d{9}$/.test(d)) return true;
    return d.length >= 10 && d.length <= 13;
  });
};

export const hasEmail = (text) => /[^\s@]+@[^\s@]+\.[a-z]{2,}/i.test(String(text ?? ''));

/** → null when the text may go on a star, else the reason: 'slur' | 'phone' | 'email'. */
export const lightCheck = (text) => {
  if (hasSlur(text)) return 'slur';
  if (hasPhoneNumber(text)) return 'phone';
  if (hasEmail(text)) return 'email';
  return null;
};
