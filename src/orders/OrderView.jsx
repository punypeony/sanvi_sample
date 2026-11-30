import { fromCents, toCents } from '../../shared/money.js';

export default function OrderView({ order }) {
  return (
    <>
      <p className="route-lead">
        {order.email} · {order.status} · ${order.total}
      </p>
      <ul className="cart-lines cart-lines--readonly">
        {order.items.map((item) => (
          <li key={`${item.productId}:${item.colorId}`} className="cart-line">
            <div className="cart-line-copy">
              <p className="cart-line-name">{item.name}</p>
              <p className="cart-line-color">
                {item.colorName} · × {item.quantity} · ${item.unitPrice} each
              </p>
            </div>
            <p className="cart-line-price">${fromCents(toCents(item.unitPrice) * item.quantity).toFixed(2)}</p>
          </li>
        ))}
      </ul>
      <p>Subtotal ${order.subtotal}</p>
      <p>Shipping ${order.shipping}</p>
      <p>Total ${order.total}</p>
      <p>Payment: Cash on Delivery (pay on arrival)</p>
      <p>{order.paymentStatus === 'paid' ? `Cash collected: $${order.total}` : `Amount due at delivery: $${order.total}`}</p>
      {order.phone ? <p>Delivery phone: {order.phone}</p> : null}
      {order.shippingAddress ? (
        <p>
          {order.shippingAddress.name}, {order.shippingAddress.line1}, {order.shippingAddress.city}, {order.shippingAddress.region} {order.shippingAddress.postal}, {order.shippingAddress.country}
        </p>
      ) : null}
    </>
  );
}
