import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, NavLink, Navigate, useLocation, useNavigate } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { Activity, ChevronRight, Command, LayoutDashboard, Menu, Package, Search, ShoppingBag, Star, Users, X } from 'lucide-react';
import { api } from '../api/client';
import { useSignOut } from '../auth/account';
import PageReady from '../pages/PageReady';
import './admin.css';
import Audit from './Audit';
import UsersPage from './Users';
import Dashboard from './Dashboard';
import Orders from './Orders';
import Products from './Products';
import Reviews from './Reviews';
import { AdminUserContext } from './context';

const navItems = [
  { label: 'Overview', to: '/admin', icon: LayoutDashboard, end: true },
  { label: 'Products', to: '/admin/products', icon: Package },
  { label: 'Orders', to: '/admin/orders', icon: ShoppingBag, badge: 'orders' },
  { label: 'Customers', to: '/admin/users', icon: Users },
  { label: 'Reviews', to: '/admin/reviews', icon: Star, badge: 'reviews' },
  { label: 'Audit log', to: '/admin/audit', icon: Activity, audit: true },
];
const titleFor = (path) => {
  const found = navItems.find((item) => item.end ? path === item.to : path.startsWith(item.to));
  if (!found) return 'Admin';
  if (path.includes('/new')) return found.label === 'Products' ? 'New product' : found.label === 'Customers' ? 'New user' : found.label;
  if (/\/(products|orders|users)\/[^/]+/.test(path)) return `${found.label.slice(0, -1)} details`;
  return found.label;
};

function usePaper() {
  useEffect(() => {
    const html = document.documentElement;
    const previous = { html: html.style.background, body: document.body.style.background, color: document.body.style.color };
    html.style.background = '#0b0c0e';
    document.body.style.background = '#0b0c0e';
    document.body.style.color = '#f4f4f2';
    return () => { html.style.background = previous.html; document.body.style.background = previous.body; document.body.style.color = previous.color; };
  }, []);
}

function Gate({ children }) {
  const [user, setUser] = useState(undefined);
  const location = useLocation();
  const navigate = useNavigate();
  const client = useQueryClient();
  const signOut = useSignOut();
  useEffect(() => {
    const onAuthRequired = () => {
      client.setQueryData(['account'], null);
      navigate('/?auth=signin', { state: { from: `${location.pathname}${location.search}${location.hash}` } });
    };
    window.addEventListener('sanvi:auth-required', onAuthRequired);
    return () => window.removeEventListener('sanvi:auth-required', onAuthRequired);
  }, [client, location, navigate]);
  useEffect(() => {
    let live = true;
    api('/api/auth/me').then((next) => { if (live) setUser(next); }).catch(() => {
      if (live) { client.setQueryData(['account'], null); setUser(null); }
    });
    return () => { live = false; };
  }, [client]);
  async function logout() {
    client.setQueryData(['account'], null);
    await signOut();
  }
  if (user === undefined) return <div className="admin-session" role="status"><span className="admin-spinner" />Checking your session…</div>;
  if (!user) return <Navigate to="/?auth=signin" replace state={{ from: `${location.pathname}${location.search}${location.hash}` }} />;
  if (user.role !== 'admin') return <><PageReady title="Access unavailable — SANVI Audio" description="This account cannot open the SANVI admin area." /><section className="admin-denied"><span className="admin-eyebrow">403 · Restricted area</span><h1>You don’t have access to this area</h1><p>Your account does not have permission to view the admin workspace.</p><Link className="admin-primary" to="/">Return to the store</Link><button type="button" className="admin-quiet" onClick={logout}>Sign out</button></section></>;
  return <AdminWorkspace user={user} logout={logout}>{children}</AdminWorkspace>;
}

