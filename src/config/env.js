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

// Production refuses settings that only make sense on a laptop (Phase 13): a mocked Google
// sign-in would let anyone sign in as anyone, and a mocked catalogue would serve fixture data.
const DEV_ONLY_IN_PRODUCTION = {
  GOOGLE_AUTH_MOCK: 'mocked Google sign-in lets anyone sign in as anyone',
  CATALOG_PROVIDER_MOCK: 'the mock catalogue serves fixture data instead of real search',
  AI_PROVIDER_MOCK: 'mocked AI drafts would invent events from canned answers',
};
if ((process.env.NODE_ENV || 'development') === 'production') {
  const wrong = Object.entries(DEV_ONLY_IN_PRODUCTION).filter(
    ([key]) => process.env[key] === 'true',
  );
  if (wrong.length)
    throw new Error(
      `Refusing to start in production: ${wrong
        .map(([key, why]) => `${key}=true (${why})`)
        .join('; ')}. Set them to false in the production .env.`,
    );
}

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
// AI event drafts (Phase 31). Providers and their keys are managed in the admin panel (keys
// encrypted with SECRETS_KEY); GEMINI_API_KEY above is the fallback when none is added there.
export const aiDrafts = {
  enabled: !['false', '0'].includes(String(process.env.AI_DRAFTS_ENABLED ?? '').toLowerCase()),
  // Gemini model for the environment key (and the default for a new Gemini provider).
  geminiModel: process.env.AI_GEMINI_MODEL || 'gemini-3.5-flash-lite',
  // Most images per post sent to the AI (~1,100 tokens each).
  maxImages: Math.min(8, Math.max(0, Number(process.env.AI_MAX_IMAGES ?? 4) || 0)),
  // A line-up carousel (several events, one per slide) gets up to this many slides (Phase 34).
  lineupMaxImages: Math.min(16, Math.max(0, Number(process.env.AI_LINEUP_MAX_IMAGES ?? 12) || 0)),
  // Tests and offline development: a canned answer instead of any provider.
  mock: process.env.AI_PROVIDER_MOCK === 'true',
};
// Instagram watching (Phase 32): the connection itself (app id, secret, token) is saved in Admin → AI.
export const instagram = {
  graphVersion: process.env.META_GRAPH_VERSION || 'v23.0',
  // Kill switch for the scheduled checks (09:00, 14:00, 20:00 IST) and group scans.
  watchEnabled: !['false', '0'].includes(String(process.env.INSTAGRAM_WATCH_ENABLED ?? '').toLowerCase()),
};
// Venue location suggestions for drafts: OpenStreetMap Nominatim (usage policy: max 1 request a
// second, an identifying User-Agent, attribution). NOMINATIM_MOCK=true never calls it.
export const nominatim = {
  url: process.env.NOMINATIM_URL || 'https://nominatim.openstreetmap.org',
  mock: process.env.NOMINATIM_MOCK === 'true',
};
export const spotify = {
  clientId: process.env.SPOTIFY_CLIENT_ID,
  clientSecret: process.env.SPOTIFY_CLIENT_SECRET,
};
export const tmdb = { accessToken: process.env.TMDB_ACCESS_TOKEN };
// Rewind visuals (Phase 44): GIFs for meme cards. Without a key the admin GIF search says so.
export const giphy = { apiKey: process.env.GIPHY_API_KEY || '' };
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

/**
 * Which proxies in front of the API Express trusts for the visitor's IP (X-Forwarded-For), used by
 * every per-IP rate limit (Phase 13). In production the API sits behind Caddy on Docker's private
 * network, so private and loopback addresses are trusted; anything else would make every visitor
 * look like the proxy and share one rate-limit bucket. TRUST_PROXY overrides it (Express syntax).
 */
export const trustProxy =
  process.env.TRUST_PROXY ??
  ((process.env.NODE_ENV || 'development') === 'production'
    ? 'loopback, linklocal, uniquelocal'
    : false);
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
