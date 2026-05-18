import jsonwebtoken from 'jsonwebtoken';
import { jwt as jwtConfig } from '../config/env.js';

export const signToken = (payload) =>
  jsonwebtoken.sign(payload, jwtConfig.secret, { expiresIn: jwtConfig.expiresIn });

export const verifyToken = (token) => jsonwebtoken.verify(token, jwtConfig.secret);
