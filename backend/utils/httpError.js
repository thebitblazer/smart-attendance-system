class HttpError extends Error {
  constructor(status, code, message) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.code = code;
  }
}

function badRequest(message, code = 'VALIDATION_ERROR') {
  return new HttpError(400, code, message);
}

function notFound(message, code = 'NOT_FOUND') {
  return new HttpError(404, code, message);
}

function conflict(message, code = 'CONFLICT') {
  return new HttpError(409, code, message);
}

module.exports = { HttpError, badRequest, notFound, conflict };
