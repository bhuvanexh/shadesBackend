// v3 auth (spec §4.1–4.3): Google sign-in and guest accounts. No passwords.
// Accounts are created only once the profile sheet is complete (DECISIONS.md, Phase 1), so
// there are no half-made users.
import User from '../../models/User.js';
import ApiError from '../../utils/ApiError.js';
import { SUSPENDED_MESSAGE } from '../../middlewares/auth.js';
import { signToken } from '../../utils/jwt.js';
import { verifyGoogleIdToken } from '../../services/auth/google.js';
import { deleteUserCompletely } from '../../services/users/accountDeletion.js';
import { prepareNewProfile, toSelf } from '../users/user.service.js';
import { filledShadeCount } from '../shades/shade.service.js';
import { assignFoundingNumber } from '../../services/people/founding.js';
import { invalidatePeople } from '../people/people.service.js';

export const issueSession = (user) => ({
  user: toSelf(user),
  token: signToken({ id: String(user._id) }, { guest: user.role === 'guest' }),
});

const createUser = async (fields) => {
  try {
    const user = await User.create(fields);
    return User.findById(user._id).select('+email');
  } catch (err) {
    if (err.code === 11000) {
      const field = Object.keys(err.keyPattern || {})[0];
      if (field === 'googleSub') {
        throw new ApiError(
          409,
          'This Google account already has a Shades dot. Sign in instead.',
          [],
          'GOOGLE_ACCOUNT_EXISTS',
        );
      }
      throw new ApiError(409, 'That username is taken.', [], 'USERNAME_UNAVAILABLE');
    }
    throw err;
  }
};

const assertCanSignIn = (user) => {
  if (user.isActive) return;
  if (user.ban?.at) throw new ApiError(403, SUSPENDED_MESSAGE, [], 'ACCOUNT_SUSPENDED');
  throw new ApiError(403, 'This account is disabled', [], 'ACCOUNT_DISABLED');
};

const touch = async (user) => {
  const now = new Date();
  await User.updateOne({ _id: user._id }, { $set: { lastActiveAt: now } });
  user.lastActiveAt = now;
  return user;
};

/**
 * Existing Google user → session. New Google user without a profile → { needsProfile: true }
 * (the client runs the profile sheet and calls again with `profile`).
 */
export const googleSignIn = async ({ idToken, profile }) => {
  const { sub, email } = await verifyGoogleIdToken(idToken);
  const existing = await User.findOne({ googleSub: sub }).select('+email');
  if (existing) {
    assertCanSignIn(existing);
    return issueSession(await touch(existing));
  }
  if (!profile) return { needsProfile: true };
  const fields = await prepareNewProfile(profile);
  const user = await createUser({ ...fields, role: 'user', googleSub: sub, email });
  return issueSession(user);
};

export const guestSignUp = async ({ profile }) => {
  const fields = await prepareNewProfile(profile);
  return issueSession(await createUser({ ...fields, role: 'guest' }));
};

/**
 * Guest → Google (spec §4.2). Links Google to the same user so everything is kept.
 * If that Google account already has a user: 409 GOOGLE_ACCOUNT_EXISTS, unless the client
 * confirms the switch, in which case the guest is deleted and the existing user signs in.
 */
export const upgradeGuest = async (guestId, { idToken, confirmSwitch = false }) => {
  const guest = await User.findById(guestId);
  if (!guest) throw new ApiError(404, 'User not found');
  if (guest.role !== 'guest') {
    throw new ApiError(400, 'This account is already saved with Google', [], 'ALREADY_GOOGLE');
  }
  const { sub, email } = await verifyGoogleIdToken(idToken);

  const existing = await User.findOne({ googleSub: sub }).select('+email');
  if (existing) {
    if (!confirmSwitch) {
      throw new ApiError(
        409,
        `That Google account already has a dot (@${existing.username}).`,
        [],
        'GOOGLE_ACCOUNT_EXISTS',
        { username: existing.username },
      );
    }
    assertCanSignIn(existing);
    await deleteUserCompletely(guest._id);
    return { ...issueSession(await touch(existing)), switched: true };
  }

  let linked;
  try {
    // Conditional on still being a guest, so two racing upgrades can't both succeed.
    linked = await User.findOneAndUpdate(
      { _id: guest._id, role: 'guest' },
      { $set: { role: 'user', googleSub: sub, email, lastActiveAt: new Date() } },
      { new: true },
    ).select('+email');
  } catch (err) {
    if (err.code === 11000) {
      throw new ApiError(
        409,
        'That Google account was just linked to another dot.',
        [],
        'GOOGLE_ACCOUNT_EXISTS',
      );
    }
    throw err;
  }
  if (!linked)
    throw new ApiError(409, 'This account is already saved with Google', [], 'ALREADY_GOOGLE');
  // A guest who already has a shade gets the next founding number while any remain (spec §7.3).
  if ((await filledShadeCount(linked._id)) > 0) {
    const number = await assignFoundingNumber(linked._id);
    if (number) linked.foundingNumber = number;
  }
  await invalidatePeople();
  return { ...issueSession(linked), switched: false };
};

// ── Development only (routes are not registered in production) ───────────────

// The picker lists the hand-made demo people, not the load-test users (seed:load; older ones are
// named load_0001…, newer ones carry demoSet: 'load').
export const listDevUsers = () =>
  User.find({
    isDemo: true,
    isActive: true,
    demoSet: { $ne: 'load' },
    username: { $not: /^load_\d+$/ },
  })
    .select('username role avatarId location.localityName')
    .sort({ role: 1, username: 1 })
    .lean();

export const devLogin = async ({ userId }) => {
  const user = await User.findOne({ _id: userId, isDemo: true, isActive: true }).select('+email');
  if (!user) throw new ApiError(404, 'Demo user not found');
  return issueSession(await touch(user));
};
