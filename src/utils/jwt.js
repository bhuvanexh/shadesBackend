import jsonwebtoken from 'jsonwebtoken';
import { jwt as jwtConfig } from '../config/env.js';

export const signToken = (payload, { guest = false } = {}) =>
  jsonwebtoken.sign(payload, jwtConfig.secret, {
    expiresIn: guest ? jwtConfig.guestExpiresIn : jwtConfig.expiresIn,
  });

export const verifyToken = (token) => jsonwebtoken.verify(token, jwtConfig.secret);
