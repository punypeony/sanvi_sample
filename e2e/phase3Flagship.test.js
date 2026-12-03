import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { chromium } from 'playwright';
import process from 'node:process';

const base = process.env.E2E_BASE_URL || 'http://localhost:5173';
const chromePath = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const browser = await chromium.launch({ headless: true, executablePath: chromePath, args: ['--no-sandbox'] });

after(async () => browser.close());

const realReviews = [
  { id: 'noir-review-1', rating: 5, authorName: 'Avery', verifiedPurchase: true, createdAt: '2026-11-20T10:00:00.000Z', text: 'Clear, balanced sound.' },
  { id: 'noir-review-2', rating: 4, authorName: 'Jordan', verifiedPurchase: true, createdAt: '2026-11-18T10:00:00.000Z', text: 'Comfortable on long trips.' },
];

function reviewPayload(role, reviews = realReviews) {
  const count = reviews.length;
  const total = reviews.reduce((sum, item) => sum + item.rating, 0);
  const distribution = Object.fromEntries([1, 2, 3, 4, 5].map((star) => [star, reviews.filter((item) => item.rating === star).length]));
  return {
    reviews,
    myReview: role === 'reviewed' ? { id: 'mine', rating: 4, text: 'My Noir review.', status: 'published', verifiedPurchase: true, createdAt: '2026-11-22T10:00:00.000Z' } : null,
    canReview: role === 'eligible',
    isAdmin: role === 'admin',
    rating: count ? total / count : null,
    reviewCount: count,
    distribution,
    page: 1,
    pages: 1,
    total: count,
    placeholder: true,
  };
}

function productPayload(reviews = realReviews) {
  return {
    product: {
      id: 'noir-over-ear', slug: 'noir', name: 'Noir', placeholder: true,
      rating: reviews.length ? reviews.reduce((sum, item) => sum + item.rating, 0) / reviews.length : 0,
      reviewCount: reviews.length,
      relatedIds: [], fitsIds: [], colorways: [], images: [], specs: [], features: [],
    },
    related: [],
    fits: [],
  };
}

async function openPage({ role = 'guest', reviews = realReviews, apiDown = false } = {}) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  await page.addInitScript(() => {
    window.__phase3RAFTime = 0;
    window.__phase3RenderTimes = new Set();
    window.__phase3DrawCalls = 0;
    const raf = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = (callback) => raf((time) => { window.__phase3RAFTime = time; callback(time); });
    for (const Context of [window.WebGLRenderingContext, window.WebGL2RenderingContext]) {
      if (!Context) continue;
      for (const name of ['drawArrays', 'drawElements', 'drawArraysInstanced', 'drawElementsInstanced']) {
        const original = Context.prototype[name];
        if (typeof original !== 'function') continue;
        Context.prototype[name] = function (...args) {
          window.__phase3DrawCalls += 1;
          window.__phase3RenderTimes.add(window.__phase3RAFTime);
          return original.apply(this, args);
        };
      }
    }
  });
  const apiRequests = [];
  const pageErrors = [];
  const consoleErrors = [];
  const failedRequests = [];
  const reviewModuleRequests = [];
  page.on('console', (message) => { if (message.type() === 'error') consoleErrors.push(message.text()); });
  page.on('pageerror', (error) => pageErrors.push(error.message));
  page.on('requestfailed', (request) => failedRequests.push(`${request.url()}: ${request.failure()?.errorText}`));
  page.on('request', (request) => {
    if (request.url().includes('/src/shop/ProductReviews.jsx') || request.url().includes('ProductReviews-')) reviewModuleRequests.push(request.url());
  });
  page.on('response', (response) => {
    if (/\.jsx?(?:\?|$)/.test(response.url()) && !/javascript|ecmascript/i.test(response.headers()['content-type'] || '')) {
      consoleErrors.push(`MODULE_MIME ${response.status()} ${response.url()} ${response.headers()['content-type']}`);
    }
  });
  await page.route((url) => new URL(url).pathname.startsWith('/api/'), async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    apiRequests.push(`${request.method()} ${path}`);
    if (apiDown && path === '/api/products/noir/reviews') {
      return route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'INTERNAL_ERROR', message: 'Service unavailable.' } }) });
    }
    if (path === '/api/auth/me') {
      if (role === 'guest') return route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ error: { code: 'UNAUTHENTICATED', message: 'Please sign in.' } }) });
      const accountRole = role === 'admin' ? 'admin' : 'customer';
      return route.fulfill({ json: { id: `qa-${role}`, name: 'QA Reviewer', email: 'reviewer@gmail.com', role: accountRole, addresses: [] } });
    }
    if (path === '/api/auth/csrf') return route.fulfill({ json: { token: 'qa-csrf' } });
    if (path === '/api/cart/merge') return route.fulfill({ json: { lines: [] } });
    if (path === '/api/cart') return route.fulfill({ json: { lines: [] } });
    if (path === '/api/products/noir') return route.fulfill({ json: productPayload(reviews) });
    if (path === '/api/products/noir/reviews') return route.fulfill({ json: reviewPayload(role, reviews) });
    if (path === '/api/products') return route.fulfill({ json: { products: [], total: 0, page: 1, pages: 1, colors: [] } });
    if (path === '/api/account/review-prompt') return route.fulfill({ json: { products: [], total: 0 } });
    return route.fulfill({ json: { ok: true, lines: [], products: [], orders: [] } });
  });
  await page.goto(`${base}/products/noir`, { waitUntil: 'domcontentloaded' });
  try {
    await page.locator('#flagship-name').waitFor();
  } catch (error) {
    throw new Error(`${error.message}\nBODY=${(await page.locator('body').innerText()).slice(0, 800)}\nCONSOLE=${JSON.stringify(consoleErrors)}\nPAGEERRORS=${JSON.stringify(pageErrors)}\nFAILED=${JSON.stringify(failedRequests)}`, { cause: error });
  }
  return { context, page, apiRequests, pageErrors, consoleErrors, failedRequests, reviewModuleRequests };
}

