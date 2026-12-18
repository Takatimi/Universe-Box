# Universe Box M1 独立缺陷调查与回归验证报告

> **调查性质**：基于 `master` 提交 `49142e3` 的独立只读缺陷调查与契约审计（不修改任何产品代码、不触碰真实桌面、不安装任何工具或依赖）。  
> **报告日期**：2026-12-18  
> **增量更新说明**：保留 `28b95cb` 前序调查记录（第 1–4 节）；针对项目负责人最新架构切换通知（宿主切换为 `Python 3.12 + pywebview (WebView2) + React/Vite`），在第 5 节增量补充宿主只读探测、新增测试用例矩阵、离线 Python PoC 实证、宿主缺陷检查重点与阻塞/未测清单。

---

## 1. 调查基线与只读环境快照

### 1.1 Git 基线与审查文件清单

| 项目 | 只读核查结果 |
|---|---|
| 当前分支 | `Takatimi/qa-m1` |
| 基线 Commit | `49142e3`（`49142e33c5b681ee384e8bb647214f153ab24a15`，`docs: freeze M1 desktop IPC and persistence contract`） |
| 历史提交 | `dc65eaf`（Initial commit）→ `0b1b82d`（`docs/ISSUES_AND_FAILURES.md`）→ `49142e3`（`docs/CONTRACT.md`） |
| 仓库实际存在文件 | 仅 2 个文件：`docs/CONTRACT.md`（35 行）、`docs/ISSUES_AND_FAILURES.md`（9 行） |
| 尚未落地的文件/目录 | `src/`、`src-tauri/`、`scripts/`、根目录构建配置（`package.json` / `Cargo.toml` 等）以及 `docs/TECH_STACK.md`、`docs/UI_SPEC.md`、`docs/DEV_LOG.md`、`docs/BUGS_AND_FAILURES.md` 均未出现在 `49142e3` |

### 1.2 本机只读工具链快照（未执行任何安装）

| 检查项 | 状态 | 版本 / 路径证据 |
|---|---|---|
| 操作系统 | 可用 | `Windows 10 Home China 26100 (24H2)` |
| `git` | 可用 | `git version 2.52.0.windows.1`（`D:\software\Git\cmd\git.exe`） |
| `node` | 可用 | `v24.18.1`（`D:\software\node\node.exe`） |
| `npm` | 可用 | `11.16.0`（`D:\software\node\npm.ps1`） |
| `python` | 可用 | `Python 3.12.7`（`D:\software\anaconda3\python.exe`） |
| `WebView2 Runtime` | 可用 | `159.0.4402.55`（注册表 `HKLM:\SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}`） |
| `pnpm` | **缺失** | PATH 未发现（与 `docs/ISSUES_AND_FAILURES.md:2` 一致） |
| `rustc` / `cargo` | **缺失** | PATH 未发现（与 `docs/ISSUES_AND_FAILURES.md:2` 一致） |
| `cl` / `msbuild` / `vswhere.exe` | **缺失** | PATH 未发现，`%ProgramFiles(x86)%\Microsoft Visual Studio\Installer\vswhere.exe` 返回 `False` |

### 1.3 红线约束核验

1. **未改产品代码**：仅新增 `docs/QA_M1.md`。
2. **未动真实桌面**：所有文件系统 PoC（UTF-16LE SHA-256 规范化验证、NTFS Junction 逃逸验证）仅在 `$env:TEMP\ubox-qa-m1-<guid>` 临时目录执行，并在 `finally` 块中清理完毕（`TEMP_CLEANED=True`）。
3. **未安装任何依赖或工具**：仅使用系统已安装的只读命令与 `node v24.18.1`。

---

## 2. 可复现用例矩阵

> 状态说明：`已验证问题`（契约静态审计及/或 `$env:TEMP` OS 行为 PoC 已证实缺陷）、`通过`（当前层已满足约束）、`阻塞`（因缺少产品代码或 Rust/MSVC/pnpm 工具链无法执行）、`未测`（待 M1 前后端合入联调后补测）。

