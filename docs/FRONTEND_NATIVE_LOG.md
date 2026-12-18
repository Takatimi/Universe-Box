# Frontend Native Adapter 开发日志

- **分支**：`Takatimi/native-adapter`
- **基线提交**：`49142e3` (`docs: freeze M1 desktop IPC and persistence contract`)
- **契约来源**：`docs/CONTRACT.md` (M1 IPC 契约 v1 · 2026-12-18)
- **文件独占边界**：仅 `src/native/*` 与 `docs/FRONTEND_NATIVE_LOG.md`

---

## 1. 基线核对与环境预检

- **时间**：2026-12-18
- **Git 基线验证**：
  - 当前分支为 `Takatimi/native-adapter`，`HEAD` 指向 `49142e33c5b681ee384e8bb647214f153ab24a15`，工作区干净。
  - 已完整阅读 `docs/CONTRACT.md`，确认全部 Command（`get_workspace`、`assign_item`、`launch_item`）、Event（`desktop-changed`、`window-visibility-changed`）及数据结构（`Target`、`DesktopItem`、`Workspace`、`AppError`、`DesktopChanged`、`WindowVisibilityChanged`）。
- **环境与依赖缺口记录**：
  - 本地运行时：Node `v24.18.1`、npm `11.16.0`、npx `11.16.0` 可用。
  - 全局 `tsc` 未安装（`where.exe tsc` 无结果）。
  - 当前基线分支 `49142e3` 尚未包含前端脚手架文件（无 `package.json`、`tsconfig.json`、`node_modules` 及 `@tauri-apps/api` 依赖）。
  - 因文件独占边界严禁修改/新增仓库根目录配置文件，将在仓库外部临时目录搭建独立的 TypeScript (`tsc --noEmit --strict`) + `@tauri-apps/api` 类型校验与 Node 24 单元测试环境，确保在不污染仓库的前提下逐项实测 `src/native/`。

---

## 2. 迭代记录

（后续按功能模块逐项追加实现、自测命令与结果。）
