// 用新账号一键部署到 Netlify（无需 netlify-cli 登录态）
// 用法：
//   NETLIFY_AUTH_TOKEN=xxx node scripts/netlify-deploy-token.mjs
//   可选：SITE_NAME=manjian-reader  TEAM_SLUG=liu-lil
import {readFileSync, existsSync, rmSync} from 'node:fs';
import {execFileSync} from 'node:child_process';

const TOKEN = process.env.NETLIFY_AUTH_TOKEN;
if (!TOKEN) {
  console.error('缺少 NETLIFY_AUTH_TOKEN。到 https://app.netlify.com/user/applications#personal-access-tokens 生成后：');
  console.error('  NETLIFY_AUTH_TOKEN=xxx node scripts/netlify-deploy-token.mjs');
  process.exit(1);
}
const SITE_NAME = process.env.SITE_NAME || 'manjian-app';
const SITE_ID = process.env.SITE_ID || '';
const TEAM_SLUG = process.env.TEAM_SLUG || '';

const api = async (method, path, body, headers = {}) => {
  const res = await fetch('https://api.netlify.com/api/v1' + path, {
    method,
    headers: {Authorization: 'Bearer ' + TOKEN, 'Content-Type': 'application/json', ...headers},
    body,
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  return {status: res.status, json, text};
};

// 1. 确认账号
const me = await api('GET', '/accounts');
const account = me.json?.[0];
console.log('账号:', account?.name, '| plan:', account?.type_name, '| slug:', account?.slug,
  '| credits:', JSON.stringify(account?.capabilities?.credits));

// 2. 找或建站点
const sites = await api('GET', '/sites');
let site = SITE_ID ? sites.json?.find((s) => s.id === SITE_ID) : null;
site = site || sites.json?.find((s) => s.name === SITE_NAME);
if (!site) {
  const created = await api('POST', '/sites', JSON.stringify({name: SITE_NAME, ...(TEAM_SLUG ? {account_slug: TEAM_SLUG} : {})}));
  if (!created.json?.id) {
    console.error('创建站点失败:', created.status, created.text.slice(0, 300));
    process.exit(1);
  }
  site = created.json;
  console.log('已创建站点:', site.name, site.ssl_url);
} else {
  console.log('复用站点:', site.name, site.ssl_url);
}

// 3. 构建函数包（本地 netlify build）
console.log('→ netlify build');
try {
  execFileSync('netlify', ['build'], {stdio: 'inherit'});
} catch (e) {
  console.error('构建失败（会用已存在的 .netlify 产物继续）');
}
if (!existsSync('.netlify/functions')) {
  console.error('缺少 .netlify/functions，无法部署函数');
  process.exit(1);
}

// 4. 打静态站点 zip
if (existsSync('dist.zip')) rmSync('dist.zip');
execFileSync('powershell', ['-NoProfile', '-Command', "Compress-Archive -Path 'public\\*' -DestinationPath 'dist.zip' -Force"]);
const zip = readFileSync('dist.zip');
console.log('静态包:', zip.length, '字节');

// 5. 上传部署
const dep = await fetch('https://api.netlify.com/api/v1/sites/' + site.id + '/deploys', {
  method: 'POST',
  headers: {Authorization: 'Bearer ' + TOKEN, 'Content-Type': 'application/zip'},
  body: zip,
});
const out = await dep.json();
if (!dep.ok) {
  console.error('部署被拒:', dep.status, JSON.stringify(out).slice(0, 300));
  if (String(out.error || '').includes('credit')) {
    console.error('→ 账号额度不足：https://app.netlify.com/teams/' + (account?.slug || '') + '/billing');
  }
  process.exit(1);
}
console.log('部署已提交:', out.id, out.state ?? '', out.ssl_url ?? '');

// 6. 等 ready
for (let i = 0; i < 40; i++) {
  await new Promise((r) => setTimeout(r, 3000));
  const st = await api('GET', '/deploys/' + out.id);
  const state = st.json?.state;
  console.log('  state:', state);
  if (state === 'ready') { console.log('上线:', st.json.ssl_url || site.ssl_url); break; }
  if (state === 'error') { console.error('部署出错:', st.json.error_message); process.exit(1); }
}
