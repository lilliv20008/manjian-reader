# Netlify 部署

## 一句话

配置与函数入口已写好、本地构建与函数调用**已实测通过**；只剩把包上传到 Netlify 这一步。
旧账号（LIU lil / 13668740901a@gmail.com）被 Netlify 账号级拦截：

```json
403 {"error":"Account credit usage exceeded - new deploys are blocked until credits are added"}
```

换新账号后，用下面任一方式发布即可。

---

## 方式 A：新账号 token（推荐，一条命令）

1. 用新账号登录 https://app.netlify.com
2. 打开 https://app.netlify.com/user/applications#personal-access-tokens → **New access token** → 复制
3. 运行：

```bash
cd C:/Users/liv_liv/Downloads/manhua-reader
NETLIFY_AUTH_TOKEN=<你的token> node scripts/netlify-deploy-token.mjs
```

脚本会：校验账号额度 → 找/建 `manjian-reader` 站点 → `netlify build` 打函数包 → 压缩 `public/` → 上传 → 轮询到 `ready` 并打印地址。

可选环境变量：`SITE_NAME`（默认 manjian-reader）、`TEAM_SLUG`（多团队时指定）。

## 方式 B：CLI 登录新账号

```bash
cd C:/Users/liv_liv/Downloads/manhua-reader
netlify logout && netlify login     # 用新账号授权
netlify sites:create --name manjian-reader-x
netlify link --name manjian-reader-x
netlify deploy --prod
```

## 方式 C：连 GitHub 自动构建

仓库 https://github.com/lilliv20008/manjian-reader 已含 `netlify.toml` 与 `api/index.mjs`：
Netlify 面板 → **Add new project → Import an existing project → GitHub → manjian-reader**，
构建命令与发布目录由 `netlify.toml` 自动给出，直接 Deploy 即可，后续 push 自动重建。

---

## 已就绪的文件

| 文件 | 作用 |
| --- | --- |
| `netlify.toml` | `publish=public`、`[functions] directory=api`、esbuild 打包、`/api/*` 强制转函数、`included_files=["src/**","vendor/**"]`、`sw.js` 不缓存 |
| `api/index.mjs` | Netlify Functions v2 入口：WHATWG Request → Express req/res，`config.path=['/api/*','/health']`，函数内 `DATA_DIR=/tmp/manjian` |
| `scripts/netlify-deploy-token.mjs` | 纯 token 部署（建站 + build + 上传 + 轮询） |
| `scripts/netlify-deploy.mjs` | 复用已登录 CLI 的部署（zip 上传） |

## 实测记录（本地函数入口，直接构造 Request 调 handler）

| 请求 | 结果 |
| --- | --- |
| `/health` | 200 `{"ok":true,"name":"漫间","version":"1.2.0"}` |
| `/api/catalog` | 200，首页 12+ 部漫画 |
| `/api/comics/bz:hanghaiwang-weitianrongyilang` | 200，航海王 1065 话，作者 尾田荣一郎 |
| `/api/comics/.../chapters/923108` | 200，20 张整话原图（第600话，原本腾讯付费话） |
| `/api/image?url=…` | 200，`image/webp`，113,688 字节，magic `52494646…57454250` |

`netlify build` 本地输出：

```
build.command  npm install --omit=dev --omit=optional   ✔
Functions bundling  api/index.mjs                       ✔
Netlify Build Complete（5.5s）
```

## 部署后的注意事项

- 函数只读文件系统 → 图片/目录缓存写 `/tmp/manjian`，实例回收会重建（不影响阅读，只是首次稍慢）
- 免费函数冷启动约 1–2 秒；目录接口本身要访问包子漫画 API，实测 2–4 秒（首次），命中缓存后 <100ms
- 若站点域名访问异常，可在 Netlify 面板看 Deploy log 与 Function log
