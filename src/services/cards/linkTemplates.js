import { readFileSync } from 'node:fs';
import { clip, h } from './render.js';
import { SIZES } from './templates.js';

// What a link looks like in a chat before anyone taps it (Phase 55, spec §11.4): 1200×630. The room and
// quiz images sit on a picture of a sample room in the owner's light, drawn by our own room engine; the
// neon sign is left blank in it so their own name can go there. The vote is a row of lit signs.

const DISPLAY = 'Rajdhani, Noto Sans Devanagari';
const BODY = 'Inter, Noto Sans Devanagari';

const ROOMS = {
  night: { text: '#ffffff', soft: '#d9cbe8', neon: '#ff5fa6', pill: '#ffd36b', ink: '#2a1408' },
  gold: { text: '#3a0f22', soft: '#5a2236', neon: '#ff4f86', pill: '#3a0f22', ink: '#ffe9d2' },
  rain: { text: '#ffffff', soft: '#c4dfe4', neon: '#ffb04a', pill: '#ffd36b', ink: '#2a1408' },
};
const roomOf = (skin) => ROOMS[skin] || ROOMS.night;

const files = new Map();
const backdrop = (skin) => {
  const id = ROOMS[skin] ? skin : 'night';
  if (!files.has(id)) {
    const jpg = readFileSync(new URL(`../../assets/rooms/${id}.jpg`, import.meta.url));
    files.set(id, `data:image/jpeg;base64,${jpg.toString('base64')}`);
  }
  return files.get(id);
};

const box = (style, ...children) => h('div', { style: { display: 'flex', ...style } }, ...children);
const text = (style, value) => h('div', { style }, value);
/** A size that keeps one line inside `width` (Rajdhani bold is about half as wide as it is tall). */
const fit = (value, width, max) =>
  Math.round(Math.min(max, width / (Math.max(1, [...value].length) * 0.52)));

const brand = (color) =>
  text({ fontFamily: DISPLAY, fontWeight: 700, fontSize: 34, letterSpacing: 1, color }, 'Shades');

const pill = (label, { pill: bg, ink }) =>
  box(
    {
      alignSelf: 'flex-start',
      marginTop: 'auto',
      padding: '14px 30px',
      borderRadius: 18,
      backgroundColor: bg,
      color: ink,
      fontFamily: DISPLAY,
      fontWeight: 700,
      fontSize: 34,
    },
    label,
  );

const onRoom = (skin, name, children) => {
  const c = roomOf(skin);
  const sign = clip(name, 18);
  return box(
    { width: SIZES.og.width, height: SIZES.og.height, position: 'relative', fontFamily: BODY },
    h('img', {
      src: backdrop(skin),
      width: SIZES.og.width,
      height: SIZES.og.height,
      style: { position: 'absolute', top: 0, left: 0 },
    }),
    // Their name on the wall, along the slope of it.
    name
      ? box(
          {
            position: 'absolute',
            left: 960,
            top: 101,
            width: 200,
            height: 40,
            alignItems: 'center',
            justifyContent: 'center',
            transform: 'skewY(17deg)',
            fontFamily: DISPLAY,
            fontWeight: 700,
            fontSize: Math.min(27, fit(sign, 170, 27)),
            color: '#fff0f6',
            textShadow: `0 0 6px ${c.neon}, 0 0 14px ${c.neon}`,
          },
          sign,
        )
      : null,
    box(
      {
        position: 'absolute',
        left: 60,
        top: 50,
        bottom: 54,
        width: 500,
        flexDirection: 'column',
        color: c.text,
      },
      brand(c.soft),
      ...children(c),
    ),
  );
};

/** A room: { skin, username, picks: [{ kind, title, cover }] }, their first pick on each wall. */
export const roomLinkCard = ({ skin, username, picks }) => {
  const title = `@${username}`;
  return onRoom(skin, title, (c) => [
    text(
      {
        fontFamily: DISPLAY,
        fontWeight: 700,
        fontSize: fit(title, 490, 84),
        lineHeight: 1.05,
        marginTop: 26,
      },
      title,
    ),
    text(
      { fontSize: 29, color: c.soft, marginTop: 4 },
      ['just moved in', 'made a room out of this'][picks.length] || 'made a room out of these',
    ),
    box(
      { flexDirection: 'column', gap: 16, marginTop: 30 },
      ...picks.slice(0, 3).map((p) =>
        box(
          { alignItems: 'center', gap: 20 },
          p.cover
            ? h('img', {
                src: p.cover,
                width: 92,
                height: 92,
                style: { width: 92, height: 92, borderRadius: 10, objectFit: 'cover' },
              })
            : box({ width: 8, height: 64, borderRadius: 4, backgroundColor: c.neon }),
          box(
            { flexDirection: 'column', width: 380 },
            text({ fontSize: 22, color: c.soft }, p.kind),
            text(
              { fontFamily: DISPLAY, fontWeight: 700, fontSize: 35, lineHeight: 1.05 },
              clip(p.title, 40),
            ),
          ),
        ),
      ),
    ),
    picks.length < 3 ? pill('Look around', c) : null,
  ]);
};

