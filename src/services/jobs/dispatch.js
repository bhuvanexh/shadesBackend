// Run background work through BullMQ when real Redis is available, otherwise inline.
// `npm run dev:local` uses an in-memory Redis mock that BullMQ can't run on, so local work runs
// in-process after the response. Tests (NODE_ENV=test) await it so assertions are deterministic.
import { isRedisMock } from '../../config/redis.js';
import { nodeEnv } from '../../config/env.js';

export const dispatchJob = async (queue, name, data, inline) => {
  if (!isRedisMock) {
    await queue.add(name, data);
    return;
  }
  const run = () =>
    Promise.resolve()
      .then(() => inline(data))
      .catch((err) => console.warn(`[jobs] inline ${name} failed: ${err?.message || err}`));
  if (nodeEnv === 'test') await run();
  else setImmediate(run);
};
