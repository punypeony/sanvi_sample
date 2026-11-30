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
const { connectDb, disconnectDb, startDbMonitor, stopDbMonitor } = await import('../src/db.js');
const { Order } = await import('../src/models/Order.js');
const { Product } = await import('../src/models/Product.js');
const { User } = await import('../src/models/User.js');
const { hashPassword } = await import('../src/utils/password.js');

const app = createApp();

function shippingAddress() {
  return {
    name: 'Guest Buyer',
    line1: '1 Main Street',
    city: 'Portland',
    region: 'Oregon',
    postal: '97209',
    country: 'United States',
  };
}

async function agent() {
  const client = request.agent(app);
  const csrf = await client.get('/api/auth/csrf');
  return { client, token: csrf.body.token };
}

async function signIn(email, password) {
  const session = await agent();
  const res = await session.client
    .post('/api/auth/login')
    .set('x-csrf-token', session.token)
    .send({ email, password });
  return { ...session, res };
}

before(async () => {
  await connectDb();
  assert.equal(mongoose.connection.name, 'noir-test');
  await mongoose.connection.dropDatabase();
  await User.create({
    email: 'customer@example.com',
    name: 'Casey Customer',
    role: 'customer',
    passwordHash: await hashPassword('customer-password-test'),
    isActive: true,
    placeholder: true,
  });
  await Product.create({
    id: 'priced-cable',
    slug: 'priced-cable',
    name: 'Priced cable',
    tagline: 'A stand-in cable.',
    price: 19,
    category: 'accessories',
    featured: false,
    flagship: false,
    active: true,
    placeholder: true,
    rating: 0,
    reviewCount: 0,
    colorways: [{ id: 'black', name: 'Black', price: 19, stockCount: 30, stock: 'in_stock' }],
  });
  await Product.create({
    id: 'race-item',
    slug: 'race-item',
    name: 'Race item',
    tagline: 'One left.',
    price: 10,
    category: 'parts',
    featured: false,
    flagship: false,
    active: true,
    placeholder: true,
    rating: 0,
    reviewCount: 0,
    colorways: [{ id: 'black', name: 'Black', price: 10, stockCount: 1, stock: 'in_stock' }],
  });
  await Product.create({
    id: 'hidden-item',
    slug: 'hidden-item',
    name: 'Hidden item',
    tagline: 'Archived.',
    price: 10,
    category: 'parts',
    featured: false,
    flagship: false,
    active: false,
    placeholder: true,
    rating: 0,
    reviewCount: 0,
    colorways: [{ id: 'black', name: 'Black', price: 10, stockCount: 4, stock: 'in_stock' }],
  });
});

after(async () => {
  await mongoose.connection.dropDatabase();
  await stopDbMonitor();
});

test('register requires Gmail, canonicalizes uniqueness, and login stays generic', async () => {
  const session = await agent();
  const created = await session.client
    .post('/api/auth/register')
    .set('x-csrf-token', session.token)
    .send({
      name: 'New Buyer',
      email: '  New.Buyer@gmail.com  ',
      password: 'register-password-1',
      role: 'admin',
    });
  assert.equal(created.status, 201);
  assert.equal(created.body.role, 'customer');
  assert.equal(Object.hasOwn(created.body, 'passwordHash'), false);
  const stored = await User.findById(created.body.id).lean();
  assert.equal(stored.email, 'new.buyer@gmail.com');
  assert.equal(stored.canonicalEmail, 'newbuyer@gmail.com');

  const collision = await session.client
    .post('/api/auth/register')
    .set('x-csrf-token', session.token)
    .send({ name: 'Collision', email: 'newbuyer+shop@gmail.com', password: 'register-password-2' });
  assert.equal(collision.status, 409);
  assert.equal(collision.body.error.message, 'An account with this Gmail already exists');

  const nonGmail = await session.client
    .post('/api/auth/register')
    .set('x-csrf-token', session.token)
    .send({ name: 'Not Gmail', email: 'buyer@example.com', password: 'register-password-3' });
  assert.equal(nonGmail.status, 400);

  for (const malformed of ['buyer+@gmail.com', '.newbuyer@gmail.com', 'new..buyer@gmail.com', 'newbuyer@googlemail.com', 'newbüy er@gmail.com']) {
    const rejected = await session.client
      .post('/api/auth/register')
      .set('x-csrf-token', session.token)
      .send({ name: 'Bad Address', email: malformed, password: 'register-password-4' });
    assert.equal(rejected.status, 400, malformed);
  }

  const unknown = await signIn('nobody@example.com', 'not-the-password');
  const wrong = await signIn('new.buyer@gmail.com', 'not-the-password');
  assert.equal(unknown.res.status, 401);
  assert.equal(wrong.res.status, 401);
  assert.deepEqual(unknown.res.body.error, wrong.res.body.error);
});

