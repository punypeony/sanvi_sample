import assert from 'node:assert/strict';
import express from 'express';
import { test } from 'node:test';
import request from 'supertest';

process.env.NODE_ENV = 'test';
process.env.MONGODB_URI = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/noir-test';
process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'test-secret-test-secret-test-secret';
process.env.CLIENT_ORIGIN = 'http://localhost:5173';
process.env.AUTH_RATE_LIMIT_MAX = '100';
process.env.RATE_LIMIT_MAX = '1000';

const { createApp } = await import('../src/app.js');
const { errorHandler } = await import('../src/middleware/error.js');
const { validate } = await import('../src/middleware/validate.js');
const { linesBody } = await import('../src/validators/cart.js');
const { registerSchema } = await import('../src/validators/auth.js');
const { createSchema: checkoutSchema } = await import('../src/validators/orders.js');
const { createUserSchema } = await import('../src/validators/users.js');
const { gmailEmailIssue } = await import('../src/utils/gmail.js');
const adminValidators = await import('../src/validators/admin.js');
const accountValidators = await import('../src/validators/account.js');
const reviewValidators = await import('../src/validators/reviews.js');
const userValidators = await import('../src/validators/users.js');

function validationProbe(schema) {
  const app = express();
  app.use(express.json({ limit: '32kb' }));
  app.post('/validate', validate(schema), (req, res) => res.json(req.validated));
  app.use(errorHandler);
  return app;
}

test('oversized cart arrays are rejected with the unchanged validation response shape', async () => {
  const app = validationProbe(linesBody);
  const lines = Array.from({ length: 31 }, () => ({ productId: 'headphones', colorId: 'black', quantity: 1 }));
  const res = await request(app).post('/validate').send({ lines });

  assert.equal(res.status, 400);
  assert.deepEqual(res.body, {
    error: {
      code: 'VALIDATION_ERROR',
      message: 'Invalid request',
      fields: {
        formErrors: [],
        fieldErrors: { body: ['Array must contain at most 30 element(s)'] },
      },
    },
  });
});

test('oversized strings are rejected quickly with the unchanged validation response shape', async () => {
  const app = validationProbe(registerSchema);
  const res = await request(app).post('/validate').send({
    name: 'a'.repeat(121),
    email: 'customer@gmail.com',
    password: 'valid-password-123',
  });

  assert.equal(res.status, 400);
  assert.deepEqual(res.body, {
    error: {
      code: 'VALIDATION_ERROR',
      message: 'Invalid request',
      fields: {
        formErrors: [],
        fieldErrors: { body: ['String must contain at most 120 character(s)'] },
      },
    },
  });
});

test('oversized JSON request bodies return a bounded standard error response', async () => {
  const app = createApp();
  const res = await request(app)
    .post('/api/auth/register')
    .set('content-type', 'application/json')
    .send(JSON.stringify({ name: 'a'.repeat(33 * 1024) }));

  assert.equal(res.status, 413);
  assert.deepEqual(res.body, {
    error: { code: 'PAYLOAD_TOO_LARGE', message: 'Request body too large' },
  });
});

test('Zod upgrade preserves Gmail, password, phone, quantity, and email normalization rules', () => {
  const registration = (email, password) => registerSchema.safeParse({
    body: { name: 'QA Buyer', email, password }, query: {}, params: {},
  });
  const accepted = registration('  Buyer.Name+qa@gmail.com  ', 'a'.repeat(12));
  assert.equal(accepted.success, true);
  assert.equal(accepted.data.body.email, 'buyer.name+qa@gmail.com');
  assert.equal(registration('buyer@example.com', 'a'.repeat(12)).success, false);
  assert.equal(registration('buyer.name@gmail.com', 'a'.repeat(11)).success, false);

  const checkout = (quantity, phone = '09 1712 34567') => checkoutSchema.safeParse({
    body: {
      email: 'buyer@example.com', phone, paymentMethod: 'cod',
      lines: [{ productId: 'headphones', colorId: 'black', quantity }],
      shippingAddress: { name: 'Buyer', line1: '1 Road', city: 'Cebu', region: 'Cebu', postal: '6000', country: 'Philippines' },
    },
    query: {}, params: {},
  });
  assert.equal(checkout(1).success, true);
  assert.equal(checkout(9).success, true);
  assert.equal(checkout(10).success, false);
  assert.equal(checkout(1, '5551234').success, false);
});

test('Gmail-only rules cover Unicode, dot and plus-tag variants on admin create and edit', () => {
  const makeCreate = (email) => createUserSchema.safeParse({
    body: { name: 'Validation Buyer', email, role: 'customer', password: 'long-enough-password' }, params: {}, query: {},
  });
  const valid = ['abcdef@gmail.com', `${'a'.repeat(30)}@gmail.com`, 'abc.def+shop-test@gmail.com', '  ABCDEF+Tag.Name@gmail.com  '];
  const invalid = [
    'abcde@gmail.com', `${'a'.repeat(31)}@gmail.com`, '.abcdef@gmail.com', 'abcdef.@gmail.com',
    'abc..def@gmail.com', 'abcdef+@gmail.com', 'abcdef+one+two@gmail.com', 'abcdef@googlemail.com',
    'аbcdef@gmail.com', 'ıbcdef@gmail.com', 'ａｂｃｄｅｆ@gmail.com', `${'a'.repeat(10000)}@gmail.com`,
  ];

  for (const value of valid) {
    assert.equal(makeCreate(value).success, true, `create ${value}`);
    assert.equal(gmailEmailIssue(value), '', `update ${value}`);
  }
  for (const value of invalid) {
    assert.equal(makeCreate(value).success, false, `create ${value.slice(0, 40)}`);
    assert.notEqual(gmailEmailIssue(value), '', `update ${value.slice(0, 40)}`);
  }
});

