import { FREE_SHIPPING_AT, SHIPPING_PLACEHOLDER } from './shipping.js';

export function toCents(value) {
  const amount = Number(value);
  if (!Number.isFinite(amount)) return 0;
  return Math.round((amount + Math.sign(amount) * Number.EPSILON) * 100);
}

export function fromCents(cents) {
  return Number(cents) / 100;
}

export function roundMoney(value) {
  return fromCents(toCents(value));
}

export function calculateTotals(lines) {
  const subtotalCents = lines.reduce((sum, line) => sum + toCents(line.unitPrice) * line.quantity, 0);
  const shippingCents = subtotalCents === 0 || subtotalCents >= toCents(FREE_SHIPPING_AT)
    ? 0
    : toCents(SHIPPING_PLACEHOLDER);
  return {
    subtotal: fromCents(subtotalCents),
    shipping: fromCents(shippingCents),
    total: fromCents(subtotalCents + shippingCents),
  };
}