| 用例编号 | 方向 | 场景 | 前置条件 | 复现步骤 | 预期结果（附契约依据） | 实际结果 / 代码与命令证据 | 判定状态 |
|---|---|---|---|---|---|---|---|
| `QA-M1-01` | 1. 双桌面同名冲突 | 同路径大小写与 `\\?\` 前缀差异导致 `DesktopItem.id` 哈希漂移 | 本机 Windows NTFS + Node v24.18.1 | 1. 审查 `docs/CONTRACT.md:32` 的 `id` 生成规范。<br>2. 在 `$env:TEMP` 中对同一路径的混合大小写、`toLowerCase()` 与 `\\?\` 变体计算 UTF-16LE SHA-256。 | 契约应定义确定性规范化规则（分隔符、大小写折叠、前缀处理、十六进制大小写），确保重启及不同 Windows API 返回路径下 `id` 稳定（`docs/CONTRACT.md:32`）。 | `docs/CONTRACT.md:32` 仅写“来源与规范化绝对路径 UTF-16LE 的 SHA-256 十六进制摘要”，未定义分隔符/大小写/`\\?\` 处理。PoC 输出：<br>`HASH_MIXED_CASE = 95df3fd1...`<br>`HASH_LOWER_CASE = f52ed6f5...`<br>`HASH_VERBATIM = 288e5c46...`<br>`CASE_COLLISION_RISK = true`，`VERBATIM_DIFF_RISK = true`。 | **已验证问题** |
| `QA-M1-02` | 1. 双桌面同名冲突 | 用户桌面与公共桌面存在同名 `.lnk` 时独立保留、图标缓存键隔离与前端列表 key | 需 `src/`、`src-tauri/` 与 Rust/MSVC 环境 | 1. 审查 `docs/CONTRACT.md:10,32,33`。<br>2. 在隔离测试环境向 User/Public 模拟目录放置同名不同图标的 `.lnk`，验证 `get_workspace` 返回 2 条独立项且图标与 `assign_item` 不串项。 | 同名不同来源应保留两个独立 `DesktopItem`（`source` 分别为 `"user"` / `"public"`），图标缓存按 `id` 隔离，前端以 `id` 为 key（`docs/CONTRACT.md:10,32,33`）。 | `docs/CONTRACT.md:33` 仅写“缓存由后端管理”，未强制要求缓存键绑定 `id`（而非 `name`）；且 `src/`、`src-tauri/` 未合入，Rust/MSVC 缺失，无法动态验证。 | **阻塞** |
| `QA-M1-03` | 1. 双桌面同名冲突 | 同一桌面内不同扩展名（如 `App.lnk` 与 `App.url`）的显示名 `name` 冲突 | 需前后端实现落地 | 1. 核对 `docs/CONTRACT.md:32` 中 `name 为显示名` 定义。<br>2. 同目录放置 `App.lnk` 与 `App.url`，检查前端展示区分度与归属绑定。 | 两项 `id` 不同且前端不会因 `name` 相同发生状态覆盖或归类误判（`docs/CONTRACT.md:7-14,32`）。 | `docs/CONTRACT.md:32` 未明确 `name` 是否剥离 `.lnk`/`.url` 扩展名（Explorer 默认隐藏扩展名会导致同源同名）；前端尚未实现，待 M1 联调测试。 | **未测** |
| `QA-M1-04` | 2. 失效快捷方式 | 失效/损坏 `.lnk`、`.url` 启动静默假成功、`kind` 归类模糊与错误路径脱敏缺失 | 审查 `docs/CONTRACT.md` | 1. 核对 `docs/CONTRACT.md:11,17,30,32,33,35`。<br>2. 对照 Windows `ShellExecuteW` 对失效 `.lnk` 的行为（常返回 `>32` 成功并由系统异步弹窗）与 `std::io::Error` 错误消息格式。 | 应明确 `kind: "shortcut"` 判定边界、失效快捷方式的可观测行为，以及 `AppError.message` 剔除绝对路径的脱敏规则（`docs/CONTRACT.md:11,17,30,35`）。 | `docs/CONTRACT.md:11` 未界定 `.url`/`.appref-ms`/符号链接归类；`docs/CONTRACT.md:35` 仅称“成功仅表示系统已接收”，未覆盖失效 `.lnk` 静默假成功场景；`docs/CONTRACT.md:30` 要求“错误信息不含绝对路径”但未定义脱敏/映射规则。 | **已验证问题** |
| `QA-M1-05` | 2. 失效快捷方式 | 失效 `.lnk` 与 UWP/Store 快捷方式的真实图标提取与 `null` 回退 | 需 `src-tauri/` 与 Rust/MSVC 环境 | 1. 构造指向不存在目标的 `.lnk`、损坏 `.lnk` 及 UWP `AppUserModelID` 快捷方式。<br>2. 调用 `get_workspace` 检查 `iconUrl` 是否为有效 `data:image/png;base64,...` 或 `null`，不返回伪造模拟图标。 | 真实图标提取失败返回 `null`，前端不用模拟图标冒充（`docs/CONTRACT.md:3,12,33`）。 | `src-tauri/` 未实现且缺少 `rustc`/`cargo`/`cl`；另 `docs/CONTRACT.md:33` 未界定 Shell 返回通用空白图标时应视作成功还是 `null`。 | **阻塞** |
| `QA-M1-06` | 2. 失效快捷方式 | 权限受限（ACL 拒绝读取）桌面项的扫描容错与 `ACCESS_DENIED` 返回 | 需 `src-tauri/` 与隔离测试目录 | 1. 在测试目录创建拒绝当前用户读取/执行的受限文件。<br>2. 触发扫描与 `launch_item`，检查是否阻断整表扫描及报错是否泄露绝对路径。 | 单项异常不应导致整表失败，`launch_item` 返回 `AppError { code: "ACCESS_DENIED", message }` 且不含绝对路径（`docs/CONTRACT.md:16-19,30`）。 | `src-tauri/` 未实现且原生编译工具链缺失，无法运行动态验证。 | **阻塞** |
| `QA-M1-07` | 3. 越界路径 | 桌面直接子项中的 NTFS Junction / 符号链接逃逸与 `canonicalize` 规范化冲突 | 本机 Windows NTFS + Node v24.18.1 | 1. 审查 `docs/CONTRACT.md:32,35`。<br>2. 在 `$env:TEMP` 创建 `outside_secret` 与 `desktop_sim\escape_junction`（NTFS Junction），对比 `lstat` 与 `realpathSync`（等价 Rust `std::fs::canonicalize`）。 | 扫描与规范化不得跟随链接逃逸出桌面目录，且应对桌面内 Reparse Point 的扫描/启动策略作出明确封堵（`docs/CONTRACT.md:32,35`）。 | `docs/CONTRACT.md:32` 仅写“不递归或跟随链接扫描”，未规定直接子项 Reparse Point 是否排除；且若用 `canonicalize` 生成“规范化绝对路径”会直接跟随链接逃逸。PoC 输出：<br>`JUNCTION_IS_SYMLINK = true`<br>`JUNCTION_RAW_INSIDE = true`<br>`JUNCTION_REALPATH_ESCAPED = true`。 | **已验证问题** |
| `QA-M1-08` | 3. 越界路径 | 扫描到 `launch_item` 间的 TOCTOU 链接替换与 `assignments.json` 篡改注入 | 需 `src-tauri/` 与 Rust/MSVC 环境 | 1. 扫描记录合法 `itemId`。<br>2. 在 `launch_item` 前将原文件替换为指向桌面外的符号链接/Junction。<br>3. 检查 `launch_item` 重验是否拦截逃逸。 | `launch_item` 必须重新验证来源目录归属、条目存在性及非逃逸属性（`docs/CONTRACT.md:35`）。 | `docs/CONTRACT.md:35` 仅写“重新验证来源和条目存在”，未规定防 TOCTOU Reparse Point 复核；且 `src-tauri/` 未实现，原生编译受阻。 | **阻塞** |
| `QA-M1-09` | 3. 越界路径 | IPC 接口参数面收窄（不接受路径、命令或参数） | 审查 `docs/CONTRACT.md:24-28,34-35` | 检查全部 IPC 命令签名及参数约束。 | 所有写操作与启动操作仅接受后端颁发的索引 ID，拒绝前端传入路径、命令或参数（`docs/CONTRACT.md:24-28,34-35`）。 | `docs/CONTRACT.md:26-28` 仅暴露 `get_workspace()`、`assign_item({ itemId, targetId })`、`launch_item({ itemId })`；`docs/CONTRACT.md:34-35` 明确“拖放仅提交两个 ID”“启动只接受当前索引 ID…不接受路径、命令或参数”。契约参数面设计通过（运行时 Fuzz 测试列为未测）。 | **通过** |
| `QA-M1-10` | 4. 拖放不移动源文件 | 非桌面外部文件/软件拖入缺少 IPC 契约与 WebView 默认行为防护 | 审查 `docs/CONTRACT.md:10,24-28,32,34` | 对照 M1 需求（拖放桌面项与非桌面外部文件/软件到主星球或卫星时不移动源文件，仅建内部引用）与 `docs/CONTRACT.md`。 | 契约应明确外部文件拖入的 IPC/数据模型（如 `source` 扩展或独立命令）或明确声明 M1 暂不支持且禁用 WebView 默认文件导航/投放。 | `docs/CONTRACT.md:10` 仅允许 `source: "user" \| "public"`，`docs/CONTRACT.md:24-28` 无外部文件添加命令，`docs/CONTRACT.md:34` 仅定义已有索引 `itemId` 的归属提交，完全缺失外部文件拖放及 WebView2 默认拖放拦截契约。 | **已验证问题** |
| `QA-M1-11` | 4. 拖放不移动源文件 | 桌面项拖放归属 `assign_item` 幂等写入、失败回滚与源文件零修改 | 需 `src/`、`src-tauri/` 与 Rust/MSVC 环境 | 1. 拖放桌面项至卫星，记录源文件 inode/mtime/路径。<br>2. 重复提交同一归属验证幂等。<br>3. 注入 `TARGET_NOT_FOUND` 或只读 `assignments.json` 触发失败回滚。 | 源文件不被移动/复制/删除/修改；重复写幂等；失败保留旧状态且前端回滚（`docs/CONTRACT.md:34`）。 | `src/` 与 `src-tauri/` 尚未落地且缺失工具链，无法执行动态验证。 | **阻塞** |
| `QA-M1-12` | 4. 拖放不移动源文件 | `Target`（卫星/分组）持久化与生命周期接口缺失 | 审查 `docs/CONTRACT.md:6,15,24-28,32` | 检查 `Target` 的读取、创建、重命名、删除及 ID 持久化定义。 | `docs/CONTRACT.md:32` 要求“目标 ID 持久化，名称变更不影响 ID”，契约应说明 `targets` 来源与变更接口。 | `docs/CONTRACT.md:24-28` 无任何 `Target` 写操作或初始默认目标定义，无法闭环验证“名称变更不影响 ID”与 `TARGET_NOT_FOUND` 边界。 | **已验证问题** |
| `QA-M1-13` | 5. 悬停与隐藏停动 | 窗口最小化、失焦停动与首帧初始可见性查询缺失契约闭环 | 审查 `docs/CONTRACT.md:21,26,30` | 核对 `window-visibility-changed` 载荷定义、触发条件及初始化顺序（“先监听再取快照”）。 | 窗口最小化、隐藏到托盘或失焦时应能可靠暂停动画，且前端启动时可获知初始可见性状态（避免托盘静默启动空转）。 | `docs/CONTRACT.md:21,30` 仅定义 `window-visibility-changed: { visible: boolean }` 且标注“实际显示或隐藏后触发”，未覆盖 Windows 最小化（`minimized`）与失焦（`unfocused`）语义，也无初始状态查询接口。 | **已验证问题** |
| `QA-M1-14` | 5. 悬停与隐藏停动 | 悬停卫星减速/暂停与隐藏到托盘后后台 CPU 趋近 0% | 需前端 UI、`docs/UI_SPEC.md` 与 Tauri 运行时 | 1. 悬停卫星观察轨道动画减速/暂停及移出恢复。<br>2. 最小化、隐藏到托盘、失焦后监测渲染进程 CPU 与 `requestAnimationFrame`/CSS 动画帧率。 | 悬停平滑减速/暂停；隐藏/最小化/失焦后动画完全停动，后台 CPU 趋近 0%，恢复显示后正常续播。 | `docs/UI_SPEC.md`、`src/`、`src-tauri/` 均未创建，且缺少 Rust/MSVC/pnpm 环境，无法运行测量。 | **阻塞** |
| `QA-M1-15` | 6. 事件竞态 | `assign_item` 返回快照与 `desktop-changed` 触发 `get_workspace` 并发导致旧快照覆盖新状态 | 审查 `docs/CONTRACT.md:15,27,30,34` | 构造时序：`assign_item #1` → 外部变更触发 `desktop-changed` → `get_workspace #1` 发起 → `assign_item #2` 返回最新快照 → `get_workspace #1` 迟到返回。 | 新状态不得被迟到的旧 `Workspace` 快照覆盖（`docs/CONTRACT.md:30,34`）。 | `docs/CONTRACT.md:15` 的 `Workspace` 缺少单调递增的 `revision`/`seq` 字段；`docs/CONTRACT.md:30` 仅要求 `desktop-changed` 后“串行刷新”，无法识别 `assign_item` 返回值与异步 `get_workspace` 之间的先后关系，存在乱序覆盖与状态回弹风险。 | **已验证问题** |
| `QA-M1-16` | 6. 事件竞态 | `desktop-changed` 缺少防抖/合并约束与 Windows 下 `assignments.json` 原子替换/损坏恢复未明确 | 审查 `docs/CONTRACT.md:30,34` | 分析 Windows `ReadDirectoryChangesW` 单次文件保存产生多条连续事件，以及安全软件短暂占用 `assignments.json` 时 `rename` 失败场景。 | 后端应对目录变更事件防抖合并避免全量快照风暴；`assignments.json` 应支持 Windows 原子覆盖替换及损坏 JSON 降级恢复。 | `docs/CONTRACT.md:30` 仅定义 `desktop-changed` 触发全量快照，未要求防抖/合并；`docs/CONTRACT.md:34` 仅写“串行原子写入”，未明确 Windows 替换重试及损坏文件启动策略。 | **已验证问题** |
| `QA-M1-17` | 6. 事件竞态 | 前端组件反复挂载/卸载监听泄漏、快速连点 `launch_item` 与异常桥接捕获 | 需前端实现与 Tauri 运行时 | 1. 模拟 React StrictMode 双挂载/卸载，检查 `unlisten` 是否正确释放。<br>2. 1 秒内连续双击同一卫星项 5 次，观察是否重复启动或竞态报错。 | 卸载时解除所有监听无重复回调（`docs/CONTRACT.md:30`）；快速连点不引发状态错乱或未捕获 Promise rejection。 | 前端尚未实现，待 M1 前端落地后联调回归。 | **未测** |

