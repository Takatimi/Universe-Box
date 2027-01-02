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

### 2.1 契约类型、错误归一化与校验器（`types.ts` / `errors.ts` / `validators.ts`）

- **实现内容**：
  - `src/native/types.ts`：严格对齐 `docs/CONTRACT.md` 定义 `Target`、`DesktopItemSource`、`DesktopItemKind`、`DesktopItem`、`Workspace`、`AppErrorCode`、`AppError`、`DesktopChanged`、`WindowVisibilityChanged`、`UnlistenFn`，以及命令/事件常量 `TAURI_COMMANDS`、`TAURI_EVENTS`。
  - `src/native/errors.ts`：实现 `NativeAdapterError`、`isAppError`、`isNativeAdapterError`、`isTauriRuntime`、`normalizeNativeError`、`sanitizeErrorMessage`；区分后端 `AppError` 与桥接/非 Tauri 运行时错误（`TAURI_UNAVAILABLE` / `BRIDGE_ERROR`），并对 Windows/UNC/POSIX 绝对路径脱敏。
  - `src/native/validators.ts`：实现参数校验（`assertValidItemId`、`assertValidTargetId`、`assertCallback`）与返回值契约校验（`validateWorkspace`、`validateDesktopItem`、`validateTarget`、`validateLaunchResult`、`isWindowVisibilityChangedPayload`）。
- **失败尝试 / 环境缺口记录**：
  - 尝试运行外部 scratch 目录中的 `tsc.cmd -p tsconfig.verify.json` 时失败，报错：`Unable to resolve @typescript/typescript-win32-x64`。按协调者指令后续严格离线工作，不再执行任何依赖下载或补装。
- **离线自测与验证**：
  - 命令：`node --test "<scratch>\test-core.mjs"`（使用 Node `v24.18.1` 内置 TypeScript 剥离直接加载 `src/native/*.ts`）。
  - 结果：`4/4` 通过（路径脱敏、AppError 对象/JSON 识别、非 Tauri 与桥接错误区分、Workspace 契约校验与非法参数/响应拦截）。

### 2.2 Tauri Commands 适配（`commands.ts`）

- **实现内容**：
  - `getWorkspace()`：调用 `invoke('get_workspace')`，经 `validateWorkspace` 严格校验后返回 `Workspace`。
  - `assignItem(itemId, targetId)`：前置校验 `itemId` 与 `targetId`（支持 `null` 清除归属），以 camelCase `{ itemId, targetId }` 调用 `invoke('assign_item', ...)` 并校验返回的 `Workspace`。
  - `launchItem(itemId)`：前置校验 `itemId`，调用 `invoke('launch_item', { itemId })` 并校验 `null` 响应。
  - 所有调用统一经 `normalizeNativeError` 归一后端 `AppError`、非 Tauri 运行时与桥接异常。
- **离线自测与验证**：
  - 命令：`node --test "<scratch>\test-commands.mjs"`（通过 Node `module.registerHooks` mock `@tauri-apps/api/core`）。
  - 结果：`8/8` 通过（涵盖 `getWorkspace`、`assignItem` 含 `null` 清除、`launchItem`、参数拦截、后端 `AppError` 透传、非法响应 `INVALID_RESPONSE`、非 Tauri 运行时 `TAURI_UNAVAILABLE`）。

### 2.3 Tauri Events 监听与幂等清理（`events.ts`）

- **实现内容**：
  - `onDesktopChanged(callback)`：订阅 `desktop-changed`，校验 `null` 载荷并触发 `callback()`，返回 `Promise<UnlistenFn>`。
  - `onWindowVisibilityChanged(callback)`：订阅 `window-visibility-changed`，校验 `{ visible: boolean }` 载荷并将 `boolean` 传给 `callback(visible)`，返回 `Promise<UnlistenFn>`。
  - `createSafeUnlisten` 保证 `UnlistenFn` 幂等清理（多次调用仅触发一次底层取消监听）、取消后立即屏蔽迟到回调，并安全吸收窗口销毁期的 teardown 异常。
