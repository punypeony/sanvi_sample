import { dbStatus } from '../db.js';
import { HttpError } from '../utils/httpError.js';

export function requireDatabase(req, res, next) {
  if (req.method === 'GET' && req.path === '/health') {
    next();
    return;
  }
  if (dbStatus() !== 'connected') {
    next(new HttpError(503, 'Service temporarily unavailable, please try again', undefined, 'SERVICE_UNAVAILABLE'));
    return;
  }
  next();
}
