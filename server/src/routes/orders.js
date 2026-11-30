import { Router } from 'express';
import { create, lookup } from '../controllers/orders.js';
import { requireCsrf } from '../middleware/auth.js';
import { orderLookupLimiter, orderNumberLookupLimiter } from '../middleware/rateLimit.js';
import { validate } from '../middleware/validate.js';
import { createSchema, lookupSchema } from '../validators/orders.js';

const router = Router();

router.post('/', requireCsrf, validate(createSchema, { status: 422 }), create);
router.post('/lookup', orderLookupLimiter, orderNumberLookupLimiter, requireCsrf, validate(lookupSchema), lookup);
export default router;
