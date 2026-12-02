import BadWords from 'bad-words';

const filter = new BadWords();
// "God bless you" is a kind thing to say, not an insult (Phase 27, owner). The word list is meant for
// slurs and swearing, so everyday religious words stay out of it.
filter.removeWords('god', 'gods');

export const isProfane = (text) => {
  if (typeof text !== 'string' || !text.trim()) return false;
  return filter.isProfane(text);
};

export const clean = (text) => {
  if (typeof text !== 'string' || !text.trim()) return text;
  return filter.clean(text);
};
