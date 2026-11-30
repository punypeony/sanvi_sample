export const REQUEST_LOG_FORMAT = ':method :path :status :response-time ms';

export function requestPath(req) {
  return String(req.originalUrl || req.url || '').split('?', 1)[0];
}

export function configureRequestLogging(morgan) {
  morgan.token('path', requestPath);
  return morgan(REQUEST_LOG_FORMAT);
}
