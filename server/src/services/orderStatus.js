import { HttpError } from '../utils/httpError.js';
import { Order } from '../models/Order.js';
import { Product } from '../models/Product.js';
import { recordAudit } from './audit.js';

// A status can move only along these edges.
export const TRANSITIONS = {
  pending: ['confirmed', 'cancelled'],
  confirmed: ['packed', 'cancelled'],
  packed: ['shipped', 'cancelled'],
  shipped: ['delivered'],
  delivered: [],
  cancelled: [],
};

const RESTORES = new Set(['cancelled']);

async function restoreStock(order) {
  for (const item of order.items) {
    const product = await Product.findOne({ id: item.productId });
    if (!product) continue;
    const colorway = product.colorways.find((entry) => entry.id === item.colorId);
    if (!colorway) continue;
    colorway.stockCount += item.quantity;
    await product.save();
  }
}

export async function changeOrderStatus(orderNumber, next, actor) {
  const current = await Order.findOne({ orderNumber });
  if (!current) throw new HttpError(404, 'Order not found.');
  const allowed = TRANSITIONS[current.status] || [];
  if (!allowed.includes(next)) {
    throw new HttpError(409, 'That status change is not allowed.');
  }

  const from = current.status;
  if (RESTORES.has(next) && current.stockCommitted) {
    const claimed = await Order.findOneAndUpdate(
      { _id: current._id, status: from, stockCommitted: true },
      { $set: { stockCommitted: false } },
    );
    if (claimed) {
      try {
        await restoreStock(current);
      } catch (error) {
        await Order.updateOne({ _id: current._id }, { $set: { stockCommitted: true } });
        throw error;
      }
    }
  }

  const saved = await Order.findOneAndUpdate(
    { _id: current._id, status: from },
    { $set: { status: next } },
    { returnDocument: 'after' },
  );
  if (!saved) throw new HttpError(409, 'That status change is not allowed.');

  await recordAudit({
    actorId: actor._id,
    action: 'order.status',
    target: saved.orderNumber,
    before: from,
    after: `${next}${RESTORES.has(next) && current.stockCommitted ? ' stock restored' : ''}`,
  });
  return saved;
}

export async function markOrderPaid(orderNumber, actor) {
  const current = await Order.findOne({ orderNumber });
  if (!current) throw new HttpError(404, 'Order not found.');
  if (current.status !== 'delivered') throw new HttpError(409, 'Cash can be marked paid only after delivery.');
  if (current.paymentStatus === 'paid') throw new HttpError(409, 'Cash has already been marked as collected.');
  const paidAt = new Date();
  const saved = await Order.findOneAndUpdate(
    { _id: current._id, status: 'delivered', paymentStatus: 'pending' },
    { $set: { paymentStatus: 'paid', paidAt } },
    { returnDocument: 'after' },
  );
  if (!saved) throw new HttpError(409, 'This order changed before cash collection could be recorded.');
  await recordAudit({
    actorId: actor._id,
    action: 'order.cod.collected',
    target: saved.orderNumber,
    before: 'pending',
    after: `paid ${paidAt.toISOString()}`,
  });
  return saved;
}
