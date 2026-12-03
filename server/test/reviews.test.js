import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { after, before, beforeEach, test } from 'node:test';
import request from 'supertest';

process.env.NODE_ENV = 'test';
process.env.MONGODB_URI = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/noir-test';
process.env.SESSION_SECRET = 'test-secret-test-secret-test-secret';
process.env.ADMIN_EMAIL = 'admin@example.com';
process.env.ADMIN_PASSWORD = '';
process.env.CLIENT_ORIGIN = 'http://localhost:5173';
process.env.AUTH_RATE_LIMIT_MAX = '100';
process.env.RATE_LIMIT_MAX = '1000';

const { createApp } = await import('../src/app.js');
const { ensureReviewMigration, resetReviewMigrationState } = await import('../src/services/reviews.js');
const { connectDb, disconnectDb } = await import('../src/db.js');
const { AuditLog } = await import('../src/models/AuditLog.js');
const { Order } = await import('../src/models/Order.js');
const { Product } = await import('../src/models/Product.js');
const { Review } = await import('../src/models/Review.js');
const { User } = await import('../src/models/User.js');
const { hashPassword } = await import('../src/utils/password.js');

let app;
let customerEmail;
let adminEmail;
let fixtureSequence = 0;
const customerPassword = 'review-customer-password';
const adminPassword = 'review-admin-password';
let customerId;

function product(id, active = true) {
  return {
    id,
    slug: id,
    name: `Review product ${id}`,
    tagline: 'Review test fixture.',
    price: 20,
    category: 'accessories',
    featured: false,
    flagship: false,
    active,
    placeholder: false,
    rating: 0,
    reviewCount: 0,
    reviewTotal: 0,
    colorways: [{ id: 'black', name: 'Black', price: 20, stockCount: 20, stock: 'in_stock' }],
  };
}

async function login(email, password) {
  const client = request.agent(app);
  const csrf = await client.get('/api/auth/csrf');
  const token = csrf.body.token;
  const res = await client.post('/api/auth/login').set('x-csrf-token', token).send({ email, password });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return { client, token, user: res.body };
}

async function deliveredOrder({ userId = customerId, email = 'reviewer@gmail.com', productIds, orderNumber, deliveredAt = new Date() }) {
  const items = productIds.map((productId) => ({
    productId,
    name: `Review product ${productId}`,
    colorId: 'black',
    colorName: 'Black',
    unitPrice: 20,
    quantity: 1,
  }));
  return Order.create({
    orderNumber,
    userId,
    email,
    phone: '',
    items,
    shippingAddress: { name: 'Test Buyer', line1: '1 Test Road', city: 'Manila', region: 'NCR', postal: '1000', country: 'Philippines' },
    subtotal: items.length * 20,
    shipping: 0,
    total: items.length * 20,
    status: 'delivered',
    deliveredAt,
    paymentMethod: 'cod',
    paymentStatus: 'pending',
    idempotencyKey: `review-test:${orderNumber}`,
    stockCommitted: true,
    placeholder: false,
  });
}

async function addLegacyAggregateReviews() {
  const ids = [new mongoose.Types.ObjectId(), new mongoose.Types.ObjectId()];
  await Review.collection.insertMany([
    { id: `legacy-${fixtureSequence}-a`, productId: 'review-main', userId: ids[0], rating: 3, text: 'Legacy A', status: 'pending', placeholder: false },
    { id: `legacy-${fixtureSequence}-b`, productId: 'review-main', userId: ids[1], rating: 5, text: 'Legacy B', status: 'approved', placeholder: false },
  ]);
  await mongoose.connection.db.collection('sanviMigrations').deleteMany({ _id: 'reviews-instant-publish-v1' });
  resetReviewMigrationState();
  await ensureReviewMigration();
}

before(async () => {
  await connectDb();
  console.log(`TEST_DATABASE=${mongoose.connection.name}`);
  assert.ok(['noir-test', 'noir-audit-copy'].includes(mongoose.connection.name));
});

