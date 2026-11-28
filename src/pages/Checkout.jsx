import { useState } from 'react';
import { Link, Navigate, useLocation } from 'react-router';
import { api } from '../api/client';
import { useAccount } from '../auth/account';
import { CartTotals } from '../cart/CartDetails';
import { adoptUser, clearCart, describeLine, setCartOpen, useCart, useCartSyncStatus } from '../cart/useCart';
import ProductImage from '../components/ProductImage';
import { SurfaceCard } from '../components/AuthCard';
import OrderView from '../orders/OrderView';
import PageReady from './PageReady';
import { normalizePhilippinePhone } from '../../shared/phone.js';
import { checkoutState } from '../cart/checkoutState';

function OrderLines({ lines }) {
  return (
    <ul className="cart-lines cart-lines--readonly">
      {lines.map((line) => {
        const view = describeLine(line);
        return (
          <li key={`${line.productId}:${line.colorId}`} className="cart-line">
            <ProductImage name={view.name} image={view.image} category={view.category} decorative />
            <div className="cart-line-copy">
              <p className="cart-line-name">{view.name}</p>
              <p className="cart-line-color">
                {view.colorName} · × {line.quantity}
              </p>
            </div>
            <p className="cart-line-price">${view.total}</p>
          </li>
        );
      })}
    </ul>
  );
}

function Confirmation({ order }) {
  return (
    <article className="route-page">
      <p className="route-kicker">Checkout</p>
      <h1>Order received</h1>
      <p className="route-lead">
        Order {order.orderNumber}. Pay cash when your order arrives.
      </p>
      <OrderView order={order} />
      <p className="route-note">
        A confirmation was written to the API log until a real email provider is connected.
      </p>
      <p>
        <Link to={`/orders/${order.orderNumber}`} state={{ order }}>View order status</Link>
      </p>
      <p>
        <Link to="/shop" className="route-button">Back to the shop</Link>
      </p>
      <PageReady
        title="Order received — SANVI Audio"
        description={`Order ${order.orderNumber}. Pay cash when your order arrives.`}
      />
    </article>
  );
}