function AdminWorkspace({ user, logout, children }) {
  const location = useLocation();
  const [collapsed, setCollapsed] = useState(() => { try { return localStorage.getItem('sanvi-admin-sidebar') === 'collapsed'; } catch { return false; } });
  const [mobileOpen, setMobileOpen] = useState(false);
  const [counts, setCounts] = useState({ orders: 0, reviews: 0 });
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const menuButton = useRef(null);
  const title = titleFor(location.pathname);
  const detail = location.pathname.match(/^\/admin\/(products|orders|users)\/([^/]+)\/?$/);
  const detailParent = detail ? navItems.find((item) => item.to === `/admin/${detail[1]}`) : null;
  const detailLabel = detail ? (detail[1] === 'orders' ? `#${detail[2]}` : detail[2]) : '';
  useEffect(() => { try { localStorage.setItem('sanvi-admin-sidebar', collapsed ? 'collapsed' : 'expanded'); } catch { /* storage is optional */ } }, [collapsed]);
  useEffect(() => { document.querySelector('.admin-content-head h1')?.focus({ preventScroll: true }); }, [location.pathname]);
  useEffect(() => {
    let live = true;
    Promise.allSettled([api('/api/admin/orders?status=pending'), api('/api/admin/reviews?status=pending')]).then(([orders, reviews]) => {
      if (!live) return;
      setCounts({ orders: orders.status === 'fulfilled' ? orders.value.orders?.length || 0 : 0, reviews: reviews.status === 'fulfilled' ? reviews.value.reviews?.length || 0 : 0 });
    });
    return () => { live = false; };
  }, [location.pathname]);
  useEffect(() => {
    const onKey = (event) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k' && !event.target.closest('input,textarea,select,[contenteditable="true"]')) { event.preventDefault(); setPaletteOpen((open) => !open); }
      if (event.key === 'Escape') { setMobileOpen(false); setProfileOpen(false); }
    };
    window.addEventListener('keydown', onKey); return () => window.removeEventListener('keydown', onKey);
  }, []);
  useEffect(() => {
    const trigger = menuButton.current;
    if (!mobileOpen) { menuButton.current?.focus({ preventScroll: true }); return undefined; }
    const previous = document.body.style.overflow; document.body.style.overflow = 'hidden';
    const onKey = (event) => {
      if (event.key !== 'Tab') return;
      const nodes = [...document.querySelectorAll('.admin-sidebar a, .admin-sidebar button')].filter((node) => !node.disabled);
      if (event.shiftKey && document.activeElement === nodes[0]) { event.preventDefault(); nodes.at(-1)?.focus(); }
      else if (!event.shiftKey && document.activeElement === nodes.at(-1)) { event.preventDefault(); nodes[0]?.focus(); }
    };
    document.addEventListener('keydown', onKey); document.querySelector('.admin-sidebar a')?.focus();
    return () => { document.body.style.overflow = previous; document.removeEventListener('keydown', onKey); trigger?.focus({ preventScroll: true }); };
  }, [mobileOpen]);
  const initials = (user.name || user.email || 'A').split(/[\s@]/).filter(Boolean).slice(0, 2).map((part) => part[0]).join('').toUpperCase();
  return <AdminUserContext.Provider value={user}><div className={`admin-workspace${collapsed ? ' is-collapsed' : ''}`}>
    <a className="admin-skip" href="#admin-main">Skip to content</a>
    {mobileOpen && <button type="button" className="admin-scrim" aria-label="Close navigation" onClick={() => setMobileOpen(false)} />}
    <aside className={`admin-sidebar${mobileOpen ? ' is-open' : ''}`} id="admin-sidebar" aria-label="Admin navigation">
      <div className="admin-brand-row"><Link to="/admin" className="admin-brand" onClick={() => setMobileOpen(false)}><span className="admin-brand-wordmark"><strong>SANVI</strong><span> AUDIO</span></span><span className="admin-tag">Admin</span></Link><button type="button" className="admin-mobile-close" aria-label="Close navigation" onClick={() => setMobileOpen(false)}><X size={18} /></button></div>
      <nav className="admin-side-nav" aria-label="Workspace">
        {navItems.map(({ label, to, icon: Icon, end, badge, audit }) => <NavLink key={to} to={to} end={end} className={`admin-side-link${audit ? ' is-separated' : ''}`} aria-label={`${label}${badge && counts[badge] ? `, ${counts[badge]} pending` : ''}`} onClick={() => setMobileOpen(false)}><Icon size={18} strokeWidth={1.8} /><span>{label}</span>{badge && counts[badge] > 0 && <span className="admin-count">{counts[badge]}</span>}</NavLink>)}
      </nav>
      <Link to="/shop" className="admin-store-link"><ChevronRight size={16} />View store</Link>
      <div className="admin-profile-wrap"><button type="button" className="admin-profile" aria-expanded={profileOpen} onClick={() => setProfileOpen((open) => !open)}><span className="admin-avatar">{initials}</span><span className="admin-profile-copy"><strong>{user.name || 'Administrator'}</strong><small>Administrator</small></span><ChevronRight className={profileOpen ? 'is-rotated' : ''} size={16} /></button>{profileOpen && <div className="admin-profile-menu"><Link to="/account" onClick={() => setProfileOpen(false)}>Account</Link><button type="button" onClick={logout}>Sign out</button></div>}</div>
      <button type="button" className="admin-collapse" aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} onClick={() => setCollapsed((value) => !value)}><ChevronRight size={16} /><span>{collapsed ? 'Expand sidebar' : 'Collapse sidebar'}</span></button>
    </aside>
    <div className="admin-shell-main">
      <header className="admin-topbar"><button ref={menuButton} type="button" className="admin-menu-trigger" aria-label="Open navigation" aria-controls="admin-sidebar" aria-expanded={mobileOpen} onClick={() => setMobileOpen(true)}><Menu size={20} /></button>{detailParent ? <nav className="admin-breadcrumb" aria-label="Breadcrumb"><Link to={detailParent.to}>{detailParent.label}</Link><ChevronRight size={14} /><strong>{detailLabel}</strong></nav> : null}<button type="button" className="admin-search-trigger" onClick={() => setPaletteOpen(true)}><Search size={16} /><span>Search anything…</span><kbd><Command size={12} /> K</kbd></button></header>
      <main id="admin-main" className="admin-content" tabIndex={-1}><div className="admin-content-head"><div><h1 tabIndex={-1}>{title}</h1></div>{location.pathname === '/admin/products' && <Link className="admin-primary" to="/admin/products/new">+ New product</Link>}{location.pathname === '/admin/users' && <Link className="admin-primary" to="/admin/users/new">+ New user</Link>}</div><div className="admin-route-content">{children}</div></main>
    </div>
    {paletteOpen && <CommandPalette onClose={() => setPaletteOpen(false)} />}
    <p className="sr-only" id="route-announcer" aria-live="polite">{title} page</p>
  </div></AdminUserContext.Provider>;
}

