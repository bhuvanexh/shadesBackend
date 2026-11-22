import { nodeEnv } from '../config/env.js';

const errorHandler = (err, req, res, next) => {
  const statusCode = err.statusCode || 500;
  const message = err.isOperational ? err.message : 'Internal Server Error';

  res.status(statusCode).json({
    success: false,
    statusCode,
    message,
    errors: err.errors || [],
    ...(err.isOperational && err.code && { code: err.code }),
    ...(err.isOperational && err.details && { details: err.details }),
    ...(nodeEnv === 'development' && { stack: err.stack }),
  });
};

export default errorHandler;
