import 'dotenv/config';
import connectDB from './src/config/db.js';

connectDB().then(() => {
  // Workers will be registered here as they are built (import('./src/workers/index.js')).
  console.log('Workers running');
});
