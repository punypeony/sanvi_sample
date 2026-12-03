import { updateProfile } from '../services/account.js';
import { getOwnedOrder, listOrdersForUser } from '../services/orders.js';
import { getReviewPrompt, listReviewableProducts, updateReviewPromptState } from '../services/reviews.js';
import { asyncHandler } from '../utils/asyncHandler.js';

export const update = asyncHandler(async (req, res) => {
  res.json(await updateProfile(req.user, req.validated.body));
});

export const listOrders = asyncHandler(async (req, res) => {
  res.json(await listOrdersForUser(req.user._id));
});

export const showOrder = asyncHandler(async (req, res) => {
  res.json(await getOwnedOrder(req.user, req.validated.params.orderNumber));
});

export const reviewPrompt = asyncHandler(async (req, res) => {
  res.json(await getReviewPrompt(req.user._id));
});

export const reviewableProducts = asyncHandler(async (req, res) => {
  res.json(await listReviewableProducts(req.user._id));
});

export const updateReviewPrompt = asyncHandler(async (req, res) => {
  res.json(await updateReviewPromptState({ userId: req.user._id, ...req.validated.params, ...req.validated.body }));
});
