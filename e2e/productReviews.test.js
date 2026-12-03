import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright';
import process from 'node:process';

const base = process.env.E2E_BASE_URL || 'http://localhost:5173';
const chromePath = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const browser = await chromium.launch({ headless: true, executablePath: chromePath, args: ['--no-sandbox'] });
const product = { id:'travel-case',slug:'travel-case',name:'Travel case',tagline:'Protective case',price:49,category:'accessories',placeholder:true,flagship:false,featured:true,features:[],specs:[],images:[],relatedIds:[],fitsIds:[],rating:0,reviewCount:0,colorways:[{id:'black',name:'Black',price:49,stock:'in_stock',stockCount:5}] };
let shots;
before(() => { shots=[]; });
after(async () => { await browser.close(); });

async function open({ role='guest', reviews=[] , total=reviews.length, distribution=null }={}) {
  const context = await browser.newContext({ viewport:{width:1440,height:1000}, reducedMotion:'reduce' });
  const page = await context.newPage(); page.setDefaultTimeout(7000);
  const apiCalls=[];
  page.on('pageerror', error => shots.push(`PAGE_ERROR ${error.message}`));
  await page.route(url => new URL(url).pathname.startsWith('/api/'), async route => {
    const req=route.request(), url=new URL(req.url()), path=url.pathname;
    apiCalls.push(`${req.method()} ${req.url()}`);
    if(path==='/api/auth/csrf') return route.fulfill({json:{token:'qa'}});
    if(path==='/api/auth/me') return role==='guest'?route.fulfill({status:401,json:{error:{message:'Sign in'}}}):route.fulfill({json:{id:'qa-user',name:'QA User',email:'qa@gmail.com',role,addresses:[]}});
    if(path==='/api/cart/merge') return route.fulfill({json:{lines:[]}});
    if(path==='/api/cart' && req.method()==='GET') return route.fulfill({json:{lines:[]}});
    if(path==='/api/products') return route.fulfill({json:{products:[product],total:1,page:1,pages:1,colors:[]}});
    if(path==='/api/products/travel-case') {
      const rating = total ? reviews.reduce((sum, review) => sum + review.rating, 0) / total : 0;
      return route.fulfill({json:{product:{...product,rating,reviewCount:total},related:[],fits:[]}});
    }
    if(path==='/api/products/travel-case/reviews') {
      const data=reviews; const params=url.searchParams; const filtered=params.has('rating')?data.filter(r=>r.rating===Number(params.get('rating'))):data;
      const page=Number(params.get('page')||1), chunk=filtered.slice((page-1)*50,page*50);
      return route.fulfill({json:{reviews:chunk,myReview:null,canReview:role==='eligible',isAdmin:role==='admin',rating:total?data.reduce((a,r)=>a+r.rating,0)/total:null,reviewCount:total,distribution:distribution||Object.fromEntries([1,2,3,4,5].map(n=>[n,data.filter(r=>r.rating===n).length])),page,pages:Math.max(1,Math.ceil(filtered.length/50)),total:filtered.length,placeholder:true}});
    }
    if(path==='/api/account/review-prompt') return route.fulfill({json:{products:[],total:0}});
    return route.fulfill({json:{ok:true,orders:[],products:[],lines:[]}});
  });
  await page.goto(`${base}/products/travel-case`, {waitUntil:'domcontentloaded'});
  await page.locator('#reviews').scrollIntoViewIfNeeded();
  try { await page.locator('#customer-reviews-title').waitFor(); }
  catch(error) { throw new Error(`${error.message}\nBODY=${(await page.locator('body').innerText()).slice(0,800)}\nCALLS=${JSON.stringify(apiCalls)}\nPAGE_ERRORS=${JSON.stringify(shots)}`,{cause:error}); }
  return {page,context};
}

test('product review state, summary filtering, copy safety and mobile wrapping', async () => {
  const long=`<script>window.__xss=1</script>${'x'.repeat(10000)} 🙂`;
  const data=Array.from({length:51},(_,i)=>({id:`review-${i}`,rating:i===50?5:i%5+1,authorName:`Buyer ${i}`,verifiedPurchase:true,createdAt:new Date().toISOString(),text:i===0?long:`Review ${i}`}));
  const {page,context}=await open({role:'customer',reviews:data,total:51,distribution:{1:10,2:10,3:10,4:10,5:11}});
  await page.setViewportSize({width:390,height:844});
  assert.equal(await page.getByRole('heading',{name:'Customer reviews'}).count(),1);
  assert.equal(await page.locator('.customer-review-card').count(),50);
  await page.getByRole('button',{name:/5 stars/}).click();
  await page.waitForFunction(()=>document.querySelectorAll('.customer-review-card').length===11);
  assert.equal(await page.locator('.customer-review-card').count(),11);
  await page.getByRole('button',{name:/Clear 5-star filter/}).click();
  await page.waitForFunction(()=>document.querySelectorAll('.customer-review-card').length===50);
  await page.getByRole('button',{name:'Load more'}).click();
  await page.waitForFunction(()=>document.querySelectorAll('.customer-review-card').length===51);
  assert.equal(await page.locator('script').filter({hasText:'window.__xss'}).count(),0);
  await page.screenshot({path:'.tmp-review-phase2-product-390.png',fullPage:true});
  await page.setViewportSize({width:1440,height:1000});
  await page.screenshot({path:'.tmp-review-phase2-product-1440.png',fullPage:true});
  await context.close();
});

test('guest, ineligible customer, admin, and no-review empty state render distinct actions', async () => {
  for(const [role,reviews,expected] of [['guest',[],'Sign in to review'],['customer',[],'Reviews come from verified buyers'],['admin',[],'Open review moderation']]) {
    const {page,context}=await open({role,reviews,total:0});
    await page.locator('.customer-review-write').getByText(expected,{exact:false}).waitFor();
    assert.ok((await page.locator('.customer-review-write').innerText()).includes(expected));
    await context.close();
  }
  const {page,context}=await open({role:'guest',reviews:[],total:0});
  await page.getByText('No reviews yet. Be the first to review this product.').waitFor();
  assert.ok((await page.locator('.customer-review-summary').innerText()).includes('No reviews yet. Be the first to review this product.'));
  await context.close();
});
