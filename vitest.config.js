import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.test.js', 'test/**/*.test.js'],
    setupFiles: ['test/setup.js'],
    // Integration tests each start an in-memory MongoDB; run files one at a time.
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 120_000,
    // Never touch real services from tests. dotenv does not override variables set here.
    env: {
      NODE_ENV: 'test',
      MONGO_URI: 'mongodb://127.0.0.1:1/unused-by-tests',
      REDIS_URL: 'redis://127.0.0.1:1',
      JWT_SECRET: 'test-secret-0123456789abcdef0123456789abcdef0123456789abcdef',
      GOOGLE_AUTH_MOCK: 'true',
      CATALOG_PROVIDER_MOCK: 'true',
      CATALOG_CONTACT: 'tests@example.com',
      TMDB_ACCESS_TOKEN: '',
      GOOGLE_CLIENT_ID: '',
      MAPTILER_API_KEY: '',
      GEMINI_API_KEY: '',
      SPOTIFY_CLIENT_ID: '',
      SPOTIFY_CLIENT_SECRET: '',
      AI_PROVIDER_MOCK: 'true',
      NOMINATIM_MOCK: 'true',
      SECRETS_KEY: 'MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=',
    },
  },
});
