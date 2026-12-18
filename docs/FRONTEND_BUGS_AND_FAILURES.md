# 前端问题与失败记录
2026-12-18 Get-Command pnpm 失败，根配置缺失。采用临时目录和 npm exec 调用 pnpm 10。
pnpm 获取 vite 和 tailwind 插件遇 ECONNRESET，自动重试中。
Edge 首测悬停后出现 5 条动画，误暂停 scale 过渡，改为仅控制 orbit。
Edge 主星拖放成功，卫星 dragTo 等待移动目标稳定超时 3500ms。改用鼠标中间移动触发 dragstart 后再定位。临时 lucide 1.94 有 use client 打包警告。
临时 npm init 默认 CommonJS 导致 session.ts 命名导入失败，临时工程改 type=module 与 master 一致。
