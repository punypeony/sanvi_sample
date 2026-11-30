import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router';
import { ShoppingBag } from 'lucide-react';
import CartDrawer from '../cart/CartDrawer';
import { useAccount } from '../auth/account';
import { setCartOpen, useCart, useCartOpen } from '../cart/useCart';
import { flagshipPath } from '../data/products';
import { shouldCloseCartForPathChange } from '../cart/cartRoute';
import { ScrollTrigger, prefersReducedMotion, useGSAP } from '../scroll/gsap';
import { getLenis, subscribeScroll } from '../scroll/useSmoothScroll';

// Hide once the page has moved this far, and only after the scroll has
// committed to a direction by this many pixels (ignores trackpad jitter).
const HIDE_AFTER = 80;
const DIR_DELTA = 12;
// The pointer this close to the top of the screen brings the bar back.
const TOP_EDGE = 6;

const LINKS = [
  { href: '#top', label: 'Home' },
  { to: '/shop', label: 'Products' },
  { to: flagshipPath, label: 'Pricing' },
  { href: '#flagship', label: 'About' },
  { href: '#contact', label: 'Contact' },
];

export default function Navbar() {
  const ref = useRef(null);
  const { count } = useCart();
  const linksRef = useRef(null);
  const menuPanelRef = useRef(null);
  const menuButtonRef = useRef(null);
  const menuOpenRef = useRef(false);
  const autoHashRef = useRef('');
  const lastCount = useRef(count);
  const anchorLock = useRef(null);
  const [activeKey, setActiveKey] = useState('');
  const [indicator, setIndicator] = useState({ x: 0, width: 0, ready: false });
  const [menuOpen, setMenuOpen] = useState(false);
  const [pendingKey, setPendingKey] = useState('');
  const [cartPulse, setCartPulse] = useState(false);
  const [badgeBump, setBadgeBump] = useState(false);
  const location = useLocation();
  const { pathname } = location;
  const previousPathname = useRef(null);
  const onHome = pathname === '/';
  const account = useAccount();
  const signedIn = account.data;
  const visibleCartCount = account.isSuccess && signedIn ? count : 0;
  const accountLabel = account.isPending ? 'Account' : signedIn ? signedIn.name : 'Sign in';
  const accountTo = signedIn || account.isPending ? '/account' : {
    pathname,
    search: (() => { const p = new URLSearchParams(location.search); p.set('auth', 'signin'); return `?${p.toString()}`; })(),
    hash: location.hash,
  };
  const returnTarget = pathname !== '/' ? `${location.pathname}${location.search}${location.hash}` : undefined;
  const open = useCartOpen();
  const closeCart = useCallback(() => setCartOpen(false), []);

  useEffect(() => { menuOpenRef.current = menuOpen; }, [menuOpen]);

  useEffect(() => {
    if (menuOpen || open) ref.current?.classList.remove('is-hidden');
  }, [menuOpen, open]);

  useEffect(() => {
    if (count === lastCount.current) return;
    const increased = count > lastCount.current;
    lastCount.current = count;
    if (increased) {
      setBadgeBump(true);
      setCartPulse(false);
      const frame = requestAnimationFrame(() => setCartPulse(true));
      const timer = window.setTimeout(() => { setCartPulse(false); setBadgeBump(false); }, 420);
      return () => { cancelAnimationFrame(frame); clearTimeout(timer); };
    }
    return undefined;
  }, [count]);

  const routeActiveKey = pathname === '/shop' ? 'route-shop'
    : pathname.startsWith('/products/') ? (pathname === flagshipPath ? 'route-pricing' : 'route-shop')
      : pathname === '/account' ? 'account' : '';
  const displayActiveKey = routeActiveKey || (onHome ? activeKey : '');

  // A section link selected from another route first returns to the home story.
  // Once that section has mounted, hand the jump to the existing Lenis handler.
  useEffect(() => {
    const hash = location.hash;
    if (!onHome || !LINKS.some((link) => link.href === hash)) return undefined;
    const key = `${location.key}:${hash}`;
    if (autoHashRef.current === key) return undefined;
    let frame = 0;
    let attempts = 0;
    const waitForTarget = () => {
      if (!document.getElementById(hash.slice(1))) {
        if (++attempts < 120) frame = requestAnimationFrame(waitForTarget);
        return;
      }
      autoHashRef.current = key;
      const anchor = document.createElement('a');
      anchor.href = hash;
      anchor.hidden = true;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
    };
    frame = requestAnimationFrame(waitForTarget);
    return () => cancelAnimationFrame(frame);
  }, [onHome, location.hash, location.key]);

  useLayoutEffect(() => {
    if (routeActiveKey || !onHome) return undefined;
    const hashInitial = location.hash.slice(1);
    const ids = ['top', 'featured', 'flagship', 'contact'].filter((id) => document.getElementById(id));
    const update = () => {
      if (anchorLock.current) return;
      if (hashInitial && window.scrollY < 4) { setActiveKey(hashInitial); return; }
      const pivot = Math.min(window.innerHeight * 0.38, 280);
      let current = ids[0] || 'top';
      for (const id of ids) {
        const node = document.getElementById(id);
        if (node && node.getBoundingClientRect().top <= pivot) current = id;
      }
      setActiveKey(current);
    };
    update();
    const observer = new IntersectionObserver(update, { rootMargin: '-15% 0px -65% 0px', threshold: [0, 0.1, 0.5] });
    ids.forEach((id) => { const node = document.getElementById(id); if (node) observer.observe(node); });
    window.addEventListener('scroll', update, { passive: true });
    const unSub = subscribeScroll((_lenis, _held, settled) => { if (settled) { anchorLock.current = null; update(); } });
    return () => { observer.disconnect(); window.removeEventListener('scroll', update); unSub(); };
  }, [onHome, routeActiveKey, pathname, location.hash]);

  useLayoutEffect(() => {
    const list = linksRef.current;
    if (!list || !displayActiveKey) return;
    const selectedKey = displayActiveKey === 'featured' ? 'route-shop' : displayActiveKey;
    const selected = list.querySelector(`[data-nav-key="${selectedKey}"]`);
    if (!selected) return;
    const x = selected.offsetLeft;
    const width = selected.offsetWidth;
    setIndicator((old) => ({ x, width, ready: old.ready }));
    requestAnimationFrame(() => setIndicator((old) => ({ ...old, ready: true })));
  }, [displayActiveKey, pathname, menuOpen]);

  useEffect(() => {
    const list = linksRef.current;
    if (!list) return undefined;
    const observer = new ResizeObserver(() => {
      const selectedKey = displayActiveKey === 'featured' ? 'route-shop' : displayActiveKey;
      const selected = list.querySelector(`[data-nav-key="${selectedKey}"]`);
      if (selected) setIndicator((old) => ({ ...old, x: selected.offsetLeft, width: selected.offsetWidth }));
    });
    observer.observe(list);
    return () => observer.disconnect();
  }, [displayActiveKey]);

  useEffect(() => {
    if (!menuOpen) return undefined;
    const lenis = getLenis();
    lenis?.stop();
    const oldOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const panel = menuPanelRef.current;
    const focusable = () => [...(panel?.querySelectorAll('a[href], button:not(:disabled)') || [])];
    const onKeyDown = (event) => {
      if (event.key === 'Escape') { event.preventDefault(); setMenuOpen(false); menuButtonRef.current?.focus(); }
      if (event.key !== 'Tab') return;
      const items = focusable();
      if (!items.length) return;
      if (event.shiftKey && document.activeElement === items[0]) { event.preventDefault(); items.at(-1).focus(); }
      else if (!event.shiftKey && document.activeElement === items.at(-1)) { event.preventDefault(); items[0].focus(); }
    };
    document.addEventListener('keydown', onKeyDown);
    focusable()[0]?.focus();
    return () => { document.removeEventListener('keydown', onKeyDown); document.body.style.overflow = oldOverflow; lenis?.start(); };
  }, [menuOpen]);

  const markPending = (event, key, anchor = false) => {
    if (pendingKey) { event?.preventDefault(); return false; }
    setPendingKey(key);
    if (key !== 'account') setActiveKey(key);
    if (anchor) anchorLock.current = key;
    window.setTimeout(() => { setPendingKey(''); if (anchorLock.current === key) anchorLock.current = null; }, anchor ? 1800 : 900);
    if (menuOpenRef.current) setMenuOpen(false);
    return true;
  };

  useEffect(() => {
    if (shouldCloseCartForPathChange(previousPathname.current, pathname)) setCartOpen(false);
    previousPathname.current = pathname;
  }, [pathname]);

  // Gets a backdrop once the page has moved, so links stay readable over content.
  // Hides on the way down, comes back on the way up, while focused, or when
  // the pointer sits on the top edge. Reduced motion leaves it in place.
  useGSAP(() => {
    const el = ref.current;
    ScrollTrigger.create({
      start: 8,
      end: 'max',
      onUpdate: (self) => el.classList.toggle('is-scrolled', self.progress > 0),
      onRefresh: (self) => el.classList.toggle('is-scrolled', self.progress > 0),
    });

    let hidden = false;
    let wantsHidden = false;
    let lastY = window.scrollY;
    let acc = 0;
    let focused = false;
    let pointerTop = false;

    const setHidden = (next) => {
      if (prefersReducedMotion()) next = false;
      if (next === hidden) return;
      hidden = next;
      el.classList.toggle('is-hidden', next);
    };

    const showForContext = () => focused || pointerTop || menuOpenRef.current || open || document.querySelector('.auth-modal') || window.scrollY < HIDE_AFTER;
    const apply = () => setHidden(wantsHidden && !showForContext());

    const unsub = subscribeScroll((lenis, held, settled, net) => {
      const y = lenis.scroll;
      const dy = y - lastY;
      lastY = y;
      // A glide reports every in-between position, so don't hide on the way.
      // Do bring it back once that glide is above the threshold.
      if (held) {
        if (y < HIDE_AFTER) {
          acc = 0;
          wantsHidden = false;
          apply();
        }
        return;
      }
      if (settled) {
        wantsHidden = net > 0 && y >= HIDE_AFTER;
        acc = 0;
        apply();
        return;
      }
      if (y < HIDE_AFTER) {
        acc = 0;
        wantsHidden = false;
        apply();
        return;
      }
      if (dy === 0) return;
      if (Math.sign(dy) !== Math.sign(acc)) acc = 0;
      acc += dy;
      if (acc > DIR_DELTA) wantsHidden = true;
      else if (acc < -DIR_DELTA) wantsHidden = false;
      else return;
      acc = 0;
      apply();
    });

    const onFocusIn = () => {
      focused = true;
      setHidden(false);
    };
    const onFocusOut = (e) => {
      if (el.contains(e.relatedTarget)) return;
      focused = false;
      apply();
    };
    const onMove = (e) => {
      const atTop = e.clientY <= TOP_EDGE;
      if (atTop === pointerTop) return;
      pointerTop = atTop;
      apply();
    };

    el.addEventListener('focusin', onFocusIn);
    el.addEventListener('focusout', onFocusOut);
    window.addEventListener('pointermove', onMove, { passive: true });
    return () => {
      unsub();
      el.removeEventListener('focusin', onFocusIn);
      el.removeEventListener('focusout', onFocusOut);
      window.removeEventListener('pointermove', onMove);
    };
  }, [open]);

  return (
    <header ref={ref} className="navbar">
      {onHome ? (
        <a href="#top" className="logo" aria-label="SANVI Audio, back to top">
          SANVI<span> AUDIO</span>
        </a>
      ) : (
        <Link to="/" className="logo" aria-label="SANVI Audio, home">
          SANVI<span> AUDIO</span>
        </Link>
      )}

      <nav ref={menuPanelRef} id="primary-menu" className={menuOpen ? 'primary-nav is-open' : 'primary-nav'} aria-label="Primary">
        <button type="button" className="nav-menu-close" onClick={() => { setMenuOpen(false); menuButtonRef.current?.focus(); }} aria-label="Close navigation">×</button>
        <ul className="nav-links" ref={linksRef}>
          <li aria-hidden="true" className="nav-indicator-slot"><span className="nav-indicator" style={{ '--indicator-x': `${indicator.x}px`, '--indicator-width': `${indicator.width}px`, opacity: indicator.ready && displayActiveKey ? 1 : 0 }} /></li>
          {LINKS.map((link) => {
            const key = link.to ? (link.label === 'Products' ? 'route-shop' : 'route-pricing') : link.href.slice(1);
            const active = displayActiveKey === key || (key === 'route-shop' && displayActiveKey === 'featured');
            const ariaCurrent = active ? (routeActiveKey ? 'page' : 'location') : undefined;
            const className = `${active && !link.to ? 'is-active' : ''} ${pendingKey === key ? 'is-pending' : ''}`.trim();
            const onClick = (event) => markPending(event, key, !link.to);
            return (
              <li key={link.label}>
                {link.to ? (
                  <Link to={link.to} data-nav-key={key} aria-current={ariaCurrent} className={className} onClick={onClick}>{link.label}</Link>
                ) : onHome ? (
                  <a href={link.href} data-nav-key={key} aria-current={ariaCurrent} className={className} onClick={onClick}>{link.label}</a>
                ) : (
                  <Link to={{ pathname: '/', search: '', hash: link.href }} data-nav-key={key} aria-current={ariaCurrent} className={className} onClick={onClick}>{link.label}</Link>
                )}
              </li>
            );
          })}
        </ul>
      </nav>

      <div className="nav-actions">
        <button ref={menuButtonRef} type="button" className="nav-menu-toggle" aria-expanded={menuOpen} aria-controls="primary-menu" aria-label={menuOpen ? 'Close menu' : 'Open menu'} onClick={() => setMenuOpen((value) => !value)}><span /><span /><span /></button>
        {account.isSuccess && signedIn?.role === 'admin' && <Link to="/admin" className="account-link">Admin</Link>}
        <Link
          to={accountTo}
          state={!signedIn && !account.isPending && returnTarget ? { from: returnTarget } : undefined}
          className={`account-link${pendingKey === 'account' ? ' is-pending' : ''}`}
          aria-current={pathname === '/account' || pathname === '/login' ? 'page' : undefined}
          onClick={(event) => { if (signedIn && pathname === '/') markPending(event, 'account'); }}
        >
          {accountLabel}
        </Link>
        <button
          type="button"
          className="cart-button"
          aria-label={visibleCartCount === 0 ? 'Cart, empty' : `Cart, ${visibleCartCount} ${visibleCartCount === 1 ? 'item' : 'items'}`}
          onClick={() => setCartOpen(true)}
        >
          <ShoppingBag className={cartPulse ? 'cart-icon is-pulsing' : 'cart-icon'} size={16} aria-hidden="true" />
          <span aria-hidden="true" className={`cart-badge${visibleCartCount === 0 ? ' is-empty' : ''}${badgeBump && visibleCartCount ? ' is-new' : ''}`}>{visibleCartCount > 99 ? '99+' : visibleCartCount}</span>
        </button>
        <Link to="/shop" className={`shop-button${pendingKey === 'shop-button' ? ' is-pending' : ''}`} aria-current={pathname === '/shop' || pathname.startsWith('/products/') ? 'page' : undefined} onClick={(event) => markPending(event, 'shop-button')}>
          Shop
        </Link>
      </div>
      <span className="sr-only" aria-live="polite" aria-atomic="true">Cart: {visibleCartCount} {visibleCartCount === 1 ? 'item' : 'items'}</span>
      {open && <CartDrawer onClose={closeCart} />}
    </header>
  );
}
