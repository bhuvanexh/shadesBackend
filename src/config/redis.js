import Redis from 'ioredis';
import { nodeEnv, redisUrl } from './env.js';

// Local API development uses ioredis-mock so a missing Redis service cannot
// prevent startup or break cache/rate-limit paths. Workers need real Redis for BullMQ.
const redis =
  nodeEnv !== 'production' && process.env.REDIS_REQUIRED !== 'true'
    ? new (await import('ioredis-mock')).default()
    : new Redis(redisUrl, {
        lazyConnect: true,
        maxRetriesPerRequest: null,
        enableReadyCheck: true,
      });

export default redis;
