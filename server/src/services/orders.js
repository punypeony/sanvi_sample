import { createHash, randomBytes } from 'node:crypto';
import { config } from '../config/index.js';
import { HttpError } from '../utils/httpError.js';
import { Cart } from '../models/Cart.js';
import { Order } from '../models/Order.js';
import { Product } from '../models/Product.js';
import { sendOrderConfirmation } from '../providers/email.js';
import { createPayment } from '../providers/payment.js';
import { releaseLines, reserveLines } from './stock.js';
import { calculateTotals, fromCents, toCents } from '../../../shared/money.js';

function duplicateField(error) {
  const pattern = error?.keyPattern || error?.cause?.keyPattern || {};
  if (pattern.orderNumber) return 'orderNumber';
  if (pattern.idempotencyKey) return 'idempotencyKey';
  const text = String(error?.message || '');
  if (text.includes('orderNumber')) return 'orderNumber';
  if (text.includes('idempotencyKey')) return 'idempotencyKey';
  return '';
}

function newOrderNumber() {
  return `NOIR-${Date.now().toString(36).toUpperCase()}${randomBytes(2).toString('hex').toUpperCase()}`;
}

function mergeLines(lines) {
  const map = new Map();
  for (const line of lines) {
    const key = `${line.productId}:${line.colorId}`;
    const found = map.get(key);
    if (found) found.quantity = Math.min(9, found.quantity + line.quantity);
    else map.set(key, { productId: line.productId, colorId: line.colorId, quantity: line.quantity });
  }
  return [...map.values()];
}

async function priceLines(lines) {
  const priced = [];
  for (const line of mergeLines(lines)) {
    const product = await Product.findOne({ id: line.productId, active: true });
    const color = product?.colorways.find((item) => item.id === line.colorId);
    if (!product || !color) throw new HttpError(400, 'A product in the cart is no longer available.');
    if (color.stockCount < line.quantity) {
      throw new HttpError(409, `${product.name} in ${color.name}: only ${color.stockCount} available.`);
    }
    priced.push({
      productId: product.id,
      name: product.name,
      colorId: color.id,
      colorName: color.name,
      unitPrice: fromCents(toCents(color.price)),
      quantity: line.quantity,
    });
  }
  return priced;
}

export function toPublicOrder(order) {
  const doc = order.toObject ? order.toObject() : order;
  return {
    orderNumber: doc.orderNumber,
    email: doc.email,
    phone: doc.phone || '',
    items: doc.items.map((item) => ({
      productId: item.productId,
      name: item.name,
      colorId: item.colorId,
      colorName: item.colorName,
      unitPrice: item.unitPrice,
      quantity: item.quantity,
    })),
    shippingAddress: doc.shippingAddress,
    subtotal: doc.subtotal,
    shipping: doc.shipping,
    total: doc.total,
    status: doc.status,
    paymentMethod: doc.paymentMethod || 'cod',
    paymentStatus: doc.paymentStatus || 'pending',
    paidAt: doc.paidAt || null,
    createdAt: doc.createdAt,
  };
}

function requestFingerprint({ email, lines, shippingAddress, paymentMethod }) {
  const normalizedLines = mergeLines(lines)
    .map(({ productId, colorId, quantity }) => ({ productId, colorId, quantity }))
    .sort((a, b) => `${a.productId}:${a.colorId}`.localeCompare(`${b.productId}:${b.colorId}`));
  const normalizedAddress = Object.fromEntries(
    ['name', 'line1', 'city', 'region', 'postal', 'country'].map((key) => [key, String(shippingAddress[key]).trim()]),
  );
  const content = JSON.stringify({ email: email.toLowerCase(), lines: normalizedLines, shippingAddress: normalizedAddress, paymentMethod });
  return createHash('sha256').update(content).digest('hex');
}

function fingerprintForStoredOrder(order) {
  return requestFingerprint({
    email: order.email,
    lines: order.items.map((item) => ({ productId: item.productId, colorId: item.colorId, quantity: item.quantity })),
    shippingAddress: order.shippingAddress,
    paymentMethod: order.paymentMethod || 'cod',
  });
}

