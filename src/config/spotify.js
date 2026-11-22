import axios from 'axios';
import redis from './redis.js';
import { spotify } from './env.js';

export const TOKEN_KEY = 'spotify:access_token';

export const spotifyApi = axios.create({
  baseURL: 'https://api.spotify.com/v1',
});

export const getAccessToken = async () => {
  const cached = await redis.get(TOKEN_KEY);
  if (cached) return cached;

  const credentials = Buffer.from(`${spotify.clientId}:${spotify.clientSecret}`).toString('base64');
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
};
