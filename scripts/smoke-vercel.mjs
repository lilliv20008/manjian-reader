// 本地模拟 Vercel：以 handler 方式调用 Express app（不 listen）
import http from 'node:http';
process.env.DATA_DIR = './data-vercel-test';
const {app} = await import('../src/app.mjs');
const server = http.createServer(app);
await new Promise(r => server.listen(4399, r));
const get = async (p) => {
  const res = await fetch('http://127.0.0.1:4399' + p);
  return {status: res.status, type: res.headers.get('content-type'), body: (await res.text()).slice(0, 120)};
};
for (const p of ['/health', '/api/catalog', '/api/comics/bz:hanghaiwang-weitianrongyilang', '/', '/api/nope']) {
  const r = await get(p);
  console.log(p, r.status, (r.body || '').replace(/\s+/g, ' ').slice(0, 90));
}
server.close();