---

## 3. 已验证问题汇总（Confirmed Defects）

> 说明：当前基线 `49142e3` 仅包含冻结契约文档（无运行时产品代码），因此 **P0 阻塞级运行时故障为 0 项**；但静态审计与 `$env:TEMP` OS 行为验证共确认 **9 项契约级缺陷（P1：6 项，P2：3 项）**，若不先修订契约或补充实现细则，将直接导致前后端实现分歧或引入安全/竞态缺陷。

### P0（0 项）

无（当前基线尚未包含可执行代码）。

---

### P1（6 项）

#### `DEF-M1-01` [P1] `DesktopItem.id` 规范化与哈希输入格式未定义确定性规范，且图标缓存键未绑定 `id`
- **现象**：同一 Windows 桌面文件在不同大小写或 `\\?\` 路径形式下会生成完全不同的 SHA-256 `id`，导致重启后 `assignments.json` 归属失效；同时未约束后端图标缓存键以 `id` 为主键，双桌面同名项存在图标串项隐患。
- **最小复现路径**：在 `$env:TEMP` 中使用 `node v24.18.1` 对 `user:<base>\Demo.lnk`、小写变体与 `\\?\` 变体做 UTF-16LE SHA-256 计算，得到 3 个互不相同的摘要（`CASE_COLLISION_RISK = true`、`VERBATIM_DIFF_RISK = true`）。
- **根因定位**：`docs/CONTRACT.md:10,32,33`（第 32 行仅写“id 为来源与规范化绝对路径 UTF-16LE 的 SHA-256 十六进制摘要”，未定义 `source` 与路径的定界符、大小写折叠、移除 `\\?\`、目录尾斜杠及十六进制大小写；第 33 行仅写“缓存由后端管理”）。
- **影响范围**：双桌面同名冲突处理、重启后归属持久化稳定性、图标缓存准确性。
- **修复建议**：在 `docs/CONTRACT.md` 中明确规定：
  1. 哈希输入格式为 `<source>\0<normalized_path>`，其中 `<normalized_path>` 去除 `\\?\` 前缀、统一反斜杠、去除末尾斜杠并按 Windows 规则转小写，输出 64 位小写 hex；
  2. 明确禁止对路径调用会跟随链接的 `std::fs::canonicalize`；
  3. 明确图标缓存键必须包含 `item.id`（并建议附带文件 `mtime` + `size` 以防快捷方式换图标后缓存陈旧）。

#### `DEF-M1-02` [P1] 桌面直接子项 Reparse Point（符号链接/Junction）放行策略与 `launch_item` TOCTOU 重验细则缺失
- **现象**：桌面目录中若存在指向桌面外目录的 NTFS Junction 或符号链接，契约未明确扫描阶段应排除还是放行；若后端使用 `std::fs::canonicalize` 做路径规范化，还会直接逃逸出桌面目录。此外，扫描后到 `launch_item` 前若条目被替换为链接，缺少重验防逃逸规则。
- **最小复现路径**：在 `$env:TEMP` 中创建 `outside_secret` 及 `desktop_sim\escape_junction`（Junction），验证 `lstat.isSymbolicLink() === true`、`rawPath` 位于 `desktop_sim` 内，但 `realpathSync` 已逃逸至 `outside_secret`（`JUNCTION_REALPATH_ESCAPED = true`）。
- **根因定位**：`docs/CONTRACT.md:32,35`（第 32 行“不递归或跟随链接扫描”未定义直接子项 Reparse Point 处置方式，且与“规范化绝对路径”缺少防 `canonicalize` 约束；第 35 行“重新验证来源和条目存在”未要求复核父目录归属与 Reparse Point 属性）。
- **影响范围**：越界路径防护、启动安全性与沙箱边界。
- **修复建议**：在 `docs/CONTRACT.md` 中补充：
  1. 明确扫描直接子项时对 `FILE_ATTRIBUTE_REPARSE_POINT`（符号链接/Junction/挂载点）的策略（建议 M1 直接忽略，或仅保留非链接的普通 `.lnk`/`.url` 快捷方式文件）；
  2. `launch_item` 执行前必须重验：条目仍为目标 KnownFolder 的直接子项（非 Reparse Point 替换）且重新计算的 `id` 与传入 `itemId` 一致。

#### `DEF-M1-03` [P1] 非桌面外部文件/软件拖入缺少 IPC 契约、`source` 枚举支持与 WebView 默认拖放防护
- **现象**：产品需求包含“拖放桌面项与非桌面外部文件/软件到主星球或卫星时不移动源文件，仅建立内部快捷方式/引用”，但冻结契约仅支持已扫描桌面项的 `assign_item({ itemId, targetId })`，未提供外部文件拖入接口，也未约束禁用 WebView2 默认文件拖放导航。
- **最小复现路径**：通读 `docs/CONTRACT.md:10,24-28,32,34`，检查 `DesktopItem.source` 与全部 3 个 IPC 命令。
- **根因定位**：`docs/CONTRACT.md:10`（`source: "user" | "public"` 无外部来源类型）、`docs/CONTRACT.md:24-28`（无外部文件导入/引用命令）、`docs/CONTRACT.md:32,34`（限定仅枚举 Desktop/PublicDesktop 且拖放仅提交两个 ID）。
- **影响范围**：拖放不移动源文件场景的完整性、M1 范围对齐与 WebView 拖放安全。
- **修复建议**：二选一并在 `docs/CONTRACT.md` 明示：
  1. 若 M1 支持外部文件拖入：新增外部引用注册命令（校验文件存在、不移动原件、持久化只读引用）并扩展 `source` 枚举；
  2. 若 M1 明确暂不支持外部文件拖入：在契约中注明 M1 仅支持已索引桌面项拖放，并强制前端/Tauri 禁用或拦截外部文件拖放的默认导航行为（绝不移动/修改外部源文件）。

#### `DEF-M1-04` [P1] 窗口停动事件 `window-visibility-changed` 未涵盖最小化/失焦语义，且无初始可见性查询
- **现象**：Windows/Tauri 中窗口最小化（`minimized`）或失焦（`unfocused`）不一定会触发 `is_visible()` 变更，仅依赖 `visible: boolean` 无法覆盖“最小化、隐藏到托盘或失焦时自动暂停动画”的闭环；同时前端“先监听再取快照”时无法查询窗口初始可见性，若应用以隐藏/托盘态启动，动画可能默认空转。
- **最小复现路径**：审查 `docs/CONTRACT.md:21,26,30` 的事件载荷与初始化流程。
- **根因定位**：`docs/CONTRACT.md:21`（仅 `{ visible: boolean }`）、`docs/CONTRACT.md:26`（`get_workspace` 无窗口状态字段，且无独立查询命令）、`docs/CONTRACT.md:30`（触发条件仅写“实际显示或隐藏后触发”）。
- **影响范围**：后台 CPU 占用控制（趋近 0% 目标）、托盘启动首帧状态同步。
- **修复建议**：
  1. 将事件明确为动画运行态或扩展字段（例如 `{ visible: boolean, focused: boolean, minimized: boolean }` 或明确规定最小化/隐藏/失焦均向前端发出暂停信号）；
  2. 在 `get_workspace` 或独立命令中返回当前窗口初始可见/活跃状态，确保首帧同步。

#### `DEF-M1-05` [P1] `Workspace` 缺少单调版本号（`revision`），`assign_item` 返回快照与 `desktop-changed` 并发时存在旧快照覆盖风险
- **现象**：`assign_item` 既直接返回 `Workspace`，又在成功后发布 `desktop-changed` 事件驱动前端调用 `get_workspace`。当快速连续拖放或外部桌面变更并发发生时，较早发出的 `get_workspace` 响应可能晚于较新的 `assign_item` 返回，因 `Workspace` 无单调版本号，前端将用旧快照覆盖新归属状态（UI 闪回）。
- **最小复现路径**：审查 `docs/CONTRACT.md:15,27,30,34` 并按 `QA-M1-15` 时序推演并发返回顺序。
- **根因定位**：`docs/CONTRACT.md:15`（`Workspace = { items: DesktopItem[]; targets: Target[] }` 无版本号）、`docs/CONTRACT.md:27,30,34`（双通道下发快照且仅约束 `get_workspace` 串行刷新）。
- **影响范围**：快速连续拖拽归类、桌面实时变更与拖放并发时的数据一致性。
- **修复建议**：在 `Workspace` 中增加后端单调递增的 `revision: number`（或 `seq: number`），前端仅接受 `incoming.revision >= current.revision` 的快照；或规定 `assign_item` 与 `get_workspace` 共用后端单调序列并由前端丢弃过期响应。

#### `DEF-M1-06` [P1] 失效/损坏快捷方式启动静默假成功、`kind: "shortcut"` 归类边界及错误脱敏规范缺失
- **现象**：`docs/CONTRACT.md:35` 规定调用 Windows Shell 打开原项且“成功仅表示系统已接收”，但 Windows `ShellExecuteW` 打开目标缺失的 `.lnk` 时常返回成功并由系统异步弹出错误窗，前端无从感知；同时 `kind: "shortcut"` 未界定 `.lnk`/`.url`/`.appref-ms`/符号链接的归类，且 `AppError.message` 未规定如何清洗 OS 错误中可能携带的绝对路径。
- **最小复现路径**：核对 `docs/CONTRACT.md:11,17,30,33,35`。
- **根因定位**：`docs/CONTRACT.md:11`（`kind` 映射规则缺失）、`docs/CONTRACT.md:30`（“错误信息不含绝对路径”缺少实现级脱敏规范）、`docs/CONTRACT.md:33`（未明确 Shell 通用空白图标与 `null` 的边界）、`docs/CONTRACT.md:35`（未覆盖失效 `.lnk` 行为预期）。
- **影响范围**：失效快捷方式用户体验、错误信息隐私安全（不泄露用户名/绝对路径）。
- **修复建议**：
  1. 在 `docs/CONTRACT.md` 中明确 `kind: "shortcut"` 对应的扩展名清单（如 `.lnk`、`.url`）以及 `name` 是否保留/去除扩展名；
  2. 明确后端构造 `AppError.message` 时仅使用固定错误模板或脱敏后的错误码，禁止透传原始 `std::io::Error` / Windows 路径文本；
  3. 明确失效 `.lnk` 由 Windows Shell 接管弹窗是否为可接受的 M1 行为，或要求在 `launch_item` 前做轻量目标校验。

---

### P2（3 项）

#### `DEF-M1-07` [P2] `desktop-changed` 缺少防抖/合并约束，且 Windows 下 `assignments.json` 原子替换与损坏恢复未明确
- **现象**：Windows `ReadDirectoryChangesW` 对单次文件写入/复制常触发多次连续事件，若无防抖合并，每次事件都会触发全量 `get_workspace` 与图标加载；此外，Windows 上 `rename` 覆盖已存在或被杀毒软件短暂锁定的 `assignments.json` 易失败，且未定义文件损坏时的启动恢复策略。
- **最小复现路径**：核对 `docs/CONTRACT.md:30,34`。
- **根因定位**：`docs/CONTRACT.md:30`（未规定 watcher 防抖窗口）、`docs/CONTRACT.md:34`（仅写“串行原子写入”，未说明 Windows 原子覆盖与损坏恢复语义）。
- **影响范围**：批量操作桌面文件时的 CPU/IO 抖动、归属数据持久化的抗损能力。
- **修复建议**：在契约或实现规范中约定后端 watcher 防抖合并（如 150–300ms 窗口），Windows 原子写入采用临时文件 + `MoveFileExW(MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH)`（含短暂重试），并明确 `assignments.json` 损坏时备份损坏文件并回退空映射（或返回明确错误码）。

#### `DEF-M1-08` [P2] `Target`（卫星/分组）缺少创建/重命名/删除接口及初始化数据源约定
- **现象**：契约要求“目标 ID 持久化，名称变更不影响 ID”，但命令表无任何 `Target` 写操作，也未定义默认 `targets` 列表如何初始化及存于何处。
- **最小复现路径**：核对 `docs/CONTRACT.md:6,15,24-28,32`。
- **根因定位**：`docs/CONTRACT.md:24-28`（仅 3 个命令，缺少 `Target` 管理接口）、`docs/CONTRACT.md:32`（提出“目标 ID 持久化，名称变更不影响 ID”但无对应变更路径）。
- **影响范围**：卫星/分组功能联调、回归测试可执行性。
- **修复建议**：明确 M1 是否使用预置固定 `targets`（并在契约写明初始 ID/名称及持久化位置），或补充 `Target` 创建/重命名/删除命令契约。

#### `DEF-M1-09` [P2] `AppError.code = "NOT_READY"` 缺少触发条件与前端恢复策略
- **现象**：`AppError.code` 枚举包含 `"NOT_READY"`，但契约正文未说明何种命令、何种状态下会返回该错误码，也未定义前端收到后应重试还是等待事件。
- **最小复现路径**：全文检索 `docs/CONTRACT.md` 中的 `NOT_READY`，仅在 `docs/CONTRACT.md:17` 出现一次。
- **根因定位**：`docs/CONTRACT.md:17,30`（错误码定义与行为契约脱节）。
- **影响范围**：冷启动首屏加载与错误处理一致性。
- **修复建议**：补充 `NOT_READY` 的明确触发时机（如后端首次扫描尚未完成时调用 `assign_item`/`launch_item`）以及前端处理策略（如等待下一次 `desktop-changed` 或延迟重试）。

---

## 4. 阻塞项（Blocked）与未测项（Untested）

### 4.1 阻塞项（Blocked）

当前基线 `49142e3` 存在**双重阻塞**：
1. **代码未合入**：`src/`、`src-tauri/`、`scripts/`、根配置文件及 `docs/UI_SPEC.md` 等尚未提交至 `49142e3`。
2. **本机原生工具链缺失**：缺少 `rustc`、`cargo`、`cl`/MSVC Build Tools、`vswhere.exe`、`pnpm`（与 `docs/ISSUES_AND_FAILURES.md:2` 记录一致；本次只读调查未安装任何工具）。

| 关联用例 | 阻塞类别 | 具体阻塞原因 | 解除条件 |
|---|---|---|---|
| `QA-M1-02` | 代码缺失 + 工具链缺失 | 需后端扫描器、Shell 图标缓存与前端列表实现及 Rust/MSVC 编译运行 | 合入 M1 前后端代码并补齐 Rust/MSVC/pnpm 工具链 |
| `QA-M1-05` | 代码缺失 + 工具链缺失 | 需验证 Windows Shell 真实图标提取（含失效 `.lnk`、UWP 快捷方式） | 合入 `src-tauri/` 并补齐 Rust/MSVC 工具链 |
| `QA-M1-06` | 代码缺失 + 工具链缺失 | 需验证 ACL 受限文件扫描容错与 `ACCESS_DENIED` 脱敏 | 合入 `src-tauri/` 并补齐 Rust/MSVC 工具链 |
| `QA-M1-08` | 代码缺失 + 工具链缺失 | 需验证 `launch_item` 重验链路与 TOCTOU Reparse Point 防护 | 合入 `src-tauri/` 并补齐 Rust/MSVC 工具链 |
| `QA-M1-11` | 代码缺失 + 工具链缺失 | 需验证 `assign_item` 原子写入、幂等性、回滚与源文件零修改 | 合入前后端代码并补齐 Rust/MSVC/pnpm 工具链 |
| `QA-M1-14` | 代码缺失 + 工具链缺失 | 需实测悬停减速/暂停动画及最小化/托盘隐藏后进程 CPU 占用 | 合入 `docs/UI_SPEC.md`、前后端代码并补齐运行环境 |

### 4.2 未测项（Untested — 待 M1 联调后补测）

以下用例在 M1 前后端代码合入且工具链就绪后，需在独立测试环境（严禁触碰真实桌面，优先使用环境变量/DI 注入 `$env:TEMP` 模拟桌面目录）中逐项补测：

1. **同源不同扩展名显示名冲突（`QA-M1-03`）**：验证同一桌面内 `App.lnk` 与 `App.url` 在前端列表 key、搜索/展示与 `assign_item` 绑定中互不覆盖。
2. **IPC 运行时越界 Fuzz（`QA-M1-09` 运行时延伸）**：向 `assign_item` / `launch_item` 注入 `../`、绝对路径、空字符串、超长随机 ID 与非法 JSON，验证全部返回 `INVALID_ARGUMENT` 或 `ITEM_NOT_FOUND` 且不泄露路径。
3. **前端事件监听清理与防重入（`QA-M1-17`）**：在 React StrictMode 或组件反复挂载/卸载下验证 `unlisten` 正确调用无重复触发；快速连点 `launch_item` 与高频连续拖放无竞态报错与状态回弹。
4. **桌面批量变更压力测试**：在模拟桌面目录一次性批量创建/重命名/删除 50 个文件，验证 `desktop-changed` 防抖合并、串行刷新不丢最终态且 UI 不卡顿。
5. **异常恢复回归**：破坏 `assignments.json`（截断/非法 JSON/只读权限）后冷启动与拖放，验证错误提示清晰、旧状态保留、前端回滚且绝不触碰任何桌面原件。

---

## 5. 架构切换增量审计：Python 3.12 + pywebview 宿主（2026-12-18 增量更新）

> **更新依据**：项目负责人最新架构切换通知——桌面宿主由 Tauri 切换为 `Python 3.12 + pywebview（系统 WebView2）+ React/Vite`，沿用既有 DTO 与事件名；桥接层通过 `window.pywebview.api` 暴露按位置传参的 `get_workspace()`、`assign_item(itemId, targetId)`、`launch_item(itemId)`，统一返回 `{ ok: true, data }` 或 `{ ok: false, error: { code, message } }`；前端必须在 `pywebviewready` 后调用；后端事件经由 `window` 的 `CustomEvent` 派发且载荷位于 `event.detail`。  
> **离线与红线核验**：本轮严格离线（未下载或安装任何 Python/npm 包或系统组件），未改产品代码、未动真实桌面；所有 Python 3.12 文件安全 PoC 仅在 `$env:TEMP\ubox-qa-m1-py-*` / `$env:TEMP\ubox-qa-m1-lnk-*` 中执行并于 `finally` 块清理完毕（`temp_cleaned: true`）。

### 5.1 本机离线 Python 3.12 与 pywebview 只读探测快照

| 检查项 | 状态 | 离线只读探测证据 |
|---|---|---|
| 默认 `python`（PATH 首位） | 可用 | `Python 3.12.7`（`D:\software\anaconda3\python.exe`） |
| 另一本机 Python（`py -0p` 默认） | 可用 | `Python 3.12.8`（`E:\ProgramFiles\python\python.exe`） |
| `pywebview`（`import webview`） | **缺失（阻塞）** | 两套 Python 3.12 均报错 `ModuleNotFoundError: No module named 'webview'` |
| `pythonnet`（`import clr`） | **缺失（阻塞）** | `D:\software\anaconda3\python.exe` 中 `import clr` 失败（Windows 下 `pywebview` 使用 EdgeChromium/WinForms 后端通常依赖 `pythonnet`） |
| `win32com` / `PIL` | 可用（Anaconda） | `D:\software\anaconda3\python.exe` 中 `mod_win32com: true`、`mod_PIL: true` |
| `WebView2 Runtime` | 可用 | `159.0.4402.55`（系统已预装，与 1.2 节一致） |
| 仓库契约与代码现状 | **未同步 / 未合入** | `Takatimi/qa-m1`（基于 `28b95cb`）仍仅有 `docs/CONTRACT.md`（仍为 Tauri `invoke`/`listen` 契约）、`docs/ISSUES_AND_FAILURES.md` 与本报告；Python 宿主与 React/Vite 代码尚未合入 |

### 5.2 新宿主增量测试用例矩阵（`QA-M1-18` ~ `QA-M1-32`）

> 状态说明沿用第 2 节：`已验证问题`（静态审计及/或离线 Python `$env:TEMP` PoC 已证实缺陷/陷阱）、`阻塞`（因离线环境缺少 `pywebview`/`pythonnet` 及仓库尚未合入 Python 宿主与前端代码无法动态执行）、`未测`（待前后端与离线依赖就绪后联调补测）。

| 用例编号 | 方向 | 场景 | 前置条件 | 复现步骤 | 预期结果（附新宿主契约依据） | 实际结果 / 离线 PoC 与审计证据 | 判定状态 |
|---|---|---|---|---|---|---|---|
| `QA-M1-18` | 1. `pywebviewready` 时序 | `pywebviewready` 触发前调用 `window.pywebview.api` 竞态 | Python + pywebview 宿主与 React/Vite 前端 | 1. 在页面脚本顶层或首次渲染阶段（`pywebviewready` 之前）直接调用 `get_workspace()`。<br>2. 观察是否触发 `TypeError: Cannot read properties of undefined` 或未捕获 Promise rejection。 | 前端桥接封装层必须等待 `pywebviewready` 后再调用 `window.pywebview.api`，ready 前的调用应排队或返回受控 `NOT_READY` 状态，不得崩溃或静默丢弃。 | 宿主与前端代码未合入且本机无 `pywebview`；另 `docs/CONTRACT.md` 尚未更新 `pywebviewready` 初始化时序约束。 | **阻塞** |
| `QA-M1-19` | 1. `pywebviewready` 时序 | 监听器晚于 `pywebviewready` 注册（missed event）导致永久挂起 | Python + pywebview 宿主与 React/Vite 前端 | 1. 模拟前端模块异步加载（如代码分割或延迟挂载的 React `useEffect`）在 `pywebviewready` 已触发之后才调用 `window.addEventListener('pywebviewready', ...)`。<br>2. 观察首屏是否一直停留在 loading 态。 | 桥接初始化必须具备 missed-event 兜底：若 `window.pywebview?.api?.get_workspace` 已就绪（或入口 `<head>` 预埋同步监听标志），应立即 resolve，不得死等已错过的事件。 | 宿主与前端代码未合入且本机无 `pywebview`；若仅依赖 `addEventListener('pywebviewready', ...)` 无就绪态探测，必然存在 missed-event 卡死风险（列为缺陷检查重点 `DEF-M1-10`）。 | **阻塞** |
| `QA-M1-20` | 1. `pywebviewready` 时序 | 重复注册、React StrictMode 双挂载与页面重载（reload）幂等性 | Python + pywebview 宿主与 React/Vite 前端 | 1. 在 React StrictMode 下挂载/卸载/再挂载根组件。<br>2. 触发页面 reload（`location.reload()` 或开发期 HMR），检查 `pywebviewready` 与 `CustomEvent` 监听器数量及 `get_workspace()` 调用次数。 | 卸载时移除 `pywebviewready` 与 `desktop-changed` / `window-visibility-changed` 监听；页面重载后能重新完成握手，不产生重复回调或内存泄漏。 | 前端与宿主尚未落地，待联调验证。 | **未测** |
| `QA-M1-21` | 2. 桥接权限 | `js_api` 白名单暴露校验（防止私有属性/方法与宿主对象泄漏） | Python + pywebview 宿主 | 1. 在 DevTools/页面脚本检查 `Object.keys(window.pywebview.api)` 及其原型链。<br>2. 尝试调用 `_internal_*`、`__dict__`、`window` 引用、服务层对象方法。 | `window.pywebview.api` 仅暴露 `get_workspace`、`assign_item`、`launch_item` 三个白名单方法；严禁传入持有 `webview.Window` / 文件系统 service 公开属性的实例作为 `js_api` 导致内部能力泄漏。 | 离线静态审计确认 `pywebview` 会遍历 `js_api` 实例的非下划线可调用属性；若后端将控制器/窗口/状态对象直接挂在 `js_api` 公开属性上，JS 侧可直接触达；动态验证因缺少 `pywebview` 阻塞。 | **阻塞** |
| `QA-M1-22` | 2. 桥接权限 | 按位置传参缺参、多参、异常类型导致 Python `TypeError` 或 traceback 泄漏 | 本机 Python 3.12.7（静态/Mock PoC）；动态需 `pywebview` | 1. 依次调用 `assign_item("only_one")`、`assign_item("a", "b", "extra")`、`assign_item(null, 123)`、`launch_item({})`、`get_workspace("extra")`。<br>2. 检查返回信封及异常堆栈是否暴露 Python 类名/文件名/行号。 | 后端桥接入口必须拦截参数个数与类型错误，统一返回 `{ ok: false, error: { code: "INVALID_ARGUMENT", message } }`，严禁向上抛出未捕获 `TypeError` 或泄漏 Python traceback 与本地路径。 | 离线 Python 3.12 Mock PoC 实证：普通位置参数方法缺参抛出 `TypeError: MockApi.assign_item() missing 1 required positional argument: 'target_id'`，多参抛出 `TypeError: MockApi.assign_item() takes 3 positional arguments but 4 were given`（若不包 `*args` + 参数校验 + 顶层异常兜底，pywebview 会将异常信息回传前端）。 | **已验证问题** |
| `QA-M1-23` | 2. 桥接权限 | 统一返回信封 `{ ok, data/error }` 契约一致性与错误脱敏 | Python + pywebview 宿主 | 1. 分别触发成功、业务失败（`ITEM_NOT_FOUND`、`TARGET_NOT_FOUND`、`ACCESS_DENIED`）与内部异常（模拟只读 `assignments.json` / 未知异常）。<br>2. 校验返回结构与 `error.message` 内容。 | 所有 3 个接口均返回 `{ ok: true, data }` 或 `{ ok: false, error: { code, message } }`；`code` 属于既定枚举；`message` 不含绝对路径、用户名或 Python traceback。 | 宿主代码未合入且 `docs/CONTRACT.md` 仍写旧 Tauri “业务失败 reject AppError”，尚未同步为信封契约（见 `DEF-M1-11`）。 | **阻塞** |
| `QA-M1-24` | 3. 外部导航 | 拖入本地文件或外部链接触发 WebView2 默认导航劫持 | Python + pywebview 宿主与 React/Vite 前端 | 1. 从资源管理器拖入 `.txt`/`.html`/图片/快捷方式，或从浏览器拖入 `https://...` 链接至窗口任意空白区与星球区。<br>2. 观察页面 URL 是否跳转到 `file:///...` 或外部站点。 | 前端全局拦截 `dragover`/`drop`（`preventDefault()`）且宿主侧拦截非本源导航；拖入外部文件/链接不得劫持当前页面，也不得移动/修改源文件。 | 宿主与前端未合入且无 `pywebview`；结合 `DEF-M1-03`，WebView2 默认允许拖放触发导航，若未双层拦截将直接导致页面跳离应用。 | **阻塞** |
| `QA-M1-25` | 3. 外部导航 | `target="_blank"`、`window.open`、外链点击与快捷键跳出拦截 | Python + pywebview 宿主与 React/Vite 前端 | 1. 在页面内触发 `window.open('https://example.com')`、`<a href="https://example.com" target="_blank">`、中键点击、Backspace/Alt+Left 导航。<br>2. 检查是否弹出不受控 WebView2 子窗口或离开应用本源。 | WebView2 宿主侧拦截 `NewWindowRequested` / 非本源 `NavigationStarting`，禁止在应用窗口内打开任意外部网页或弹出脱离策略的 WebView 窗口。 | 宿主未合入且无 `pywebview`，动态验证阻塞。 | **阻塞** |
| `QA-M1-26` | 3. 外部导航 | 非本源页面接触 `window.pywebview.api` 的隔离与拦截 | Python + pywebview 宿主 | 1. 尝试通过重定向、`location.href`、`iframe` 或拖入本地 HTML 文件加载非本源页面。<br>2. 在非本源上下文探测 `window.pywebview` / `window.pywebview.api` 是否可访问并可执行 `get_workspace()` / `launch_item()`。 | 宿主严格限制仅允许应用本源（打包本地资源或受控 localhost/随机 token 端口）加载，阻断一切非本源导航与跨源 iframe 桥接注入，防止任意外部页面调用桌面桥接 API。 | 静态安全审计确认：若 `pywebview` 仅靠前端拦截而未在 WebView2 导航层封堵非本源页面，一旦发生导航逃逸，注入的 `window.pywebview.api` 将直接暴露给不可信页面（见 `DEF-M1-12`）；动态验证阻塞。 | **阻塞** |
| `QA-M1-27` | 4. 隐藏停动 | 最小化、隐藏到托盘、失焦与恢复时的 `CustomEvent.detail` 派发闭环 | Python + pywebview 宿主与 React/Vite 前端 | 1. 依次执行：最小化窗口、隐藏到系统托盘、点击其他应用使窗口失焦，再逐一恢复显示与聚焦。<br>2. 监听 `window.addEventListener('window-visibility-changed', e => ...)`，记录 `e.detail` 与 `document.visibilityState`。 | 每次状态切换均通过 `window.dispatchEvent(new CustomEvent('window-visibility-changed', { detail }))` 正确派发；隐藏/最小化/失焦后动画停止且后台 CPU 趋近 0%；恢复后准确续播。 | 宿主与前端未合入且无 `pywebview`；另需特别防范 Windows WebView2 失焦/遮挡时 `document.visibilityState` 仍为 `"visible"` 及隐藏态调用 `evaluate_js` 丢事件的缺陷（见 `DEF-M1-13`）。 | **阻塞** |
| `QA-M1-28` | 4. 隐藏停动 | `document.visibilityState` 与后端 `CustomEvent` 双源联动与冲突仲裁 | Python + pywebview 宿主与 React/Vite 前端 | 1. 模拟先收到 `visibilitychange`（`hidden`）再收到迟到的宿主 `CustomEvent`，或冷启动时窗口已在托盘隐藏态。<br>2. 验证前端动画调度器状态与 CPU 占用。 | 前端以“任一来源指示不可见/最小化/失焦即暂停、两者均活跃才运行”的保守状态机驱动，且首屏握手后同步宿主当前真实窗口态，杜绝状态错位空转。 | 前端与宿主未落地，待联调验证。 | **未测** |
| `QA-M1-29` | 5. 文件安全（Python 宿主） | 双桌面同名冲突与 Python 路径规范化哈希漂移 | 本机 Python 3.12.7（`$env:TEMP` PoC） | 1. 在 `$env:TEMP` 构造 `user_desktop\Demo.lnk` 与 `public_desktop\Demo.lnk`。<br>2. 分别对混合大小写、`lower()`、`\\?\` 前缀路径计算 UTF-16LE SHA-256，并验证带 `<source>\0` + `os.path.normcase(os.path.abspath(...))` 时的隔离性。 | 双桌面同名项各自生成唯一且稳定的 `id`；大小写/`\\?\` 变体经统一规范化后哈希一致；后端图标缓存按 `id`（而非 `name`）隔离。 | 离线 Python 3.12 PoC 实证：未规范化时 `hash_mixed = 995e6769218c69d9`、`hash_lower = 761d6fdc0ee2adec`、`hash_verbatim = 851464bc4a5700a4` 三者互异；加入 `<source>\0` 与规范化后 `dual_same_name_distinct_with_source = true`（`temp_cleaned = true`）。契约仍需补齐规范化细则（延续 `DEF-M1-01`）。 | **已验证问题** |
| `QA-M1-30` | 5. 文件安全（Python 宿主） | Python 侧失效/损坏 `.lnk` 解析静默空目标与 `os.path.islink()` 误判 | 本机 Python 3.12.7 + `win32com`（`$env:TEMP` PoC） | 1. 在 `$env:TEMP` 创建指向不存在目标的 `BrokenTarget.lnk` 及非法二进制头 `Corrupt.lnk`。<br>2. 依次用 `os.path.islink`、`FILE_ATTRIBUTE_REPARSE_POINT` 与 `WScript.Shell.CreateShortcut` 检测其行为。 | 扫描与启动能准确识别 `.lnk` 为普通快捷方式文件，安全处理目标不存在或头部损坏的 `.lnk`，不崩溃、不静默假成功、不泄露绝对路径。 | 离线 Python 3.12 PoC 实证：`lnk_islink = false`、`lnk_is_reparse = false`；`BrokenTarget.lnk` 本身 `exists = true` 但目标 `exists = false`；**`Corrupt.lnk` 经 `WScript.Shell.CreateShortcut` 解析时不抛异常（`corrupt_lnk_error = null`），静默返回空字符串 `TargetPath = ''`**（`temp_cleaned = true`）。若后端未做魔数/目标存在性校验，损坏 `.lnk` 会被静默放行。 | **已验证问题** |
| `QA-M1-31` | 5. 文件安全（Python 宿主） | Python 3.12 下 NTFS Junction 的 `os.path.islink()` 返回 `False` 越界陷阱 | 本机 Python 3.12.7（`$env:TEMP` PoC） | 1. 在 `$env:TEMP` 创建 `outside_secret\secret.txt` 与 `user_desktop\escape_junction`（`mklink /J`）。<br>2. 对比 `os.path.islink`、`os.path.isjunction`、`os.lstat().st_file_attributes & stat.FILE_ATTRIBUTE_REPARSE_POINT`、`os.path.abspath` 与 `Path.resolve()`。 | 扫描阶段与 `launch_item` 重验阶段均必须拦截所有 Reparse Point（含 Symlink、NTFS Junction、挂载点），且禁止通过 `Path.resolve()` 跟随链接逃逸桌面目录。 | 离线 Python 3.12 PoC 实证关键陷阱：**`junc_islink = false`**，仅靠 `os.path.islink()` 无法拦截 NTFS Junction！同时 `junc_isjunction = true`、`junc_reparse_attr = true`、`junc_abspath_inside = true`，而 `Path.resolve()` 直接逃逸到桌面外（`junc_resolve_escaped = true`，`temp_cleaned = true`）。见 `DEF-M1-14`。 | **已验证问题** |
| `QA-M1-32` | 5. 文件安全（Python 宿主） | `os.startfile` / `subprocess` 注入风险与拖放原子写入源文件零修改 | 本机 Python 3.12.7（`$env:TEMP` PoC + 静态审计） | 1. 在 `$env:TEMP` 模拟 `assign_item` 临时文件 + `os.replace` 写入 `assignments.json`，比对源桌面文件 `st_ino`/`st_mtime_ns`/`st_size`。<br>2. 审计 Python 宿主启动链路对 `os.startfile` / `subprocess` 的参数与协议面风险（含特殊字符文件名、URL 协议、UNC 路径）。 | 1. `assign_item` 仅更新应用数据目录 `assignments.json`，源文件零修改（`st_ino`/`st_mtime_ns`/`st_size` 不变）。<br>2. `launch_item` 严禁 `subprocess(..., shell=True)`，严禁将未重验字符串传入 `os.startfile`（防止 `http://`/`ms-msdt:`/`\\server\share` 协议或 UNC 注入），必须重验为 KnownFolder 非 Reparse Point 直接子项后再调用。 | 离线 Python 3.12 PoC 实证原子写入后 `source_unchanged = true`（`temp_cleaned = true`）；启动注入动态 Fuzz 因宿主代码未合入暂列未测/阻塞，静态风险与硬性防护要求已登记为 `DEF-M1-15`。 | **阻塞** |

