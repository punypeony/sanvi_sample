import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import ProductImage from '../components/ProductImage';
import { swatchColor } from '../shop/swatches';
import {
  FREE_SHIPPING_AT,
  QTY_CAP,
  describeLine,
  setLineQuantity,
  summarize,
  useCart,
  useCartSyncStatus,
} from './useCart';

function CartLine({ line, disabled, isAdded, onRemove, onChangeDone, onError }) {
  const view = describeLine(line);
  const label = `${view.name}, ${view.colorName}`;
  const unavailable = !view.available || view.stockCount === 0;
  const overStock = view.stockCount !== null && line.quantity > view.stockCount;
  const stockMessage = unavailable
    ? 'No longer available'
    : overStock
      ? `Only ${view.stockCount} left`
      : view.stockCount > 0 && view.stockCount <= 2
        ? `Only ${view.stockCount} left`
        : '';

  const change = async (quantity) => {
    try {
      await setLineQuantity(line.productId, line.colorId, quantity);
      onChangeDone(`Cart updated: ${quantity} ${quantity === 1 ? 'item' : 'items'} for ${view.name}, ${view.colorName}.`);
    } catch (error) {
      onError(error.message || 'Could not update this quantity. Your previous quantity has been restored.');
    }
  };

  return (
    <li className={`cart-line${isAdded ? ' is-added' : ''}${unavailable || overStock ? ' has-stock-issue' : ''}`}>
      <ProductImage name={view.name} image={view.image} category={view.category} decorative />
      <div className="cart-line-copy">
        <p className="cart-line-name">{view.name}</p>
        <p className="cart-line-color">
          <span className="product-swatch" style={{ background: swatchColor(line.colorId) }} />
          {view.colorName}
        </p>
        <p className="cart-line-unit">${view.unit} each</p>
        {stockMessage ? <p className={`cart-stock${unavailable || overStock ? ' is-warning' : ''}`} role="status">{stockMessage}</p> : null}
        {isAdded ? <p className="cart-added" role="status">Added to cart</p> : null}
        <div className="buy-stepper cart-stepper" aria-label={`Quantity for ${label}`}>
          <button
            type="button"
            aria-label={`Decrease quantity of ${label}`}
            disabled={disabled || unavailable || line.quantity <= 1}
            onClick={() => change(line.quantity - 1)}
          >
            −
          </button>
          <span className="buy-qty" aria-live="off">{line.quantity}</span>
          <button
            type="button"
            aria-label={`Increase quantity of ${label}`}
            disabled={disabled || unavailable || line.quantity >= QTY_CAP}
            onClick={() => change(line.quantity + 1)}
          >
            +
          </button>
        </div>
        <button type="button" className="cart-remove" disabled={disabled} onClick={onRemove}>
          Remove <span className="sr-only">{label}</span>
        </button>
      </div>
      <div className="cart-line-amounts">
        <span>Line total</span>
        <strong>${view.total}</strong>
      </div>
    </li>
  );
}

export function CartTotals({ lines }) {
  const { subtotal, shipping, total } = summarize(lines);
  const remaining = Math.max(0, FREE_SHIPPING_AT - subtotal);
  const progress = Math.min(100, (subtotal / FREE_SHIPPING_AT) * 100);

  return (
    <>
      {remaining > 0 ? (
        <div className="free-shipping" aria-label={`$${remaining} more for free shipping`}>
          <p>Add ${remaining} more for free shipping</p>
          <div className="free-shipping-track" role="progressbar" aria-label="Free shipping progress" aria-valuemin="0" aria-valuemax={FREE_SHIPPING_AT} aria-valuenow={subtotal}>
            <span style={{ transform: `scaleX(${progress / 100})` }} />
          </div>
        </div>
      ) : null}
      <dl className="cart-totals">
        <div><dt>Subtotal</dt><dd>${subtotal}</dd></div>
        <div><dt>Shipping</dt><dd>{shipping === 0 ? 'Free' : `$${shipping}`}</dd></div>
        <div className="cart-total"><dt>Total</dt><dd>${total}</dd></div>
      </dl>
    </>
  );
}

export default function CartDetails({ onRetry, onRetryInventory, notice, inventory }) {
  const { lines, lastAddedLine, removeLine } = useCart();
  const sync = useCartSyncStatus();
  const [note, setNote] = useState('');
  const [expiredAddAt, setExpiredAddAt] = useState(0);

  useEffect(() => {
    if (!lastAddedLine) return undefined;
    const delay = Math.max(0, 2400 - (Date.now() - lastAddedLine.at));
    const timer = window.setTimeout(() => setExpiredAddAt(lastAddedLine.at), delay);
    return () => clearTimeout(timer);
  }, [lastAddedLine]);

  const addedKey = lastAddedLine && lastAddedLine.at > expiredAddAt
    ? lastAddedLine.key
    : '';

  const remove = (line) => {
    const view = describeLine(line);
    removeLine(line.productId, line.colorId);
    setNote(`Removed ${view.name}, ${view.colorName}.`);
  };

  const blocked = sync.pending;
  const hasStockIssue = lines.some((line) => {
    const view = describeLine(line);
    return !view.available || view.stockCount !== null && line.quantity > view.stockCount;
  });

  return (
    <div className="cart-details">
      {lines.length === 0 ? (
        <div className="cart-empty">
          {notice ? <p className="cart-empty-notice" role="status">{notice}</p> : null}
          <p>Your cart is empty. Find something you love and it will show up here.</p>
          <Link to="/shop" className="route-button">Browse the shop</Link>
        </div>
      ) : (
        <>
          {inventory?.isFetching ? <p className="cart-inventory-state" role="status">Checking current availability…</p> : null}
          {sync.pending ? <p className="cart-inventory-state" role="status">Saving your cart…</p> : null}
          <ul className="cart-lines">
            {lines.map((line) => (
              <CartLine
                key={`${line.productId}:${line.colorId}`}
                line={line}
                disabled={blocked}
                isAdded={addedKey === `${line.productId}:${line.colorId}`}
                onRemove={() => remove(line)}
                onChangeDone={setNote}
                onError={setNote}
              />
            ))}
          </ul>
          <CartTotals lines={lines} />
          {inventory?.isError ? <div className="cart-sync-error" role="alert"><p>Stock availability could not be refreshed.</p><button type="button" className="cart-secondary-button" onClick={onRetryInventory}>Retry availability check</button></div> : null}
          {sync.error ? <div className="cart-sync-error" role="alert"><p>{sync.error.message || 'Your cart could not be synced. Your saved cart is still here.'}</p><button type="button" className="cart-secondary-button" onClick={onRetry}>Retry sync</button></div> : null}
          <p className="cart-fine">Taxes and final shipping are confirmed at checkout. You pay cash on delivery.</p>
          {hasStockIssue ? <p className="cart-stock-summary" role="status">Resolve unavailable quantities before checkout.</p> : null}
        </>
      )}
      {note ? <p className="cart-note" role="status">{note}</p> : null}
    </div>
  );
}