async function existingOrder(idempotencyKey, email, fingerprint) {
  const existing = await Order.findOne({ idempotencyKey });
  if (!existing) return null;
  const storedFingerprint = existing.requestFingerprint || fingerprintForStoredOrder(existing);
  if (existing.email !== email || storedFingerprint !== fingerprint) {
    throw new HttpError(409, 'That idempotency key was already used with a different order.');
  }
  return existing;
}

async function waitForIdempotentWinner(idempotencyKey, email, fingerprint) {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const replay = await existingOrder(idempotencyKey, email, fingerprint);
    if (replay) return replay;
    if (attempt < 39) await new Promise((resolve) => setTimeout(resolve, 25));
  }
  return null;
}

export async function createOrder({ user, email, phone, lines, shippingAddress, paymentMethod, idempotencyKey }) {
  const fingerprint = requestFingerprint({ email, lines, shippingAddress, paymentMethod });
  const replay = await existingOrder(idempotencyKey, email, fingerprint);
  if (replay) return { order: replay, created: false };

  let priced;
  try {
    priced = await priceLines(lines);
  } catch (error) {
    const winner = await waitForIdempotentWinner(idempotencyKey, email, fingerprint);
    if (winner) return { order: winner, created: false };
    throw error;
  }
  const { subtotal, shipping, total } = calculateTotals(priced);
  const payment = createPayment({ paymentMethod });
  if (!payment) throw new HttpError(422, 'Cash on Delivery is the only payment method.');

  try {
    await reserveLines(priced);
  } catch (error) {
    const winner = await waitForIdempotentWinner(idempotencyKey, email, fingerprint);
    if (winner) return { order: winner, created: false };
    throw error;
  }
  try {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        const order = await Order.create({
          orderNumber: newOrderNumber(),
          userId: user?._id,
          email,
          phone,
          items: priced,
          shippingAddress,
          subtotal,
          shipping,
          total,
          status: 'pending',
          ...payment,
          idempotencyKey,
          requestFingerprint: fingerprint,
          stockCommitted: true,
          placeholder: false,
        });
        return { order, created: true };
      } catch (error) {
        if (duplicateField(error) === 'orderNumber' && attempt < 2) continue;
        throw error;
      }
    }
    throw new HttpError(500, 'The order could not be saved.');
  } catch (error) {
    await releaseLines(priced);
    const winner = await waitForIdempotentWinner(idempotencyKey, email, fingerprint);
    if (winner) return { order: winner, created: false };
    throw error;
  }
}

const IDEMPOTENCY_KEY = /^[A-Za-z0-9_-]{8,80}$/;

export async function placeOrder({ user, email, phone, lines, shippingAddress, paymentMethod, idempotencyKey }) {
  if (!IDEMPOTENCY_KEY.test(idempotencyKey || '')) {
    throw new HttpError(400, 'Missing idempotency key.');
  }
  const normalized = email.toLowerCase();
  const { order, created } = await createOrder({
    user,
    email: normalized,
    phone,
    lines,
    shippingAddress,
    paymentMethod,
    idempotencyKey,
  });
  if (created && user) {
    await Cart.updateOne({ userId: user._id }, { $set: { lines: [] } });
  }
  if (created && config.env !== 'test') sendOrderConfirmation(order);
  return { order: toPublicOrder(order), created };
}

export async function listOrdersForUser(userId) {
  const orders = await Order.find({ userId }).sort({ createdAt: -1 }).limit(50);
  return { orders: orders.map(toPublicOrder) };
}

export async function getOwnedOrder(user, orderNumber) {
  const order = await Order.findOne({ orderNumber });
  const owns = order?.userId && String(order.userId) === String(user._id);
  if (!owns) throw new HttpError(404, 'Order not found.');
  return toPublicOrder(order);
}

export async function lookupOrder(orderNumber, email) {
  const order = await Order.findOne({ orderNumber, email: email.trim().toLowerCase() });
  if (!order) throw new HttpError(404, 'Order not found. Check the order number and email and try again.');
  return toPublicOrder(order);
}
