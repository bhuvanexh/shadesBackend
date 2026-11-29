const requiredEnvVars = ['MONGO_URI', 'REDIS_URL', 'JWT_SECRET'];

requiredEnvVars.forEach((key) => {
  if (!process.env[key]) {
    throw new Error(`Missing required environment variable: ${key}`);
  }
});

// JWT_SECRET gets a stricter check than presence alone. A weak or placeholder
// signing key means every token in the system is forgeable by anyone who has
// read the repo, so this fails loudly at startup rather than degrading quietly.
const PLACEHOLDER_SECRETS = new Set([
  'your_jwt_secret_here',
  'your_jwt_secret',
  'changeme',
  'secret',
]);
const MIN_JWT_SECRET_LENGTH = 32;

const validateJwtSecret = (secret) => {
  const hint =
    "Generate one with: node -e \"console.log(require('crypto').randomBytes(32).toString('hex'))\"";

  if (PLACEHOLDER_SECRETS.has(secret.trim().toLowerCase())) {
    throw new Error(`JWT_SECRET is still the placeholder value from .env.example. ${hint}`);
  }
  if (secret.length < MIN_JWT_SECRET_LENGTH) {
    throw new Error(
      `JWT_SECRET must be at least ${MIN_JWT_SECRET_LENGTH} characters (got ${secret.length}). ${hint}`,
    );
  }
};

validateJwtSecret(process.env.JWT_SECRET);

export const port = Number(process.env.PORT) || 5000;
export const nodeEnv = process.env.NODE_ENV || 'development';
export const mongoUri = process.env.MONGO_URI;
export const redisUrl = process.env.REDIS_URL;
export const jwt = {
  secret: process.env.JWT_SECRET,
  // Google users and admins. Guests get a longer token: for them the token IS the account.
  expiresIn: process.env.JWT_EXPIRES_IN || '30d',
  guestExpiresIn: process.env.GUEST_JWT_EXPIRES_IN || '365d',
};
export const google = { clientId: process.env.GOOGLE_CLIENT_ID };
export const gemini = { apiKey: process.env.GEMINI_API_KEY };
export const spotify = {
  clientId: process.env.SPOTIFY_CLIENT_ID,
  clientSecret: process.env.SPOTIFY_CLIENT_SECRET,
};
export const maptiler = { apiKey: process.env.MAPTILER_API_KEY };
export const tmdb = { accessToken: process.env.TMDB_ACCESS_TOKEN };
// Shade catalogues (spec §5.2). MusicBrainz and Open Library require a contact in the User-Agent.
// CATALOG_PROVIDER_MOCK=true serves scripts/fixtures/catalog.json instead (tests, offline dev).
export const catalog = {
  contact: process.env.CATALOG_CONTACT || '',
  mock: process.env.CATALOG_PROVIDER_MOCK === 'true',
  // Phase 12, the local music index (spec §5.5).
  // Optional ListenBrainz user token; may raise its rate limit. Reads work without one.
  listenbrainzToken: process.env.LISTENBRAINZ_TOKEN || '',
  // How many artists, albums and songs the importer aims for (Atlas M0 holds 512 MB).
  indexTarget: Number(process.env.CATALOG_INDEX_TARGET) || 50_000,
  // Lets the worker schedule the importer every 30 minutes until the target is reached.
  importEnabled: process.env.CATALOG_IMPORT_ENABLED === 'true',
  // Share of imported items reserved for Indian artists (0–1). The open data under-represents them.
  indianShare: Math.min(1, Math.max(0, Number(process.env.CATALOG_INDIAN_SHARE ?? 0.4) || 0)),
  // MusicBrainz searches the nightly reconcile may make (about 1.5 s each).
  reconcileMbPerRun: Number(process.env.CATALOG_RECONCILE_MB_PER_RUN) || 300,
  // YouTube Data API key, used only by the one-off index cleanup (scripts/catalog-signals.js).
  youtubeKey: process.env.YT_API_KEY || '',
};
// Gemini embeddings of shades are off by default: provider terms (Spotify, TMDb) restrict feeding
// their data to AI models (DECISIONS, Phase 2). "Same corner" uses genres/tags/era/language.
export const shadeEmbeddings = process.env.SHADE_EMBEDDINGS === 'true';
export const corsOrigin = process.env.CORS_ORIGIN || 'http://localhost:5173';
// Email (spec §10). Development and tests log emails to the console; production sends through
// Resend's HTTP API. A missing key never crashes the app: the email is skipped with a warning.
export const email = {
  transport: process.env.EMAIL_TRANSPORT || (nodeEnv === 'production' ? 'resend' : 'console'),
  resendApiKey: process.env.RESEND_API_KEY || '',
  from: process.env.EMAIL_FROM || 'Shades <hello@example.com>',
  // Signs unsubscribe links. Falls back to the JWT secret so development needs nothing extra.
  tokenSecret: process.env.EMAIL_TOKEN_SECRET || process.env.JWT_SECRET || 'dev-only',
};
// Public web address for links in emails (e.g. https://shades.example).
export const appPublicUrl = process.env.APP_PUBLIC_URL || corsOrigin;
// Public address of this API, for links that hit it directly (email unsubscribe).
export const apiPublicUrl = process.env.API_PUBLIC_URL || `http://localhost:${port}`;
