const { chromium } = require('C:/Users/liv_liv/.dsh/runtimes/node/node_modules/playwright');
(async () => {
  const b = await chromium.launch({ channel: 'msedge' });
  const p = await b.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const errs = [];
  p.on('pageerror', e => errs.push(e.message));
  await p.goto('http://127.0.0.1:4318/#/read/644371/2', { waitUntil: 'networkidle' });
  await p.waitForTimeout(3000);
  await p.screenshot({ path: 'C:/Users/liv_liv/Downloads/manhua-reader/artifacts/shots/m-read-local.png' });
  const sub = await p.textContent('#rt-sub');
  const imgs = await p.$$eval('#pages img', els => els.map(e => e.naturalWidth).slice(0, 5));
  console.log('SUB', sub, 'IMGS', JSON.stringify(imgs), 'ERRS', JSON.stringify(errs));
  await b.close();
})();
