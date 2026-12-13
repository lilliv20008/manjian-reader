import express from 'express';
import {createHash} from 'node:crypto';
import {mkdir, readFile, writeFile, stat, readdir, unlink} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {sourceService} from './tencent-source.mjs';
import {createBaozimhSource, isBaozimhImage, BAOZIMH_UA, httpGet as bzGet} from './baozimh-source.mjs';
import {createLocalLibrary} from './local-library.mjs';
// 主图源：包子漫画（整话原图，含 VIP 话，无需账号）；备源：腾讯动漫。
const baozimh = createBaozimhSource();
const sources = {baozimh, tencent: sourceService};
const root=fileURLToPath(new URL('../',import.meta.url));
let libraryConfig={};
try{libraryConfig=JSON.parse(await readFile(path.join(root,'data','library-config.json'),'utf8'));}catch{}
const libraryRoots=process.env.COMIC_LIBRARY_ROOTS?process.env.COMIC_LIBRARY_ROOTS.split(path.delimiter):(libraryConfig.roots||['downloads']);
const localLibrary=createLocalLibrary({roots:libraryRoots.map(p=>path.resolve(root,p))});
const app=express();
const dataDir=process.env.DATA_DIR?path.resolve(process.env.DATA_DIR):path.join(root,'data');
const imageDir=process.env.IMAGE_CACHE_DIR?path.resolve(process.env.IMAGE_CACHE_DIR):path.join(dataDir,'image-cache');
await mkdir(imageDir,{recursive:true});
app.disable('x-powered-by');
app.use(express.json({limit:'2mb'}));
app.use((req,res,next)=>{res.set('X-Content-Type-Options','nosniff');res.set('Referrer-Policy','no-referrer');next();});
const asyncRoute=fn=>(req,res,next)=>Promise.resolve(fn(req,res)).catch(next);
// 图源前缀：id 形如 bz:hanghaiwang-weitianrongyilang / tx:505430；不带前缀默认包子漫画，数字 id 落到腾讯。
const BZ_PREFIX='bz:',TX_PREFIX='tx:';
const pickSource=(raw)=>{const id=String(raw||'');if(id.startsWith(BZ_PREFIX))return {source:baozimh,id:id.slice(BZ_PREFIX.length)};if(id.startsWith(TX_PREFIX))return {source:sourceService,id:id.slice(TX_PREFIX.length)};if(/^\\d+$/.test(id))return {source:sourceService,id};return {source:baozimh,id};};
const withPrefix=(source,id)=>source===baozimh?BZ_PREFIX+id:TX_PREFIX+id;
app.get('/api/catalog',asyncRoute(async(req,res)=>{
 const {keyword='',genre='',page=1}=req.query;
 if(req.query.local==='1'){const data=await localLibrary.catalog();const q=String(keyword).toLocaleLowerCase();data.items=data.items.filter(c=>(!q||[c.title,c.author,...(c.tags||[])].join(' ').toLocaleLowerCase().includes(q))&&(!genre||(c.tags||[]).includes(String(genre))));res.json(data);return;}
 const source=req.query.source==='tencent'?sourceService:baozimh;
 const data=await source.catalog({keyword:String(keyword).slice(0,100),genre:String(genre).slice(0,20),page:Math.max(1,Math.min(100,Number(page)||1))});
 const prefixed=source===baozimh?BZ_PREFIX:TX_PREFIX;
 data.items=(data.items||[]).map(item=>({...item,source:source===baozimh?'baozimh':'tencent',id:String(item.id).startsWith(prefixed)?item.id:prefixed+item.id}));
 data.source=source===baozimh?'baozimh':'tencent';
 res.json(data);
}));
app.get('/api/comics/:id',asyncRoute(async(req,res)=>{
 const {source,id}=pickSource(req.params.id);
 const local=await localLibrary.detail(id);
 if(local){res.json(local);return;}
 const comic=await source.detail(id);
 res.json({...comic,source:source===baozimh?'baozimh':'tencent',id:withPrefix(source,comic.id||id)});
}));
app.get('/api/comics/:id/chapters/:cid',asyncRoute(async(req,res)=>{
 const {source,id}=pickSource(req.params.id);
 const cid=String(req.params.cid);
 const local=await localLibrary.chapter(id,cid);
 if(local){res.json(local);return;}
 res.json(await source.chapter(id,cid));
}));
app.get('/api/library',asyncRoute(async(req,res)=>res.json(await localLibrary.health())));
app.get('/api/source',asyncRoute(async(req,res)=>res.json({...await sourceService.health(),baozimh:await baozimh.health(),library:await localLibrary.health()})));
const inFlight=new Map();
const allowedImageHost=host=>host==='manhua.acimg.cn'||host.endsWith('.acimg.cn')||host==='ac.tc.qq.com'||host==='ac.gtimg.com'||host==='gtimgcdn.ac.qq.com'||host==='acimg.qq.com'||host.endsWith('.6wm.top')||host==='baozimh.org';
async function cachedImage(url){
 if(inFlight.has(url))return inFlight.get(url);
 const task=(async()=>{
  const key=createHash('sha256').update(url).digest('hex');
  const file=path.join(imageDir,key+'.bin');const meta=path.join(imageDir,key+'.json');
  try {const info=JSON.parse(await readFile(meta,'utf8'));if(Date.now()-info.at<7*864e5)return {data:await readFile(file),type:info.type};}catch{}
  const controller=new AbortController();const timeout=setTimeout(()=>controller.abort(),25000);
  const isBz=new URL(url).hostname.endsWith('6wm.top');
  try{
   // 包子漫画的图床用 node fetch(undici) 会超时，直接走 https.request
   if(isBz){
    const res=await bzGet(url,{headers:{'User-Agent':BAOZIMH_UA,Referer:'https://baozimh.org/',Accept:'image/avif,image/webp,image/*,*/*;q=0.8'}});
    if(res.status!==200||!res.type.startsWith('image/')){const err=new Error('图片暂时加载失败，请重试');err.status=502;throw err;}
    if(res.body.length>16*1024*1024)throw new Error('图片尺寸过大');
    await writeFile(file,res.body);await writeFile(meta,JSON.stringify({type:res.type,at:Date.now()}));
    return {data:res.body,type:res.type};
   }
   const upstream=await fetch(url,{headers:{'User-Agent':'Mozilla/5.0','Referer':'https://ac.qq.com/'},signal:controller.signal,redirect:'error'});
   if(!upstream.ok){const err=new Error('图片暂时加载失败，请重试');err.status=502;throw err;}
   const type=upstream.headers.get('content-type')||'';
   if(!type.startsWith('image/')){const err=new Error('上游返回的图片格式异常');err.status=502;throw err;}
   const declared=Number(upstream.headers.get('content-length')||0);
   if(declared>16*1024*1024)throw new Error('图片尺寸过大');
   const reader=upstream.body.getReader();const chunks=[];let total=0;
   for(;;){const {done,value}=await reader.read();if(done)break;total+=value.length;if(total>16*1024*1024){await reader.cancel();throw new Error('图片尺寸过大');}chunks.push(value);}
   const data=Buffer.concat(chunks);
   await writeFile(file,data);await writeFile(meta,JSON.stringify({type,at:Date.now()}));
   return {data,type};
  }finally{clearTimeout(timeout);}
 })().finally(()=>inFlight.delete(url));inFlight.set(url,task);return task;
}
app.get('/api/image',asyncRoute(async(req,res)=>{
 let url;try{url=new URL(String(req.query.url||''));}catch{const e=new Error('图片地址格式错误');e.status=400;throw e;}
 if(url.protocol!=='https:'||!allowedImageHost(url.hostname)||url.username||url.password||url.port){const e=new Error('图片来源未收录');e.status=400;throw e;}
 const local=await localLibrary.image(url.href);
 if(local){res.set({'Content-Type':local.type,'Cache-Control':'public, max-age=604800, immutable','X-Manjian-Source':'local'});res.sendFile(local.file);return;}
 const {data,type}=await cachedImage(url.href);
 res.set({'Content-Type':type,'Cache-Control':'public, max-age=604800, immutable'}).send(data);
}));
// 账号 Cookie 设置：只保存在内存里，不落盘、不写日志；重启后需要重新填。
app.get('/api/settings',asyncRoute(async(req,res)=>res.json({hasCookie:sourceService.hasCookie?.()??false,envCookie:Boolean(process.env.QQ_COOKIE)})));
app.post('/api/settings/cookie',asyncRoute(async(req,res)=>{
 const cookie=String(req.body?.cookie||'');
 if(cookie.length>4000){const e=new Error('Cookie 过长');e.status=400;throw e;}
 res.json(sourceService.setCookie?.(cookie)||{hasCookie:false});
}));
app.delete('/api/settings/cookie',asyncRoute(async(req,res)=>res.json(sourceService.setCookie?.('')||{hasCookie:false})));
app.get('/vendor/lucide.js',(req,res)=>res.sendFile(path.join(root,'node_modules','lucide','dist','umd','lucide.js')));
app.get('/health',(req,res)=>res.json({ok:true,name:'漫间',version:'1.2.0'}));
app.use(express.static(path.join(root,'public'),{etag:true,setHeaders(res,file){if(file.endsWith('sw.js'))res.set('Cache-Control','no-cache');}}));
app.use((err,req,res,next)=>{console.error(req.path,err.message);res.status(err.status||502).json({error:err.message||'图源暂时繁忙，请稍后重试',code:err.code||'SOURCE_ERROR',sourceUrl:err.sourceUrl});});
function assertId(id){if(!/^\d{1,12}$/.test(id)){const e=new Error('漫画或章节编号错误');e.status=400;throw e;}}
// Keep the disk cache bounded. Remove the oldest files when it exceeds 180 MB.
async function trimCache(){try{const names=await readdir(imageDir);const rows=await Promise.all(names.map(async name=>{const file=path.join(imageDir,name);const s=await stat(file);return {file,size:s.size,mtime:s.mtimeMs};}));let size=rows.reduce((n,x)=>n+x.size,0);for(const x of rows.sort((a,b)=>a.mtime-b.mtime)){if(size<150*1024*1024)break;if(size>180*1024*1024||x.mtime<Date.now()-14*864e5){await unlink(x.file);size-=x.size;}}}catch{}}
// Manual maintenance from the UI: DELETE /api/cache keeps only N bytes (default: everything else optional).
async function clearCache(keep=0){let removed=0,freed=0;try{const names=await readdir(imageDir);const rows=await Promise.all(names.map(async name=>{const file=path.join(imageDir,name);try{const s=await stat(file);return {file,size:s.size,mtime:s.mtimeMs};}catch{return null;}}));let size=rows.filter(Boolean).reduce((n,x)=>n+x.size,0);for(const x of rows.filter(Boolean).sort((a,b)=>a.mtime-b.mtime)){if(keep>0&&size<=keep)break;try{await unlink(x.file);removed++;freed+=x.size;size-=x.size;}catch{}}}catch{}return {removed,freed,bytes:await cacheBytes()};}
async function cacheBytes(){try{const names=await readdir(imageDir);let n=0;for(const name of names){try{n+=(await stat(path.join(imageDir,name))).size;}catch{}}return n;}catch{return 0;}}
app.delete('/api/cache',asyncRoute(async(req,res)=>{const max=Math.max(0,Number(req.query.max)||0);res.json(await clearCache(max));}));
app.get('/api/cache',asyncRoute(async(req,res)=>res.json({bytes:await cacheBytes()})));await trimCache();
const timer=setInterval(trimCache,30*60*1000);timer.unref();
app.use((req,res)=>{if(req.accepts('html')&&!req.path.startsWith('/api/'))res.sendFile(path.join(root,'public','index.html'));else res.status(404).json({error:'页面不存在',code:'NOT_FOUND'});});

export {app};
export const imageCacheDir = imageDir;
export async function shutdown(){await sourceService.close?.();}
export default app;
