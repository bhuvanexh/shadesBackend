import bcrypt from 'bcryptjs';
import User from '../../models/User.js';
import ApiError from '../../utils/ApiError.js';
import { signToken } from '../../utils/jwt.js';
import { geocode } from '../../services/geo/geocoding.js';
import { computeAllCells } from '../../services/geo/h3.js';

const BCRYPT_ROUNDS = 10;

const sanitize = (userDoc) => {
  const u = userDoc.toObject ? userDoc.toObject() : userDoc;
  delete u.passwordHash;
  return u;
};

export const register = async (payload) => {
  const { email, password, username, locationQuery, locationGranularity } = payload;

  const existing = await User.findOne({ $or: [{ email }, { username }] }).lean();
  if (existing) {
    if (existing.email === email) throw new ApiError(409, 'Email already in use');
    throw new ApiError(409, 'Username already taken');
  }

  const resolved = await geocode(locationQuery);
  if (!resolved) throw new ApiError(400, 'Could not resolve that location');

  const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);
  const h3Cells = computeAllCells(resolved.lat, resolved.lng);

  let user;
  try {
    user = await User.create({
      email,
      username,
      passwordHash,
      locationGranularity,
      location: { type: 'Point', coordinates: [resolved.lng, resolved.lat] },
      locationLabel: resolved.displayName,
      h3Cells,
    });
  } catch (err) {
    if (err.code === 11000) {
      const field = Object.keys(err.keyPattern || {})[0] || 'field';
      throw new ApiError(409, `${field} already in use`);
    }
    throw err;
  }

  const token = signToken({ id: user._id.toString() });
  return { user: sanitize(user), token };
};

export const login = async ({ email, password }) => {
  const user = await User.findOne({ email });
  if (!user) throw new ApiError(401, 'Invalid credentials');
  if (!user.isActive) throw new ApiError(401, 'Account disabled');

  const ok = await bcrypt.compare(password, user.passwordHash);
  if (!ok) throw new ApiError(401, 'Invalid credentials');

  user.lastSeenAt = new Date();
  await user.save();

  const token = signToken({ id: user._id.toString() });
  return { user: sanitize(user), token };
};

export const changePassword = async (userId, { oldPassword, newPassword }) => {
  const user = await User.findById(userId);
  if (!user) throw new ApiError(404, 'User not found');

  const ok = await bcrypt.compare(oldPassword, user.passwordHash);
  if (!ok) throw new ApiError(401, 'Old password is incorrect');

  user.passwordHash = await bcrypt.hash(newPassword, BCRYPT_ROUNDS);
  await user.save();
};

export const logout = async () => {
  // Stateless v1 — frontend discards the token.
  return { ok: true };
};
