// Zoom level (from frontend) → H3 resolution
export const ZOOM_TO_H3 = {
  0: 1,   // Globe view — ~840 cells worldwide
  1: 3,   // Continent — ~41K cells
  2: 4,   // Large country
  3: 5,   // Country / state
  4: 7,   // City
  5: 9,   // Locality (max zoom)
};

export const ALL_RESOLUTIONS = [1, 3, 4, 5, 7, 9];
