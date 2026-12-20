import { avatarDataUri, clip, h } from './render.js';
import { ncrOutlineDataUri } from './ncr.js';
import { rarityLine } from './rarityLine.js';

// Card templates (spec §11.1, §11.2): typographic with small cover tiles where an item has one,
// Delhi noir. No location on a person's card: the NCR outline is plain and unlit. Every text is clipped
// to a character budget so long and Devanagari titles never overflow.

export const SIZES = {
  story: { width: 1080, height: 1920 },
  og: { width: 1200, height: 630 },
  // Instagram portrait post, for the admin "Delhi's shade" charts (spec §11.3).
  post: { width: 1080, height: 1350 },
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

const statusLine = rarityLine;

const footer = ({ accent, link, outline }) =>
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
      h('div', { style: { fontFamily: MONO, fontSize: 30, color: accent } }, clip(link, 44)),
    ),
    outline ? h('img', { src: outline.src, width: outline.width, height: outline.height }) : null,
  );

/** A cover tile (or, in a list where only some items have one, an empty gutter of the same size). */
const tile = (cover, px, radius = 10) =>
  cover
    ? h('img', {
        src: cover,
        width: px,
        height: px,
        style: { width: px, height: px, borderRadius: radius, objectFit: 'cover' },
      })
    : h('div', { style: { width: px, height: px } });

/** One shade, story size. data: { username, avatarId, shade, lists: [{ id, items: [title] }],
 *  archetype: { name, line }, rarity, rarest, foundingNumber, population, link }
 *  lists[].items: [{ title, cover }] where cover is an image data URI or null */
export const shadeCard = (d) => {
  const accent = SHADE_COLOR[d.shade] || C.cyan;
  const lists = d.lists.filter((l) => l.items.length);
  const rows = lists.reduce((n, l) => n + l.items.length, 0);
  const itemSize = rows > 11 ? 38 : rows > 7 ? 44 : 52;
  const outline = ncrOutlineDataUri({ size: 260, area: null, color: accent });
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
            ...l.items.map((item, i) => {
              const covered = l.items.some((x) => x.cover);
              const px = Math.round(itemSize * (rows <= 7 ? 1.35 : 1.15)); // room to spare on short lists
              return h(
                'div',
                {
                  style: {
                    display: 'flex',
                    alignItems: covered ? 'center' : 'baseline',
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
                covered ? tile(item.cover, px) : null,
                h(
                  'span',
                  {},
                  clip(
                    item.title,
                    (itemSize >= 52 ? 30 : itemSize >= 44 ? 34 : 38) - (covered ? 4 : 0),
                  ),
                ),
              );
            }),
          ),
        ),
      ),
      h(
        'div',
        { style: { fontFamily: MONO, fontSize: 30, color: C.amber, marginTop: 40 } },
        statusLine(d),
      ),
      footer({ accent, link: d.link, outline }),
    ),
  );
};

/** Every filled shade: top 3 + archetype name. data.shades: [{ shade, top: [{ title, cover }], archetype }] */
export const allShadesCard = (d) => {
  const outline = ncrOutlineDataUri({ size: 260, area: null, color: C.cyan });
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
            ...s.top.map((item, i) => {
              const covered = s.top.some((x) => x.cover);
              return h(
                'div',
                {
                  style: {
                    display: 'flex',
                    alignItems: covered ? 'center' : 'baseline',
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
                covered ? tile(item.cover, 52, 8) : null,
                h('span', {}, clip(item.title, covered ? 30 : 34)),
              );
            }),
          ),
        ),
      ),
      h(
        'div',
        { style: { fontFamily: MONO, fontSize: 30, color: C.amber, marginTop: 40 } },
        statusLine(d),
      ),
      footer({ accent: C.cyan, link: d.link, outline }),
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

// ── "Delhi's shade" charts (spec §11.3) ─────────────────────────────────────

const IST_DATE = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata',
  day: 'numeric',
  month: 'short',
  year: 'numeric',
});

const chartFooter = (accent, now) =>
  h(
    'div',
    {
      style: {
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'flex-end',
        marginTop: 'auto',
        fontFamily: MONO,
        fontSize: 26,
        color: C.muted,
      },
    },
    h('div', { style: { display: 'flex' } }, `Week of ${IST_DATE.format(now)}`),
    h('div', { style: { display: 'flex', color: accent } }, 'shades · delhi'),
  );

