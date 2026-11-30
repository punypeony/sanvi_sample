import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import mongoose from 'mongoose';
import { after, before, test } from 'node:test';
import request from 'supertest';
import sharp from 'sharp';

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
const { User } = await import('../src/models/User.js');
const { Product } = await import('../src/models/Product.js');
const { uploadsDir } = await import('../src/providers/storage.js');
const { hashPassword } = await import('../src/utils/password.js');
const app = createApp();
const filesCreated = new Set();

async function adminAgent() {
  const client = request.agent(app);
  const csrf = await client.get('/api/auth/csrf');
  const login = await client.post('/api/auth/login').set('x-csrf-token', csrf.body.token)
    .send({ email: 'admin@example.com', password: 'upload-admin-password' });
  assert.equal(login.status, 200);
  return { client, token: csrf.body.token };
}

before(async () => {
  await connectDb();
  assert.equal(mongoose.connection.name, 'noir-test');
  await mongoose.connection.dropDatabase();
  await User.create({
    email: 'admin@example.com', name: 'Upload Admin', role: 'admin',
    passwordHash: await hashPassword('upload-admin-password'), isActive: true, placeholder: true,
  });
  await Product.create({
    id: 'upload-test', slug: 'upload-test', name: 'Upload Test', tagline: 'Upload test product', price: 10,
    category: 'accessories', featured: false, flagship: false, active: true, placeholder: true,
    features: [], rating: 0, reviewCount: 0,
    colorways: [{ id: 'black', name: 'Black', price: 10, stockCount: 1 }],
  });
});

after(async () => {
  for (const filename of filesCreated) await fs.rm(`${uploadsDir}/${filename}`, { force: true });
  await mongoose.connection.dropDatabase();
  await disconnectDb();
});

