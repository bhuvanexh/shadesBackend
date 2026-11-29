import mongoose from 'mongoose';

// The music index importer's work list (spec §5.5): artists to fetch top albums and songs for,
// most popular first. Being a collection makes the import resumable: stop it any time and the
// next run carries on with the pending rows.
const catalogImportArtistSchema = new mongoose.Schema(
  {
    mbid: { type: String, required: true, unique: true, maxlength: 36 },
    name: { type: String, default: '', maxlength: 200 },
    // ListenBrainz listeners; null until the batch popularity lookup fills it.
    popularity: { type: Number, default: null },
    // Seeded (starter list) and admin-added artists jump the queue regardless of popularity.
    source: { type: String, enum: ['sitewide', 'collab', 'seed', 'admin'], required: true },
    priority: { type: Number, default: 0 },
    // 'in' = Indian (or recorded with an Indian artist, until the import confirms it).
    region: { type: String, enum: ['in', null], default: null },
    // 'removed' = taken out by the obscure-artist cleanup (spec §5.5); never queued again.
    status: { type: String, enum: ['pending', 'done', 'failed', 'removed'], default: 'pending' },
    attempts: { type: Number, default: 0 },
    items: { type: Number, default: 0 },
    doneAt: { type: Date, default: null },
    // Weekly new-release check (spec §5.5).
    releasesCheckedAt: { type: Date, default: null },
  },
  { timestamps: true },
);

catalogImportArtistSchema.index({ status: 1, priority: -1 });
catalogImportArtistSchema.index({ status: 1, region: 1, priority: -1 });
catalogImportArtistSchema.index({ status: 1, popularity: 1 });

/** Seed and admin rows first, then by listeners. */
export const priorityFor = (source, popularity) =>
  (source === 'seed' || source === 'admin' ? 1e12 : 0) + Math.max(0, popularity || 0);

export default mongoose.model('CatalogImportArtist', catalogImportArtistSchema);
