import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import process from 'node:process';
import { chromium } from 'playwright';

const BASE = process.env.E2E_BASE_URL || 'http://localhost:5173';
const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const browser = await chromium.launch({ headless: true, executablePath: CHROME, args: ['--no-sandbox'] });
const xss = '<img src=x onerror="window.__xss=1"><svg onload="window.__xss=2">';
const product = {
  id: 'travel-case', slug: 'travel-case', name: `Travel case ${xss}`, tagline: `Made for travel ${xss}`,
  price: 49, compareAtPrice: null, category: 'accessories', featured: true, flagship: false, placeholder: true,
  features: ['Protective shell'], specs: [], rating: 5, reviewCount: 1,
  images: [{ id: 'case', alt: `Case ${xss}`, src: '' }], relatedIds: [], fitsIds: [],
  colorways: [{ id: 'black', name: `Black ${xss}`, price: 49, stock: 'in_stock', stockCount: 8 }],
};
const review = { id: 'review-xss', rating: 5, authorName: `Reviewer ${xss}`, colorway: 'black', text: `Review ${xss}` };
const adminUser = { id: 'admin-e2e', name: 'Admin QA', email: 'admin@gmail.com', role: 'admin', addresses: [], phone: '' };
const customer = { id: 'customer-e2e', name: 'Customer QA', email: 'customer@gmail.com', role: 'customer', addresses: [], phone: '' };
const cartLine = { productId: product.id, colorId: 'black', quantity: 1 };
let errors;

before(() => { errors = []; });
after(async () => { await browser.close(); });

