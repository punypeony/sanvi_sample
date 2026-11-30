import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { after, before, test } from 'node:test';
import request from 'supertest';

process.env.NODE_ENV = 'test';
process.env.MONGODB_URI = 'mongodb://127.0.0.1:27017/noir-test';
process.env.SESSION_SECRET = 'test-secret-test-secret-test-secret';
process.env.ADMIN_EMAIL = 'admin@example.com';
process.env.ADMIN_PASSWORD = '';
process.env.CLIENT_ORIGIN = 'http://localhost:5173';
process.env.AUTH_RATE_LIMIT_MAX = '100';
process.env.RATE_LIMIT_MAX = '1000';

const { createApp } = await import('../src/app.js');
const { connectDb, disconnectDb } = await import('../src/db.js');
const { Order } = await import('../src/models/Order.js');
const { Product } = await import('../src/models/Product.js');
const { User } = await import('../src/models/User.js');
const { Session } = await import('../src/models/Session.js');
const { Cart } = await import('../src/models/Cart.js');
const { Review } = await import('../src/models/Review.js');
const { AuditLog } = await import('../src/models/AuditLog.js');
const { updateUser: updateManagedUser, deleteUser: deleteManagedUser } = await import('../src/services/users.js');
const { hashPassword } = await import('../src/utils/password.js');
const { changeOrderStatus } = await import('../src/services/orderStatus.js');

const app = createApp();
const ADMIN_PASSWORD = 'admin-password-test';
const CUSTOMER_PASSWORD = 'customer-password-test';

function cookieLine(res, name) {
  const raw = res.headers['set-cookie'] || [];
  const list = Array.isArray(raw) ? raw : [raw];
  return list.find((item) => item.startsWith(`${name}=`)) || '';
}

async function signIn(email, password) {
  const agent = request.agent(app);
  const csrf = await agent.get('/api/auth/csrf');
  const token = csrf.body.token;
  const res = await agent.post('/api/auth/login').set('x-csrf-token', token).send({ email, password });
  return { agent, token, res, csrf };
}

before(async () => {
  await connectDb();
  assert.equal(mongoose.connection.name, 'noir-test');
  await mongoose.connection.dropDatabase();
  await User.create({
    email: 'admin@example.com',
    name: 'Ada Admin',
    role: 'admin',
    passwordHash: await hashPassword(ADMIN_PASSWORD),
    isActive: true,
    placeholder: true,
  });
  await User.create({
    email: 'customer@example.com',
    name: 'Casey Customer',
    role: 'customer',
    passwordHash: await hashPassword(CUSTOMER_PASSWORD),
    isActive: true,
    placeholder: true,
  });
});

after(async () => {
  await mongoose.connection.dropDatabase();
  await disconnectDb();
});

test('login does not reveal which part failed, and the session cookie is httpOnly', async () => {
  const unknown = await signIn('nobody@example.com', 'not-the-password');
  const wrong = await signIn('customer@example.com', 'not-the-password');
  assert.equal(unknown.res.status, 401);
  assert.equal(wrong.res.status, 401);
  assert.deepEqual(unknown.res.body.error, wrong.res.body.error);

  const admin = await signIn('admin@example.com', ADMIN_PASSWORD);
  assert.equal(admin.res.status, 200);
  assert.equal(admin.res.body.role, 'admin');
  const session = cookieLine(admin.res, 'noir.sid');
  assert.match(session, /HttpOnly/i);
  assert.match(session, /SameSite=Lax/i);
  assert.doesNotMatch(session, /Secure/i);

  const dashboard = await admin.agent.get('/api/admin/dashboard?days=7').set('x-csrf-token', admin.token);
  assert.equal(dashboard.status, 200);
  assert.equal(dashboard.body.placeholder, true);
  assert.equal(dashboard.body.days, 7);
  assert.equal(dashboard.body.series.length, 7);
  assert.deepEqual(Object.keys(dashboard.body.kpis), ['booked', 'toCollect', 'collected', 'orders']);
  assert.equal(typeof dashboard.body.series[0].orderCount, 'number');
  assert.equal(typeof dashboard.body.series[0].total, 'number');
  assert.ok(Array.isArray(dashboard.body.toDo.reviews));
});

