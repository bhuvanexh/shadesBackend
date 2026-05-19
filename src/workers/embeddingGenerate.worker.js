import { makeWorker } from '../config/bull.js';
import UserShade from '../models/UserShade.js';
import shadeDefinitions from '../modules/shades/definitions/index.js';
import embeddingService from '../services/embedding/index.js';

makeWorker('embedding-generate', async (job) => {
  const { userShadeId } = job.data;
  const shade = await UserShade.findById(userShadeId);
  if (!shade) throw new Error('UserShade not found');

  const definition = shadeDefinitions[shade.shade];
  if (!definition) throw new Error(`Unknown shade: ${shade.shade}`);

  const text = definition.buildEmbeddingText(shade.data);
  const embedding = await embeddingService.embed(text);

  await UserShade.updateOne({ _id: userShadeId }, { embedding });
});
