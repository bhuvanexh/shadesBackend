// In-memory MapTiler geocoding stub for the smoke harness. Returns plausibly-
// shaped FeatureCollection-ish results without hitting the network.

export const searchPlaces = async (q) => {
  const term = String(q || '').trim();
  if (term.length < 2) return [];
  return [
    {
      id: `mock.${term.toLowerCase().replace(/\s+/g, '-')}`,
      placeName: `${term} (mocked)`,
      coordinates: { lng: 72.8777, lat: 19.076 },
      context: { country: 'India', region: 'Maharashtra', place: 'Mumbai' },
    },
  ];
};

export const reverseGeocode = async (lng, lat) => ({
  placeName: `Mock place near ${lat.toFixed(2)}, ${lng.toFixed(2)}`,
  coordinates: { lng, lat },
  context: { country: 'India', region: 'Maharashtra', place: 'Mumbai' },
});

export const GEOCODING_ATTRIBUTION = '© MapTiler © OpenStreetMap contributors';
export const geocodingProvider = () => 'mock';
