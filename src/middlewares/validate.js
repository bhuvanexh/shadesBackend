import ApiError from '../utils/ApiError.js';

const validate =
  (schema, target = 'body') =>
  (req, res, next) => {
    const { error, value } = schema.validate(req[target], {
      abortEarly: false,
      stripUnknown: true,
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