function CommandPalette({ onClose }) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState([]);
  const [loading, setLoading] = useState(false);
  const [searchError, setSearchError] = useState('');
  const [active, setActive] = useState(0);
  const navigate = useNavigate();
  const inputRef = useRef(null);
  const pages = useMemo(() => navItems.map((item) => ({ label: item.label, detail: 'Go to page', href: item.to, icon: item.label === 'Overview' ? LayoutDashboard : item.icon })), []);
  useEffect(() => { inputRef.current?.focus(); const prior = document.activeElement; return () => prior?.focus?.(); }, []);
  useEffect(() => {
    if (query.trim().length < 2) return undefined;
    let live = true;
    const timer = setTimeout(async () => {
      const term = query.trim();
      const [products, orders, users] = await Promise.allSettled([
        api(`/api/admin/products?q=${encodeURIComponent(term)}`), api(`/api/admin/orders?q=${encodeURIComponent(term)}`), api(`/api/admin/users?q=${encodeURIComponent(term)}&pageSize=5`),
      ]);
      if (!live) return;
      if ([products, orders, users].every((result) => result.status === 'rejected')) { setSearchError('Search is unavailable right now. Try again in a moment.'); setResults([]); setLoading(false); return; }
      setSearchError('');
      const rows = [];
      if (products.status === 'fulfilled') (products.value.products || []).slice(0, 5).forEach((item) => rows.push({ label: item.name, detail: 'Product', href: `/admin/products/${item.id}` }));
      if (orders.status === 'fulfilled') (orders.value.orders || []).slice(0, 5).forEach((item) => rows.push({ label: item.orderNumber, detail: `${item.email} · ${item.status}`, href: `/admin/orders/${item.orderNumber}` }));
      if (users.status === 'fulfilled') (users.value.users || []).slice(0, 5).forEach((item) => rows.push({ label: item.name, detail: `${item.email} · User`, href: `/admin/users/${item.id}` }));
      setResults(rows); setLoading(false); setActive(0);
    }, 250);
    return () => { live = false; clearTimeout(timer); };
  }, [query]);
  const entries = query.trim().length < 2 ? pages : results;
  function choose(item) { if (!item?.href) return; navigate(item.href); onClose(); }
  return <div className="admin-palette-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}><section className="admin-palette" role="dialog" aria-modal="true" aria-label="Search admin workspace"><label className="admin-palette-input"><Search size={18} /><input ref={inputRef} value={query} placeholder="Search pages, products, orders, people…" onChange={(event) => { setQuery(event.target.value); setLoading(event.target.value.trim().length >= 2); }} onKeyDown={(event) => { if (event.key === 'Escape') onClose(); if (event.key === 'ArrowDown') { event.preventDefault(); setActive((value) => Math.min(value + 1, entries.length - 1)); } if (event.key === 'ArrowUp') { event.preventDefault(); setActive((value) => Math.max(0, value - 1)); } if (event.key === 'Enter') { event.preventDefault(); choose(entries[active]); } }} /><kbd>ESC</kbd></label><div className="admin-palette-results" role="listbox" aria-label="Search results">{loading ? <p>Searching…</p> : searchError ? <p role="alert">{searchError}</p> : entries.length ? entries.map((item, index) => <button type="button" role="option" aria-selected={active === index} key={`${item.href}-${item.label}`} onMouseEnter={() => setActive(index)} onClick={() => choose(item)}>{item.icon ? <item.icon size={17} /> : <span className="admin-result-dot" />}<span><strong>{item.label}</strong><small>{item.detail}</small></span><ChevronRight size={15} /></button>) : <p>{query.trim().length < 2 ? 'Jump to a page or type to search your store.' : 'No matching results.'}</p>}</div><footer>↑↓ navigate <span>↵ open</span><span>Ctrl K anytime</span></footer></section></div>;
}

function AdminScreen() {
  const { pathname } = useLocation();
  const splat = pathname.replace(/^\/admin\/?/, '').replace(/\/$/, '');
  const [head, ...rest] = splat.split('/').filter(Boolean);
  const tail = decodeURIComponent(rest.join('/'));
  let page = <Dashboard />;
  if (head === 'products') page = <Products id={tail} />;
  else if (head === 'orders') page = <Orders orderNumber={tail} />;
  else if (head === 'users') page = <UsersPage id={tail} />;
  else if (head === 'customers') page = <Navigate to="/admin/users" replace />;
  else if (head === 'reviews') page = <Reviews />;
  else if (head === 'audit') page = <Audit />;
  else if (head) page = <p>That admin page is not here.</p>;
  return <Gate>{page}</Gate>;
}

export default function AdminApp() {
  usePaper();
  return <AdminScreen />;
}
