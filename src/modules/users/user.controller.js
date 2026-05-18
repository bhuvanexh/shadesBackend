import asyncWrapper from '../../utils/asyncWrapper.js';
import ApiResponse from '../../utils/ApiResponse.js';
import * as UserService from './user.service.js';

export const getMe = asyncWrapper(async (req, res) => {
  const user = await UserService.getMe(req.user._id);
  res.status(200).json(new ApiResponse(200, user));
});

export const updateMe = asyncWrapper(async (req, res) => {
  const user = await UserService.updateMe(req.user._id, req.body);
  res.status(200).json(new ApiResponse(200, user, 'Profile updated'));
});

export const updateLocation = asyncWrapper(async (req, res) => {
  const user = await UserService.updateLocation(req.user._id, req.body);
  res.status(200).json(new ApiResponse(200, user, 'Location updated'));
});

export const getPublicProfile = asyncWrapper(async (req, res) => {
  const profile = await UserService.getPublicProfile(req.params.username, req.user._id);
  res.status(200).json(new ApiResponse(200, profile));
});

export const uploadAvatar = asyncWrapper(async (req, res) => {
  const user = await UserService.uploadAvatar(req.user._id, req.file);
  res.status(200).json(new ApiResponse(200, user, 'Avatar updated'));
});

export const deleteMe = asyncWrapper(async (req, res) => {
  await UserService.deleteMe(req.user._id);
  res.status(200).json(new ApiResponse(200, null, 'Account deleted'));
});