beforeEach(async () => {
  await mongoose.connection.dropDatabase();
  resetReviewMigrationState();
  await Promise.all([Review.init(), Product.init(), User.init(), Order.init()]);
  app = createApp();
  fixtureSequence += 1;
  customerEmail = `reviewer-${fixtureSequence}@gmail.com`;
  adminEmail = `admin-${fixtureSequence}@gmail.com`;
  const customer = await User.create({ email: customerEmail, name: 'Rae Reviewer', role: 'customer', passwordHash: await hashPassword(customerPassword), isActive: true, placeholder: false });
  customerId = customer._id;
  await User.create({ email: adminEmail, name: 'Arden Admin', role: 'admin', passwordHash: await hashPassword(adminPassword), isActive: true, placeholder: false });
  await Product.create(product('review-main'));
  await Product.create(product('review-archived', false));
  for (let index = 0; index < 8; index += 1) await Product.create(product(`prompt-${index}`));
});

after(async () => {
  await mongoose.connection.dropDatabase();
  await disconnectDb();
});

test('startup migration publishes legacy rows once and is idempotent', async () => {
  const legacyUsers = [new mongoose.Types.ObjectId(), new mongoose.Types.ObjectId(), new mongoose.Types.ObjectId()];
  await Review.collection.insertMany([
    { id: 'old-pending', productId: 'review-main', userId: legacyUsers[0], rating: 3, text: 'Old pending review', status: 'pending', placeholder: false, createdAt: new Date() },
    { id: 'old-approved', productId: 'review-main', userId: legacyUsers[1], rating: 5, text: 'Old approved review', status: 'approved', placeholder: false, createdAt: new Date() },
    { id: 'old-rejected', productId: 'review-main', userId: legacyUsers[2], rating: 1, text: 'Old rejected review', status: 'rejected', placeholder: false, createdAt: new Date() },
  ]);
  await mongoose.connection.db.collection('sanviMigrations').deleteMany({ _id: 'reviews-instant-publish-v1' });
  resetReviewMigrationState();
  await ensureReviewMigration();
  const markerCount = await mongoose.connection.db.collection('sanviMigrations').countDocuments({ _id: 'reviews-instant-publish-v1', complete: true });
  assert.equal(markerCount, 1);
  await ensureReviewMigration();
  assert.equal(await mongoose.connection.db.collection('sanviMigrations').countDocuments({ _id: 'reviews-instant-publish-v1', complete: true }), 1);
  const publicList = await request(app).get('/api/products/review-main/reviews');
  assert.equal(publicList.status, 200, JSON.stringify(publicList.body));
  assert.equal(publicList.body.reviews.length, 2);
  assert.deepEqual(publicList.body.reviews.map((review) => review.status), ['published', 'published']);
  assert.ok(publicList.body.reviews.every((review) => review.legacy && !review.verifiedPurchase));
  assert.equal(await Review.countDocuments({ status: 'hidden', id: 'old-rejected' }), 1);
  const aggregate = await Product.findOne({ id: 'review-main' }).lean();
  assert.equal(aggregate.reviewCount, 2);
  assert.equal(aggregate.reviewTotal, 8);
  assert.equal(aggregate.rating, 4);
});

test('product list, detail and reviews GET routes issue no database writes', async () => {
  const writes = [];
  const previous = mongoose.get('debug');
  mongoose.set('debug', (collection, method) => { if (/^(insert|update|delete|findOneAndUpdate|replace|bulkWrite|createIndex)$/.test(method)) writes.push(`${collection}.${method}`); });
  try {
    assert.equal((await request(app).get('/api/products')).status, 200);
    assert.equal((await request(app).get('/api/products/review-main')).status, 200);
    assert.equal((await request(app).get('/api/products/review-main/reviews')).status, 200);
  } finally { mongoose.set('debug', previous || false); }
  assert.deepEqual(writes, []);
});

