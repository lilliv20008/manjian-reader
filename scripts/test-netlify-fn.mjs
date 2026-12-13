process.env.DATA_DIR = './data-netlify-test';
const {default: handler} = await import('../api/index.mjs');
const call = async (p) => { const r = await handler(new Request('https://x.netlify.app' + p, {headers:{accept:'application/json'}}), {}); return {status:r.status, json: await r.json().catch(()=>null)}; };
const ch = await call('/api/comics/bz:hanghaiwang-weitianrongyilang/chapters/923108');
console.log('chapter', ch.status, 'images', ch.json?.images?.length, ch.json?.images?.[0]?.url);
const url = ch.json?.images?.[0]?.url;
if (url) {
  const r = await handler(new Request('https://x.netlify.app/api/image?url=' + encodeURIComponent(url)), {});
  const buf = Buffer.from(await r.arrayBuffer());
  console.log('proxy', r.status, r.headers.get('content-type'), buf.length, 'bytes magic', buf.subarray(0,12).toString('hex'));
}
process.exit(0);
