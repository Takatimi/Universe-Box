# Universe Box M2 全量独立联调 QA 验收与 M1 回归报告

> **当前集成收口契约说明与待验范围（2026-12-19 补充；下方历史基线报告与历史结论原样保留）**：
> - **当前契约说明**（详见 `docs/CONTRACT.md`）：当前 `Takatimi/tautog` 在历史候选 `74147a5`（冻结契约 `bc9a189`）之上，已将原生外部拖放升级为唯一启用的单事件原子协议 `ub-external-drop`（`bind_direct` + `commit_external_drop` + 有界 `consumed_nonces` 防重放，旧双消息协议 `arm_external_drop` / `"FilesDropped"` 已停用拒写），并新增四类筛选字段 `category: "app" | "file" | "folder" | "other"` 与 `targetExt: string | null`。
> - **待验范围（尚待 QA 事项 37 独立复验）**：当前集成版本之真实鼠标 / Windows 资源管理器 / 桌面 OLE 拖放（主星、卫星 `dropEffect="copy"`、待整理区、空白区禁放、旧 `'FilesDropped'` 拒写与防重放/防串扰）、五轮无刷新冷启动、四类及后缀筛选实机联调，以及下方 §5 所列 3 项实机人工交互核验项，**均尚待 QA 事项 37 独立复验，本文不提前签收当前版本结论**。

> **报告性质**：M2 最终候选提交 `74147a5`（含 `BUG-M2-QA-01` 修复）全量独立联调 QA 复测与 M1 回归报告（严格离线、不推送、零产品业务代码修改、不触碰真实桌面、不弹窗/不抢占系统桌面焦点）。  
> **报告日期**：2026-12-18  
> **测试分支**：`Takatimi/qa-m2`（先后合并 `ab7c73e` 与最终候选 `74147a5`：`ef604c4`，未修改 `Takatimi/tautog` 或 `master`）  
> **最终被测候选基线**：`Takatimi/tautog @ 74147a5f383fd0f0ccdc09469128ff23ec0fe5d0`（集成基线 `ab7c73e` + `BUG-M2-QA-01` 修复 `74147a5`）  
> **唯一冻结契约基线**：`bc9a189`（`git diff bc9a189 -- docs/CONTRACT.md` 零差异确认一致）  
> **签收结论**：**通过 — 建议进入 M2 最终快照与用户 3 项实机人工验收阶段**（`BUG-M2-QA-01` 绿灯复测关闭，**零 P0 / P1 / P2 遗留自动化缺陷**；3 项实机图形交互项待用户实机核验，详见 §5）。

---

## 1. 被测基线、离线环境与 M1 全量回归结果

### 1.1 仓库与本地离线环境快照

| 项目 | 实测值 |
|---|---|
| 当前分支 | `Takatimi/qa-m2`（合并 `74147a5`：`ef604c4`，无冲突；零产品代码修改） |
| 最终被测候选提交 | `74147a5f383fd0f0ccdc09469128ff23ec0fe5d0`（集成基线 `ab7c73e` + `BUG-M2-QA-01` 修复 `74147a5`） |
| 冻结契约校验 | `git diff bc9a189 -- docs/CONTRACT.md` 输出为空（100% 一致） |
| 离线 Python 运行时 | `D:/software/Universe Box/.venv/Scripts/python.exe` — **Python 3.12.8** |
| 离线 Python 真实依赖 | `pywebview 6.2.1`、`pythonnet 3.2.1`、`pywin32 312`、`pillow 13.0.0`、`watchdog 7.1.1`、`bottle 0.13.5`（全程未联网下载） |
| 离线 Node / TypeScript | **Node v24.18.1**；复用本地离线 `D:/software/Universe Box/node_modules`（`TypeScript 5.9.3`、`Vite 6.4.6`，校验后已清理临时只读链接） |

### 1.2 M1 全量回归与构建一致性结果