- **离线自测与验证**：
  - 命令：`node --test "<scratch>\test-events.mjs"`（通过 Node `module.registerHooks` mock `@tauri-apps/api/event`）。
  - 结果：`4/4` 通过（涵盖事件投递、非法载荷过滤、幂等取消监听、取消后屏蔽迟到回调、非法 callback 参数拦截、非 Tauri 运行时 `TAURI_UNAVAILABLE` 及 teardown 异常容错）。

---

## 3. 切换至 Python 3.12 + pywebview 宿主（严格离线）

- **背景**：按协调者新指令，M1 宿主由 Tauri 切换为 Python 3.12 + pywebview，严格保持离线，禁止任何下载或联网安装。保留已有 DTO、错误模型与校验逻辑，保持 `src/native/index.ts` 对 UI 的导出接口完全不变。

### 3.1 适配类型、错误归一化与信封解包校验（`types.ts` / `errors.ts` / `validators.ts`）

- **实现内容**：
  - `src/native/types.ts`：新增 `PyWebviewApi`、`PyWebviewNamespace`、`PyWebviewEnvelope<T>`、`NATIVE_COMMANDS`、`NATIVE_EVENTS`、`PYWEBVIEW_READY_EVENT`，错误码将 `TAURI_UNAVAILABLE` 替换为 `PYWEBVIEW_UNAVAILABLE`；所有契约 DTO（`Target`、`DesktopItem`、`Workspace`、`AppError`、`DesktopChanged`、`WindowVisibilityChanged`、`UnlistenFn`）保持不变。
  - `src/native/errors.ts`：新增 `getBrowserWindow()`、`isPyWebviewRuntime()`、`normalizeBackendEnvelopeError()`，保留绝对路径脱敏与后端 `AppError` / 桥接错误分类。
  - `src/native/validators.ts`：新增 `unwrapEnvelope(value, operation)`，统一解包 `{ ok: true, data }` 与 `{ ok: false, error: { code, message } }`，并在错误分支映射为带路径脱敏的 `NativeAdapterError`。
- **离线自测与验证**：
  - 命令：`node --test "<scratch>\test-core.mjs"`
  - 结果：`4/4` 通过（涵盖路径脱敏、成功/失败/未知码/畸形信封解包、缺失 pywebview 与桥接错误分类、Workspace DTO 校验）。

### 3.2 pywebview 宿主就绪竞态桥接（`bridge.ts`）

- **实现内容**：
  - `waitForPyWebviewApi(operation, timeoutMs)`：处理 `window.pywebview?.api` 已就绪与 `pywebviewready` 事件竞态；识别仅注入空 `api: {}` 的中间态；多并发调用复用同一个共享 Promise（仅注册 1 次监听）；支持 5000ms 默认超时保护、超时/就绪后自动解绑并清空共享 Promise（允许宿主晚挂载时重试），以及非浏览器/缺宿主即时报错 `PYWEBVIEW_UNAVAILABLE`。
- **离线自测与验证**：
  - 命令：`node --test "<scratch>\test-bridge.mjs"`
  - 结果：`4/4` 通过（涵盖已就绪直出、空 `api: {}` + 并发共享 Promise + `pywebviewready` 触发、超时清理与后续重试成功、缺 `window` 即时失败）。

### 3.3 命令适配切换至 pywebview 位置参数与信封解包（`commands.ts`）

- **实现内容**：
  - 移除 `@tauri-apps/api/core` 依赖，改为通过 `waitForPyWebviewApi` 获取 `window.pywebview.api`。
  - 严格按位置参数调用 `api.get_workspace()`、`api.assign_item(itemId, targetId)`、`api.launch_item(itemId)`。
  - 返回值统一经 `unwrapEnvelope` 解包 `{ ok: true, data }` / `{ ok: false, error: { code, message } }`，成功后沿用 `validateWorkspace` / `validateLaunchResult` 校验 DTO，异常经 `normalizeNativeError` 归一化并保留路径脱敏。
- **离线自测与验证**：
  - 命令：`node --test "<scratch>\test-commands.mjs"`
  - 结果：`5/5` 通过（涵盖位置参数核对、`null` 清除归属、`{ ok: false, error }` 路径脱敏映射、畸形 DTO 拦截、前置参数校验以及等待 `pywebviewready` 就绪后调用）。

### 3.4 事件监听切换至 `window` `CustomEvent`（`events.ts`）

