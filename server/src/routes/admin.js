import { Router } from 'express';
import {
  create,
  createNote,
  createUser,
  deleteUser,
  deleteImage,
  showAudit,
  showDashboard,
  showOrder,
  showOrders,
  showProduct,
  showProducts,
  showReviews,
  showUser,
  showUsers,
  update,
  updateOrder,
  updateOrderPayment,
  updateUser,
  resetUserPassword,
  updateReview,
  removeReview,
  uploadImage,
} from '../controllers/admin.js';
import { requireAdmin, requireCsrfForWrites } from '../middleware/auth.js';
import { imageUpload } from '../middleware/upload.js';
import { validate } from '../middleware/validate.js';
import { adminListSchema, deleteSchema as deleteReviewSchema, moderateSchema } from '../validators/reviews.js';
import {
  createProductSchema,
  orderListSchema,
  orderNoteSchema,
  orderNumberSchema,
  markPaidSchema,
  orderStatusSchema,
  productIdSchema,
  updateProductSchema,
} from '../validators/admin.js';
import { createUserSchema, deleteUserSchema, resetUserPasswordSchema, updateUserSchema, userIdSchema, usersListSchema } from '../validators/users.js';

const router = Router();

router.use(requireAdmin);
router.use(requireCsrfForWrites);

router.get('/dashboard', showDashboard);
router.get('/products', showProducts);
router.get('/products/:id', validate(productIdSchema), showProduct);
router.post('/products', validate(createProductSchema), create);
router.patch('/products/:id', validate(updateProductSchema), update);
router.post('/products/:id/images', imageUpload, uploadImage);
router.delete('/products/:id/images/:imageId', deleteImage);
router.get('/orders', validate(orderListSchema), showOrders);
router.get('/orders/:orderNumber', validate(orderNumberSchema), showOrder);
router.patch('/orders/:orderNumber', validate(orderStatusSchema), updateOrder);
router.patch('/orders/:orderNumber/payment', validate(markPaidSchema), updateOrderPayment);
router.post('/orders/:orderNumber/notes', validate(orderNoteSchema), createNote);
router.get('/users', validate(usersListSchema), showUsers);
router.post('/users', validate(createUserSchema), createUser);
router.get('/users/:id', validate(userIdSchema), showUser);
router.patch('/users/:id', validate(updateUserSchema), updateUser);
router.post('/users/:id/password', validate(resetUserPasswordSchema), resetUserPassword);
router.delete('/users/:id', validate(deleteUserSchema), deleteUser);
router.get('/reviews', validate(adminListSchema), showReviews);
router.patch('/reviews/:id', validate(moderateSchema), updateReview);
router.delete('/reviews/:id', validate(deleteReviewSchema), removeReview);
router.get('/audit', showAudit);

export default router;
