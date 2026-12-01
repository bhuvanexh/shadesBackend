import { readFileSync } from 'node:fs';
import Area from '../models/Area.js';
import Venue, { venueKey } from '../models/Venue.js';
import { invalidateAreas, normaliseText } from '../services/geo/areas.js';

// Load our Delhi NCR areas and places (Phase 14) from src/seed/data/. Idempotent: upserts by key /
// datasetId, never touches anything an admin edited (editedAt) or hid, never deletes. Real data,
// so it runs in production too (deploy.sh runs it after the migrations).

const dataFile = (name) => new URL(`./data/${name}`, import.meta.url);
const readJson = (name) => JSON.parse(readFileSync(dataFile(name), 'utf8'));

export const seedPlaces = async ({
  areas = readJson('ncr-areas.json'),
  places = readJson('ncr-places.json'),
} = {}) => {
  // Unique keys must exist before upserting (this may run before the API ever started).
  await Promise.all([Area.createIndexes(), Venue.createIndexes()]);
  const cityName = Object.fromEntries((areas.cities || []).map((c) => [c.key, c.name]));

  const editedAreas = new Set(
    (
      await Area.find({ editedAt: { $ne: null } })
        .select('key')
        .lean()
    ).map((a) => a.key),
  );
  const areaOps = areas.areas
    .filter((a) => !editedAreas.has(a.key))
    .map((a) => ({
      updateOne: {
        filter: { key: a.key },
        update: {
          $set: {
            name: a.name,
            label: a.label,
            parentKey: a.parentKey,
            city: a.city,
            location: { type: 'Point', coordinates: [a.lng, a.lat] },
            searchKey: normaliseText(`${a.label} ${cityName[a.city] || ''}`),
            source: 'dataset',
          },
          $setOnInsert: { hidden: false, editedAt: null },
        },
        upsert: true,
      },
    }));
  const areaResult = areaOps.length ? await Area.bulkWrite(areaOps, { ordered: false }) : null;

  const editedPlaces = new Set(
    (
      await Venue.find({ datasetId: { $ne: null }, editedAt: { $ne: null } })
        .select('datasetId')
        .lean()
    ).map((v) => v.datasetId),
  );
  const placeOps = places.places
    .filter((p) => !editedPlaces.has(p.datasetId))
    .map((p) => ({
      updateOne: {
        filter: { datasetId: p.datasetId },
        update: {
          $set: {
            name: p.name,
            nameKey: venueKey(p.name),
            area: p.area,
            areaKey: p.areaKey,
            city: p.city,
            kind: p.kind,
            address: p.address || '',
            location: { type: 'Point', coordinates: [p.lng, p.lat] },
            source: 'dataset',
          },
          $setOnInsert: { hidden: false, editedAt: null },
        },
        upsert: true,
      },
    }));
  const placeResult = placeOps.length ? await Venue.bulkWrite(placeOps, { ordered: false }) : null;

  invalidateAreas();
  return {
    areas: {
      inserted: areaResult?.upsertedCount || 0,
      updated: areaResult?.modifiedCount || 0,
      skippedEdited: editedAreas.size,
    },
    places: {
      inserted: placeResult?.upsertedCount || 0,
      updated: placeResult?.modifiedCount || 0,
      skippedEdited: editedPlaces.size,
    },
  };
};
