import { Router } from 'express';
import { listOrders, reviewPrompt, reviewableProducts, showOrder, update, updateReviewPrompt } from '../controllers/account.js';
import { requireAuth, requireCsrf } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { orderNumberSchema, profileSchema } from '../validators/account.js';
import { reviewPromptStateSchema } from '../validators/reviews.js';

const router = Router();

router.use(requireAuth);
router.patch('/', requireCsrf, validate(profileSchema), update);
router.get('/review-prompt', reviewPrompt);
router.get('/reviewable-products', reviewableProducts);
router.patch('/review-prompt/:productId', requireCsrf, validate(reviewPromptStateSchema), updateReviewPrompt);
router.get('/orders', listOrders);
router.get('/orders/:orderNumber', validate(orderNumberSchema), showOrder);

export default router;
