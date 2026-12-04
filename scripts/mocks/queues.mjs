// The three BullMQ queues stubbed as in-memory no-ops for the smoke harness.
// In production they connect to Redis via ioredis + Lua scripts (not supported by ioredis-mock).
// Music has no queue — manual-fill only since Spotify retired playlist access for new apps.
const makeQueueStub = (name) => ({
  name,
  jobs: [],
  async add(jobName, data) {
    this.jobs.push({ jobName, data, addedAt: new Date() });
    return { id: `${name}-${this.jobs.length}`, data };
  },
});

export const letterboxdFetchQueue = makeQueueStub('letterboxd-fetch');
export const goodreadsFetchQueue = makeQueueStub('goodreads-fetch');
export const embeddingGenerateQueue = makeQueueStub('embedding-generate');
export const guestCleanupQueue = makeQueueStub('guest-cleanup');
export const scheduleGuestCleanup = async () => null;
export const catalogEnrichQueue = makeQueueStub('catalog-enrich');
export const catalogQueue = makeQueueStub('catalog-maintenance');
export const scheduleCatalog = async () => null;
export const bumpExpiryQueue = makeQueueStub('bump-expiry');
export const scheduleBumpExpiry = async () => null;
export const rarityQueue = makeQueueStub('rarity-recompute');
export const scheduleRarity = async () => null;
export const instagramWatchQueue = makeQueueStub('instagram-watch');
export const scheduleInstagramWatch = async () => null;
