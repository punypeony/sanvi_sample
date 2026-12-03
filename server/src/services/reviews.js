import mongoose from 'mongoose';
import { HttpError } from '../utils/httpError.js';
import { Review } from '../models/Review.js';
import { User } from '../models/User.js';
import { Order } from '../models/Order.js';
import { Product } from '../models/Product.js';
import { recordAudit } from './audit.js';
import { newToken } from '../utils/session.js';

let migration;
const MIGRATION_ID = 'reviews-instant-publish-v1';

export function resetReviewMigrationState() { migration = null; }

export function ensureReviewMigration() {
  if (!migration) {
    migration = runReviewMigration().catch((error) => {
      migration = null;
      throw error;
    });
  }
  return migration;
}

async function runReviewMigration() {
  const collection = mongoose.connection.db.collection('sanviMigrations');
  const deadline = Date.now() + 30_000;
  const lockToken = newToken();
  while (Date.now() < deadline) {
    const state = await collection.findOne({ _id: MIGRATION_ID });
    if (state?.complete) return;
    let acquired;
    try {
      acquired = await collection.findOneAndUpdate(
        { _id: MIGRATION_ID, $or: [{ lockedUntil: { $lte: new Date() } }, { lockedUntil: { $exists: false } }] },
        { $set: { lockToken, lockedUntil: new Date(Date.now() + 5 * 60_000) } },
        { upsert: true, returnDocument: 'after' },
      );
    } catch (error) {
      if (error?.code !== 11000) throw error;
    }
    if (acquired?.value?.lockToken === lockToken || acquired?.lockToken === lockToken) {
      try {
        await Review.updateMany({ status: { $in: ['pending', 'approved'] } }, {
          $set: { status: 'published', legacy: true, verifiedPurchase: false },
        });
        await Review.updateMany({ status: 'rejected' }, {
          $set: { status: 'hidden', legacy: true, verifiedPurchase: false },
        });
        await Review.updateMany({ status: { $in: ['published', 'hidden'] }, legacy: { $exists: false } }, {
          $set: { legacy: true, verifiedPurchase: false },
        });
        await Order.updateMany({ status: 'delivered', deliveredAt: null }, [
          { $set: { deliveredAt: { $ifNull: ['$updatedAt', '$createdAt'] } } },
        ], { updatePipeline: true });
        await Product.updateMany({}, { $set: { rating: 0, reviewCount: 0, reviewTotal: 0 } });
        const aggregates = await Review.aggregate([
          { $match: { status: 'published', placeholder: { $ne: true } } },
          { $group: { _id: '$productId', count: { $sum: 1 }, total: { $sum: '$rating' } } },
        ]);
        await Promise.all(aggregates.map(({ _id, count, total }) => Product.updateOne(
          { id: _id }, { $set: { reviewCount: count, reviewTotal: total, rating: total / count } },
        )));
        await collection.updateOne({ _id: MIGRATION_ID, lockToken }, {
          $set: { complete: true, completedAt: new Date() },
          $unset: { lockToken: '', lockedUntil: '' },
        });
        return;
      } catch (error) {
        await collection.updateOne({ _id: MIGRATION_ID, lockToken }, { $set: { lockedUntil: new Date() } });
        throw error;
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new HttpError(503, 'Review data is being updated. Retry the request shortly.');
}

function firstName(name) {
  return String(name || '').trim().split(/\s+/)[0] || 'Customer';
}

function present(review, names) {
  return {
    id: review.id,
    productId: review.productId,
    rating: review.rating,
    text: review.text,
    authorName: names.get(String(review.userId)) || 'Customer',
    createdAt: review.createdAt,
    verifiedPurchase: Boolean(review.verifiedPurchase),
    legacy: Boolean(review.legacy),
    placeholder: Boolean(review.placeholder),
    status: review.status,
  };
}

async function authorNames(reviews) {
  const users = await User.find({ _id: { $in: reviews.map((review) => review.userId) }, deletedAt: null }).select('_id name').lean();
  return new Map(users.map((user) => [String(user._id), firstName(user.name)]));
}

async function adjustAggregate(productId, countDelta, ratingDelta) {
  await Product.updateOne({ id: productId }, [
    { $set: {
      reviewCount: { $max: [0, { $add: [{ $ifNull: ['$reviewCount', 0] }, countDelta] }] },
      reviewTotal: { $max: [0, { $add: [{ $ifNull: ['$reviewTotal', 0] }, ratingDelta] }] },
    } },
    { $set: { rating: { $cond: [{ $gt: ['$reviewCount', 0] }, { $divide: ['$reviewTotal', '$reviewCount'] }, 0] } } },
  ], { updatePipeline: true });
}

export async function listProductReviews(slug, user, query = {}) {
  const product = await Product.findOne({ slug, active: true });
  if (!product) throw new HttpError(404, 'Product not found.');
  const filter = { productId: product.id, status: 'published', placeholder: false };
  if (query.rating) filter.rating = query.rating;
  const sort = query.sort === 'highest' ? { rating: -1, createdAt: -1 } : query.sort === 'lowest' ? { rating: 1, createdAt: -1 } : { createdAt: -1 };
  const page = Math.max(1, Math.min(1000, Number(query.page) || 1));
  const [reviews, total, aggregate, mine, delivered] = await Promise.all([
    Review.find(filter).sort(sort).skip((page - 1) * 50).limit(50).lean(),
    Review.countDocuments(filter),
    Review.aggregate([{ $match: { productId: product.id, status: 'published', placeholder: false } }, { $group: { _id: null, count: { $sum: 1 }, total: { $sum: '$rating' }, distribution: { $push: '$rating' } } }]),
    user?._id ? Review.findOne({ productId: product.id, userId: user._id }).lean() : null,
    user?._id && user.role === 'customer' ? Order.exists({ userId: user._id, placeholder: false, status: 'delivered', 'items.productId': product.id }) : false,
  ]);
  const names = await authorNames(reviews);
  const aggregateRow = aggregate[0] || { count: 0, total: 0, distribution: [] };
  const distribution = Object.fromEntries([1, 2, 3, 4, 5].map((star) => [star, aggregateRow.distribution.filter((value) => value === star).length]));
  return {
    reviews: reviews.map((review) => present(review, names)),
    myReview: mine ? { id: mine.id, rating: mine.rating, text: mine.text, status: mine.status, verifiedPurchase: mine.verifiedPurchase, createdAt: mine.createdAt } : null,
    canReview: Boolean(delivered) && !mine && user?.role === 'customer',
    isAdmin: user?.role === 'admin',
    rating: aggregateRow.count ? aggregateRow.total / aggregateRow.count : null,
    reviewCount: aggregateRow.count,
    distribution,
    page,
    pages: Math.max(1, Math.ceil(total / 50)),
    total,
    placeholder: Boolean(product.placeholder),
  };
}

export async function createReview({ slug, userId, rating, text, productId }) {
  const product = await Product.findOne({ slug, active: true });
  if (!product) throw new HttpError(404, 'Product not found.');
  if (productId && productId !== product.id) throw new HttpError(400, 'This review does not match the product page.');
  const orders = await Order.find({ userId, placeholder: false, 'items.productId': product.id }).select('status items.productId').lean();
  const delivered = orders.some((order) => order.status === 'delivered' && order.items.some((item) => item.productId === product.id));
  if (!delivered) {
    throw new HttpError(403, 'You can review this product after a delivered order.');
  }
  try {
    const review = await Review.create({
      id: `rv-${newToken().slice(0, 12).toLowerCase()}`,
      productId: product.id,
      userId,
      rating,
      text,
      status: 'published',
      placeholder: false,
      legacy: false,
      verifiedPurchase: true,
    });
    await adjustAggregate(product.id, 1, rating);
    return { ...present(review.toObject(), new Map()), status: 'published' };
  } catch (error) {
    if (error?.code === 11000 || error?.cause?.code === 11000) {
      throw new HttpError(409, 'You already reviewed this product.');
    }
    throw error;
  }
}

export async function listAdminReviews(query) {
  const filter = {};
  if (query.productId) filter.productId = query.productId;
  if (query.rating) filter.rating = query.rating;
  if (query.status) filter.status = query.status;
  if (query.from || query.to) {
    filter.createdAt = {};
    if (query.from) filter.createdAt.$gte = new Date(`${query.from}T00:00:00.000Z`);
    if (query.to) filter.createdAt.$lt = new Date(new Date(`${query.to}T00:00:00.000Z`).getTime() + 86_400_000);
  }
  if (query.q) {
    const regex = new RegExp(query.q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    const products = await Product.find({ name: regex }).select('id').lean();
    filter.$or = [{ text: regex }, { productId: { $in: products.map((product) => product.id) } }];
  }
  const sort = query.sort === 'rating' ? { rating: query.direction === 'asc' ? 1 : -1, createdAt: -1 }
    : { createdAt: query.direction === 'asc' ? 1 : -1, _id: 1 };
  const [rows, total] = await Promise.all([
    Review.find(filter).sort(sort).skip((query.page - 1) * query.limit).limit(query.limit).lean(),
    Review.countDocuments(filter),
  ]);
  const names = await authorNames(rows);
  const products = await Product.find({ id: { $in: rows.map((row) => row.productId) } }).select('id name').lean();
  const productNames = new Map(products.map((product) => [product.id, product.name]));
  return {
    reviews: rows.map((row) => ({ ...present(row, names), productName: productNames.get(row.productId) || 'Archived product' })),
    page: query.page,
    limit: query.limit,
    total,
    pages: Math.max(1, Math.ceil(total / query.limit)),
  };
}

export async function setReviewStatus({ id, status, actorId }) {
  const current = await Review.findOne({ id });
  if (!current) throw new HttpError(404, 'Review not found.');
  if (current.status === status) throw new HttpError(409, 'This review already changed. Reload the list.');
  const saved = await Review.findOneAndUpdate({ _id: current._id, status: current.status }, { $set: { status } }, { returnDocument: 'after' });
  if (!saved) throw new HttpError(409, 'This review already changed. Reload the list.');
  const wasPublic = current.status === 'published';
  const isPublic = status === 'published';
  if (wasPublic !== isPublic && !current.placeholder) await adjustAggregate(current.productId, isPublic ? 1 : -1, (isPublic ? 1 : -1) * current.rating);
  await recordAudit({ actorId, action: `review.${status}`, target: `${current.id}:${current.productId}`, before: current.status, after: status });
  return { id: saved.id, productId: saved.productId, status: saved.status };
}

export async function deleteReview({ id, confirmation, actorId }) {
  const current = await Review.findOne({ id });
  if (!current) throw new HttpError(404, 'Review not found.');
  if (confirmation !== current.id) throw new HttpError(422, 'Type the review ID to confirm deletion.');
  const deleted = await Review.findOneAndDelete({ _id: current._id, status: current.status });
  if (!deleted) throw new HttpError(409, 'This review already changed. Reload the list.');
  if (current.status === 'published' && !current.placeholder) await adjustAggregate(current.productId, -1, -current.rating);
  await recordAudit({ actorId, action: 'review.deleted', target: `${current.id}:${current.productId}`, before: current.status, after: 'deleted' });
  return { id: current.id, deleted: true };
}

export async function getReviewPrompt(userId, { all = false } = {}) {
  const cutoff = new Date(Date.now() - 90 * 86_400_000);
  const orders = await Order.find({ userId, placeholder: false, status: 'delivered', deliveredAt: { $gte: cutoff } }).sort({ deliveredAt: 1 }).select('items.productId deliveredAt').lean();
  const productIds = [...new Set(orders.flatMap((order) => order.items.map((item) => item.productId)))];
  if (!productIds.length) return { products: [], total: 0 };
  const [reviewed, owner] = await Promise.all([
    Review.find({ userId, productId: { $in: productIds } }).select('productId').lean(),
    User.findById(userId).select('reviewPromptStates').lean(),
  ]);
  const already = new Set(reviewed.map((row) => row.productId));
  const now = new Date();
  const suppressed = new Set((owner?.reviewPromptStates || []).filter((row) => row.dismissed || row.snoozedUntil > now).map((row) => row.productId));
  const products = await Product.find({ id: { $in: productIds }, active: true }).select('id slug name images').lean();
  const byId = new Map(products.map((product) => [product.id, product]));
  const eligible = productIds.filter((id) => !already.has(id) && !suppressed.has(id) && byId.has(id)).map((id) => {
    const product = byId.get(id);
    return { id: product.id, slug: product.slug, name: product.name, image: product.images?.[0] || null };
  });
  return { products: all ? eligible : eligible.slice(0, 5), total: eligible.length };
}

export async function updateReviewPromptState({ userId, productId, action }) {
  const prompt = await getReviewPrompt(userId);
  if (!prompt.products.some((product) => product.id === productId)) throw new HttpError(404, 'Review prompt not found.');
  const user = await User.findById(userId).select('_id');
  if (!user) throw new HttpError(401, 'Sign in required.');
  const state = action === 'later'
    ? { productId, snoozedUntil: new Date(Date.now() + 3 * 86_400_000), dismissed: false }
    : { productId, snoozedUntil: null, dismissed: true };
  const fields = { 'reviewPromptStates.$.snoozedUntil': state.snoozedUntil, 'reviewPromptStates.$.dismissed': state.dismissed };
  const updated = await User.updateOne({ _id: userId, 'reviewPromptStates.productId': productId }, { $set: fields });
  if (updated.matchedCount === 0) {
    const pushed = await User.updateOne({ _id: userId, 'reviewPromptStates.productId': { $ne: productId } }, { $push: { reviewPromptStates: state } });
    if (pushed.matchedCount === 0) await User.updateOne({ _id: userId, 'reviewPromptStates.productId': productId }, { $set: fields });
  }
  return { ok: true };
}

export async function listReviewableProducts(userId) {
  const orders = await Order.find({ userId, placeholder: false, status: 'delivered' }).sort({ deliveredAt: -1, createdAt: -1 }).select('items.productId deliveredAt createdAt').lean();
  const productIds = [...new Set(orders.flatMap((order) => order.items.map((item) => item.productId)))];
  if (!productIds.length) return { products: [] };
  const [reviews, products] = await Promise.all([
    Review.find({ userId, productId: { $in: productIds } }).select('productId status').lean(),
    Product.find({ id: { $in: productIds }, active: true }).select('id slug name images').lean(),
  ]);
  const reviewByProduct = new Map(reviews.map((review) => [review.productId, review]));
  const productById = new Map(products.map((product) => [product.id, product]));
  return {
    products: productIds.filter((id) => productById.has(id)).map((id) => {
      const product = productById.get(id);
      const review = reviewByProduct.get(id);
      return {
        id: product.id,
        slug: product.slug,
        name: product.name,
        image: product.images?.[0] || null,
        reviewed: Boolean(review),
        reviewStatus: review?.status || null,
      };
    }),
  };
}
