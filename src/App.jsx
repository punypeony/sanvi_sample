import { Component, lazy, Suspense, useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Link, Navigate, Outlet, Route, Routes, useLocation, useNavigate, useSearchParams } from 'react-router';
import { useAccount, useAccountSync } from './auth/account';
import RequireUser from './auth/RequireUser';
import { isStoryPath } from './data/products';
import { useCatalogCache } from './data/useCatalog';
import { COLORWAYS_BY_ID, DEFAULT_COLORWAY_ID } from './three/colorways';
import ShopSkeleton from './shop/ShopSkeleton';
import Navbar from './sections/Navbar';
import AuthModal from './components/AuthModal';
import ReviewPrompt from './components/ReviewPrompt';
import { ScrollTrigger } from './scroll/gsap';
import { useSmoothScroll } from './scroll/useSmoothScroll';
import { useRouteScroll } from './scroll/useRouteScroll';
import { setCartOpen, useCartOpen } from './cart/useCart';
import './App.css';

const Stage = lazy(() => import('./stage/Stage'));
const AdminApp = lazy(() => import('./admin/AdminApp'));
const Home = lazy(() => import('./pages/Home'));
const Shop = lazy(() => import('./pages/Shop'));
const Product = lazy(() => import('./pages/Product'));
const Checkout = lazy(() => import('./pages/Checkout'));
const Account = lazy(() => import('./pages/Account'));
const OrderStatus = lazy(() => import('./pages/OrderStatus'));
const NotFound = lazy(() => import('./pages/NotFound'));

const STORAGE_KEY = 'noir-color';

class SafeView extends Component {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    if (!this.state.failed) return this.props.children;
    return <section className="route-error-state" role="alert"><p className="route-kicker">Something went wrong</p><h1>This page could not load.</h1><button type="button" onClick={() => window.location.reload()}>Reload</button><Link to="/">Go home</Link></section>;
  }
}

function RouteContent({ context }) {
  const { pathname } = useLocation();
  return <SafeView key={pathname}><Suspense fallback={<RouteFallback />}><Outlet context={context} /></Suspense></SafeView>;
}

function StageFailure() {
  return <div className="stage-static-fallback" role="status"><span>Product preview unavailable</span><button type="button" onClick={() => window.location.reload()}>Retry</button></div>;
}

function readInitialColor() {
  try {
    const path = window.location.pathname;
    const onShop = path === '/shop' || path === '/shop/';
    const fromUrl = new URLSearchParams(window.location.search).get('color');
    // /shop?color= is a catalog filter. It must not become the model color.
    if (!onShop && fromUrl && COLORWAYS_BY_ID[fromUrl]) return fromUrl;
    const saved = window.localStorage.getItem(STORAGE_KEY);
    if (saved && COLORWAYS_BY_ID[saved]) return saved;
  } catch {
    /* storage can be blocked; fall through to the default */
  }
  return DEFAULT_COLORWAY_ID;
}

function RouteFallback() {
  const { pathname } = useLocation();
  if (pathname === '/shop') return <ShopSkeleton />;
  if (pathname === '/checkout') return <article className="route-page"><p className="route-kicker">Checkout</p><h1>Preparing checkout</h1><p className="route-lead" role="status">Loading your saved cart and Cash on Delivery form…</p></article>;
  return <p className="sr-only">Loading</p>;
}

function CatalogSync() {
  useCatalogCache();
  return null;
}

function AccountSync() {
  useAccountSync();
  return null;
}

function LegacyCartRedirect() {
  const location = useLocation();
  return <Navigate to={{ pathname: '/', search: '?cart=open' }} replace state={location.state} />;
}

function AdminEntry() {
  const account = useAccount();
  const location = useLocation();
  if (location.pathname === '/admin/login') return <Navigate to="/admin" replace />;
  if (account.isPending) return <p className="admin-boot" role="status">Checking your account…</p>;
  if (!account.data) {
    return <Navigate to="/?auth=signin" replace state={{ from: `${location.pathname}${location.search}${location.hash}` }} />;
  }
  return <AdminApp />;
}

