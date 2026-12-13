# 部署到免费服务器

本工程是**一个标准 Node 22 服务**，没有任何原生依赖、不装浏览器、不写死路径，所以所有免费 PaaS 都能直接跑。缓存目录用 `DATA_DIR` 指到可写盘即可。

## 免费平台对照（按"能不能白嫖、上手难度"排序）

| 平台 | 免费额度 | 是否需要信用卡 | 冷启动 | 推荐度 |
|---|---|---|---|---|
| **Render** | Free Web Service，750 小时/月，自动休眠 | 不需要 | 约 30 秒唤醒 | ★★★★★ 最省事 |
| **Zeabur** | 免费 Hobby，每月赠送额度 | 不需要 | 秒级 | ★★★★★ 国内访问较快 |
| **Koyeb** | 免费 1 个 nano 实例（512MB） | 需要（0 元） | 休眠后唤醒 | ★★★★ |
| **Fly.io** | 3× shared-cpu 256MB | 需要（0 元） | 自动停/启 | ★★★★ |
| **Railway** | 试用额度（$5 起） | 需要 | 常驻 | ★★★ |
| **Vercel** | Hobby 无限静态 + 函数 | 不需要 | 每次冷启 | ★★★ 仅适合轻用 |
| **Netlify** | Functions 125k 次/月 | 不需要 | 约 250ms | ★★★ |
| **Cloudflare Workers** | 10 万次/天 | 不需要 | 无 | ★★ 需改写（本项目基于 Node 流/文件，不建议） |

> 注意：**Vercel / Netlify 是无状态函数**，图片缓存写到 `/tmp`，实例回收就没了，阅读体验会变慢（每页重新拉图）。想要"长期可用的便宜服务器"，选 **Render / Zeabur / Koyeb / Fly** 这四个容器型平台，它们有常驻进程，缓存能活下来。

---

## 方案 A：Render（不需要信用卡，最推荐）

源码已经在 GitHub 上，镜像也已在本地按 Dockerfile 逐条复刻验证通过（health / catalog / 详情 1065 话 / 章节 58 图 / 图片代理 496KB 全部 200），可以直接开服务。

1. 登录 <https://dashboard.render.com>
2. 直接打开这条链接（会自动读仓库里的 `render.yaml`）：
   <https://dashboard.render.com/blueprint/new?repo=https://github.com/lilliv20008/manjian-reader>
3. 页面底部点 **Apply**（其余不用改）。
4. 等 2 分钟，地址为 `https://manjian-reader.onrender.com`。手机浏览器打开→「添加到主屏幕」即为全屏 App。
5. 免费实例 15 分钟无访问会休眠，下次首开约 30 秒唤醒，之后正常。

`render.yaml` 已配好：`DATA_DIR=/tmp/manjian`（Render 免费实例根文件系统只读，`/tmp` 可写）、健康检查 `/health`、新加坡区。
`PORT` 不写死，由 Render 注入，服务端读 `process.env.PORT`。

`render.yaml` 里已经把 `DATA_DIR=/tmp/manjian`（Render 免费实例根文件系统只读，`/tmp` 可写）、`PORT=8080`、健康检查 `/health` 都配好了。

## 方案 B：Koyeb（免费档 0.25 vCPU / 1GB RAM / 1GB 盘，$0）

Koyeb 从 GitHub 仓库按 Dockerfile 构建，仓库里已就绪。两种做法：

**B-1 控制台（最快，1 分钟）**

1. 打开 <https://app.koyeb.com/> → 用 GitHub 登录
2. **Create Service** → **GitHub** → 授权 Koyeb GitHub App → 选仓库 `lilliv20008/manjian-reader`，分支 `main`
3. Builder 选 **Dockerfile**（Koyeb 会自动识别仓库根目录的 `Dockerfile`）
4. Instance 选 **Free**，Region 选 **Washington, D.C.（was）** 或 Singapore
5. **Environment variables** 加两条：`DATA_DIR=/tmp/manjian`、`NODE_ENV=production`（`PORT` 由 Koyeb 注入 8000，不用写）
6. Ports 里的端口必须是 **8000**，health check path 填 `/health`
7. Deploy → 拿到 `https://manjian-reader-<org>.koyeb.app`

**B-2 命令行（全自动）**

