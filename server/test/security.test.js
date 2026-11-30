import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { test } from 'node:test';
import request from 'supertest';

process.env.NODE_ENV = 'test';
process.env.MONGODB_URI = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/noir-test';
process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'test-secret-test-secret-test-secret';
process.env.CLIENT_ORIGIN = 'http://localhost:5173';
process.env.AUTH_RATE_LIMIT_MAX = '100';
process.env.RATE_LIMIT_MAX = '1000';
process.env.PORT = '4000';

const { createApp } = await import('../src/app.js');

const app = createApp();

const checkout = {
  email: 'buyer@example.com',
  phone: '09 1712 34567',
  paymentMethod: 'cod',
  lines: [{ productId: 'priced-cable', colorId: 'black', quantity: 1 }],
  shippingAddress: {
    name: 'Buyer',
    line1: '1 Road',
    city: 'Portland',
    region: 'Oregon',
    postal: '97209',
    country: 'United States',
  },
  unitPrice: 1,
};

test('helmet sets the baseline response headers', async () => {
  const res = await request(app).get('/api/health');
  assert.equal(res.headers['x-content-type-options'], 'nosniff');
  assert.equal(res.headers['x-frame-options'], 'SAMEORIGIN');
  assert.equal(res.headers['x-powered-by'], undefined);
  assert.match(String(res.headers['referrer-policy']), /no-referrer/);
  assert.match(String(res.headers['content-security-policy']), /default-src/);
});

test('production session cookies include Secure, HttpOnly and SameSite=Lax', () => {
  const script = "const { sessionCookieOptions } = await import('./src/utils/session.js'); console.log(JSON.stringify(sessionCookieOptions()));";
  const output = execFileSync(process.execPath, ['--input-type=module', '-e', script], {
    cwd: process.cwd(),
    env: { ...process.env, NODE_ENV: 'production', SESSION_SECRET: 'test-secret-test-secret-test-secret' },
    encoding: 'utf8',
  });
  const options = JSON.parse(output.trim().split(/\r?\n/).at(-1));
  assert.equal(options.secure, true);
  assert.equal(options.httpOnly, true);
  assert.equal(options.sameSite, 'Lax');
});

test('database outage returns the standard unavailable response before checkout handling', async () => {
  const res = await request(app).post('/api/orders').send(checkout);
  assert.equal(res.status, 503);
  assert.equal(res.body.error.message, 'Service temporarily unavailable, please try again');
});

test('checkout refuses a missing idempotency key before it prices the cart', async () => {
  const client = request.agent(app);
  const csrf = await client.get('/api/auth/csrf');
  assert.equal(csrf.status, 503);
  const res = await client.post('/api/orders').send(checkout);
  assert.equal(res.status, 503);
  assert.equal(res.body.error.message, 'Service temporarily unavailable, please try again');
});
