# Universe Box (`v0.4.4`)

Windows 轻量低耗星系化桌面与文件启动器。以“主星球 + 卫星轨道 + 右侧待整理舱”的深空交互视角统一整理双桌面（用户桌面 + 公共桌面）与外部常用文件/应用，**全程只读不改动磁盘源文件**，所有归类、置顶、快捷键、场景启动配置、条目自定义别名/备注、本地使用频次与排序偏好、轻量自动归类规则、外观配置及本地 JSON 配置备份均独立原子落盘于本机应用数据目录。

---

## `v0.4.4` 核心功能亮点

- **配置本地导入 / 导出（`v0.4.4` 新增）**：
  - 支持纯本地 JSON 备份与还原星系与桌面归类、置顶与外部引用、外观主题、全局快捷键、星球一键启动方案、条目别名与备注、自动归类规则及可选使用统计（`UniverseBoxBackupV1`，`format: "universe-box-backup"`，`backupVersion: 1`，严禁导出扫描缓存 `cache/desktop-v1.json`）；
  - 严格安全与零写入不变量：文件路径强制 `.json` 结尾并拒绝符号链接/重解析点、Windows 保留设备名、UNC/协议 URI 与目录越界，导入大小上限 `4 MiB`（`MAX_BACKUP_BYTES`）；导出与导入预览均严格只读零写盘，非法/损坏/超限/不兼容版本/成环/无主星/危险外部协议 JSON 整批拒绝（`INVALID_ARGUMENT` / `INVALID_BACKUP` / `BACKUP_TOO_LARGE` / `IO_ERROR`），对现网配置零写盘；缺失的合法本地外部路径导入后平滑标记为 `missing: true`；
  - 绝不篡改系统开机自启：导入外观仅还原主题、强调色、星尘密度与动效，强制保留当前本机 `launchOnLogin` 状态，严禁写入或删除 Windows 启动目录快捷方式；
  - 导入前在 `%LOCALAPPDATA%\Universe Box\.pre-import-backup\` 自动留存最近 1 份本地安全快照（绝不写入桌面），在同一 `Desktop` 锁内仅对用户勾选的有效分区执行同目录临时文件 + `fsync` + `os.replace` 原子写盘（中途异常自动按字节回滚），写盘后即时刷新工作区、外观、规则、快捷键及关联配置内存态（快捷键热更新被系统占用时记入 `warnings` 而不中断整体导入）；
  - 设置面板新增「备份与还原」标签页：支持勾选是否包含使用统计的一键导出（原生保存对话框默认文件名 `universe-box-backup-YYYYMMDD.json`）、导入文件两段式预览与按分区勾选确认还原，并无缝接入 `Esc` 15 级关闭链与离线 mock 预览；新增 3 个白名单桥接方法 `export_config`、`pick_import_config`、`import_config`。

- **轻量自动归类规则（`v0.4.3`）**：
  - 支持按文件扩展名（统一小写带前导 `.` 去重保序）与名称/别名关键词（不区分大小写子串匹配）配置最多 `64` 条轻量自动归类规则，支持 `any`（任一命中）与 `all`（已填条件全部满足）匹配模式、规则启用开关与按数组顺序确定的优先级（首条命中的启用规则胜出）；
  - 严格非破坏性：规则仅评估未归类（`targetId === null`）且非失联（`missing !== true`）的条目，绝不覆盖用户已手动归类的条目；目标星球/卫星被删除时运行时安全跳过不报错；
  - 提供独立规则配置弹窗（含办公文档 / 影音图像 / 开发工具一键预设、规则增删改/启停/上下移动优先级、实时草稿预览与焦点陷阱无障碍交互）及待整理区顶部建议条与卡片建议标签（固定 `22px` 标签不撑高行高，超阈值虚拟列表 0px 高度漂移），并无缝融入 `Esc` 14 级关闭链；
  - 工作区级 `autoApplyOnNew` 开关默认关闭（关闭时启动与扫描零自动写盘）；开启时仅对新出现且无手动归类/取消归类记录的未归类非失联桌面条目生效，绝不把用户手动移回待整理区的条目重新拉回星球；
  - 规则独立原子持久化至 `%LOCALAPPDATA%\Universe Box\auto_rules.json`（`version: 1`，首次缺失零写入、损坏或重解析点安全降级且不破坏原损坏文件字节，不触碰 `workspace.json` `SCHEMA_VERSION = 2` 及既有 5 份独立配置文件）；新增 4 个白名单桥接方法 `get_auto_rules`、`save_auto_rules`、`preview_auto_classify`（零写盘、零额外全量扫描）、`apply_auto_classify`（单把 `Desktop` 锁二次校验、至多 1 次 `workspace.json` 原子写盘、幂等 0 写盘）。

- **多选批量拖放归类 & 抽屉顶栏优化（`v0.4.2`）**：
  - 待整理舱与星球抽屉均支持 `Ctrl` 点选、`Shift` 范围连选与卡片勾选框多选，提供悬浮批量操作条支持全选、一键归类到任意主星/卫星以及批量取消归类退回待整理区；
  - 多选状态下拖拽任一已选条目可整批拖放至主星/卫星或拖回待整理区；后端 `assign_items_batch` 在同一把 `Desktop` 锁内去重保序并至多执行 1 次 `workspace.json` 原子落盘（无实际变更 0 写盘、零额外全量磁盘扫描，完整保留 `SCHEMA_VERSION = 2`、置顶状态与既有 5 份独立配置文件）；
  - 多选交互保持固定卡片行高，确保超阈值虚拟列表（> 80 项）零高度漂移，并无缝融入 `Esc` 12 级分层关闭链（先清多选再关抽屉）；同步将星球抽屉顶部操作栏优化为两行防溢出均衡布局并移除重复的「自定义星球/自定义卫星」入口按钮。

- **本地使用频次与最近打开排序（`v0.4.1`）**：
  - 待整理舱与星球抽屉均支持一键切换「默认 / 最常用 / 最近」排序并持久化（默认排序与平局保持置顶优先，`最常用`/`最近` 按频次/最近打开降序）；条目卡片以克制频次角标呈现打开次数并保持固定行高，确保超阈值虚拟列表（> 80 项）零高度漂移；
  - 离线 `Ctrl+K` 搜索支持「相关度 / 最常用 / 最近」排序切换，空搜索词时自动展示本地常用与最近打开快捷列表，一键秒开高频条目；
  - 提供「清空使用统计」二次确认弹窗（无缝融入 `Esc` 分层关闭链），支持全局清空全部统计（保留当前排序模式）或单条清除；
  - 仅在成功打开时自动轻量计数（普通打开、`open_item_as_admin` 提权成功非 UAC 取消、`launch_target_group` 场景批启动对全部成功项合并单次原子落盘），统计写盘异常绝不阻塞或导致打开失败；与失联外部引用原地重定位（完整保留频次与最近打开时间）及批量清理无效引用（同步清除悬空 ID，首次缺失或无变更零写入）自动协同；数据独立原子持久化至 `%LOCALAPPDATA%\Universe Box\usage_stats.json`（首次缺失零写入、损坏或重解析点安全降级、零后台轮询线程，不破坏 `workspace.json` `SCHEMA_VERSION = 2`）。

- **条目右键实用菜单 & 失联项一键修复（`v0.4.0`）**：
  - 全场景 5 入口（轨道舞台、星球抽屉、右侧待整理区、底部指挥坞与搜索结果）统一上下文右键菜单，提供 5 项核心实用操作：**打开所在目录**（安全参数列表调用 `explorer.exe /select,<abs_path>`，禁止 shell 注入）、**以管理员身份运行**（Windows 原生 `ShellExecuteW("runas")` 标准 UAC 提权，取消静默返回 `cancelled: true`，自动拒绝文件夹/UWP/失联项）、**复制路径**（纯 Win32 Clipboard API 带重试与异常释放句柄，零额外依赖）、**编辑别名/备注**、**失联重新定位/移除引用**；
  - 支持为任意条目编辑**自定义显示别名（≤ 80 字）与简短备注（≤ 200 字）**，并在主界面与离线拼音搜索（全拼 / 首字母 / 模糊匹配）中无缝联动展示与检索；元数据独立原子持久化至 `%LOCALAPPDATA%\Universe Box\item_meta.json`（首次缺失零写入、双空自动清理键、损坏或重解析点安全降级，零常驻后台轮询线程，不破坏 `workspace.json` `SCHEMA_VERSION = 2`）；
  - 失联外部引用支持**原地重新定位**（复用原生文件/文件夹选择对话框，保持 `item_id` 不变并完整保留星球归类、置顶、场景启动配置、别名/备注与使用统计）与**批量清理无效外部引用**（提供二次确认弹窗，**绝不删除磁盘上的任何真实文件或目录**，同步清理归类、置顶、`launch_profiles.json`、`item_meta.json` 与 `usage_stats.json` 中的悬空引用）。

- **星球场景一键启动 / 工作流启动（`v0.3.0`）**：
  - 主星球与卫星星球均支持「一键启动 (N)」场景工作流批启动；单次启动超过 `5` 项（`>5`）时自动弹出安全防误触确认弹窗并预览完整启动顺序；
  - 支持在配置弹窗内自定义勾选启动子集、上移/下移调整启动顺序、配置相邻项启动间隔（`0–5000ms`，默认 `250ms`）以及一键恢复默认（恢复后按当前归类顺序启动全部未失联条目）；
  - 复用现有安全打开校验链路（兼容应用、`.lnk`、普通文件、文件夹、UWP 与外部引用，严禁 shell 注入），失联项自动跳过（`skipped_missing`）、单项启动异常（`failed`）附脱敏中文原因且均不中断后续正常条目；内置防并发重入锁（`BUSY`），独立原子持久化至 `%LOCALAPPDATA%\Universe Box\launch_profiles.json`（首次缺失零写入、损坏安全降级、零常驻后台轮询线程，不触碰 `workspace.json` `SCHEMA_VERSION = 2`）。

- **全局快捷键一键呼出 / 收起（`v0.2.0`）**：
  - 默认 `Alt+Space` 全局一键呼出/收起窗口，支持在设置面板中启用开关、按键录制自定义组合键、实时冲突状态与中文提示及一键恢复默认；
  - 支持呼出时自动聚焦顶部搜索框（`ub:hotkey-show`，不触发多余桌面扫描），并支持窗口内按 `Esc` 按分层优先级（取消拖拽 → 取消快捷键录制 → 关闭右键菜单/别名备注编辑/失联清理确认/清空统计确认/启动弹窗/设置/弹窗 → 清空多选 → 关闭抽屉 → 清空搜索词 → 收起至系统托盘）快速隐藏；
  - 基于 Windows 原生 `user32.RegisterHotKey` / `UnregisterHotKey`（含 `MOD_NOREPEAT` 防连发）与 `comctl32.SetWindowSubclass` 挂载现有宿主窗口 `WM_HOTKEY` 消息循环，零后台轮询线程、零低级键盘钩子、零外部依赖；独立持久化至 `%LOCALAPPDATA%\Universe Box\hotkey.json`（首次缺失零写入，冲突时原子回滚保留原可用热键，退出零残留）。

- **多星系轨道整理**：支持多主星球切换、自定义卫星星球（名称、排序、轨道层级/半径/转速、星球主题配色）、一键整理与回退栈，以及跨目标拖拽归类与退回待整理。
- **双桌面 + 外部引用安全启动**：
  - 自动聚合 Windows 用户桌面与公共桌面条目，严格隔离同名项；支持应用 / 文件 / 文件夹 / 其他四类与扩展名精准筛选；
  - 支持通过原生系统文件/文件夹选择器或外部 OLE 拖放（原子单事件 `ub-external-drop` 协议，防重放与 UNC/重解析点拦截）登记桌面外项目；
  - 严格校验 `.lnk` 头部与 1 跳只读目标、UWP `AUMID`、GBK/UTF-8 `.url` 协议白名单，失联项保留可见并在恢复后自动复原，移除外部引用绝不删除磁盘原件。
- **离线全拼 / 首字母 / 模糊搜索（`Ctrl+K`）**：纯前端离线拼音索引（支持多音字、中英混合与置顶优先排序），无需联网或外部服务。
- **系统托盘与单实例唤起**：基于 WinForms `NotifyIcon` 常驻系统托盘，重复启动直接唤起既有实例窗口；支持设置面板内一键开启/关闭 per-user Windows 登录自启动（具备同名冲突保护与只读审批状态感知）。
- **外观主题实时预览与无障碍对比度**：内置深空 / 极光青等多套主题与自定义强调色，实时预览未保存状态，自动保障深色与半透明控件 ≥ 4.5:1 WCAG AA 可读对比度，并支持原生 Windows 标题栏深色配色。

---

## 轻量化与增量扫描优化成果

- **增量桌面扫描与持久化身份（`backend/scan_index.py`）**：
  - 同进程复用目录快照，按文件物理身份（卷/文件号/创建时间/类型）稳定追踪改名与归类保护；仅对变更条目与局部依赖（`.lnk` 目标/显式图标、文件夹 `desktop.ini`）重提取元数据与图标，缓存落盘至 `%LOCALAPPDATA%\Universe Box\cache\desktop-v1.json`（带整体 SHA-256 校验与 64 MiB 上限）。
  - 隔离环境实测（Windows / Python 3.12.8，双根 26 项真实快捷方式与文件夹）：首次冷启扫描约 `581.7 ms`，无变化重启扫描降至 `152.4 ms`（0 次图标重提取），同进程重复读取仅 `1.6–2.2 ms`（详见 [docs/INCREMENTAL_SCAN.md](docs/INCREMENTAL_SCAN.md)）。
  - 修复历史未绑定旧键在首次完整扫描确认缺席后的路径复用碰撞（`QA-9D-01`），持久化标记为 `null` 以防止后续新建同名文件误承接旧归类。
- **前端渲染与交互轻量化**：
  - 引入统一 `motionScheduler`：支持宿主窗口与 `document.visibilityState` 双可见性门禁（隐藏/最小化/失焦或暂停时 `0` 个活跃 `rAF` 与定时器）、可见空闲自动降频与交互即时唤醒；
  - Canvas 星场按 `MAX_STARFIELD_DPR = 1.5` 封顶并预计算三角常量；
  - 列表/网格超阈值（> 80 项）启用虚拟滚动与固定跑道防跳动（`overflow-anchor: none`）；
  - 合并突发 `desktop-changed` 与手动刷新排队，去重并发 `get_settings` 请求并缓存 `resolveAppearance`。
- **后端宿主低耗与资源卫生**：
  - 事件驱动自适应 `pump` 休眠（替代固定高频轮询）；
  - 隐藏到托盘或最小化时主动降低 WebView2 内存占用层级（`MemoryUsageTargetLevel.Low`）并隐藏原生视图，恢复时即时还原；
  - 规范释放 Win32 图标句柄（`DestroyIcon`）、WinForms 跨线程 `WaitHandle` 与窗口关闭事件解绑；
  - 前后端图标缓存全部有界 LRU 化（`IconCache` / `_ShellIconCache`）并在扫描后自动裁剪失效键。

---

## 技术栈

| 层级 | 组件 |
|---|---|
| 桌面宿主与系统桥接 | Python 3.12、`pywebview`（`edgechromium` / 系统 WebView2）、`pythonnet`、`pywin32`、`Pillow`、`watchdog` |
| 前端界面与状态 | React 19、TypeScript 5.9、Vite 6、Tailwind CSS 4、Zustand 5、`lucide-react` |
| 安全与通信模型 | 本地回环 `127.0.0.1` 静态服务、无脚本 `bootstrap.html` 导航守卫、严格白名单 `pywebview.api`、单事件原子拖放 `ub-external-drop` |

---

## 项目内隔离环境启动与离线构建

本项目支持完全离线运行与构建，优先复用项目根目录内的 `.venv`（Python 3.12 x64）与 `node_modules`，无需在构建或测试阶段联网安装依赖。

### 1. 环境准备（项目内隔离环境）

- Python 虚拟环境：`.venv\Scripts\python.exe`（Python 3.12 x64，依赖见 [requirements.txt](requirements.txt)，核心原生包强制使用兼容二进制 wheel）。
- 前端依赖：`node_modules`（Node.js 24+，包声明见 [package.json](package.json)）。

### 2. 离线构建前端产物与独立预览

```powershell
# 1) TypeScript 类型检查 + Vite 生产构建（输出至 dist/）
.\node_modules\.bin\tsc.cmd --noEmit
.\node_modules\.bin\vite.cmd build

# 2) 从 dist/ 同步生成自包含单文件离线预览 preview/preview.html
node scripts/build-preview.mjs
```

### 3. 启动桌面应用（生产本地 dist 模式）

```powershell
# 优先使用项目内 .venv 启动（需先存在 dist/index.html）
.\.venv\Scripts\python.exe -m backend
# 或通过 npm 脚本启动
npm run desktop
```

### 4. 离线全量测试

```powershell
# 前端全套单元测试
node --test src/*.test.mjs

# 后端全套单元测试（覆盖核心服务、安全桥接、M2、增量扫描与宿主轻量化）
.\.venv\Scripts\python.exe -m unittest discover -s tests -v
```

### 5. 相关文档

- 变更日志：[CHANGELOG.md](CHANGELOG.md)
- 桥接契约与安全边界：[docs/CONTRACT.md](docs/CONTRACT.md)
- 增量扫描设计与实测：[docs/INCREMENTAL_SCAN.md](docs/INCREMENTAL_SCAN.md)
- 回退与快照指南：[docs/ROLLBACK_GUIDE.md](docs/ROLLBACK_GUIDE.md)
