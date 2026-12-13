const {createRequire} = require('node:module');
const requirePw = require;
const {chromium} = require('C:/Users/liv_liv/.dsh/runtimes/node/node_modules/playwright');
(async () => {
  const browser = await chromium.launch({channel:'msedge', headless:true});
  const page = await browser.newPage({viewport:{width:1440,height:900}});
  const errs = [];
  page.on('pageerror', e => errs.push('JS ' + e.message));
  page.on('response', r => { if (r.status() >= 400) errs.push(r.status() + ' ' + r.url().slice(0,90)); });

  await page.goto('https://manjian-app.netlify.app/', {waitUntil:'domcontentloaded', timeout:60000});
  await page.waitForTimeout(7000);
  await page.screenshot({path:'artifacts/shots3/online-home.png'});
  console.log('home cards:', await page.locator('.card').count(), '| title:', await page.title());

  await page.goto('https://manjian-app.netlify.app/#/comic/bz:hanghaiwang-weitianrongyilang', {waitUntil:'domcontentloaded'});
  await page.waitForTimeout(8000);
  await page.screenshot({path:'artifacts/shots3/online-comic.png'});
  console.log('comic h1:', await page.locator('h1').first().innerText().catch(()=>'n/a'));

  await page.goto('https://manjian-app.netlify.app/#/read/bz:hanghaiwang-weitianrongyilang/923108', {waitUntil:'domcontentloaded'});
  await page.waitForTimeout(10000);
  await page.screenshot({path:'artifacts/shots3/online-read.png'});
  const imgs = await page.evaluate(() => Array.from(document.querySelectorAll('img')).filter(i=>i.naturalWidth>300).map(i => ({w: i.naturalWidth, h: i.naturalHeight})));
  console.log('reader imgs:', imgs.length, JSON.stringify(imgs.slice(0,4)));
  console.log('errors:', JSON.stringify(errs.slice(0,8)));
  await browser.close();
})();
