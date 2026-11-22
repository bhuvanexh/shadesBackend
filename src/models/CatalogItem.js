import mongoose from 'mongoose';
import { ITEM_KINDS } from '../constants/shades.js';

// One shared, de-duplicated record per item (spec §5.3), keyed by provider + kind + provider id.
// Users' shade lists point here, so two people who pick the same artist point at the same item.
//
// provider 'text' = "Can't find it? Add as text": providerId is the normalised text and the item
// is unverified (matches only on that text).

export const CATALOG_PROVIDERS = ['musicbrainz', 'tmdb', 'openlibrary', 'text'];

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
    // Small image for the picker and editor, only where the provider's terms allow
    // (TMDb posters, Open Library covers). Never shown on shade cards (spec §11.1).
    thumbUrl: { type: String, default: null },

    // Songs exist as many recordings. Same normalised title + main artist = same song.
    matchKey: { type: String, default: null, index: true },

    verified: { type: Boolean, default: true },
    userCount: { type: Number, default: 0, min: 0 },
    enrichedAt: { type: Date, default: null },
  },
  { timestamps: true },
);

catalogItemSchema.index({ kind: 1, userCount: -1 });

export const catalogKey = (provider, kind, providerId) => `${provider}:${kind}:${providerId}`;

export default mongoose.model('CatalogItem', catalogItemSchema);