test('Noir flagship review section is linked, lazy-loaded, responsive, and does not break the 3D cover pause', async () => {
  const { context, page, apiRequests, pageErrors, reviewModuleRequests } = await openPage();
  await page.waitForFunction(() => document.querySelector('.stage-canvas')?.style.opacity === '1');
  await page.waitForFunction(() => document.querySelector('.flagship-rating')?.innerText.includes('2 reviews'));
  assert.match(await page.locator('.flagship-rating').innerText(), /4\.5.*2 reviews/);
  assert.equal(await page.locator('script[type="application/ld+json"]').evaluate((node) => JSON.parse(node.textContent).aggregateRating.reviewCount), 2);
  await page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
  await page.mouse.move(1430, 890);
  await page.screenshot({ path: '.tmp-phase3-noir-hero-1440.png', animations: 'disabled' });
  const order = await page.evaluate(() => {
    const specs = document.querySelector('#specs');
    const reviews = document.querySelector('#reviews');
    const pairs = document.querySelector('#pairs');
    return Boolean(specs && reviews && pairs && specs.compareDocumentPosition(reviews) & Node.DOCUMENT_POSITION_FOLLOWING && reviews.compareDocumentPosition(pairs) & Node.DOCUMENT_POSITION_FOLLOWING);
  });
  assert.equal(order, true, 'reviews should sit after specifications and before related products');

  const desktop = await page.evaluate(async () => {
    const beforeCalls = window.__phase3DrawCalls;
    window.__phase3RenderTimes.clear();
    const started = performance.now();
    await new Promise((resolve) => setTimeout(resolve, 1000));
    const elapsed = performance.now() - started;
    return { fps: window.__phase3RenderTimes.size * 1000 / elapsed, drawCalls: window.__phase3DrawCalls - beforeCalls };
  });
  assert.ok(apiRequests.includes('GET /api/products/noir'));
  assert.ok(!apiRequests.includes('GET /api/products/noir/reviews'), 'the review list should wait until its section approaches the viewport');
  assert.equal(reviewModuleRequests.length, 0, 'the review component chunk should wait until its section approaches the viewport');
  await page.getByRole('link', { name: 'Customer reviews' }).click();
  await page.getByRole('heading', { name: 'Customer reviews' }).waitFor();
  assert.ok(reviewModuleRequests.length > 0, 'the review component chunk should load at the deferred section');
  assert.equal(new URL(page.url()).hash, '#reviews');
  const anchorTop = await page.locator('#reviews').evaluate((node) => node.getBoundingClientRect().top);
  assert.ok(anchorTop >= 0 && anchorTop < 220, `review anchor should clear the sticky header; top=${anchorTop}`);
  assert.match(await page.locator('.customer-review-write').innerText(), /Sign in to review/);

  const covered = await page.evaluate(async () => {
    const beforeCalls = window.__phase3DrawCalls;
    window.__phase3RenderTimes.clear();
    const started = performance.now();
    await new Promise((resolve) => setTimeout(resolve, 1000));
    const elapsed = performance.now() - started;
    return { fps: window.__phase3RenderTimes.size * 1000 / elapsed, drawCalls: window.__phase3DrawCalls - beforeCalls };
  });

  await page.evaluate(() => { document.activeElement instanceof HTMLElement && document.activeElement.blur(); const nav = document.querySelector('.navbar'); if (nav) nav.style.visibility = 'hidden'; const skip = document.querySelector('.skip-link'); if (skip) skip.style.display = 'none'; });
  await page.mouse.move(1430, 890);
  await page.locator('.customer-reviews').screenshot({ path: '.tmp-phase3-noir-reviews-1440.png', animations: 'disabled' });
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(100);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => { const nav = document.querySelector('.navbar'); if (nav) nav.style.visibility = ''; });
  await page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
  await page.mouse.move(380, 830);
  await page.screenshot({ path: '.tmp-phase3-noir-hero-390.png', animations: 'disabled' });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, 'Noir page should not overflow at 390px');
  await page.locator('#reviews').scrollIntoViewIfNeeded();
  await page.evaluate(() => { document.activeElement instanceof HTMLElement && document.activeElement.blur(); const nav = document.querySelector('.navbar'); if (nav) nav.style.visibility = 'hidden'; const skip = document.querySelector('.skip-link'); if (skip) skip.style.display = 'none'; });
  await page.mouse.move(380, 830);
  await page.locator('.customer-reviews').screenshot({ path: '.tmp-phase3-noir-reviews-390.png', animations: 'disabled' });

  const counters = await page.evaluate(() => {
    const canvas = document.querySelector('canvas');
    return { canvas: Boolean(canvas), calls: window.__phase3DrawCalls || 0 };
  });
  assert.equal(counters.canvas, true);
  assert.deepEqual(pageErrors, []);
  console.log(`PHASE3_FRAME_SANITY activeFps=${desktop.fps.toFixed(1)} activeDrawCalls=${desktop.drawCalls} coveredFps=${covered.fps.toFixed(1)} coveredDrawCalls=${covered.drawCalls}`);
  if (desktop.drawCalls > 0) assert.equal(covered.drawCalls, 0, 'the 3D renderer should pause once the opaque after-story cover is in view');
  assert.ok(apiRequests.some((request) => request === 'GET /api/products/noir/reviews'));
  await context.close();

  for (const [role, expected] of [
    ['guest', 'Sign in to review'],
    ['ineligible', 'Reviews come from verified buyers'],
    ['eligible', 'Publish review'],
    ['reviewed', 'You have already reviewed this product.'],
    ['admin', 'Open review moderation'],
  ]) {
    const visit = await openPage({ role });
    await visit.page.locator('#reviews').scrollIntoViewIfNeeded();
    await visit.page.getByRole('heading', { name: 'Customer reviews' }).waitFor();
    assert.ok((await visit.page.locator('.customer-review-write').innerText()).includes(expected), `${role} should see the correct review action`);
    await visit.context.close();
  }

  const down = await openPage({ apiDown: true, reviews: [] });
  await down.page.getByRole('link', { name: 'Customer reviews' }).click();
  await down.page.getByRole('button', { name: 'Try again' }).waitFor();
  assert.equal(await down.page.locator('#flagship-name').count(), 1, 'the story remains rendered while the reviews API is down');
  assert.match(await down.page.getByRole('alert').innerText(), /Reviews could not be loaded/);
  assert.deepEqual(down.pageErrors, []);
  await down.context.close();
});

test('Noir with no real reviews shows no rating and omits AggregateRating JSON-LD', async () => {
  const { context, page, apiRequests } = await openPage({ reviews: [] });
  await page.waitForFunction(() => document.title.includes('Noir'));
  await page.waitForFunction(() => document.querySelector('.flagship-rating')?.innerText.includes('No reviews yet'));
  assert.match(await page.locator('.flagship-rating').innerText(), /No reviews yet/);
  const jsonLd = await page.locator('script[type="application/ld+json"]').evaluate((node) => JSON.parse(node.textContent));
  assert.equal('aggregateRating' in jsonLd, false);
  assert.ok(!apiRequests.includes('GET /api/products/noir/reviews'));
  await page.getByRole('link', { name: 'Customer reviews' }).click();
  await page.getByRole('heading', { name: 'Customer reviews' }).waitFor();
  assert.match(await page.locator('.customer-review-summary').innerText(), /No reviews yet\. Be the first to review this product\./);
  await context.close();
});
