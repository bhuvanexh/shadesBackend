import { vi } from 'vitest';

// External providers are never called from tests (AGENT_RULES §6).
vi.mock('../src/queues/index.js', () => {
  const stub = () => ({ add: vi.fn(async () => ({ id: 'stub' })) });
  return {
    letterboxdFetchQueue: stub(),
    goodreadsFetchQueue: stub(),
    embeddingGenerateQueue: stub(),
    guestCleanupQueue: stub(),
    catalogEnrichQueue: stub(),
    bumpExpiryQueue: stub(),
    scheduleGuestCleanup: vi.fn(async () => null),
    scheduleBumpExpiry: vi.fn(async () => null),
    rarityQueue: stub(),
    scheduleRarity: vi.fn(async () => null),
    catalogQueue: stub(),
    scheduleCatalog: vi.fn(async () => null),
    instagramWatchQueue: stub(),
    scheduleInstagramWatch: vi.fn(async () => null),
  };
});
vi.mock('../src/services/embedding/index.js', () => ({
  default: { embed: vi.fn(async () => [0.1, 0.2, 0.3]) },
}));
