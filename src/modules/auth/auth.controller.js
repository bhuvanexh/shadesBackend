import asyncWrapper from '../../utils/asyncWrapper.js';
import ApiResponse from '../../utils/ApiResponse.js';
import * as AuthService from './auth.service.js';

const send = (res, status, data, message) =>
  res.status(status).json(new ApiResponse(status, data, message));

export const google = asyncWrapper(async (req, res) => {
  const result = await AuthService.googleSignIn(req.body);
  if (result.needsProfile) return send(res, 200, result, 'Finish your profile');
  return send(res, req.body.profile ? 201 : 200, result, 'Signed in');
});

export const guest = asyncWrapper(async (req, res) =>
  send(res, 201, await AuthService.guestSignUp(req.body), 'Guest account created'),
);

export const upgrade = asyncWrapper(async (req, res) =>
  send(res, 200, await AuthService.upgradeGuest(req.user._id, req.body), 'Saved with Google'),
);

export const logout = asyncWrapper(async (_req, res) => send(res, 200, null, 'Logged out'));

export const devUsers = asyncWrapper(async (_req, res) =>
  send(res, 200, await AuthService.listDevUsers()),
);

export const devLogin = asyncWrapper(async (req, res) =>
  send(res, 200, await AuthService.devLogin(req.body), 'Signed in as demo user'),
);
