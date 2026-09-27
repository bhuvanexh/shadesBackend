const requiredEnvVars = [
  'MONGO_URI', 'REDIS_URL', 'JWT_SECRET',
  'GEMINI_API_KEY', 'SPOTIFY_CLIENT_ID', 'SPOTIFY_CLIENT_SECRET',
  'MAPTILER_API_KEY', 'TMDB_ACCESS_TOKEN',
];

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
  const hint = 'Generate one with: node -e "console.log(require(\'crypto\').randomBytes(32).toString(\'hex\'))"';

  if (PLACEHOLDER_SECRETS.has(secret.trim().toLowerCase())) {
    throw new Error(
      `JWT_SECRET is still the placeholder value from .env.example. ${hint}`,
    );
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
  expiresIn: process.env.JWT_EXPIRES_IN || '7d',
};
export const gemini = { apiKey: process.env.GEMINI_API_KEY };
export const spotify = {
  clientId: process.env.SPOTIFY_CLIENT_ID,
  clientSecret: process.env.SPOTIFY_CLIENT_SECRET,
};
export const maptiler = { apiKey: process.env.MAPTILER_API_KEY };
export const tmdb = { accessToken: process.env.TMDB_ACCESS_TOKEN };
export const s3 = {
  bucket: process.env.S3_BUCKET,
  region: process.env.S3_REGION,
  accessKeyId: process.env.S3_ACCESS_KEY_ID,
  secretAccessKey: process.env.S3_SECRET_ACCESS_KEY,
};
export const corsOrigin = process.env.CORS_ORIGIN || 'http://localhost:5173';