前提：已在 Koyeb 控制台授权过 GitHub App（一次即可），并创建一个 API token。

```bash
KOYEB_TOKEN=<你的 token> node scripts/deploy-koyeb.mjs
```

Token 位置：<https://app.koyeb.com/account/api> → **Create API token**。
脚本会：建 app → 建/更新 service（git builder = Dockerfile、free 实例、health check /health、DATA_DIR=/tmp/manjian）→ 打印服务 URL。

> 免费实例 **scale-to-zero**：无请求一段时间后缩到 0，下次访问冷启动约 5–15 秒（比 Render 的 30 秒快）。缓存目录 `/tmp/manjian` 在实例重启后重建，不影响阅读。

## 方案 C：Zeabur（国内速度好）

```bash
npm i -g zeabur
zeabur auth login
cd manhua-reader
zeabur deploy            # 自动识别 Dockerfile
```
或在 <https://zeabur.com> 面板：New Project → Deploy from GitHub → 选仓库，环境变量填
`PORT=8080`、`DATA_DIR=/data`，并在「Volumes」挂一个 1GB 卷到 `/data`（缓存不会丢）。

## 方案 D：Fly.io

```bash
fly auth signup
cd manhua-reader
fly launch --copy-config --no-deploy   # 已有 fly.toml，直接复用
fly volumes create manjian_data --size 1 --region nrt
# 在 fly.toml 的 [mounts] 里绑定：
# [[mounts]]
#   source = "manjian_data"
#   destination = "/data"
fly deploy
```
免费额度下会自动缩到 0，第一次访问有约 3 秒冷启动。

## 方案 E：Vercel（函数版，不需要信用卡）—— 本仓库已部署

当前线上地址：<https://manjian-reader.vercel.app>（项目 `manjian-reader`，团队 `pluggblock`）。
重新部署：

```bash
cd manhua-reader
vercel deploy --prod --yes
```

> 实测：境内多地 DNS 会把 `*.vercel.app` 解析到 Facebook 的 `face:b00c` 地址导致超时。**这不是部署失败**，服务本身 Ready。境内直连优先用下面的 Render 或 Zeabur。

原始命令：

```bash
npm i -g vercel
cd manhua-reader
vercel            # 首次会问项目名，一路回车
vercel --prod
```
入口是 `api/index.mjs`（已写好，把 Express App 作为 handler 导出），`vercel.json` 里配置了全路径 rewrite 与 30 秒超时。缓存落在 `/tmp`。

## 方案 F：Netlify

把仓库连到 <https://app.netlify.com> → Build command 留空 → 会自动使用 `netlify.toml` 与 `netlify/functions/index.mjs`。
站点根路径即 App，函数超时 10 秒（免费），首次拉图会慢一点。

---

## 本地自测镜像（可选）

```bash
docker build -t manjian .
docker run --rm -p 8080:8080 -v manjian_data:/data manjian
# 打开 http://localhost:8080
```

## 部署后检查清单

```bash
curl -s https://<你的域名>/health                 # {"ok":true,...}
curl -s "https://<你的域名>/api/catalog" | head -c 200
curl -s "https://<你的域名>/api/comics/bz:hanghaiwang-weitianrongyilang" | head -c 200
curl -sI "https://<你的域名>/api/image?url=https%3A%2F%2Fc-nc-1.6wm.top%2F..." | head -3
```

## 云端注意事项

- **缓存目录**：容器型平台给 `DATA_DIR` 挂持久卷最稳；函数型平台只能 `/tmp`，冷启动清空属正常。
- **内存**：本项目常驻内存约 60–90MB，128MB 实例也能跑；图片代理是流式写入，不会整页驻留。
- **出网**：包子漫画图床 `*.6wm.top` 与接口 `v2.apikk.top` 走的是 `https.request`（Node 的 fetch 会超时）；部分平台的 Node 版本若低于 20 需要升级到 22，Dockerfile 已固定 `node:22-alpine`。
- **超时**：单话首次加载约 1–2 秒；Vercel/Netlify 函数默认超时足够，但批量下载脚本不要放在函数里跑。
- **反代**：若前面挂了 CDN，图片响应头已带 `Cache-Control: public, max-age=604800, immutable`，可以放心缓存。
