import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { checkoutState } from '../../src/cart/checkoutState.js';
import { cartLinesForAccount, discardLegacyUnownedCart } from '../../src/cart/cartOwnership.js';
import { shouldCloseCartForPathChange } from '../../src/cart/cartRoute.js';
import { safeReturnTarget } from '../../src/auth/returnTarget.js';

const drawer = readFileSync(new URL('../../src/cart/CartDrawer.jsx', import.meta.url), 'utf8');
const cartDetails = readFileSync(new URL('../../src/cart/CartDetails.jsx', import.meta.url), 'utf8');
const checkout = readFileSync(new URL('../../src/pages/Checkout.jsx', import.meta.url), 'utf8');
const app = readFileSync(new URL('../../src/App.jsx', import.meta.url), 'utf8');
const navbar = readFileSync(new URL('../../src/sections/Navbar.jsx', import.meta.url), 'utf8');
const cartStore = readFileSync(new URL('../../src/cart/useCart.js', import.meta.url), 'utf8');
const register = readFileSync(new URL('../../src/pages/Register.jsx', import.meta.url), 'utf8');
const accountAuth = readFileSync(new URL('../../src/auth/account.js', import.meta.url), 'utf8');
const studio = readFileSync(new URL('../../src/three/Studio.jsx', import.meta.url), 'utf8');
const modelInspector = readFileSync(new URL('../../src/three/ModelInspector.jsx', import.meta.url), 'utf8');
const authModal = readFileSync(new URL('../../src/components/AuthModal.jsx', import.meta.url), 'utf8');
const orderLookupView = readFileSync(new URL('../../src/pages/OrderLookupView.jsx', import.meta.url), 'utf8');

test('cart Checkout is a native keyboard-operable button that navigates before closing', () => {
  assert.match(drawer, /<button type="button" className="cart-checkout" onClick=\{goToCheckout\}/);
  assert.match(drawer, /const goToCheckout = useCallback\(\(\) => \{\s*navigate\('\/checkout'\);\s*\}, \[navigate\]\)/);
  assert.equal(checkoutState({ lineCount: 1, accountPending: false }), 'ready');
});

test('signed-out visitors see the sign-in prompt instead of cart lines', () => {
  assert.match(drawer, /const signedOut = account\.isSuccess && !account\.data/);
  assert.match(drawer, /Sign in to see your cart/);
  assert.match(drawer, /Boolean\(account\.data\).*!unavailable/);
  assert.match(navbar, /const visibleCartCount = account\.isSuccess && signedIn \? count : 0/);
  assert.match(cartStore, /if \(ownerId\) \{\s*ownerId = null;\s*\/\/ Account-owned lines[\s\S]*?lines = \[\];/);
});

test('cart query state survives the initial pathname effect and closes after a real route change', () => {
  assert.equal(shouldCloseCartForPathChange(null, '/'), false);
  assert.equal(shouldCloseCartForPathChange('/', '/'), false);
  assert.equal(shouldCloseCartForPathChange('/', '/shop'), true);
  assert.match(navbar, /shouldCloseCartForPathChange\(previousPathname\.current, pathname\)/);
  assert.match(app, /cartParamOpen !== cartOpen\) setCartOpen\(cartParamOpen\)/);
});

test('empty cart Browse the shop link navigates without closing before routing', () => {
  assert.match(cartDetails, /<Link to="\/shop" className="route-button">Browse the shop<\/Link>/);
  assert.doesNotMatch(cartDetails, /<Link to="\/shop" className="route-button" onClick=\{onClose\}/);
});

