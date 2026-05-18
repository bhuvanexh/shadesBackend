import asyncWrapper from '../../utils/asyncWrapper.js';
import ApiResponse from '../../utils/ApiResponse.js';
import * as AuthService from './auth.service.js';

export const register = asyncWrapper(async (req, res) => {
  const result = await AuthService.register(req.body);
  res.status(201).json(new ApiResponse(201, result, 'Account created'));
});

export const login = asyncWrapper(async (req, res) => {
  const result = await AuthService.login(req.body);
  res.status(200).json(new ApiResponse(200, result, 'Logged in'));
});

export const changePassword = asyncWrapper(async (req, res) => {
  await AuthService.changePassword(req.user._id, req.body);
  res.status(200).json(new ApiResponse(200, null, 'Password updated'));
});

export const logout = asyncWrapper(async (req, res) => {
  await AuthService.logout();
  res.status(200).json(new ApiResponse(200, null, 'Logged out'));
});
