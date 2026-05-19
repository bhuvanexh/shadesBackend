import BadWords from 'bad-words';

const filter = new BadWords();

export const isProfane = (text) => {
  if (typeof text !== 'string' || !text.trim()) return false;
  return filter.isProfane(text);
};

export const clean = (text) => {
  if (typeof text !== 'string' || !text.trim()) return text;
  return filter.clean(text);
};