function Shell() {
  const location = useLocation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { pathname } = location;
  const [params, setParams] = useSearchParams();
  const cartOpen = useCartOpen();
  const cartParamOpen = params.get('cart') === 'open';
  const cartStateReady = useRef(false);
  const lastCartParam = useRef(cartParamOpen);
  const lastDrawerState = useRef(cartOpen);
  const [colorId, setColorId] = useState(readInitialColor);
  const story = isStoryPath(pathname);

  useSmoothScroll();
  useRouteScroll(pathname);

  useEffect(() => {
    const onAuthRequired = () => {
      if (new URLSearchParams(location.search).get('auth') === 'signin') return;
      queryClient.setQueryData(['account'], null);
      const from = `${location.pathname}${location.search}${location.hash}`;
      const next = new URLSearchParams(location.search);
      next.set('auth', 'signin');
      navigate(`${location.pathname}?${next.toString()}${location.hash}`, { state: { from } });
    };
    window.addEventListener('sanvi:auth-required', onAuthRequired);
    return () => window.removeEventListener('sanvi:auth-required', onAuthRequired);
  }, [location, navigate, queryClient]);

  useEffect(() => {
    const urlChanged = cartParamOpen !== lastCartParam.current;
    const drawerChanged = cartOpen !== lastDrawerState.current;
    lastCartParam.current = cartParamOpen;
    lastDrawerState.current = cartOpen;

    if (!cartStateReady.current) {
      cartStateReady.current = true;
      if (cartParamOpen !== cartOpen) setCartOpen(cartParamOpen);
      return;
    }

    if (urlChanged) {
      if (cartOpen !== cartParamOpen) setCartOpen(cartParamOpen);
      return;
    }

    if (!drawerChanged) return;
    const next = new URLSearchParams(params);
    if (cartOpen) next.set('cart', 'open');
    else next.delete('cart');
    if (next.toString() !== params.toString()) setParams(next, { replace: !cartOpen });
  }, [cartOpen, cartParamOpen, params, setParams]);

  useEffect(() => {
    document.fonts?.ready.then(() => ScrollTrigger.refresh());
  }, []);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, colorId);
    } catch {
      /* ignore */
    }
  }, [colorId]);

  // ?color= belongs to the model. The shop owns its own query string,
  // so the model color is not written on /shop.
  useEffect(() => {
    if (!story) return undefined;
    if (params.get('color') === colorId) return undefined;
    const next = new URLSearchParams(params);
    next.set('color', colorId);
    setParams(next, { replace: true, state: location.state });
    return undefined;
  }, [story, colorId, params, setParams, location.state]);

  return (
    <>
      <CatalogSync />
      <AccountSync />
      <a href="#main" className="skip-link">
        Skip to content
      </a>
      <Navbar />
      <AuthModal />
      <ReviewPrompt />
      <p id="route-announcer" className="sr-only" aria-live="polite" />
      {story && (
        <SafeView key={pathname}><Suspense fallback={<StageFailure />}>
          <Stage colorId={colorId} />
        </Suspense></SafeView>
      )}
      <main id="main" className="page">
        <RouteContent context={{ colorId, onColorChange: setColorId }} />
      </main>
    </>
  );
}

export default function App() {
  return (
    <Routes>
      <Route
        path="admin/*"
        element={(
          <SafeView>
            <Suspense fallback={<p className="admin-boot">Loading admin</p>}>
              <AdminEntry />
            </Suspense>
          </SafeView>
        )}
      />
      <Route element={<Shell />}>
        <Route index element={<Home />} />
        <Route path="shop" element={<Shop />} />
        <Route path="products/:slug" element={<Product />} />
        <Route path="cart" element={<LegacyCartRedirect />} />
        <Route path="checkout" element={<Checkout />} />
        <Route path="login" element={<LegacyAuth view="signin" />} />
        <Route path="signin" element={<LegacyAuth view="signin" />} />
        <Route path="register" element={<LegacyAuth view="register" />} />
        <Route path="forgot" element={<LegacyAuth view="forgot" />} />
        <Route path="forgot-password" element={<LegacyAuth view="forgot" />} />
        <Route path="reset" element={<LegacyAuth view="reset" />} />
        <Route path="reset-password" element={<LegacyAuth view="reset" />} />
        <Route path="account" element={<RequireUser><Account /></RequireUser>} />
        <Route path="orders" element={<OrderStatus />} />
        <Route path="orders/:orderNumber" element={<OrderStatus />} />
        <Route path="*" element={<NotFound />} />
      </Route>
    </Routes>
  );
}

function LegacyAuth({ view }) {
  const location = useLocation();
  const query = new URLSearchParams(location.search);
  const resetToken = query.get('token');
  query.delete('token');
  query.set('auth', view);
  return <Navigate to={`/?${query.toString()}`} replace state={resetToken ? { resetToken } : location.state} />;
}
