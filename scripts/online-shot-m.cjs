const {chromium} = require('C:/Users/liv_liv/.dsh/runtimes/node/node_modules/playwright');
(async () => {
  const browser = await chromium.launch({channel:'msedge', headless:true});
  const ctx = await browser.newContext({viewport:{width:390,height:844}, deviceScaleFactor:2, isMobile:true, hasTouch:true});
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', e => errs.push('JS ' + e.message));
  await page.goto('https://manjian-app.netlify.app/', {waitUntil:'domcontentloaded', timeout:60000});
  await page.waitForTimeout(7000);
  await page.screenshot({path:'artifacts/shots3/online-m-home.png'});
  await page.goto('https://manjian-app.netlify.app/#/comic/bz:hanghaiwang-weitianrongyilang', {waitUntil:'domcontentloaded'});
  await page.waitForTimeout(8000);
  await page.screenshot({path:'artifacts/shots3/online-m-comic.png'});
  await page.goto('https://manjian-app.netlify.app/#/read/bz:hanghaiwang-weitianrongyilang/923108', {waitUntil:'domcontentloaded'});
  await page.waitForTimeout(9000);
  await page.screenshot({path:'artifacts/shots3/online-m-read.png'});
  console.log('errors:', JSON.stringify(errs));
  await browser.close();
})();
