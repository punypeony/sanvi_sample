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
const { Cart } = await import('../src/models/Cart.js');
const { Review } = await import('../src/models/Review.js');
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
  console.log(`TEST_DATABASE=${mongoose.connection.name}`);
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
      name: '<img src=x onerror=alert(1)>',
      email: '  New.Buyer@gmail.com  ',
      password: 'register-password-1',
      role: 'admin',
      isActive: false,
      canonicalEmail: 'attacker@gmail.com',
      passwordHash: 'attacker-controlled-hash',
      createdAt: '2000-01-01T00:00:00.000Z',
    });
  assert.equal(created.status, 201);
  assert.equal(created.body.role, 'customer');
  assert.equal(Object.hasOwn(created.body, 'passwordHash'), false);
  const stored = await User.findById(created.body.id).lean();
  assert.equal(stored.name, '<img src=x onerror=alert(1)>');
  assert.equal(stored.email, 'new.buyer@gmail.com');
  assert.equal(stored.canonicalEmail, 'newbuyer@gmail.com');
  assert.equal(stored.isActive, true);
  assert.notEqual(stored.passwordHash, 'attacker-controlled-hash');

  const profileBefore = stored.passwordHash;
  const profile = await session.client.patch('/api/account').set('x-csrf-token', session.token).send({
    name: 'Updated Buyer',
    addresses: [{ label: 'Home', line1: '1 Main', city: '<script>alert(1)</script>', region: 'Cebu', postal: '6000', country: 'Philippines', role: 'admin', userId: 'attacker' }],
    role: 'admin', isActive: false, canonicalEmail: 'other@gmail.com', passwordHash: 'attacker-controlled-hash',
  });
  assert.equal(profile.status, 200);
  const profileStored = await User.findById(created.body.id).lean();
  assert.equal(profileStored.role, 'customer');
  assert.equal(profileStored.isActive, true);
  assert.equal(profileStored.canonicalEmail, 'newbuyer@gmail.com');
  assert.equal(profileStored.passwordHash, profileBefore);
  assert.equal(profileStored.addresses[0].role, undefined);
  assert.equal(profileStored.addresses[0].userId, undefined);
  assert.equal(profileStored.addresses[0].city, '<script>alert(1)</script>');

  const cartSync = await session.client.put('/api/cart').set('x-csrf-token', session.token).send({
    lines: [{ productId: 'priced-cable', colorId: 'black', quantity: 2, price: 0, userId: 'attacker', stockCommitted: true }],
    userId: 'attacker', role: 'admin',
  });
  assert.equal(cartSync.status, 200);
  const storedCart = await Cart.findOne({ userId: created.body.id }).lean();
  assert.equal(storedCart.lines[0].price, undefined);
  assert.equal(storedCart.lines[0].userId, undefined);

  await Order.create({
    orderNumber: 'NOIR-REVIEW-OWNED', userId: created.body.id, email: 'newbuyer@gmail.com', phone: '',
    items: [{ productId: 'priced-cable', name: 'Priced cable', colorId: 'black', colorName: 'Black', unitPrice: 19, quantity: 1 }],
    shippingAddress: shippingAddress(), subtotal: 19, shipping: 12, total: 31, status: 'delivered', deliveredAt: new Date(),
    paymentMethod: 'cod', paymentStatus: 'pending', idempotencyKey: 'test:review:owned', stockCommitted: true, placeholder: false,
  });
  const review = await session.client.post('/api/products/priced-cable/reviews').set('x-csrf-token', session.token).send({
    rating: 5, text: '"><svg onload=alert(1)>', approved: true, status: 'approved', userId: 'attacker', createdAt: '2000-01-01T00:00:00.000Z',
  });
  assert.equal(review.status, 201);
  const storedReview = await Review.findOne({ id: review.body.id }).lean();
  assert.equal(String(storedReview.userId), created.body.id);
  assert.equal(storedReview.status, 'published');
  assert.equal(storedReview.verifiedPurchase, true);
  assert.equal(storedReview.text, '"><svg onload=alert(1)>');
  assert.equal(storedReview.approved, undefined);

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
  const literal = await request(app).get('/api/products?q=%2E%2A');
  assert.equal(literal.status, 200);
  assert.deepEqual(literal.body.products, []);
  const longSearch = await request(app).get(`/api/products?q=${'a'.repeat(81)}`);
  assert.equal(longSearch.status, 400);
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
      status: 'delivered', paymentStatus: 'paid', stockCommitted: false,
      userId: 'attacker', shipping: 0, total: 0, createdAt: '2000-01-01T00:00:00.000Z',
      lines: [{ productId: 'priced-cable', colorId: 'black', quantity: 1, unitPrice: 1 }],
      shippingAddress: { ...shippingAddress(), name: '"><svg onload=alert(1)>' },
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
  assert.equal(stored.shippingAddress.name, '"><svg onload=alert(1)>');
  assert.equal(stored.paidAt, null);
  assert.equal(stored.status, 'pending');
  assert.equal(stored.stockCommitted, true);
  assert.equal(stored.userId, undefined);
  assert.notEqual(stored.createdAt.toISOString(), '2000-01-01T00:00:00.000Z');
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
      shippingAddress: { ...shippingAddress(), name: '"><svg onload=alert(1)>' },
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
  const badAddress = await session.client.post('/api/orders').set('x-csrf-token', session.token)
    .set('idempotency-key', 'invalid-address-key')
    .send({ ...base, paymentMethod: 'cod', shippingAddress: { ...shippingAddress(), line1: '   ' } });
  assert.equal(badAddress.status, 422);
  const after = await Product.findOne({ id: 'priced-cable' });
  assert.equal(after.colorways[0].stockCount, before.colorways[0].stockCount);
  assert.equal(await Order.countDocuments({ email: 'guest.cod@example.com' }), 0);
});