- **实现内容**：
  - 移除 `@tauri-apps/api/event` 依赖，改为在 `window` 上通过 `addEventListener` / `removeEventListener` 监听 `CustomEvent` 并读取 `event.detail`。
  - `onDesktopChanged(callback)` 监听 `desktop-changed`（校验 `detail` 为 `null`/`undefined`）；`onWindowVisibilityChanged(callback)` 监听 `window-visibility-changed`（校验 `detail` 为 `{ visible: boolean }` 并向 `callback` 传入 `boolean`）。
  - 返回 `Promise<UnlistenFn>`，解绑函数严格幂等、防重复解绑、防解绑后触发回调，并安全吸收 teardown 异常；缺少 `window` 时返回 `PYWEBVIEW_UNAVAILABLE`。
- **离线自测与验证**：
  - 命令：`node --test "<scratch>\test-events.mjs"`
  - 结果：`3/3` 通过（涵盖 `desktop-changed` 与 `window-visibility-changed` 投递、畸形载荷过滤、幂等解绑无泄漏、非法 callback 与缺 `window` 错误处理）。

### 3.5 本轮临时下载依赖清理记录

- **清理绝对路径**（均归属本会话外部临时目录 `C:\Users\Takatimi\AppData\Roaming\orca\agy-sessions\b22b72ee8c2796d6ebda7b165a41533b\brain\1cf89eab-5513-4e0d-9b4c-b6587e8f3f5a\scratch`）：
  - `...\scratch\node_modules`（含此前临时下载的 `typescript`、`@tauri-apps/api`）— 已删除
  - `...\scratch\package.json` — 已删除
  - `...\scratch\package-lock.json` — 已删除
  - `...\scratch\tsconfig.verify.json` — 已删除
- **未触及项**：仓库源码、`docs/` 日志及系统/全局 npm 缓存均未受影响。
- **剩余项**：该外部临时目录中仅保留 6 个零外部依赖的本地 Node 24 测试脚本（`mock-loader.mjs`、`test-*.mjs`），无任何已下载第三方依赖残留。

### 3.6 公共入口导出与全量离线验收（`index.ts`）

- **实现内容**：
  - `src/native/index.ts` 保持对 UI 的公共导出完全不变：`getWorkspace`、`assignItem`、`launchItem`、`onDesktopChanged`、`onWindowVisibilityChanged`、`Workspace`、`DesktopItem`、`Target`、`AppError`、`AppErrorCode`、`DesktopChanged`、`WindowVisibilityChanged`、`UnlistenFn`，并导出错误工具（`NativeAdapterError`、`isAppError`、`isNativeAdapterError`、`isPyWebviewRuntime`）与协议常量（`NATIVE_COMMANDS`、`NATIVE_EVENTS`、`PYWEBVIEW_READY_EVENT`）。
- **离线自测与验证**：
  - 全量单测命令：`node --test "<scratch>\test-core.mjs" "<scratch>\test-bridge.mjs" "<scratch>\test-commands.mjs" "<scratch>\test-events.mjs" "<scratch>\test-index.mjs"`
  - 结果：`18/18` 全部通过（涵盖 `pywebviewready` 竞态与超时、位置参数调用、信封解包与路径脱敏、DTO 契约校验、`window` `CustomEvent` 投递与幂等解绑、以及 `index.ts` 端到端全链路）。
  - 残留依赖核查：`Select-String -Path "src\native\*.ts" -Pattern "@tauri-apps"` 结果为 `0` 处命中。
  - 类型检查说明：因本机未全局安装 `tsc`、当前基线分支无 `package.json`/`node_modules`，且遵循严格离线指令已清理临时下载的 `typescript`，未运行 `tsc --noEmit`；已通过 Node `v24.18.1` 内置 TypeScript 语法剥离执行全部 6 个 `.ts` 模块并人工逐文件核对 `strict` / `verbatimModuleSyntax` 兼容性，合入前端脚手架后可直接由项目内 `tsc --noEmit` 复核。


---

## 4. M2 全功能与纯离线拼音搜索升级（`Takatimi/m2-frontend`）