test('upload rejects non-images and unsafe multipart cases; served images use server names and safe headers', async () => {
  const admin = await adminAgent();
  const route = '/api/admin/products/upload-test/images';
  const png = await sharp({ create: { width: 3, height: 2, channels: 3, background: '#cc2233' } }).png().toBuffer();
  const jpegWithGps = await sharp(png).jpeg().withExif({
    IFD0: { Make: 'Audit Camera' },
    GPS: {
      GPSLatitude: '37/1,46/1,3000/100', GPSLatitudeRef: 'N',
      GPSLongitude: '122/1,25/1,3000/100', GPSLongitudeRef: 'W',
    },
  }).toBuffer();
  const invalidFiles = [
    { buffer: Buffer.from('<html>not an image</html>'), filename: 'image.png', mimetype: 'image/png' },
    { buffer: Buffer.from('<svg onload="alert(1)"></svg>'), filename: 'image.svg', mimetype: 'image/svg+xml' },
    { buffer: Buffer.alloc(0), filename: 'empty.png', mimetype: 'image/png' },
    { buffer: jpegWithGps, filename: 'wrong-mime.jpg', mimetype: 'text/html' },
    { buffer: Buffer.from('<html>spoofed</html>'), filename: 'double.png.js', mimetype: 'image/png' },
    { buffer: Buffer.from('<html>traversal</html>'), filename: '../../outside.png', mimetype: 'image/png' },
    { buffer: Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('<svg onload="alert(1)"></svg>')]), filename: 'png-signature-svg.png', mimetype: 'image/png' },
    { buffer: png.subarray(0, Math.floor(png.length / 2)), filename: 'truncated.png', mimetype: 'image/png' },
  ];
  for (const file of invalidFiles) {
    const response = await admin.client.post(route).set('x-csrf-token', admin.token)
      .attach('image', file.buffer, { filename: file.filename, contentType: file.mimetype });
    assert.equal(response.status, 400, file.filename);
  }

  const oversized = await admin.client.post(route).set('x-csrf-token', admin.token)
    .attach('image', Buffer.alloc(2 * 1024 * 1024 + 1, 1), { filename: 'oversize.png', contentType: 'image/png' });
  assert.equal(oversized.status, 400);

  const decompressionBomb = await sharp({
    create: { width: 5001, height: 5000, channels: 3, background: '#ffffff' },
  }).png({ compressionLevel: 9 }).toBuffer();
  assert.ok(decompressionBomb.length < 2 * 1024 * 1024, 'fixture is small while expanding beyond 25 megapixels');
  const hugeImage = await admin.client.post(route).set('x-csrf-token', admin.token)
    .attach('image', decompressionBomb, { filename: 'huge-image.png', contentType: 'image/png' });
  assert.equal(hugeImage.status, 400);
  assert.match(hugeImage.body.error.message, /25 megapixel/i);
  const tooMany = await admin.client.post(route).set('x-csrf-token', admin.token)
    .attach('image', Buffer.from('<html>no</html>'), { filename: 'one.png', contentType: 'image/png' })
    .attach('image', Buffer.from('<html>no</html>'), { filename: 'two.png', contentType: 'image/png' });
  assert.equal(tooMany.status, 400);

  const boundary = '----sanvi-null-byte-filename';
  const nullNameBody = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="image"; filename="bad\0name.png"\r\nContent-Type: image/png\r\n\r\n`, 'binary'),
    Buffer.from('<html>not an image</html>'),
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  const nullName = await admin.client.post(route).set('x-csrf-token', admin.token)
    .set('content-type', `multipart/form-data; boundary=${boundary}`).send(nullNameBody);
  assert.equal(nullName.status, 400);

  const fixtures = [
    { buffer: jpegWithGps, filename: 'normal.jpeg', mimeType: 'image/jpeg', extension: 'jpg' },
    { buffer: png, filename: 'normal.png', mimeType: 'image/png', extension: 'png' },
    { buffer: await sharp(png).webp().toBuffer(), filename: 'normal.webp', mimeType: 'image/webp', extension: 'webp' },
  ];
  const uploaded = [];
  for (const fixture of fixtures) {
    const response = await admin.client.post(route).set('x-csrf-token', admin.token)
      .attach('image', fixture.buffer, { filename: fixture.filename, contentType: fixture.mimeType });
    assert.equal(response.status, 201, fixture.filename);
    const image = response.body.product.images.at(-1);
    const filename = image.src.split('/').at(-1);
    filesCreated.add(filename);
    assert.match(filename, new RegExp(`^[a-f0-9]{32}\\.${fixture.extension}$`));
    uploaded.push({ image, filename, fixture });
  }

  const scriptBytes = Buffer.from('<script>alert(1)</script>');
  const appended = await admin.client.post(route).set('x-csrf-token', admin.token)
    .attach('image', Buffer.concat([png, scriptBytes]), { filename: 'appended.png', contentType: 'image/png' });
  assert.equal(appended.status, 201);
  const appendedImage = appended.body.product.images.at(-1);
  const appendedName = appendedImage.src.split('/').at(-1);
  filesCreated.add(appendedName);
  const reencoded = await fs.readFile(`${uploadsDir}/${appendedName}`);
  assert.equal(reencoded.includes(scriptBytes), false);
  assert.equal((await sharp(reencoded).metadata()).format, 'png');
  uploaded.push({ image: appendedImage, filename: appendedName, fixture: { mimeType: 'image/png' } });

  for (const { image, fixture } of uploaded) {
    const served = await request(app).get(image.src).buffer(true).parse((response, callback) => {
      const chunks = [];
      response.on('data', (chunk) => chunks.push(chunk));
      response.on('end', () => callback(null, Buffer.concat(chunks)));
    });
    assert.equal(served.status, 200);
    assert.equal(served.headers['content-type'].split(';')[0], fixture.mimeType);
    assert.equal(served.headers['x-content-type-options'], 'nosniff');
    const metadata = await sharp(served.body).metadata();
    assert.equal(metadata.exif, undefined, 'EXIF including GPS location was stripped');
  }
});
