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
const { AdminRosterLock } = await import('../src/models/AdminRosterLock.js');
const { Cart } = await import('../src/models/Cart.js');
const { Review } = await import('../src/models/Review.js');
const { AuditLog } = await import('../src/models/AuditLog.js');
const { updateUser: updateManagedUser, deleteUser: deleteManagedUser } = await import('../src/services/users.js');
const { hashPassword } = await import('../src/utils/password.js');
const { changeOrderStatus } = await import('../src/services/orderStatus.js');
const { default: adminRoutes } = await import('../src/routes/admin.js');
const routeGroups = await Promise.all([
  import('../src/routes/auth.js').then(({ default: routes }) => ['/api/auth', routes]),
  import('../src/routes/account.js').then(({ default: routes }) => ['/api/account', routes]),
  import('../src/routes/products.js').then(({ default: routes }) => ['/api/products', routes]),
  import('../src/routes/orders.js').then(({ default: routes }) => ['/api/orders', routes]),
  import('../src/routes/cart.js').then(({ default: routes }) => ['/api/cart', routes]),
  import('../src/routes/admin.js').then(({ default: routes }) => ['/api/admin', routes]),
]);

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
  console.log(`TEST_DATABASE=${mongoose.connection.name}`);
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
  assert.equal(Object.hasOwn(dashboard.body.toDo, 'reviews'), false);
});

test('a customer is rejected from the admin API', async () => {
  const guest = await request(app).get('/api/admin/dashboard');
  assert.equal(guest.status, 401);

  const customer = await signIn('customer@example.com', CUSTOMER_PASSWORD);
  assert.equal(customer.res.status, 200, JSON.stringify(customer.res.body));
  const dashboard = await customer.agent.get('/api/admin/dashboard');
  assert.equal(dashboard.status, 403);
  assert.equal(dashboard.body.error.message, 'Admin access is required.');
});

test('changing a user role invalidates their existing session', async () => {
  const admin = await signIn('admin@example.com', ADMIN_PASSWORD);
  const roleChangePassword = 'role-change-customer-password';
  const roleChangeUser = await User.create({
    email: 'rolechange@gmail.com',
    name: 'Role Change Customer',
    role: 'customer',
    passwordHash: await hashPassword(roleChangePassword),
    isActive: true,
    placeholder: true,
  });
  const customer = await signIn('rolechange@gmail.com', roleChangePassword);
  assert.equal(customer.res.status, 200, JSON.stringify(customer.res.body));

  const current = await User.findById(roleChangeUser._id).lean();
  const promoted = await admin.agent.patch(`/api/admin/users/${current._id}`)
    .set('x-csrf-token', admin.token)
    .send({
      name: current.name,
      email: current.email,
      phone: current.phone || '',
      role: 'admin',
      isActive: true,
      expectedUpdatedAt: current.updatedAt.toISOString(),
    });
  assert.equal(promoted.status, 200);

  assert.equal((await customer.agent.get('/api/auth/me')).status, 401);
  assert.equal((await customer.agent.get('/api/admin/dashboard')).status, 401);

  const promotedUser = await User.findById(roleChangeUser._id).lean();
  const restored = await admin.agent.patch(`/api/admin/users/${promotedUser._id}`)
    .set('x-csrf-token', admin.token)
    .send({
      name: promotedUser.name,
      email: promotedUser.email,
      phone: promotedUser.phone || '',
      role: 'customer',
      isActive: true,
      expectedUpdatedAt: promotedUser.updatedAt.toISOString(),
    });
  assert.equal(restored.status, 200);
});

test('every admin route rejects guests and customers', async () => {
  const routes = adminRoutes.stack
    .filter((layer) => layer.route)
    .flatMap((layer) => Object.keys(layer.route.methods)
      .filter((method) => ['get', 'post', 'put', 'patch', 'delete'].includes(method))
      .map((method) => ({ method, path: `/api/admin${layer.route.path.replace(/:([A-Za-z]+)/g, '000000000000000000000000')}` })));
  assert.ok(routes.length > 0);
  for (const { method, path } of routes) {
    const guest = await request(app)[method](path);
    assert.equal(guest.status, 401, `${method} ${path}`);
  }
  const customer = await signIn('customer@example.com', CUSTOMER_PASSWORD);
  for (const { method, path } of routes) {
    const res = await customer.agent[method](path);
    assert.equal(res.status, 403, `${method} ${path}`);
    assert.equal(res.body.error.message, 'Admin access is required.');
  }
});