const emptyLine = (text) =>
  h(
    'div',
    { style: { display: 'flex', fontSize: 40, color: C.muted, marginTop: 60, lineHeight: 1.3 } },
    text,
  );

/** data: { kind: 'top'|'rare', shade, area, list, rows: [{ title, by, people }], now } */
export const chartCard = (d) => {
  const accent = SHADE_COLOR[d.shade] || C.cyan;
  const heading = d.kind === 'rare' ? 'RAREST' : 'TOP';
  const what = (d.list || SHADE_NAME[d.shade]).toUpperCase();
  const max = Math.max(...d.rows.map((r) => r.people), 1);
  return page(
    SIZES.post,
    accent,
    h(
      'div',
      {
        style: {
          display: 'flex',
          flexDirection: 'column',
          padding: '72px 76px 64px',
          height: '100%',
        },
      },
      brand(accent, 26),
      h(
        'div',
        {
          style: {
            display: 'flex',
            fontFamily: DISPLAY,
            fontWeight: 700,
            fontSize: 96,
            lineHeight: 1,
            marginTop: 18,
            color: C.text,
          },
        },
        `DELHI'S ${heading}`,
      ),
      h(
        'div',
        {
          style: {
            display: 'flex',
            fontFamily: DISPLAY,
            fontWeight: 700,
            fontSize: 96,
            lineHeight: 1,
            color: accent,
          },
        },
        clip(what, 16),
      ),
      h(
        'div',
        {
          style: { display: 'flex', fontFamily: MONO, fontSize: 28, color: C.muted, marginTop: 18 },
        },
        clip(d.area ? `in ${d.area}` : 'across Delhi NCR', 40),
      ),
      d.rows.length
        ? h(
            'div',
            { style: { display: 'flex', flexDirection: 'column', gap: 22, marginTop: 48 } },
            ...d.rows.map((r, i) =>
              h(
                'div',
                { style: { display: 'flex', flexDirection: 'column', gap: 8 } },
                h(
                  'div',
                  { style: { display: 'flex', alignItems: 'baseline', gap: 20 } },
                  h(
                    'span',
                    { style: { fontFamily: MONO, fontSize: 30, color: accent, width: 44 } },
                    String(i + 1),
                  ),
                  h(
                    'span',
                    {
                      style: {
                        fontFamily: DISPLAY,
                        fontWeight: 600,
                        fontSize: 44,
                        lineHeight: 1.1,
                      },
                    },
                    clip(r.title, 30),
                  ),
                  r.by
                    ? h('span', { style: { fontSize: 26, color: C.muted } }, clip(r.by, 26))
                    : null,
                ),
                h(
                  'div',
                  { style: { display: 'flex', alignItems: 'center', gap: 16, marginLeft: 64 } },
                  h('div', {
                    style: {
                      display: 'flex',
                      height: 10,
                      borderRadius: 10,
                      width: Math.max(24, Math.round((r.people / max) * 640)),
                      backgroundColor: accent,
                      opacity: 0.85,
                    },
                  }),
                  h(
                    'span',
                    { style: { fontFamily: MONO, fontSize: 24, color: C.muted } },
                    `${r.people} dots`,
                  ),
                ),
              ),
            ),
          )
        : emptyLine('Not enough people yet. Items show once 3 people list them.'),
      chartFooter(accent, d.now),
    ),
  );
};

