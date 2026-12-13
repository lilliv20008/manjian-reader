// 纯 API 部署到 Netlify：不依赖 netlify-cli，额度恢复后可直接跑
// 用法：node scripts/netlify-deploy.mjs [--site SITE_ID]
import {readFileSync, existsSync} from 'node:fs';
import {homedir} from 'node:os';
import {execFileSync} from 'node:child_process';

const SITE_ID = process.argv.includes('--site')
  ? process.argv[process.argv.indexOf('--site') + 1]
  : '23f19a0f-e656-4403-abe3-7e4e9e234511';

function token() {
  if (process.env.NETLIFY_AUTH_TOKEN) return process.env.NETLIFY_AUTH_TOKEN;
  const cfg = JSON.parse(readFileSync(homedir() + '/AppData/Roaming/netlify/Config/config.json', 'utf8'));
  return cfg.users?.[cfg.userId]?.auth?.token ?? Object.values(cfg.users ?? {})[0]?.auth?.token;
}

const t = token();
if (!t) throw new Error('没有找到 Netlify token：先运行 netlify login');

// 1. 构建（CLI 负责打函数包）
console.log('→ netlify build');
execFileSync('netlify', ['build'], {stdio: 'inherit'});

// 2. 打静态站点的 zip
if (!existsSync('.netlify')) throw new Error('构建产物缺失：.netlify/ 不存在');
if (existsSync('dist.zip')) execFileSync('powershell', ['-NoProfile', '-Command', 'Remove-Item dist.zip -Force']);
execFileSync('powershell', ['-NoProfile', '-Command', "Compress-Archive -Path 'public\\*' -DestinationPath 'dist.zip' -Force"]);
const zip = readFileSync('dist.zip');

// 3. POST 部署
const r = await fetch('https://api.netlify.com/api/v1/sites/' + SITE_ID + '/deploys', {
  method: 'POST',
  headers: {Authorization: 'Bearer ' + t, 'Content-Type': 'application/zip'},
  body: zip,
});
const out = await r.json();
if (!r.ok) {
  console.error('部署失败', r.status, out);
  console.error('若是 "Account credit usage exceeded"：到 https://app.netlify.com/teams/liu-lil/billing 添加 credits');
  process.exit(1);
}
console.log('部署成功：', out.ssl_url ?? out.url);
