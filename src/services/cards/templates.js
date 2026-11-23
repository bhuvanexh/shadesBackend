import { avatarDataUri, clip, h } from './render.js';
import { ncrOutlineDataUri } from './ncr.js';

// Card templates (spec §11.1, §11.2): typographic, no cover art, Delhi noir. Every text is clipped
// to a character budget so long and Devanagari titles never overflow.

export const SIZES = {
  story: { width: 1080, height: 1920 },
  og: { width: 1200, height: 630 },
};
const C = {
  bg: '#07090e',
  surface: '#10141c',
  text: '#eef1f6',
  muted: '#9ea7b6',
  cyan: '#3de8ff',
  amber: '#ffb547',
  pink: '#ff4f96',
};
export const SHADE_COLOR = { music: C.cyan, film: C.pink, books: C.amber };
const SHADE_NAME = { music: 'Music', film: 'Film', books: 'Books' };
const LIST_LABEL = {
  artists: 'Artists',
  albums: 'Albums',
  songs: 'Songs',
  films: 'Films',
  directors: 'Directors',
  books: 'Books',
  authors: 'Authors',
};
const DISPLAY = 'Rajdhani, Noto Sans Devanagari';
const BODY = 'Inter, Noto Sans Devanagari';
const MONO = 'Mono';

const page = (size, accent, ...children) =>
  h(
    'div',
    {
      style: {
        width: size.width,
        height: size.height,
        display: 'flex',
        flexDirection: 'column',
        backgroundColor: C.bg,
        backgroundImage: `radial-gradient(circle at 85% 0%, ${accent}33, transparent 45%), radial-gradient(circle at 0% 100%, ${C.pink}22, transparent 40%)`,
        color: C.text,
        fontFamily: BODY,
        position: 'relative',
      },
    },
    ...children,
  );

const brand = (accent, size = 30) =>
  h(
    'div',
    { style: { fontFamily: MONO, fontSize: size, letterSpacing: 8, color: accent } },
    'SHADES',
  );

const avatar = (avatarId, px) =>
  h('img', { src: avatarDataUri(avatarId), width: px, height: px, style: { borderRadius: px } });

const statusLine = ({ rarity, foundingNumber, population }) => {
  if (rarity !== null && rarity !== undefined) return `Rarer than ${rarity}% of Delhi`;
  if (foundingNumber) return `Founding dot #${foundingNumber}`;
  return `One of the first ${Math.max(population || 0, 1)} dots in Delhi`;
};

const footer = ({ accent, link, outline, locality }) =>
  h(
    'div',
    {
      style: {
        display: 'flex',
        alignItems: 'flex-end',
        justifyContent: 'space-between',
        marginTop: 'auto',
      },
    },
    h(
      'div',
      { style: { display: 'flex', flexDirection: 'column', gap: 8 } },
      h(
        'div',
        { style: { fontFamily: MONO, fontSize: 26, color: C.muted } },
        clip(locality || 'Delhi NCR', 30),
      ),
      h('div', { style: { fontFamily: MONO, fontSize: 30, color: accent } }, clip(link, 44)),
    ),
    outline ? h('img', { src: outline.src, width: outline.width, height: outline.height }) : null,
  );

/** One shade, story size. data: { username, avatarId, shade, lists: [{ id, items: [title] }],
 *  archetype: { name, line }, rarity, foundingNumber, population, locality, area, link } */