test('every state-changing admin route requires an explicit CSRF header', async () => {
  const admin = await signIn('admin@example.com', ADMIN_PASSWORD);
  const writes = adminRoutes.stack
    .filter((layer) => layer.route && ['post', 'put', 'patch', 'delete'].some((method) => layer.route.methods[method]))
    .flatMap((layer) => Object.keys(layer.route.methods)
      .filter((method) => ['post', 'put', 'patch', 'delete'].includes(method))
      .map((method) => ({ method, path: layer.route.path.replace(/:([A-Za-z]+)/g, 'sample') })));
  assert.ok(writes.length > 0);

  for (const { method, path } of writes) {
    const response = await admin.agent[method](`/api/admin${path}`);
    assert.equal(response.status, 403, `${method.toUpperCase()} /api/admin${path}`);
    assert.equal(response.body.error.message, 'Missing or invalid CSRF token.');
  }
});

test('every state-changing API route requires an explicit CSRF header', async () => {
  const admin = await signIn('admin@example.com', ADMIN_PASSWORD);
  const writes = routeGroups.flatMap(([prefix, router]) => router.stack
    .filter((layer) => layer.route)
    .flatMap((layer) => Object.keys(layer.route.methods)
      .filter((method) => ['post', 'put', 'patch', 'delete'].includes(method))
      .map((method) => ({
        method,
        path: `${prefix}${layer.route.path.replace(/:([A-Za-z]+)/g, 'csrf-test')}`,
      }))));
  assert.ok(writes.length > 0);
  for (const { method, path } of writes) {
    const response = await admin.agent[method](path);
    assert.equal(response.status, 403, `${method.toUpperCase()} ${path}`);
    assert.equal(response.body.error.message, 'Missing or invalid CSRF token.');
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
  const selfDelete = await Promise.all(Array.from({ length: 2 }, () => admin.agent.delete(`/api/admin/users/${adminUser._id}`)
    .set('x-csrf-token', admin.token).send({ email: latest.email, expectedUpdatedAt: latest.updatedAt.toISOString() })));
  assert.deepEqual(selfDelete.map((response) => response.status), [409, 409]);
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

  const massAssigned = await admin.agent.post('/api/admin/users').set('x-csrf-token', admin.token).send({
    name: 'Mass Assignment', email: 'mass.assignment@gmail.com', role: 'customer',
    password: 'Correct-Horse-Battery-77', isActive: false, canonicalEmail: 'attacker@gmail.com',
    passwordHash: 'attacker-controlled-hash', createdAt: '2000-01-01T00:00:00.000Z',
  });
  assert.equal(massAssigned.status, 400);
  assert.equal(await User.countDocuments({ email: 'mass.assignment@gmail.com' }), 0);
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

test('concurrent demotions cannot remove every active admin', async () => {
  const primary = await User.findOne({ email: 'admin@example.com' });
  const secondary = await User.create({
    email: 'concurrent.admin@gmail.com', name: 'Concurrent Admin', role: 'admin',
    passwordHash: await hashPassword('concurrent-admin-password'), isActive: true, placeholder: true,
  });
  const actor = await User.findOne({ email: 'customer@example.com' }).lean();
  const [primaryVersion, secondaryVersion] = await Promise.all([
    User.findById(primary._id).lean(), User.findById(secondary._id).lean(),
  ]);
  const demote = (target) => updateManagedUser({
    id: String(target._id), actor,
    body: {
      name: target.name, email: target.email, phone: '', role: 'customer', isActive: true,
      expectedUpdatedAt: target.updatedAt.toISOString(),
    },
  });

  const results = await Promise.allSettled([demote(primaryVersion), demote(secondaryVersion)]);
  assert.equal(results.filter((result) => result.status === 'fulfilled').length, 1);
  assert.equal(results.filter((result) => result.status === 'rejected' && result.reason.publicCode === 'LAST_ADMIN').length, 1);

  await User.updateOne({ _id: primary._id }, { $set: { role: 'admin', isActive: true } });
  await User.deleteOne({ _id: secondary._id });
});

test('admin roster lock releases after thrown updates and stale leases expire', async () => {
  const actor = await User.findOne({ email: 'admin@example.com' }).lean();
  await assert.rejects(updateManagedUser({
    id: 'not-an-object-id',
    body: { name: 'No User', email: 'nobody@gmail.com', role: 'customer', isActive: true, expectedUpdatedAt: new Date().toISOString() },
    actor,
  }), (error) => error.status === 404);
  assert.equal(await AdminRosterLock.countDocuments({ _id: 'active-admin-roster' }), 0);

  await AdminRosterLock.create({
    _id: 'active-admin-roster', token: 'dead-process-token', expiresAt: new Date(Date.now() + 100),
  });
  const customer = await User.findOne({ email: 'customer@example.com' }).lean();
  const updated = await updateManagedUser({
    id: String(customer._id), actor,
    body: {
      name: 'Lease recovered', email: customer.email, phone: customer.phone || '', role: customer.role, isActive: true,
      expectedUpdatedAt: customer.updatedAt.toISOString(),
    },
  });
  assert.equal(updated.user.name, 'Lease recovered');
  assert.equal(await AdminRosterLock.countDocuments({ _id: 'active-admin-roster' }), 0);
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
  const longAdminFilter = await admin.agent.get(`/api/admin/users?q=${'a'.repeat(101)}`);
  assert.equal(longAdminFilter.status, 400);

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
  const userUpdateMassAssignment = await admin.agent.patch(`/api/admin/users/${userId}`).set('x-csrf-token', admin.token).send({
    name: current.name, email: current.email, phone: current.phone || '', role: current.role, isActive: current.isActive,
    expectedUpdatedAt: current.updatedAt, canonicalEmail: 'attacker@gmail.com', passwordHash: 'attacker-controlled-hash',
  });
  assert.equal(userUpdateMassAssignment.status, 400);
  assert.equal((await User.findById(userId).lean()).canonicalEmail, 'phase3user@gmail.com');
  const concurrentUpdates = await Promise.all(['First concurrent edit', 'Second concurrent edit'].map((name) =>
    admin.agent.patch(`/api/admin/users/${userId}`).set('x-csrf-token', admin.token).send({
      name, email: current.email, phone: current.phone || '', role: current.role, isActive: current.isActive,
      expectedUpdatedAt: current.updatedAt,
    })));
  assert.deepEqual(concurrentUpdates.map((response) => response.status).sort(), [200, 409]);
  current = (await admin.agent.get(`/api/admin/users/${userId}`)).body.user;
  const nonGmailEdit = await admin.agent.patch(`/api/admin/users/${userId}`).set('x-csrf-token', admin.token).send({
    name: current.name, email: 'phase3.user@example.com', phone: current.phone || '', role: current.role,
    isActive: current.isActive, expectedUpdatedAt: current.updatedAt,
  });
  assert.equal(nonGmailEdit.status, 422);
  assert.match(nonGmailEdit.body.error.message, /Gmail/);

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
  const resetMassAssignment = await admin.agent.post(`/api/admin/users/${userId}/password`).set('x-csrf-token', admin.token).send({
    expectedUpdatedAt: current.updatedAt, passwordHash: 'attacker-controlled-hash', role: 'admin', isActive: false,
  });
  assert.equal(resetMassAssignment.status, 400);
  assert.equal((await oldSession.agent.get('/api/auth/me')).status, 200);
  const reset = await admin.agent.post(`/api/admin/users/${userId}/password`).set('x-csrf-token', admin.token).send({ expectedUpdatedAt: current.updatedAt });
  assert.equal(reset.status, 200);
  assert.ok(reset.body.generatedPassword);
  assert.equal((await oldSession.agent.get('/api/auth/me')).status, 401);
  const freshSession = await signIn(current.email, reset.body.generatedPassword);
  assert.equal(freshSession.res.status, 200);

  current = (await admin.agent.get(`/api/admin/users/${userId}`)).body.user;
  const deactivate = await admin.agent.patch(`/api/admin/users/${userId}`).set('x-csrf-token', admin.token).send({
    name: current.name, email: current.email, phone: current.phone || '', role: current.role, isActive: false,
    expectedUpdatedAt: current.updatedAt,
  });
  assert.equal(deactivate.status, 200);
  assert.equal((await freshSession.agent.get('/api/auth/me')).status, 401);
  current = (await admin.agent.get(`/api/admin/users/${userId}`)).body.user;
  const reactivate = await admin.agent.patch(`/api/admin/users/${userId}`).set('x-csrf-token', admin.token).send({
    name: current.name, email: current.email, phone: current.phone || '', role: current.role, isActive: true,
    expectedUpdatedAt: current.updatedAt,
  });
  assert.equal(reactivate.status, 200);
  const activeSession = await signIn(current.email, reset.body.generatedPassword);
  assert.equal(activeSession.res.status, 200);

  const snapshot = {
    name: 'Order Name Snapshot', line1: '9 Preserved Road', city: 'Manila', region: 'NCR', postal: '1000', country: 'Philippines',
  };
  await Order.create({
    orderNumber: 'PHASE3-ORDER', userId, email: current.email, phone: '+639171234567',
    items: [{ productId: 'aurora', name: 'Snapshot Headphones', colorId: 'black', colorName: 'Black', unitPrice: 100, quantity: 1 }],
    shippingAddress: snapshot, subtotal: 100, shipping: 0, total: 100, status: 'delivered',
    paymentMethod: 'cod', paymentStatus: 'paid', paidAt: new Date(), idempotencyKey: 'phase3:order:1', stockCommitted: true,
  });
  await Review.create({ id: 'phase3-review', productId: 'aurora', userId, rating: 5, text: 'Keep this review.', status: 'published', placeholder: false, legacy: false, verifiedPurchase: false });
  await Cart.create({ userId, lines: [{ productId: 'aurora', colorId: 'black', quantity: 1 }] });
  const moderated = await admin.agent.patch('/api/admin/reviews/phase3-review').set('x-csrf-token', admin.token).send({
    status: 'hidden', rating: 1, text: 'Changed by attacker', userId: 'attacker', approved: true,
  });
  assert.equal(moderated.status, 200);
  const reviewAfterModeration = await Review.findOne({ id: 'phase3-review' }).lean();
  assert.equal(reviewAfterModeration.status, 'hidden');
  assert.equal(reviewAfterModeration.rating, 5);
  assert.equal(reviewAfterModeration.text, 'Keep this review.');
  assert.equal(String(reviewAfterModeration.userId), userId);
  const republished = await admin.agent.patch('/api/admin/reviews/phase3-review').set('x-csrf-token', admin.token).send({ status: 'published' });
  assert.equal(republished.status, 200);
  assert.equal((await Review.findOne({ id: 'phase3-review' })).status, 'published');
  current = (await admin.agent.get(`/api/admin/users/${userId}`)).body.user;
  const deleteMassAssignment = await admin.agent.delete(`/api/admin/users/${userId}`).set('x-csrf-token', admin.token).send({
    email: current.email, expectedUpdatedAt: current.updatedAt, role: 'admin', isActive: false, passwordHash: 'attacker-controlled-hash',
  });
  assert.equal(deleteMassAssignment.status, 400);
  assert.equal((await User.findById(userId)).isActive, true);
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
  assert.equal((await activeSession.agent.get('/api/auth/me')).status, 401);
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
      userId: 'attacker', status: 'delivered', paymentStatus: 'paid', stockCommitted: false,
      canonicalEmail: 'attacker@gmail.com', passwordHash: 'attacker-controlled-hash',
    });
  assert.equal(created.status, 201);
  const createdProduct = await Product.findOne({ id: 'test-cup' }).lean();
  for (const field of ['userId', 'status', 'paymentStatus', 'stockCommitted', 'canonicalEmail', 'passwordHash']) {
    assert.equal(createdProduct[field], undefined, `product create ignored ${field}`);
  }
  const updatedProduct = await admin.agent.patch('/api/admin/products/test-cup').set('x-csrf-token', admin.token).send({
    id: 'test-cup', slug: 'test-cup', name: 'Test cup edited', tagline: 'Still a test cup.', price: 10,
    category: 'accessories', featured: false, flagship: false, active: true, features: ['Lightweight'],
    colorways: [{ id: 'black', name: 'Black', price: 10, stockCount: 4 }],
    status: 'delivered', paymentStatus: 'paid', stockCommitted: true, userId: 'attacker',
  });
  assert.equal(updatedProduct.status, 200);
  const savedProduct = await Product.findOne({ id: 'test-cup' }).lean();
  assert.equal(savedProduct.name, 'Test cup edited');
  assert.equal(savedProduct.status, undefined);
  assert.equal(savedProduct.paymentStatus, undefined);
  assert.equal(savedProduct.userId, undefined);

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
  const cancelledStored = await Order.findOne({ orderNumber: 'TEST-1001' }).lean();
  assert.equal(cancelledStored.paymentStatus, 'pending');
  assert.equal(cancelledStored.userId, undefined);

  const note = await admin.agent.post('/api/admin/orders/TEST-1001/notes').set('x-csrf-token', admin.token)
    .send({ text: '"><svg onload=alert(1)>', status: 'paid', userId: 'attacker', paymentStatus: 'paid' });
  assert.equal(note.status, 201);
  const notedOrder = await Order.findOne({ orderNumber: 'TEST-1001' }).lean();
  assert.equal(notedOrder.notes[0].text, '"><svg onload=alert(1)>');
  assert.equal(notedOrder.notes[0].userId, undefined);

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
  const paymentMassAssignment = await admin.agent.patch('/api/admin/orders/TEST-1003/payment').set('x-csrf-token', admin.token)
    .send({ paymentStatus: 'paid', status: 'delivered', stockCommitted: false, userId: 'attacker' });
  assert.equal(paymentMassAssignment.status, 400);
  const beforePremature = await Order.findOne({ orderNumber: 'TEST-1003' }).lean();
  assert.equal(beforePremature.paymentStatus, 'pending');
  const premature = await admin.agent.patch('/api/admin/orders/TEST-1003/payment').set('x-csrf-token', admin.token).send({});
  assert.equal(premature.status, 409);
  for (const status of ['confirmed', 'packed', 'shipped', 'delivered']) {
    const moved = await admin.agent.patch('/api/admin/orders/TEST-1003').set('x-csrf-token', admin.token).send({
      status, paymentStatus: 'paid', stockCommitted: true, userId: 'attacker', price: 0,
    });
    assert.equal(moved.status, 200);
  }
  const movedOrder = await Order.findOne({ orderNumber: 'TEST-1003' }).lean();
  assert.equal(movedOrder.paymentStatus, 'pending');
  assert.equal(movedOrder.userId, undefined);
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
    .field('status', 'delivered')
    .field('userId', 'attacker')
    .field('paymentStatus', 'paid')
    .attach('image', png, { filename: 'dot.png', contentType: 'image/png' });
  assert.equal(uploaded.status, 201);
  assert.equal(uploaded.body.product.images.length, 1);
  assert.match(uploaded.body.product.images[0].src, /^\/api\/uploads\/[a-f0-9]{32}\.png$/);
  const uploadedProduct = await Product.findOne({ id: 'test-cup' }).lean();
  assert.equal(uploadedProduct.status, undefined);
  assert.equal(uploadedProduct.userId, undefined);
  assert.equal(uploadedProduct.paymentStatus, undefined);
  const imageDelete = await admin.agent.delete(`/api/admin/products/test-cup/images/${uploaded.body.product.images[0].id}`)
    .set('x-csrf-token', admin.token).send({ status: 'delivered', userId: 'attacker', stockCommitted: true });
  assert.equal(imageDelete.status, 200);
  assert.equal((await Product.findOne({ id: 'test-cup' })).images.length, 0);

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
