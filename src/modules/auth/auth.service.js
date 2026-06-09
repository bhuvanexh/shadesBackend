import bcrypt from 'bcryptjs';
import User from '../../models/User.js';
import ApiError from '../../utils/ApiError.js';
import { signToken } from '../../utils/jwt.js';
import { reverseGeocode } from '../../services/geo/geocoding.js';
import { computeAllCells } from '../../services/geo/h3.js';

const BCRYPT_ROUNDS = 10;

const sanitize = (userDoc) => {
  const u = userDoc.toObject ? userDoc.toObject() : userDoc;
  delete u.passwordHash;
  return u;
};

// Resolve the place name. The frontend's LocationPicker calls
// /api/v1/geo/reverse on every pin drop and POSTs the resolved name with the
// registration — server-side reverse is the fallback for clients that don't,
// or for the rare case where the client request beat the reverse-geocode race.
const resolvePlaceName = async (lng, lat, placeNameFromClient) => {
  if (placeNameFromClient && placeNameFromClient.trim()) return placeNameFromClient.trim();
  const reverse = await reverseGeocode(lng, lat);
  return reverse?.placeName || `${lat.toFixed(3)}, ${lng.toFixed(3)}`;
};

export const register = async (payload) => {
  const { email, password, username, location } = payload;
  const { lng, lat, placeName } = location;

  const existing = await User.findOne({ $or: [{ email }, { username }] }).lean();
  if (existing) {
    if (existing.email === email) throw new ApiError(409, 'Email already in use');
    throw new ApiError(409, 'Username already taken');
  }

  const locationPlaceName = await resolvePlaceName(lng, lat, placeName);
  const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);
  const h3Cells = computeAllCells(lat, lng);

  let user;
  try {
    user = await User.create({
      email,
      username,
      passwordHash,
      location: { type: 'Point', coordinates: [lng, lat] },
      locationPlaceName,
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

  // Use updateOne instead of user.save() to avoid running full-document
  // validation. save() re-validates every required field on the document,
  // which fails for users created before locationPlaceName became required.
  // Stamping lastSeenAt has nothing to do with the rest of the schema.
  const now = new Date();
  await User.updateOne({ _id: user._id }, { $set: { lastSeenAt: now } });
  user.lastSeenAt = now; // keep the in-memory doc in sync for sanitize()

  const token = signToken({ id: user._id.toString() });
  return { user: sanitize(user), token };
};

export const changePassword = async (userId, { oldPassword, newPassword }) => {
  const user = await User.findById(userId);
  if (!user) throw new ApiError(404, 'User not found');

  const ok = await bcrypt.compare(oldPassword, user.passwordHash);
  if (!ok) throw new ApiError(401, 'Old password is incorrect');

  const newHash = await bcrypt.hash(newPassword, BCRYPT_ROUNDS);
  // updateOne avoids full-document validation (same reason as login above).
  await User.updateOne({ _id: userId }, { $set: { passwordHash: newHash } });
};

export const logout = async () => {
  // Stateless v1 — frontend discards the token.
  return { ok: true };
};
