import { useState } from 'react';
import { api } from '../api/client';

export default function OrderLookupView() {
  const [order, setOrder] = useState(null);
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);

  async function submit(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setPending(true);
    setError('');
    setOrder(null);
    try {
      setOrder(await api('/api/orders/lookup', {
        method: 'POST',
        body: JSON.stringify({ orderNumber: form.get('orderNumber'), email: form.get('email') }),
      }));
    } catch (lookupError) {
      setError(lookupError.message);
    } finally {
      setPending(false);
    }
  }

  return (
    <article className="route-page auth-page auth-lookup-page">
      <p className="route-kicker">Order status</p>
      <h1>Find your order</h1>
      <p className="route-lead">Enter the order number and the email used at checkout.</p>
      <form className="checkout-form auth-form" onSubmit={submit}>
        {error ? <p className="form-alert" role="alert">{error}</p> : null}
        <label>Order number<input name="orderNumber" autoComplete="off" required maxLength={40} /></label>
        <label>Email<input name="email" type="email" autoComplete="email" required maxLength={254} /></label>
        <button type="submit" className="route-button" disabled={pending} aria-busy={pending}>
          {pending ? 'Looking up…' : 'Look up order'}
        </button>
      </form>
      {order ? <section className="auth-order-result" aria-live="polite">
        <h2>{order.orderNumber}</h2>
        <p>Status: {order.status}</p>
        <ul>{order.items.map((item) => <li key={`${item.productId}:${item.colorId}`}>{item.name} · {item.colorName} × {item.quantity}</li>)}</ul>
        <p>Total: ${order.total.toFixed(2)} · Cash on delivery</p>
      </section> : null}
    </article>
  );
}