### 5.3 新宿主新增已验证问题与高危缺陷检查重点（`DEF-M1-10` ~ `DEF-M1-15`）

> 说明：以下为针对 `Python 3.12 + pywebview` 宿主架构新增的 **6 项关键问题/陷阱（P1：5 项，P2：1 项）**，其中 3 项已通过离线 Python 3.12 PoC 在 `$env:TEMP` 实证，其余 3 项基于新宿主契约与现有 `docs/CONTRACT.md` 静态审计确认。

#### `DEF-M1-10` [P1] `pywebviewready` 缺少 missed-event 兜底与重复初始化幂等约定
- **现象**：前端若仅在 React `useEffect` 或异步 chunk 中注册 `window.addEventListener('pywebviewready', ...)`，一旦 `pywebviewready` 先于监听注册触发，前端将永久错过事件导致白屏/无限加载；反之，页面 reload 或 React StrictMode 双挂载若未清理监听与去重，会引发重复握手与重复 `CustomEvent` 回调。
- **根因定位**：新宿主初始化时序要求“必须在 `pywebviewready` 后调用”，但当前仓库契约尚未规定 missed-event 就绪探测（如 `Boolean(window.pywebview?.api?.get_workspace)` + 入口 HTML 同步捕获标记）及重载/卸载清理规范。
- **修复建议**：
  1. 在 `index.html` 早期同步脚本记录 `window.__PYWEBVIEW_READY__ = true`（收到 `pywebviewready` 时置位），前端桥接模块采用单例 Promise：`if (window.__PYWEBVIEW_READY__ || window.pywebview?.api?.get_workspace) resolve()`，否则监听一次 `pywebviewready`；
  2. 所有 `CustomEvent` 监听在组件卸载时必须 `removeEventListener`，确保 StrictMode 与重载幂等。