export default function Checkout() {
  const { lines } = useCart();
  const cartSync = useCartSyncStatus();
  const location = useLocation();
  const account = useAccount();
  const user = account.data;
  const cartState = checkoutState({ lineCount: lines.length, accountPending: account.isPending, userId: user?.id, syncedUserId: cartSync.userId, syncErrorKind: cartSync.errorKind });
  const [pick, setPick] = useState(0);
  const [order, setOrder] = useState(null);
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const [phoneError, setPhoneError] = useState('');
  const [networkFailure, setNetworkFailure] = useState(false);
  const [stockConflict, setStockConflict] = useState(false);
  const [idempotencyKey] = useState(() => crypto.randomUUID());

  if (order) return <Confirmation order={order} />;
  if (cartState === 'loading') return <article className="route-page"><p className="route-kicker">Checkout</p><h1>Preparing your cart</h1><p className="route-lead" role="status">We’re syncing your saved cart. Checkout will be ready in a moment.</p></article>;
  if (cartState === 'merge-error') return <article className="route-page"><p className="route-kicker">Checkout</p><h1>Your cart hasn’t synced yet</h1><p className="route-lead" role="alert">Your saved cart is still here, but we couldn’t load it for checkout.</p><button type="button" className="route-button" onClick={() => adoptUser(user).catch(() => {})}>Retry cart sync</button></article>;
  if (cartState === 'empty') return <Navigate to="/?cart=open" replace state={{ notice: 'Your cart is empty. Add an item before checkout.' }} />;

  const address = user?.addresses?.[pick];

  async function place(event) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const normalizedPhone = normalizePhilippinePhone(data.get('phone'));
    setPhoneError(normalizedPhone ? '' : 'Enter a Philippine mobile number, such as 09XXXXXXXXX or +639XXXXXXXXX.');
    if (!normalizedPhone) { event.currentTarget.elements.phone.focus(); return; }
    setError('');
    setNetworkFailure(false);
    setStockConflict(false);
    setPending(true);
    try {
      const placed = await api('/api/orders', {
        method: 'POST',
        headers: { 'idempotency-key': idempotencyKey },
        body: JSON.stringify({
          email: data.get('email'),
          phone: normalizedPhone,
          paymentMethod: 'cod',
          lines: lines.map((line) => ({
            productId: line.productId,
            colorId: line.colorId,
            quantity: line.quantity,
          })),
          shippingAddress: {
            name: data.get('name'),
            line1: data.get('line1'),
            city: data.get('city'),
            region: data.get('region'),
            postal: data.get('postal'),
            country: data.get('country'),
          },
        }),
      });
      clearCart();
      setOrder(placed);
    } catch (err) {
      setNetworkFailure(!err.status);
      setStockConflict(err.status === 409);
      setError(err.message);
    } finally {
      setPending(false);
    }
  }

  return (
    <article className="route-page">
      <p className="route-kicker">Checkout</p>
      <h1>Checkout</h1>
      {!user ? <p className="checkout-signin">Already have an account? <Link to={{ pathname: location.pathname, search: '?auth=signin' }} state={{ from: `${location.pathname}${location.search}${location.hash}` }}>Sign in to continue</Link>. Continue as guest below.</p> : null}
      {(
        <div className="checkout-layout">
          <SurfaceCard className="checkout-panel">
          <form className="checkout-form checkout-form--cod" onSubmit={place}>
            <p className="route-lead">
              The server confirms prices and stock. No payment is collected online.
            </p>
            {user?.addresses?.length > 0 ? (
              <label>
                Saved address
                <select value={pick} onChange={(event) => {
                  const selected = Number(event.target.value);
                  setPick(selected);
                  const saved = user.addresses[selected];
                  const form = event.currentTarget.form;
                  if (saved && form) {
                    for (const [name, value] of Object.entries({ line1: saved.line1, city: saved.city, region: saved.region, postal: saved.postal, country: saved.country })) {
                      if (form.elements.namedItem(name)) form.elements.namedItem(name).value = value || '';
                    }
                  }
                }}>
                  {user.addresses.map((item, index) => (
                    <option key={`${item.label}-${index}`} value={index}>{item.label}</option>
                  ))}
                </select>
              </label>
            ) : null}
            {error ? <p className="form-alert" role="alert">{error}</p> : null}
            {stockConflict ? <p className="route-note">Your cart is still saved. <button type="button" className="cart-inline-action" onClick={() => setCartOpen(true)}>Review your cart quantities</button> and try again.</p> : null}
            <fieldset>
              <legend>Contact</legend>
              <label>
                Name
                <input name="name" type="text" autoComplete="name" defaultValue={user?.name || ''} required />
              </label>
              <label>
                Email
                <input name="email" type="email" autoComplete="email" defaultValue={user?.email || ''} required />
              </label>
            </fieldset>
            <fieldset>
              <legend>Delivery contact</legend>
              <label>
                Philippine mobile number
                <input name="phone" type="tel" inputMode="tel" autoComplete="tel" maxLength={24} defaultValue={user?.phone || ''} required
                  aria-describedby="checkout-phone-hint checkout-phone-error" aria-invalid={Boolean(phoneError)}
                  onChange={() => { if (phoneError) setPhoneError(''); }}
                  onBlur={(event) => {
                    const normalized = normalizePhilippinePhone(event.target.value);
                    setPhoneError(normalized ? '' : 'Enter a Philippine mobile number, such as 09XXXXXXXXX or +639XXXXXXXXX.');
                    if (normalized) event.target.value = normalized;
                  }} />
                <span id="checkout-phone-hint" className="field-hint">Format: 09XXXXXXXXX or +639XXXXXXXXX</span>
                <span id="checkout-phone-error" className="form-alert" aria-live="polite">{phoneError}</span>
              </label>
            </fieldset>
            <fieldset>
              <legend>Shipping</legend>
              <label>
                Address
                <input name="line1" type="text" autoComplete="address-line1" defaultValue={address?.line1 || ''} required />
              </label>
              <label>
                City
                <input name="city" type="text" autoComplete="address-level2" defaultValue={address?.city || ''} required />
              </label>
              <label>
                Region
                <input name="region" type="text" autoComplete="address-level1" defaultValue={address?.region || ''} required />
              </label>
              <label>
                Postal code
                <input name="postal" type="text" autoComplete="postal-code" defaultValue={address?.postal || ''} required />
              </label>
              <label>
                Country
                <input name="country" type="text" autoComplete="country-name" defaultValue={address?.country || user?.addresses?.[0]?.country || 'United States'} required />
              </label>
            </fieldset>
            <fieldset>
              <legend>Payment</legend>
              <label className="checkout-check checkout-cod-option">
                <input type="radio" name="paymentMethod" value="cod" defaultChecked required />
                <span><strong>Cash on Delivery</strong><br />Pay when your order arrives.</span>
              </label>
              <p className="checkout-payment">Your amount due is collected in cash at delivery. No online payment is taken.</p>
            </fieldset>
            <button type="submit" className="route-button" disabled={pending}>
              {pending ? <><span className="button-spinner" aria-hidden="true" /> Placing order</> : networkFailure ? 'Try again' : 'Place order'}
            </button>
          </form>
          </SurfaceCard>
          <aside className="checkout-summary surface-card" aria-labelledby="checkout-summary-title">
            <h2 id="checkout-summary-title">Order summary</h2>
            <OrderLines lines={lines} />
            <CartTotals lines={lines} />
            <p>The server confirms this total when you place the order.</p>
            <p><button type="button" className="cart-inline-action" onClick={() => setCartOpen(true)}>Edit cart</button></p>
          </aside>
        </div>
      )}
      <PageReady title="Checkout — SANVI Audio" description="Checkout. Prices are confirmed by the server." />
    </article>
  );
}