test('forgot password uses one message, and the link is only logged', async () => {
  const notes = [];
  const original = console.info;
  console.info = (message) => notes.push(String(message));
  try {
    const unknown = await agent();
    const hidden = await unknown.client
      .post('/api/auth/forgot')
      .set('x-csrf-token', unknown.token)
      .send({ email: 'nobody@example.com' });
    const known = await agent();
    const shown = await known.client
      .post('/api/auth/forgot')
      .set('x-csrf-token', known.token)
      .send({ email: 'customer@example.com' });
    assert.equal(hidden.status, 200);
    assert.equal(shown.status, 200);
    assert.equal(hidden.body.message, shown.body.message);
    assert.equal(JSON.stringify(hidden.body).includes('token'), false);
    assert.equal(notes.length, 1);
    assert.equal(notes[0].includes('customer@example.com'), false);
    const token = notes[0].split('token=')[1];
    assert.ok(token);

    const reset = await agent();
    const changed = await reset.client
      .post('/api/auth/reset')
      .set('x-csrf-token', reset.token)
      .send({ token, password: 'reset-password-12' });
    assert.equal(changed.status, 200);
    const oldPassword = await signIn('customer@example.com', 'customer-password-test');
    const newPassword = await signIn('customer@example.com', 'reset-password-12');
    assert.equal(oldPassword.res.status, 401);
    assert.equal(newPassword.res.status, 200);
  } finally {
    console.info = original;
  }
});

test('password reset token is consumed atomically by only one parallel request', async () => {
  const existingSession = await signIn('customer@example.com', 'reset-password-12');
  assert.equal(existingSession.res.status, 200);
  const notes = [];
  const original = console.info;
  console.info = (message) => notes.push(String(message));
  try {
    const forgot = await agent();
    await forgot.client.post('/api/auth/forgot').set('x-csrf-token', forgot.token).send({ email: 'customer@example.com' });
    const token = notes.at(-1).split('token=')[1];
    const a = await agent(); const b = await agent();
    const reset = (session, password) => session.client.post('/api/auth/reset').set('x-csrf-token', session.token).send({ token, password });
    const results = await Promise.all([reset(a, 'parallel-reset-password-1'), reset(b, 'parallel-reset-password-2')]);
    assert.deepEqual(results.map((result) => result.status).sort(), [200, 400]);
    assert.equal(results.find((result) => result.status === 400).body.error.message, 'That reset link is invalid or expired.');
    assert.equal((await existingSession.client.get('/api/auth/me')).status, 401);
  } finally { console.info = original; }
});

test('production password reset logging excludes email, token and URL', async () => {
  const notes = [];
  const original = console.info;
  const oldEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production'; console.info = (message) => notes.push(String(message));
  try {
    const session = await agent();
    await session.client.post('/api/auth/forgot').set('x-csrf-token', session.token).send({ email: 'customer@example.com' });
    assert.deepEqual(notes, ['[email] password reset requested']);
    assert.doesNotMatch(notes.join(' '), /customer|token=|http/i);
  } finally { console.info = original; process.env.NODE_ENV = oldEnv; }
});

test('the shop list hides archived products and can filter', async () => {
  const all = await request(app).get('/api/products');
  assert.equal(all.status, 200);
  const ids = all.body.products.map((item) => item.id);
  assert.ok(ids.includes('priced-cable'));
  assert.equal(ids.includes('hidden-item'), false);
  const filtered = await request(app).get('/api/products?category=accessories&max=50');
  assert.deepEqual(filtered.body.products.map((item) => item.id), ['priced-cable']);
});

test('COD ignores client prices and stores only the normalized method and phone', async () => {
  const session = await agent();
  const before = await Product.findOne({ id: 'priced-cable' });
  const res = await session.client
    .post('/api/orders')
    .set('x-csrf-token', session.token)
    .set('idempotency-key', 'price-tamper-key')
    .send({
      email: 'guest.price@example.com',
      phone: '09 1712 34567',
      paymentMethod: 'cod',
      legacyPaymentInput: 'must-not-persist',
      lines: [{ productId: 'priced-cable', colorId: 'black', quantity: 1, unitPrice: 1 }],
      shippingAddress: shippingAddress(),
    });
  assert.equal(res.status, 201);
  assert.equal(res.body.items[0].unitPrice, 19);
  assert.equal(res.body.subtotal, 19);
  assert.equal(res.body.shipping, 12);
  assert.equal(res.body.total, 31);
  const stored = await Order.findOne({ orderNumber: res.body.orderNumber });
  assert.equal(stored.phone, '+639171234567');
  assert.equal(stored.paymentMethod, 'cod');
  assert.equal(stored.paymentStatus, 'pending');
  assert.equal(stored.paidAt, null);
  assert.equal(stored.schema.path('payment'), undefined);
  assert.equal(JSON.stringify(stored.toObject()).includes('must-not-persist'), false);
  const after = await Product.findOne({ id: 'priced-cable' });
  assert.equal(after.colorways[0].stockCount, before.colorways[0].stockCount - 1);

  const again = await session.client
    .post('/api/orders')
    .set('x-csrf-token', session.token)
    .set('idempotency-key', 'price-tamper-key')
    .send({
      email: 'guest.price@example.com',
      phone: '09171234567',
      paymentMethod: 'cod',
      lines: [{ productId: 'priced-cable', colorId: 'black', quantity: 1 }],
      shippingAddress: shippingAddress(),
    });
  assert.equal(again.status, 200);
  assert.equal(again.body.orderNumber, res.body.orderNumber);
  const finalCount = await Product.findOne({ id: 'priced-cable' });
  assert.equal(finalCount.colorways[0].stockCount, after.colorways[0].stockCount);
});

