import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import process from 'node:process';
import { setTimeout as delay } from 'node:timers/promises';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright';

const ROOT = process.cwd();
const SERVER = `${ROOT}/server`;
const DB = 'noir-audit-copy';
const ADMIN_EMAIL = 'admin@example.com';
const ADMIN_PASSWORD = 'Playwright-Admin-2026!';
const BASE = 'http://127.0.0.1:5174';
const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const env = {
  ...process.env,
  NODE_ENV: 'test', PORT: '4101',
  MONGODB_URI: `mongodb://127.0.0.1:27017/${DB}`,
  SESSION_SECRET: 'playwright-e2e-secret-long-enough-for-test-only',
  CLIENT_ORIGIN: BASE, ADMIN_EMAIL, ADMIN_PASSWORD,
  AUTH_RATE_LIMIT_MAX: '100', RATE_LIMIT_MAX: '1000',
};
let apiProcess;
let webProcess;
let output = '';
let browser;

function run(command, args, cwd, extraEnv = env) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, env: extraEnv, stdio: ['ignore', 'pipe', 'pipe'] });
    let text = '';
    child.stdout.on('data', (chunk) => { text += chunk.toString(); });
    child.stderr.on('data', (chunk) => { text += chunk.toString(); });
    child.on('error', reject);
    child.on('close', (code) => code === 0 ? resolve(text) : reject(new Error(`${command} exited ${code}: ${text}`)));
  });
}

function launch(command, args, cwd) {
  const child = spawn(command, args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', (chunk) => { output += chunk.toString(); });
  child.stderr.on('data', (chunk) => { output += chunk.toString(); });
  return child;
}

async function waitFor(url, predicate, label) {
  const until = Date.now() + 30_000;
  let last;
  while (Date.now() < until) {
    try {
      const response = await fetch(url);
      if (predicate(response)) return response;
      last = `${label}: HTTP ${response.status}`;
    } catch (error) { last = error.message; }
    await delay(250);
  }
  throw new Error(`Timed out waiting for ${label}: ${last}\n${output}`);
}

async function stop(child) {
  if (!child || child.exitCode !== null) return;
  child.kill();
  await Promise.race([new Promise((resolve) => child.once('exit', resolve)), delay(3000)]);
}

async function goto(page, url) {
  return page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30_000 });
}

before(async () => {
  process.stdout.write(await run(process.execPath, ['--input-type=module', '-e', 'import mongoose from "mongoose"; await mongoose.connect(process.env.MONGODB_URI); console.log(`BROWSER_TEST_DATABASE=${mongoose.connection.name}`); if (mongoose.connection.name !== "noir-audit-copy") { await mongoose.disconnect(); process.exit(2); } await mongoose.disconnect();'], SERVER));
  await run(process.execPath, ['src/seed.js'], SERVER);
  apiProcess = launch(process.execPath, ['src/index.js'], SERVER);
  webProcess = launch(process.execPath, ['node_modules/vite/bin/vite.js', '--config', 'vite.playwright.config.js'], ROOT);
  await waitFor('http://127.0.0.1:4101/api/health', (response) => response.ok, 'API health');
  await waitFor(BASE, (response) => response.ok, 'Vite');
  browser = await chromium.launch({ headless: true, executablePath: CHROME, args: ['--no-sandbox'] });
});

after(async () => {
  await browser?.close();
  await stop(webProcess);
  await stop(apiProcess);
  process.stdout.write(await run(process.execPath, ['--input-type=module', '-e', 'import mongoose from "mongoose"; await mongoose.connect(process.env.MONGODB_URI); console.log(`CLEANUP_DATABASE=${mongoose.connection.name}`); if (mongoose.connection.name !== "noir-audit-copy") { await mongoose.disconnect(); process.exit(2); } await mongoose.connection.dropDatabase(); console.log("DROPPED=noir-audit-copy"); await mongoose.disconnect();'], SERVER));
});

