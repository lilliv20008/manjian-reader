# Netlify 部署（已完成配置，等待额度）

## 现状

配置与函数入口已全部写好并**在本地构建通过**：

```
netlify link --id 23f19a0f-e656-4403-abe3-7e4e9e234511
netlify build
   ├ build.command  npm install --omit=dev --omit=optional   ✔
   ├ Functions bundling  api/index.mjs                        ✔
   └ Netlify Build Complete（5.5s）
```

但**上传/发布被 Netlify 侧拒绝**：

```json
POST https://api.netlify.com/api/v1/sites/{siteId}/deploys  → 403
{"error":"Account credit usage exceeded - new deploys are blocked until credits are added"}
```

这是账号级硬阻断（旧站点 mixdesk-514 同样 403），与本项目代码无关：
账号 `liu-lil`（LIU lil / 13668740901a@gmail.com）为 **Free credit-free** 计划，
`has_stripe_payment_method: false`、`plan_credits: 300`，但 Netlify 要求先绑定付费方式/充值 credits 才允许新部署。

## 解除方法（任选其一，都在 Netlify 面板里，1 分钟）

1. 打开 https://app.netlify.com/teams/liu-lil/billing
2. 点 **Add credits** 或 **Add payment method**（免费计划也可充值少量 credits 解锁部署）
3. 完成后回来执行：

```bash
cd C:/Users/liv_liv/Downloads/manhua-reader
netlify deploy --prod          # 会自动 build + 发布
# 或
node scripts/netlify-deploy.mjs   # 纯 API 直传（等价）
```

部署后地址：**https://manjian-reader.netlify.app**（站点已创建，id `23f19a0f-e656-4403-abe3-7e4e9e234511`）

## 已就绪的文件

| 文件 | 作用 |
| --- | --- |
| `netlify.toml` | publish=public，functions 目录=api，esbuild 打包，`/api/*` 强制转到函数，`included_files` 带上 src/vendor |
| `api/index.mjs` | Netlify Functions v2 入口，把整个 Express App 挂到 `/api/*`，写 `DATA_DIR=/tmp/manjian` |
| `scripts/netlify-deploy.mjs` | 不依赖 CLI 的纯 API 部署（zip 上传），额度恢复后可直接跑 |

## 验证过的构建产物

- 函数包：`.netlify/functions/index.zip` + `manifest.json`（esbuild，含 src/ 与 vendor/baozimh-decoder.js）
- 静态站点：`public/`（index.html / app.js / app.css / sw.js / manifest / 图标），zip 后 32,620 字节
- 运行时数据目录 `/tmp/manjian`（Netlify 函数只读文件系统，缓存落到 /tmp，冷启动重建）