- **基线提交**：`ceb07b1`（`master` M1 签收基线）
- **权威契约对齐**：`bc9a189:docs/CONTRACT.md`（与联调后端 `Takatimi/butterflyfish @ 1f1486e` 100% 一致）
- **离线依赖策略**：零新增外部依赖，复用主仓已有 `node_modules`，未执行任何联网安装。

### 4.1 交付摘要
1. **原生适配层与离线 Mock（`src/native/*`、`src/mock.ts`）**：
   - 扩展 7 个 M2 位置参数桥接方法：`create_target(name, role, parentId?)`、`update_target(targetId, patch)`（支持 `null` 清除自定义项、`orbitIndex` 0..15、`orbitRadius` 0.5..2.0、`orbitSpeed` 0.25..4.0、`planetTheme` `[a-zA-Z0-9_-]{1,32}`）、`delete_target(targetId, reassignToTargetId)`、`reorder_targets(orderedIds)`、`set_pinned(kind, id, pinned)`、`pick_external_items(targetId, mode?)`、`remove_external_item(itemId)`。
   - 放行 `DesktopItem.source = "external"`、失联标记 `missing: true`、可选 `pinyinKeys`、M2 错误码（`TARGET_LIMIT_EXCEEDED` / `TARGET_PROTECTED` / `DUPLICATE_ITEM` / `UNSUPPORTED_FILE`）及托盘 `window-visibility-changed` 事件。
   - 离线 Mock 完整覆盖全部 M2 交互与边界约束（含 `MAX_TARGETS = 64`、末主星球保护、失联条目 `ITEM_NOT_FOUND`、外部文件/文件夹选取与移除）。
2. **多主星球树形模型与视口安全轨道钳制（`src/workspaceModel.ts`、`src/orbitLayout.ts`、`src/Orbit.tsx`、`src/orbit.css`）**：
   - 实现主星球切换、卫星层级挂载、同层排序与稳定置顶排序（目标：`pinned desc -> order asc -> id`；条目：`pinned desc -> pinOrder asc -> name.toLowerCase() -> source`）。
   - 支持 8 种卫星深空主题与 4 种恒星主题；前端对 `orbitIndex`、`orbitRadius`（±0.25cqw 轨道安全带 + `[18.75, 44.45]cqw`）、`orbitSpeed`（`0.5x..2.0x` 且同轨多星自动同步周期防追尾碰撞）进行严格钳制，确保 4 轨防碰撞与 `<=680px` 零溢出。
3. **外部引用与失联管理 + 纯离线拼音即时搜索（`src/pinyinSearch.ts`、`src/SearchPalette.tsx`、`src/PlanetConfigPanel.tsx`、`src/main.tsx`、`src/style.css`）**：
   - 零外部依赖纯离线 TS 拼音引擎（内置中文全拼/首字母/多音字/模糊子序列检索，并自动合并后端 `pinyinKeys`）。
   - 全局搜索浮层支持 `Ctrl+K` / `/` 呼出、方向键导航、`Esc` 关闭，支持直接启动或一键定位到所属主星球/卫星。
   - 外部引用提供“外部文件”与“外部目录”入口（适配 `mode` 参数及 `DUPLICATE_ITEM` 友好提示）；失联条目灰显并支持一键 `remove_external_item` 清理。
4. **预览同步与全量回归测试**：
   - 已运行 `npx tsc --noEmit`、`npm run build`、`node scripts/build-preview.mjs` 同步 `preview/preview.html`，全量 `node --test src/*.test.mjs` 33/33 通过。

---

## 5. 功能 6：轻量自动归类规则（`Takatimi/feat-6-auto-rules-fe`，目标版本 0.4.3）

- **基线提交**：`dbdec08e721a3fab394310620e455333981f100b`（`Takatimi/release-0.4.2`）
- **文件独占边界**：仅 `src/*`、`preview/preview.html`、`docs/FRONTEND_NATIVE_LOG.md`（未触碰 `backend/`、`tests/`、`package.json`、`CHANGELOG.md`、`README.md`，零新增外部依赖）

