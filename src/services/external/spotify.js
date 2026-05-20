import axios from 'axios';
import redis from '../../config/redis.js';
import { spotify } from '../../config/env.js';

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
    return data.access_token;
  } catch (err) {
    const status = err?.response?.status;
    const body = err?.response?.data?.error_description || err?.response?.data?.error || err?.message;
    throw new Error(`Spotify auth failed (HTTP ${status || '?'}): ${body || 'unknown error'}`);
  }
};

const apiCall = async (url) => {
  const token = await getAccessToken();
  return axios.get(url, { headers: { Authorization: `Bearer ${token}` } });
};

export const parsePlaylistId = (url) => {
  const match = url.match(/playlist\/([a-zA-Z0-9]+)/);
  if (!match) throw new Error('Invalid Spotify playlist URL');
  return match[1];
};

export const fetchPlaylist = async (playlistId) => {
  const { data } = await apiCall(`https://api.spotify.com/v1/playlists/${playlistId}`);
  return data;
};

export const fetchPlaylistTracks = async (playlistId) => {
  let tracks = [];
  let url = `https://api.spotify.com/v1/playlists/${playlistId}/tracks?limit=100`;
  while (url) {
    const { data } = await apiCall(url);
    tracks = tracks.concat(data.items.map((i) => i.track).filter(Boolean));
    url = data.next;
  }
  return tracks;
};

export const fetchArtists = async (artistIds) => {
  const batches = [];
  for (let i = 0; i < artistIds.length; i += 50) batches.push(artistIds.slice(i, i + 50));
  const results = await Promise.all(batches.map(async (batch) => {
    const { data } = await apiCall(`https://api.spotify.com/v1/artists?ids=${batch.join(',')}`);
    return data.artists;
  }));
  return results.flat();
};

export const searchArtists = async (q) => {
  const { data } = await apiCall(
    `https://api.spotify.com/v1/search?type=artist&q=${encodeURIComponent(q)}&limit=10`,
  );
  return data.artists.items;
};
