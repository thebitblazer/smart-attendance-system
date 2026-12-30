const { HttpError } = require('../utils/httpError');

function notFoundHandler(req, res) {
  res.status(404).json({ error: 'Route not found', code: 'NOT_FOUND' });
}

// Express recognises this as the central error handler because it has four arguments.
function errorHandler(err, req, res, next) {
  if (res.headersSent) return next(err);

  if (err instanceof HttpError) {
    return res.status(err.status).json({ error: err.message, code: err.code });
  }

  if (err.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'Request body must be valid JSON', code: 'INVALID_JSON' });
  }

  if (err.code === 'ER_DUP_ENTRY') {
    return res.status(409).json({ error: 'A record with these details already exists', code: 'DUPLICATE' });
  }

  if (err.code === 'ER_ROW_IS_REFERENCED_2' || err.code === 'ER_NO_REFERENCED_ROW_2') {
    return res.status(409).json({ error: 'This record is linked to other data and cannot be changed that way', code: 'REFERENCE_CONFLICT' });
  }

  if (err.code === 'ECONNREFUSED' || err.code === 'PROTOCOL_CONNECTION_LOST') {
    console.error('[error] Database unavailable:', err.message);
    return res.status(503).json({ error: 'Database is unavailable. Please try again.', code: 'DATABASE_UNAVAILABLE' });
  }

  console.error(`[error] ${req.method} ${req.originalUrl}:`, err);
  return res.status(500).json({ error: 'Internal server error', code: 'INTERNAL_ERROR' });
}

module.exports = { notFoundHandler, errorHandler };
