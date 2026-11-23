// Development and test stand-in for MapTiler venue search (AGENT_RULES §7). Never used in
// production: geocoding.js refuses the mock when NODE_ENV is production.
// [name, area, address, lng, lat]
export const MOCK_PLACES = Object.freeze([
  [
    'Piano Man Jazz Club',
    'Safdarjung',
    'B-6 Commercial Complex, Safdarjung Enclave',
    77.1956,
    28.5639,
  ],
  ['Depot48', 'Hauz Khas', 'Hauz Khas Village', 77.1947, 28.5535],
  ['Summer House Café', 'Hauz Khas', 'Aurobindo Place Market', 77.2003, 28.5432],
  ['Kunzum Travel Café', 'Hauz Khas', 'T-49 Hauz Khas Village', 77.1941, 28.5537],
  ['India Habitat Centre', 'Lodhi', 'Lodhi Road', 77.2253, 28.5893],
  ['Kiran Nadar Museum of Art', 'Saket', 'DLF South Court Mall, Saket', 77.2187, 28.5285],
  ['Bahrisons Booksellers', 'Khan Market', '31 Khan Market', 77.2273, 28.6003],
  ['Oxford Bookstore', 'Connaught Place', 'N-81 Connaught Place', 77.2196, 28.6327],
  ['The Piano Man Gurugram', 'Cyber Hub', 'DLF Cyber Hub', 77.0888, 28.495],
  ['Social Hauz Khas', 'Hauz Khas', '9A & 12 Hauz Khas Village', 77.1944, 28.5541],
  ['Lodhi Garden', 'Lodhi', 'Lodhi Road', 77.2197, 28.5931],
  ['Mehrauli Archaeological Park', 'Mehrauli', 'Anuvrat Marg', 77.1855, 28.5183],
  ['Siri Fort Auditorium', 'Siri Fort', 'August Kranti Marg', 77.2207, 28.5517],
  ['PVR Director’s Cut', 'Vasant Kunj', 'Ambience Mall, Vasant Kunj', 77.1567, 28.5409],
  ['Kamani Auditorium', 'Mandi House', '1 Copernicus Marg', 77.2349, 28.6253],
  ['Majnu ka Tilla Café Street', 'Majnu ka Tilla', 'New Aruna Nagar', 77.227, 28.7011],
]);

const toResult = ([name, area, address, lng, lat], i) => ({
  id: `mock.${i}`,
  name,
  placeName: `${name}, ${address}, ${area}, Delhi`,
  coordinates: { lng, lat },
  context: { country: 'India', region: 'Delhi', place: 'Delhi', neighborhood: area },
});

export const mockSearch = (term, limit = 5) => {
  const q = term.toLowerCase();
  return MOCK_PLACES.map(toResult)
    .filter((p) => p.placeName.toLowerCase().includes(q))
    .slice(0, limit);
};

// No neighbourhood: callers fall back to the curated NCR localities (as without a key before).
export const mockReverse = (lng, lat) => ({
  placeName: 'Pinned place, Delhi',
  coordinates: { lng, lat },
  context: { country: 'India', region: 'Delhi', place: 'Delhi' },
});
