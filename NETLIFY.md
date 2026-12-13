# 已上线：https://manjian-app.netlify.app

Netlify 生产部署完成（账号 liv lil / lillivondacloud@gmail.com，团队 liv-lil，计划 Free）。

## 线上实测（2026-12-13）

| 请求 | 结果 |
| --- | --- |
| `GET /` | 200 · 4,903 B · 标题「漫间 · 漫画阅读」 |
| `GET /health` | 200 `{"ok":true,"name":"漫间","version":"1.2.0"}` · 0.9 s |
| `GET /api/catalog` | 200 · 10,338 B · 12 部（首页卡片）· 1.1 s |
| `GET /api/source` | 200 · 双图源健康（腾讯 ok / 包子漫画 ok） |
| `GET /api/comics/bz:hanghaiwang-weitianrongyilang` | 200 · 149,018 B · 航海王 1065 话 · 1.1 s |
| `GET /api/comics/…/chapters/923108` | 200 · 第600话「再次出发之岛」20 张整话原图 · 1.1 s |
| `GET /api/image?url=…` | 200 · `image/webp` · 113,688 B · magic `RIFF…WEBP` |

浏览器实测（Playwright + Edge）：
- 桌面 1440×900：发现页 35 张封面、详情页 1065 话章节网格、阅读页第600话首屏正常
- 手机 390×844：底部 tabbar、三列封面、阅读页全屏铺满
- **0 页面错误、0 失败请求**

## 部署踩到的三个坑（都已修）

1. **旧账号被 Netlify 账号级拦截**
   ```json
   403 {"error":"Account credit usage exceeded - new deploys are blocked until credits are added"}
   ```
   旧号（LIU lil / 13668740901a）Free credit-free 计划且 `has_stripe_payment_method:false`、`has_builds:false`，所有站点（含原有 mixdesk-514）一律 403。换新号后正常。

2. **zip 直传不带函数**
   用 `POST /sites/{id}/deploys` + `Content-Type: application/zip` 只上传静态文件，函数一个都不会带（`available_functions: []`）。必须用 `netlify deploy --prod --dir public`，CLI 才会把 `.netlify/functions/index.zip` 一起传上去。

3. **redirect 与 Functions v2 的 `config.path` 冲突**
   同时存在 `[[redirects]] /api/* → /.netlify/functions/index/:splat` 和 `export const config = {path:['/api/*','/health']}` 时，只有 `/health` 通，`/api/*` 全 404。删掉 redirect、交给 `config.path` 独占后全部正常。

## 文件

| 文件 | 作用 |
| --- | --- |
| `netlify.toml` | `publish=public`、`[functions] directory=api`、esbuild、`included_files=["src/**","vendor/**"]`、`sw.js` no-cache、安全响应头 |
| `api/index.mjs` | Functions v2 入口：WHATWG `Request` → Express `req/res`，`config.path=['/api/*','/health']`，函数内 `DATA_DIR=/tmp/manjian` |
| `.netlify/state.json` | 绑定站点 `fc9aacd5-…`（manjian-app） |
| `scripts/netlify-deploy.mjs` | 复用已登录 CLI 的 zip 部署（仅静态，一般不用） |
| `scripts/netlify-deploy-token.mjs` | 纯 token 部署（`NETLIFY_AUTH_TOKEN=xxx SITE_ID=… node …`），建站 + build + 上传 + 轮询 ready |
| `scripts/online-shot.cjs` / `online-shot-m.cjs` | 线上桌面 / 手机截图验证 |

## 重新部署

```bash
cd C:/Users/liv_liv/Downloads/manhua-reader
netlify deploy --prod --dir public
```

或连 GitHub 自动构建（仓库 https://github.com/lilliv20008/manjian-reader 已含全部配置）。

## 运行环境说明

- 函数只读文件系统 → 图片/目录缓存写 `/tmp/manjian`，实例回收后重建（不影响阅读，只是首次稍慢）
- 冷启动约 1–2 秒；目录接口首次要访问包子漫画 API（实测 1–4 秒），命中后 <100 ms
- 免费额度：100 GB 带宽 / 300 credits / 月；本项目带宽 14.9 MB 级别，远未触及
