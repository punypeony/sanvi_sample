import { Router } from 'express';
import { create } from '../controllers/orders.js';
import { requireCsrf } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { createSchema } from '../validators/orders.js';

const router = Router();

router.post('/', requireCsrf, validate(createSchema, { status: 422 }), create);
export default router;
