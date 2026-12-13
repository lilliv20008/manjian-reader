#!/usr/bin/env node
/* 用 Koyeb 公开 API 一键部署漫间漫画阅读器
 * 用法：
 *   KOYEB_TOKEN=<API token> node scripts/deploy-koyeb.mjs
 * Token 位置：https://app.koyeb.com/account/api （Create API token，选 organization 权限）
 * 前置：Koyeb 里要先授权 GitHub App 能读你的仓库（一次即可，控制台 Create Service 时也会引导）
 */
const API = 'https://app.koyeb.com/v1';
const TOKEN = process.env.KOYEB_TOKEN;
if (!TOKEN) { console.error('缺少 KOYEB_TOKEN'); process.exit(2); }
const APP_NAME = process.env.KOYEB_APP || 'manjian-reader';
const REPO = process.env.KOYEB_REPO || 'lilliv20008/manjian-reader';
const BRANCH = process.env.KOYEB_BRANCH || 'main';
const PORT = 8000;

async function call(method, path, body) {
  const res = await fetch(API + path, {
    method,
    headers: { Authorization: 'Bearer ' + TOKEN, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data; try { data = JSON.parse(text); } catch { data = { raw: text.slice(0, 400) }; }
  if (!res.ok) console.error('[!]', method, path, res.status, JSON.stringify(data).slice(0, 900));
  return { ok: res.ok, status: res.status, data };
}

const apps = await call('GET', '/apps');
if (!apps.ok) process.exit(1);
let app = apps.data.apps?.find((a) => a.name === APP_NAME);
if (!app) {
  const created = await call('POST', '/apps', { name: APP_NAME });
  if (!created.ok) process.exit(1);
  app = created.data.app;
  console.log('app created:', app.id, app.name);
} else console.log('app exists:', app.id, app.name);

const definition = {
  name: APP_NAME,
  type: 'WEB',
  regions: ['was'],
  instance_types: [{ type: 'free' }],
  ports: [{ port: PORT, protocol: 'HTTP' }],
  routes: [{ path: '/', port: PORT }],
  health_checks: [{ http: { path: '/health' }, grace_period: 20, interval: 30, restart_limit: 5, timeout: 10 }],
  scalings: [{ min: 0, max: 1 }],
  env: [
    { key: 'NODE_ENV', value: 'production' },
    { key: 'DATA_DIR', value: '/tmp/manjian' },
    { key: 'PORT', value: String(PORT) },
  ],
  git: { repository: REPO, branch: BRANCH, builder: 'DOCKERFILE', dockerfile: '/Dockerfile' },
};

const svcList = await call('GET', '/services?app_id=' + app.id);
const existing = svcList.data?.services?.find((s) => s.name === APP_NAME || s.definition?.name === APP_NAME);
if (existing) {
  console.log('service exists:', existing.id, '→ 触发重新部署');
  const upd = await call('PUT', '/services/' + existing.id, { definition, skip_deployment: false });
  console.log('update:', upd.status);
} else {
  const created = await call('POST', '/services', { app_id: app.id, definition });
  console.log('create:', created.status, JSON.stringify(created.data).slice(0, 500));
}

const after = await call('GET', '/services?app_id=' + app.id);
for (const s of after.data?.services || []) {
  console.log('service', s.name, s.id, 'status=', s.status, 'url=', s.domains?.[0]?.name ? 'https://' + s.domains[0].name : '(待分配)');
}
