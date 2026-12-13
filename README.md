# 漫间 · 漫画阅读器

简洁的漫画阅读 App，**内置两个图源**：主源「包子漫画」（整话原图，含 VIP 付费话，不需要账号），备源「腾讯动漫」。打开即读，无框架、无构建、无登录。

> **在线版（免费服务器）**：<https://manjian-app.netlify.app> —— 已部署在 Netlify Free，境内可直连。
> 源码：<https://github.com/lilliv20008/manjian-reader>　部署细节见 `NETLIFY.md`

## 现在能做什么

- **全部章节都在目录里**：一部 1065 话的作品，1065 话全部列出、全部可点开
- **每一话都是整话原图**（主源）：竖向无缝滚动，自动记住读到哪里，读完自动接下一话
- 发现 / 搜索 / 书架 / 本地库，桌面侧栏 + 手机底部导航，深浅色两套
- **三种翻页方式**：左右翻页 / 上下滚动 / 自动（手机左右、电脑上下），可切「从右往左」日漫顺序、「点击翻页」、「翻到末页自动下一话」、适应宽度或适应高度
- 阅读时**屏幕常亮**，离开自动释放；缓存一键清理，也可压到指定大小
- 已下载的漫画在「本地库」离线读，章节格子上标「已下载」
- 备源腾讯动漫：免费话整话原图，付费话取到该话首屏原图（未登录腾讯时服务端只下发首页）
- 极少数作品（如《一人之下》本篇）在包子漫画侧已被版权方下架，App 会明确提示「章节已下架」，可搜同名的番外/其他版本

## 翻页方式

阅读页右上角的齿轮图标打开设置，改动立刻生效，只保存在本机：

| 设置 | 说明 |
| --- | --- |
| 阅读模式 | **自动**（手机左右翻页 / 电脑上下滚动）、**左右翻页**（一屏一页）、**上下滚动**（瀑布式） |
| 页面适配 | **适应宽度**（横向完整、纵向可滑）、**适应高度**（一屏一页不裁切） |
| 从右往左 | 日漫阅读顺序，点屏幕右侧回上一页 |
| 点击翻页 | 点屏幕左右三分之一处翻页，点中间呼出/隐藏工具栏 |
| 翻到末页自动下一话 | 仅左右翻页模式生效 |

操作方式：触摸左右滑翻页、点两侧翻页、鼠标滚轮翻页、方向键 / 空格 / PageUp / PageDown、Home / End 跳首末页；滚到本话最后一页会自动接下一话。

## 启动

双击 `start.cmd`（首次自动装依赖）→ 浏览器打开 <http://127.0.0.1:4318>。

手机同一 Wi-Fi 下访问 `http://<电脑局域网IP>:4318`，「添加到主屏幕」就是全屏 App（有 manifest 和图标）。

```bash
npm start          # 启动服务，端口 4318
npm test           # 41 项测试（39 pass / 2 skip，live 测试需 LIVE_SOURCE_TESTS=1）
```

## 全量下载到本地

```bash
node scripts/download.mjs bz:hanghaiwang-weitianrongyilang              # 整本 → D:/manjian-resources/<slug>
node scripts/download.mjs bz:hanghaiwang-weitianrongyilang --from 900 --limit 20
node scripts/download.mjs bz:hanghaiwang-weitianrongyilang --out E:/comics --concurrency 4
node scripts/download.mjs 505430                                       # 数字 id = 腾讯源
```

目录结构：`<slug>/NNNN_<cid>_<标题>/001.webp + chapter.json`，顶层另有 `comic.json`、`summary.json`。
本地已有一部完整库：`D:/manjian-resources/644371`《日月同错》291 话 / 6925 张图，直接出现在「本地」。

## 原理

```
server.mjs                 Express：目录 / 详情 / 章节 / 本地库 / 图片代理 / 缓存管理（按前缀路由图源）
src/baozimh-source.mjs     主源：搜索/目录/详情/章节，图片列表解密（node:vm 跑站点解密器）
vendor/baozimh-decoder.js  站点原版图片解密脚本（只在沙箱里跑，不联网）
src/tencent-source.mjs     备源：目录解析、详情解析、章节抓取、限流与缓存
src/tencent-decode.mjs     腾讯章节页 DATA 载荷解码（纯 Node 复刻）
src/local-library.mjs      本地漫画库扫描与校验
public/                    前端（原生 JS，无框架，无构建）
scripts/download.mjs       全量下载器
```

1. **主源路由**：漫画 id 用前缀区分，`bz:<slug>` 走包子漫画，`tx:<数字>` 或纯数字走腾讯动漫；不带前缀时数字 id 自动落到腾讯。
2. **包子漫画**：搜索页 `https://baozimh.org/s?q=<关键词>` 服务端渲染结果，直接正则解析卡片；作品页 `/manga/<slug>` 里取 `data-mid`；章节列表走 `v2.apikk.top/api/manga/get?mid=<mid>&mode=all`；每一话的图片地址藏在 `chapter/getinfo` 返回的混淆串里，站点用自己的 `chapter-decoder.js` 解密——本项目把那份脚本放进 `node:vm` 沙箱执行，调用它的 `window.__cimg.r()` 得到 `/scomic/...` 图片路径，再按线路拼上 `https://c-nd2-1.6wm.top`。
3. **腾讯动漫（备源）**：作品页静态 HTML 含全部章节与免费/付费标记；阅读页的 `var DATA='...'` 配随机切口 nonce，服务端用同一套 splice 算法还原，直接得到原图地址列表。未登录时付费话只下发该话首屏原图。想让付费话出整话，可在「运行状态」里填入自己已购买账号的 Cookie（只放内存，也可以用 `QQ_COOKIE` 环境变量预置）。
4. **图片**：统一走 `/api/image` 代理并落盘缓存（7 天有效），配额 220MB / 14 天，超出自动清理。包子漫画图床在 Node 的 fetch 下会超时，走的是 `https.request`。

## 缓存与磁盘

- 清理：侧栏 ⋯ → 「清理缓存」；或 `curl -X DELETE "http://127.0.0.1:4318/api/cache"`
- 只留 80MB：`curl -X DELETE "http://127.0.0.1:4318/api/cache?max=83886080"`
- 位置：`data/image-cache`、`data/source-cache`，随时删掉都安全

## 声明

个人学习与自用阅读，漫画版权归原作者与出版方所有。
