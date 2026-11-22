import 'dotenv/config';

// Keep the user's regular .env untouched; this explicit local command points the
// API at the bundled Compose database regardless of an Atlas MONGO_URI in .env.
process.env.MONGO_URI = process.env.MONGO_LOCAL_URI || 'mongodb://127.0.0.1:27017/shades';
await import('./server.js');
