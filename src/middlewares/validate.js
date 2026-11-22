import ApiError from '../utils/ApiError.js';

// stripUnknown silently drops unexpected keys. Pass { stripUnknown: false } where an
// unexpected key must be rejected instead (e.g. coordinates sent to PUT /users/me/location).
const validate =
  (schema, target = 'body', { stripUnknown = true } = {}) =>
  (req, res, next) => {
    const { error, value } = schema.validate(req[target], {
      abortEarly: false,
      stripUnknown,
    });
    if (error) {
      throw new ApiError(
        400,
        'Validation failed',
        error.details.map((d) => d.message),
      );
    }
    req[target] = value;
    next();
  };

export default validate;