#### `DEF-M1-11` [P1] `docs/CONTRACT.md` 尚未同步为 `pywebview` 契约，且位置参数桥接存在 `TypeError`/traceback 泄漏风险
- **现象**：仓库 `docs/CONTRACT.md` 仍冻结 Tauri 契约（对象参数 `{ itemId, targetId }`、失败 reject `AppError`、`@tauri-apps/api/event`），与最新 `pywebview` 宿主基线（位置参数 `assign_item(itemId, targetId)`、统一信封 `{ ok, data/error }`、`CustomEvent.detail`）直接冲突；同时 Python 离线 PoC 实证，按位置传参若缺参/多参或类型异常，普通 Python 方法会直接抛出 `TypeError` 并携带类名/方法签名，未兜底时可能向前端泄漏 Python traceback 或本地路径。
- **最小复现路径**：离线 Python 3.12 Mock PoC 调用 `assign_item('only_one_arg')` 与 `assign_item('a', 'b', 'extra')`，分别抛出含完整方法签名的 `TypeError`。
- **修复建议**：
  1. 尽快更新 `docs/CONTRACT.md` 冻结 `pywebview` 桥接契约（位置参数、信封结构、`CustomEvent.detail`、`pywebviewready`）；
  2. Python `js_api` 使用专用窄门面类（仅定义 `get_workspace`、`assign_item`、`launch_item` 三个公开方法，内部依赖存为私有属性或闭包），对外方法使用 `*args` 显式校验参数个数与类型，外层统一 `try/except Exception` 转换为 `{ "ok": False, "error": { "code": ..., "message": <脱敏固定文案> } }`，禁止任何未捕获异常或 traceback 透出。