async function makePage({ role = 'guest', seededCart = false, fail = new Map(), userOverride = null, orderResponse = null, lookupResponse = null, adminOrderFixture = null, adminSearchXss = false, adminSearchRace = false } = {}) {
  let resolveSlowRequest;
  const slowStarted = new Promise((resolve) => { resolveSlowRequest = resolve; });
  let releaseSlowRequest;
  const slowGate = new Promise((resolve) => { releaseSlowRequest = resolve; });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  await context.addInitScript(() => { window.__xss = 0; });
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route((url) => new URL(url).pathname.startsWith('/api/'), async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname;
    const method = req.method();
    const key = `${method} ${path}`;
    if (fail.has(key)) {
      const mode = fail.get(key);
      if (mode === 'offline') return route.abort('failed');
      if (mode === 'slow') {
        resolveSlowRequest();
        await slowGate;
        return route.fulfill({ json: { ok: true, message: 'If that email is registered, a reset link is ready.' } });
      }
      const code = mode === 400 || mode === 422 ? 'VALIDATION_ERROR' : mode === 401 ? 'UNAUTHENTICATED' : mode === 403 ? 'FORBIDDEN' : mode === 404 ? 'NOT_FOUND' : mode === 409 ? 'CONFLICT' : mode === 429 ? 'RATE_LIMITED' : 'INTERNAL_ERROR';
      const message = mode === 400 || mode === 422 ? 'Check this information and try again.' : mode === 409 ? 'The item changed. Refresh and try again.' : mode === 429 ? 'Too many attempts, try again in a few minutes' : 'Something went wrong. Please try again.';
      return route.fulfill({ status: mode, contentType: 'application/json', body: JSON.stringify({ error: { code, message } }) });
    }
    if (path === '/api/auth/csrf') return route.fulfill({ json: { token: 'qa-csrf' } });
    if (path === '/api/auth/me') return role === 'guest'
      ? route.fulfill({ status: 401, json: { error: { code: 'UNAUTHENTICATED', message: 'Please sign in to continue.' } } })
      : route.fulfill({ json: userOverride || (role === 'admin' ? adminUser : customer) });
    if (path === '/api/auth/login' && method === 'POST') return route.fulfill({ json: role === 'admin' ? adminUser : customer });
    if (path === '/api/products' && method === 'GET') return route.fulfill({ json: { products: [product], colors: [{ id: 'black', name: 'Black', count: 1 }], total: 1, pages: 1, page: 1 } });
    if (path === `/api/products/${product.slug}`) return route.fulfill({ json: { product, related: [], fits: [] } });
    if (path === `/api/products/${product.slug}/reviews` && method === 'GET') return route.fulfill({ json: {
      reviews: [review], myReview: null, canReview: false, isAdmin: false, rating: 5, reviewCount: 1,
      distribution: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 1 }, page: 1, pages: 1, total: 1, placeholder: true,
    } });
    if (path === '/api/cart/merge') return route.fulfill({ json: { lines: seededCart ? [cartLine] : [] } });
    if (path === '/api/cart' && method === 'GET') return route.fulfill({ json: { lines: seededCart ? [cartLine] : [] } });
    if (path === '/api/cart' && method === 'PUT') return route.fulfill({ json: { lines: JSON.parse(req.postData() || '{}').lines || [] } });
    if (path === '/api/account/orders') return route.fulfill({ json: { orders: [] } });
    if (path === '/api/orders' && method === 'POST') return orderResponse
      ? route.fulfill({ status: 201, json: orderResponse })
      : route.fulfill({ status: 409, json: { error: { code: 'CONFLICT', message: 'The item changed. Refresh and try again.' } } });
    if (path === '/api/orders/lookup' && method === 'POST') return route.fulfill({ json: lookupResponse || { orderNumber: 'NOIR-1234', email: 'customer@gmail.com', items: [], subtotal: 0, shipping: 0, total: 0, status: 'pending' } });
    if (path.startsWith('/api/admin/')) {
      if (path === '/api/admin/dashboard') {
        const days = Number(url.searchParams.get('days')) || 30;
        const today = new Date();
        const series = Array.from({ length: days }, (_, index) => {
          const date = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() - (days - index - 1)));
          return { date: date.toISOString().slice(0, 10), orderCount: 0, total: 0 };
        });
        return route.fulfill({ json: {
          byStatus: { pending: 0, confirmed: 0, packed: 0, shipped: 0, delivered: 0, cancelled: 0 },
          kpis: { booked: { current: 0, previous: 0 }, toCollect: { current: 0, previous: 0 }, collected: { current: 0, previous: 0 }, orders: { current: 0, previous: 0 } },
          series, recentOrders: [], toDo: { orders: [], reviews: [], lowStock: [] },
          errors: { activity: false, recentOrders: false, pipeline: false, toDo: { orders: false, reviews: false, stock: false } }, lastOrderAt: null,
        } });
      }
      if (path === '/api/admin/orders' && method === 'GET') {
        if (adminSearchXss && url.searchParams.has('q')) return route.fulfill({ json: { orders: [adminOrderFixture] } });
        return route.fulfill({ json: { orders: adminOrderFixture ? [adminOrderFixture] : [] } });
      }
      if (path.startsWith('/api/admin/orders/')) {
        if (method === 'PATCH') return route.fulfill({ json: { order: { ...adminOrderFixture, status: 'confirmed' }, transitions: ['packed'] } });
        return route.fulfill({ json: { order: adminOrderFixture, transitions: ['confirmed'] } });
      }
      if (path === '/api/admin/reviews') return route.fulfill({ json: { reviews: [] } });
      if (path === '/api/admin/users' && method === 'GET') return route.fulfill({ json: { users: [], total: 0, pages: 1, page: 1 } });
      if (path === '/api/admin/products') {
        if (adminSearchRace && url.searchParams.has('q')) {
          const term = url.searchParams.get('q');
          await new Promise((resolve) => setTimeout(resolve, term === 'slow' ? 700 : 20));
          return route.fulfill({ json: { products: [{ ...product, name: term === 'slow' ? 'Slow stale result' : 'Fast fresh result' }] } });
        }
        return route.fulfill({ json: { products: adminSearchXss && url.searchParams.has('q') ? [product] : [] } });
      }
      if (path === '/api/admin/audit') return route.fulfill({ json: { entries: [] } });
      return route.fulfill({ json: {} });
    }
    return route.fulfill({ status: 404, json: { error: { code: 'NOT_FOUND', message: 'Not found' } } });
  });
  return { context, page, slowStarted, releaseSlowRequest };
}

async function open(page, path = '/') {
  await page.goto(`${BASE}${path}`, { waitUntil: 'domcontentloaded' });
  await page.locator('body').waitFor({ state: 'attached' });
  await page.waitForTimeout(100);
}

