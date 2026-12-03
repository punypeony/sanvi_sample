import rateLimit from 'express-rate-limit';
import { createHash } from 'node:crypto';
import { config } from '../config/index.js';

function limiter(max, skip, options = {}) {
  return rateLimit({
    windowMs: config.rateLimitWindowMs,
    limit: max,
    standardHeaders: options.standardHeaders ?? true,
    legacyHeaders: false,
    validate: { trustProxy: false, xForwardedForHeader: false, keyGeneratorIpFallback: false },
    ...(options.keyGenerator ? { keyGenerator: options.keyGenerator } : {}),
    skip,
    handler: (req, res) => {
      res.status(429).json({ error: { code: 'RATE_LIMITED', message: 'Too many requests' } });
    },
  });
}

export const apiLimiter = limiter(config.rateLimitMax, (req) => req.path === '/orders/lookup');
// Login and logout stay on the strict cap. Session checks do not consume it.
export const authLimiter = limiter(
  config.authRateLimitMax,
  (req) => req.method === 'GET' || req.method === 'HEAD',
);
// Order lookup is public and accepts two personal identifiers. Give it a
// separate, deliberately small IP budget so it cannot be used to enumerate
// order numbers and does not consume the sign-in allowance.
export const orderLookupLimiter = limiter(5, undefined, { standardHeaders: false });
export const orderNumberLookupLimiter = limiter(3, undefined, {
  standardHeaders: false,
  keyGenerator(req) {
    const orderNumber = String(req.body?.orderNumber || '').trim().toUpperCase();
    return createHash('sha256').update(orderNumber).digest('hex');
  },
});

export const reviewIpLimiter = limiter(20, undefined, {
  standardHeaders: false,
  handler: (_req, res) => res.status(429).json({ error: { code: 'RATE_LIMITED', message: 'You have submitted several reviews. Please wait and try again.' } }),
});
export const reviewUserLimiter = limiter(5, undefined, {
  standardHeaders: false,
  keyGenerator(req) { return `user:${String(req.user?._id || req.ip)}`; },
  handler: (_req, res) => res.status(429).json({ error: { code: 'RATE_LIMITED', message: 'You have submitted several reviews. Please wait and try again.' } }),
});