test('product review summaries use published real reviews and support rating filters and safe pagination', async () => {
  const owners = [new mongoose.Types.ObjectId(), new mongoose.Types.ObjectId(), new mongoose.Types.ObjectId()];
  await Review.insertMany([1, 4, 5].map((rating, index) => ({
    id: `summary-${fixtureSequence}-${index}`, productId: 'review-main', userId: owners[index], rating,
    text: 'Summary fixture', status: 'published', placeholder: false, legacy: false, verifiedPurchase: true,
  })));
  const all = await request(app).get('/api/products/review-main/reviews?page=1&sort=highest');
  assert.equal(all.status, 200);
  assert.equal(all.body.reviewCount, 3);
  assert.equal(all.body.rating, 10 / 3);
  assert.deepEqual(all.body.distribution, { 1: 1, 2: 0, 3: 0, 4: 1, 5: 1 });
  assert.deepEqual(all.body.reviews.map((review) => review.rating), [5, 4, 1]);
  const filtered = await request(app).get('/api/products/review-main/reviews?rating=4');
  assert.equal(filtered.body.total, 1);
  assert.equal(filtered.body.reviewCount, 3);
  assert.equal(filtered.body.reviews[0].rating, 4);
  const clamped = await request(app).get('/api/products/review-main/reviews?page=1000000');
  assert.equal(clamped.status, 400);
});

test('only signed-in purchasers with a delivered real order can publish once; verification and aggregates are server-owned', async () => {
  await addLegacyAggregateReviews();
  const signedIn = await login(customerEmail, customerPassword);
  const rejected = await signedIn.client.post('/api/products/review-main/reviews').set('x-csrf-token', signedIn.token)
    .send({ rating: 2, text: 'Not delivered yet.' });
  assert.equal(rejected.status, 403);
  await deliveredOrder({ productIds: ['review-main'], orderNumber: 'REV-DELIVERED-1' });

  const created = await signedIn.client.post('/api/products/review-main/reviews').set('x-csrf-token', signedIn.token)
    .send({ rating: 2, text: '<script>alert(1)</script>', userId: 'attacker', verifiedPurchase: false, status: 'hidden', placeholder: true });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const review = await Review.findOne({ id: created.body.id }).lean();
  assert.equal(String(review.userId), String(customerId));
  assert.equal(review.status, 'published');
  assert.equal(review.verifiedPurchase, true);
  assert.equal(review.placeholder, false);
  assert.equal(review.text, '<script>alert(1)</script>');
  assert.equal(created.body.verifiedPurchase, true);
  assert.equal(created.body.status, 'published');

  const duplicate = await signedIn.client.post('/api/products/review-main/reviews').set('x-csrf-token', signedIn.token)
    .send({ rating: 5, text: 'Second review.' });
  assert.equal(duplicate.status, 409);
  const aggregate = await Product.findOne({ id: 'review-main' }).lean();
  assert.equal(aggregate.reviewCount, 3);
  assert.equal(aggregate.reviewTotal, 10);
  assert.equal(aggregate.rating, 10 / 3);
  assert.equal((await request(app).get('/api/products/review-archived/reviews')).status, 404);
});

test('admin can hide and restore a review, and permanent deletion requires its ID and creates an audit entry', async () => {
  await addLegacyAggregateReviews();
  await Review.create({ id: `admin-seeded-${fixtureSequence}`, productId: 'review-main', userId: customerId, rating: 4, text: 'Owned review', status: 'published', placeholder: false, legacy: false, verifiedPurchase: true });
  await Product.updateOne({ id: 'review-main' }, { $set: { rating: 4, reviewCount: 3, reviewTotal: 12 } });
  await deliveredOrder({ productIds: ['review-main'], orderNumber: `ADMIN-DELIVERED-${fixtureSequence}` });
  const customer = await login(customerEmail, customerPassword);
  const review = await Review.findOne({ userId: customerId, productId: 'review-main' });
  const admin = await login(adminEmail, adminPassword);
  const hidden = await admin.client.patch(`/api/admin/reviews/${review.id}`).set('x-csrf-token', admin.token).send({ status: 'hidden' });
  assert.equal(hidden.status, 200, JSON.stringify(hidden.body));
  assert.equal((await Product.findOne({ id: 'review-main' })).reviewCount, 2);
  assert.equal((await customer.client.get('/api/products/review-main/reviews')).body.reviews.length, 2);
  const restored = await admin.client.patch(`/api/admin/reviews/${review.id}`).set('x-csrf-token', admin.token).send({ status: 'published' });
  assert.equal(restored.status, 200);
  assert.equal((await Product.findOne({ id: 'review-main' })).reviewCount, 3);

  const wrongConfirmation = await admin.client.delete(`/api/admin/reviews/${review.id}`).set('x-csrf-token', admin.token).send({ confirmation: 'wrong-id' });
  assert.equal(wrongConfirmation.status, 422);
  const deleted = await admin.client.delete(`/api/admin/reviews/${review.id}`).set('x-csrf-token', admin.token).send({ confirmation: review.id });
  assert.equal(deleted.status, 200, JSON.stringify(deleted.body));
  assert.equal((await Product.findOne({ id: 'review-main' })).reviewCount, 2);
  assert.equal(await AuditLog.countDocuments({ action: 'review.deleted', target: `${review.id}:review-main` }), 1);
});