test('XSS payloads in catalog, reviews, and URL state render inertly', async () => {
  const { context, page } = await makePage();
  await open(page, `/shop?search=${encodeURIComponent(xss)}&page=-1&sort=${encodeURIComponent('<script>1</script>')}&auth=bogus#${encodeURIComponent(xss)}`);
  assert.equal(await page.locator('.auth-modal').count(), 0, 'unknown auth view must not open a dialog');
  assert.equal(await page.evaluate(() => window.__xss), 0);
  assert.equal(await page.locator('img[src="x"]').count(), 0);
  await open(page, `/products/${product.slug}`);
  await page.locator('#reviews').scrollIntoViewIfNeeded();
  await page.getByText(`Review ${xss}`, { exact: true }).waitFor();
  assert.equal(await page.evaluate(() => window.__xss), 0);
  assert.equal(await page.locator('img[src="x"]').count(), 0);
  const unsafeAttrs = await page.locator('[onerror],[onload]').count();
  assert.equal(unsafeAttrs, 0);
  assert.ok(errors.length === 0, `browser console exceptions: ${errors.join('; ')}`);
  await context.close();
});

test('XSS stays inert in order confirmation, guest lookup results, admin order details, and palette results', async () => {
  const poisonedOrder = {
    orderNumber: 'NOIR-XSS-01', email: `qa${xss}@gmail.com`, phone: '09171234567',
    items: [{ productId: product.id, name: `Headphones ${xss}`, colorId: 'black', colorName: xss, unitPrice: 49, quantity: 1 }],
    shippingAddress: { name: xss, line1: xss, city: xss, region: xss, postal: '1000', country: xss },
    subtotal: 49, shipping: 12, total: 61, status: 'pending', paymentMethod: 'cod', paymentStatus: 'pending',
    createdAt: '2026-11-30T00:00:00.000Z', notes: [{ text: xss, authorName: xss, createdAt: '2026-11-30T00:00:00.000Z' }],
  };
  const checkout = await makePage({ role: 'customer', seededCart: true, orderResponse: poisonedOrder });
  await open(checkout.page, '/checkout');
  await checkout.page.locator('input[name="name"]').fill('Browser QA');
  await checkout.page.locator('input[name="email"]').fill('customer@gmail.com');
  await checkout.page.locator('input[name="phone"]').fill('09171234567');
  await checkout.page.locator('input[name="line1"]').fill('1 Test Street');
  await checkout.page.locator('input[name="city"]').fill('Manila');
  await checkout.page.locator('input[name="region"]').fill('Metro Manila');
  await checkout.page.locator('input[name="postal"]').fill('1000');
  await checkout.page.locator('input[name="country"]').fill('Philippines');
  await checkout.page.getByRole('button', { name: 'Place order' }).click();
  await checkout.page.getByRole('heading', { name: 'Order received' }).waitFor();
  assert.equal(await checkout.page.evaluate(() => window.__xss), 0);
  assert.equal(await checkout.page.locator('[onerror],[onload]').count(), 0);
  await checkout.context.close();

  const lookup = await makePage({ lookupResponse: poisonedOrder });
  await open(lookup.page, '/?auth=lookup');
  await lookup.page.locator('.auth-modal-view input[name="orderNumber"]').fill(poisonedOrder.orderNumber);
  await lookup.page.locator('.auth-modal-view input[name="email"]').fill('qa@gmail.com');
  await lookup.page.getByRole('button', { name: 'Look up order' }).click();
  await lookup.page.getByRole('heading', { name: poisonedOrder.orderNumber }).waitFor();
  assert.equal(await lookup.page.evaluate(() => window.__xss), 0);
  assert.equal(await lookup.page.locator('[onerror],[onload]').count(), 0);
  await lookup.context.close();

  const admin = await makePage({ role: 'admin', adminOrderFixture: poisonedOrder, adminSearchXss: true });
  await open(admin.page, '/admin/orders');
  await admin.page.getByRole('link', { name: poisonedOrder.orderNumber }).waitFor();
  assert.equal(await admin.page.evaluate(() => window.__xss), 0);
  await admin.page.getByRole('link', { name: poisonedOrder.orderNumber }).click();
  await admin.page.getByRole('button', { name: 'Mark confirmed' }).waitFor();
  assert.match(await admin.page.locator('.admin-route-content').innerText(), /Headphones/);
  await admin.page.getByRole('button', { name: 'Mark confirmed' }).click();
  await admin.page.getByText('Marked confirmed.').waitFor();
  await admin.page.locator('.admin-search-trigger').click();
  await admin.page.getByPlaceholder(/Search pages, products/).fill('danger');
  await admin.page.getByText(`Travel case ${xss}`, { exact: true }).waitFor();
  assert.equal(await admin.page.evaluate(() => window.__xss), 0);
  assert.equal(await admin.page.locator('[onerror],[onload]').count(), 0);
  await admin.context.close();
});

