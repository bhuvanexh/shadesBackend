import mongoose from 'mongoose';

// Saved venues library (spec §14): picked from venue search or placed with a pin, reused when
// creating events. Venue points are places, not people (spec §18 rule 1 is about people).
const venueSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 150 },
    nameKey: { type: String, required: true, index: true }, // lower-cased, for search
    area: { type: String, required: true, trim: true, maxlength: 100 },
    address: { type: String, default: '', trim: true, maxlength: 300 },
    location: {
      type: { type: String, enum: ['Point'], default: 'Point' },
      coordinates: { type: [Number], required: true },
    },
    source: { type: String, enum: ['search', 'pin', 'import'], default: 'pin' },
    providerId: { type: String, default: null }, // geocoder id when picked from search
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true },
);
venueSchema.index({ location: '2dsphere' });
export const venueKey = (name) =>
  String(name || '')
    .trim()
    .toLowerCase();
venueSchema.pre('validate', function setKey() {
  if (this.name) this.nameKey = venueKey(this.name);
});

export default mongoose.model('Venue', venueSchema);
