import axios from 'axios';
import { geocoding } from '../../config/env.js';

export const geocode = async (query) => {
  const { data } = await axios.get('https://nominatim.openstreetmap.org/search', {
    params: { q: query, format: 'json', limit: 1 },
    headers: { 'User-Agent': geocoding.userAgent },
  });
  if (!data[0]) return null;
  return {
    lat: parseFloat(data[0].lat),
    lng: parseFloat(data[0].lon),
    displayName: data[0].display_name,
  };
};
