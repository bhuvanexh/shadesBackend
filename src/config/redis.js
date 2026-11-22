import Redis from 'ioredis';
import { nodeEnv, redisUrl } from './env.js';

// Local API development uses ioredis-mock so a missing Redis service cannot
// prevent startup or break cache/rate-limit paths. Workers need real Redis for BullMQ.
// True when the in-memory mock is in use: BullMQ jobs can't run on it, so callers run their
// work inline instead (services/jobs/dispatch.js).
export const isRedisMock = nodeEnv !== 'production' && process.env.REDIS_REQUIRED !== 'true';

const redis = isRedisMock
  ? new (await import('ioredis-mock')).default()
  : new Redis(redisUrl, {
      lazyConnect: true,
      maxRetriesPerRequest: null,
      enableReadyCheck: true,
    });

export default redis;