test('guest auth views preserve route context, remain interactive, and recover from offline failures', async () => {
  const { context, page } = await makePage({ fail: new Map([['POST /api/auth/forgot', 'offline']]) });
  await open(page, '/products/travel-case?auth=signin');
  const dialog = page.getByRole('dialog', { name: 'Sign in' });
  await dialog.waitFor();
  await dialog.getByRole('link', { name: 'Create account' }).click();
  await page.getByRole('heading', { name: 'Create an account' }).waitFor();
  await page.getByRole('link', { name: 'Forgot password' }).click();
  await page.getByRole('heading', { name: 'Reset password' }).waitFor();
  const email = page.locator('.auth-modal-view input[name="email"]');
  await email.click();
  await email.pressSequentially('malabon@gmail.com');
  assert.equal(await email.inputValue(), 'malabon@gmail.com');
  await page.getByRole('button', { name: 'Send reset link' }).click();
  await page.getByText('Your email is still here; please try again.').waitFor().catch(async (error) => { throw new Error(`${error.message}\n${(await page.locator('body').innerText()).slice(-800)}`); });
  assert.equal(await email.inputValue(), 'malabon@gmail.com');
  assert.equal(await page.getByRole('button', { name: 'Send reset link' }).isDisabled(), false);
  await page.getByRole('button', { name: 'Close dialog' }).click();
  assert.equal(new URL(page.url()).pathname, '/products/travel-case');
  assert.equal(new URL(page.url()).searchParams.has('auth'), false);
  await context.close();
});

test('auth email stays stable across typing, paste, autofill, composition, view changes, and failure', async () => {
  const { context, page } = await makePage({ fail: new Map([['POST /api/auth/forgot', 422]]) });
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await open(page, '/?auth=signin');
  const email = page.locator('.auth-modal-view input[name="email"]');
  await email.fill('typedqa@gmail.com');
  assert.equal(await email.inputValue(), 'typedqa@gmail.com');

  await page.evaluate(() => navigator.clipboard.writeText('pasteqa@gmail.com'));
  await email.click();
  await email.press('Control+A');
  await email.press('Control+V');
  assert.equal(await email.inputValue(), 'pasteqa@gmail.com');

  await page.evaluate(() => {
    const input = document.querySelector('.auth-modal-view input[name="email"]');
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setValue.call(input, 'autofillqa@gmail.com');
    input.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertReplacementText', data: 'autofillqa@gmail.com' }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
  assert.equal(await email.inputValue(), 'autofillqa@gmail.com');

  await page.evaluate(() => {
    const input = document.querySelector('.auth-modal-view input[name="email"]');
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    input.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true, data: '' }));
    setValue.call(input, 'imeqa@gmail.com');
    input.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertCompositionText', data: 'imeqa@gmail.com', isComposing: true }));
    input.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: 'imeqa@gmail.com' }));
    input.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertFromComposition', data: 'imeqa@gmail.com' }));
  });
  assert.equal(await email.inputValue(), 'imeqa@gmail.com');
  await page.getByRole('link', { name: 'Create account' }).first().click();
  const registerEmail = page.locator('.auth-modal-view input[name="email"]');
  await page.getByRole('heading', { name: 'Create an account' }).waitFor();
  assert.equal(await registerEmail.inputValue(), 'imeqa@gmail.com');
  await page.locator('.auth-modal-links').getByRole('link', { name: 'Forgot password' }).click();
  const forgotEmail = page.locator('.auth-modal-view input[name="email"]');
  await page.getByRole('heading', { name: 'Reset password' }).waitFor();
  assert.equal(await forgotEmail.inputValue(), 'imeqa@gmail.com');
  await forgotEmail.fill('preservedqa@gmail.com');
  await page.getByRole('button', { name: 'Send reset link' }).click();
  await page.locator('#forgot-email-error').filter({ hasText: 'Check the email and try again.' }).waitFor();
  assert.equal(await forgotEmail.inputValue(), 'preservedqa@gmail.com');
  await context.close();
});

