import { NCR_RING } from '../../constants/ncr.js';

// Our own simplified NCR outline (spec §11.1): the 14-point launch hull we already own (not derived
// from OpenStreetMap data, so no attribution is needed), drawn as a glowing line, with the person's
// AREA (their res-6 group, ~3 km, coarser than their dot) lit up.

const lngs = NCR_RING.map(([lng]) => lng);
const lats = NCR_RING.map(([, lat]) => lat);
const BOUNDS = {
  minLng: Math.min(...lngs),
  maxLng: Math.max(...lngs),
  minLat: Math.min(...lats),
  maxLat: Math.max(...lats),
};
const midLat = ((BOUNDS.minLat + BOUNDS.maxLat) / 2) * (Math.PI / 180);
// Equirectangular with the longitude squeezed by cos(lat) so the shape isn't stretched.
const ASPECT =
  ((BOUNDS.maxLng - BOUNDS.minLng) * Math.cos(midLat)) / (BOUNDS.maxLat - BOUNDS.minLat);

/** → SVG string `size` px wide. `area` = [lng, lat] of the lit area, or null. */
export const ncrOutlineSvg = ({ size, area = null, color = '#3de8ff', glow = '#ff4f96' }) => {
  const pad = size * 0.08;
  const w = size;
  const h = Math.round((size - 2 * pad) / ASPECT + 2 * pad);
  const x = (lng) =>
    pad + ((lng - BOUNDS.minLng) / (BOUNDS.maxLng - BOUNDS.minLng)) * (w - 2 * pad);
  const y = (lat) =>
    pad + ((BOUNDS.maxLat - lat) / (BOUNDS.maxLat - BOUNDS.minLat)) * (h - 2 * pad);
  const points = NCR_RING.map(([lng, lat]) => `${x(lng).toFixed(1)},${y(lat).toFixed(1)}`).join(
    ' ',
  );
  const dot = area
    ? `<circle cx="${x(area[0]).toFixed(1)}" cy="${y(area[1]).toFixed(1)}" r="${(size * 0.09).toFixed(1)}" fill="url(#g)"/>
       <circle cx="${x(area[0]).toFixed(1)}" cy="${y(area[1]).toFixed(1)}" r="${(size * 0.018).toFixed(1)}" fill="${glow}"/>`
    : '';
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
  <defs><radialGradient id="g"><stop offset="0" stop-color="${glow}" stop-opacity="0.85"/><stop offset="1" stop-color="${glow}" stop-opacity="0"/></radialGradient></defs>
  <polygon points="${points}" fill="${color}" fill-opacity="0.06" stroke="${color}" stroke-opacity="0.35" stroke-width="${(size * 0.03).toFixed(1)}" stroke-linejoin="round"/>
  <polygon points="${points}" fill="none" stroke="${color}" stroke-width="${(size * 0.008).toFixed(1)}" stroke-linejoin="round" stroke-dasharray="${(size * 0.004).toFixed(1)} ${(size * 0.02).toFixed(1)}" stroke-linecap="round"/>
  ${dot}
</svg>`;
  return { svg, width: w, height: h };
};

export const ncrOutlineDataUri = (opts) => {
  const { svg, width, height } = ncrOutlineSvg(opts);
  return { src: `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`, width, height };
};
