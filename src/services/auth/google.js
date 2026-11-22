// Google ID-token adapter (spec §4.3, AGENT_RULES §7). The rest of the app only sees
// verifyGoogleIdToken() → { sub, email }.
//
// GOOGLE_AUTH_MOCK=true (development and tests only) accepts tokens shaped
// "mock:<sub>:<email>" so smoke tests and local work run without a real OAuth client.
// The server refuses to start with the mock on in production.
import { OAuth2Client } from 'google-auth-library';
import ApiError from '../../utils/ApiError.js';
import { google as googleConfig, nodeEnv } from '../../config/env.js';

export const isGoogleMock = () => process.env.GOOGLE_AUTH_MOCK === 'true';

if (nodeEnv === 'production' && isGoogleMock()) {
  throw new Error('GOOGLE_AUTH_MOCK must not be enabled in production.');
}

let client = null;

const verifyMock = (idToken) => {
  const [prefix, sub, email] = String(idToken).split(':');
  if (prefix !== 'mock' || !sub || !/^[A-Za-z0-9_-]{1,64}$/.test(sub)) {
    throw new ApiError(401, 'Google sign-in failed');
  }
  return { sub: `mock-${sub}`, email: email || `${sub}@example.com` };
};

export const verifyGoogleIdToken = async (idToken) => {
  if (!idToken || typeof idToken !== 'string') throw new ApiError(400, 'Google token is required');
  if (isGoogleMock()) return verifyMock(idToken);
  if (!googleConfig.clientId) {
    throw new ApiError(503, 'Google sign-in is not configured on this server (GOOGLE_CLIENT_ID)');
  }
  client ||= new OAuth2Client(googleConfig.clientId);
  let payload;
  try {
    const ticket = await client.verifyIdToken({ idToken, audience: googleConfig.clientId });
    payload = ticket.getPayload();
  } catch {
    throw new ApiError(401, 'Google sign-in failed');
  }
  if (!payload?.sub || !payload.email || payload.email_verified === false) {
    throw new ApiError(401, 'Google account email is not verified');
  }
  return { sub: payload.sub, email: payload.email.toLowerCase() };
};
