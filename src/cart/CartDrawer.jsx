import { useCallback, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useQuery } from '@tanstack/react-query';
import { useLocation, useNavigate } from 'react-router';
import { api } from '../api/client';
import { useAccount } from '../auth/account';
import { rememberProducts } from '../data/catalogCache';
import { getLenis } from '../scroll/useSmoothScroll';
import CartDetails from './CartDetails';
import { adoptUser, describeLine, retryCartSync, useCart, useCartSyncStatus } from './useCart';

export default function CartDrawer({ onClose }) {
  const ref = useRef(null);
  const { lines, count } = useCart();
  const location = useLocation();
  const navigate = useNavigate();
  const account = useAccount();
  const sync = useCartSyncStatus();
  const inventory = useQuery({
    queryKey: ['cart-inventory'],
    staleTime: 0,
    retry: false,
    refetchOnMount: 'always',
    queryFn: async () => {
      const data = await api('/api/products?limit=48');
      rememberProducts(data.products, { complete: true });
      return data.products;
    },
  });
  const unavailable = lines.some((line) => {
    const view = describeLine(line);
    return !view.available || view.stockCount !== null && line.quantity > view.stockCount;
  });
  const awaitingUserCart = Boolean(account.data?.id && sync.userId !== account.data.id);
  const waiting = account.isPending || sync.merging || awaitingUserCart;
  const signedOut = account.isSuccess && !account.data;
  const canCheckout = lines.length > 0 && Boolean(account.data) && !unavailable && !waiting && !sync.pending && !sync.error && !account.isError && !inventory.isFetching && !inventory.isError;

  const retry = useCallback(async () => {
    try {
      if (account.isError) await account.refetch();
      else if (sync.errorKind === 'merge' && account.data) await adoptUser(account.data);
      else await retryCartSync();
    } catch {
      // The sync state below retains the error and keeps checkout disabled.
    }
  }, [account, sync.errorKind]);

  const retryInventory = useCallback(() => inventory.refetch(), [inventory]);
  const goToCheckout = useCallback(() => {
    navigate('/checkout');
  }, [navigate]);
  const goToSignIn = useCallback(() => {
    // Checkout requires an account. Resume the intended action once sign-in
    // completes instead of returning the visitor to the product page.
    navigate({ pathname: location.pathname, search: '?auth=signin', hash: location.hash }, { state: { from: '/checkout' } });
    onClose();
  }, [location, navigate, onClose]);
  const checkoutReason = signedOut ? 'Sign in to view your saved cart and continue to checkout.'
    : waiting ? 'Your cart is syncing. Checkout will be available when it finishes.'
    : sync.pending ? 'Saving your cart. Checkout will be available when it finishes.'
      : inventory.isFetching ? 'Checking current stock before checkout.'
        : inventory.isError ? 'Stock could not be checked. Retry the availability check to continue.'
          : sync.error ? 'Your cart could not be synced. Retry the cart sync to continue.'
            : unavailable ? 'Resolve the unavailable item or quantity shown above to continue.'
              : account.isError ? 'Your account status could not be checked. Retry before continuing.'
                : '';

  useEffect(() => {
    const root = ref.current;
    const previousFocus = document.activeElement;
    const lenis = getLenis();
    const scrollY = window.scrollY;
    const bodyOverflow = document.body.style.overflow;
    const bodyPaddingRight = document.body.style.paddingRight;
    const scrollbar = Math.max(0, window.innerWidth - document.documentElement.clientWidth);
    const inertTargets = [...document.querySelectorAll('#main, .stage-backdrop, .stage-canvas, .stage-overlays, .skip-link, #route-announcer')];
    const inertBefore = inertTargets.map((node) => node.inert);

    lenis?.stop();
    document.body.style.overflow = 'hidden';
    if (scrollbar) document.body.style.paddingRight = `${scrollbar}px`;
    inertTargets.forEach((node) => { node.inert = true; });

    const focusable = () => [...root.querySelectorAll('button:not(:disabled), a[href]:not([aria-disabled="true"]), input:not(:disabled), select:not(:disabled), textarea:not(:disabled)')];
    focusable()[0]?.focus();

    const onKey = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key !== 'Tab') return;
      const items = focusable();
      if (!items.length) { event.preventDefault(); root.focus(); return; }
      if (event.shiftKey && (document.activeElement === items[0] || !root.contains(document.activeElement))) {
        event.preventDefault();
        items.at(-1).focus();
      } else if (!event.shiftKey && (document.activeElement === items.at(-1) || !root.contains(document.activeElement))) {
        event.preventDefault();
        items[0].focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      inertTargets.forEach((node, index) => { node.inert = inertBefore[index]; });
      document.body.style.overflow = bodyOverflow;
      document.body.style.paddingRight = bodyPaddingRight;
      lenis?.start();
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) previousFocus.focus({ preventScroll: true });
      if (Math.abs(window.scrollY - scrollY) > 1) lenis?.scrollTo(scrollY, { immediate: true, force: true });
    };
  }, [onClose]);

  return createPortal((
    <>
      <button type="button" className="cart-backdrop" aria-label="Close shopping cart" onClick={onClose} />
      <section ref={ref} className="cart-drawer" role="dialog" aria-modal="true" aria-labelledby="cart-title" tabIndex={-1}>
        <div className="cart-drawer-head">
          <div>
            <h2 id="cart-title">Shopping cart</h2>
            <p>{signedOut ? 'Sign in required' : `${count} ${count === 1 ? 'item' : 'items'}`}</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close shopping cart">Close</button>
        </div>
        {account.isError ? (
          <div className="cart-sync-state" role="alert">
            <p>We couldn’t check your cart connection.</p>
            <button type="button" className="cart-secondary-button" onClick={retry}>Retry</button>
          </div>
        ) : waiting ? (
          <div className="cart-sync-state" role="status">Syncing your cart…</div>
        ) : signedOut ? (
          <div className="cart-auth-required">
            <span className="cart-auth-mark" aria-hidden="true">↗</span>
            <h3>Sign in to see your cart</h3>
            <p>Your cart is saved to your account so it’s ready when you return.</p>
            <button type="button" className="cart-checkout" onClick={goToSignIn}>Sign in</button>
          </div>
        ) : sync.errorKind === 'merge' ? (
          <div className="cart-sync-state" role="alert">
            <p>Your saved cart could not be synced. Your items are still here.</p>
            <button type="button" className="cart-secondary-button" onClick={retry}>Retry sync</button>
          </div>
        ) : (
          <CartDetails onRetry={retry} onRetryInventory={retryInventory} notice={location.state?.notice} inventory={inventory} />
        )}
        <div className="cart-drawer-footer">
          {lines.length === 0 || signedOut ? null : <button type="button" className="cart-checkout" onClick={goToCheckout} disabled={!canCheckout} aria-describedby={!canCheckout && checkoutReason ? 'cart-checkout-reason' : undefined}>Checkout</button>}
          {lines.length > 0 && !signedOut && !canCheckout && checkoutReason ? <p id="cart-checkout-reason" className="cart-stock-summary" role="status">{checkoutReason}</p> : null}
          {unavailable ? <p className="cart-stock-summary" role="status">Resolve unavailable items or quantities to continue.</p> : null}
        </div>
      </section>
    </>
  ), document.body);
}
