import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';

const baseURL = process.env.TEST_ORIGIN || 'http://127.0.0.1:8136';
const browser = await chromium.launch({channel: process.env.TEST_CHANNEL});
try {
  const page = await browser.newPage({baseURL});
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('https://fonts.**', route => route.abort());
  await page.goto('/');
  const demo = page.waitForResponse(r => r.url().endsWith('/api/auth/demo-session'));
  await page.getByText('Enter Demo Studio', {exact:true}).first().click();
  const response = await demo;
  assert.equal(response.status(), 200);
  const {demo_event_slug: slug} = await response.json();
  assert.ok(slug);
  await page.waitForFunction(() => !document.body.innerText.includes('Enter Demo Studio'));
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
  for (const width of [360, 768, 1366]) {
    await page.setViewportSize({width, height:850});
    for (const route of ['/host','/events/new','/banner','/qr','/photographer','/archive/import','/processing','/storage','/e/'+slug,'/e/'+slug+'/scan']) {
      await page.goto(route,{waitUntil:'domcontentloaded'});
      await page.waitForFunction(() => document.body.innerText.trim().length > 35);
      await page.waitForTimeout(350);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      console.log(width, route, overflow, (await page.locator('h1').first().textContent({timeout:500}).catch(()=>''))?.slice(0,50));
      if(overflow>1) errors.push(width+' '+route+' overflow '+overflow);
      if(process.env.SCREENSHOTS && (width===360||width===1366)) await page.screenshot({path:'test-results/'+width+route.replaceAll('/','-')+'.png'});
    }
  }
  const cached = await page.evaluate(async()=> (await Promise.all((await caches.keys()).map(async k=>(await (await caches.open(k)).keys()).map(r=>new URL(r.url).pathname)))).flat());
  assert.ok(cached.includes('/index.html'));
  assert.ok(!cached.some(p=>p.startsWith('/api/')));
  assert.deepEqual(errors,[]);
} finally {
  await browser.close();
}