| 校验套件 | 离线执行命令 | 结果（通过 / 总数） | 失败 / 跳过 | 状态与说明 |
|---|---|---:|---:|---|
| Python 字节码编译检查 | `python -B -m compileall -q backend tests` | 退出码 `0` | 0 / 0 | **PASS** |
| 后端核心单元测试 | `python -B -m unittest discover -s tests -p "test_*.py" -v` | **39 / 39** | 0 / 0 | **PASS**（含 M1 核心 24 项 + M2 后端 15 项，耗时 13.194s） |
| `BUG-M2-QA-01` 独立回归套件 | `python -B -m unittest tests/qa/test_m2_bug_qa01_repro.py -v` | **3 / 3** | 0 / 0 | **PASS**（绿灯复测通过，耗时 0.072s，详见 §6.3） |
| M1 历史独立 QA 套件 | `python -B -m unittest tests/qa/test_m1_security_and_bridge.py -v` | **19 / 21** | 2 / 0 | **2 项预期 M1→M2 契约演进差异（非回归缺陷）**（见下方对照表） |
| 前端单元测试 | `node --test src/*.test.mjs` | **33 / 33** | 0 / 0 | **PASS**（含 M1 全部布局/停动/响应式/`preview.html` 同步 26 项 + M2 模型/Mock/拼音 7 项，耗时 489.8ms） |
| 前端 TypeScript 类型检查 | `tsc --noEmit`（复用离线 `node_modules`） | 退出码 `0` | 0 / 0 | **PASS**（零类型错误） |
| 前端生产构建一致性 | `vite build --outDir <temp>` + `src/previewSync.test.mjs` | 退出码 `0` | 0 / 0 | **PASS**（1600 modules 产物完整：`index.html` + `assets/*.js/*.css/*.ico`，`preview/preview.html` 自包含同步一致；临时链接与输出目录已清理） |

> **注（M1 历史套件 `test_m1_security_and_bridge.py` 2 项预期演进与 M2 等效覆盖对照）**：  
> 保留 `tests/qa/test_m1_security_and_bridge.py` 历史 M1 断言原样及 **19 / 21** 历史结果记录不变。以下逐条核实该 2 项旧断言在 M2 套件中的精确等效覆盖：
>
> | M1 历史失败断言（`tests/qa/test_m1_security_and_bridge.py`） | 历史断言语义与 M2 演进差异 | M2 等效覆盖测试（文件与函数名） | M2 覆盖断言语义核实 |
> |---|---|---|---|
> | `test_api_public_surface_whitelist`（L169–L171） | M1 断言 `dir(api)` 公开属性严格等于 3 方法集合 `{get_workspace, assign_item, launch_item}`；M2 按冻结契约 `bc9a189` 扩展为 10 个白名单方法（新增 `create_target`/`update_target`/`delete_target`/`reorder_targets`/`set_pinned`/`pick_external_items`/`remove_external_item`）。 | `tests/qa/test_m2_acceptance_baseline.py` → `test_m2_35_m1_regression_gate_and_contract_docs_present`（L1191–L1210） | 严格校验 `actual_surface.issubset(allowed_surface)`，确保 `Api` 公开属性完全落入 10 方法 M1+M2 白名单内、零未声明属性泄露；同时全部 10 个方法在 M2 套件中均被实际调用验证。 |
> | `test_assign_preserves_source_file_and_corrupt_assignments_preserved`（L477–L501） | 包含两段语义：<br>① `assign_item` 后磁盘源文件 `st_ino`/`st_mtime_ns`/`st_size` 与字节不变；<br>② `assign_item` 后破坏 `assignments.json` 期望 `get_workspace()` 返回 `IO_ERROR` 且损坏字节不变。<br>M2 主存储升级为 `workspace.json`，`assign_item` 已落盘 `workspace.json`，后续读取优先读有效 `workspace.json` 而不再回读 `assignments.json`。 | 1. **磁盘源文件不改动**：`tests/qa/test_m2_acceptance_baseline.py` → `test_m2_12_remove_external_never_touches_disk`（L442–L467）；`tests/test_m2_backend.py` → `test_external_items_pick_launch_missing_and_remove_without_touching_source`（L424–L430）。<br>2. **冷启动损坏 `assignments.json` 保护**：`tests/qa/test_m2_acceptance_baseline.py` → `test_m2_19_corrupt_config_preserved_and_io_error`（L649–L668）；`tests/test_m2_backend.py` → `test_corrupt_legacy_and_corrupt_workspace_preserved`（L113–L120）。<br>3. **主存储损坏 `workspace.json` 保护**：`tests/test_m2_backend.py` → `test_corrupt_legacy_and_corrupt_workspace_preserved`（L122–L144）；`tests/qa/test_m2_bug_qa01_repro.py` → `test_01_corrupt_target_name_returns_io_error_and_preserves_bytes`、`test_02_corrupt_planet_theme_returns_io_error_and_preserves_bytes`。<br>4. **M1→M2 迁移原 `assignments.json` 备份保护**：`tests/qa/test_m2_acceptance_baseline.py` → `test_m2_24_m1_to_m2_migration_and_restart_persistence`（L784–L805）；`tests/test_m2_backend.py` → `test_legacy_assignments_migration_preserves_backup`（L85–L106）。 | 完整等效覆盖源文件零修改（`st_ino`/`st_mtime_ns`/`st_size`/原始字节）、冷启动损坏 `assignments.json` 返回脱敏 `IO_ERROR` 且字节保留、损坏 `workspace.json`（非法 schema/环路/非法 `name`/`planetTheme`）返回脱敏 `IO_ERROR` 且字节保留、以及迁移后旧 `assignments.json` 备份字节 100% 不变。 |