/** A friend quiz: { skin, username, total } */
export const quizLinkCard = ({ skin, username, total }) => {
  const name = `@${username}`;
  const line = { fontFamily: DISPLAY, fontWeight: 700, lineHeight: 1.02 };
  return onRoom(skin, name, (c) => [
    text({ ...line, fontSize: 74, marginTop: 40 }, 'How well do'),
    text({ ...line, fontSize: 74 }, 'you know'),
    text({ ...line, fontSize: fit(`${name}?`, 490, 84), marginTop: 4 }, `${name}?`),
    text({ fontSize: 30, color: c.soft, marginTop: 22 }, `${total} quick questions. No sign-up.`),
    pill('Take the quiz', c),
  ]);
};

/** The site itself, and any link whose page is gone. */
export const homeLinkCard = () => {
  const line = { fontFamily: DISPLAY, fontWeight: 700, fontSize: 76, lineHeight: 1.0 };
  return onRoom('night', '', (c) => [
    text({ ...line, marginTop: 56 }, 'Everything you'),
    text(line, 'love, in one'),
    text(line, 'small room.'),
    text(
      { fontSize: 30, lineHeight: 1.35, color: c.soft, marginTop: 24, width: 460 },
      'Pick a few songs, films and books. They move in.',
    ),
    pill('Make yours', c),
  ]);
};

const SIGNS = ['#ffb547', '#3fe0f0', '#ff4fa0', '#a78bff'];

/** A group vote: { options: [{ title, venueName, when }] }, two to four plans: lit signs at night. */
export const voteLinkCard = ({ options }) => {
  const tight = options.length > 3;
  return box(
    {
      width: SIZES.og.width,
      height: SIZES.og.height,
      backgroundColor: '#0a0614',
      backgroundImage: 'linear-gradient(115deg, #3b0f4d 0%, #180a2c 42%, #0a0614 78%)',
      color: '#f6efff',
      fontFamily: BODY,
      padding: '54px 56px 58px 60px',
      boxSizing: 'border-box',
      gap: 48,
    },
    box(
      { flexDirection: 'column', width: 420 },
      brand('#b9a6d6'),
      text(
        { fontFamily: DISPLAY, fontWeight: 700, fontSize: 88, lineHeight: 0.98, marginTop: 40 },
        'Where are we going?',
      ),
      text({ fontSize: 31, color: '#c9b9e2', marginTop: 24 }, 'Everyone taps one.'),
      text({ fontSize: 31, color: '#c9b9e2', marginTop: 6 }, 'No sign-up.'),
      pill('Vote', { pill: '#ff4fa0', ink: '#1d0414' }),
    ),
    box(
      { flex: 1, flexDirection: 'column', justifyContent: 'center', gap: tight ? 14 : 20 },
      ...options.slice(0, 4).map((o, i) =>
        box(
          {
            height: tight ? 118 : 142,
            alignItems: 'center',
            borderRadius: 14,
            backgroundColor: '#150c26',
            border: '1px solid #33244f',
            padding: '0 28px',
            gap: 26,
          },
          box({
            width: 6,
            height: tight ? 74 : 92,
            borderRadius: 3,
            backgroundColor: SIGNS[i],
            boxShadow: `0 0 22px ${SIGNS[i]}`,
          }),
          box(
            { flex: 1, flexDirection: 'column' },
            text(
              { fontFamily: DISPLAY, fontWeight: 700, fontSize: tight ? 36 : 40, lineHeight: 1.05 },
              clip(o.title, 25),
            ),
            text({ fontSize: 24, color: '#b9a6d6', marginTop: 6 }, clip(o.venueName, 38)),
            text({ fontSize: 24, color: SIGNS[i] }, o.when),
          ),
        ),
      ),
    ),
  );
};
