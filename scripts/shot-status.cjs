const { chromium } = require('C:/Users/liv_liv/.dsh/runtimes/node/node_modules/playwright');
(async () => {
  const b = await chromium.launch({ channel: 'msedge' });
  const p = await b.newPage({ viewport: { width: 1440, height: 900 } });
  await p.goto('http://127.0.0.1:4318/#/home', { waitUntil: 'networkidle' });
  await p.click('[data-action=status]');
  await p.waitForTimeout(1500);
  await p.screenshot({ path: 'artifacts/shots/d-status.png' });
  console.log('ok');
  await b.close();
})();
