// Netlify Functions v2 入口：把整个 Express App 挂到 /api 路径下。
// Netlify 会把 public/ 作为静态站点，/api/* 全部落到这个函数。
import process from 'node:process';

process.env.DATA_DIR ||= '/tmp/manjian';
process.env.NODE_ENV ||= 'production';

const {app} = await import('../src/app.mjs');

function toHeaders(req) {
  const headers = {};
  for (const [k, v] of req.headers) headers[k] = v;
  return headers;
}

export default async (request /* Request */, context /* Context */) => {
  const url = new URL(request.url);
  const method = request.method.toUpperCase();
  const hasBody = !['GET', 'HEAD'].includes(method);
  const body = hasBody ? Buffer.from(await request.arrayBuffer()) : undefined;

  const req = {
    method,
    url: url.pathname + url.search,
    originalUrl: url.pathname + url.search,
    headers: toHeaders(request),
    query: Object.fromEntries(url.searchParams),
    body,
    // Express 里没有 bot 后端，这里只保证 req.path / req.ip 之类不炸
    get(h) { return this.headers[String(h).toLowerCase()]; },
  };

  return new Promise((resolve, reject) => {
    const chunks = [];
    const res = {
      statusCode: 200,
      headers: {},
      headersSent: false,
      setHeader(k, v) { this.headers[String(k).toLowerCase()] = String(v); return this; },
      getHeader(k) { return this.headers[String(k).toLowerCase()]; },
      removeHeader(k) { delete this.headers[String(k).toLowerCase()]; },
      writeHead(code, hdrs) {
        this.statusCode = code;
        if (hdrs) for (const [k, v] of Object.entries(hdrs)) this.setHeader(k, v);
        this.headersSent = true;
        return this;
      },
      status(code) { this.statusCode = code; return this; },
      write(chunk) {
        if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        this.headersSent = true;
        return true;
      },
      end(chunk) {
        if (chunk && typeof chunk !== 'function') {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        }
        this.headersSent = true;
        const buf = Buffer.concat(chunks);
        const headers = new Headers();
        for (const [k, v] of Object.entries(this.headers)) {
          if (['content-length', 'content-encoding', 'transfer-encoding'].includes(k)) continue;
          try { headers.set(k, v); } catch {}
        }
        resolve(new Response(buf.length ? buf : null, {status: this.statusCode, headers}));
      },
    };
    app(req, res, (err) => {
      if (err) return reject(err);
      resolve(new Response('not found', {status: 404}));
    });
  });
};

export const config = { path: ['/api/*', '/health'] };
