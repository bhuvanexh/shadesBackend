// The instructions and answer shape for reading an organiser's post (Phase 31). The same JSON shape
// is asked of every provider; Gemini also gets it as a responseSchema.

const S = (type, extra = {}) => ({ type, nullable: true, ...extra });

const eventSchema = {
  type: 'object',
  properties: {
    kind: { type: 'string', enum: ['announcement', 'teaser'] },
    title: S('string'),
    summary: S('string'),
    type: S('string'),
    date: S('string'),
    start_time: S('string'),
    end_time: S('string'),
    repeat: S('string', { enum: ['once', 'daily', 'weekly', 'weekdays'] }),
    until: S('string'),
    venue_name: S('string'),
    address: S('string'),
    area: S('string'),
    city: S('string'),
    price_text: S('string'),
    how_to_join: S('string'),
    booking_url: S('string'),
    teaser_note: S('string'),
    missing: { type: 'array', items: { type: 'string' } },
    confidence: {
      type: 'object',
      properties: { date: { type: 'number' }, venue: { type: 'number' } },
      required: ['date', 'venue'],
    },
    evidence: S('string'),
  },
  required: ['kind', 'title', 'date', 'start_time', 'venue_name', 'missing', 'confidence'],
};

export const EXTRACTION_SCHEMA = Object.freeze({
  gemini: {
    type: 'object',
    properties: {
      post_kind: { type: 'string', enum: ['announcement', 'teaser', 'recap', 'not_event'] },
      events: { type: 'array', items: eventSchema },
    },
    required: ['post_kind', 'events'],
  },
});

const IST_DATE = (d) =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    weekday: 'long',
  }).format(d);

/**
 * The prompt for one post.
 *   handle     the account (or '' for a pasted post)
 *   postedAt   when it was published (Date), or null when unknown
 *   now        today (Date)
 *   types      our event type names, so the AI picks one of ours
 *   caption    the post's text
 *   imageCount how many images follow the text
 */
export const buildPrompt = ({ handle = '', postedAt = null, now = new Date(), types = [], caption = '', imageCount = 0 }) => {
  const ref = postedAt || now;
  return `You read social media posts by event organisers in Delhi NCR, India, and pull out the events they announce, for an events map.

POST
- Account: ${handle ? '@' + handle : 'unknown'}
- Published: ${postedAt ? IST_DATE(postedAt) : 'unknown'} (India time). Today is ${IST_DATE(now)}.
- ${imageCount ? `${imageCount} image(s) follow this text, numbered 1 to ${imageCount}. Read the text on them too (posters often hold the date, time and venue).` : 'No images.'}

RULES
1. Use only what the caption or images say. Never add facts from your own knowledge: no addresses, times, prices or venues you were not shown. If something is not stated, use null and add its field name to "missing".
2. post_kind: "announcement" when at least one upcoming event has its date or venue given; "teaser" when an event is mentioned but the details are elsewhere (story, DM, "comment X", link in bio); "recap" when it shows an event that already happened; "not_event" for anything else (ads, memes, reels without an event).
3. A recap or not_event post has "events": [].
4. One post can announce several events (a weekly line-up): give each its own entry.
5. Dates: "date" is YYYY-MM-DD in India time. Resolve "this Sunday", "6th Dec", "tomorrow" against the published date (${IST_DATE(ref)}); a date without a year is the next one on or after the published date.
6. Times: 24-hour "HH:MM" in India time. "5 PM onwards" means start_time "17:00" and end_time null. Never write "00:00" unless the post says midnight. No time stated means null.
7. repeat: "once" for a single date; "weekly" for "every Sunday" and the like (date = the first upcoming one); "daily"; "weekdays" for Monday to Friday. "until" is the last date (YYYY-MM-DD) only when stated.
8. title: the event's own name in plain English, no emojis or hashtags, at most 80 characters. summary: one or two plain sentences, at most 300 characters.
9. type: pick the closest of these, or null: ${types.length ? types.join(', ') : 'none listed'}.
10. venue_name: the place's name as written (e.g. "Flow Brew & Dine"). area: the locality as written (e.g. "Saket", "Golf Course Road"). city: Delhi, Gurgaon, Noida, Faridabad or Ghaziabad when stated or obvious from the area. address only if the post writes one.
11. price_text: the price as written ("₹499", "Free entry", "₹1,500 per couple"). how_to_join: how people sign up, as written ("comment CHESS", "link in bio", "tickets on District"). booking_url: a full https link only if one is written.
12. teaser_note: for a teaser, one short line on where the details are.
13. confidence: 0 to 1 for how sure you are of the date and of the venue. evidence: say where the date and venue came from ("caption", "image 2").
14. Captions may mix Hindi and English (Hinglish). Answer in English.

Answer with JSON only, in exactly this shape:
{"post_kind": "...", "events": [{"kind": "announcement|teaser", "title": "", "summary": "", "type": "", "date": "", "start_time": "", "end_time": "", "repeat": "", "until": "", "venue_name": "", "address": "", "area": "", "city": "", "price_text": "", "how_to_join": "", "booking_url": "", "teaser_note": "", "missing": [], "confidence": {"date": 0, "venue": 0}, "evidence": ""}]}

CAPTION:
${caption || '(no caption)'}`;
};

/** Throws when an answer doesn't have the basic shape (the chain then tries the next provider). */
export const assertExtractionShape = (data) => {
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('not an object');
  if (!['announcement', 'teaser', 'recap', 'not_event'].includes(data.post_kind))
    throw new Error('post_kind missing');
  if (!Array.isArray(data.events)) throw new Error('events missing');
};