#### `DEF-M1-12` [P1] WebView2 外部导航劫持与非本源页面接触 `window.pywebview.api` 风险
- **现象**：WebView2 默认允许拖入本地文件或点击外链/调用 `window.open` 触发导航；若仅在前端拦截而未在宿主层封堵非本源导航与新窗口请求，一旦发生导航逃逸，外部/本地恶意 HTML 页面可能仍能访问 `window.pywebview.api` 并调用 `get_workspace` / `launch_item`。
- **修复建议**：
  1. 前端全局监听 `dragover` / `drop` 调用 `e.preventDefault()` 阻止浏览器默认打开文件；
  2. 宿主侧严格限制 WebView2 导航白名单仅允许本源地址，拦截 `target="_blank"`、`window.open`、非本源跳转与非本源 `iframe` 桥接访问。

#### `DEF-M1-13` [P1] `pywebview` 隐藏到托盘/最小化/失焦与 `document.visibilityState` 联动闭环隐患
- **现象**：Windows WebView2 下窗口失焦或被其他窗口覆盖时 `document.visibilityState` 通常仍为 `"visible"`；仅依赖前端 `visibilitychange` 无法满足“失焦即停动”。另一方面，窗口隐藏到托盘或处于后台挂起态时，Python 侧通过 `window.evaluate_js(...)` 派发 `CustomEvent` 可能在页面尚未 ready 时丢失或因 WebView 销毁/挂起抛错，导致前端状态与真实窗口态脱节。
- **修复建议**：
  1. 宿主在最小化、隐藏到托盘、失焦及恢复时统一派发 `CustomEvent('window-visibility-changed', { detail: { visible, focused, minimized } })`（或在既有 `{ visible }` 上明确将最小化/失焦映射为 `visible: false` 并写入契约），并对 `evaluate_js` 做异常捕获与就绪门控；
  2. 前端将 `CustomEvent.detail` 与 `document.visibilityState` 做保守合并（任一不可见即暂停 rAF/CSS 动画），并在 `pywebviewready` 首次同步时读取初始窗口活跃态。

