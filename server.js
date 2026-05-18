import 'dotenv/config';
import connectDB from './src/config/db.js';
import app from './src/app.js';
import { port } from './src/config/env.js';

connectDB().then(() => {
  app.listen(port, () => {
    console.log(`Shades API listening on port ${port}`);
  });
});