test('a customer is rejected from the admin API', async () => {
  const guest = await request(app).get('/api/admin/dashboard');
  assert.equal(guest.status, 401);

  const customer = await signIn('customer@example.com', CUSTOMER_PASSWORD);
  assert.equal(customer.res.status, 200);
  const dashboard = await customer.agent.get('/api/admin/dashboard');
  assert.equal(dashboard.status, 403);
  assert.equal(dashboard.body.error.message, 'Admin access is required.');
});

test('every admin route rejects guests and customers', async () => {
  const paths = [
    ['get', '/api/admin/dashboard'],
    ['get', '/api/admin/products'],
    ['get', '/api/admin/products/sample'],
    ['post', '/api/admin/products'],
    ['patch', '/api/admin/products/sample'],
    ['post', '/api/admin/products/sample/images'],
    ['delete', '/api/admin/products/sample/images/sample'],
    ['get', '/api/admin/orders'],
    ['get', '/api/admin/orders/NOIR-1001'],
    ['patch', '/api/admin/orders/NOIR-1001'],
    ['post', '/api/admin/orders/NOIR-1001/notes'],
    ['get', '/api/admin/customers'],
    ['get', '/api/admin/customers/000000000000000000000000'],
    ['patch', '/api/admin/customers/000000000000000000000000'],
    ['get', '/api/admin/users'],
    ['post', '/api/admin/users'],
    ['get', '/api/admin/users/000000000000000000000000'],
    ['patch', '/api/admin/users/000000000000000000000000'],
    ['post', '/api/admin/users/000000000000000000000000/password'],
    ['delete', '/api/admin/users/000000000000000000000000'],
    ['get', '/api/admin/reviews'],
    ['patch', '/api/admin/reviews/sample'],
    ['get', '/api/admin/audit'],
  ];
  for (const [method, path] of paths) {
    const guest = await request(app)[method](path);
    assert.equal(guest.status, 401, `${method} ${path}`);
  }
  const customer = await signIn('customer@example.com', CUSTOMER_PASSWORD);
  for (const [method, path] of paths) {
    const res = await customer.agent[method](path);
    assert.equal(res.status, 403, `${method} ${path}`);
    assert.equal(res.body.error.message, 'Admin access is required.');
  }
});

