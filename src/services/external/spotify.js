import axios from 'axios';
import redis from '../../config/redis.js';
import { spotify } from '../../config/env.js';

// What this module does and does NOT do:
//
// USED endpoints (still work for Client Credentials apps as of 2026):
//   - POST /api/token                 → mint a server-side access token
//   - GET  /v1/search?type=artist     → autocomplete suggestions
//   - GET  /v1/artists?ids=...        → fetch artist names + genres
//
// REMOVED endpoints (restricted for new apps by Spotify's Nov 2024 + Feb 2026
// policy changes — they return 403 regardless of scope/code path, and no
// workaround inside the Client Credentials flow is possible):
//   - /v1/playlists/{id}              → fetchPlaylist (removed)
//   - /v1/playlists/{id}/items|tracks → fetchPlaylistTracks (removed)
//   - /v1/audio-features              → never used
//   - /v1/recommendations             → never used
//
// The playlist-URL flow for the Music shade was retired alongside this — see
// docs/PRODUCT.md §5.1 and BACKEND_ARCHITECTURE.md §10.1. Music is manual-fill
// only now; this module exists to power the artist autocomplete in that form.

const TOKEN_KEY = 'spotify:access_token';

const getAccessToken = async () => {
  const cached = await redis.get(TOKEN_KEY);
  if (cached) return cached;

  if (!spotify.clientId || !spotify.clientSecret) {
    throw new Error('Spotify client credentials are not configured');
  }

  const credentials = Buffer.from(`${spotify.clientId}:${spotify.clientSecret}`).toString('base64');
  try {
    const { data } = await axios.post(
      'https://accounts.spotify.com/api/token',
      'grant_type=client_credentials',
      {
        headers: {
          Authorization: `Basic ${credentials}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
      },
    );
    await redis.set(TOKEN_KEY, data.access_token, 'EX', 50 * 60);
    console.log(`[spotify] minted new access token (len=${data.access_token.length})`);
    return data.access_token;
  } catch (err) {
    const status = err?.response?.status;
    const body =
      err?.response?.data?.error_description || err?.response?.data?.error || err?.message;
    throw new Error(`Spotify auth failed (HTTP ${status || '?'}): ${body || 'unknown error'}`);
  }
};

const apiCall = async (url) => {
  const token = await getAccessToken();
  try {
    return await axios.get(url, { headers: { Authorization: `Bearer ${token}` } });
  } catch (err) {
    // 401 on a resource call almost always means the cached token went stale
    // (credentials rotated, or it was minted under a different client_id and
    // is still inside the 50min TTL). Drop the cache and retry exactly once
    // with a fresh token before propagating.
    if (err?.response?.status === 401) {
      console.warn(
        '[spotify] resource call returned 401 — dropping cached token and retrying once',
      );
      await redis.del(TOKEN_KEY);
      const fresh = await getAccessToken();
      return axios.get(url, { headers: { Authorization: `Bearer ${fresh}` } });
    }
    throw err;
  }
};

export const fetchArtists = async (artistIds) => {
  const batches = [];
  for (let i = 0; i < artistIds.length; i += 50) batches.push(artistIds.slice(i, i + 50));
  const results = await Promise.all(
    batches.map(async (batch) => {
      const { data } = await apiCall(`https://api.spotify.com/v1/artists?ids=${batch.join(',')}`);
      return data.artists;
    }),
  );
  return results.flat();
};

export const searchArtists = async (q) => {
  const { data } = await apiCall(
    `https://api.spotify.com/v1/search?type=artist&q=${encodeURIComponent(q)}&limit=10`,
  );
  return data.artists.items;
};
