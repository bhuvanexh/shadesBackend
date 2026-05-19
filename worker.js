import 'dotenv/config';
import connectDB from './src/config/db.js';

await connectDB();
await import('./src/workers/index.js');
console.log('Workers running');
