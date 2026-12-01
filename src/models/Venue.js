import mongoose from 'mongoose';

// The places library (spec §14; Phase 14): Delhi NCR venues, landmarks, malls, metro stations…
// picked when creating events. Seeded from src/seed/data/ncr-places.json (datasetId), grown by
// admins (a Google Maps link or a pin) and by approved submissions. Venue points are places, not
// people (spec §18 rule 1 is about people).

export const VENUE_KINDS = Object.freeze([
  'metro',
  'railway',
  'mall',
  'cinema',
  'theatre',
  'music',
  'bar',
  'museum',
  'gallery',
  'stadium',
  'fun',
  'park',
  'landmark',
  'hub',
  'venue',
  'campus',
  'cafe',
  'other',
]);

const venueSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 150 },
    nameKey: { type: String, required: true, index: true }, // lower-cased, for search
    // Area label shown with the name ("Vasant Vihar"); areaKey links it to our areas list.
    area: { type: String, required: true, trim: true, maxlength: 120 },
    areaKey: { type: String, default: null, index: true },
    city: { type: String, default: null },
    kind: { type: String, enum: VENUE_KINDS, default: 'other', index: true },
    address: { type: String, default: '', trim: true, maxlength: 300 },
    location: {
      type: { type: String, enum: ['Point'], default: 'Point' },
      coordinates: { type: [Number], required: true },
    },
    // search: picked from the old geocoder (before Phase 14); pin: placed on the map; link: from a
    // Google Maps link; dataset: the seeded places list; import: bulk imports.
    source: {
      type: String,
      enum: ['search', 'pin', 'link', 'dataset', 'import'],
      default: 'pin',
    },
    providerId: { type: String, default: null }, // geocoder id when picked from search (legacy)
    datasetId: { type: String, default: null }, // seeded places: 'delhi--cinema--pvr-priya…'
    hidden: { type: Boolean, default: false }, // hidden from search (seeded places aren't deleted)
    editedAt: { type: Date, default: null }, // set by admin edits; the seed skips edited places
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true },
);
venueSchema.index({ location: '2dsphere' });
venueSchema.index(
  { datasetId: 1 },
  { unique: true, partialFilterExpression: { datasetId: { $type: 'string' } } },
);
export const venueKey = (name) =>
  String(name || '')
    .trim()
    .toLowerCase();
venueSchema.pre('validate', function setKey() {
  if (this.name) this.nameKey = venueKey(this.name);
});

export default mongoose.model('Venue', venueSchema);