test('COD rejects tampered methods and invalid Philippine phone numbers', async () => {
  const session = await agent();
  const before = await Product.findOne({ id: 'priced-cable' });
  const base = {
    email: 'guest.cod@example.com',
    phone: '+639171234567',
    paymentMethod: 'card',
    lines: [{ productId: 'priced-cable', colorId: 'black', quantity: 1 }],
    shippingAddress: shippingAddress(),
  };
  const tampered = await session.client
    .post('/api/orders')
    .set('x-csrf-token', session.token)
    .set('idempotency-key', 'tamper-method-key')
    .send(base);
  assert.equal(tampered.status, 422);
  const badPhone = await session.client
    .post('/api/orders')
    .set('x-csrf-token', session.token)
    .set('idempotency-key', 'invalid-phone-key')
    .send({ ...base, paymentMethod: 'cod', phone: '5551234' });
  assert.equal(badPhone.status, 422);
  const after = await Product.findOne({ id: 'priced-cable' });
  assert.equal(after.colorways[0].stockCount, before.colorways[0].stockCount);
  assert.equal(await Order.countDocuments({ email: 'guest.cod@example.com' }), 0);
});

test('two orders cannot take the last item', async () => {
  const first = await agent();
  const second = await agent();
  const body = {
    phone: '09171234567',
    paymentMethod: 'cod',
    lines: [{ productId: 'race-item', colorId: 'black', quantity: 1 }],
    shippingAddress: shippingAddress(),
  };
  const [one, two] = await Promise.all([
    first.client.post('/api/orders').set('x-csrf-token', first.token).set('idempotency-key', 'race-key-one').send({ ...body, email: 'race.one@example.com' }),
    second.client.post('/api/orders').set('x-csrf-token', second.token).set('idempotency-key', 'race-key-two').send({ ...body, email: 'race.two@example.com' }),
  ]);
  const statuses = [one.status, two.status].sort();
  assert.deepEqual(statuses, [201, 409]);
  const product = await Product.findOne({ id: 'race-item' });
  assert.equal(product.colorways[0].stockCount, 0);
  assert.equal(product.colorways[0].stock, 'out_of_stock');
  assert.equal(await Order.countDocuments({ 'items.productId': 'race-item' }), 1);
});

test('same idempotency key rejects different order bodies and replays identical body', async () => {
  const session = await agent();
  const body = { email: 'fingerprint@example.com', phone: '09171234567', paymentMethod: 'cod', lines: [{ productId: 'priced-cable', colorId: 'black', quantity: 1 }], shippingAddress: shippingAddress() };
  const first = await session.client.post('/api/orders').set('x-csrf-token', session.token).set('idempotency-key', 'fingerprint-key').send(body);
  assert.equal(first.status, 201);
  const changed = await session.client.post('/api/orders').set('x-csrf-token', session.token).set('idempotency-key', 'fingerprint-key').send({ ...body, lines: [{ ...body.lines[0], quantity: 2 }] });
  assert.equal(changed.status, 409); assert.match(changed.body.error.message, /different order/);
  const replay = await session.client.post('/api/orders').set('x-csrf-token', session.token).set('idempotency-key', 'fingerprint-key').send(body);
  assert.equal(replay.status, 200); assert.equal(replay.body.orderNumber, first.body.orderNumber);
});

test('concurrent identical retry for the last item returns one order and decrements stock once', async () => {
  await Product.updateOne({ id: 'race-item' }, { $set: { 'colorways.0.stockCount': 1, 'colorways.0.stock': 'in_stock' } });
  const first = await agent(); const second = await agent();
  const body = { email: 'retry@example.com', phone: '09171234567', paymentMethod: 'cod', lines: [{ productId: 'race-item', colorId: 'black', quantity: 1 }], shippingAddress: shippingAddress() };
  const [a, b] = await Promise.all([first.client.post('/api/orders').set('x-csrf-token', first.token).set('idempotency-key', 'same-last-unit').send(body), second.client.post('/api/orders').set('x-csrf-token', second.token).set('idempotency-key', 'same-last-unit').send(body)]);
  assert.deepEqual([a.status, b.status].sort(), [200, 201]); assert.equal(a.body.orderNumber, b.body.orderNumber);
  assert.equal(await Order.countDocuments({ idempotencyKey: 'same-last-unit' }), 1);
  assert.equal((await Product.findOne({ id: 'race-item' })).colorways[0].stockCount, 0);
});