### 5.1 交付摘要
1. **原生桥接契约与离线 Mock（`src/native/types.ts`、`src/native/validators.ts`、`src/native/commands.ts`、`src/native/bridge.ts`、`src/native/index.ts`、`src/mock.ts`）**：
   - 100% 对齐 `AutoRuleMatchMode`（`any | all`）、`AutoClassifyRule`（上限 64 条、数组顺序即优先级）、`AutoRulesConfig`（`version: 1, autoApplyOnNew, rules, maxRules: 64`）、`AutoClassifySuggestion`（`itemId, ruleId, ruleName, targetId, matchedBy, matchedValue`）与 `ApplyAutoClassifyResult`（`appliedCount, appliedIds, skippedIds, snapshot`）。
   - 接入 4 个桥接命令：`getAutoRules -> get_auto_rules`、`saveAutoRules -> save_auto_rules`、`previewAutoClassify -> preview_auto_classify`、`applyAutoClassify -> apply_auto_classify`；`bridge.ts` 就绪判定同步纳入 4 个新命令；`validatePreviewAutoClassifyResult` 同时兼容 `{ suggestions: [...] }` 对象载荷与原始 `AutoClassifySuggestion[]` 数组载荷，便于前后端无缝联调。
   - `src/mock.ts` 完整实现 4 接口离线模拟与内置示例规则（默认 `autoApplyOnNew: false`），并在无桥接/旧宿主抛 `BRIDGE_ERROR` 时平滑回退本地内存引擎。
2. **纯逻辑引擎与 Esc 逐级关闭链（`src/autoRules.ts`、`src/hotkey.ts`）**：
   - 实现扩展名/关键词多分隔符解析、自动补 `.` 转小写去重与非法字符校验、优先级首条命中匹配（严格跳过已归类项、失联项、停用规则及失效目标）、3 套一键预设模板（「办公文档」「影音图像」「开发/工具」自动匹配现有星球/卫星，仅加入草稿）、Tab 焦点循环索引解析器及 `createAutoRulesController`。
   - `src/hotkey.ts` 的 `resolveEscapeAction` 新增 `autoRulesModalOpen -> 'close-auto-rules-modal'`，位列弹窗层并保持原有全部 12+ 级优先级零回退。
3. **待整理舱轻量入口、建议条与规则管理弹窗（`src/StagingBay.tsx`、`src/AutoRulesModal.tsx`、`src/main.tsx`、`src/style.css`）**：
   - 待整理区顶栏新增紧凑「自动归类」入口按钮与建议数徽标；存在建议时在 `#desktopList` 上方展示紧凑非侵入建议条（一键应用 + 管理规则）；命中行内提供固定 `22px` 高单行单条应用徽标（严格小于 32px 图标高度，虚拟列表行高零漂移）且与功能 5 多选批量拖放完全兼容。
   - 新增 `AutoRulesModal`：支持「新桌面项自动应用」总开关（默认关闭并明确说明绝不覆盖已有归类/失联项）、预设模板一键加入草稿、规则列表启停/上移/下移/编辑/删除与 64 条上限提示、内联规则编辑器与实时命中预览（含单条应用/保存并应用全部）、Tab 焦点循环、屏蔽全局 `Ctrl+K` / `/` 与 `Esc` 逐级关闭后恢复焦点。
4. **验证与离线预览同步**：
   - `npx tsc --noEmit`、`npm run build`、`node scripts/build-preview.mjs`（同步 `preview/preview.html`）全量通过；
   - `node --test src/*.test.mjs` 全量 117/117 通过（含新增 `src/autoRules.test.mjs` 6 项及同步更新的 `src/hotkey.test.mjs`、`src/lightweight.test.mjs`）；
   - 无头 Chrome（`chrome.exe` CDP）实测 1440×900、1024×768、430×840、340×760 均 0px 横向溢出，弹窗预设/编辑/保存/Tab 焦点循环/Ctrl+K 屏蔽/Esc 焦点恢复/一键应用全链路通过，81 项与 240 项虚拟滚动（含建议条与行内建议徽标混合行）首/中/尾 `scrollHeight` 漂移 0px、行高差 0px。

---

## 6. 功能 7：配置本地导入/导出（`Takatimi/feat-7-config-backup-fe`，目标版本 0.4.4）

