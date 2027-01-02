# Changelog

All notable changes to **Universe Box** are documented in this file.

## [0.4.4] - 2027-01-02

功能 7 离线集成候选版本，在 `0.4.3`（`d96d19c`）轻量自动归类规则、多选批量拖放归类、频次排序、右键实用菜单、场景一键启动、全局快捷键与轻量化基线之上新增配置本地导入 / 导出能力（纯本地 JSON 备份、只读校验预览、导入前本地安全备份与原子还原）。

### Added

- **配置本地导入 / 导出与原子还原后端（`6b8bc03`）**
  - 新增 `backend/config_backup.py`：实现 `UniverseBoxBackupV1` 纯本地 JSON 备份格式（`format: "universe-box-backup"`、`backupVersion: 1`、`appVersion`、`exportedAt` 及 `sections: { workspace?, appearance?, hotkey?, launchProfiles?, itemMeta?, autoRules?, usageStats? }`），严禁导出扫描缓存 `cache/desktop-v1.json` 与机器相关 `desktopBindings`。
  - 严格安全与零写入红线：备份文件路径强制 `.json` 结尾，拒绝符号链接/重解析点（文件与祖先目录）、Windows 保留设备名、UNC/协议 URI、目录越界及覆盖应用内部文件；导入文件大小上限 `MAX_BACKUP_BYTES = 4 MiB`；导出与导入预览均严格只读零写盘（含旧版 `assignments.json` 只读兼容，不触发迁移写盘）；非法/损坏/超限/不兼容版本/工作区 `schemaVersion > 2`/0 主星/超过 64 目标/`parentId` 成环/外部项危险协议 JSON 整批拒绝（`INVALID_ARGUMENT` / `INVALID_BACKUP` / `BACKUP_TOO_LARGE` / `IO_ERROR`），对现网配置零写盘；缺失的合法本地外部路径导入后平滑标记 `missing: true`。
  - 绝不篡改系统开机自启与导入前本地恢复快照：导入 `appearance` 仅还原视觉字段，忽略备份中的 `launchOnLogin` 并记入 `warnings`，强制保留本机自启状态且绝不操作 Windows 启动目录快捷方式；`import_config` 在同一把 `Desktop` 锁内二次校验后先在 `%LOCALAPPDATA%\Universe Box\.pre-import-backup\` 留存最近 1 份快照（绝不放桌面），仅对选中有效分区通过同目录临时文件 + `fsync` + `os.replace` 原子落盘（中途异常按字节回滚），并即时刷新工作区、外观、规则与快捷键内存态（`HotkeyManager.reload_from_disk`，快捷键热更新被系统占用时记入 `warnings` 而不中断整体导入）。
  - 扩展 `backend/bridge.py`、`backend/__main__.py`、`backend/hotkey.py`、`backend/service.py`：沿用统一 `{ ok, data | error }` 信封新增 3 个白名单桥接方法 `export_config`、`pick_import_config`、`import_config` 与可注入原生文件对话框抽象（默认导出文件名 `universe-box-backup-YYYYMMDD.json`）；注册 `INVALID_BACKUP`、`BACKUP_TOO_LARGE` 错误码；新增单元测试 `tests/test_config_backup.py`、更新 `tests/test_bridge.py` 及契约文档 `docs/CONTRACT.md` 第 8 节。
- **配置备份与还原设置面板交互与离线预览（`63015e7`）**
  - 新增 `src/configBackup.ts`、`src/configBackup.test.mjs` 并扩展 `src/SettingsPanel.tsx`、`src/appearance.ts`、`src/autoRules.ts`、`src/hotkey.ts`、`src/main.tsx`、`src/native/*`、`src/mock.ts`、`src/style.css`：设置面板新增「备份与还原」标签页，支持勾选是否包含使用统计的一键导出、导入前两段式预览（版本/时间/10 项摘要/警告提示/按分区勾选）与二次确认还原，并无缝接入 `Esc` 15 级关闭链（先退导入预览再关设置）、焦点陷阱与无桥接离线 mock 预览；还原后即时水合工作区、外观（保留本机自启）、快捷键、自动归类规则及关联配置。

### Fixed

- **前后端契约集成微调（`Takatimi/release-0.4.4`）**：
  - 补全前端错误码白名单与提示映射：在 `src/native/types.ts`（`AppErrorCode` 与 `APP_ERROR_CODES`）新增 `INVALID_BACKUP` 与 `BACKUP_TOO_LARGE`，防止 `normalizeBackendEnvelopeError` 将后端备份校验/超限错误降级为 `INTERNAL`；在 `src/configBackup.ts`（`formatConfigBackupError`）补充对应中文兜底提示，并在 `src/configBackup.test.mjs` 补齐透传回归测试。

### Verification Summary (`v0.4.4` Offline Release Candidate)

- 严格离线集成基线：`d96d19c`（`v0.4.3`）+ `--no-ff` 合入后端 `6b8bc03` 与前端 `63015e7`，零冲突；逐字段核对 `export_config`、`pick_import_config`、`import_config` 全部请求与响应字段（含 `summary` 全 10 项计数与 `warnings`/`snapshot`/`appearance`/`hotkey`/`autoRules`）并完成上述错误码透传微调，`0.1.0`～`0.4.3` 零回退。
- 版本统一：`package.json`、`src/main.tsx`、`backend/__init__.py` 统一递增为 `0.4.4`，保持 `workspace.json` `SCHEMA_VERSION = 2` 不变。
- 离线全量验证：两次连续干净离线构建（`tsc --noEmit` + `npm run build` + `node scripts/build-preview.mjs` + `backend.ui.verify_build`）`dist/` 与 `preview/preview.html`（`918027` 字节，SHA-256 `8477565DA8AA77F27A41DE76F00317D23EF0BF47AA3AFA082DAD3A93171AEDCE`）逐字节一致，临时 `node_modules` 联结已彻底清理；前端全套 `node --test src/*.test.mjs` 123/123 全部通过；后端 `compileall` 与 `git diff --check` 全绿，Python `unittest` 132/133 通过（功能 7 `tests/test_config_backup.py` 10/10、`tests/test_bridge.py` 14/14 及全部关联用例 100% 通过；唯一失败项为基线既有未改动宿主环境 WinForms 内核句柄预热用例 `test_host_lightweight.HostLightweightTests.test_real_winforms_invoke_ui_does_not_accumulate_kernel_handles`，结果 `621 -> 630` 伴随宿主 `libpng warning: iCCP`，与功能 7 改动无关）。

## [0.4.3] - 2027-01-02

功能 6 离线集成候选版本，在 `0.4.2`（`dbdec08`）多选批量拖放归类、频次排序、右键实用菜单、场景一键启动、全局快捷键与轻量化基线之上新增轻量自动归类规则（按扩展名 / 名称与别名关键词建议或自动归类）。

### Added

- **轻量自动归类规则与独立持久化后端（`74c2d66`）**
  - 新增 `backend/auto_rules.py`：在隔离用户数据目录独立原子持久化 `%LOCALAPPDATA%\Universe Box\auto_rules.json`（`version: 1`，`MAX_AUTO_RULES = 64`），首次缺失零写入、损坏或重解析点安全降级为默认空配置且不破坏原损坏文件字节，完整保留 `workspace.json`（`SCHEMA_VERSION = 2`）及既有 5 份独立配置文件。
  - 规则模型 `AutoClassifyRule` 支持稳定 ID（`1..64` `[a-zA-Z0-9_-]`，缺省后端自动生成）、名称（`1..48` 字）、启停标志、目标星球/卫星 ID（保存时校验存在，运行时若目标已删安全跳过）、扩展名（小写带前导 `.` 去重保序，匹配 `^\.[a-z0-9]{1,16}$`，每条最多 32 项）、关键词（去空白不区分大小写去重保序，匹配名称/别名/文件名，每条最多 32 项、每项 `1..48` 字）及 `matchMode`（`"any" | "all"`）；按数组顺序首条命中启用规则胜出，仅评估未归类（`targetId === null`）且非失联（`missing !== true`）条目。
  - 扩展 `backend/bridge.py` 与 `backend/service.py`：沿用统一 `{ ok, data | error }` 信封新增 4 个白名单桥接方法 `get_auto_rules`、`save_auto_rules`（全量校验非法整批拒绝零写盘，返回 `{ config, suggestions, totalUnassigned, matchedCount }`）、`preview_auto_classify`（支持未保存草稿预览、零写盘、零额外全量扫描）、`apply_auto_classify`（同一把 `Desktop` 锁内二次校验，至多 1 次 `workspace.json` 原子写盘，幂等 0 写盘）；接入工作区级 `autoApplyOnNew`（默认 `false` 零自动写盘；开启时仅作用于新出现且无手动归类/取消归类历史的未归类非失联桌面条目，绝不将用户手动移回待整理区的条目拉回星球）。
  - 新增后端单元测试 `tests/test_auto_rules.py`、同步更新 `tests/test_bridge.py` 与契约文档 `docs/CONTRACT.md` 第 7 节。
- **轻量自动归类规则弹窗、待整理区建议条与离线预览前端交互（`1d37484`）**
  - 新增 `src/autoRules.ts`、`src/AutoRulesModal.tsx`、`src/autoRules.test.mjs` 并扩展 `src/StagingBay.tsx`、`src/main.tsx`、`src/hotkey.ts`、`src/native/*`、`src/mock.ts`、`src/style.css`：提供规则配置弹窗（含办公文档 / 影音图像 / 开发工具 3 套一键预设、规则增删改/启停/优先级上下移动、未保存草稿实时预览与 Tab 焦点陷阱）、待整理区建议条与固定 `22px` 卡片建议标签（保持虚拟列表 0px 高度漂移），并无缝接入 `Esc` 14 级关闭链与离线 mock 降级。

### Fixed

- **前后端契约集成微调（`Takatimi/release-0.4.3`）**：
  - 兼容对齐 `save_auto_rules` 响应解包：`src/native/validators.ts` 新增 `validateSaveAutoRulesResponse` 并接入 `src/native/commands.ts`，同时兼容后端 `{ config, suggestions, totalUnassigned, matchedCount }` 标准包装体与离线裸 `AutoRulesConfig`，同步在 `validatePreviewAutoClassifyResult` 与 `src/native/types.ts` 校验并透传 `matchedCount`。
  - 统一规则名称与关键词长度上限为 `48` 字并补充每条规则扩展名/关键词上限 `32` 项校验（对齐 `src/native/validators.ts`、`src/autoRules.ts`、`src/AutoRulesModal.tsx`、`src/mock.ts` 与后端及 `docs/CONTRACT.md`），并在 `src/autoRules.test.mjs` 补充对应契约测试。

### Verification Summary (`v0.4.3` Offline Release Candidate)

- 严格离线集成基线：`dbdec08`（`v0.4.2`）+ `--no-ff` 合入后端 `74c2d66` 与前端 `1d37484`，零冲突，前后端 4 项桥接接口全量核对并完成上述最小契约对齐，`0.1.0`～`0.4.2` 零回退。
- 版本统一：`package.json`、`src/main.tsx`、`backend/__init__.py` 统一递增为 `0.4.3`，保持 `workspace.json` `SCHEMA_VERSION = 2` 不变。
- 离线全量验证：两次连续干净离线构建（`tsc --noEmit` + `npm run build` + `node scripts/build-preview.mjs` + `backend.ui.verify_build`）`dist/` 与 `preview/preview.html`（`875833` 字节，SHA-256 `08286546C610A7A607902220E71BD68B0874DF6EDF6BE055EE981C63FAB4940C`）字节与哈希 100% 一致；前端全套 `node --test src/*.test.mjs` 117/117 全部通过；后端 `compileall` 与 `git diff --check` 全绿，Python `unittest` 122/123 通过（功能 6 `tests/test_auto_rules.py` 7/7、`tests/test_bridge.py` 14/14 及全部关联用例 100% 通过；唯一失败项为基线既有宿主环境 WinForms 内核句柄预热用例 `test_host_lightweight.HostLightweightTests.test_real_winforms_invoke_ui_does_not_accumulate_kernel_handles`，单独复跑结果 `623 -> 630` 伴随宿主 `libpng warning: iCCP`，与功能 6 改动无关）。

## [0.4.2] - 2026-12-30

功能 5 离线集成候选版本，在 `0.4.1`（`b3f171c`）频次排序、右键实用菜单、场景一键启动、全局快捷键与轻量化基线之上新增多选批量拖放归类能力，并优化星球抽屉顶栏两行防溢出布局。

### Added

- **多选批量归类原子桥接后端（`b6ef68c`）**
  - 扩展 `backend/bridge.py` 与 `backend/service.py`：沿用统一 `{ ok, data | error }` 信封新增 `assign_items_batch(payload)` 接口，接受 `{ item_ids: string[], target_id: string | null }`；严格校验非空字符串数组（忽略空串前先校验非法元素类型并去重保序），非法参数与不存在目标（`INVALID_ARGUMENT` / `TARGET_NOT_FOUND`）整批拒绝且零写盘。
  - 在同一把 `Desktop` 锁内一次性更新全部有效条目归属（支持主星/卫星归类与 `target_id: null` 批量取消归类），至多执行 1 次 `workspace.json` 原子写盘（无实际变更 0 写盘幂等处理）；未知 ID 记入 `skipped_ids`，返回 `target_id`、`updated_ids`、`updated_count`、`skipped_ids` 与基于缓存构造的完整 `snapshot`（零额外全量磁盘扫描），完整保留 `SCHEMA_VERSION = 2`、置顶状态与既有 5 份独立配置文件，既有单条 `assign_item` 保持 100% 向后兼容。
  - 新增后端单元测试 `tests/test_batch_assign.py` 并同步更新 `tests/test_bridge.py` 桥接白名单与非法参数用例。
- **多选批量拖放归类与 `Esc` 12 级关闭链前端交互（`01b96e7`）**
  - 新增 `src/batchSelection.ts`、`src/batchSelection.test.mjs` 并扩展 `src/StagingBay.tsx`、`src/OrbitDrawer.tsx`、`src/OrbitStage.tsx`、`src/dragClassify.ts`、`src/hotkey.ts`、`src/main.tsx`、`src/native/*`、`src/mock.ts`、`src/style.css`：待整理舱与星球抽屉支持 `Ctrl`/勾选框多选与 `Shift` 范围连选、悬浮批量操作条（全选/归类到星球/批量取消归类）及多选整批拖放至主星/卫星或拖回待整理区，保持虚拟列表（> 80 项）零高度漂移并无缝接入 `Esc` 12 级关闭链（先清空多选再关抽屉），无桥接离线预览自动内存降级；保持 `0.1.0`～`0.4.1` 轻量化、虚拟滚动、全局快捷键、场景启动、右键实用菜单与频次排序零回退。

### Fixed

- **星球抽屉顶栏两行防溢出与精简布局（`01b96e7`）**：优化 `src/OrbitDrawer.tsx` 与 `src/style.css` 抽屉顶栏为两行均衡防溢出布局，移除重复的「自定义星球/自定义卫星」入口按钮。
- **文档措辞对齐**：同步修正 `README.md` 与 `CHANGELOG.md` 中 `0.4.1` 排序说明（默认排序与平局保持置顶优先，`最常用`/`最近` 按频次/最近打开降序）及 `0.4.0` 右键 5 入口（轨道舞台、星球抽屉、右侧待整理区、底部指挥坞与搜索结果）。

### Verification Summary (`v0.4.2` Offline Release Candidate)

- 严格离线集成基线：`b3f171c`（`v0.4.1`）+ `--no-ff` 合入后端 `b6ef68c` 与前端 `01b96e7`，零冲突，契约 100% 对齐且 `0.1.0`～`0.4.1` 零回退。
- 版本统一：`package.json`、`src/main.tsx`、`backend/__init__.py` 统一递增为 `0.4.2`，保持 `workspace.json` `SCHEMA_VERSION = 2` 不变。
- 离线全量验证：两次连续干净离线构建（`tsc --noEmit` + `vite build` + `node scripts/build-preview.mjs` + `backend.ui.verify_build`）`dist/` 与 `preview/preview.html`（`815725` 字节，SHA-256 `754FC815C5A49AA1941CD620533A2FF4A58D666A6E458700D6472AEE88790FD0`）字节与哈希 100% 一致；前端全套 `node --test src/*.test.mjs` 111/111 全部通过；后端全套 Python `unittest` 116/116 全部通过。

## [0.4.1] - 2026-12-30

功能 4 离线集成候选版本，在 `0.4.0`（`538aaf7`）右键实用菜单、场景一键启动、全局快捷键与轻量化基线之上新增纯本地轻量使用频次与最近打开排序能力。

### Added

- **本地使用频次、最近打开计数与排序持久化后端（`806f2b5`）**
  - 新增 `backend/usage_stats.py`：在隔离用户数据目录独立原子持久化 `%LOCALAPPDATA%\Universe Box\usage_stats.json`（`version: 1`，默认 `sort_mode: "default"`、`items: {}`），首次缺失零写入、损坏或重解析点安全降级为默认空态且不破坏 `workspace.json`（`SCHEMA_VERSION = 2`）、`hotkey.json`、`appearance.json`、`launch_profiles.json` 与 `item_meta.json`；严格校验 `sort_mode`（`"default" | "most_used" | "recent"`）、正整数 `launch_count` 与非负整数毫秒时间戳 `last_opened_at`，统计写盘异常永不阻塞或导致打开失败。
  - 扩展 `backend/bridge.py`：沿用统一 `{ ok, data | error }` 信封新增 `get_usage_stats`、`set_sort_mode`、`clear_usage_stats` 3 个桥接接口；在 `launch_item`、`open_item_as_admin`（仅 `ok: true, cancelled: false` 时计数，UAC 取消与失败不计数）及 `launch_target_group`（对全部 `status == "launched"` 项合并单次原子落盘，`skipped_missing`/`failed` 不计数）接入零后台轮询自动计数，保持既有响应 100% 向后兼容；与功能 3 协同：`cleanup_missing_items` 同步清理 `usage_stats.json` 悬空 `item_id`（文件缺失或无变更零写入），`relocate_missing_item` 原位保持 `item_id` 自动完整保留原计数与时间戳。
  - 新增后端单元测试 `tests/test_usage_stats.py` 并同步更新 `tests/test_bridge.py` 桥接白名单与参数校验用例。
- **排序切换、离线搜索联动与克制频次角标前端交互（`eb62f91`）**
  - 新增 `src/usageStats.ts`、`src/UsageClearModal.tsx` 并扩展 `src/StagingBay.tsx`、`src/OrbitDrawer.tsx`、`src/SearchPalette.tsx`、`src/TelemetrySearchBar.tsx`、`src/pinyinSearch.ts`、`src/main.tsx`、`src/hotkey.ts`、`src/native/*`、`src/mock.ts`、`src/style.css`：待整理舱与星球抽屉支持「默认 / 最常用 / 最近」排序切换并持久化（默认排序与平局保持置顶优先，`最常用`/`最近` 按频次/最近打开降序），卡片展示克制频次角标并保持虚拟列表（> 80 项）零高度漂移。
  - 离线 `Ctrl+K` 搜索支持「相关度 / 最常用 / 最近」排序切换，空搜索词时呈现本地常用与最近打开快捷列表；新增「清空使用统计」二次确认弹窗并无缝接入 `Esc` 分层关闭链（位于失联清理确认之后、启动确认之前），无桥接离线预览自动内存降级；保持 `0.1.0`～`0.4.0` 轻量化、虚拟滚动、全局快捷键、场景启动与右键实用菜单零回退。
  - 新增前端自动化测试 `src/usageStats.test.mjs`。

### Verification Summary (`v0.4.1` Offline Release Candidate)

- 严格离线集成基线：`538aaf7`（`v0.4.0`）+ `--no-ff` 合入后端 `806f2b5` 与前端 `eb62f91`，零冲突；同步更新 `README.md`（补充功能 4 说明并核正功能 3 右键 5 入口精确措辞）。
- 版本统一：`package.json`、`src/main.tsx`、`backend/__init__.py` 统一递增为 `0.4.1`，保持 `workspace.json` `SCHEMA_VERSION = 2` 不变。
- 离线全量验证：两次连续干净离线构建（`tsc --noEmit` + `vite build` + `node scripts/build-preview.mjs` + `backend.ui.verify_build`）`dist/` 与 `preview/preview.html`（`782670` 字节，SHA-256 `137460A1656C1C9BC1B2515D6EBA911188CA0F26A74FA6C9B14B571241EC425F`）字节与哈希 100% 一致；前端全套 `node --test src/*.test.mjs` 103/103 全部通过；后端 Python `unittest` 109/110 通过（功能 4 及关联全部用例 100% 通过；唯一失败项为基线 `538aaf7` 既有宿主环境 WinForms 内核句柄预热用例 `test_host_lightweight.HostLightweightTests.test_real_winforms_invoke_ui_does_not_accumulate_kernel_handles`，单测复跑结果 `633 -> 642`，与功能 4 改动无关）。

## [0.4.0] - 2026-12-30

功能 3 离线集成候选版本，在 `0.3.0`（`b9b6c0a`）场景一键启动、全局快捷键与轻量化基线之上新增统一条目右键实用菜单、自定义别名/备注持久化与失联外部引用一键修复能力。

### Added

- **条目元数据持久化、原生右键实用能力与失联项修复后端（`e8771e4`）**
  - 新增 `backend/item_meta.py`：在隔离用户数据目录独立原子持久化 `%LOCALAPPDATA%\Universe Box\item_meta.json`（`version: 1`），首次缺失零写入、损坏或重解析点安全降级为默认空映射，严禁触碰或破坏 `workspace.json`（`SCHEMA_VERSION = 2`）、`hotkey.json`、`appearance.json` 与 `launch_profiles.json`；校验 `alias` 去首尾空白且 `<= 80` 字、`note` 去首尾空白且 `<= 200` 字（非法类型/超长返回 `INVALID_ARGUMENT`），两者皆空时自动移除对应键。
  - 扩展 `backend/windows.py`：新增 `reveal_in_explorer`（安全参数列表调用 `explorer.exe /select,<abs_path>`，`shell=False` 防注入）、`open_as_admin`（Windows 原生 `ShellExecuteW(None, "runas", path, None, workdir, SW_SHOWNORMAL)` 标准 UAC 提权，用户取消 `ERROR_CANCELLED = 1223` 返回 `{ ok: false, cancelled: true }`）与 `copy_text_to_clipboard`（纯 Win32 Clipboard API `OpenClipboard`/`EmptyClipboard`/`SetClipboardData(CF_UNICODETEXT)`/`CloseClipboard`，带重试与异常安全释放句柄，零外部依赖）。
  - 扩展 `backend/service.py` 与 `backend/launch_profiles.py`：支持仅面向外部引用条目的原地重新定位（`relocate_missing_item`，复用原生文件/文件夹选择对话框，保持 `item_id` 不变并完整保留星球归类、置顶、场景启动配置与别名/备注，更新路径、名称与图标并清除失联状态）及失联外部引用批量清理（`cleanup_missing_items`，**绝不删除磁盘上的任何真实文件或目录**，仅移除确认失联的外部引用配置并同步清理归类、置顶、`launch_profiles.json`、`item_meta.json` 中的悬空引用）。
  - 扩展 `backend/bridge.py`：沿用统一 `{ ok, data | error }` 信封新增 7 个桥接接口（`get_item_meta`、`set_item_meta`、`reveal_item_in_explorer`、`open_item_as_admin`、`copy_item_path`、`relocate_missing_item`、`cleanup_missing_items`），注册 `UNSUPPORTED` 与 `NOT_FOUND` 脱敏错误码；零新增外部依赖与后台轮询线程。
- **统一上下文右键菜单、别名/备注编辑与失联修复前端交互（`7b9529e`）**
  - 新增 `src/ItemContextMenu.tsx`、`src/itemMeta.ts` 并扩展 `src/main.tsx`、`src/OrbitDrawer.tsx`、`src/OrbitStage.tsx`、`src/StagingBay.tsx`、`src/SearchPalette.tsx`、`src/TelemetrySearchBar.tsx`、`src/pinyinSearch.ts`、`src/hotkey.ts`、`src/native/*`、`src/mock.ts`、`src/style.css`：在星球抽屉、待整理舱与搜索结果中提供统一条目右键实用菜单、别名/备注编辑弹窗（与离线拼音全拼/首字母搜索联动）、失联项重新定位入口与一键清理无效项二次确认弹窗。
  - 完整延续 `Esc` 分层关闭优先级链（拖拽取消 → 快捷键录制取消 → 右键菜单 → 别名/备注弹窗 → 失联清理确认弹窗 → 启动确认/配置弹窗 → 设置/弹窗 → 抽屉 → 清空搜索 → 收进系统托盘），保持 `0.1.0`～`0.3.0` 轻量化、虚拟滚动、全局快捷键与场景启动零回退。
  - 新增完整前后端自动化测试：`src/itemMeta.test.mjs` 与 `tests/test_context_menu.py`（并同步更新 `tests/test_bridge.py` 桥接白名单与非法参数用例）。

### Verification Summary (`v0.4.0` Offline Release Candidate)

- 严格离线集成基线：`b9b6c0a`（`v0.3.0`）+ `--no-ff` 合入后端 `e8771e4` 与前端 `7b9529e`，零冲突且 `v0.1.0`～`v0.3.0` 增量扫描、轻量化、虚拟滚动、全局快捷键、场景一键启动与 `Esc` 优先级链零回退。
- 版本统一：`package.json`、`src/main.tsx`、`backend/__init__.py` 统一更新为 `0.4.0`，保持 `workspace.json` `SCHEMA_VERSION = 2` 不变。
- 离线全量验证覆盖两次连续干净构建（`tsc --noEmit` + `vite build` + `node scripts/build-preview.mjs`）`dist/` 与 `preview/preview.html` 字节与 SHA-256 100% 一致性、`backend.ui.verify_build` 校验、前端全套 `node --test src/*.test.mjs`（95/95）及后端全套 Python `unittest`（104/104）。

## [0.3.0] - 2026-12-29

功能 2 离线集成候选版本，在 `0.2.0`（`62f9343`）全局快捷键与轻量化基线之上新增星球场景一键启动 / 工作流启动能力。

### Added

- **星球场景启动配置与安全按序启动后端（`f621323`）**
  - 新增 `backend/launch_profiles.py`：在隔离用户数据目录独立原子持久化 `%LOCALAPPDATA%\Universe Box\launch_profiles.json`（`version: 1`，默认间隔 `250ms`，合法范围 `0..5000ms`），首次缺失零写入、损坏或重解析点安全降级为默认配置且不破坏 `workspace.json`（`SCHEMA_VERSION = 2`）、`hotkey.json` 与 `appearance.json`。
  - 支持默认模式（按当前归类顺序启动目标星球下全部未失联条目）、自定义勾选子集与顺序（自动过滤已删除/已移走旧 ID）及 `item_ids: null` 一键恢复默认；对跨星球越权 ID 与非法参数严格拒绝（`INVALID_ARGUMENT` / `TARGET_NOT_FOUND`）。
  - 复用现有安全打开链路（`Desktop.launch` / `shell.check` + `shell.open`，兼容应用、`.lnk`、普通文件、文件夹、UWP 与外部引用，禁止 shell 注入），内置非阻塞防并发重入锁（并发调用返回 `BUSY`）；按相邻实际启动项间等待 `delay_ms`，单条失联标记 `skipped_missing`、单条异常标记 `failed` 且均不中断后续正常条目，零新增常驻后台轮询线程与外部依赖。
  - 桥接扩展（`backend/bridge.py`、`backend/service.py`）：沿用统一 `{ ok, data | error }` 信封新增 `get_launch_profiles`、`set_launch_profile`、`launch_target_group`，注册 `BUSY` 错误文案。
- **星球场景一键启动前端交互与离线测试（`984e0de`）**
  - 新增 `src/launchProfiles.ts`、`src/LaunchModals.tsx` 并扩展 `src/OrbitDrawer.tsx`、`src/main.tsx`、`src/native/*`、`src/mock.ts`、`src/style.css`：主星与卫星均提供「一键启动 (N)」与启动配置入口，单次 `>5` 项自动触发安全防误触确认弹窗，支持勾选子集、上移/下移排序、间隔毫秒设置、恢复默认与分项启动结果反馈（已启动/已跳过失联/失败）。
  - 完整保留 `Esc` 分层关闭链（拖拽取消 → 快捷键录制取消 → 启动确认弹窗 → 启动配置弹窗 → 设置/弹窗 → 抽屉 → 清空搜索 → 收进系统托盘）与功能 1 全局快捷键行为。
  - 新增完整前后端单元测试：`src/launchProfiles.test.mjs` 与 `tests/test_launch_profiles.py`（并同步更新 `tests/test_bridge.py` 桥接白名单与非法参数用例）。

### Verification Summary (`v0.3.0` Offline Release Candidate)

- 严格离线集成基线：`62f9343`（`v0.2.0`）+ `--no-ff` 合入后端 `f621323` 与前端 `984e0de`，零冲突且 `v0.1.0`/`v0.2.0` 增量扫描、轻量化与全局快捷键零回退。
- 版本统一：`package.json`、`src/main.tsx`、`backend/__init__.py` 统一更新为 `0.3.0`，保持 `workspace.json` `SCHEMA_VERSION = 2` 不变。
- 离线全量验证覆盖两次连续干净构建（`tsc --noEmit` + `vite build` + `node scripts/build-preview.mjs`）`dist/` 与 `preview/preview.html` 字节与 SHA-256 100% 一致性、`backend.ui.verify_build` 校验、前端全套 `node --test src/*.test.mjs`（87/87）及后端全套 Python `unittest`（96/96）。

## [0.2.0] - 2026-12-29

功能 1 离线集成候选版本，在 `0.1.0`（`ccdfc97`）全部轻量化与增量扫描成果之上新增轻量零开销的全局快捷键一键呼出 / 收起能力。

### Added

- **全局快捷键原生后端（`9ed3c42`）**
  - 新增 `backend/hotkey.py`：使用 Windows 原生 `user32.RegisterHotKey` / `UnregisterHotKey`（带 `MOD_NOREPEAT`）与 `comctl32.SetWindowSubclass` 直接挂载宿主 WinForms 窗口 `WM_HOTKEY (0x0312)` 消息循环，零轮询线程、零 `WH_KEYBOARD_LL`、零新增外部依赖。
  - 独立持久化 `%LOCALAPPDATA%\Universe Box\hotkey.json`（默认 `{ enabled: true, accelerator: "Alt+Space", focus_search: true }`），首次缺失零写入、损坏自动回退默认值，不触碰 `workspace.json`（`SCHEMA_VERSION = 2`）及 `appearance.json`。
  - 双 ID 原子切换与冲突回滚：启动遇占用优雅降级为 `status: "conflict"`；运行时切换新热键若冲突或写盘失败，自动回滚保留原可用热键且不覆盖已生效配置；正常退出与窗口关闭时彻底注销并卸载子类，保证 0 残留与 0 GDI/USER 句柄泄漏。
  - 桥接扩展（`backend/bridge.py`、`backend/__main__.py`、`backend/service.py`）：沿用统一 `{ ok, data | error }` 信封规范新增 `get_hotkey_settings`、`set_hotkey_settings`、`hide_to_tray`；呼出时恢复窗口置前并按需经现有 `pump` 派发 `ub:hotkey-show`（`{ focusSearch: true }`，零额外桌面扫描），前台可见时再次触发自动收进系统托盘。
- **全局快捷键设置界面与交互闭环（`e4b0420`）**
  - 新增 `src/hotkey.ts` 与前端桥接命令/校验（`src/native/commands.ts`、`validators.ts`、`types.ts`、`bridge.ts`），并在设置面板（`src/SettingsPanel.tsx`、`src/appearance.ts`）常规页新增全局快捷键开关、快捷键录制器、呼出自动聚焦搜索开关、实时状态徽章、冲突/错误中文提示与恢复默认。
  - 接入 `ub:hotkey-show` 自动聚焦并全选顶部搜索框（不打断打开中的设置/弹窗）；实现窗口内 `Esc` 四级优先级（拖拽保护 → 取消快捷键录制 → 关闭设置/弹窗/抽屉 → 清空搜索词 → 调用 `hide_to_tray` 收进系统托盘）。
  - 新增完整前后端自动化测试：`src/hotkey.test.mjs` 与 `tests/test_hotkey.py`（覆盖组合键规范化与校验、零写入持久化与损坏恢复、冲突回滚、切换与 `Esc` 优先级、真实 Win32 注册/切换/1409 冲突回滚/GDI & USER 句柄零增量/退出注销）。

### Verification Summary (`v0.2.0` Offline Release Candidate)

- 严格离线集成基线：`ccdfc97`（`v0.1.0`）+ `--no-ff` 合入后端 `9ed3c42` 与前端 `e4b0420`，零冲突且 `0.1.0` 增量扫描与前后端轻量化零回退。
- 版本统一：`package.json`、`src/main.tsx`、`backend/__init__.py` 统一更新为 `0.2.0`，保持 `workspace.json` `SCHEMA_VERSION = 2` 不变。
- 离线全量验证覆盖两次连续干净构建（`tsc --noEmit` + `vite build` + `node scripts/build-preview.mjs`）`dist/` 与 `preview/preview.html` 字节与 SHA-256 一致性、`backend.ui.verify_build` 校验、前端全套 `node --test src/*.test.mjs` 及后端全套 Python `unittest`。

## [0.1.0] - 2026-12-29

Universe Box 首个集成候选版本，整合 M1 桌面安全基线、M2 多星系全景工作台、设置与外观无障碍增强，以及独立 QA 签收的三线优化（增量扫描与 `QA-9D-01` 修复、前端轻量化、后端宿主轻量化）。

### Added

- **星系化桌面与多主星工作台（M1 → M2）**
  - 双桌面（用户桌面 + 公共桌面）只读扫描、稳定 SHA-256 身份与同名隔离、桌面项归类/退回/一键整理与回退栈、原生安全启动。
  - 多主星球树形模型（`Workspace v2` 原子持久化与 M1 `assignments.json` 无损迁移备份）、自定义卫星星球（名称/排序/轨道参数/主题色）、条目与目标置顶排序。
  - 外部引用管理：通过原生系统文件/文件夹选择器（`pick_external_items`）及单事件原子外部拖放（`ub-external-drop`）添加桌面外项目；失联项可见保留与路径恢复自动复原；移除外部引用零磁盘修改。
  - 右侧待整理舱四类筛选（应用 / 文件 / 文件夹 / 其他）与扩展名筛选；纯前端离线拼音全拼 / 首字母 / 多音字 / 模糊搜索（`Ctrl+K`）。
  - 系统托盘（WinForms `NotifyIcon`）最小化/隐藏驻留与单实例唤起、UWP `AUMID` 快捷方式安全校验。
- **紧凑设置面板与原生 Windows 观感（`ade8a92`, `87f3637`, `17159ce`, `2e0ed18`）**
  - 常规页：per-user Windows 登录自启动开关，支持已有同名快捷方式冲突保护与 `StartupApproved` 只读状态提示。
  - 外观页：多套预设主题、自定义强调色与实时预览、柔和动效开关、原生 Windows 标题栏着色。
  - 自动强调色亮度校准，确保深色与半透明控件的合成对比度达到 WCAG AA（≥ 4.5:1），并细化自动提亮提示文案（`2e0ed18`）。
- **增量桌面扫描与持久化身份（`e403a52`, `9d73c9c`）**
  - 新增 `backend/scan_index.py`，以 `%LOCALAPPDATA%\Universe Box\cache\desktop-v1.json` 持久化分类、快捷方式解析结果、依赖指纹与图标（带 SHA-256 完整性校验、64 MiB 限额与损坏自愈重建）。
  - 同进程复用目录列表、局部依赖失效仅重提取受影响项图标（`.lnk` 目标、显式图标文件、文件夹 `desktop.ini`）；在 `workspace.json` 的 `desktopBindings` 中持久化物理文件身份，支持改名保归类与隔离硬链接歧义。
  - 新增离线增量扫描文档与多进程实测基线 [docs/INCREMENTAL_SCAN.md](docs/INCREMENTAL_SCAN.md)（双桌面 26 项真实快捷方式与文件夹实测：首启 `581.7 ms` → 无变化重开 `152.4 ms` / 0 图标重提取 → 同进程再读 `1.6–2.2 ms`）。
- **前端轻量化（`0c1808f`, `a864e9f`）**
  - 新增 `src/motionScheduler.ts`：双可见性（宿主窗口 + `document.visibilityState`）停动门禁（不可见/暂停时 0 `rAF`、0 定时器）、可见空闲自动降频、交互即时唤醒、恢复首帧零跳变。
  - Canvas 星场高 DPI 封顶（`1.5x`）与环形粒子三角常量预计算；`resolveAppearance` 结果缓存；`src/main.tsx` 稳定化热回调减少子组件无关重渲染。
  - 新增 `src/virtualList.ts`：超过 80 项自动启用虚拟滚动窗口（单列与 3 列网格），常规规模（≤ 80 项）保持零虚拟化开销。
- **后端宿主轻量化（`ba0a4cf`）**
  - `backend/__main__.py` 改为事件驱动自适应 `pump` 休眠（`_WakeEvent` + `_next_wait_seconds`），减少空闲与隐藏态唤醒频率。
  - `backend/tray.py` 与 `backend/navigation.py` 在隐藏至托盘或最小化时将 WebView2 切换为 `MemoryUsageTargetLevel.Low` 并隐藏原生视图，恢复可见后即时还原；清理旧图标对象、WinForms 跨线程 `WaitHandle` 与窗口关闭事件解绑。
  - `backend/service.py` 与 `backend/windows.py` 引入有界 LRU 图标缓存（`IconCache` 256 项 / 4 MiB、`_ShellIconCache`）与失效键自动裁剪，完善 `DestroyIcon` 句柄回收。

### Fixed

- **请求合并与防重入（`3f67437`）**：合并突发 `desktop-changed` 回调与手动刷新为单次尾随读取，去重并发启动阶段 `get_settings` 请求，同时保留可见性恢复 0 额外扫描。
- **未绑定旧键路径复用碰撞（`QA-9D-01`, `2f158be`）**：首次完整扫描（用户与公共桌面根均无错误）确认原路径缺席的未绑定旧键持久化为 `desktopBindings[key] = null`，彻底阻断后续同路径新建文件复用旧键并误承接历史归类或置顶；单根异常时保守不标记缺席。
- **虚拟列表焦点行卸载滚动跳动（`a864e9f`）**：为虚拟滚动容器引入固定跑道与 `overflow-anchor: none`，消除长列表滚出焦点行时的位置跳动。
- **安全与稳定性历史修复（M1–M2 累计）**：
  - `BUG-M2-QA-01`（`74147a5`）：损坏的持久化目标字段统一映射为脱敏 `IO_ERROR` 并保留原文件字节。
  - `BUG-M2-QA-02` / `BUG-M2-QA-03`（`c78dd4f`）：修复窄视口布局裁剪与悬停时星场闪烁。
  - `BUG-M2-QA-04`（`9d6002c`）：收窄 dragover/drop 捕获守卫至外部文件与 URI，避免拦截内部拖拽。
  - 外部拖放安全加固（`1721637`, `e383d0b`, `46ca20e`）：退役旧 `FilesDropped` / `arm_external_drop` 协议，强制单事件原子 `ub-external-drop` 与有界 nonce 防重放，使用 CLR 等价性可靠解绑 `WebMessageReceived`。
  - M1 回归修复（`05e0dca`, `097b6c7`, `287386e`, `4df2961`）：支持 GBK/ANSI `.url` 安全解码、`pump_once` 异常隔离、单侧桌面根故障隔离、收敛 `--only-binary` 依赖策略。
- **代码卫生清理**：移除 `backend/bridge.py` 中 `Debounce.remaining` 的无害重复定义。

### Verification Summary (`v0.1.0` Offline Release Candidate)

- 严格离线集成基线：`2e0ed18` + `2f158be`（含 `3f67437`/`e403a52`/`9d73c9c`）+ `a864e9f`（含 `0c1808f`）+ `ba0a4cf`（已显式复核不含 `b11aaa5` 未签收改动）。
- 版本统一：`package.json`、`src/main.tsx`、`backend/__init__.py` 统一为 `0.1.0`。
- 全套离线自动化验证覆盖 TypeScript 类型检查、两次连续离线生产构建与 `preview/preview.html` 字节一致性比对、前端全套 Node 单元测试与后端全套 Python `unittest`。
