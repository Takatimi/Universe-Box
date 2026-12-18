# Universe Box M1 独立缺陷调查与回归验证报告

> **调查性质**：基于 `master` 提交 `49142e3` 的独立只读缺陷调查与契约审计（不修改任何产品代码、不触碰真实桌面、不安装任何工具或依赖）。  
> **报告日期**：2026-12-18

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
