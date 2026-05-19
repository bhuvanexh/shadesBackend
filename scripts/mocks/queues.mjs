// All four BullMQ queues stubbed as in-memory no-ops for the smoke harness.
// In production they connect to Redis via ioredis + Lua scripts (not supported by ioredis-mock).
const makeQueueStub = (name) => ({
  name,
  jobs: [],
  async add(jobName, data) {
    this.jobs.push({ jobName, data, addedAt: new Date() });
    return { id: `${name}-${this.jobs.length}`, data };
  },
});

export const spotifyAnalysisQueue = makeQueueStub('spotify-analysis');
export const letterboxdFetchQueue = makeQueueStub('letterboxd-fetch');
export const goodreadsFetchQueue = makeQueueStub('goodreads-fetch');
export const embeddingGenerateQueue = makeQueueStub('embedding-generate');