test('server prompt deduplicates delivered products, caps at five, excludes old orders and persists skip/snooze choices', async () => {
  await deliveredOrder({ productIds: ['prompt-0', 'prompt-1', 'prompt-2', 'prompt-3', 'prompt-4', 'prompt-5', 'prompt-6'], orderNumber: 'PROMPT-RECENT-1' });
  await deliveredOrder({ productIds: ['prompt-0', 'prompt-1'], orderNumber: 'PROMPT-RECENT-2', deliveredAt: new Date(Date.now() - 1000) });
  await deliveredOrder({ productIds: ['prompt-7'], orderNumber: 'PROMPT-OLD', deliveredAt: new Date(Date.now() - 91 * 86_400_000) });
  await Review.create({ id: 'prompt-already-reviewed', productId: 'prompt-0', userId: customerId, rating: 4, text: '', status: 'published', placeholder: false, legacy: false, verifiedPurchase: true });
  const customer = await login(customerEmail, customerPassword);

  const prompt = await customer.client.get('/api/account/review-prompt');
  assert.equal(prompt.status, 200);
  assert.equal(prompt.body.products.length, 5);
  assert.equal(prompt.body.total, 6);
  assert.equal(new Set(prompt.body.products.map((item) => item.id)).size, 5);
  assert.equal(prompt.body.products.some((item) => item.id === 'prompt-7'), false);

  const later = await customer.client.patch('/api/account/review-prompt/prompt-1').set('x-csrf-token', customer.token).send({ action: 'later' });
  assert.equal(later.status, 200, JSON.stringify(later.body));
  const skipped = await customer.client.patch('/api/account/review-prompt/prompt-2').set('x-csrf-token', customer.token).send({ action: 'dismiss' });
  assert.equal(skipped.status, 200);
  const concurrent = await Promise.all([1, 2].map(() => customer.client.post('/api/products/prompt-1/reviews')
    .set('x-csrf-token', customer.token).send({ rating: 3, text: 'Concurrent first review.' })));
  assert.deepEqual(concurrent.map((result) => result.status).sort(), [201, 409]);
  const refreshed = await customer.client.get('/api/account/review-prompt');
  assert.equal(refreshed.body.products.some((item) => item.id === 'prompt-1' || item.id === 'prompt-2'), false);
  const state = await User.findById(customerId).lean();
  assert.equal(state.reviewPromptStates.length, 2);
  assert.ok(state.reviewPromptStates.find((item) => item.productId === 'prompt-1').snoozedUntil > new Date());
  assert.equal(state.reviewPromptStates.find((item) => item.productId === 'prompt-2').dismissed, true);

  const accountList = await customer.client.get('/api/account/reviewable-products');
  assert.equal(accountList.status, 200);
  assert.equal(accountList.body.products.length, 8);
  assert.equal(accountList.body.products.find((item) => item.id === 'prompt-0').reviewed, true);
  assert.equal(accountList.body.products.find((item) => item.id === 'prompt-1').reviewed, true);
  assert.equal(accountList.body.products.find((item) => item.id === 'prompt-7').reviewed, false);
});