/** data: { total, areas: [{ area, people }], now } */
export const newDotsCard = (d) => {
  const accent = C.amber;
  return page(
    SIZES.post,
    accent,
    h(
      'div',
      {
        style: {
          display: 'flex',
          flexDirection: 'column',
          padding: '72px 76px 64px',
          height: '100%',
        },
      },
      brand(accent, 26),
      h(
        'div',
        {
          style: {
            display: 'flex',
            fontFamily: DISPLAY,
            fontWeight: 700,
            fontSize: 96,
            lineHeight: 1,
            marginTop: 18,
          },
        },
        'NEW DOTS',
      ),
      h(
        'div',
        {
          style: {
            display: 'flex',
            fontFamily: DISPLAY,
            fontWeight: 700,
            fontSize: 96,
            lineHeight: 1,
            color: accent,
          },
        },
        'THIS WEEK',
      ),
      h(
        'div',
        {
          style: {
            display: 'flex',
            fontFamily: DISPLAY,
            fontWeight: 700,
            fontSize: 260,
            lineHeight: 1,
            color: C.cyan,
            marginTop: 40,
          },
        },
        String(d.total),
      ),
      d.areas.length
        ? h(
            'div',
            { style: { display: 'flex', flexDirection: 'column', gap: 16, marginTop: 40 } },
            h(
              'div',
              {
                style: {
                  display: 'flex',
                  fontFamily: MONO,
                  fontSize: 26,
                  color: C.muted,
                  letterSpacing: 4,
                },
              },
              'WHERE THEY LIT UP',
            ),
            ...d.areas.map((a) =>
              h(
                'div',
                {
                  style: {
                    display: 'flex',
                    justifyContent: 'space-between',
                    fontFamily: DISPLAY,
                    fontWeight: 600,
                    fontSize: 46,
                  },
                },
                h('span', {}, clip(a.area, 28)),
                h(
                  'span',
                  { style: { fontFamily: MONO, fontSize: 32, color: accent } },
                  `+${a.people}`,
                ),
              ),
            ),
          )
        : null,
      chartFooter(accent, d.now),
    ),
  );
};

// ── Rewind (Phase 40, spec §11.5) ───────────────────────────────────────────

// The tone sets the accent: warm moments pink, hard ones a cool cyan, the rest amber.
const REWIND_ACCENT = { positive: C.pink, negative: C.cyan, neutral: C.amber };
const REWIND_LABEL = {
  film: 'Film of the year',
  song: 'The song',
  album: 'The album',
  book: 'The book',
  launch: 'Launched',
  sport: 'Sport',
  politics: 'India decided',
  delhi: 'Delhi',
  loss: 'We lost',
  tragedy: 'The year also brought',
  world: 'The world',
  vibe: 'The vibe',
};

const rewindYear = (year, accent, size) =>
  h(
    'div',
    {
      style: {
        display: 'flex',
        fontFamily: DISPLAY,
        fontWeight: 700,
        fontSize: size,
        lineHeight: 0.9,
        letterSpacing: -4,
        color: accent,
      },
    },
    String(year),
  );

