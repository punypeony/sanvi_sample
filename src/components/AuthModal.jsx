import { Suspense, lazy, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router';
import { useAccount } from '../auth/account';
import { getLenis } from '../scroll/useSmoothScroll';

const views = {
  signin: lazy(() => import('../pages/Login')),
  register: lazy(() => import('../pages/Register')),
  forgot: lazy(() => import('../pages/Forgot')),
  reset: lazy(() => import('../pages/Reset')),
  lookup: lazy(() => import('../pages/OrderLookupView')),
};
const validViews = new Set(Object.keys(views));
const titles = { signin: 'Sign in', register: 'Create account', forgot: 'Forgot password', reset: 'Reset password', lookup: 'Find your order' };

export default function AuthModal() {
  const [params, setParams] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const account = useAccount();
  const dialogRef = useRef(null);
  const viewRef = useRef(null);
  const openerRef = useRef(null);
  const emailValue = useRef('');
  const [viewEmail, setViewEmail] = useState('');
  const view = params.get('auth');
  const open = validViews.has(view);

  useEffect(() => {
    if (!open || account.data) return undefined;
    openerRef.current = document.activeElement;
    const root = document.getElementById('root');
    const wasInert = root?.inert ?? false;
    const wasAriaHidden = root?.getAttribute('aria-hidden');
    const oldOverflow = document.documentElement.style.overflow;
    const oldPaddingRight = document.documentElement.style.paddingRight;
    const scrollbarWidth = window.innerWidth - document.documentElement.clientWidth;
    if (root) { root.inert = true; root.setAttribute('aria-hidden', 'true'); }
    document.documentElement.style.overflow = 'hidden';
    if (scrollbarWidth > 0) document.documentElement.style.paddingRight = `${scrollbarWidth}px`;
    getLenis()?.stop();
    requestAnimationFrame(() => dialogRef.current?.querySelector('input:not(:disabled), select:not(:disabled), textarea:not(:disabled), button:not(:disabled), a[href]')?.focus());
    return () => {
      if (root) {
        root.inert = wasInert;
        if (wasAriaHidden == null) root.removeAttribute('aria-hidden');
        else root.setAttribute('aria-hidden', wasAriaHidden);
      }
      document.documentElement.style.overflow = oldOverflow;
      document.documentElement.style.paddingRight = oldPaddingRight;
      getLenis()?.start();
      requestAnimationFrame(() => {
        if (openerRef.current?.isConnected) openerRef.current.focus({ preventScroll: true });
      });
    };
  }, [open, account.data]);

  useEffect(() => {
    if (!open || account.data) return;
    const token = params.get('token');
    if (!token) return;
    const clean = new URLSearchParams(params);
    clean.delete('token');
    navigate(`${location.pathname}?${clean.toString()}${location.hash}`, {
      replace: true,
      state: { ...location.state, resetToken: token },
    });
  }, [open, account.data, params, location.pathname, location.search, location.hash, location.state, navigate]);

  useEffect(() => {
    if (!open || account.data) return undefined;
    const node = dialogRef.current;
    if (!node) return undefined;
    let focused = false;
    const focusView = () => {
      if (focused) return;
      const target = node.querySelector('.auth-modal-view input:not(:disabled), .auth-modal-view select:not(:disabled), .auth-modal-view textarea:not(:disabled), .auth-modal-view button:not(:disabled)');
      if (target) { focused = true; target.focus({ preventScroll: true }); }
    };
    const observer = new MutationObserver(focusView);
    observer.observe(node, { subtree: true, childList: true });
    focusView();
    return () => observer.disconnect();
  }, [open, account.data, view]);

  useEffect(() => {
    if (!open || !viewRef.current || !dialogRef.current) return undefined;
    const content = viewRef.current;
    const resize = () => {
      if (!dialogRef.current || !content.isConnected) return;
      const maxHeight = window.innerHeight * (window.innerWidth <= 600 ? 0.96 : 0.9);
      dialogRef.current.style.height = `${Math.min(content.scrollHeight + 2, maxHeight)}px`;
    };
    const observer = new ResizeObserver(resize);
    observer.observe(content);
    resize();
    return () => observer.disconnect();
  }, [open, view, account.data]);

  function close() {
    emailValue.current = '';
    setViewEmail('');
    const clean = new URLSearchParams(params);
    clean.delete('auth');
    clean.delete('token');
    setParams(clean, { replace: true, state: location.state });
  }

  function viewTarget(nextView) {
    const next = new URLSearchParams(params);
    next.set('auth', nextView);
    return { pathname: location.pathname, search: `?${next.toString()}`, hash: location.hash };
  }

  function switchView(event) {
    const link = event.target.closest?.('a[href]');
    if (!link) return;
    const target = new URL(link.href);
    const aliases = {
      '/login': 'signin', '/signin': 'signin', '/register': 'register',
      '/forgot': 'forgot', '/forgot-password': 'forgot', '/reset': 'reset',
      '/reset-password': 'reset',
    };
    const nextView = target.searchParams.get('auth') || aliases[target.pathname];
    if (!validViews.has(nextView)) return;
    event.preventDefault();
    setViewEmail(emailValue.current);
    const next = new URLSearchParams(params);
    next.set('auth', nextView);
    navigate(`${location.pathname}?${next.toString()}${location.hash}`, { state: location.state });
  }

  function onKeyDown(event) {
    if (event.key === 'Escape') {
      event.preventDefault();
      close();
      return;
    }
    if (event.key !== 'Tab') return;
    const items = [...dialogRef.current.querySelectorAll('button:not(:disabled), a[href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])')].filter((item) => item.getClientRects().length > 0);
    if (!items.length) return;
    if (event.shiftKey && document.activeElement === items[0]) {
      event.preventDefault(); items.at(-1).focus();
    } else if (!event.shiftKey && document.activeElement === items.at(-1)) {
      event.preventDefault(); items[0].focus();
    }
  }

  if (!open || account.data) return null;
  const View = views[view];
  return createPortal(
    <div className="auth-modal-backdrop" onMouseDown={(event) => {
      const form = dialogRef.current?.querySelector('form');
      if (event.target === event.currentTarget && !form?.dataset.dirty) close();
    }}>
      <section className="auth-modal" role="dialog" aria-modal="true" aria-labelledby="auth-modal-title" ref={dialogRef} onKeyDown={onKeyDown} onClickCapture={(event) => {
        const form = event.target.closest?.('form');
        if (form && event.target.matches?.('button[type="submit"], input[type="submit"]')) form.dataset.dirty = 'true';
        switchView(event);
      }} onInputCapture={(event) => {
        const form = dialogRef.current?.querySelector('form');
        if (form) form.dataset.dirty = 'true';
        if (event.target.name === 'email') emailValue.current = event.target.value;
      }} onChangeCapture={(event) => {
        if (event.target.name === 'email') emailValue.current = event.target.value;
      }}>
        <button className="auth-modal-close" type="button" aria-label="Close dialog" onClick={close}>×</button>
        <div className="auth-modal-content" ref={viewRef}>
          <div key={view} className="auth-modal-view">
            <Suspense fallback={<p className="auth-modal-loading" role="status">Loading account form…</p>}>
              <View emailValue={viewEmail} />
            </Suspense>
          </div>
          <nav className="auth-modal-links" aria-label="Other account options">
            {view !== 'signin' ? <Link to={viewTarget('signin')} state={location.state}>Sign in</Link> : null}
            {view !== 'register' ? <Link to={viewTarget('register')} state={location.state}>Create account</Link> : null}
            {view !== 'forgot' && view !== 'reset' ? <Link to={viewTarget('forgot')} state={location.state}>Forgot password</Link> : null}
            {view === 'reset' ? <Link to={viewTarget('forgot')} state={location.state}>Request a new link</Link> : null}
            {view !== 'lookup' ? <Link to={viewTarget('lookup')} state={location.state}>Find an order</Link> : null}
          </nav>
          <h2 id="auth-modal-title" className="sr-only">{titles[view]}</h2>
        </div>
      </section>
    </div>,
    document.body,
  );
}
