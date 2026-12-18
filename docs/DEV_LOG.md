# 开发日志
2026-12-18 master 初始 dc65eaf 为空树，无未提交内容或目录冲突。0b1b82d 预检，49142e3 契约五个 IPC 名称检查通过，bc519e6 补齐默认目标。系统工具由另一位工程师安装。根入口交由后端创建。
59f0880 根配置、入口及 JSON 解析通过。网络探测三个请求在 5 秒超时前均收到部分响应，临时 pnpm 持续重试。Tauri 配置 JSON 解析通过，生成本地应用 ICO。
e5297d6 后转 Python。复核工作树与 28b95cb QA，保留 Rust 草稿，更新位置参数、事件、边界和队列约定。
bacc96d 契约，64f340a 依赖与配置，六项导入探测均缺。临时双桌面 4 项测试通过，覆盖真实 Junction 替换、同名 ID 和缓存、归类回滚、模拟启动，未接触真实桌面。
080924f 双桌面服务。按清理指令核验初始空树、创建时间和工具清单，已移除 D:\software\Universe Box\node_modules（仅本轮 .pnpm 88 项）及本轮 npm exec 专属 _npx/c1402972038a87b3 临时 pnpm 10.28.0，复查均不存在。共享内容缓存、日志、Rust、VS、源码未动。
366a558 清理记录。新增 Shell 适配与 URL 校验，5 个离线测试通过。pywin32/Pillow 不可用，.lnk、ShellExecute、64px PNG 和高 DPI 画质未真测，源图分辨率取决于 Shell。
7d3bb69 Shell 适配。8 个标准库测试通过，含回环请求、错误脱敏、初始同步标志及 50 次事件合并。py -3.12 -m backend 按预期缺五包退出。
b835f04 本地桥接。交付、快捷方式与三份轮换脚本在临时目录复测，10 项全部通过，包含同名冲突、二次刷新、未验收拒绝和 4 留 3。未生成正式快照或实际桌面链接。
ee36715 交付和回退。追加外部拖入和锚点导航拦截，减少空闲桥接查询。compileall、git diff --check 及 11 项标准库测试通过，含坏链接模拟、图标失败和无效目标。真机 UI 和系统集成仍受缺包阻塞。
master 5db069c 起按序合并 UI 87046a3 → 1401663、适配层 c01fc25 → 47c4738、QA 1b560c3 → 6573938，20 文件仅新增，未碰未跟踪 Rust 草稿。Node 启动门禁测试 5/5。
72d4e59 参数防护。新增无脚本启动页，在放行 API 前绑定 NavigationStarting、FrameNavigationStarting、NewWindowRequested，禁止外部拖入。模拟测试覆盖 URL、弹窗、子框架。
e99c2d7 原生导航防护。QA-M1-18~20 启动 5 项 Node 通过，React 重载未实测。21~23 白名单与参数错误通过，24~26 导航为模拟及回环测试，27~28 静态核对双源暂停，CPU 未测。29~32 真实临时 Junction、同名 ID、归类源文件字节和元数据、空或不存在及 UNC 快捷目标校验通过，真实 COM 与 Shell 启动未测。Python 14/14。ub05bb 两目录已确认不在原位置。

37b653e 后离线收尾。assets/icons 下 1254×1254 RGBA PNG 为源图，scripts/build-icon.ps1 生成 16、20、24、32、40、48、64、96、128、256 像素 ICO。含 Pillow 的本地 Python 运行 test_icons 两项通过，逐帧 alpha 范围 0–255、四角全透明，隔离重建字节一致。

863c862 后提交独立预览 preview/preview.html。仅预览默认使用内存样例，无需 ?mock=1。内联模块通过 Node 语法检查，内嵌 ICO 与正式文件一致，未发现本机路径或个人账号。未提交重复构建目录、另一入口及两张未引用 JPG。未打开浏览器。

001a124 后正式入口在 WinForms UI 线程设置 pywebview 原生窗口 Icon，随启动页安装导航保护。Vite 相对 favicon 引用同一 ICO，回环服务仅增加 .ico 类型。模拟窗口、导航、回环等 6/6，图标测试 3/3，含模拟哈希路径与过期内容拒绝。缺 node_modules，未运行 Vite 或图形界面。

d0bbe55 后接入 scripts/deliver.ps1 构建后校验。产物 favicon 须与源 ICO 一致，随后才调用 shortcut.ps1。仅创建或刷新 Universe Box.lnk，已有链接须匹配标识、工作目录、参数和 pythonw 目标，替换前复核哈希。隔离 COM 测试覆盖缺图标、首次写入、旧图标恢复、异目标冲突、损坏链接、相邻文件保留，未启动链接。含 Pillow 的 Python 18/18，Node 5/5，PowerShell 四脚本解析通过，System.Drawing.Icon 可读取 32×32。py -3.12 缺 webview、win32api、pythonnet、PIL、watchdog，且无 node_modules，未运行完整交付、真实桌面刷新或 UI。Rust 草稿未改。

