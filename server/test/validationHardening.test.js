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