- **基线提交**：`d96d19ccec3cde9d2894f1eb599f91998e833fcd`（`Takatimi/release-0.4.3`）
- **文件独占边界**：仅 `src/*`、`preview/preview.html`、`docs/FRONTEND_NATIVE_LOG.md`（未触碰 `backend/`、`tests/`、`package.json`、`CHANGELOG.md`、`README.md`，零新增外部依赖）

### 6.1 交付摘要
1. **前后端统一桥接契约与离线 Mock（`src/native/types.ts`、`src/native/validators.ts`、`src/native/commands.ts`、`src/native/bridge.ts`、`src/native/index.ts`、`src/mock.ts`）**：
   - 100% 对齐 `ConfigBackupSection`（7 分区：`workspace | appearance | hotkey | launchProfiles | itemMeta | autoRules | usageStats`）与 `ConfigBackupSummary`（10 项计数与布尔标记）。
   - 接入 3 个原生桥接命令：`exportConfig -> export_config`、`pickImportConfig -> pick_import_config`、`importConfig -> import_config`；同步更新 `bridge.ts` 就绪判定、参数严格校验、信封解包与响应 DTO 校验（完整兼容取消态 `{ cancelled: true }`、`backupVersion` 整型/字符串及可选返回分区）。
   - `src/mock.ts` 实现纯内存虚拟备份文件存储、内置可交互示例备份、完整导出/预览/选择性还原/自动生成 `pre-restore` 恢复备份路径、取消静默与损坏文件拦截，并严格保证导入绝不修改 `autostart` 状态。
2. **纯逻辑与控制器抽离 + Esc 优先链升级（`src/configBackup.ts`、`src/hotkey.ts`、`src/appearance.ts`、`src/autoRules.ts`）**：
   - 新增 `src/configBackup.ts`：提供分区勾选归一化与标准排序、`includeUsageStats` 分区解析、字节/时间/摘要格式化、中文错误归一化及 `createConfigBackupController`（含防重入 busy 态、取消静默、损坏拒绝、非空勾选保护与无桥接优雅降级）。
   - 更新 `src/hotkey.ts`：`resolveEscapeAction` 新增 `configImportConfirmOpen -> 'cancel-config-import-preview'`，确保在设置弹窗导入待确认预览态下按 Esc 优先退出预览，再次按 Esc 关闭设置弹窗并恢复焦点，保持其余逐级关闭链零回退。
   - 为 `createSettingsController` 增加 `hydrateFromImport(appearance, hotkey)`（同步刷新主题/强调色 CSS 变量与快捷键运行态且绝不修改 `autostart`），为 `createAutoRulesController` 增加 `hydrateConfig(config)`。
3. **设置弹窗「备份与还原」标签页与即时状态同步（`src/SettingsPanel.tsx`、`src/main.tsx`、`src/style.css`）**：
   - 整合进现有 `SettingsPanel` 顶部三标签栏（「常规」「外观」「备份与还原」），不向主舞台或待整理区堆砌冗余入口；补全设置弹窗 Tab/Shift+Tab 焦点循环与 `Ctrl+K` 冲突保护。
   - 导出区提供默认勾选的「包含使用频次与最近打开统计」复选框、防重复点击 busy 态与路径/大小/摘要反馈；导入区实现「选择文件预览 -> 核对版本时间摘要与分区勾选 + 安全提示 -> 确认还原」两步闭环，还原成功后立即同步 `snapshot`、`appearance`、`hotkey`、`autoRules` 及辅助控制器并刷新自动归类建议。
4. **全量验证与离线预览同步**：
   - `npx tsc --noEmit`、`npm run build`、`node scripts/build-preview.mjs`（同步 `preview/preview.html`）全量通过；
   - `node --test src/*.test.mjs` 全量 122/122 通过（含新增 `src/configBackup.test.mjs` 5 项及同步更新的 `src/hotkey.test.mjs`）；
   - 无头 Chrome（`chrome.exe` CDP）实测 1440×900、1024×768、430×840、340×760 均 0px 横向溢出与零控件裁切，设置弹窗三标签切换、Tab 焦点循环、Ctrl+K 屏蔽、Mock 导出/预览/选择性还原闭环（实时刷新主题与 `--ub-accent`）、Esc 两级关闭链与 81/240 项虚拟滚动 0px 漂移全部通过。
