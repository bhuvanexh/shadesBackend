class ApiError extends Error {
  /**
   * @param {number} statusCode
   * @param {string} message   shown to users
   * @param {Array}  errors    validation messages
   * @param {string} [code]    stable machine-readable code the client can branch on
   * @param {object} [details] extra non-sensitive data for that code
   */
  constructor(statusCode, message, errors = [], code = undefined, details = undefined) {
    super(message);
    this.statusCode = statusCode;
    this.errors = errors;
    this.code = code;
    this.details = details;
    this.isOperational = true;
  }
}

export default ApiError;
