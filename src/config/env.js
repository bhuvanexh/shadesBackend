const requiredEnvVars = [
  'MONGO_URI', 'REDIS_URL', 'JWT_SECRET',
  'GEMINI_API_KEY', 'SPOTIFY_CLIENT_ID', 'SPOTIFY_CLIENT_SECRET',
];

requiredEnvVars.forEach((key) => {
  if (!process.env[key]) {
    throw new Error(`Missing required environment variable: ${key}`);
  }
});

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
export const geocoding = {
  provider: process.env.GEOCODING_PROVIDER || 'nominatim',
  userAgent: process.env.GEOCODING_USER_AGENT,
};
export const s3 = {
  bucket: process.env.S3_BUCKET,
  region: process.env.S3_REGION,
  accessKeyId: process.env.S3_ACCESS_KEY_ID,
  secretAccessKey: process.env.S3_SECRET_ACCESS_KEY,
};
export const corsOrigin = process.env.CORS_ORIGIN || 'http://localhost:5173';
