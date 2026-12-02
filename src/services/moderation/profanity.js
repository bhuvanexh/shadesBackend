import BadWords from 'bad-words';

const filter = new BadWords();
// "God bless you" is a kind thing to say, not an insult (Phase 27, owner). Phase 28 (owner): the mild
// everyday words go too ("what the hell", "damn", "sexy"); real swearing, slurs and compounds such as
// "asshole" stay blocked.
filter.removeWords(
  'god',
  'gods',
  'hell',
  'damn',
  'crap',
  'bloody',
  'poop',
  'butt',
  'sex',
  'sexy',
  'ass',
);

export const isProfane = (text) => {
  if (typeof text !== 'string' || !text.trim()) return false;
  return filter.isProfane(text);
};

export const clean = (text) => {
  if (typeof text !== 'string' || !text.trim()) return text;
  return filter.clean(text);
};
