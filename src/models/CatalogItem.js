import mongoose from 'mongoose';
import { ITEM_KINDS } from '../constants/shades.js';

// One shared, de-duplicated record per item (spec §5.3), keyed by provider + kind + provider id.
// Users' shade lists point here, so two people who pick the same artist point at the same item.
//
// provider 'text' = "Can't find it? Add as text": providerId is the normalised text and the item
// is unverified (matches only on that text).

export const CATALOG_PROVIDERS = ['musicbrainz', 'itunes', 'tmdb', 'openlibrary', 'text'];

const catalogItemSchema = new mongoose.Schema(
  {
    kind: { type: String, enum: ITEM_KINDS, required: true },
    provider: { type: String, enum: CATALOG_PROVIDERS, required: true },
    providerId: { type: String, required: true, maxlength: 200 },
    // `${provider}:${kind}:${providerId}`, unique.
    key: { type: String, required: true, unique: true },

    title: { type: String, required: true, maxlength: 200 },
    subtitle: { type: String, default: '', maxlength: 200 },
    year: { type: Number, default: null },
    language: { type: String, default: null, maxlength: 20 },
    genres: { type: [String], default: [] },
    tags: { type: [String], default: [] },
    // Keys of the item's creators, e.g. 'musicbrainz:artist:<mbid>' for an album's artist,
    // 'tmdb:director:<id>' for a film. Powers the "same creator" match signal (spec §6.1).
    creatorIds: { type: [String], default: [] },
    creatorNames: { type: [String], default: [] },
    // Small image for lists: TMDb posters, Open Library covers and (Phase 12) Cover Art Archive
    // album covers; songs use their album's. Never on the globe or map labels.
    thumbUrl: { type: String, default: null },

    // Songs exist as many recordings. Same normalised title + main artist = same song.
    matchKey: { type: String, default: null, index: true },

    verified: { type: Boolean, default: true },
    userCount: { type: Number, default: 0, min: 0 },
    enrichedAt: { type: Date, default: null },

    // --- Phase 12: the local music index and reconcile (spec §5.5) ---
    // Where the item came from: a user's pick, the popularity importer, or an admin.
    source: {
      type: String,
      enum: ['pick', 'import', 'admin', 'chart', 'core'],
      default: 'pick',
    },
    // ListenBrainz listeners (total_user_count). 0 = no data (films, books, typed items).
    popularity: { type: Number, default: 0, min: 0 },
    popularityAt: { type: Date, default: null },
    // Admin boost, 0–3; each level multiplies the rank score by 10 (mainly for Indian music).
    boost: { type: Number, default: 0, min: 0, max: 3 },
    // Kept in step by services/catalog/derived.js on every write.
    rankScore: { type: Number, default: 100 },
    searchKeys: { type: [String], default: [] },
    cleanTitle: { type: String, default: '', maxlength: 200 },
    // Typed texts merged into this item (as typedKey gives them). Typing one again resolves
    // straight to this item.
    aliases: { type: [String], default: [] },
    // Picks in the last 7 days, recounted daily ("trending" in Popular on Shades).
    trendingCount: { type: Number, default: 0, min: 0 },
    // Position on Apple's "most played in India" chart (1–100), refreshed daily; null off it.
    chartRank: { type: Number, default: null },
    chartAt: { type: Date, default: null },
    // Typed items only: the verified item they were merged into. Kept so undo works and so the
    // same text keeps resolving to the verified item.
    mergedInto: { type: mongoose.Schema.Types.ObjectId, ref: 'CatalogItem', default: null },
    // Typed items only: the nightly reconcile's bookkeeping.
    reconcile: {
      checkedAt: { type: Date, default: null },
      attempts: { type: Number, default: 0 },
    },
  },
  { timestamps: true },
);

catalogItemSchema.index({ kind: 1, userCount: -1 });
// Local search (spec §5.5): one indexed prefix-key lookup sorted by rank; picked items separately.
catalogItemSchema.index({ kind: 1, searchKeys: 1, rankScore: -1 });
catalogItemSchema.index(
  { kind: 1, searchKeys: 1, userCount: -1 },
  { partialFilterExpression: { userCount: { $gt: 0 } } },
);
catalogItemSchema.index({ kind: 1, rankScore: -1 });
// Reconcile: typed items by how many people list them; candidates by cleaned title or alias.
catalogItemSchema.index({ provider: 1, userCount: -1 });
catalogItemSchema.index({ kind: 1, cleanTitle: 1 });
catalogItemSchema.index({ kind: 1, aliases: 1 });

export const catalogKey = (provider, kind, providerId) => `${provider}:${kind}:${providerId}`;

export default mongoose.model('CatalogItem', catalogItemSchema);
