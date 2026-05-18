import { Queue, Worker } from 'bullmq';
import redis from './redis.js';

const defaultJobOptions = {
  attempts: 3,
  backoff: { type: 'exponential', delay: 5000 },
  removeOnComplete: { count: 100 },
  removeOnFail: { count: 500 },
};

export const makeQueue = (name) => new Queue(name, { connection: redis, defaultJobOptions });
export const makeWorker = (name, processor) => new Worker(name, processor, { connection: redis });
