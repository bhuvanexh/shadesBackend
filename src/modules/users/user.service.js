import User from '../../models/User.js';
import { getShadesFor } from '../shades/shade.service.js';
import ConnectionRequest from '../../models/ConnectionRequest.js';
import BlockList from '../../models/BlockList.js';
import ApiError from '../../utils/ApiError.js';
import { reverseGeocode } from '../../services/geo/geocoding.js';
import {
  isCellInsideNcr,
  isPersonCell,
  localityNameForCell,
} from '../../services/geo/personCell.js';
import {
  checkPronouns,
  checkSocials,
  checkUsername,
  normalizeUsername,
} from '../../services/users/profileRules.js';
import { deleteUserCompletely } from '../../services/users/accountDeletion.js';
import { invalidatePeople } from '../people/people.service.js';
import { AVATAR_IDS, USERNAME_CHANGE_COOLDOWN_DAYS } from '../../constants/profile.js';
import { CONNECTION_STATUS } from '../../constants/statuses.js';

// Fields other people may see in lists (connections, "who's going", blocks).
export const PUBLIC_USER_FIELDS = 'username pronouns avatarId location.localityName';

/** The signed-in user's own view of their account. Email only ever appears here. */
export const toSelf = (userDoc) => {
  const u = userDoc.toObject ? userDoc.toObject() : { ...userDoc };
  u.hasGoogle = Boolean(u.googleSub);
  delete u.googleSub;
  delete u.__v;
  return u;
};

const areConnected = async (userIdA, userIdB) => {
  if (!userIdA || !userIdB) return false;
  if (String(userIdA) === String(userIdB)) return true;
  const req = await ConnectionRequest.findOne({
    status: CONNECTION_STATUS.ACCEPTED,
    $or: [
      { fromUserId: userIdA, toUserId: userIdB },
      { fromUserId: userIdB, toUserId: userIdA },
    ],
  }).lean();
  return !!req;
};

// ── Username ────────────────────────────────────────────────────────────────

/** → { available, username, reason? }. Rules first, then uniqueness. */
export const checkUsernameAvailability = async (raw, { excludeUserId } = {}) => {
  const rule = checkUsername(raw);
  if (!rule.ok) return { available: false, username: normalizeUsername(raw), reason: rule.reason };
  const taken = await User.exists({
    username: rule.username,
    ...(excludeUserId && { _id: { $ne: excludeUserId } }),
  });
  return taken
    ? { available: false, username: rule.username, reason: 'That username is taken.' }
    : { available: true, username: rule.username };
};

const requireAvailableUsername = async (raw, opts) => {
  const result = await checkUsernameAvailability(raw, opts);
  if (!result.available) throw new ApiError(409, result.reason, [], 'USERNAME_UNAVAILABLE');
  return result.username;
};

// ── Location ────────────────────────────────────────────────────────────────

/** Validate a resolution-7 cell inside NCR and name it. Never sees coordinates. */
export const resolveLocation = async (h3Cell) => {
  if (!isPersonCell(h3Cell)) {
    throw new ApiError(400, 'Location must be a valid ~1 km area', [], 'INVALID_CELL');
  }
  if (!isCellInsideNcr(h3Cell)) {
    throw new ApiError(422, 'Shades is Delhi NCR only for now', [], 'OUTSIDE_NCR');
  }
  return {
    h3Cell,
    localityName: await localityNameForCell(h3Cell, reverseGeocode),
    updatedAt: new Date(),
  };
};

// ── Profile input shared by guest and Google sign-up ──────────────────────

/**
 * Validates a complete new-account profile and returns the fields to store.
 * input: { username, pronouns?, avatarId, h3Cell?, ageConfirmed: true }
 */
export const prepareNewProfile = async (input = {}) => {
  if (input.ageConfirmed !== true) {
    throw new ApiError(400, 'Please confirm you are 18 or older', [], 'AGE_NOT_CONFIRMED');
  }
  if (!AVATAR_IDS.includes(input.avatarId)) {
    throw new ApiError(400, 'Pick one of the avatars', [], 'INVALID_AVATAR');
  }
  const pronouns = checkPronouns(input.pronouns);
  if (!pronouns.ok) throw new ApiError(400, pronouns.reason, [], 'INVALID_PRONOUNS');
  const username = await requireAvailableUsername(input.username);
  const fields = {
    username,
    pronouns: pronouns.pronouns,
    avatarId: input.avatarId,
    ageConfirmedAt: new Date(),
    lastActiveAt: new Date(),
  };
  if (input.h3Cell) fields.location = await resolveLocation(input.h3Cell);
  return fields;
};

// ── Me ──────────────────────────────────────────────────────────────────────

