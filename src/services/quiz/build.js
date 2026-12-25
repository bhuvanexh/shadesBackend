import { DECOYS, PAIRS } from './bank.js';

// "How well do you know @name?" (Phase 55, spec §11.6): questions made from the owner's own lists and
// the either-ors they tapped. Fixed rules, no AI. Pure: `rand` is passed in.

export const TASTE_MAX = 5;
export const PAIRS_ASKED = 5;

const plain = (s) =>
  String(s || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^\p{L}\p{N}]+/gu, '');

export const shuffled = (list, rand) => {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rand() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
};

const WORD = {
  artist: 'artist',
  album: 'album',
  song: 'song',
  film: 'film',
  director: 'director',
  book: 'book',
  author: 'author',
};
// The lists people know each other by come first.
const ORDER = ['film', 'artist', 'song', 'book', 'director', 'album', 'author'];

/** Shades (getShadesFor) → { kind: [titles, best first] }. */
export const picksByKind = (shades) => {
  const out = {};
  for (const s of shades)
    for (const entries of Object.values(s.lists))
      for (const { item } of entries)
        if (item?.title && !(out[item.kind] || []).includes(item.title))
          (out[item.kind] ||= []).push(item.title);
  return out;
};

const question = (id, prompt, right, wrong, rand) => {
  const options = shuffled([right, ...wrong], rand);
  return { id, prompt, options, answer: options.indexOf(right) };
};

/** Questions about their lists, up to TASTE_MAX: one per list first, then a second kind of question. */
export const tasteQuestions = (username, picks, rand) => {
  const known = new Set(
    Object.values(picks)
      .flat()
      .map((t) => plain(t)),
  );
  const decoys = Object.fromEntries(
    Object.entries(DECOYS).map(([kind, words]) => [
      kind,
      shuffled(
        words.split('|').filter((w) => !known.has(plain(w))),
        rand,
      ),
    ]),
  );
  const take = (kind, n) => decoys[kind].splice(0, n);
  const kinds = ORDER.filter((k) => picks[k]?.length);
  const first = kinds.map((kind) => {
    const [top, second] = picks[kind];
    // Their #2 stands next to their #1, so knowing the list isn't quite enough.
    const wrong = second ? [second, ...take(kind, 2)] : take(kind, 3);
    return question(
      `top-${kind}`,
      second ? `@${username}’s #1 ${WORD[kind]}?` : `Which ${WORD[kind]} did @${username} pick?`,
      top,
      wrong,
      rand,
    );
  });
  const more = kinds
    .filter((kind) => picks[kind].length >= 4)
    .map((kind) =>
      question(
        `odd-${kind}`,
        `Which ${WORD[kind]} is NOT on @${username}’s list?`,
        take(kind, 1)[0],
        picks[kind].slice(1, 4),
        rand,
      ),
    );
  return [...first, ...more].slice(0, TASTE_MAX);
};

/** The either-ors this owner is asked, different people get different ones. */
export const pairsFor = (rand) => shuffled(PAIRS, rand).slice(0, PAIRS_ASKED);

const pairById = new Map(PAIRS.map((p) => [p.id, p]));
export const isPair = (id) => pairById.has(id);

/** { chai: 'a', … } → questions. */
export const pairQuestions = (username, answers) =>
  Object.entries(answers).map(([id, side]) => {
    const p = pairById.get(id);
    return {
      id: `pair-${id}`,
      prompt: `@${username} would pick…`,
      options: [p.a, p.b],
      answer: side === 'a' ? 0 : 1,
    };
  });

/** Taste questions with the either-ors dealt between them, so it never feels like a form. */
export const interleave = (a, b) => {
  const out = [];
  for (let i = 0; i < Math.max(a.length, b.length); i += 1) {
    if (a[i]) out.push(a[i]);
    if (b[i]) out.push(b[i]);
  }
  return out;
};

export const scoreOf = (questions, answers) =>
  questions.reduce((n, q, i) => n + (answers[i] === q.answer ? 1 : 0), 0);