---

## 2. M2 全量独立自动化验收汇总

- 执行脚本：[test_m2_acceptance_baseline.py](file:///C:/Users/Takatimi/orca/workspaces/Universe%20Box/qa-m2/tests/qa/test_m2_acceptance_baseline.py)
- 离线命令：`& "D:/software/Universe Box/.venv/Scripts/python.exe" -B -m unittest tests/qa/test_m2_acceptance_baseline.py -v`
- **联调适配说明（仅改 QA 测试文件，零产品代码修改）**：
  - 将 `FakeShell.pick` 接入 `Desktop(shell, data_dir, picker=shell.pick)`，使原待接线的 3 项外部引用用例（`QA-M2-07`/`QA-M2-10`/`QA-M2-12`）与 `QA-M2-34` 全部实跑清零；
  - 将 `QA-M2-13`~`16` 与 `QA-M2-18` 接入离线 `node --experimental-strip-types` 直接调用真实前端模块 `src/pinyinSearch.ts`；
  - 将 `QA-M2-20`~`22` 与 `QA-M2-24` 从 M1 `assignments.json` 校验升级为 M2 `workspace.json` 与真实 M1→M2 迁移校验。
- **最终统计（`74147a5` 复测）**：**总计 38 项 | 通过 38 项 | 失败 0 项 | 错误 0 项 | 跳过 0 项**（耗时 6.876s；完整覆盖 6 大重点域 `QA-M2-01`~`QA-M2-34` 含异常写入 `QA-M2-19`~`QA-M2-23`、M1 回归门禁 `QA-M2-35`~`QA-M2-39` 以及 `bc9a189` 3 项差异校准用例）。

---

## 3. 单列明细 A：原跳过的 18 项 M2 自动化用例逐项复测结果

> **清零状态**：原跳过的 18 项 M2 自动化用例在 `ab7c73e` 上 **18 / 18 全部 PASS，0 FAIL，0 SKIP**。

| 序号 | 用例 ID | 测试函数名 | `ab7c73e` 复测结果 | 核验要点与实测说明 |
|---:|---|---|---|---|
| 1 | `QA-M2-01` | `test_m2_01_tree_self_parent_cycle_rejected` | **PASS** | `update_target` 自环挂载固定返回脱敏 `INVALID_ARGUMENT`，状态未破坏 |
| 2 | `QA-M2-02` | `test_m2_02_tree_ancestor_descendant_cycle_rejected` | **PASS** | 主星挂载至自身卫星形成环路固定返回 `INVALID_ARGUMENT`，树结构无环 |
| 3 | `QA-M2-03` | `test_m2_03_invalid_parent_and_depth_guard` | **PASS** | 不存在父目标返回 `TARGET_NOT_FOUND`；非字符串或挂载至 `satellite` 返回 `INVALID_ARGUMENT` |
| 4 | `QA-M2-04` | `test_m2_04_multi_main_planet_switch_and_cross_move` | **PASS** | 多主星创建、卫星跨主星移动与桌面项归属持久化一致 |
| 5 | `QA-M2-05` | `test_m2_05_last_main_planet_protected` | **PASS** | **差异 4**：仅最后一个 `main` 返回 `TARGET_PROTECTED`；多主星时允许删除默认 `main` 且卫星自动重挂无孤立节点 |
| 6 | `QA-M2-06` | `test_m2_06_delete_target_reassignment_boundary` | **PASS** | 删除目标拒绝自重分配（`INVALID_ARGUMENT`），合法重分配原子迁移归属项 |
| 7 | `QA-M2-07` | `test_m2_07_external_missing_target_detection` | **PASS** | **差异 6**：外部文件删除后保留条目（`missing: true`、`iconUrl: null`），`launch_item` 返回 `ITEM_NOT_FOUND` 且不调用 Shell，`assign_item`/`set_pinned`/`remove_external_item` 均允许 |
| 8 | `QA-M2-10` | `test_m2_10_missing_target_recovery_after_restore` | **PASS** | 失联外部文件在原路径恢复后，`missing` 恢复为 `false`、归属与置顶保留且可重新正常启动 |
| 9 | `QA-M2-12` | `test_m2_12_remove_external_never_touches_disk` | **PASS** | `remove_external_item` 仅删除应用内记录，磁盘源文件 `st_ino`/`st_mtime_ns`/`st_size`/原始字节 100% 不变 |
| 10 | `QA-M2-13` | `test_m2_13_offline_pinyin_full_and_initials` | **PASS** | 离线实测 `src/pinyinSearch.ts`：`微信.lnk`(`weixin`/`wx`)、`宇宙盒子文档.txt`(`yuzhouhezi`/`yzhz`)、`工具`(`gongju`/`gj`) 全部精准命中 |
| 11 | `QA-M2-14` | `test_m2_14_pinyin_mixed_case_and_chinese` | **PASS** | 离线实测 `VSCode笔记.md`、`Chrome浏览器.lnk` 大小写与中英混合子串/首字母全部一致命中 |
| 12 | `QA-M2-15` | `test_m2_15_pinyin_polyphone_matching` | **PASS** | 离线实测多音字 `音乐播放器.lnk`(`yinyue`/`yy`)、`重庆项目.txt`(`chongqing`/`cq`)、`银行账单.xlsx`(`yinhang`/`yh`) 全部命中 |
| 13 | `QA-M2-16` | `test_m2_16_pinyin_special_chars_empty_and_long_query` | **PASS** | 空串/空白/正则元字符/Emoji 安全处理不抛异常，4096 字符超长查询耗时 `< 50ms` |
| 14 | `QA-M2-18` | `test_m2_18_search_consistency_with_pin_and_missing` | **PASS** | `searchWorkspace` 保持置顶优先、失联项保留 `missing: true` 标记且降权，空查询返回空列表 |
| 15 | `QA-M2-24` | `test_m2_24_m1_to_m2_migration_and_restart_persistence` | **PASS** | M1 `assignments.json` 冷启动无损迁移至 `workspace.json` 且原 `assignments.json` 备份字节完好；重启新实例后自定义主星/置顶/归属 100% 恢复 |
| 16 | `QA-M2-26` | `test_m2_26_tray_restore_and_focus_policy` | **PASS** | **差异 7**：`backend/tray.py` 采用 WinForms `NotifyIcon`，无 `pystray` 依赖，无额外 `pywebview.api` 暴露 |
| 17 | `QA-M2-30` | `test_m2_30_uwp_aumid_shortcut_boundary` | **PASS** | **差异 7**：`check_aumid` 放行合规 `PackageFamilyName!AppId`，严格拦截穿越/引号/空白/控制符/协议前缀/命令元字符与超长串 |
| 18 | `QA-M2-34` | `test_m2_34_external_picker_security_boundary` | **PASS** | **差异 2**：`pick_external_items(targetId, mode?)` 拒绝路径字符串/非法 mode/多余位置参数；全重复选择固定返回 `DUPLICATE_ITEM` |

---

## 4. 单列明细 B：新增的 3 项 `bc9a189` 差异用例逐项复测结果

> **清零状态**：新增的 3 项 `bc9a189` 差异用例在 `ab7c73e` 上 **3 / 3 全部 PASS，0 FAIL，0 SKIP**。

| 序号 | 用例 ID / 差异编号 | 测试函数名 | `ab7c73e` 复测结果 | 核验要点与实测说明 |
|---:|---|---|---|---|
| 1 | `bc9a189` 差异 1 | `test_m2_contract_diff1_target_limit_64` | **PASS** | 连续创建至 `MAX_TARGETS=64`（突破 32 仍成功），第 65 个固定返回 `TARGET_LIMIT_EXCEEDED` |
| 2 | `bc9a189` 差异 3 | `test_m2_contract_diff3_reorder_targets_partial_and_cross_parent` | **PASS** | 同 `parentId` 局部重排 `["files", "work"]` 后未列同级按原序顺延（`order` 0..3）；跨 `parentId`（主星+卫星、跨主星卫星）与空/重复返回 `INVALID_ARGUMENT`，不存在 ID 返回 `TARGET_NOT_FOUND` |
| 3 | `bc9a189` 差异 5 | `test_m2_contract_diff5_planet_theme_mixed_case_validation` | **PASS** | `planetTheme` 接受大小写 `[a-zA-Z0-9_-]{1,32}`（如 `Terran`/`Ice_Blue-01`）与 `null` 清除，拒绝空串/33 字符/空格/斜杠/中文/非字符串 |

---

## 5. 单列明细 C：3 项实机人工检查项状态（与无头自动化严格分离）

> 以下 3 项涉及真实 Windows 桌面图形会话、原生模态对话框或 Microsoft Store 运行时，为遵守“严禁弹窗或抢占系统桌面焦点”约束，**未在无头自动化中触发真实 GUI**，需在用户实机验收环节逐项签收。

| 序号 | 实机未测项 | 关联用例 | 当前状态 | 已完成的无头模拟覆盖范围 | 待用户实机人工核验点 |
|---:|---|---|---|---|---|
| 1 | 文件选择器弹窗（`pick_external_items`） | `QA-M2-34` | **无头自动化未测 / 待用户实机验收** | 已完成 `make_picker` 映射 `FileDialog.OPEN`/`FOLDER` 与 `allow_multiple` 单测、参数校验、取消幂等、部分/全重复 `DUPLICATE_ITEM`、UNC/Junction 拦截无头验证 | 实机点击“添加外部文件/文件夹”，核验原生对话框正常弹出、取消无报错、多选文件/单选文件夹正常归类、重复选取给出提示 |
| 2 | UWP 真机启动与图标提取 | `QA-M2-30` | **无头自动化未测 / 待用户实机验收** | 已完成 `check_aumid` 白名单正则、无 `TargetPath` 回退 `extract_lnk_aumid`、非法 AUMID 拒绝 `LAUNCH_FAILED` 无头验证 | 实机桌面放置真实 Microsoft Store 快捷方式（如计算器/终端），核验识别为标准 `DesktopItem`、图标渲染清晰无错位、点击正常拉起应用 |
| 3 | WinForms `NotifyIcon` 托盘交互 | `QA-M2-25` ~ `QA-M2-29` | **无头自动化未测 / 待用户实机验收** | 已完成 `TrayController` Mock 生命周期（安装/隐藏/恢复/退出/幂等 `dispose`）、`pump_once` 停动事件派发、无 `pystray` 零新增 API、watchdog 与 HTTP 清理无头验证 | 实机关闭窗口最小化到托盘（动画暂停、无任务栏残留）、确认托盘使用 `universe-box.ico`、左键双击与右键“显示主窗口”恢复前台、右键“退出”彻底退出且托盘图标与进程零残留 |

---

## 6. 独立边界深度排查与缺陷清单

### 6.1 额外独立边界探测通过项
- **外部引用安全与 TOCTOU**：用户取消 picker（返回空）幂等返回最新工作区；混合 `[合法文件, UNC, Junction]` 仅入库合法项；纯 `[Junction]` 返回 `UNSUPPORTED_FILE`；扫描后将外部文件偷换为 NTFS Junction 再调用 `launch_item` 被拦截返回 `ITEM_NOT_FOUND` 且不调用 Shell。
- **多主星删除边界**：存在两个主星时执行 `delete_target("main", "work")`（重分配至被删主星下属卫星），卫星自动重挂至剩余主星且归属项无悬空 `targetId`。
- **异常文件与托盘防呆**：`workspace.json` 路径为目录时返回 `IO_ERROR`；`TrayController` 未安装时调用 `hide_to_tray`/`show_from_tray` 及重复调用 `dispose()` 均安全幂等无异常。

### 6.2 缺陷跟踪与关闭记录

| 编号 | 级别 | 状态 | 问题描述 | 复现步骤 | 修复前结果（`ab7c73e`） | 修复后结果（`74147a5`） | 修复提交与根因 |
|---|---|---|---|---|---|---|---|
| `BUG-M2-QA-01` | **P2（非阻断）** | **已关闭（Closed）** | 磁盘 `workspace.json` 被篡改/损坏为非法 `target.name`（如空串）或非法 `planetTheme`（如含空格/非法符号）时，`get_workspace()` 返回 `INVALID_ARGUMENT` 而非 `IO_ERROR` | 1. 向数据目录写入 `schemaVersion: 2` 且 `targets[0].name = ""`（或 `planetTheme = "bad theme!"`）的 `workspace.json`。<br>2. 调用 `api.get_workspace()`。 | 返回 `INVALID_ARGUMENT`（损坏文件字节已保留） | 返回脱敏 `IO_ERROR`（“桌面或归类数据读写失败”），损坏文件原件字节 100% 不变；正常 API 非法入参仍返回 `INVALID_ARGUMENT` | `74147a5`：`_validate_tree` / `_load()` 将持久化字段校验失败统一映射为 `IO_ERROR`，不误伤正常 API 参数校验。 |

### 6.3 `BUG-M2-QA-01` 独立回归用例与修复前/后复测证据

- 独立回归用例文件：[test_m2_bug_qa01_repro.py](file:///C:/Users/Takatimi/orca/workspaces/Universe%20Box/qa-m2/tests/qa/test_m2_bug_qa01_repro.py)
- 离线命令：`& "D:/software/Universe Box/.venv/Scripts/python.exe" -B -m unittest tests/qa/test_m2_bug_qa01_repro.py -v`
- **修复前复现（Red-before-fix on `ab7c73e`）**：
  - `test_01_corrupt_target_name_returns_io_error_and_preserves_bytes`：**FAIL（7/7 子用例按预期复现）** — 实际返回 `INVALID_ARGUMENT` 而非 `IO_ERROR`。
  - `test_02_corrupt_planet_theme_returns_io_error_and_preserves_bytes`：**FAIL（7/7 子用例按预期复现）** — 实际返回 `INVALID_ARGUMENT` 而非 `IO_ERROR`。
  - `test_03_invalid_api_args_still_return_invalid_argument`：**PASS**。
- **修复后绿灯复测（Green-after-fix on `74147a5`）**：
  - `test_01_corrupt_target_name_returns_io_error_and_preserves_bytes`：**PASS（7/7 子用例全部通过）** — 空串/纯空白/超长 25 字符/控制符/非字符串类型写入 `workspace.json` 均返回脱敏 `IO_ERROR`，且磁盘 `workspace.json` 原始字节 100% 不变。
  - `test_02_corrupt_planet_theme_returns_io_error_and_preserves_bytes`：**PASS（7/7 子用例全部通过）** — `"bad theme!"`/空串/超长 33 字符/斜杠/非 ASCII/整数/布尔写入 `workspace.json` 均返回脱敏 `IO_ERROR`，且磁盘 `workspace.json` 原始字节 100% 不变。
  - `test_03_invalid_api_args_still_return_invalid_argument`：**PASS** — 正常初始化实例上 `create_target`/`update_target` 非法 `name` 与 `planetTheme` 仍严格返回脱敏 `INVALID_ARGUMENT`。
  - **结论**：`Ran 3 tests in 0.072s — OK`，`BUG-M2-QA-01` 确认关闭。

---

## 7. 最终签收意见

- **最终被测候选**：`Takatimi/tautog @ 74147a5f383fd0f0ccdc09469128ff23ec0fe5d0`（冻结契约 `bc9a189` 零差异）。
- **自动化验收门禁（全部绿灯）**：
  - `compileall`：退出码 `0`（PASS）
  - 后端核心单测：**39 / 39 PASS**
  - `BUG-M2-QA-01` 独立回归：**3 / 3 PASS**（Red→Green 闭环）
  - M2 独立验收套件：**38 / 38 PASS（0 FAIL / 0 SKIP，原跳过 18 项 + 新增 3 项差异用例 100% 清零）**
  - M1 历史独立 QA 套件：**19 / 21**（保留历史断言原样不变，2 项演进差异均已核实在 M2 套件中完整等效覆盖）
  - 前端单测：**33 / 33 PASS**
  - 离线 `tsc --noEmit` 与 `vite build` + `preview.html` 同步：**PASS**
- **缺陷风险评估**：**零 P0 / P1 / P2 遗留自动化缺陷**（`BUG-M2-QA-01` 已修复并独立复测关闭）。
- **明确签收结论**：**通过 M2 最终候选离线独立 QA 验收，建议进入 M2 最终本地快照与用户 3 项实机人工交互核验（文件选择器弹窗、UWP 真机启动与图标提取、WinForms `NotifyIcon` 托盘交互）。**
