// Netlify Function 入口：复用同一个 Express App
process.env.DATA_DIR ||= '/tmp/manjian';

const {app} = await import('../../src/app.mjs');

export default async (request, context) => {
  // 把 WHATWG Request 转成 Node-ish 调用，交给 Express 处理
  const url = new URL(request.url);
  const headers = Object.fromEntries(request.headers);
  const body = ['GET', 'HEAD'].includes(request.method) ? undefined : Buffer.from(await request.arrayBuffer());
  return new Promise((resolve) => {
    const chunks = [];
    const res = {
      statusCode: 200,
      headers: {},
      setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
      getHeader(k) { return this.headers[k.toLowerCase()]; },
      status(code) { this.statusCode = code; return this; },
      write(chunk) { chunks.push(Buffer.from(chunk)); return true; },
      end(chunk) {
        if (chunk) chunks.push(Buffer.from(chunk));
        resolve(new Response(Buffer.concat(chunks), {status: this.statusCode, headers: this.headers}));
      },
    };
    app({method: request.method, url: url.pathname + url.search, headers, body}, res, () => resolve(new Response('not found', {status: 404})));
  });
};
