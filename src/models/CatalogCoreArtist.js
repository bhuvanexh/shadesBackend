import mongoose from 'mongoose';

// The core set's work list (spec §5.5, Phase 12b): one row per artist in
// constants/catalogCoreArtists.json, with the Apple artist it was matched to. Makes the import
// resumable and gives the weekly release check its list.
const catalogCoreArtistSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, maxlength: 200 },
    key: { type: String, required: true, unique: true }, // normalised name
    group: { type: String, default: '' },
    tier: { type: String, enum: ['focus', 'standard', 'limited'], required: true },
    // pending → matched on Apple → done; 'unmatched' = no exact name on the India store.
    status: { type: String, enum: ['pending', 'done', 'unmatched'], default: 'pending' },
    appleArtistId: { type: String, default: null },
    appleName: { type: String, default: '' },
    genre: { type: String, default: '' },
    songs: { type: Number, default: 0 },
    albums: { type: Number, default: 0 },
    // A few of the songs kept, so a person can check the match was the right artist.
    sample: { type: [String], default: [] },
    doneAt: { type: Date, default: null },
    // Weekly new-release check.
    checkedAt: { type: Date, default: null },
  },
  { timestamps: true },
);
catalogCoreArtistSchema.index({ status: 1, tier: 1 });

export default mongoose.models.CatalogCoreArtist ||
  mongoose.model('CatalogCoreArtist', catalogCoreArtistSchema);
