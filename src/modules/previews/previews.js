import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import express from 'express';
import User from '../../models/User.js';
import { findOccurrence } from '../events/events.query.js';
import InterlinkedTest from '../../models/InterlinkedTest.js';
import { apiPublicUrl, appPublicUrl } from '../../config/env.js';
import { isFeatureEnabled } from '../../config/features.js';
import { getShadesFor } from '../shades/shade.service.js';

// Link previews (spec §11.4). The SPA can't produce them, so Express serves the built index.html
// for /u/:username, /i/:code and /e/:id with escaped og:/twitter: tags injected. No SSR.
// In production Express also serves the rest of the built frontend (FRONTEND_DIST_DIR) with an
// index.html fallback (DECISIONS, Phase 6). If the frontend is hosted elsewhere, that host must
// proxy /u/*, /i/* and /e/* here.

export const FRONTEND_DIST_DIR = path.resolve(
  process.env.FRONTEND_DIST_DIR || path.join(process.cwd(), '..', 'frontend', 'dist'),
);
const INDEX = path.join(FRONTEND_DIST_DIR, 'index.html');

const FALLBACK_HTML =
  '<!doctype html><html lang="en"><head><meta charset="UTF-8" /><title>Shades · Delhi</title></head><body><div id="root"></div></body></html>';

let indexCache = { mtime: 0, html: null };
const indexHtml = () => {
  try {
    const { mtimeMs } = statSync(INDEX);
    if (mtimeMs !== indexCache.mtime)
      indexCache = { mtime: mtimeMs, html: readFileSync(INDEX, 'utf8') };
    return indexCache.html;
  } catch {
    return FALLBACK_HTML;
  }
};

export const escapeHtml = (s) =>
  String(s ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );

const DEFAULTS = {
  title: 'Shades · Delhi NCR',
  description:
    'A live globe of Delhi NCR where people with niche taste in music, films and books find each other, and what’s on tonight.',
  image: '/api/v1/cards/og/default.png',
};

/** Inject meta tags into index.html. Every value is escaped; nothing user-written is trusted. */
export const injectMeta = (html, { title, description, image, url }) => {
  const imageUrl = `${apiPublicUrl}${image}`;
  const tags = [
    ['property', 'og:site_name', 'Shades'],
    ['property', 'og:type', 'website'],
    ['property', 'og:title', title],
    ['property', 'og:description', description],
    ['property', 'og:image', imageUrl],
    ['property', 'og:image:width', '1200'],
    ['property', 'og:image:height', '630'],
    ['property', 'og:url', url],
    ['name', 'twitter:card', 'summary_large_image'],
    ['name', 'twitter:title', title],
    ['name', 'twitter:description', description],
    ['name', 'twitter:image', imageUrl],
  ]
    .map(([attr, key, value]) => `<meta ${attr}="${key}" content="${escapeHtml(value)}" />`)
    .join('\n    ');
  return html
    .replace(/<title>[\s\S]*?<\/title>/, `<title>${escapeHtml(title)}</title>`)
    .replace(
      /<meta\s+name="description"[\s\S]*?\/>/,
      `<meta name="description" content="${escapeHtml(description)}" />`,
    )
    .replace('</head>', `    ${tags}\n  </head>`);
};

const SHADE_LABEL = { music: 'Music', film: 'Film', books: 'Books' };
const when = (d) =>
  new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
  }).format(new Date(d));

export const metaForProfile = async (username) => {
  const user = await User.findOne({
    username: String(username).toLowerCase(),
    isActive: true,
  }).lean();
  if (!user) return null;
  const tops = (await getShadesFor(user._id))
    .map((s) => {
      const first = Object.values(s.lists).find((e) => e.length)?.[0]?.item?.title;
      return first ? `${SHADE_LABEL[s.shade]}: ${first}` : null;
    })
    .filter(Boolean);
  return {
    title: `@${user.username} on Shades`,
    description: `${tops.length ? `${tops.join(' · ')}. ` : ''}${user.location?.localityName || 'Delhi NCR'}, on a taste-first map of Delhi NCR.`,
    image: `/api/v1/cards/og/u/${encodeURIComponent(user.username)}.png`,
    url: `${appPublicUrl}/u/${encodeURIComponent(user.username)}`,
  };
};

export const metaForTest = async (code) => {
  if (!isFeatureEnabled('interlinkedTest')) return null;
  const test = await InterlinkedTest.findOne({ code: String(code).toLowerCase() }).lean();
  const owner = test && (await User.findOne({ _id: test.ownerId, isActive: true }).lean());
  if (!owner) return null;
  return {
    title: `How interlinked are you with @${owner.username}?`,
    description: `Fill one shade and see your match with @${owner.username} on Shades.`,
    image: `/api/v1/cards/og/i/${encodeURIComponent(test.code)}.png`,
    url: `${appPublicUrl}/i/${encodeURIComponent(test.code)}`,
  };
};

// '<id>' or '<id>_<YYYYMMDD>' (one date of a weekly event); published events only.
export const metaForEvent = async (key) => {
  let occ;
  try {
    occ = await findOccurrence(key);
  } catch {
    return null;
  }
  const { event } = occ;
  const safeKey = encodeURIComponent(key);
  return {
    title: `${event.title} · Shades`,
    description: `${when(occ.startsAt)} · ${event.venueName}, ${event.area}`,
    image: `/api/v1/cards/og/e/${safeKey}.png`,
    url: `${appPublicUrl}/e/${safeKey}`,
  };
};

const page = (resolve) => async (req, res, next) => {
  try {
    const meta = (await resolve(req.params.key)) || {
      ...DEFAULTS,
      url: `${appPublicUrl}${req.path}`,
    };
    res
      .status(200)
      .type('html')
      .set('Cache-Control', 'public, max-age=300')
      .send(injectMeta(indexHtml(), meta));
  } catch (err) {
    next(err);
  }
};

/** Mount on the app (before the API 404). */
export const mountPreviews = (app) => {
  app.get('/u/:key', page(metaForProfile));
  app.get('/i/:key', page(metaForTest));
  app.get('/e/:key', page(metaForEvent));
  // Production: serve the rest of the built frontend from here (one server). Skipped when the
  // build isn't there (local development uses the Vite dev server) or SERVE_FRONTEND=false.
  if (process.env.SERVE_FRONTEND !== 'false' && existsSync(INDEX)) {
    app.use(express.static(FRONTEND_DIST_DIR, { index: false, maxAge: '1h' }));
    app.get(/^\/(?!api\/).*/, (req, res) => res.type('html').send(indexHtml()));
  }
};