test('auth modal, cart drawer, and checkout fit the supported viewport matrix', async () => {
  const { context, page } = await makePage();
  for (const width of [390, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await open(page, '/?auth=signin');
    const modal = page.getByRole('dialog', { name: 'Sign in' });
    await modal.waitFor();
    let rect = await modal.boundingBox();
    assert.ok(rect && rect.x >= 0 && rect.x + rect.width <= width + 1, `auth modal fits at ${width}px: ${JSON.stringify(rect)}`);
    await page.getByRole('button', { name: 'Close dialog' }).click();
  }
  await context.close();

  for (const width of [390, 768, 1024, 1440]) {
    const signedIn = await makePage({ role: 'customer', seededCart: false });
    const cartPage = signedIn.page;
    await cartPage.setViewportSize({ width, height: 900 });
    await open(cartPage, '/shop');
    await cartPage.getByRole('button', { name: 'Add to cart' }).first().click();
    const drawer = cartPage.getByRole('dialog', { name: 'Shopping cart' });
    await drawer.waitFor();
    await cartPage.waitForTimeout(300);
    const drawerRect = await drawer.boundingBox();
    assert.ok(drawerRect && drawerRect.x >= 0 && drawerRect.x + drawerRect.width <= width + 1, `cart drawer fits at ${width}px: ${JSON.stringify(drawerRect)}`);
    await cartPage.getByRole('button', { name: /checkout/i }).click();
    await cartPage.getByRole('heading', { name: 'Checkout' }).waitFor();
    assert.ok(await cartPage.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), `checkout has no horizontal overflow at ${width}px`);
    await signedIn.context.close();
  }
});

test('signed-in cart opens after shop add, checkout handles conflict with values preserved', async () => {
  const { context, page } = await makePage({ role: 'customer', seededCart: false });
  await open(page, '/shop');
  await page.getByRole('button', { name: /add to cart/i }).click();
  const cart = page.getByRole('dialog', { name: 'Shopping cart' });
  await cart.waitFor();
  await cart.locator('.cart-line-name').getByText(product.name, { exact: true }).waitFor();
  assert.equal(await page.evaluate(() => window.__xss), 0);
  assert.equal(await cart.locator('img[src="x"], [onerror], [onload]').count(), 0);
  await page.getByRole('button', { name: /checkout/i }).click();
  await page.getByRole('heading', { name: 'Checkout' }).waitFor();
  await page.locator('.cart-line-name').getByText(product.name, { exact: true }).waitFor();
  assert.equal(await page.locator('img[src="x"], [onerror], [onload]').count(), 0);
  await page.getByLabel('Name').fill('Guest Buyer');
  await page.getByLabel('Email').fill('buyer@gmail.com');
  await page.getByLabel('Philippine mobile number').fill('09171234567');
  await page.getByLabel('Address').fill('1 Sample Street');
  await page.getByLabel('City').fill('Manila');
  await page.getByLabel('Region').fill('NCR');
  await page.getByLabel('Postal code').fill('1000');
  await page.getByRole('button', { name: 'Place order' }).click();
  await page.getByRole('alert').filter({ hasText: 'item changed' }).waitFor();
  assert.equal(await page.getByLabel('Address').inputValue(), '1 Sample Street');
  assert.equal(await page.getByRole('button', { name: 'Place order' }).isDisabled(), false);
  await context.close();
});

