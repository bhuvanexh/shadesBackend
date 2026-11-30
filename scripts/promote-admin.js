import 'dotenv/config';
import connectDB from '../src/config/db.js';
import User from '../src/models/User.js';
import { recordAdminAction } from '../src/services/admin/audit.js';

// In production it needs --confirm-production, so it can't be run there by accident (Phase 13;
// the server's deploy/admin.sh passes it). Spec §4.1: the CLI is how the first admin is made.
const args = process.argv.slice(2);
const confirmed = args.includes('--confirm-production');
const [username, ...extra] = args.filter((a) => a !== '--confirm-production');
if (process.env.NODE_ENV === 'production' && !confirmed) {
  console.error('In production, add --confirm-production to promote an admin.');
  process.exit(1);
}
if (!username || extra.length) {
  console.error('Usage: npm run admin:promote -- <username> [--confirm-production]');
  process.exit(1);
}
await connectDB();
// Admins are Google users (spec §4.1). Guests must save their dot with Google first.
const user = await User.findOneAndUpdate(
  {
    username: username.trim().toLowerCase(),
    role: { $ne: 'guest' },
    $or: [{ googleSub: { $type: 'string' } }, { isDemo: true }],
  },
  { $set: { role: 'admin' } },
  { new: true },
).select('username role');
if (!user) {
  console.error(`No Google account found for ${username} (guests must sign in with Google first)`);
  process.exitCode = 1;
} else {
  // Appointing an admin is an admin action too (spec §14 audit log).
  await recordAdminAction({
    via: 'cli',
    action: 'cli admin:promote',
    targetId: String(user._id),
    summary: { username: user.username },
  });
  console.log(`${user.username} is now an admin.`);
}
process.exit();