2026-12-18 [Takatimi/backend-m1-m2] M1 后端安全收尾与 QA-M1-18 至 32 逐项核验：
- 防御性加固：
  1. `backend/windows.py` 新增 `check_lnk_header`（校验 >=76 字节及 `0x4C`+LinkCLSID 魔数），在 COM 前拦截损坏 `.lnk`；`check_url` 增加控制字符/空白符拦截。
  2. `backend/service.py` 在 `digest()` 中先于 `ntpath.normpath` 去除 `\\?\` / `\\?\UNC\` 前缀；`_load()` 增加 `FILE_ATTRIBUTE_REPARSE_POINT` 与常规文件校验；`_save()` 为 `os.replace` 增加 `PermissionError` 有限重试（4 次，20ms 间隔）以应对 Windows 杀软短暂锁定。
  3. `backend/bridge.py` 与 `backend/__main__.py` 对 `dispatch()` 的 `window.run_js` 及 `pump()` 句柄读取增加异常兜底（失败返回 `False`，不误清 `sync` 标志）；`watch()` 仅调度存在的目录；`backend/ui.py` `bundle()` 增加 `path.is_file()` 校验。
- `QA-M1-18`~`32` 覆盖、失败与阻塞：
  - 离线通过：`QA-M1-21`（白名单 API 仅 3 方法）、`QA-M1-22`（位置参数校验返回 `INVALID_ARGUMENT`）、`QA-M1-23`（信封契约与 `test_error_sanitization` 路径脱敏）、`QA-M1-29`（`digest` 大小写/`\\?\`/`\\?\UNC\`/双桌面隔离）、`QA-M1-30`（`test_lnk_header` 损坏头拦截与 `check_url`/`check_target`）、`QA-M1-31`（真实 `mklink /J` `test_junction`）、`QA-M1-32`（`test_hardening_persistence_and_digest` 含 `& % ^ - (1)` 文件名、AV 锁定重试与源文件零修改）。
  - 模拟/静态覆盖但真机阻塞：`QA-M1-18`~`20`（`host.test.mjs` 5/5 覆盖，缺 `webview`/`pythonnet`/前端构建环境阻塞真机冷启动与 StrictMode 重载）、`QA-M1-24`~`26`（`test_navigation` 与 `test_origin` 离线通过，缺 `webview` 阻塞 WebView2 实测）、`QA-M1-27`~`28`（`test_events` 与静态核对通过，缺 `webview` 阻塞窗口隐藏/失焦与 CPU 实测）；真实 COM `IShellLink` 与 `ShellExecute` 启动因离线限制未测。
- 自测：`python -B -m compileall -q backend tests` 与 `test_bridge.py` (7/7)、`test_service.py` (6/6)、`test_windows.py` (3/3) 全部通过。

2026-12-18 [Takatimi/backend-m1-m2] 新增 M2 契约草案（`docs/CONTRACT.md`）：覆盖多星球（`role`、`parentId`、`order`、`TARGET_PROTECTED`）、卫星自定义（`orbitIndex`/`orbitRadius`/`orbitSpeed`/`planetTheme`）、置顶（`set_pinned` 与稳定排序）、外部引用（`pick_external_items`/`remove_external_item`，禁前端传路径、禁删改原件、禁 UNC/重解析点）与拼音搜索（前端离线过滤为主，可选 `pinyinKeys`），定义兼容 M1 的 DTO/API/事件/原子迁移语义并列出前后端评审问题。

2026-12-18 [Takatimi/backend-m1-m2] 合入 QA 独立回归（`Takatimi/qa-m1 @ b4a986e` / `19ea819`）与 `master @ 5c57e1e` 收尾项：
- `REG-M1-05` [P2] 中文 Windows GBK/ANSI `.url` 快捷方式启动失败（`05e0dca`）：`backend/windows.py` 新增 `_decode_url()`，按 UTF-16 BOM → NUL 字节拒绝 → `utf-8-sig` → `gb18030` → `mbcs` 安全解码，保留 `http`/`https` 白名单与控制字符拦截；`tests/test_windows.py` 新增 GBK 合法 `.url`、UTF-16、GBK 危险协议与 NUL 字节单测（3/3 通过）。
- `RSK-M1-01` [P1] `pump()` 线程异常保护与 `master @ 5c57e1e` 对齐（`097b6c7`）：`backend/__main__.py` 抽出 `pump_once()` 并对 `Handle.ToInt64()`、`win32gui` 及 `trusted()` 全链路加异常兜底，`dispatch` 失败不误清 `sync` 且重武装 `pending`；对齐 `dist/index.html` 启动预检；`tests/test_bridge.py` 新增 `test_pump_resilience`（8/8 通过）。
- `RSK-M1-04` [P2] 单侧桌面目录异常隔离（`287386e`）：`backend/service.py` `Desktop.scan()` 逐根目录捕获 `OSError`/`PermissionError`，单侧（如 `PublicDesktop`）缺失或受限时仍正常返回另一侧，全部失败才向上报错；`_resolve()` 使用 `.get(source)` 防 `KeyError`；`tests/test_service.py` 新增 `test_scan_isolates_single_root_failure`（7/7 通过）。
- `RSK-M1-02`（系统托盘）与 `RSK-M1-03`（无 `TargetPath` UWP `.lnk`）：在 `docs/CONTRACT.md` 明确划归 M2 边界并加入前后端评审问题第 7 项（M1 保持关闭即退出、最小化/失焦/隐藏停动及“无法核验的快捷方式拒绝启动”红线）。
- `requirements.txt` 安装策略（`4df2961`）：将 `--only-binary=:all:` 收敛为 `--only-binary=pywebview,pythonnet,pywin32,Pillow,watchdog,clr-loader,cffi`，保持核心与原生包强制 wheel，同时放行 `pywebview` 的纯 Python sdist 依赖 `proxy_tools`；离线通过 `pip._internal` `PackageFinder` 验证 `format_control` 生效。
- `QA-M1-18`~`32` 逐项覆盖/失败/阻塞核对：
  - `QA-M1-18`/`19`/`20`（`pywebviewready` 时序/missed-event/重载）：前端单测覆盖（`host.test.mjs`），真机冷启动与 StrictMode 重载受离线缺 `pywebview`/`pythonnet` 阻塞。
  - `QA-M1-21`/`22`/`23`（`js_api` 白名单/位置参数/信封与脱敏）：离线通过（`test_bridge.py` + QA `test_m1_security_and_bridge.py`）。
  - `QA-M1-24`/`25`/`26`（拖入导航/弹窗/非本源隔离）：回环与导航钩子单测离线通过，真机 WebView2 运行态受缺 `pywebview`/`pythonnet` 阻塞。
  - `QA-M1-27`/`28`（隐藏停动与双源联动）：`test_events` 与 `test_pump_resilience` 离线通过，真机窗口态与 CPU 占用受缺依赖阻塞；系统托盘划归 M2。
  - `QA-M1-29`（双桌面同名隔离与 `digest` 规范化）：离线通过（`test_names_cache` + `test_hardening_persistence_and_digest`）。
  - `QA-M1-30`（损坏/失效 `.lnk` 与 `.url` 校验，含 GBK `.url`）：离线通过（`test_windows.py`），真实 COM `IShellLink` 运行态未测。
  - `QA-M1-31`（NTFS Junction 拦截与 TOCTOU）：真实 `mklink /J` 临时目录离线通过（`test_junction`）。
  - `QA-M1-32`（启动注入拦截、特殊字符文件名与原子持久化源文件零修改）：离线通过（`test_assign` + `test_launch` + `test_hardening_persistence_and_digest`），真实 `ShellExecute` 与 `watchdog` 端到端未测。

2026-12-18 [master] M1 验收签收与首个本地回退点：
- 已按序完成前端多轨道交付（`6b77c1e`）、`.gitignore` `.venv/` 忽略（`dbdba45`）、`.venv`/`dist` 启动与交付脚本适配（`5c57e1e`）、QA 回归接入（`c0ad96f`）、后端 M1 安全加固与 M2 契约草案（`4f9696c`）、前端 4 项 QA 缺陷修复与预览同步（`5d184c0` / `6c1bfbc`）及 QA 最终独立复测签收（`9b2e818` ← `c98b16a`）无冲突合入。
- 项目内隔离依赖（`.venv` Python 3.12.8：`pywebview 6.2.1`、`pythonnet 3.2.1`、`pywin32 312`、`pillow 13.0.0`、`watchdog 7.1.1`；本地 `node_modules` Vite `6.4.6`）下完成全量自动与无侵入实机验收：`tsc --noEmit` 通过、`backend.ui.verify_build` 通过、前端 Node 26/26、后端核心 Python 24/24、独立 QA 回归 21/21（合计 71/71 全绿），双桌面只读扫描 61 项与透明图标提取、GBK `.url`、隔离 `watchdog` 50 文件防抖及回环 CSP/门禁均通过。
- 本地首个回退快照：在最终全绿 `master` HEAD 创建本地附注标签 `m1-snapshot-1`（不推送），并按 `docs/ROLLBACK_GUIDE.md` 执行 `.\scripts\rotate-rollback.ps1 -Accepted` 落盘首份 `.rollback` ZIP 与 SHA-256 归档；用户真实桌面既有预览版 `Universe Box.lnk` 保持未改动，待用户授权后切换并开展 `AC-M1-14` 双击目视验收。
