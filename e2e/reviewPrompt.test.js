import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { chromium } from 'playwright';

const base = process.env.E2E_BASE_URL || 'http://localhost:5173';
const chromePath = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const browser = await chromium.launch({ headless: true, executablePath: chromePath, args: ['--no-sandbox'] });
after(async () => browser.close());

test('review prompt starts unselected and never posts a default rating', async () => {
  const context = await browser.newContext({ viewport: { width: 1000, height: 900 }, reducedMotion: 'reduce' });
  const page = await context.newPage();
  page.setDefaultTimeout(10_000);
  const submitted = [];
  const product = { id: 'travel-case', slug: 'travel-case', name: 'Travel case', image: null };

  await page.route((url) => new URL(url).pathname.startsWith('/api/'), async (route) => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    if (pathname === '/api/auth/csrf') return route.fulfill({ json: { token: 'prompt-test' } });
    if (pathname === '/api/auth/me') return route.fulfill({ json: { id: 'prompt-user', name: 'Prompt User', email: 'prompt@gmail.com', role: 'customer', addresses: [] } });
    if (pathname === '/api/cart/merge' || pathname === '/api/cart') return route.fulfill({ json: { lines: [] } });
    if (pathname === '/api/products') return route.fulfill({ json: { products: [], total: 0, page: 1, pages: 1, colors: [] } });
    if (pathname === '/api/account/review-prompt' && request.method() === 'GET') return route.fulfill({ json: { products: [product], total: 1 } });
    if (pathname === '/api/account/review-prompt/travel-case') return route.fulfill({ json: { ok: true } });
    if (pathname === '/api/products/travel-case/reviews' && request.method() === 'POST') {
      submitted.push(request.postDataJSON());
      return route.fulfill({ status: 201, json: { review: { id: 'prompt-review', rating: submitted.at(-1).rating, text: submitted.at(-1).text } } });
    }
    if (pathname === '/api/products/travel-case/reviews') return route.fulfill({ json: { reviews: [], myReview: null, canReview: true, rating: null, reviewCount: 0, distribution: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 }, page: 1, pages: 1, total: 0 } });
    return route.fulfill({ json: { ok: true, lines: [], products: [], orders: [] } });
  });

  await page.goto(base, { waitUntil: 'domcontentloaded' });
  const dialog = page.getByRole('dialog', { name: 'How was Travel case?' });
  await dialog.waitFor();
  assert.equal(await dialog.getByRole('radio', { checked: true }).count(), 0);
  assert.equal(await dialog.getByText('Choose a rating', { exact: true }).count(), 1);

  await dialog.getByRole('button', { name: 'Submit review' }).click();
  await dialog.getByRole('alert').getByText('Please choose a rating').waitFor();
  assert.equal(submitted.length, 0, 'an untouched rating must not send a review request');
  assert.equal(await dialog.getByRole('radio', { checked: true }).count(), 0);

  await dialog.getByRole('radio', { name: '4 out of 5 stars' }).check();
  await dialog.getByRole('button', { name: 'Submit review' }).click();
  await page.getByRole('heading', { name: 'Thank you.' }).waitFor();
  assert.equal(submitted.length, 1);
  assert.equal(submitted[0].rating, 4);
  await context.close();
});