test('checkout rejects unavailable products and bad idempotency keys, and merges duplicate lines to the cap', async () => {
  const session = await agent();
  const base = {
    email: 'input.audit@example.com', phone: '09171234567', paymentMethod: 'cod',
    shippingAddress: shippingAddress(),
  };
  const unavailable = [
    [{ productId: 'missing-product', colorId: 'black', quantity: 1 }],
    [{ productId: 'hidden-item', colorId: 'black', quantity: 1 }],
    [{ productId: 'priced-cable', colorId: 'not-a-color', quantity: 1 }],
  ];
  for (const [index, lines] of unavailable.entries()) {
    const response = await session.client.post('/api/orders').set('x-csrf-token', session.token)
      .set('idempotency-key', `unavailable-${index}-key`).send({ ...base, lines });
    assert.equal(response.status, 400);
  }

  for (const key of ['short', '-1', 'x'.repeat(81), 'x'.repeat(1000)]) {
    const response = await session.client.post('/api/orders').set('x-csrf-token', session.token)
      .set('idempotency-key', key).send({ ...base, lines: [{ productId: 'priced-cable', colorId: 'black', quantity: 1 }] });
    assert.equal(response.status, 400, key.length.toString());
    assert.equal(response.body.error.message, 'Missing idempotency key.');
  }

  const duplicated = await session.client.post('/api/orders').set('x-csrf-token', session.token)
    .set('idempotency-key', 'duplicate-lines-cap-key').send({
      ...base,
      lines: [
        { productId: 'priced-cable', colorId: 'black', quantity: 7 },
        { productId: 'priced-cable', colorId: 'black', quantity: 7 },
      ],
    });
  assert.equal(duplicated.status, 201);
  assert.equal(duplicated.body.items.length, 1);
  assert.equal(duplicated.body.items[0].quantity, 9);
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

test('guest order lookup requires both order number and matching email and is rate limited', async () => {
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

  const matching = await session.client
    .post('/api/orders/lookup')
    .set('x-csrf-token', session.token)
    .send({ orderNumber: placed.body.orderNumber, email: ' GUEST.ATTACH@gmail.com ' });
  assert.equal(matching.status, 200);
  assert.equal(matching.body.orderNumber, placed.body.orderNumber);

  const measure = async (call) => {
    const started = process.hrtime.bigint();
    const response = await call;
    return { response, ms: Number(process.hrtime.bigint() - started) / 1e6 };
  };
  const [mismatchResult, unknownResult] = await Promise.all([
    measure(session.client.post('/api/orders/lookup').set('x-csrf-token', session.token).set('x-forwarded-for', '203.0.113.40')
      .send({ orderNumber: placed.body.orderNumber, email: 'wrong.person@gmail.com' })),
    measure(session.client.post('/api/orders/lookup').set('x-csrf-token', session.token).set('x-forwarded-for', '203.0.113.41')
      .send({ orderNumber: 'NOIR-not-a-real-order', email: 'guest.attach@gmail.com' })),
  ]);
  const { response: mismatchCompare } = mismatchResult;
  const { response: unknownCompare } = unknownResult;
  assert.equal(mismatchCompare.status, 404);
  assert.deepEqual(mismatchCompare.body, unknownCompare.body);
  const comparableHeaders = (response) => Object.fromEntries(Object.entries(response.headers)
    .filter(([key]) => !['date', 'connection', 'content-length', 'transfer-encoding'].includes(key)));
  assert.deepEqual(comparableHeaders(mismatchCompare), comparableHeaders(unknownCompare));
  assert.ok(Math.abs(mismatchResult.ms - unknownResult.ms) < 250,
    `miss timing differed by ${Math.abs(mismatchResult.ms - unknownResult.ms).toFixed(1)} ms`);

  const mismatched = await session.client.post('/api/orders/lookup').set('x-csrf-token', session.token)
    .send({ orderNumber: placed.body.orderNumber, email: 'other@gmail.com' });
  const unknown = await session.client.post('/api/orders/lookup').set('x-csrf-token', session.token)
    .send({ orderNumber: 'NOIR-does-not-exist', email: 'guest.attach@gmail.com' });
  assert.equal(mismatched.status, 404);
  assert.deepEqual(mismatched.body, unknown.body);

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

  for (let attempt = 0; attempt < 5; attempt += 1) {
    const allowed = await session.client.post('/api/orders/lookup').set('x-csrf-token', session.token).set('x-forwarded-for', '203.0.113.11')
      .send({ orderNumber: `NOIR-missing-${attempt}`, email: 'nobody@gmail.com' });
    assert.equal(allowed.status, 404);
  }
  const limited = await session.client.post('/api/orders/lookup').set('x-csrf-token', session.token).set('x-forwarded-for', '203.0.113.11')
    .send({ orderNumber: 'NOIR-missing-final', email: 'nobody@gmail.com' });
  assert.equal(limited.status, 429);
  assert.deepEqual(limited.body, { error: { code: 'RATE_LIMITED', message: 'Too many requests' } });
  const otherIp = await session.client.post('/api/orders/lookup').set('x-csrf-token', session.token).set('x-forwarded-for', '203.0.113.12')
    .send({ orderNumber: 'NOIR-missing', email: 'nobody@gmail.com' });
  assert.equal(otherIp.status, 404);
});

test('wrong-email lookups for one order are throttled across distinct IPs', async () => {
  const session = await agent();
  const placed = await session.client.post('/api/orders').set('x-csrf-token', session.token)
    .set('idempotency-key', 'order-number-limit-key')
    .send({
      email: 'per-order-limit@gmail.com', phone: '09171234567', paymentMethod: 'cod',
      lines: [{ productId: 'priced-cable', colorId: 'black', quantity: 1 }], shippingAddress: shippingAddress(),
    });
  assert.equal(placed.status, 201);

  for (let attempt = 0; attempt < 3; attempt += 1) {
    const result = await session.client.post('/api/orders/lookup').set('x-csrf-token', session.token)
      .set('x-forwarded-for', `203.0.114.${attempt + 1}`)
      .send({ orderNumber: placed.body.orderNumber, email: `wrong${attempt}@gmail.com` });
    assert.equal(result.status, 404);
  }
  const throttled = await session.client.post('/api/orders/lookup').set('x-csrf-token', session.token)
    .set('x-forwarded-for', '203.0.114.4')
    .send({ orderNumber: placed.body.orderNumber, email: 'another.wrong@gmail.com' });
  assert.equal(throttled.status, 429);
  assert.deepEqual(throttled.body, { error: { code: 'RATE_LIMITED', message: 'Too many requests' } });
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

test('account order reads stay scoped to the signed-in user', async () => {
  async function register(name, email, password) {
    const session = await agent();
    const result = await session.client.post('/api/auth/register').set('x-csrf-token', session.token)
      .send({ name, email, password });
    assert.equal(result.status, 201);
    return session;
  }
  const userA = await register('Order Owner A', 'order.owner.a@gmail.com', 'owner-a-password-123');
  const userB = await register('Order Owner B', 'order.owner.b@gmail.com', 'owner-b-password-123');
  await Product.create({
    id: 'idor-order-product', slug: 'idor-order-product', name: 'IDOR order product', tagline: 'Order scope fixture.', price: 10,
    category: 'accessories', featured: false, flagship: false, active: true, placeholder: true, rating: 0, reviewCount: 0,
    colorways: [{ id: 'black', name: 'Black', price: 10, stockCount: 10, stock: 'in_stock' }],
  });
  const profileB = await userB.client.patch('/api/account').set('x-csrf-token', userB.token).send({
    name: 'Changed Owner B', userId: 'attacker', addresses: [{
      label: 'Home', line1: '22 Owner B Road', city: 'Cebu', region: 'Cebu', postal: '6000', country: 'Philippines',
    }],
  });
  assert.equal(profileB.status, 200);
  assert.equal((await userB.client.get('/api/auth/me')).body.name, 'Changed Owner B');
  const profileA = await userA.client.get('/api/auth/me');
  assert.equal(profileA.body.name, 'Order Owner A');
  assert.deepEqual(profileA.body.addresses, []);
  const body = (email) => ({
    email, phone: '09171234567', paymentMethod: 'cod',
    lines: [{ productId: 'idor-order-product', colorId: 'black', quantity: 1 }],
    shippingAddress: shippingAddress(),
  });
  const orderA = await userA.client.post('/api/orders').set('x-csrf-token', userA.token)
    .set('idempotency-key', 'idor-order-owner-a').send(body('order.owner.a@gmail.com'));
  const orderB = await userB.client.post('/api/orders').set('x-csrf-token', userB.token)
    .set('idempotency-key', 'idor-order-owner-b').send(body('order.owner.b@gmail.com'));
  assert.equal(orderA.status, 201);
  assert.equal(orderB.status, 201, JSON.stringify(orderB.body));
  await Order.updateOne({ orderNumber: orderA.body.orderNumber }, { $set: { status: 'delivered', deliveredAt: new Date() } });

  const reviewA = await userA.client.post('/api/products/idor-order-product/reviews').set('x-csrf-token', userA.token)
    .send({ rating: 5, text: 'Published verified review' });
  assert.equal(reviewA.status, 201);
  assert.equal((await userB.client.get('/api/products/idor-order-product/reviews')).body.reviews.length, 1);
  assert.equal((await userB.client.patch(`/api/admin/reviews/${reviewA.body.id}`).set('x-csrf-token', userB.token)
    .send({ status: 'hidden' })).status, 403);

  const listB = await userB.client.get('/api/account/orders');
  assert.deepEqual(listB.body.orders.map((order) => order.orderNumber), [orderB.body.orderNumber]);
  assert.equal((await userB.client.get(`/api/account/orders/${orderA.body.orderNumber}`)).status, 404);
  assert.equal((await userB.client.get(`/api/account/orders/${orderB.body.orderNumber}?userId=${orderA.body.userId || 'victim'}`)).status, 200);
  assert.equal((await userA.client.get(`/api/account/orders/${orderA.body.orderNumber}`)).status, 200);
  await Product.deleteOne({ id: 'idor-order-product' });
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
