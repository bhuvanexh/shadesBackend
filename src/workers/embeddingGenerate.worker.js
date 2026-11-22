import { makeWorker } from '../config/bull.js';
import UserShade from '../models/UserShade.js';
import CatalogItem from '../models/CatalogItem.js';
import embeddingService from '../services/embedding/index.js';
import { buildEmbeddingText } from '../services/shades/embeddingText.js';

// v3: one embedding per user shade, built from its items (spec §5.3). Only enqueued when
// SHADE_EMBEDDINGS=true. It is off by default because provider terms (TMDb, Spotify) restrict
// feeding their data to AI models; see DECISIONS, Phase 2.
const NAME = 'embedding-generate';

makeWorker(NAME, async (job) => {
  const { userShadeId } = job.data;
  const shade = await UserShade.findById(userShadeId).lean();
  if (!shade) return { skipped: 'shade deleted' };
  const items = await CatalogItem.find({ _id: { $in: shade.itemIds } }).lean();
  const text = buildEmbeddingText(shade, items);
  if (!text) return { skipped: 'no embeddable items' };
  const embedding = await embeddingService.embed(text);
  await UserShade.updateOne({ _id: userShadeId, version: shade.version }, { $set: { embedding } });
  return { dimensions: embedding.length };
});