test('real API: Gmail auth, cart, COD, guest lookup, reset, and admin status write', async () => {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  page.setDefaultTimeout(10_000);

  const email = `browserqa${Date.now().toString().slice(-8)}@gmail.com`;
  const password = 'Sanvi-Browser-2026!';
  await goto(page, `${BASE}/?auth=register`);
  await page.locator('input[name="name"]').fill('Browser QA');
  await page.locator('input[name="email"]').fill(email);
  await page.locator('input[name="password"]').fill(password);
  await page.locator('input[name="confirm"]').fill(password);
  await page.getByRole('button', { name: /create account/i }).click();
  await page.waitForURL(/\/account/, { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: /sign out/i }).click();
  await page.waitForURL((url) => url.pathname === '/' && !url.searchParams.has('auth'), { waitUntil: 'domcontentloaded' });
  await page.getByRole('link', { name: /shop/i }).first().waitFor();

  await page.getByRole('link', { name: /sign in/i }).first().click();
  const signIn = page.locator('.auth-modal-view');
  await signIn.locator('input[name="email"]').fill(email);
  await signIn.locator('input[name="password"]').fill(password);
  await signIn.getByRole('button', { name: /^sign in$/i }).click();
  await page.waitForURL(/\/account/, { waitUntil: 'domcontentloaded' });

  await goto(page, `${BASE}/shop`);
  const travelCase = page.locator('.shop-card').filter({ hasText: 'Travel case' }).first();
  await travelCase.getByRole('button', { name: 'Add to cart' }).click();
  const picker = page.getByRole('dialog', { name: /color for travel case/i });
  await picker.getByRole('button', { name: 'Add to cart' }).click();
  const drawer = page.getByRole('dialog', { name: 'Shopping cart' });
  await drawer.waitFor();
  await drawer.getByRole('button', { name: 'Close shopping cart' }).click();
  const slate = page.locator('.shop-card').filter({ hasText: 'Slate' }).first();
  await slate.getByRole('button', { name: 'Add to cart' }).click();
  const slatePicker = page.getByRole('dialog', { name: /color for slate/i });
  await slatePicker.getByRole('button', { name: 'Add to cart' }).click();
  await page.getByRole('dialog', { name: 'Shopping cart' }).waitFor();
  await page.getByRole('button', { name: /checkout/i }).click();
  await page.waitForURL(/\/checkout/, { waitUntil: 'domcontentloaded' });
  await page.locator('input[name="name"]').fill('Browser QA');
  await page.locator('input[name="email"]').fill(email);
  await page.locator('input[name="phone"]').fill('09171234567');
  await page.locator('input[name="line1"]').fill('1 Test Street');
  await page.locator('input[name="city"]').fill('Manila');
  await page.locator('input[name="region"]').fill('Metro Manila');
  await page.locator('input[name="postal"]').fill('1000');
  await page.locator('input[name="country"]').fill('Philippines');
  await page.getByRole('button', { name: 'Place order' }).click();
  await page.getByRole('heading', { name: 'Order received' }).waitFor();
  const orderNumber = (await page.locator('.route-lead').first().innerText()).match(/NOIR-[A-Z0-9]+/)?.[0];
  assert.ok(orderNumber, 'confirmation should show an order number');

  await goto(page, `${BASE}/account`);
  await page.getByRole('button', { name: /sign out/i }).click();
  await page.waitForURL((url) => url.pathname === '/' && !url.searchParams.has('auth'), { waitUntil: 'domcontentloaded' });
  await goto(page, `${BASE}/?auth=lookup`);
  let lookup = page.locator('.auth-modal-view');
  await lookup.locator('input[name="orderNumber"]').fill(orderNumber);
  await lookup.locator('input[name="email"]').fill(email);
  await lookup.getByRole('button', { name: /look up order/i }).click();
  await lookup.getByText(orderNumber, { exact: false }).last().waitFor();
  await goto(page, `${BASE}/?auth=lookup`);
  lookup = page.locator('.auth-modal-view');
  await lookup.locator('input[name="orderNumber"]').fill(orderNumber);
  await lookup.locator('input[name="email"]').fill('wrongemail@gmail.com');
  await lookup.getByRole('button', { name: /look up order/i }).click();
  await page.getByRole('alert').waitFor();

  await goto(page, `${BASE}/?auth=forgot`);
  await page.locator('.auth-modal-view input[name="email"]').fill(email);
  await page.getByRole('button', { name: /send reset link/i }).click();
  await page.getByRole('status').filter({ hasText: /if that email/i }).waitFor();
  const resetUrl = output.match(/Development password reset link: (https?:\/\/\S+)/)?.[1];
  assert.ok(resetUrl, `reset link should be logged in test environment. API output:\n${output}`);
  const token = new URL(resetUrl).searchParams.get('token');
  assert.ok(token);
  await goto(page, `${BASE}/reset?token=${encodeURIComponent(token)}`);
  await page.locator('.auth-modal-view input[name="password"]').fill('Sanvi-Reset-2026!');
  await page.locator('.auth-modal-view input[name="confirm"]').fill('Sanvi-Reset-2026!');
  await page.getByRole('button', { name: 'Save password' }).click();
  await page.waitForURL(/auth=signin/, { waitUntil: 'domcontentloaded' });

  await goto(page, `${BASE}/?auth=signin`);
  await page.locator('.auth-modal-view input[name="email"]').fill(ADMIN_EMAIL);
  await page.locator('.auth-modal-view input[name="password"]').fill(ADMIN_PASSWORD);
  await page.getByRole('button', { name: /^sign in$/i }).click();
  await page.waitForURL(/\/admin(?:\?|$)/, { waitUntil: 'domcontentloaded' });
  await goto(page, `${BASE}/admin/orders/NOIR-1005`);
  await page.getByRole('button', { name: 'Mark confirmed' }).click();
  await page.getByText('Marked confirmed.').waitFor();

  await goto(page, `${BASE}/admin/orders/${orderNumber}`);
  for (const status of ['confirmed', 'packed', 'shipped', 'delivered']) {
    await page.getByRole('button', { name: `Mark ${status}`, exact: true }).click();
    await page.getByText(`Marked ${status}.`, { exact: true }).waitFor();
  }

  await page.locator('.admin-profile').click();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await page.waitForURL((url) => url.pathname === '/' && !url.searchParams.has('auth'), { waitUntil: 'domcontentloaded' });
  await page.getByRole('link', { name: /sign in/i }).first().click();
  await page.locator('.auth-modal-view input[name="email"]').fill(email);
  await page.locator('.auth-modal-view input[name="password"]').fill('Sanvi-Reset-2026!');
  await page.getByRole('button', { name: /^sign in$/i }).click();
  await page.waitForURL(/\/account/, { waitUntil: 'domcontentloaded' });
  await goto(page, BASE);
  const reviewPrompt = page.getByRole('dialog', { name: /how was travel case/i });
  await reviewPrompt.waitFor({ timeout: 12_000 });
  await reviewPrompt.getByRole('radio', { name: '5 out of 5 stars' }).check();
  await reviewPrompt.locator('textarea').fill('Comfortable on my commute. <script>not executed</script>');
  assert.equal(await page.locator('.review-prompt').count(), 1, 'rating and text updates keep the prompt open');
  await page.getByRole('button', { name: 'Submit review' }).click();
  await page.getByRole('heading', { name: 'Thank you.' }).waitFor();
  await page.waitForTimeout(1_000);
  const secondPrompt = page.getByRole('dialog', { name: /how was slate/i });
  await secondPrompt.waitFor();
  await secondPrompt.getByRole('button', { name: 'Close review prompt' }).click();

  await goto(page, `${BASE}/products/slate#reviews`);
  const productReviewForm = page.locator('#reviews form');
  await productReviewForm.waitFor();
  const secondTab = await context.newPage();
  const secondTabReviewRequests = [];
  secondTab.on('request', (request) => {
    if (new URL(request.url()).pathname === '/api/products/slate/reviews') secondTabReviewRequests.push(`${request.method()} ${request.url()}`);
  });
  await secondTab.addInitScript(() => {
    const getItem = Storage.prototype.getItem;
    Storage.prototype.getItem = function (key) {
      if (key?.startsWith('sanvi-review-prompt-session:')) return 'shown';
      return getItem.call(this, key);
    };
    window.__reviewStorageEvents = [];
    window.addEventListener('storage', (event) => {
      if (event.key === 'sanvi-review-prompt-refresh') window.__reviewStorageEvents.push(event.newValue);
    });
  });
  await goto(secondTab, `${BASE}/products/slate#reviews`);
  await secondTab.locator('#reviews form').waitFor();
  await productReviewForm.getByRole('radio', { name: '4 out of 5 stars' }).check();
  await productReviewForm.locator('textarea').fill('Written from the product page after delivery.');
  await productReviewForm.getByRole('button', { name: 'Publish review' }).click();
  await page.locator('#reviews [role="status"]').filter({ hasText: /review is published/i }).waitFor();
  await secondTab.waitForTimeout(1500);
  const secondTabReviewState = await secondTab.evaluate(() => ({
    body: document.querySelector('#reviews .customer-review-write')?.innerText,
    storageEvents: window.__reviewStorageEvents,
    dialogs: document.querySelectorAll('.review-prompt[role="dialog"]').length,
  }));
  assert.match(secondTabReviewState.body || '', /You have already reviewed this product\./, JSON.stringify({ secondTabReviewState, secondTabReviewRequests }));
  assert.equal(await secondTab.locator('#reviews form').count(), 0, 'a second tab updates when this account publishes the review');
  await secondTab.close();

  await goto(page, `${BASE}/account`);
  await page.getByText('Slate', { exact: true }).waitFor();
  assert.ok(await page.getByText('Reviewed', { exact: true }).count() >= 2, 'both delivered products should be listed as reviewed');
  await page.getByRole('button', { name: /sign out/i }).click();
  await page.waitForURL((url) => url.pathname === '/' && !url.searchParams.has('auth'), { waitUntil: 'domcontentloaded' });
  await goto(page, `${BASE}/?auth=signin`);
  await page.locator('.auth-modal-view input[name="email"]').fill(ADMIN_EMAIL);
  await page.locator('.auth-modal-view input[name="password"]').fill(ADMIN_PASSWORD);
  await page.getByRole('button', { name: /^sign in$/i }).click();
  await page.waitForURL(/\/admin(?:\?|$)/, { waitUntil: 'domcontentloaded' });
  await goto(page, `${BASE}/admin/reviews`);
  await page.getByText('Comfortable on my commute.', { exact: false }).waitFor();
  const newReview = page.locator('.admin-card').filter({ hasText: 'Comfortable on my commute.' });
  await newReview.getByText('Verified purchase', { exact: true }).waitFor();
  await newReview.getByRole('button', { name: 'Hide review' }).click();
  await page.getByText('Review hidden. You can publish it again from Hidden.', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Hidden', exact: true }).click();
  const hiddenReview = page.locator('.admin-card').filter({ hasText: 'Comfortable on my commute.' });
  await hiddenReview.getByRole('button', { name: 'Publish review' }).click();
  await page.getByText('Review published.', { exact: true }).waitFor();

  await goto(page, `${BASE}/admin/products/noir-over-ear`);
  await page.getByLabel('Price').first().fill('421');
  await page.getByLabel('Price').nth(3).fill('421');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByText('Saved.', { exact: true }).waitFor();
  await goto(page, `${BASE}/products/noir`);
  await page.locator('#top').getByRole('radio', { name: 'Sky Blue' }).click();
  await page.getByText('$421', { exact: true }).first().waitFor().catch(async (error) => {
    const liveProduct = await page.evaluate(async () => (await (await fetch('/api/products/noir')).json()).product);
    throw new Error(`${error.message}\n${(await page.locator('.flagship-header').innerText()).slice(0, 400)}\ncolorway prices=${JSON.stringify(liveProduct.colorways.map(({ id, price }) => ({ id, price })))} productPrice=${liveProduct.price}`);
  });
  await page.waitForFunction(() => document.querySelector('#buy .buy-price')?.textContent.includes('$421'));

  const publicRoutes = [
    '/', '/shop', '/products/noir', '/products/travel-case', '/checkout', '/orders', '/orders/NOIR-1005',
    '/admin', '/admin/products', '/admin/products/new', '/admin/products/noir-over-ear',
    '/admin/orders', '/admin/orders/NOIR-1005', '/admin/users', '/admin/users/new', '/admin/reviews', '/admin/audit',
  ];
  for (const route of publicRoutes) {
    await goto(page, `${BASE}${route}`);
    await page.locator('body').waitFor();
    assert.notEqual(await page.locator('body').innerText(), '', `route ${route} renders content`);
  }
  assert.deepEqual(pageErrors, [], `browser errors: ${pageErrors.join('; ')}`);
  await context.close();

  const guestContext = await browser.newContext({ viewport: { width: 1024, height: 900 } });
  const guest = await guestContext.newPage();
  guest.setDefaultTimeout(10_000);
  for (const auth of ['signin', 'register', 'forgot', 'reset', 'lookup']) {
    await goto(guest, `${BASE}/?auth=${auth}`);
    await guest.getByRole('dialog').waitFor();
    await guest.getByRole('button', { name: 'Close dialog' }).click();
  }
  await goto(guest, `${BASE}/shop?page=-1&sort=%3Cscript%3E&category%5B%5D=x`);
  assert.equal(await guest.evaluate(() => window.__xss || 0), 0);
  await goto(guest, `${BASE}/reset?token=expired-e2e-token`);
  await guest.getByRole('dialog').waitFor();
  await guest.getByRole('button', { name: 'Close dialog' }).click();
  await goto(guest, `${BASE}/?cart=open`);
  const guestCart = guest.getByRole('dialog', { name: 'Shopping cart' });
  await guestCart.waitFor();
  await guestCart.getByRole('button', { name: 'Close shopping cart' }).click();
  await goto(guest, `${BASE}/admin/orders/NOIR-1005`);
  await guest.waitForURL(/auth=signin/, { waitUntil: 'domcontentloaded' });
  await guest.getByRole('dialog', { name: 'Sign in' }).waitFor();
  await goto(guest, `${BASE}/products/archived-and-unknown`);
  await guest.getByRole('heading', { name: /not found|couldn.t find/i }).waitFor();
  for (const route of ['/shop/', '/checkout/', '/account/', '/orders/']) {
    await goto(guest, `${BASE}${route}`);
    await guest.locator('body').waitFor();
    assert.notEqual(await guest.locator('body').innerText(), '', `trailing slash route ${route} renders`);
  }
  await guestContext.close();
});

test('Batch C: blocked flagship model has retry, reduced motion and navigation resources remain bounded', async () => {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
  const page = await context.newPage();
  page.setDefaultTimeout(12_000);
  await context.addInitScript(() => {
    window.__audioContextCount = 0;
    if (window.AudioContext) {
      window.AudioContext = new Proxy(window.AudioContext, {
        construct(target, args) {
          window.__audioContextCount += 1;
          return Reflect.construct(target, args);
        },
      });
    }
  });
  await page.route('**/models/headphones.glb', (route) => route.abort('failed'));
  await goto(page, `${BASE}/products/noir`);
  await page.locator('.stage-canvas').waitFor({ timeout: 30_000 });
  await page.locator('#flagship-name').waitFor();
  const fallback = page.getByRole('status').filter({ hasText: 'Product preview unavailable' });
  await fallback.waitFor();
  const modelRequests = await page.locator('canvas').count();
  assert.ok(modelRequests > 0, 'flagship Canvas was mounted');
  await fallback.getByRole('button', { name: 'Retry' }).click();
  await fallback.waitFor();

  const cdp = await context.newCDPSession(page);
  await cdp.send('HeapProfiler.enable');
  await cdp.send('HeapProfiler.collectGarbage');
  const baselineHeapBytes = (await cdp.send('Runtime.getHeapUsage')).usedSize;
  const baseline = await page.evaluate(async () => {
    const { ScrollTrigger } = await import('/src/scroll/gsap.js');
    return { triggers: ScrollTrigger.getAll().length };
  });
  const navCycles = 8;
  const started = performance.now();
  for (let index = 0; index < navCycles; index += 1) {
    await page.locator('a[href="/products/travel-case"]').first().click();
    await page.waitForFunction(() => location.pathname === '/products/travel-case');
    await page.locator('a.logo[href="/"]').click();
    await page.waitForFunction(() => location.pathname === '/');
    await page.locator('.home-teaser').waitFor();
    const exploreFlagship = page.locator('.home-teaser a[href="/products/noir"]');
    await exploreFlagship.scrollIntoViewIfNeeded();
    await exploreFlagship.click();
    await page.locator('.flagship-header').waitFor();
    await page.waitForFunction(() => location.pathname === '/products/noir');
  }
  await page.locator('#sound').waitFor();
  const navigationMs = Math.round(performance.now() - started);
  await cdp.send('HeapProfiler.collectGarbage');
  const finalHeapBytes = (await cdp.send('Runtime.getHeapUsage')).usedSize;
  const metrics = await page.evaluate(async () => {
    const { ScrollTrigger, gsap } = await import('/src/scroll/gsap.js');
    return {
      triggers: ScrollTrigger.getAll().length,
      tickerCallbacks: gsap.ticker._listeners?.tick?.length ?? null,
      canvases: document.querySelectorAll('canvas').length,
      audioControls: document.querySelectorAll('.nr-audio').length,
      reducedMotion: matchMedia('(prefers-reduced-motion: reduce)').matches,
    };
  });
  assert.equal(metrics.reducedMotion, true);
  assert.ok(metrics.triggers < 50, `route changes left a bounded ScrollTrigger count: ${metrics.triggers}`);
  assert.ok(metrics.canvases <= 3, `stage canvas count remains bounded: ${metrics.canvases}`);

  await page.evaluate(() => {
    const section = document.querySelector('#sound');
    window.scrollTo(0, section.offsetTop + section.offsetHeight / 2 - window.innerHeight / 2);
  });
  await page.waitForFunction(() => document.querySelector('.sound-controls') && !document.querySelector('.sound-controls').inert);
  const play = page.getByRole('button', { name: 'Play sample' });
  await play.click();
  await page.getByRole('button', { name: 'Pause sample' }).waitFor();
  const contextsStarted = await page.evaluate(() => window.__audioContextCount);
  const hiddenAudio = await page.evaluate(async () => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: true });
    document.dispatchEvent(new Event('visibilitychange'));
    const { getSnapshot } = await import('/src/audio/audioEngine.js');
    return getSnapshot();
  });
  assert.equal(hiddenAudio.playing, false, 'audio stops when the tab becomes hidden');
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: false });
    document.dispatchEvent(new Event('visibilitychange'));
  });

  const gpuState = await page.evaluate(async () => {
    const canvas = document.querySelector('.stage-canvas canvas');
    const gl = canvas?.getContext('webgl2') || canvas?.getContext('webgl');
    const extension = gl?.getExtension('WEBGL_lose_context');
    if (!extension) return 'WEBGL_lose_context unavailable';
    return new Promise((resolve) => {
      canvas.addEventListener('webglcontextlost', (event) => {
        event.preventDefault();
        setTimeout(() => extension.restoreContext(), 250);
      }, { once: true });
      canvas.addEventListener('webglcontextrestored', () => resolve('restored'), { once: true });
      extension.loseContext();
      setTimeout(() => resolve('lost without restore event'), 5000);
    });
  });
  await page.locator('a[href="/products/travel-case"]').first().click();
  await page.waitForFunction(async () => {
    const { getSnapshot } = await import('/src/audio/audioEngine.js');
    return !getSnapshot().playing && getSnapshot().anc === 'off';
  });
  await page.mouse.wheel(0, 5000);
  await page.waitForTimeout(100);
  await page.mouse.wheel(0, -5000);
  await page.waitForTimeout(100);
  const audioState = await page.evaluate(async () => {
    const { getSnapshot } = await import('/src/audio/audioEngine.js');
    return { ...getSnapshot(), scrollY: window.scrollY };
  });

  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  const fourXFrame = await page.evaluate(() => new Promise((resolve) => {
    let count = 0;
    const start = performance.now();
    const frame = (now) => {
      count += 1;
      if (now - start >= 1500) resolve(Math.round(count / ((now - start) / 1000)));
      else requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  }));
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
  const heapDelta = finalHeapBytes - baselineHeapBytes;
  console.info(`[Batch C measurements] ${navCycles} route cycles ${navigationMs}ms; ScrollTriggers=${baseline.triggers}->${metrics.triggers}; GSAP ticker callbacks=${metrics.tickerCallbacks}; retained heap=${baselineHeapBytes}->${finalHeapBytes} (${heapDelta} delta after GC); canvases=${metrics.canvases}`);
  console.info(`[Batch C media/scroll] AudioContexts=${contextsStarted}; finalAudio=${JSON.stringify(audioState)}; WebGL=${gpuState}; 4x CPU=${fourXFrame} RAF/s`);
  await context.close();

  const noWebGlContext = await browser.newContext({ viewport: { width: 1024, height: 768 } });
  await noWebGlContext.addInitScript(() => {
    const getContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (type, ...args) {
      if (/^webgl2?$/.test(type)) return null;
      return getContext.call(this, type, ...args);
    };
  });
  const noWebGlPage = await noWebGlContext.newPage();
  noWebGlPage.setDefaultTimeout(12_000);
  await goto(noWebGlPage, `${BASE}/products/noir`);
  await noWebGlPage.locator('#flagship-name').waitFor();
  const unavailable = noWebGlPage.getByRole('status').filter({ hasText: '3D preview unavailable' });
  await unavailable.waitFor();
  const retryPreview = unavailable.getByRole('button', { name: 'Retry' });
  await retryPreview.waitFor();
  await retryPreview.click();
  await unavailable.waitFor();
  await unavailable.getByRole('button', { name: 'Retry' }).waitFor();
  const scrollHeights = [];
  for (const [width, height] of [[1440, 900], [768, 1024], [390, 844], [1440, 900]]) {
    await noWebGlPage.setViewportSize({ width, height });
    await noWebGlPage.mouse.wheel(0, 5000);
    await noWebGlPage.waitForTimeout(120);
    scrollHeights.push(await noWebGlPage.evaluate(() => window.scrollY));
    await noWebGlPage.mouse.wheel(0, -5000);
    await noWebGlPage.waitForTimeout(120);
  }
  const scrollState = await noWebGlPage.evaluate(() => ({
    y: window.scrollY,
    max: document.documentElement.scrollHeight - window.innerHeight,
    veilOpacity: Number.parseFloat(getComputedStyle(document.querySelector('.jump-veil')).opacity || '0'),
    headline: document.querySelector('.flagship-header h1')?.textContent,
  }));
  assert.ok(scrollState.y >= 0 && scrollState.y <= scrollState.max + 1);
  assert.ok(scrollState.veilOpacity < 0.1, `jump veil settled: ${scrollState.veilOpacity}`);
  assert.equal(scrollState.headline, 'Noir', 'the flagship remains usable without WebGL');
  console.info(`[Batch C unavailable WebGL/scroll] WebGL context forced unavailable; fallback retry rendered; scrollY matrix=${scrollHeights.join(',')}; final=${JSON.stringify(scrollState)}`);
  await noWebGlContext.close();
});