#### `DEF-M1-14` [P1] Python 3.12 在 Windows 上 `os.path.islink()` 对 NTFS Junction 返回 `False`（越界逃逸实证）
- **现象**：离线 Python 3.12 PoC 在 `$env:TEMP` 中创建 NTFS Junction 后实证：`os.path.islink(junc)` 返回 **`False`**，`os.path.abspath(junc)` 仍表现为桌面内路径，而 `Path(junc).resolve()` 直接逃逸至桌面外目录（`junc_resolve_escaped = true`）。若 Python 宿主沿用跨平台习惯仅检查 `os.path.islink()`，将完全漏放桌面内的 NTFS Junction 越界。
- **最小复现路径**：`$env:TEMP\ubox-qa-m1-py-*` 中 `mklink /J user_desktop\escape_junction outside_secret`，Python 3.12.7 输出 `junc_islink: false`、`junc_isjunction: true`、`junc_reparse_attr: true`、`junc_abspath_inside: true`、`junc_resolve_escaped: true`（测试目录已清理）。
- **修复建议**：
  1. 桌面扫描与 `launch_item` TOCTOU 重验必须同时检查 `os.path.islink(p)`、`os.path.isjunction(p)` 以及 `bool(os.lstat(p).st_file_attributes & stat.FILE_ATTRIBUTE_REPARSE_POINT)`，命中即拒绝/跳过；
  2. 严禁使用 `Path.resolve()` 生成 `DesktopItem.id` 或校验桌面归属；规范化仅在字符串/KnownFolder 直接子项层面处理（去 `\\?\`、统一分隔符、按 Windows 规则折叠大小写）。

#### `DEF-M1-15` [P2] Python 宿主 `os.startfile`/`subprocess` 注入面与损坏 `.lnk` 静默空目标风险
- **现象**：
  1. 离线 Python 3.12 PoC 实证：`WScript.Shell.CreateShortcut` 读取损坏的 `.lnk`（非法二进制头）时不抛异常，静默返回 `TargetPath == ''`；读取目标不存在的 `.lnk` 时 `.lnk` 本身 `exists() == True` 而目标不存在。
  2. `os.startfile` 在 Windows 上直接封装 `ShellExecuteW`，若被传入未严格重验的输入，可直接激活任意 URL 协议（`http://`、`ms-msdt:`、`file://`）或 UNC 共享路径（`\\server\share`）；而 `subprocess.Popen(..., shell=True)` 遇到桌面文件名中含 `&`、`|`、`^`、`%` 等元字符时存在命令注入风险。
