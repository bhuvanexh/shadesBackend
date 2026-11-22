import ApiResponse from '../../utils/ApiResponse.js';
import { features } from '../../config/features.js';

// Public, non-sensitive client configuration. Never put secrets or per-user data here.
export const getConfig = (_req, res) =>
  res.status(200).json(new ApiResponse(200, { features }, 'Client config'));
