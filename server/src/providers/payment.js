// Payment-provider seam. COD creates no charge; collection is recorded after delivery.
export function createPayment({ paymentMethod }) {
  if (paymentMethod !== 'cod') return null;
  return { paymentMethod: 'cod', paymentStatus: 'pending', paidAt: null };
}