export const shadeCard = (d) => {
  const accent = SHADE_COLOR[d.shade] || C.cyan;
  const lists = d.lists.filter((l) => l.items.length);
  const rows = lists.reduce((n, l) => n + l.items.length, 0);
  const itemSize = rows > 11 ? 38 : rows > 7 ? 44 : 52;
  const outline = ncrOutlineDataUri({ size: 260, area: d.area, color: accent });
  return page(
    SIZES.story,
    accent,
    h(
      'div',
      {
        style: {
          display: 'flex',
          flexDirection: 'column',
          padding: '90px 84px 84px',
          height: '100%',
        },
      },
      brand(accent),
      h(
        'div',
        {
          style: {
            fontFamily: DISPLAY,
            fontWeight: 700,
            fontSize: 150,
            lineHeight: 1,
            color: accent,
            marginTop: 18,
            letterSpacing: 4,
          },
        },
        SHADE_NAME[d.shade].toUpperCase(),
      ),
      h(
        'div',
        { style: { display: 'flex', alignItems: 'center', gap: 28, marginTop: 30 } },
        avatar(d.avatarId, 112),
        h(
          'div',
          { style: { fontFamily: DISPLAY, fontWeight: 700, fontSize: 60 } },
          `@${clip(d.username, 20)}`,
        ),
      ),
      d.archetype
        ? h(
            'div',
            {
              style: {
                display: 'flex',
                flexDirection: 'column',
                marginTop: 40,
                padding: '26px 32px',
                borderRadius: 28,
                border: `3px solid ${accent}88`,
                backgroundColor: `${C.surface}cc`,
              },
            },
            h(
              'div',
              { style: { fontFamily: DISPLAY, fontWeight: 700, fontSize: 58, color: accent } },
              clip(d.archetype.name, 26),
            ),
            h(
              'div',
              { style: { fontSize: 32, color: C.muted, marginTop: 6 } },
              clip(d.archetype.line, 60),
            ),
          )
        : null,
      h(
        'div',
        { style: { display: 'flex', flexDirection: 'column', gap: 26, marginTop: 44 } },
        ...lists.map((l) =>
          h(
            'div',
            { style: { display: 'flex', flexDirection: 'column', gap: 6 } },
            h(
              'div',
              { style: { fontFamily: MONO, fontSize: 26, color: C.muted, letterSpacing: 4 } },
              LIST_LABEL[l.id].toUpperCase(),
            ),
            ...l.items.map((title, i) =>
              h(
                'div',
                {
                  style: {
                    display: 'flex',
                    alignItems: 'baseline',
                    gap: 22,
                    fontFamily: DISPLAY,
                    fontWeight: 600,
                    fontSize: itemSize,
                    lineHeight: 1.15,
                  },
                },
                h(
                  'span',
                  {
                    style: { fontFamily: MONO, fontSize: itemSize * 0.6, color: accent, width: 36 },
                  },
                  String(i + 1),
                ),
                h('span', {}, clip(title, itemSize >= 52 ? 30 : itemSize >= 44 ? 34 : 38)),
              ),
            ),
          ),
        ),
      ),
      h(
        'div',
        { style: { fontFamily: MONO, fontSize: 30, color: C.amber, marginTop: 40 } },
        statusLine(d),
      ),
      footer({ accent, link: d.link, outline, locality: d.locality }),
    ),
  );
};