test('money uses integer cents at fractional price and shipping threshold edges', async () => {
  const product = await Product.findOne({ id: 'priced-cable' }); const original = product.colorways[0].price;
  const session = await agent();
  const make = async (key, price, quantity) => {
    product.colorways[0].price = price; await product.save();
    return session.client.post('/api/orders').set('x-csrf-token', session.token).set('idempotency-key', key).send({ email: `${key}@example.com`, phone: '09171234567', paymentMethod: 'cod', lines: [{ productId: 'priced-cable', colorId: 'black', quantity }], shippingAddress: shippingAddress() });
  };
  const cents = await make('cents-three', 0.29, 3); assert.equal(cents.body.subtotal, 0.87); assert.equal(cents.body.total, 12.87);
  const exact = await make('threshold-exact', 50, 1); assert.equal(exact.body.shipping, 0);
  const below = await make('threshold-below', 49.99, 1); assert.equal(below.body.shipping, 12); assert.equal(below.body.total, 61.99);
  const many = await make('large-quantity', 0.29, 9); assert.equal(many.body.subtotal, 2.61);
  product.colorways[0].price = original; await product.save();
});

test('guest checkout remains available, but guest order lookup and attachment are removed', async () => {
  const session = await agent();
  const placed = await session.client
    .post('/api/orders')
    .set('x-csrf-token', session.token)
    .set('idempotency-key', 'guest-attach-key')
    .send({
      email: 'guest.attach@gmail.com',
      phone: '09171234567',
      paymentMethod: 'cod',
      lines: [{ productId: 'priced-cable', colorId: 'black', quantity: 3 }],
      shippingAddress: shippingAddress(),
    });
  assert.equal(placed.status, 201);
  assert.equal(placed.body.shipping, 0);
  assert.equal(placed.body.total, 57);

  const lookup = await session.client
    .post('/api/orders/lookup')
    .set('x-csrf-token', session.token)
    .send({ orderNumber: placed.body.orderNumber, email: 'guest.attach@gmail.com' });
  assert.equal(lookup.status, 404);

  const registered = await session.client
    .post('/api/auth/register')
    .set('x-csrf-token', session.token)
    .send({ name: 'Guest Attach', email: 'guest.attach@gmail.com', password: 'attach-password-1' });
  assert.equal(registered.status, 201);
  const attached = await session.client
    .post('/api/account/orders/attach')
    .set('x-csrf-token', session.token)
    .send({});
  assert.equal(attached.status, 404);
  const list = await session.client.get('/api/account/orders');
  assert.equal(list.body.orders.length, 0);
});

test('each signed-in account reads and writes only its own cart', async () => {
  const first = await agent();
  const firstRegistration = await first.client
    .post('/api/auth/register')
    .set('x-csrf-token', first.token)
    .send({ name: 'Cart Owner One', email: 'cart.owner.one@gmail.com', password: 'cart-owner-password-1' });
  assert.equal(firstRegistration.status, 201);
  const firstMerge = await first.client
    .post('/api/cart/merge')
    .set('x-csrf-token', first.token)
    .send({ lines: [{ productId: 'priced-cable', colorId: 'black', quantity: 2 }] });
  assert.equal(firstMerge.body.lines[0].quantity, 2);

  const second = await agent();
  const secondRegistration = await second.client
    .post('/api/auth/register')
    .set('x-csrf-token', second.token)
    .send({ name: 'Cart Owner Two', email: 'cart.owner.two@gmail.com', password: 'cart-owner-password-2' });
  assert.equal(secondRegistration.status, 201);
  const secondCart = await second.client.get('/api/cart');
  assert.deepEqual(secondCart.body.lines, []);

  const firstCart = await first.client.get('/api/cart');
  assert.deepEqual(firstCart.body.lines, [{ productId: 'priced-cable', colorId: 'black', quantity: 2 }]);
});

test('database monitor reconnects automatically after a connection drop', async () => {
  await startDbMonitor();
  await disconnectDb();
  const deadline = Date.now() + 8000;
  while (mongoose.connection.readyState !== 1 && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(mongoose.connection.readyState, 1);
  const health = await request(app).get('/api/health');
  assert.equal(health.status, 200);
  assert.deepEqual(health.body, { ok: true, db: 'connected' });
});
