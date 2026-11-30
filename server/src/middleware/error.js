import { dbStatus } from '../db.js';

export function notFound(req, res) {
  res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Not found' } });
}

export function errorHandler(err, req, res, next) {
  if (res.headersSent) {
    next(err);
    return;
  }

  const incomingStatus = err.status || err.statusCode || 500;
  const databaseDown = req.originalUrl?.startsWith('/api/') && dbStatus() !== 'connected' && incomingStatus >= 500;
  const status = databaseDown ? 503 : incomingStatus;
  const codes = { 400: 'VALIDATION_ERROR', 401: 'UNAUTHENTICATED', 403: 'FORBIDDEN', 404: 'NOT_FOUND', 409: 'CONFLICT', 413: 'PAYLOAD_TOO_LARGE', 422: 'VALIDATION_ERROR', 429: 'RATE_LIMITED', 503: 'SERVICE_UNAVAILABLE' };
  const body = {
    error: {
      code: err.publicCode || codes[status] || 'INTERNAL_ERROR',
      message: status === 503 ? 'Service temporarily unavailable, please try again' : status >= 500 ? 'Internal error' : status === 413 ? 'Request body too large' : err.message || 'Request failed',
    },
  };
  if (err.details) body.error.fields = err.details;
  res.status(status).json(body);
}