test('the last admin cannot be demoted or deactivated', async () => {
  const admin = await signIn('admin@example.com', ADMIN_PASSWORD);
  const adminUser = await User.findOne({ email: 'admin@example.com' });
  const latest = await User.findById(adminUser._id).lean();
  const base = { name: latest.name, email: latest.email, phone: latest.phone || '', role: 'customer', isActive: true, expectedUpdatedAt: latest.updatedAt.toISOString() };
  const selfDemote = await admin.agent.patch(`/api/admin/users/${adminUser._id}`).set('x-csrf-token', admin.token).send(base);
  assert.equal(selfDemote.status, 409);
  const selfDeactivate = await admin.agent.patch(`/api/admin/users/${adminUser._id}`).set('x-csrf-token', admin.token).send({ ...base, role: 'admin', isActive: false });
  assert.equal(selfDeactivate.status, 409);
  const selfDelete = await admin.agent.delete(`/api/admin/users/${adminUser._id}`).set('x-csrf-token', admin.token).send({ email: latest.email, expectedUpdatedAt: latest.updatedAt.toISOString() });
  assert.equal(selfDelete.status, 409);
  const otherActor = await User.findOne({ email: 'customer@example.com' }).lean();
  await assert.rejects(updateManagedUser({
    id: String(adminUser._id),
    body: { name: latest.name, email: latest.email, phone: '', role: 'customer', isActive: true, expectedUpdatedAt: latest.updatedAt.toISOString() },
    actor: otherActor,
  }), (error) => error.status === 409 && error.publicCode === 'LAST_ADMIN');
  await assert.rejects(updateManagedUser({
    id: String(adminUser._id),
    body: { name: latest.name, email: latest.email, phone: '', role: 'admin', isActive: false, expectedUpdatedAt: latest.updatedAt.toISOString() },
    actor: otherActor,
  }), (error) => error.status === 409 && error.publicCode === 'LAST_ADMIN');
  await assert.rejects(deleteManagedUser({
    id: String(adminUser._id), body: { email: latest.email, expectedUpdatedAt: latest.updatedAt.toISOString() }, actor: otherActor,
  }), (error) => error.status === 409 && error.publicCode === 'LAST_ADMIN');

  const created = await admin.agent.post('/api/admin/users').set('x-csrf-token', admin.token).send({
    name: 'Second Admin', email: 'second.admin@gmail.com', role: 'admin', generate: true,
  });
  assert.equal(created.status, 201);
  assert.equal(created.body.user.passwordHash, undefined);
  assert.ok(created.body.generatedPassword);
  const second = await signIn('second.admin@gmail.com', created.body.generatedPassword);
  assert.equal(second.res.status, 200);

  const demoteSelfForOther = await second.agent.patch(`/api/admin/users/${adminUser._id}`).set('x-csrf-token', second.token).send(base);
  assert.equal(demoteSelfForOther.status, 200);
  const current = await User.findById(adminUser._id).lean();
  const restore = await second.agent.patch(`/api/admin/users/${adminUser._id}`).set('x-csrf-token', second.token).send({
    name: current.name, email: current.email, phone: current.phone || '', role: 'admin', isActive: true, expectedUpdatedAt: current.updatedAt.toISOString(),
  });
  assert.equal(restore.status, 200);
  await User.updateOne({ _id: created.body.user.id }, { $set: { role: 'customer' } });
});

