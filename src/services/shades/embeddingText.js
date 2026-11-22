// Text a shade's embedding is generated from (only when SHADE_EMBEDDINGS=true).
// Uses only open-data providers' items (MusicBrainz CC0 core data, Open Library) and the user's
// own text items. TMDb items are excluded: TMDb's terms reserve ML/AI uses of its data.
const EMBEDDABLE = new Set(['musicbrainz', 'openlibrary', 'text']);

export const buildEmbeddingText = (shade, items) => {
  const byId = new Map(items.map((item) => [String(item._id), item]));
  const parts = [];
  const lists = shade.lists instanceof Map ? Object.fromEntries(shade.lists) : shade.lists || {};
  for (const entries of Object.values(lists)) {
    for (const { itemId } of [...entries].sort((a, b) => a.rank - b.rank)) {
      const item = byId.get(String(itemId));
      if (!item || !EMBEDDABLE.has(item.provider)) continue;
      parts.push([item.title, ...(item.creatorNames || []), ...(item.genres || [])].join(' '));
    }
  }
  return parts.join(' • ');
};