export const getMe = async (userId) => {
  const user = await User.findById(userId).select('+email');
  if (!user) throw new ApiError(404, 'User not found');
  return toSelf(user);
};

export const updateMe = async (userId, patch) => {
  const user = await User.findById(userId).select('+email');
  if (!user) throw new ApiError(404, 'User not found');
  const $set = {};

  if (patch.username !== undefined && normalizeUsername(patch.username) !== user.username) {
    const cooldownMs = USERNAME_CHANGE_COOLDOWN_DAYS * 24 * 60 * 60 * 1000;
    if (user.usernameChangedAt && Date.now() - user.usernameChangedAt.getTime() < cooldownMs) {
      const next = new Date(user.usernameChangedAt.getTime() + cooldownMs);
      throw new ApiError(
        429,
        `You can change your username again on ${next.toDateString()}`,
        [],
        'USERNAME_COOLDOWN',
        { nextChangeAt: next.toISOString() },
      );
    }
    $set.username = await requireAvailableUsername(patch.username, { excludeUserId: userId });
    $set.usernameChangedAt = new Date();
  }
  if (patch.pronouns !== undefined) {
    const pronouns = checkPronouns(patch.pronouns);
    if (!pronouns.ok) throw new ApiError(400, pronouns.reason, [], 'INVALID_PRONOUNS');
    $set.pronouns = pronouns.pronouns;
  }
  if (patch.avatarId !== undefined) {
    if (!AVATAR_IDS.includes(patch.avatarId)) {
      throw new ApiError(400, 'Pick one of the avatars', [], 'INVALID_AVATAR');
    }
    $set.avatarId = patch.avatarId;
  }
  if (patch.socials !== undefined) {
    const socials = checkSocials(patch.socials);
    if (!socials.ok) {
      throw new ApiError(
        400,
        'Some socials need fixing',
        Object.values(socials.errors),
        'INVALID_SOCIALS',
        {
          fields: socials.errors,
        },
      );
    }
    for (const [key, value] of Object.entries(socials.socials)) $set[`socials.${key}`] = value;
  }

  if (!Object.keys($set).length) return toSelf(user);
  try {
    const updated = await User.findByIdAndUpdate(
      userId,
      { $set },
      { new: true, runValidators: true },
    ).select('+email');
    // Username, pronouns and avatar are on the People globe.
    if ($set.username || $set.pronouns !== undefined || $set.avatarId) await invalidatePeople();
    return toSelf(updated);
  } catch (err) {
    if (err.code === 11000)
      throw new ApiError(409, 'That username is taken.', [], 'USERNAME_UNAVAILABLE');
    throw err;
  }
};

export const setLocation = async (userId, { h3Cell }) => {
  const location = await resolveLocation(h3Cell);
  const user = await User.findByIdAndUpdate(userId, { $set: { location } }, { new: true }).select(
    '+email',
  );
  if (!user) throw new ApiError(404, 'User not found');
  await invalidatePeople();
  return toSelf(user);
};

export const clearLocation = async (userId) => {
  const user = await User.findByIdAndUpdate(
    userId,
    { $unset: { location: 1 } },
    { new: true },
  ).select('+email');
  if (!user) throw new ApiError(404, 'User not found');
  await invalidatePeople();
  return toSelf(user);
};

export const deleteMe = async (userId) => {
  await deleteUserCompletely(userId);
  await invalidatePeople();
};

// ── Other people ────────────────────────────────────────────────────────────

// Socials are visible only to self and accepted connections (spec §18 rule 2).
// Phase 5 replaces this with the fist-bump rules and the full-profile gate.
export const getPublicProfile = async (username, requesterId) => {
  const user = await User.findOne({ username: normalizeUsername(username), isActive: true }).lean();
  if (!user) throw new ApiError(404, 'User not found');

  if (requesterId && String(requesterId) !== String(user._id)) {
    const blocked = await BlockList.findOne({
      $or: [
        { blockerId: user._id, blockedId: requesterId },
        { blockerId: requesterId, blockedId: user._id },
      ],
    }).lean();
    if (blocked) throw new ApiError(404, 'User not found');
  }

  const shades = await getShadesFor(user._id);
  const isSelf = Boolean(requesterId) && String(requesterId) === String(user._id);
  const connected = !isSelf && (await areConnected(requesterId, user._id));

  const profile = {
    _id: user._id,
    username: user.username,
    pronouns: user.pronouns,
    avatarId: user.avatarId,
    localityName: user.location?.localityName || null,
    isGuest: user.role === 'guest',
    unlockedShades: user.unlockedShades,
    // Phase 5 applies the full-profile gate (canViewFullProfile) here.
    shades,
    isConnected: connected,
    isSelf,
  };
  if (isSelf || connected) profile.socials = user.socials;
  return profile;
};