test('admin route renders customer denial and admin palette; navigation remains usable', async () => {
  const denied = await makePage({ role: 'customer' });
  await open(denied.page, '/admin');
  await denied.page.getByRole('heading', { name: /You don.t have access/i }).waitFor();
  await denied.page.getByRole('link', { name: 'Return to the store' }).waitFor();
  await denied.context.close();

  const allowed = await makePage({ role: 'admin' });
  await open(allowed.page, '/admin');
  await allowed.page.getByRole('heading', { name: 'Overview' }).waitFor().catch(async (error) => { throw new Error(`${error.message}\n${(await allowed.page.locator('body').innerText()).slice(0, 1000)}`); });
  await allowed.page.locator('.admin-search-trigger').evaluate((button) => button.click());
  await allowed.page.getByRole('dialog', { name: 'Search admin workspace' }).waitFor();
  const search = allowed.page.getByPlaceholder(/Search pages, products/);
  await search.fill('users');
  await search.fill('no matching item');
  await allowed.page.getByText('No matching results.').waitFor();
  await allowed.page.keyboard.press('Escape');
  await allowed.page.getByRole('dialog', { name: 'Search admin workspace' }).waitFor({ state: 'detached' });
  assert.equal(await allowed.page.locator('body').innerText().then((text) => /\b(undefined|null|NaN|\[object Object\])\b/.test(text)), false);
  await allowed.context.close();
});

test('command palette discards stale search responses after rapid typing', async () => {
  const { context, page } = await makePage({ role: 'admin', adminSearchRace: true });
  await open(page, '/admin');
  await page.locator('.admin-search-trigger').click();
  const search = page.getByPlaceholder(/Search pages, products/);
  await search.fill('slow');
  await page.waitForTimeout(300);
  await search.fill('fast');
  await page.getByText('Fast fresh result', { exact: true }).waitFor();
  await page.waitForTimeout(800);
  assert.equal(await page.getByText('Slow stale result', { exact: true }).count(), 0);
  await context.close();
});

test('offline product fetch has a retry path and route/query deep links do not render raw errors', async () => {
  const { context, page } = await makePage({ fail: new Map([['GET /api/products', 'offline']]) });
  await open(page, '/shop?page=99999999&sort=%3Cscript%3E');
  await page.getByRole('button', { name: 'Try again' }).waitFor();
  const body = await page.locator('body').innerText();
  assert.doesNotMatch(body, /undefined|null|NaN|\[object Object\]|\bat\s+.*\.js:\d+/);
  await page.getByRole('link', { name: /Home/i }).first().click().catch(() => {});
  await context.close();
});

test('offline admin user creation keeps form values and returns to an enabled retry state', async () => {
  const { context, page } = await makePage({ role: 'admin', fail: new Map([['POST /api/admin/users', 'offline']]) });
  await open(page, '/admin/users/new');
  await page.getByRole('heading', { name: 'Create account' }).waitFor();
  await page.getByLabel('Name').fill('QA New User');
  await page.locator('input[name="email"]').first().fill('qacustomer@gmail.com');
  await page.locator('input[type="password"]').fill('qa-password-long-123');
  await page.getByRole('button', { name: 'Create user' }).click();
  await page.getByText('We could not reach the server. Check your connection and try again.', { exact: true }).first().waitFor();
  assert.equal(await page.getByLabel('Name').inputValue(), 'QA New User');
  assert.equal(await page.locator('input[name="email"]').first().inputValue(), 'qacustomer@gmail.com');
  assert.equal(await page.locator('input[type="password"]').inputValue(), 'qa-password-long-123');
  assert.equal(await page.getByRole('button', { name: 'Create user' }).isDisabled(), false);
  await context.close();
});

test('unauthenticated sign-in failure shows friendly text and preserves input', async () => {
  const { context, page } = await makePage({ fail: new Map([['POST /api/auth/login', 401]]) });
  await open(page, '/?auth=signin');
  const email = page.locator('.auth-modal-view input[name="email"]');
  const password = page.locator('.auth-modal-view input[name="password"]');
  await email.fill('customer@example.com');
  await password.fill('wrong-password-value');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.getByRole('alert').filter({ hasText: 'Please sign in to continue.' }).waitFor();
  assert.equal(await email.inputValue(), 'customer@example.com');
  assert.equal(await password.inputValue(), 'wrong-password-value');
  assert.equal(await page.getByRole('button', { name: 'Sign in', exact: true }).isDisabled(), false);
  await context.close();
});

