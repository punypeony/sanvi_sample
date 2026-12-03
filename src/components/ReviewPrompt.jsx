import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { useLocation } from 'react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../api/client';
import { useAccount } from '../auth/account';
import { useCartOpen } from '../cart/useCart';
import { getLenis } from '../scroll/useSmoothScroll';
import { scrollStore, subscribe as subscribeScroll } from '../scroll/scrollStore';
import ProductImage from './ProductImage';

const sessionKey = (userId) => `sanvi-review-prompt-session:${userId}`;
const getScrollMode = () => scrollStore.mode;

function wasPromptShown(userId) {
  if (!userId) return true;
  try { return sessionStorage.getItem(sessionKey(userId)) === 'shown'; } catch { return false; }
}

export default function ReviewPrompt() {
  const account = useAccount();
  const accountId = account.data?.id;
  const location = useLocation();
  const client = useQueryClient();
  const cartOpen = useCartOpen();
  const scrollMode = useSyncExternalStore(subscribeScroll, getScrollMode, getScrollMode);
  const [calm, setCalm] = useState(false);
  const [index, setIndex] = useState(0);
  const [rating, setRating] = useState(5);
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const [thankYou, setThankYou] = useState(false);
  const dialog = useRef(null);
  const opener = useRef(null);
  const finishTimer = useRef(null);
  const actionRef = useRef(null);

  const query = useQuery({
    queryKey: ['review-prompt', account.data?.id],
    enabled: Boolean(account.data?.id),
    staleTime: 0,
    refetchOnWindowFocus: true,
    queryFn: () => api('/api/account/review-prompt'),
  });
  const eligible = query.data?.products || [];
  const product = eligible[index];
  const suppressed = useMemo(() => wasPromptShown(accountId), [accountId]);
  const params = new URLSearchParams(location.search);
  const blocked = location.pathname === '/checkout'
    || location.pathname === '/account'
    || Boolean(params.get('auth'))
    || params.get('cart') === 'open'
    || cartOpen
    || scrollMode !== 'interactive';
  const modalOpen = calm && !suppressed && !blocked && (Boolean(product) || thankYou) && !location.pathname.startsWith('/admin');

  const refresh = useCallback(() => client.invalidateQueries({ queryKey: ['review-prompt', account.data?.id] }), [client, account.data?.id]);
  useEffect(() => {
    const timer = window.setTimeout(() => setCalm(true), 2200);
    return () => window.clearTimeout(timer);
  }, []);
  useEffect(() => {
    const onFocus = () => refresh();
    const onStorage = (event) => { if (event.key === 'sanvi-review-prompt-refresh') refresh(); };
    window.addEventListener('focus', onFocus);
    window.addEventListener('storage', onStorage);
    document.addEventListener('visibilitychange', onFocus);
    return () => {
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('storage', onStorage);
      document.removeEventListener('visibilitychange', onFocus);
    };
  }, [refresh]);

  useEffect(() => {
    if (!modalOpen) return undefined;
    const root = document.getElementById('root');
    const wasInert = root?.inert || false;
    const wasAriaHidden = root?.getAttribute('aria-hidden');
    const scrollY = window.scrollY;
    const oldOverflow = document.documentElement.style.overflow;
    const oldPaddingRight = document.documentElement.style.paddingRight;
    const scrollbarWidth = window.innerWidth - document.documentElement.clientWidth;
    const lenis = getLenis();
    opener.current = document.activeElement;
    if (root) { root.inert = true; root.setAttribute('aria-hidden', 'true'); }
    document.documentElement.style.overflow = 'hidden';
    if (scrollbarWidth > 0) document.documentElement.style.paddingRight = `${scrollbarWidth}px`;
    lenis?.stop();
    requestAnimationFrame(() => dialog.current?.querySelector('button:not(:disabled), input:not(:disabled), textarea:not(:disabled)')?.focus());
    const onKeyDown = (event) => {
      if (event.key === 'Escape') { event.preventDefault(); void actionRef.current?.('later'); }
      if (event.key !== 'Tab') return;
      const nodes = [...dialog.current.querySelectorAll('button:not(:disabled), input:not(:disabled), textarea:not(:disabled)')];
      if (!nodes.length) return;
      if (event.shiftKey && document.activeElement === nodes[0]) { event.preventDefault(); nodes.at(-1)?.focus(); }
      else if (!event.shiftKey && document.activeElement === nodes.at(-1)) { event.preventDefault(); nodes[0]?.focus(); }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      if (root) {
        root.inert = wasInert;
        if (wasAriaHidden == null) root.removeAttribute('aria-hidden');
        else root.setAttribute('aria-hidden', wasAriaHidden);
      }
      document.documentElement.style.overflow = oldOverflow;
      document.documentElement.style.paddingRight = oldPaddingRight;
      lenis?.start();
      if (Math.abs(window.scrollY - scrollY) > 1) lenis?.scrollTo(scrollY, { immediate: true, force: true });
      requestAnimationFrame(() => { if (opener.current?.isConnected) opener.current.focus({ preventScroll: true }); });
    };
  }, [modalOpen]);

  useEffect(() => {
    if (!modalOpen || !account.data?.id) return;
    try { sessionStorage.setItem(sessionKey(account.data.id), 'shown'); } catch { /* optional */ }
  }, [modalOpen, account.data?.id]);
  useEffect(() => () => window.clearTimeout(finishTimer.current), []);

  async function advance(action) {
    if (pending) return;
    setPending(true);
    setError('');
    try {
      await api(`/api/account/review-prompt/${encodeURIComponent(product.id)}`, { method: 'PATCH', body: JSON.stringify({ action }) });
      if (action === 'dismiss') {
        setIndex(0);
        setRating(5);
        setText('');
      } else {
        setIndex(eligible.length);
      }
      await refresh();
    } catch (requestError) {
      setError(requestError.message || 'That choice could not be saved. Try again.');
    } finally {
      setPending(false);
    }
  }

  useEffect(() => { actionRef.current = advance; });

  async function submit(event) {
    event.preventDefault();
    if (pending) return;
    setPending(true);
    setError('');
    try {
      await api(`/api/products/${encodeURIComponent(product.slug)}/reviews`, {
        method: 'POST', body: JSON.stringify({ productId: product.id, rating, text }),
      });
      setThankYou(true);
      await Promise.all([
        client.invalidateQueries({ queryKey: ['reviews', product.slug] }),
        client.invalidateQueries({ queryKey: ['reviewable-products'] }),
        client.invalidateQueries({ queryKey: ['product', product.slug] }),
        client.invalidateQueries({ queryKey: ['products'] }),
        client.invalidateQueries({ queryKey: ['catalog-cache'] }),
        refresh(),
      ]);
      try { localStorage.setItem('sanvi-review-prompt-refresh', `${Date.now()}`); } catch { /* optional */ }
      finishTimer.current = window.setTimeout(() => {
        setThankYou(false);
        setText('');
        setRating(5);
        setIndex(0);
        void refresh();
      }, 900);
    } catch (requestError) {
      setError(requestError.status === 429 ? 'You have submitted several reviews. Please wait and try again.' : requestError.message || 'Your review could not be sent. Try again.');
    } finally {
      setPending(false);
    }
  }

  if (!modalOpen || (!product && !thankYou)) return null;

  return createPortal(
    <div className="review-prompt-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) void advance('later'); }}>
      <section className="review-prompt" role="dialog" aria-modal="true" aria-labelledby="review-prompt-title" ref={dialog}>
        <button type="button" className="review-prompt-close" aria-label="Close review prompt" disabled={pending} onClick={() => advance('later')}>×</button>
        {thankYou ? <div role="status"><p className="route-kicker">Review received</p><h2 id="review-prompt-title">Thank you.</h2></div> : <>
          <p className="route-kicker">A moment for your feedback</p>
          {product.image ? <ProductImage image={product.image} name={product.name} decorative /> : null}
          <h2 id="review-prompt-title">How was {product.name}?</h2>
          {query.data.total > eligible.length ? <p>There are {query.data.total - eligible.length} more products to review in your account.</p> : null}
          <form onSubmit={submit}>
            <fieldset className="review-prompt-rating">
              <legend>Your rating</legend>
              <div role="radiogroup" aria-label="Rating">
                {[1, 2, 3, 4, 5].map((value) => <label key={value}>
                  <input type="radio" name="review-rating" value={value} checked={rating === value} onChange={() => setRating(value)} />
                  <span aria-hidden="true">★</span><span className="sr-only">{value} {value === 1 ? 'star' : 'stars'}</span>
                </label>)}
              </div>
            </fieldset>
            <label className="review-prompt-text">Your review (optional)
              <textarea value={text} maxLength={2000} onChange={(event) => setText(event.target.value)} rows={4} />
              <span>{text.length} / 2,000</span>
            </label>
            {error ? <p className="form-alert" role="alert">{error}</p> : null}
            <button className="route-button" type="submit" disabled={pending}>{pending ? 'Submitting…' : 'Submit review'}</button>
          </form>
          <div className="review-prompt-actions">
            <button type="button" disabled={pending} onClick={() => advance('dismiss')}>Skip this product</button>
            <button type="button" disabled={pending} onClick={() => advance('later')}>Later</button>
          </div>
        </>}
      </section>
    </div>, document.body,
  );
}
