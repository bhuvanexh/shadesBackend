import { latLngToCell, cellToLatLng, polygonToCells } from 'h3-js';
import { ALL_RESOLUTIONS } from '../../constants/h3Resolutions.js';

export const computeAllCells = (lat, lng) => {
  const cells = {};
  ALL_RESOLUTIONS.forEach((res) => {
    cells[`res${res}`] = latLngToCell(lat, lng, res);
  });
  return cells;
};

export const cellsInBoundingBox = (bbox, resolution) => {
  // bbox: [minLng, minLat, maxLng, maxLat]
  const polygon = [[
    [bbox[1], bbox[0]],
    [bbox[1], bbox[2]],
    [bbox[3], bbox[2]],
    [bbox[3], bbox[0]],
    [bbox[1], bbox[0]],
  ]];
  return polygonToCells(polygon, resolution);
};

export const cellCentroid = (cellId) => {
  const [lat, lng] = cellToLatLng(cellId);
  return { lat, lng };
};
