import asyncWrapper from '../../utils/asyncWrapper.js';
import ApiResponse from '../../utils/ApiResponse.js';
import * as UserService from './user.service.js';

const ok = (res, data, message) => res.status(200).json(new ApiResponse(200, data, message));

export const usernameAvailable = asyncWrapper(async (req, res) =>
  ok(res, await UserService.checkUsernameAvailability(req.query.u)),
);

export const getMe = asyncWrapper(async (req, res) =>
  ok(res, await UserService.getMe(req.user._id)),
);

export const updateMe = asyncWrapper(async (req, res) =>
  ok(res, await UserService.updateMe(req.user._id, req.body), 'Profile updated'),
);

export const setLocation = asyncWrapper(async (req, res) =>
  ok(res, await UserService.setLocation(req.user._id, req.body), 'Location updated'),
);

export const clearLocation = asyncWrapper(async (req, res) =>
  ok(res, await UserService.clearLocation(req.user._id), 'Location removed'),
);

export const getPublicProfile = asyncWrapper(async (req, res) =>
  ok(res, await UserService.getPublicProfile(req.params.username, req.user._id)),
);

export const deleteMe = asyncWrapper(async (req, res) => {
  await UserService.deleteMe(req.user._id);
  ok(res, null, 'Account deleted');
});