test('admin user management validates, paginates, versions, resets, and deletes safely', async () => {
  const admin = await signIn('admin@example.com', ADMIN_PASSWORD);
  const noCsrf = await admin.agent.post('/api/admin/users').send({
    name: 'No CSRF', email: 'nocrsftest@gmail.com', role: 'customer', password: 'Correct-Horse-Battery-77',
  });
  assert.equal(noCsrf.status, 403);
  const list = await admin.agent.get('/api/admin/users?status=active&page=1&pageSize=10&sort=name&direction=asc');
  assert.equal(list.status, 200);
  assert.equal(list.body.page, 1);
  assert.ok(Array.isArray(list.body.users));

  const created = await admin.agent.post('/api/admin/users').set('x-csrf-token', admin.token).send({
    name: 'Phase Three User', email: '  Phase3.User+shop@gmail.com ', phone: '+639171234567',
    role: 'customer', password: 'Correct-Horse-Battery-77',
  });
  assert.equal(created.status, 201);
  const userId = created.body.user.id;
  assert.equal(created.body.user.email, 'phase3.user+shop@gmail.com');
  assert.equal(created.body.user.passwordHash, undefined);

  const duplicate = await admin.agent.post('/api/admin/users').set('x-csrf-token', admin.token).send({
    name: 'Duplicate User', email: 'phase3user@gmail.com', role: 'customer', password: 'Correct-Horse-Battery-77',
  });
  assert.equal(duplicate.status, 409);
  const invalidDomain = await admin.agent.post('/api/admin/users').set('x-csrf-token', admin.token).send({
    name: 'Invalid User', email: 'phase3.user@example.com', role: 'customer', password: 'Correct-Horse-Battery-77',
  });
  assert.equal(invalidDomain.status, 400);

  let current = (await admin.agent.get(`/api/admin/users/${userId}`)).body.user;
  const updated = await admin.agent.patch(`/api/admin/users/${userId}`).set('x-csrf-token', admin.token).send({
    name: 'Phase Three User Edited', email: current.email, phone: '09171234567', role: 'customer', isActive: true,
    expectedUpdatedAt: current.updatedAt,
  });
  assert.equal(updated.status, 200);
  const stale = await admin.agent.patch(`/api/admin/users/${userId}`).set('x-csrf-token', admin.token).send({
    name: 'Stale Edit', email: current.email, phone: '', role: 'customer', isActive: true, expectedUpdatedAt: current.updatedAt,
  });
  assert.equal(stale.status, 409);
  assert.match(stale.body.error.message, /changed by someone else/);

  const oldSession = await signIn(current.email, 'Correct-Horse-Battery-77');
  assert.equal(oldSession.res.status, 200);
  current = (await admin.agent.get(`/api/admin/users/${userId}`)).body.user;
  const reset = await admin.agent.post(`/api/admin/users/${userId}/password`).set('x-csrf-token', admin.token).send({ expectedUpdatedAt: current.updatedAt });
  assert.equal(reset.status, 200);
  assert.ok(reset.body.generatedPassword);
  assert.equal((await oldSession.agent.get('/api/auth/me')).status, 401);
  const freshSession = await signIn(current.email, reset.body.generatedPassword);
  assert.equal(freshSession.res.status, 200);

  const snapshot = {
    name: 'Order Name Snapshot', line1: '9 Preserved Road', city: 'Manila', region: 'NCR', postal: '1000', country: 'Philippines',
  };
  await Order.create({
    orderNumber: 'PHASE3-ORDER', userId, email: current.email, phone: '+639171234567',
    items: [{ productId: 'aurora', name: 'Snapshot Headphones', colorId: 'black', colorName: 'Black', unitPrice: 100, quantity: 1 }],
    shippingAddress: snapshot, subtotal: 100, shipping: 0, total: 100, status: 'delivered',
    paymentMethod: 'cod', paymentStatus: 'paid', paidAt: new Date(), idempotencyKey: 'phase3:order:1', stockCommitted: true,
  });
  await Review.create({ id: 'phase3-review', productId: 'aurora', userId, rating: 5, text: 'Keep this review.', status: 'approved', placeholder: false });
  await Cart.create({ userId, lines: [{ productId: 'aurora', colorId: 'black', quantity: 1 }] });
  current = (await admin.agent.get(`/api/admin/users/${userId}`)).body.user;
  const softDeleted = await admin.agent.delete(`/api/admin/users/${userId}`).set('x-csrf-token', admin.token).send({ email: current.email, expectedUpdatedAt: current.updatedAt });
  assert.equal(softDeleted.status, 200);
  assert.equal(softDeleted.body.anonymized, true);
  const anonymized = await User.findById(userId).lean();
  assert.equal(anonymized.name, 'Deleted user');
  assert.equal(anonymized.email, `deleted-${userId}@invalid.invalid`);
  assert.ok(anonymized.deletedAt);
  const order = await Order.findOne({ orderNumber: 'PHASE3-ORDER' }).lean();
  assert.equal(order.shippingAddress.line1, snapshot.line1);
  assert.equal(order.email, current.email);
  assert.equal(await Review.countDocuments({ id: 'phase3-review', userId }), 1);
  assert.equal(await Session.countDocuments({ userId }), 0);
  assert.equal(await Cart.countDocuments({ userId }), 0);
  assert.equal((await freshSession.agent.get('/api/auth/me')).status, 401);
  assert.equal((await admin.agent.get(`/api/admin/users?status=deleted&q=Deleted`)).body.users.some((item) => item.id === userId), true);

  const audit = await AuditLog.find({ target: `user:${userId}` }).lean();
  assert.ok(audit.length >= 4);
  assert.ok(audit.some((entry) => entry.action === 'user.create'));
  assert.ok(audit.every((entry) => String(entry.actorId) === String(admin.res.body.id)));
  assert.doesNotMatch(audit.map((entry) => `${entry.before} ${entry.after}`).join(' '), /passwordHash|Correct-Horse|generatedPassword/i);

  const reusesAddress = await admin.agent.post('/api/admin/users').set('x-csrf-token', admin.token).send({
    name: 'Canonical Reuse', email: 'phase3user@gmail.com', role: 'customer', password: 'Another-Valid-Password-88',
  });
  assert.equal(reusesAddress.status, 201);
  const hardTarget = reusesAddress.body.user;
  const hardDelete = await admin.agent.delete(`/api/admin/users/${hardTarget.id}`).set('x-csrf-token', admin.token).send({ email: hardTarget.email, expectedUpdatedAt: hardTarget.updatedAt });
  assert.equal(hardDelete.status, 200);
  assert.equal(hardDelete.body.anonymized, false);
  assert.equal(await User.findById(hardTarget.id), null);
});

