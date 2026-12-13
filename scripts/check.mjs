import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import path from 'node:path';
const base=process.env.APP_URL||'http://localhost:4318';
const out=path.resolve('artifacts');await mkdir(out,{recursive:true});
const browser=await chromium.launch({executablePath:process.env.CHROME_PATH||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true});
const context=await browser.newContext({viewport:{width:1440,height:1000},deviceScaleFactor:1});
const page=await context.newPage();
const errors=[],failures=[],report={api:{},layouts:[],flows:[],errors,failures};
page.on('pageerror',e=>errors.push(e.message));
page.on('response',r=>{if(r.status()>=400&&!r.url().includes('not-an-image'))failures.push({status:r.status(),url:r.url().slice(0,180)});});
try{
 // Produce raster PWA icons from the app's own vector artwork.
 for(const size of [192,512]){await page.setViewportSize({width:size,height:size});await page.goto(base+'/icon.svg');await page.screenshot({path:path.resolve('public/icon-'+size+'.png'),omitBackground:true});}
 const get=async url=>{const response=await fetch(base+url);assert(response.ok,url+' returned '+response.status);return response.json();};
 const health=await get('/health');assert.equal(health.ok,true);report.api.health=health;
 const catalog=await get('/api/catalog');assert(catalog.items.length>=8);report.api.catalog={count:catalog.items.length,title:catalog.items[0].title};
 const invalid=await fetch(base+'/api/image?url='+encodeURIComponent('https://example.com/not-an-image.jpg'));assert.equal(invalid.status,400);report.api.imageHostGuard='passed';
 for(const [width,height] of [[1440,1000],[1024,900],[768,1024],[390,844],[320,740]]){
  await page.setViewportSize({width,height});await page.goto(base+'/#/discover');await page.locator('.comic-card').first().waitFor({timeout:60000});await page.locator('.comic-card img').first().evaluate(img=>img.decode());
  const info=await page.evaluate(()=>({width:window.innerWidth,scroll:document.documentElement.scrollWidth,cards:document.querySelectorAll('.comic-card').length,broken:[...document.querySelectorAll('.cover-link img,.hero-cover img')].filter(i=>i.complete&&i.naturalWidth===0).length}));
  assert(info.scroll<=width+1,'horizontal overflow at '+width);assert.equal(info.broken,0);report.layouts.push(info);
  if(width===1440||width===390)await page.screenshot({path:path.join(out,'discover-'+width+'.png'),fullPage:true});
 }
 await page.setViewportSize({width:1440,height:1000});
 // Search the real source, inspect details, bookmark and preserve it across reloads.
 await page.locator('#search-input').fill('日月同错');await page.locator('#search-form').evaluate(form=>form.requestSubmit());
 await page.locator('.comic-card[data-comic-id="644371"]').waitFor({timeout:60000});report.flows.push('real Tencent search');
 await page.locator('.comic-card[data-comic-id="644371"] .cover-link').click();await page.locator('#chapter-list .chapter-link').first().waitFor({timeout:60000});
 const chapters=await page.locator('#chapter-list .chapter-link').count();assert(chapters>20);report.api.chapterCount=chapters;
 await page.locator('.detail-copy [data-action="save"]').click();assert(await page.evaluate(()=>!!JSON.parse(localStorage.getItem('manjian:shelf'))['644371']));
 await page.reload();await page.locator('#chapter-list').waitFor();assert.match(await page.locator('.detail-copy [data-action="save"]').innerText(),/已在书架/);report.flows.push('bookmark persists after reload');
 await page.locator('#chapter-filter').fill('第一回');assert(await page.locator('#chapter-list .chapter-link').count()<chapters);await page.locator('#chapter-filter').fill('');
 await page.locator('[data-action="reverse-chapters"]').click();assert.equal(await page.locator('#chapter-list').getAttribute('data-reverse'),'true');await page.locator('[data-action="reverse-chapters"]').click();report.flows.push('chapter filter and reverse');
 await page.setViewportSize({width:390,height:844});await page.screenshot({path:path.join(out,'detail-390.png'),fullPage:false});
 // Open a known real public chapter, verify all original images then save page three.
 await page.goto(base+'/#/read/644371/2');await page.locator('#reader-pages img').first().waitFor({timeout:90000});
 await page.locator('#reader-pages img').first().evaluate(img=>img.decode());
 const imageCount=await page.locator('#reader-pages img').count();assert(imageCount>=20);report.api.publicChapterImages=imageCount;
 const first=await page.locator('#reader-pages img').first().evaluate(img=>({width:img.naturalWidth,height:img.naturalHeight,src:img.getAttribute('src')}));assert(first.width>=600);report.api.firstImage=first;
 await page.screenshot({path:path.join(out,'reader-390.png'),fullPage:false});
 await page.locator('#page-range').fill('2');await page.locator('#page-range').dispatchEvent('change');await page.waitForFunction(()=>JSON.parse(localStorage.getItem('manjian:history'))?.['644371']?.page===2);
 await page.locator('.reader-toolbar>a').click();await page.locator('#chapter-list').waitFor();await page.locator('.detail-mobile-buttons .btn-primary').click();await page.locator('#page-counter').waitFor();assert.match(await page.locator('#page-counter').innerText(),/^3 \/ /);report.flows.push('reading progress and resume');
 // Settings, page turns, dark mode and contents are usable on mobile.
 await page.locator('.reader-controls [data-action="settings"]').click();await page.locator('[data-action="set-mode"][data-value="page"]').click();await page.locator('[data-action="close-dialog"]').click();assert.equal(await page.locator('#reader-pages img').count(),1);
 await page.locator('[data-action="next"]').click();assert.match(await page.locator('#page-counter').innerText(),/^4 \/ /);
 await page.locator('.reader-controls [data-action="theme"]').click();assert.equal(await page.locator('html').getAttribute('data-theme'),'dark');report.flows.push('page mode, next page and dark mode');
 await page.locator('[data-action="reader-catalog"]').click();assert(await page.locator('dialog .chapter-link').count()>20);await page.locator('[data-action="close-dialog"]').click();
 await page.goto(base+'/#/shelf');await page.locator('.comic-card[data-comic-id="644371"]').waitFor();assert.match(await page.locator('.card-latest').first().innerText(),/第 4 页/);report.flows.push('shelf shows saved position');
 await page.goto(base+'/#/history');await page.locator('.comic-card').first().waitFor();report.flows.push('reading history');
 await page.goto(base+'/#/discover');await page.locator('.comic-card').first().waitFor();await page.locator('.mobile-nav [data-action="settings"]').click();await page.locator('[data-action="set-theme"][data-value="light"]').click();await page.locator('[data-action="close-dialog"]').click();
 const registration=await page.evaluate(async()=>{const reg=await navigator.serviceWorker.ready;return !!reg.active;});assert(registration);await page.reload();await page.locator('.comic-card').first().waitFor();
 await context.setOffline(true);await page.reload();await page.locator('.comic-card').first().waitFor();assert(await page.locator('.comic-card').count()>0);await context.setOffline(false);report.flows.push('PWA offline shell and cached catalog');
 assert.equal(errors.length,0,'browser errors: '+errors.join('; '));
 report.passed=true;
}catch(error){report.passed=false;report.failure={message:error.message,stack:error.stack};await page.screenshot({path:path.join(out,'failure.png'),fullPage:false}).catch(()=>{});console.error(error);process.exitCode=1;}
finally{await writeFile(path.join(out,'verification.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2));await browser.close();}
