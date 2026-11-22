import 'dotenv/config';
process.env.MONGO_URI = process.env.MONGO_LOCAL_URI || 'mongodb://127.0.0.1:27017/shades';
await import('./promote-admin.js');
