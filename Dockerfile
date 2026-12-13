# 漫间 · 漫画阅读器 —— 单容器镜像（约 130MB，内存 256MB 内可跑）
# 端口默认 8000（Koyeb / Render 会注入自己的 PORT，覆盖这个默认值）
FROM node:22-alpine

ENV NODE_ENV=production \
    PORT=8000 \
    DATA_DIR=/data

WORKDIR /app

# 只装运行必需的依赖：express（cheerio 已移除，playwright 是 optional 不装）
COPY package.json package-lock.json* ./
RUN npm install --omit=dev --omit=optional --no-audit --no-fund \
 && npm cache clean --force

COPY server.mjs ./
COPY src ./src
COPY vendor ./vendor
COPY public ./public

# 缓存目录：平台可写目录（Koyeb/Render 用 DATA_DIR=/tmp/manjian 覆盖）
RUN mkdir -p /data/image-cache /data/source-cache && chown -R node:node /data /app
USER node

EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8000)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "server.mjs"]