/** One Rewind card, story size. data: { year, type, tone, title, line, detail, creator, cover, link } */
export const rewindCard = (d) => {
  const accent = REWIND_ACCENT[d.tone] || C.amber;
  return page(
    SIZES.story,
    accent,
    h(
      'div',
      {
        style: {
          display: 'flex',
          flexDirection: 'column',
          padding: '120px 96px 110px',
          height: '100%',
        },
      },
      h(
        'div',
        { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center' } },
        brand(accent, 34),
        h('div', { style: { fontFamily: MONO, fontSize: 30, color: C.muted } }, 'REWIND'),
      ),
      h('div', { style: { display: 'flex', marginTop: 70 } }, rewindYear(d.year, accent, 260)),
      h(
        'div',
        {
          style: {
            display: 'flex',
            fontFamily: MONO,
            fontSize: 34,
            letterSpacing: 4,
            color: C.muted,
            marginTop: 40,
            textTransform: 'uppercase',
          },
        },
        REWIND_LABEL[d.type] || d.type,
      ),
      d.cover
        ? h('img', {
            src: d.cover,
            width: 420,
            height: 420,
            style: { width: 420, height: 420, borderRadius: 24, objectFit: 'cover', marginTop: 56 },
          })
        : null,
      h(
        'div',
        {
          style: {
            display: 'flex',
            fontFamily: DISPLAY,
            fontWeight: 700,
            fontSize: d.title.length > 32 ? 88 : 108,
            lineHeight: 1.02,
            marginTop: 48,
          },
        },
        clip(d.title, 60),
      ),
      d.creator
        ? h(
            'div',
            { style: { display: 'flex', fontSize: 40, color: accent, marginTop: 18 } },
            clip(d.creator, 50),
          )
        : null,
      h(
        'div',
        { style: { display: 'flex', fontSize: 50, lineHeight: 1.3, color: C.text, marginTop: 40 } },
        clip(d.line, 140),
      ),
      footer({ accent, link: d.link }),
    ),
  );
};

/** "My life in Rewind", story size. data: { born, stops: [{ year, age, label, title }], link } */
export const rewindLifeCard = (d) => {
  const accent = C.pink;
  const ageText = (s) =>
    s.label === 'born' ? 'born' : s.label === 'now' ? `now, ${s.age}` : `age ${s.age}`;
  return page(
    SIZES.story,
    accent,
    h(
      'div',
      {
        style: {
          display: 'flex',
          flexDirection: 'column',
          padding: '120px 96px 110px',
          height: '100%',
        },
      },
      h(
        'div',
        { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center' } },
        brand(accent, 34),
        h('div', { style: { fontFamily: MONO, fontSize: 30, color: C.muted } }, 'REWIND'),
      ),
      h(
        'div',
        {
          style: {
            display: 'flex',
            fontFamily: DISPLAY,
            fontWeight: 700,
            fontSize: 120,
            lineHeight: 1,
            marginTop: 80,
          },
        },
        'My life in Rewind',
      ),
      h(
        'div',
        { style: { display: 'flex', flexDirection: 'column', gap: 46, marginTop: 80 } },
        ...d.stops
          .slice(0, 6)
          .map((s) =>
            h(
              'div',
              { style: { display: 'flex', alignItems: 'center', gap: 36 } },
              h(
                'div',
                { style: { display: 'flex', width: 250 } },
                rewindYear(s.year, s.label === 'now' ? C.cyan : accent, 104),
              ),
              h(
                'div',
                { style: { display: 'flex', flexDirection: 'column', flex: 1 } },
                h(
                  'div',
                  { style: { display: 'flex', fontFamily: MONO, fontSize: 28, color: C.muted } },
                  ageText(s),
                ),
                h(
                  'div',
                  { style: { display: 'flex', fontSize: 44, lineHeight: 1.2 } },
                  clip(s.title || '—', 34),
                ),
              ),
            ),
          ),
      ),
      footer({ accent, link: d.link }),
    ),
  );
};

/** A caught shooting star (Phase 43), story size. data: { title, line, catches, link } */
export const starCard = (d) => {
  const accent = C.cyan;
  // A streak across the top right: a bright head and a tail fading into the night.
  const streak = h('div', {
    style: {
      position: 'absolute',
      top: 230,
      left: 360,
      width: 720,
      height: 6,
      borderRadius: 6,
      transform: 'rotate(-28deg)',
      backgroundImage: `linear-gradient(90deg, transparent, ${accent}88 70%, #ffffff)`,
    },
  });
  const head = h('div', {
    style: {
      position: 'absolute',
      top: 52,
      left: 966,
      width: 34,
      height: 34,
      borderRadius: 34,
      backgroundColor: '#ffffff',
      boxShadow: `0 0 40px 18px ${accent}aa`,
    },
  });
  return page(
    SIZES.story,
    accent,
    streak,
    head,
    h(
      'div',
      {
        style: {
          display: 'flex',
          flexDirection: 'column',
          padding: '120px 96px 110px',
          height: '100%',
        },
      },
      h(
        'div',
        { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center' } },
        brand(accent, 34),
      ),
      h(
        'div',
        {
          style: {
            display: 'flex',
            fontFamily: MONO,
            fontSize: 32,
            letterSpacing: 4,
            color: C.muted,
            marginTop: 380,
            textTransform: 'uppercase',
          },
        },
        'I caught a shooting star over Delhi',
      ),
      h(
        'div',
        {
          style: {
            display: 'flex',
            fontFamily: DISPLAY,
            fontWeight: 700,
            fontSize: d.title.length > 30 ? 104 : 128,
            lineHeight: 1.02,
            marginTop: 36,
          },
        },
        clip(d.title, 60),
      ),
      d.line
        ? h(
            'div',
            {
              style: {
                display: 'flex',
                fontSize: 50,
                lineHeight: 1.3,
                color: C.text,
                marginTop: 40,
              },
            },
            clip(d.line, 140),
          )
        : null,
      h(
        'div',
        {
          style: { display: 'flex', fontFamily: MONO, fontSize: 30, color: accent, marginTop: 48 },
        },
        d.catches > 1 ? `caught by ${d.catches} people` : 'caught by one person',
      ),
      footer({ accent, link: d.link }),
    ),
  );
};