test('cancel restores committed stock and refuses an illegal status', async () => {
  const admin = await signIn('admin@example.com', ADMIN_PASSWORD);
  const created = await admin.agent
    .post('/api/admin/products')
    .set('x-csrf-token', admin.token)
    .send({
      id: 'test-cup',
      slug: 'test-cup',
      name: 'Test cup',
      tagline: 'A placeholder cup.',
      price: 10,
      category: 'accessories',
      featured: false,
      flagship: false,
      active: true,
      features: ['Lightweight'],
      colorways: [{ id: 'black', name: 'Black', price: 10, stockCount: 4 }],
    });
  assert.equal(created.status, 201);

  const address = {
    name: 'Buyer',
    line1: '1 Road',
    city: 'Portland',
    region: 'Oregon',
    postal: '97209',
    country: 'United States',
  };
  const item = {
    productId: 'test-cup',
    name: 'Test cup',
    colorId: 'black',
    colorName: 'Black',
    unitPrice: 10,
    quantity: 2,
  };
  await Order.create({
    orderNumber: 'TEST-1001',
    email: 'buyer@example.com',
    items: [item],
    shippingAddress: address,
    subtotal: 20,
    shipping: 12,
    total: 32,
    status: 'pending',
    phone: '+639171234567',
    paymentMethod: 'cod',
    paymentStatus: 'pending',
    idempotencyKey: 'test:1001',
    stockCommitted: true,
    placeholder: true,
  });
  await Order.create({
    orderNumber: 'TEST-1002',
    email: 'buyer@example.com',
    items: [{ ...item, quantity: 1 }],
    shippingAddress: address,
    subtotal: 10,
    shipping: 12,
    total: 22,
    status: 'pending',
    phone: '+639171234567',
    paymentMethod: 'cod',
    paymentStatus: 'pending',
    idempotencyKey: 'test:1002',
    stockCommitted: false,
    placeholder: true,
  });

  const missing = await admin.agent
    .patch('/api/admin/orders/TEST-1001')
    .send({ status: 'cancelled' });
  assert.equal(missing.status, 403);

  const cancelled = await admin.agent
    .patch('/api/admin/orders/TEST-1001')
    .set('x-csrf-token', admin.token)
    .send({ status: 'cancelled' });
  assert.equal(cancelled.status, 200);
  assert.equal(cancelled.body.order.status, 'cancelled');

  const untouched = await admin.agent
    .patch('/api/admin/orders/TEST-1002')
    .set('x-csrf-token', admin.token)
    .send({ status: 'cancelled' });
  assert.equal(untouched.status, 200);

  const product = await Product.findOne({ id: 'test-cup' });
  assert.equal(product.colorways[0].stockCount, 6);
  assert.equal(product.colorways[0].stock, 'in_stock');

  const again = await admin.agent
    .patch('/api/admin/orders/TEST-1001')
    .set('x-csrf-token', admin.token)
    .send({ status: 'packed' });
  assert.equal(again.status, 409);

  await Order.create({
    orderNumber: 'TEST-1003', email: 'buyer@example.com', items: [item], shippingAddress: address,
    subtotal: 20, shipping: 12, total: 32, status: 'pending', phone: '+639171234567',
    paymentMethod: 'cod', paymentStatus: 'pending', idempotencyKey: 'test:1003', stockCommitted: false,
  });
  const premature = await admin.agent.patch('/api/admin/orders/TEST-1003/payment').set('x-csrf-token', admin.token).send({});
  assert.equal(premature.status, 409);
  for (const status of ['confirmed', 'packed', 'shipped', 'delivered']) {
    const moved = await admin.agent.patch('/api/admin/orders/TEST-1003').set('x-csrf-token', admin.token).send({ status });
    assert.equal(moved.status, 200);
  }
  const collected = await admin.agent.patch('/api/admin/orders/TEST-1003/payment').set('x-csrf-token', admin.token).send({});
  assert.equal(collected.status, 200);
  assert.equal(collected.body.order.paymentStatus, 'paid');
  assert.ok(collected.body.order.paidAt);
  const collectedAgain = await admin.agent.patch('/api/admin/orders/TEST-1003/payment').set('x-csrf-token', admin.token).send({});
  assert.equal(collectedAgain.status, 409);

  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64',
  );
  const uploaded = await admin.agent
    .post('/api/admin/products/test-cup/images')
    .set('x-csrf-token', admin.token)
    .attach('image', png, { filename: 'dot.png', contentType: 'image/png' });
  assert.equal(uploaded.status, 201);
  assert.equal(uploaded.body.product.images.length, 1);
  assert.match(uploaded.body.product.images[0].src, /^\/api\/uploads\/[a-f0-9]{32}\.png$/);

  const text = await admin.agent
    .post('/api/admin/products/test-cup/images')
    .set('x-csrf-token', admin.token)
    .attach('image', Buffer.from('not an image'), { filename: 'notes.txt', contentType: 'text/plain' });
  assert.equal(text.status, 400);
});

