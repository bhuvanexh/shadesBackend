import mongoose from 'mongoose';

// Our own list of Delhi NCR areas (Phase 14): what people pick for their dot and what events are
// placed in when the exact venue isn't known. City > area > sub-area ("Sector 14" under Dwarka).
// Seeded from src/seed/data/ncr-areas.json (built from Overture Maps; tools/places/); admins can
// rename or hide one, and the seed then leaves it alone (editedAt).

export const NCR_CITIES = Object.freeze({
  delhi: 'Delhi',
  noida: 'Noida',
  'greater-noida': 'Greater Noida',
  gurugram: 'Gurugram',
  faridabad: 'Faridabad',
  ghaziabad: 'Ghaziabad',
});

const areaSchema = new mongoose.Schema(
  {
    key: { type: String, required: true, unique: true }, // 'delhi--saket', stable across seeds
    name: { type: String, required: true, trim: true, maxlength: 100 },
    // What people see: "Saket", "Sector 14, Dwarka", "Sector 18, Noida".
    label: { type: String, required: true, trim: true, maxlength: 120 },
    parentKey: { type: String, default: null, index: true },
    city: { type: String, enum: Object.keys(NCR_CITIES), required: true, index: true },
    location: {
      type: { type: String, enum: ['Point'], default: 'Point' },
      coordinates: { type: [Number], required: true },
    },
    searchKey: { type: String, default: '' }, // normalised label + city name, for matching
    hidden: { type: Boolean, default: false },
    source: { type: String, enum: ['dataset', 'admin'], default: 'dataset' },
    editedAt: { type: Date, default: null }, // set by admin edits; the seed skips edited areas
  },
  { timestamps: true },
);
areaSchema.index({ location: '2dsphere' });

export default mongoose.model('Area', areaSchema);
