import { giphy as giphyConfig } from '../../config/env.js';
import ApiError from '../../utils/ApiError.js';
import { getJson } from '../catalog/http.js';
import { commonsTitle, isFreeLicence } from './visuals.js';

// Rewind media (Phase 44): small adapters for Wikimedia Commons (free-licensed photos, no key) and
// GIPHY (GIFs, needs GIPHY_API_KEY). Images are hotlinked from the providers, never copied: GIPHY's
// terms ask for that, and Commons serves sized thumbnails. Tests swap the fetcher (setMediaFetch).

let fetchJson = getJson;
/** Tests: replace the HTTP call. fn(provider, url, { params }) → JSON. */
export const setMediaFetch = (fn) => {
  fetchJson = fn || getJson;
};

const COMMONS_API = 'https://commons.wikimedia.org/w/api.php';
const GIPHY_API = 'https://api.giphy.com/v1/gifs';

const stripHtml = (html) =>
  String(html || '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&[a-z]+;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const commonsImage = (page) => {
  const info = page?.imageinfo?.[0];
  if (!info || page.missing) return null;
  const meta = info.extmetadata || {};
  const licence = stripHtml(meta.LicenseShortName?.value) || '';
  return {
    source: 'commons',
    title: page.title,
    url: info.thumburl || info.url,
    pageUrl:
      info.descriptionurl || `https://commons.wikimedia.org/wiki/${encodeURIComponent(page.title)}`,
    width: info.thumbwidth || info.width || null,
    height: info.thumbheight || info.height || null,
    author: (stripHtml(meta.Artist?.value) || 'Unknown').slice(0, 200),
    licence: licence.slice(0, 60),
    free: isFreeLicence(licence),
  };
};

const imageInfo = {
  prop: 'imageinfo',
  iiprop: 'url|size|extmetadata',
  format: 'json',
  formatversion: 2,
};

/**
 * Resolve a Commons file page to a sized image with its credit, checking the licence from Commons
 * itself (not from what a draft claims). Throws 400 when the file is missing or not free.
 */
export const resolveCommons = async (pageUrl, { width = 1080 } = {}) => {
  const title = commonsTitle(pageUrl);
  if (!title) throw new ApiError(400, 'That isn’t a Commons file link', [], 'REWIND_COMMONS_URL');
  const data = await fetchJson('commons', COMMONS_API, {
    params: { action: 'query', titles: title, iiurlwidth: width, ...imageInfo },
  });
  const image = commonsImage(data?.query?.pages?.[0]);
  if (!image)
    throw new ApiError(400, 'Commons has no file by that name', [], 'REWIND_COMMONS_MISSING');
  if (!image.free)
    throw new ApiError(
      400,
      `That file’s licence (${image.licence || 'unknown'}) can’t be used here`,
      [],
      'REWIND_COMMONS_LICENCE',
    );
  const { free: _free, ...rest } = image;
  return rest;
};

/** Search Commons files (admin picker): free-licensed results only. */
export const searchCommons = async (q) => {
  const data = await fetchJson('commons', COMMONS_API, {
    params: {
      action: 'query',
      generator: 'search',
      gsrsearch: `${q} filetype:bitmap`,
      gsrnamespace: 6,
      gsrlimit: 24,
      iiurlwidth: 360,
      ...imageInfo,
    },
  });
  return (data?.query?.pages || [])
    .map(commonsImage)
    .filter((i) => i && i.free)
    .map(({ free: _free, ...rest }) => rest);
};

export const giphyConfigured = () => Boolean(giphyConfig.apiKey);

const giphyImage = (g) => {
  const pick = g?.images?.downsized_medium || g?.images?.original;
  if (!pick?.url) return null;
  return {
    source: 'giphy',
    giphyId: g.id,
    title: String(g.title || '').slice(0, 200),
    url: pick.url,
    mp4: g.images?.original_mp4?.mp4 || g.images?.original?.mp4 || null,
    pageUrl: g.url || `https://giphy.com/gifs/${g.id}`,
    width: Number(pick.width) || null,
    height: Number(pick.height) || null,
    author: String(g.username || g.user?.display_name || '').slice(0, 200),
    licence: 'GIPHY',
    rating: g.rating || '',
  };
};

const needKey = () => {
  if (!giphyConfigured())
    throw new ApiError(503, 'GIF search needs a GIPHY key (GIPHY_API_KEY)', [], 'GIPHY_OFF');
};
const CLEAN = new Set(['g', 'pg']);

/** Search GIPHY (admin picker), G and PG only. */
export const searchGiphy = async (q) => {
  needKey();
  const data = await fetchJson('giphy', `${GIPHY_API}/search`, {
    params: { api_key: giphyConfig.apiKey, q, limit: 24, rating: 'pg', lang: 'en' },
  });
  return (data?.data || []).map(giphyImage).filter((g) => g && CLEAN.has(g.rating));
};

/** One GIF by id. Throws 400 when it doesn't exist or isn't rated G/PG. */
export const getGiphy = async (id) => {
  needKey();
  const data = await fetchJson('giphy', `${GIPHY_API}/${encodeURIComponent(id)}`, {
    params: { api_key: giphyConfig.apiKey },
  });
  const gif = giphyImage(data?.data);
  if (!gif) throw new ApiError(400, 'GIPHY has no GIF by that id', [], 'GIPHY_MISSING');
  if (!CLEAN.has(gif.rating))
    throw new ApiError(400, 'Only G and PG GIFs can go on a card', [], 'GIPHY_RATING');
  return gif;
};
