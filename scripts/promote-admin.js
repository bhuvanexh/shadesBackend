import 'dotenv/config';
import connectDB from '../src/config/db.js';
import User from '../src/models/User.js';

if (process.env.NODE_ENV === 'production') {
  throw new Error('This local promotion command is disabled in production.');
}
const username = process.argv[2];
if (!username || process.argv.length !== 3) {
  console.error('Usage: npm run admin:promote -- <username>');
  process.exit(1);
}
await connectDB();
const user = await User.findOneAndUpdate(
  { username },
  { $set: { role: 'admin' } },
  { new: true },
).select('username role');
if (!user) {
  console.error(`No account found for ${username}`);
  process.exitCode = 1;
} else {
  console.log(`${user.username} is now an admin.`);
}
process.exit();
