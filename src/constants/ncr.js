// Delhi NCR launch area (spec §4.5).
//
// NCR_RING source: the hand-simplified 14-point hull from the approved v2 map prototype
// (docs/archive/v2/prototype/ncr-map-prototype.html), also used by the frontend veil in
// frontend/src/map/config.js. It covers the launch cities in spec §1 (Delhi, Gurugram, Noida,
// Greater Noida, Ghaziabad, Faridabad). It is NOT the administrative NCR Planning Board region,
// which also includes districts in Haryana, UP and Rajasthan that are out of scope for launch.
// Keep both copies identical.
export const NCR_RING = Object.freeze([
  [76.84, 28.88],
  [77.05, 28.93],
  [77.22, 28.89],
  [77.4, 28.82],
  [77.52, 28.72],
  [77.56, 28.58],
  [77.49, 28.42],
  [77.36, 28.33],
  [77.2, 28.3],
  [77.02, 28.33],
  [76.9, 28.4],
  [76.82, 28.52],
  [76.8, 28.7],
  [76.84, 28.88],
]);

// Curated locality names people actually use, from frontend/src/map/markers/places.js.
// Used as a fallback display name when reverse geocoding is unavailable. [name, lng, lat]
export const NCR_LOCALITIES = Object.freeze([
  ['Connaught Place', 77.2167, 28.6315],
  ['Hauz Khas', 77.1943, 28.5535],
  ['Khan Market', 77.2273, 28.6003],
  ['Lodhi', 77.2197, 28.5859],
  ['Saket', 77.2066, 28.5245],
  ['Mehrauli', 77.1855, 28.5183],
  ['Chandni Chowk', 77.2303, 28.6506],
  ['Majnu ka Tilla', 77.227, 28.7011],
  ['Karol Bagh', 77.19, 28.6519],
  ['Rajouri Garden', 77.1223, 28.6415],
  ['Vasant Kunj', 77.159, 28.52],
  ['Shahpur Jat', 77.2154, 28.5494],
  ['Nizamuddin', 77.244, 28.591],
  ['GK', 77.2375, 28.547],
  ['Okhla', 77.276, 28.5355],
  ['Aerocity', 77.121, 28.5485],
  ['Dwarka', 77.046, 28.5921],
  ['Cyber Hub', 77.0888, 28.495],
  ['Golf Course Rd', 77.1, 28.452],
  ['Gurugram', 77.065, 28.4687],
  ['Noida', 77.326, 28.57],
  ['Film City', 77.318, 28.596],
  ['Indirapuram', 77.37, 28.642],
  ['Faridabad', 77.3178, 28.4089],
  ['Mayur Vihar', 77.295, 28.608],
  ['North Campus', 77.21, 28.688],
]);

export const H3_PERSON_RESOLUTION = 7;
