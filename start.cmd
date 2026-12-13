@echo off
chcp 65001 >nul
title 漫间 · 漫画阅读器
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo 未找到 Node.js，请先安装 Node 22 或更新版本：https://nodejs.org/
  pause
  exit /b 1
)
if not exist node_modules\express (
  echo 首次运行，正在安装依赖...
  call npm install --omit=dev --no-audit --no-fund
)
start "" "http://127.0.0.1:4318"
echo 漫间已启动： http://127.0.0.1:4318
echo 关闭本窗口即停止服务。
node server.mjs
pause
