import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import satori from 'satori';
import { Resvg } from '@resvg/resvg-js';

// Card rendering (spec §11.1): element tree → satori (SVG) → resvg (PNG). Fonts are embedded from
// the @fontsource packages (OFL): Rajdhani (display, also covers Devanagari), Inter (body),
// JetBrains Mono (data), Noto Sans Devanagari (body fallback for Hindi titles).

const require = createRequire(import.meta.url);
const fontFile = (pkg, file) => readFileSync(require.resolve(`@fontsource/${pkg}/files/${file}`));

let fontsCache = null;
export const fonts = () => {
  fontsCache ||= [
    { name: 'Rajdhani', data: fontFile('rajdhani', 'rajdhani-latin-700-normal.woff'), weight: 700 },
    { name: 'Rajdhani', data: fontFile('rajdhani', 'rajdhani-latin-600-normal.woff'), weight: 600 },
    {
      name: 'Rajdhani',
      data: fontFile('rajdhani', 'rajdhani-devanagari-700-normal.woff'),
      weight: 700,
    },
    {
      name: 'Rajdhani',
      data: fontFile('rajdhani', 'rajdhani-devanagari-600-normal.woff'),
      weight: 600,
    },
    { name: 'Inter', data: fontFile('inter', 'inter-latin-400-normal.woff'), weight: 400 },
    { name: 'Inter', data: fontFile('inter', 'inter-latin-600-normal.woff'), weight: 600 },
    {
      name: 'Mono',
      data: fontFile('jetbrains-mono', 'jetbrains-mono-latin-500-normal.woff'),
      weight: 500,
    },
    {
      name: 'Noto Sans Devanagari',
      data: fontFile('noto-sans-devanagari', 'noto-sans-devanagari-devanagari-400-normal.woff'),
      weight: 400,
    },
    {
      name: 'Noto Sans Devanagari',
      data: fontFile('noto-sans-devanagari', 'noto-sans-devanagari-devanagari-600-normal.woff'),
      weight: 600,
    },
  ];
  return fontsCache;
};

/** Minimal hyperscript for satori (no React needed). */
export const h = (type, props, ...children) => {
  const flat = children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false);
  return {
    type,
    props: {
      ...(props || {}),
      ...(flat.length ? { children: flat.length === 1 ? flat[0] : flat } : {}),
    },
  };
};

/** Shorten to `max` characters (by code point) with an ellipsis, so text never overflows. */
export const clip = (text, max) => {
  const chars = [...String(text ?? '')];
  return chars.length > max
    ? `${chars
        .slice(0, max - 1)
        .join('')
        .trimEnd()}…`
    : chars.join('');
};

// The avatar sprite (copied from the frontend; ids are stable) → one standalone SVG per avatar.
const sprite = readFileSync(new URL('../../assets/avatars.svg', import.meta.url), 'utf8');
export const avatarDataUri = (avatarId) => {
  const m = sprite.match(
    new RegExp(`<symbol id="${avatarId}" viewBox="([^"]+)">([\\s\\S]*?)</symbol>`),
  );
  const svg = m
    ? `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${m[1]}">${m[2]}</svg>`
    : '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><circle cx="32" cy="32" r="32" fill="#10141c"/></svg>';
  return `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`;
};

/** → PNG Buffer */
export const renderPng = async (element, { width, height }) => {
  const svg = await satori(element, {
    width,
    height,
    fonts: fonts(),
    // Hindi and other scripts fall back to the Devanagari faces above.
    loadAdditionalAsset: async () => [],
  });
  return new Resvg(svg, { fitTo: { mode: 'width', value: width } }).render().asPng();
};