test('checkout rejects malformed quantity types and oversized order line arrays', () => {
  const parseLines = (lines) => checkoutSchema.safeParse({
    body: {
      email: 'buyer@example.com', phone: '09171234567', paymentMethod: 'cod', lines,
      shippingAddress: { name: 'Buyer', line1: '1 Road', city: 'Cebu', region: 'Cebu', postal: '6000', country: 'Philippines' },
    },
    query: {}, params: {},
  });
  for (const quantity of [0, -1, 1.5, 10, 999999999, '3', null, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.equal(parseLines([{ productId: 'headphones', colorId: 'black', quantity }]).success, false, `${quantity}`);
  }
  assert.equal(parseLines([{ productId: 'headphones', colorId: 'black', quantity: 1 }]).success, true);
  assert.equal(parseLines(Array.from({ length: 1000 }, () => ({ productId: 'headphones', colorId: 'black', quantity: 1 }))).success, false);
});

test('generated mass-assignment matrix drops or rejects extra fields on mutation schemas', () => {
  const version = '2026-11-30T00:00:00.000Z';
  const address = { label: 'Home', line1: '1 Road', city: 'Cebu', region: 'Cebu', postal: '6000', country: 'Philippines' };
  const product = {
    id: 'matrix-product', slug: 'matrix-product', name: 'Matrix product', tagline: 'Validator fixture.', price: 10,
    category: 'accessories', featured: false, flagship: false, active: true, features: [],
    colorways: [{ id: 'black', name: 'Black', price: 10, stockCount: 1 }],
  };
  const mutations = [
    ['account profile', accountValidators.profileSchema, { body: { name: 'Buyer', addresses: [address] }, params: {}, query: {} }, ['name', 'addresses']],
    ['cart sync', linesBody, { body: { lines: [{ productId: 'matrix-product', colorId: 'black', quantity: 1 }] }, params: {}, query: {} }, ['lines']],
    ['review submit', reviewValidators.createSchema, { body: { rating: 5, text: 'Good.' }, params: { slug: 'matrix-product' }, query: {} }, ['rating', 'text', 'productId']],
    ['order create', checkoutSchema, { body: { email: 'buyer@example.com', phone: '09171234567', paymentMethod: 'cod', lines: [{ productId: 'matrix-product', colorId: 'black', quantity: 1 }], shippingAddress: { name: 'Buyer', line1: '1 Road', city: 'Cebu', region: 'Cebu', postal: '6000', country: 'Philippines' } }, params: {}, query: {} }, ['email', 'phone', 'paymentMethod', 'lines', 'shippingAddress']],
    ['product create', adminValidators.createProductSchema, { body: product, params: {}, query: {} }, Object.keys(product)],
    ['product update', adminValidators.updateProductSchema, { body: product, params: { id: product.id }, query: {} }, Object.keys(product)],
    ['order status', adminValidators.orderStatusSchema, { body: { status: 'confirmed' }, params: { orderNumber: 'NOIR-1234' }, query: {} }, ['status']],
    ['order payment', adminValidators.markPaidSchema, { body: {}, params: { orderNumber: 'NOIR-1234' }, query: {} }, []],
    ['order note', adminValidators.orderNoteSchema, { body: { text: 'Note' }, params: { orderNumber: 'NOIR-1234' }, query: {} }, ['text']],
    ['admin user create', userValidators.createUserSchema, { body: { name: 'Buyer', email: 'buyer@gmail.com', role: 'customer', password: 'long-enough-password' }, params: {}, query: {} }, ['name', 'email', 'role', 'password', 'generate', 'phone']],
    ['admin user update', userValidators.updateUserSchema, { body: { name: 'Buyer', email: 'buyer@gmail.com', phone: '', role: 'customer', isActive: true, expectedUpdatedAt: version }, params: { id: '0123456789abcdef01234567' }, query: {} }, ['name', 'email', 'phone', 'role', 'isActive', 'expectedUpdatedAt']],
    ['admin password reset', userValidators.resetUserPasswordSchema, { body: { expectedUpdatedAt: version }, params: { id: '0123456789abcdef01234567' }, query: {} }, ['expectedUpdatedAt']],
    ['admin user delete', userValidators.deleteUserSchema, { body: { email: 'buyer@gmail.com', expectedUpdatedAt: version }, params: { id: '0123456789abcdef01234567' }, query: {} }, ['email', 'expectedUpdatedAt']],
    ['review moderation', reviewValidators.moderateSchema, { body: { status: 'hidden' }, params: { id: 'review-1' }, query: {} }, ['status']],
  ];
  const fields = ['role', 'isActive', 'canonicalEmail', 'passwordHash', 'paymentStatus', 'status', 'stockCommitted', 'userId', 'price', 'rating', 'approved', 'verifiedPurchase', 'legacy', 'createdAt'];
  let tested = 0;
  for (const [route, schema, template, allowed] of mutations) {
    for (const field of fields) {
      if (allowed.includes(field)) continue;
      const candidate = structuredClone(template);
      candidate.body[field] = `ATTACK-${field}`;
      const parsed = schema.safeParse(candidate);
      if (!parsed.success) {
        tested += 1;
        continue;
      }
      assert.equal(Object.hasOwn(parsed.data.body, field), false, `${route} accepted ${field}`);
      tested += 1;
    }
  }
  assert.ok(tested >= 100, `generated ${tested} route/field combinations`);
});