/** Every filled shade: top 3 + archetype name. data.shades: [{ shade, top: [title], archetype }] */
export const allShadesCard = (d) => {
  const outline = ncrOutlineDataUri({ size: 260, area: d.area, color: C.cyan });
  return page(
    SIZES.story,
    C.cyan,
    h(
      'div',
      {
        style: {
          display: 'flex',
          flexDirection: 'column',
          padding: '90px 84px 84px',
          height: '100%',
        },
      },
      brand(C.cyan),
      h(
        'div',
        { style: { display: 'flex', alignItems: 'center', gap: 28, marginTop: 36 } },
        avatar(d.avatarId, 132),
        h(
          'div',
          { style: { fontFamily: DISPLAY, fontWeight: 700, fontSize: 70 } },
          `@${clip(d.username, 18)}`,
        ),
      ),
      h(
        'div',
        { style: { display: 'flex', flexDirection: 'column', gap: 40, marginTop: 56 } },
        ...d.shades.map((s) =>
          h(
            'div',
            {
              style: {
                display: 'flex',
                flexDirection: 'column',
                padding: '24px 30px',
                borderRadius: 28,
                border: `3px solid ${SHADE_COLOR[s.shade]}77`,
                backgroundColor: `${C.surface}cc`,
              },
            },
            h(
              'div',
              {
                style: { display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' },
              },
              h(
                'div',
                {
                  style: {
                    fontFamily: DISPLAY,
                    fontWeight: 700,
                    fontSize: 52,
                    color: SHADE_COLOR[s.shade],
                  },
                },
                SHADE_NAME[s.shade].toUpperCase(),
              ),
              s.archetype
                ? h('div', { style: { fontSize: 30, color: C.muted } }, clip(s.archetype.name, 28))
                : null,
            ),
            ...s.top.map((title, i) =>
              h(
                'div',
                {
                  style: {
                    display: 'flex',
                    gap: 20,
                    fontFamily: DISPLAY,
                    fontWeight: 600,
                    fontSize: 44,
                    lineHeight: 1.2,
                  },
                },
                h(
                  'span',
                  {
                    style: {
                      fontFamily: MONO,
                      fontSize: 28,
                      color: SHADE_COLOR[s.shade],
                      width: 30,
                    },
                  },
                  String(i + 1),
                ),
                h('span', {}, clip(title, 34)),
              ),
            ),
          ),
        ),
      ),
      h(
        'div',
        { style: { fontFamily: MONO, fontSize: 30, color: C.amber, marginTop: 40 } },
        statusLine(d),
      ),
      footer({ accent: C.cyan, link: d.link, outline, locality: d.locality }),
    ),
  );
};

const VERDICT_COLOR = { Interlinked: C.cyan, 'Within baseline': C.amber, 'Off baseline': C.pink };

/** Interlinked result, story size. data: { owner, taker: { username, avatarId }, percent, verdict,
 *  shared: [title], reason, link } */
export const interlinkedCard = (d) => {
  const accent = VERDICT_COLOR[d.verdict] || C.cyan;
  return page(
    SIZES.story,
    accent,
    h(
      'div',
      {
        style: {
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          padding: '110px 84px 90px',
          height: '100%',
        },
      },
      brand(accent),
      h(
        'div',
        {
          style: {
            fontFamily: MONO,
            fontSize: 34,
            color: C.muted,
            marginTop: 50,
            letterSpacing: 6,
          },
        },
        'THE INTERLINKED TEST',
      ),
      h(
        'div',
        { style: { display: 'flex', alignItems: 'center', gap: 40, marginTop: 70 } },
        avatar(d.taker.avatarId, 170),
        h('div', { style: { fontFamily: DISPLAY, fontSize: 80, color: accent } }, '×'),
        avatar(d.owner.avatarId, 170),
      ),
      h(
        'div',
        {
          style: {
            display: 'flex',
            gap: 24,
            fontFamily: DISPLAY,
            fontWeight: 700,
            fontSize: 48,
            marginTop: 30,
          },
        },
        h('span', {}, `@${clip(d.taker.username, 16)}`),
        h('span', { style: { color: C.muted } }, '&'),
        h('span', {}, `@${clip(d.owner.username, 16)}`),
      ),
      h(
        'div',
        { style: { fontFamily: MONO, fontSize: 260, lineHeight: 1, color: accent, marginTop: 70 } },
        `${d.percent}%`,
      ),
      h(
        'div',
        {
          style: {
            fontFamily: DISPLAY,
            fontWeight: 700,
            fontSize: 86,
            letterSpacing: 6,
            marginTop: 20,
            color: accent,
          },
        },
        d.verdict.toUpperCase(),
      ),
      d.reason
        ? h(
            'div',
            {
              style: {
                fontSize: 36,
                color: C.text,
                textAlign: 'center',
                marginTop: 50,
                maxWidth: 880,
              },
            },
            clip(d.reason.replace(/\*/g, ''), 90),
          )
        : null,
      d.shared.length
        ? h(
            'div',
            {
              style: {
                display: 'flex',
                flexWrap: 'wrap',
                justifyContent: 'center',
                gap: 16,
                marginTop: 40,
                maxWidth: 900,
              },
            },
            ...d.shared.slice(0, 4).map((t) =>
              h(
                'div',
                {
                  style: {
                    padding: '10px 24px',
                    borderRadius: 40,
                    fontSize: 30,
                    backgroundColor: `${accent}22`,
                    border: `2px solid ${accent}66`,
                  },
                },
                clip(t, 28),
              ),
            ),
          )
        : null,
      h(
        'div',
        { style: { fontFamily: MONO, fontSize: 30, color: accent, marginTop: 'auto' } },
        clip(d.link, 44),
      ),
    ),
  );
};

/** Link-preview image, 1200×630. kind: 'profile' | 'test' | 'event' */
export const ogCard = (d) => {
  const accent = d.kind === 'event' ? C.amber : C.cyan;
  const titleSize = d.title.length > 40 ? 58 : 72;
  return page(
    SIZES.og,
    accent,
    h(
      'div',
      {
        style: {
          display: 'flex',
          alignItems: 'center',
          gap: 56,
          padding: '64px 72px',
          height: '100%',
        },
      },
      d.avatarId ? avatar(d.avatarId, 230) : null,
      h(
        'div',
        { style: { display: 'flex', flexDirection: 'column', flex: 1, gap: 14 } },
        brand(accent, 28),
        h(
          'div',
          {
            style: { fontFamily: DISPLAY, fontWeight: 700, fontSize: titleSize, lineHeight: 1.05 },
          },
          clip(d.title, 60),
        ),
        ...(d.lines || [])
          .slice(0, 3)
          .map((l) => h('div', { style: { fontSize: 32, color: C.muted } }, clip(l, 52))),
        d.footer
          ? h(
              'div',
              { style: { fontFamily: MONO, fontSize: 26, color: accent, marginTop: 10 } },
              clip(d.footer, 52),
            )
          : null,
      ),
    ),
  );
};
