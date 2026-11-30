import { config } from '../config/index.js';

// Provider seam: replace these functions with a real email provider before going live.

export function sendPasswordReset({ email, token }) {
  void email;
  const url = `${config.clientOrigin}/reset?token=${encodeURIComponent(token)}`;
  if (process.env.NODE_ENV !== 'production') {
    // Development convenience only: never print reset links in production.
    console.info(`[email] Development password reset link: ${url}`);
    return;
  }
  console.info('[email] password reset requested');
}

export function sendOrderConfirmation(order) {
  console.info(`[email] TODO: send this with a real email provider. Order ${order.orderNumber} confirmation queued. Payment: Cash on Delivery (pay on arrival). Amount due: $${order.total}.`);
}