test('sign-in or registration from the cart resumes checkout after cart merge', () => {
  assert.match(app, /<Route path="checkout" element=\{<Checkout \/>\} \/>/);
  assert.match(app, /pathname === '\/checkout'.*Preparing checkout/s);
  assert.match(drawer, /state: \{ from: '\/checkout' \}/);
  assert.match(register, /await adoptUser\(user\);[\s\S]*location\.state\?\.from === '\/checkout'[\s\S]*navigate\(continueCheckout \? '\/checkout'/);
  assert.match(checkout, /paymentMethod: 'cod'/);
  assert.match(checkout, /user\?\.addresses\?\.length > 0/);
});

test('sign-out returns to public browsing instead of triggering the protected-route sign-in modal', () => {
  assert.match(accountAuth, /export function useSignOut\(\)[\s\S]*window\.location\.replace\(`\/\?\$\{params\.toString\(\)\}`\)/);
  assert.match(accountAuth, /releaseUser\(\);[\s\S]*window\.location\.replace/);
});

test('guest order lookup is available from the auth modal and checks order number plus email', () => {
  assert.match(authModal, /lookup: lazy\(\(\) => import\('\.\.\/pages\/OrderLookupView'\)\)/);
  assert.match(authModal, /Find an order/);
  assert.doesNotMatch(authModal, /if \(view !== 'lookup'\)[\s\S]*set\('auth', 'signin'\)/);
  assert.match(orderLookupView, /name="orderNumber"/);
  assert.match(orderLookupView, /name="email"/);
  assert.match(orderLookupView, /api\('\/api\/orders\/lookup'/);
});

test('auth return targets reject external, encoded and javascript redirects', () => {
  const origin = 'http://localhost:5173';
  const fallback = '/account';
  for (const target of [
    '//evil.com', 'https://evil.com', '/\\evil.com', 'javascript:alert(1)',
    '/%2f%2fevil.com', '/%252f%252fevil.com', '/%5cevil.com',
  ]) {
    assert.equal(safeReturnTarget(target, fallback, origin), fallback, target);
  }
  assert.equal(safeReturnTarget('/product/noir?color=maroon&auth=signin#details', fallback, origin), '/product/noir?color=maroon#details');
});

test('route and 3D failures render usable recovery controls instead of blank fallbacks', () => {
  assert.match(app, /class SafeView extends Component/);
  assert.match(app, /This page could not load/);
  assert.match(app, /onClick=\{\(\) => window\.location\.reload\(\)\}>Reload/);
  assert.match(app, /<Link to="\/">Go home<\/Link>/);
  assert.match(studio, /this\.props\.fallback \|\| <mesh>/);
  assert.match(modelInspector, /Suspense fallback=\{<mesh>/);
  assert.match(modelInspector, /Product preview unavailable/);
  assert.match(modelInspector, /setSceneAttempt\(\(attempt\) => attempt \+ 1\)/);
  assert.match(modelInspector, /useGLTF\.clear\(MODEL_URL\)/);
  assert.doesNotMatch(modelInspector, /Suspense fallback=\{null\}/);
});

test('empty checkout redirects with a visible cart message after readiness is known', () => {
  assert.equal(checkoutState({ lineCount: 0, accountPending: false }), 'empty');
  assert.match(checkout, /Your cart is empty\. Add an item before checkout\./);
  assert.match(checkout, /cartState === 'empty'.*<Navigate to="\/\?cart=open"/s);
});

test('signed-in checkout waits for cart merge before treating an empty cart as empty', () => {
  assert.equal(checkoutState({ lineCount: 0, accountPending: true, userId: undefined }), 'loading');
  assert.equal(checkoutState({ lineCount: 0, accountPending: false, userId: 'user-1', syncedUserId: null }), 'loading');
  assert.equal(checkoutState({ lineCount: 2, accountPending: false, userId: 'user-1', syncedUserId: 'user-1' }), 'ready');
  assert.equal(checkoutState({ lineCount: 0, accountPending: false, userId: 'user-1', syncedUserId: null, syncErrorKind: 'merge' }), 'merge-error');
});

test('account-owned cart lines never merge into another account', () => {
  const lines = [{ productId: 'studio-headphones', colorId: 'black', quantity: 1 }];
  assert.deepEqual(cartLinesForAccount(lines, 'account-a', 'account-b'), []);
  assert.deepEqual(cartLinesForAccount(lines, 'account-a', 'account-a'), lines);
  assert.deepEqual(cartLinesForAccount(lines, null, 'account-b'), lines);
  assert.equal(discardLegacyUnownedCart({ lines, ownerId: null }), true);
  assert.equal(discardLegacyUnownedCart({ version: 2, lines, ownerId: null }), false);
  assert.equal(discardLegacyUnownedCart({ lines, ownerId: 'account-a' }), false);
});
