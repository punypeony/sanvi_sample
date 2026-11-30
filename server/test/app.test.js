import assert from 'node:assert/strict';
import express from 'express';
import { before, test } from 'node:test';
import request from 'supertest';
import { z } from 'zod';

process.env.NODE_ENV = 'test';
process.env.MONGODB_URI = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/noir-test';
process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'test-secret-test-secret-test-secret';
process.env.CLIENT_ORIGIN = 'http://localhost:5173';
process.env.AUTH_RATE_LIMIT_MAX = '2';
process.env.RATE_LIMIT_MAX = '1000';
process.env.PORT = '4000';

const { createApp } = await import('../src/app.js');
const { errorHandler } = await import('../src/middleware/error.js');
const { validate } = await import('../src/middleware/validate.js');
const { requestPath } = await import('../src/middleware/requestLog.js');

const app = createApp();

before(() => {
  process.env.NODE_ENV = 'test';
});

test('GET /api/health reports the database', async () => {
  const res = await request(app).get('/api/health');
  assert.equal(res.status, 503);
  assert.deepEqual(res.body, { db: 'down' });
  assert.equal(res.body.stack, undefined);
  assert.equal(res.headers['x-powered-by'], undefined);
});

test('database outage returns standard 503 for API routes', async () => {
  const unavailable = await request(app).get('/api/products');
  assert.equal(unavailable.status, 503);
  assert.deepEqual(unavailable.body, { error: { code: 'SERVICE_UNAVAILABLE', message: 'Service temporarily unavailable, please try again' } });
});

test('request log path strips query strings', () => {
  const path = requestPath({ originalUrl: '/api/auth/reset?token=secret&email=user%40gmail.com', url: '/fallback?cookie=secret' });
  assert.equal(path, '/api/auth/reset');
  assert.doesNotMatch(path, /secret|gmail|cookie|token/i);
});

test('a foreign origin is not allowed', async () => {
  const res = await request(app).get('/api/health').set('Origin', 'http://evil.example');
  assert.equal(res.headers['access-control-allow-origin'], undefined);
});

test('the shop origin is allowed', async () => {
  const res = await request(app).get('/api/health').set('Origin', 'http://localhost:5173');
  assert.equal(res.headers['access-control-allow-origin'], 'http://localhost:5173');
});

test('query operators are rejected', async () => {
  const res = await request(app).get('/api/health').query({ price: { $gt: '1' } });
  assert.equal(res.status, 400);
  assert.equal(res.body.error.message, 'Invalid request field');

  for (const url of [
    '/api/health?email[$gt]=',
    '/api/health?filter[$where]=this.password',
    '/api/health?filter[$regex]=.*',
  ]) {
    const nested = await request(app).get(url);
    assert.equal(nested.status, 400, url);
    assert.deepEqual(nested.body.error, { code: 'VALIDATION_ERROR', message: 'Invalid request field' });
  }
});

test('nested NoSQL operators are rejected before auth, lookup, search and admin filters', async () => {
  const cases = [
    ['POST', '/api/auth/login', { email: { $ne: null }, password: 'irrelevant' }],
    ['POST', '/api/auth/register', { name: 'Buyer', email: { $regex: '.*' }, password: 'long-enough-password' }],
    ['POST', '/api/auth/forgot', { email: { $where: 'this.password' } }],
    ['POST', '/api/auth/reset', { token: { $ne: null }, password: 'long-enough-password' }],
    ['POST', '/api/orders/lookup', { orderNumber: 'NOIR-1', email: { $gt: '' } }],
    ['GET', '/api/products?filter[$where]=this.secret', null],
    ['GET', '/api/products?q[$regex]=.*', null],
    ['GET', '/api/admin/users?filter[$regex]=.*', null],
    ['GET', '/api/admin/orders?filter[$where]=this.secret', null],
  ];
  for (const [method, path, body] of cases) {
    let call = request(app)[method.toLowerCase()](path);
    if (body) call = call.send(body);
    const response = await call;
    assert.equal(response.status, 400, `${method} ${path}`);
    assert.equal(response.body.error.message, 'Invalid request field');
  }
});

test('unknown routes are JSON', async () => {
  const res = await request(app).get('/missing');
  assert.equal(res.status, 404);
  assert.deepEqual(res.body, { error: { code: 'NOT_FOUND', message: 'Not found' } });
});

test('auth routes use the stricter limit', async () => {
  const first = await request(app).post('/api/auth/login');
  const second = await request(app).post('/api/auth/login');
  const third = await request(app).post('/api/auth/login');
  assert.equal(first.status, 503);
  assert.equal(second.status, 503);
  assert.equal(third.status, 429);
  assert.equal(third.body.error.message, 'Too many requests');
  assert.equal((await request(app).post('/api/auth/login').set('x-forwarded-for', '203.0.113.19')).status, 503);
});

test('register, forgot and reset share the strict auth limit and return a generic limit body', async () => {
  const routes = [
    ['/api/auth/register', { name: 'Buyer', email: 'buyer@gmail.com', password: 'long-enough-password' }],
    ['/api/auth/forgot', { email: 'buyer@example.com' }],
    ['/api/auth/reset', { token: 'a'.repeat(24), password: 'long-enough-password' }],
  ];
  for (const [index, [path, body]] of routes.entries()) {
    const ip = `203.0.113.${20 + index}`;
    const first = await request(app).post(path).set('x-forwarded-for', ip).send(body);
    const second = await request(app).post(path).set('x-forwarded-for', ip).send(body);
    const limited = await request(app).post(path).set('x-forwarded-for', ip).send(body);
    assert.equal(first.status, 503);
    assert.equal(second.status, 503);
    assert.equal(limited.status, 429);
    assert.deepEqual(limited.body, { error: { code: 'RATE_LIMITED', message: 'Too many requests' } });
  }
});

test('zod rejects an invalid body', async () => {
  const probe = express();
  probe.use(express.json());
  probe.post(
    '/echo',
    validate(z.object({ body: z.object({ name: z.string().min(1) }), query: z.object({}).optional(), params: z.object({}).optional() })),
    (req, res) => res.json(req.validated.body),
  );
  probe.use(errorHandler);

  const bad = await request(probe).post('/echo').send({ name: '' });
  assert.equal(bad.status, 400);
  assert.equal(bad.body.error.message, 'Invalid request');
  assert.deepEqual(bad.body.error.fields, {
    formErrors: [],
    fieldErrors: { body: ['String must contain at least 1 character(s)'] },
  });

  const good = await request(probe).post('/echo').send({ name: 'Noir' });
  assert.equal(good.status, 200);
  assert.deepEqual(good.body, { name: 'Noir' });
});

test('production errors omit the stack', () => {
  process.env.NODE_ENV = 'production';
  const sent = {};
  const res = {
    headersSent: false,
    status(code) {
      sent.status = code;
      return this;
    },
    json(body) {
      sent.body = body;
    },
  };
  errorHandler(new Error('boom'), {}, res, () => {});
  process.env.NODE_ENV = 'test';
  assert.equal(sent.status, 500);
  assert.equal(sent.body.error.message, 'Internal error');
  assert.equal(sent.body.stack, undefined);
});
