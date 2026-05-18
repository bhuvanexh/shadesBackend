import Redis from 'ioredis';
import { redisUrl } from './env.js';

const redis = new Redis(redisUrl, {
  maxRetriesPerRequest: null,
  enableReadyCheck: true,
});

export default redis;