- **修复建议**：
  1. `launch_item` 严禁使用 `subprocess(..., shell=True)` 或任何命令拼接；仅在根据 `itemId` 查表并重验“仍是桌面 KnownFolder 的非 Reparse Point 直接子项、绝对本地驱动器路径、非 UNC/非协议 URI”后，方可调用 `os.startfile(verified_path)` 或 `ShellExecuteW`；
  2. 解析 `.lnk` 时增加头部魔数（`0x0000004C`）与目标存在性健壮检查，避免损坏快捷方式静默假成功或崩溃，并统一做错误信息路径脱敏。

### 5.4 新宿主阻塞项（Blocked）与未测项（Untested）汇总

#### 新增阻塞项（严格离线，未执行任何安装）

| 阻塞类别 | 具体阻塞原因 | 受影响用例 | 解除条件 |
|---|---|---|---|
| 离线 Python 依赖缺失 | 本机两套 Python 3.12（`3.12.7` / `3.12.8`）均缺少 `pywebview`（`ModuleNotFoundError: No module named 'webview'`），且默认环境缺少 `pythonnet`（`clr`） | `QA-M1-18`、`QA-M1-19`、`QA-M1-21`、`QA-M1-23`~`QA-M1-27` | 在允许联网或提供离线 wheel 包的环境中安装 `pywebview` 及 Windows WebView2 所需依赖 |
| 产品代码与契约未合入 | 当前分支尚未合入 Python 宿主代码与 React/Vite 前端实现，且 `docs/CONTRACT.md` 仍停留在 Tauri v1 契约 | `QA-M1-18`~`QA-M1-28`、`QA-M1-32` | 合入 Python 3.12 + pywebview 宿主与 React/Vite 前端，并同步更新 `docs/CONTRACT.md` |

#### 新增未测项（待代码与 `pywebview` 环境就绪后联调补测）

1. **`pywebviewready` 时序与重载幂等（`QA-M1-18`~`QA-M1-20`）**：冷启动竞态、延迟挂载组件 missed-event 兜底、React StrictMode 双挂载与页面 reload 后监听清理。
2. **桥接白名单与运行时 Fuzz（`QA-M1-21`~`QA-M1-23`）**：验证 `Object.keys(window.pywebview.api)` 仅含 3 个白名单方法，对位置参数缺参/多参/异常类型/超长载荷做全量 Fuzz，确认 100% 返回 `{ ok, data/error }` 信封且零 traceback/绝对路径泄漏。
3. **WebView2 外部导航与跨源隔离（`QA-M1-24`~`QA-M1-26`）**：拖入本地 HTML/图片/外链、`window.open`、`target="_blank"`、非本源页面探测 `window.pywebview.api` 全部被拦截。
4. **隐藏停动与 CPU 实测（`QA-M1-27`~`QA-M1-28`）**：实测最小化、隐藏到托盘、失焦与恢复时的 `CustomEvent.detail` 与 `document.visibilityState` 联动，以及隐藏后渲染进程 CPU 趋近 0%。
5. **Python 宿主文件安全端到端回归（`QA-M1-29`~`QA-M1-32`）**：在隔离模拟桌面目录端到端验证双桌面同名项图标缓存隔离、损坏/失效 `.lnk`、TOCTOU Junction 替换拦截、含 `&`/`|`/`%`/空格/`-` 特殊字符文件名安全启动，以及 `assignments.json` 原子写入被杀软短暂锁定时的重试与损坏恢复。