test('50 concurrent cancel-confirm races preserve order and held-stock state', async () => {
  const actor = await User.findOne({ email: 'admin@example.com' });
  const product = await Product.create({
    id: 'race-stock-audit', slug: 'race-stock-audit', name: 'Race stock audit', tagline: 'Race test.', price: 1,
    category: 'parts', featured: false, flagship: false, active: true, placeholder: true, rating: 0, reviewCount: 0,
    colorways: [{ id: 'black', name: 'Black', price: 1, stockCount: 0, stock: 'out_of_stock' }],
  });
  for (let index = 0; index < 50; index += 1) {
    const orderNumber = `RACE-CANCEL-${index}`;
    await Order.create({
      orderNumber, email: 'race@example.com', items: [{ productId: product.id, name: product.name, colorId: 'black', colorName: 'Black', unitPrice: 1, quantity: 1 }],
      shippingAddress: { name: 'Buyer', line1: '1 Road', city: 'Manila', region: 'NCR', postal: '1000', country: 'Philippines' },
      subtotal: 1, shipping: 12, total: 13, status: 'pending', paymentMethod: 'cod', paymentStatus: 'pending', idempotencyKey: `race-status-${index}`, stockCommitted: true,
    });
    const results = await Promise.allSettled([changeOrderStatus(orderNumber, 'cancelled', actor), changeOrderStatus(orderNumber, 'confirmed', actor)]);
    assert.equal(results.filter((result) => result.status === 'fulfilled').length, 1, `race ${index}`);
    assert.equal(results.filter((result) => result.status === 'rejected').length, 1, `race ${index}`);
    const saved = await Order.findOne({ orderNumber }).lean();
    const stock = await Product.findOne({ id: product.id });
    if (saved.status === 'cancelled') {
      assert.equal(saved.stockCommitted, false); assert.equal(stock.colorways[0].stockCount, 1);
    } else {
      assert.equal(saved.status, 'confirmed'); assert.equal(saved.stockCommitted, true); assert.equal(stock.colorways[0].stockCount, 0);
    }
    await Product.updateOne({ id: product.id }, { $set: { 'colorways.0.stockCount': 0, 'colorways.0.stock': 'out_of_stock' } });
  }
  await Product.deleteOne({ id: product.id });
});