test('a slow forgot-password request prevents double submit and preserves its email', async () => {
  const { context, page, slowStarted, releaseSlowRequest } = await makePage({ fail: new Map([['POST /api/auth/forgot', 'slow']]) });
  await open(page, '/?auth=forgot');
  const email = page.locator('.auth-modal-view input[name="email"]');
  await email.click();
  await email.pressSequentially('malabon@gmail.com');
  assert.equal(await email.inputValue(), 'malabon@gmail.com');
  const submit = page.locator('.auth-modal-view button[type="submit"]');
  await submit.evaluate((button) => button.click());
  await slowStarted;
  await page.waitForTimeout(100);
  const pendingDisabled = await submit.isDisabled();
  releaseSlowRequest();
  assert.equal(pendingDisabled, true);
  await page.getByRole('status').filter({ hasText: 'If that email is registered' }).waitFor();
  await page.getByRole('status').filter({ hasText: 'If that email is registered' }).waitFor();
  assert.equal(await email.inputValue(), 'malabon@gmail.com');
  assert.equal(await submit.isDisabled(), false);
  await context.close();
});

test('401 during an account edit opens sign-in and returns to the same page after reauthentication', async () => {
  const { context, page } = await makePage({ role: 'customer', fail: new Map([['PATCH /api/account', 401]]) });
  await open(page, '/account');
  await page.getByRole('heading', { name: 'Customer QA' }).waitFor();
  await page.getByLabel('Name').fill('Updated customer name');
  await page.getByRole('button', { name: 'Save name' }).click();
  await page.getByRole('dialog', { name: 'Sign in' }).waitFor();
  assert.equal(new URL(page.url()).pathname, '/account');
  await page.locator('.auth-modal-view input[name="email"]').fill('customer@example.com');
  await page.locator('.auth-modal-view input[name="password"]').fill('qa-password-value');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.getByRole('heading', { name: 'Customer QA' }).waitFor();
  assert.equal(new URL(page.url()).pathname, '/account');
  assert.equal(await page.getByRole('dialog', { name: 'Sign in' }).count(), 0);
  await context.close();
});

test('account profile/address and admin audit data render XSS payloads as text', async () => {
  const maliciousUser = {
    ...customer,
    name: `Account ${xss}`,
    addresses: [{ label: `Home ${xss}`, line1: `Address ${xss}`, city: 'Manila', region: 'NCR', postal: '1000', country: 'Philippines' }],
  };
  const account = await makePage({ role: 'customer', userOverride: maliciousUser });
  await open(account.page, '/account');
  await account.page.getByRole('heading', { name: `Account ${xss}` }).waitFor();
  assert.equal(await account.page.evaluate(() => window.__xss), 0);
  assert.equal(await account.page.locator('img[src="x"], [onerror], [onload]').count(), 0);
  await account.context.close();

  const admin = await makePage({ role: 'admin' });
  await admin.page.route((url) => new URL(url).pathname === '/api/admin/audit', async (route) => route.fulfill({
    json: { entries: [{ id: 'audit-xss', action: `Action ${xss}`, target: `Target ${xss}`, actor: `Actor ${xss}`, before: '', after: '' }] },
  }));
  await open(admin.page, '/admin/audit');
  await admin.page.getByText(`Action ${xss}`, { exact: true }).waitFor();
  assert.equal(await admin.page.evaluate(() => window.__xss), 0);
  assert.equal(await admin.page.locator('img[src="x"], [onerror], [onload]').count(), 0);
  await admin.context.close();
});

test('account error states stay friendly and preserve input for API status codes', async () => {
  const expected = new Map([
    [400, 'Check this information and try again.'],
    [403, 'You do not have permission to do that.'],
    [404, 'That page or item could not be found.'],
    [409, 'The item changed. Refresh and try again.'],
    [422, 'Check this information and try again.'],
    [429, 'Too many attempts, try again in a few minutes'],
    [500, 'Something went wrong. Please try again.'],
    [503, 'Something went wrong. Please try again.'],
  ]);
  for (const [status, message] of expected) {
    const { context, page } = await makePage({ role: 'customer', fail: new Map([['PATCH /api/account', status]]) });
    await open(page, '/account');
    await page.getByRole('heading', { name: 'Customer QA' }).waitFor();
    const name = page.locator('#profile input[name="name"]');
    await name.fill(`Updated for ${status}`);
    await page.getByRole('button', { name: 'Save name' }).click();
    await page.getByRole('alert').filter({ hasText: message }).waitFor();
    assert.equal(await name.inputValue(), `Updated for ${status}`);
    await context.close();
  }
});
