# M1 Python 桥接契约 · 2026-12-18

先注册 window 事件，等 pywebviewready 或确认 window.pywebview.api 已就绪。用位置参数调用，捕获桥接异常。

```ts
type Target = { id: string; name: string }
type DesktopItem = {
  id: string
  name: string
  source: "user" | "public"
  kind: "file" | "folder" | "shortcut"
  iconUrl: string | null
  targetId: string | null
}
type Workspace = { items: DesktopItem[]; targets: Target[] }
type AppError = {
  code: "NOT_READY" | "INVALID_ARGUMENT" | "ITEM_NOT_FOUND" | "TARGET_NOT_FOUND" | "ACCESS_DENIED" | "IO_ERROR" | "LAUNCH_FAILED" | "INTERNAL"
  message: string
}
type DesktopChanged = null
type WindowVisibilityChanged = { visible: boolean }
type Result<T> = {ok:true,data:T} | {ok:false,error:AppError}
type Api = {
  get_workspace(): Promise<Result<Workspace>>
  assign_item(itemId:string, targetId:string|null): Promise<Result<Workspace>>
  launch_item(itemId:string): Promise<Result<null>>
}
```

所有 get_workspace 与 assign_item 共用前端串行队列，卸载丢弃旧响应并移除监听。后端串行执行。首次成功取快照前写入和启动返回 NOT_READY，桥接未就绪时等待就绪再取快照，不自动重放启动或写入。错误使用固定消息，不返回系统路径。
window CustomEvent.detail 传递 desktop-changed（null，目录变动防抖或归类成功后重新取快照）及 window-visibility-changed（{visible:boolean}）。初始按隐藏暂停，后端在首次快照后同步，隐藏、最小化或失焦均为 false。

* 仅枚举 Windows 已知文件夹 Desktop 和 PublicDesktop 的直接子项，忽略隐藏、系统项，不递归或跟随链接扫描。name 为显示名。同名不同来源独立保留。首次登记沿用来源与规范化绝对路径 UTF-16LE 的 SHA-256 十六进制摘要。已有身份记录时，同一来源内可唯一辨认的改名保留 ID，旧路径被另一个对象占用时为新对象分配独立 ID。详见 [增量扫描与验证](INCREMENTAL_SCAN.md)。目标 ID 持久化，名称变更不影响 ID。
* iconUrl 为 Windows Shell 提取真实图标的 data:image/png;base64,...，缓存由后端管理，失败返回 null。前端不拼路径，不用模拟图标冒充真实图标。
* 拖放仅提交两个 ID，null 清除归属。后端校验索引与目标，串行原子写入应用数据目录 assignments.json，成功再发布快照与事件，重复写同一归属幂等。失败保留旧状态，前端回滚。绝不移动、复制、删除桌面原件。
* 启动只接受当前索引 ID，重新验证来源和条目存在，调用 Windows Shell 打开原项（含 .lnk 和 .url），不接受路径、命令或参数。成功仅表示系统已接收。
首次默认 targets 顺序为 main 主星球、work 办公、tools 工具、media 影音、files 文件。后四个为卫星。未归类为 null，不覆盖已有归类。

ID 取 source + NUL + 绝对路径，路径去除 Windows 扩展前缀，ntpath.normpath 和 normcase，不解析链接。整体 UTF-16LE SHA-256 小写 hex。name 保留扩展名，仅 .lnk 与 .url 是快捷方式。排除重解析点，启动前复核父目录、属性、ID 和文件身份。失效的普通本地链接返回 LAUNCH_FAILED，无法核验的快捷方式拒绝启动。Shell 返回的通用图标可用，缓存按 ID 和文件元数据隔离。
归类存于 %LOCALAPPDATA%\Universe Box\assignments.json，损坏时返回 IO_ERROR 并保留原件。M1 固定目标、窗口关闭直接退出（最小化/失焦/隐藏即停动），系统托盘（Tray）隐藏唤醒、UWP/AUMID 无路径快捷方式支持、外部拖入及目标 CRUD 属 M2，禁止默认文件拖入导航。

---

# M2 Python 桥接契约（定稿）· 2026-12-18

> **向后兼容原则**：完全向后兼容 M1 的 `pywebview.api` 位置参数调用、统一信封 `{ ok: true, data } | { ok: false, error: { code, message } }`、`pywebviewready` 握手门控、`CustomEvent` 派发与安全红线。所有 M2 新增字段均为可选或具备 M1 兼容默认值；M1 消费者仅读取原有字段仍可正常工作。

## 1. 数据模型（DTO）

```ts
type TargetRole = "main" | "satellite"

type PlanetTheme = "terran" | "ice" | "gas" | "dusk" | "desert" | "ringed"

type Target = {
  id: string
  name: string
  // M2 扩展字段（缺省时按 M1 语义：id === "main" 为 main 且 parentId = null，其余为 satellite 且 parentId = "main"）
  role?: TargetRole
  parentId?: string | null       // 树形模型：main 星球恒为 null；satellite 恒指向存在的 main 星球 id
  order?: number                 // 同 parentId 层级内的排序权重（非负整数，0 起连续）
  pinned?: boolean               // 星球置顶标志，默认 false
  orbitIndex?: number            // 用户自定义离散轨道序号（整数 0..15；缺省由前端按 id 确定性派生，前端按可用轨道数钳制）
  orbitRadius?: number           // 相对基础轨道半径的倍率（有限正数 0.5..2.0，默认 1.0；前端按视口与星体安全边界钳制）
  orbitSpeed?: number            // 相对基础公转速度的倍率（有限正数 0.25..4.0，默认 1.0，值越大越快；前端按 basePeriod / orbitSpeed 钳制）
  planetTheme?: PlanetTheme | string // 前端视觉主题标识（1..32 字符，[a-zA-Z0-9_-]；前端白名单渲染，未知值回退默认主题）
}

type DesktopItemCategory = "app" | "file" | "folder" | "other"

type DesktopItem = {
  id: string
  name: string
  source: "user" | "public" | "external"
  kind: "file" | "folder" | "shortcut"
  iconUrl: string | null
  targetId: string | null
  // M2 扩展字段
  pinned?: boolean               // 项目置顶标志，默认 false
  pinOrder?: number              // 置顶顺序（非负整数，越小越靠前）
  missing?: boolean              // 外部原件失联或 .lnk 目标失联/无效时为 true，保留条目不自动删除
  pinyinKeys?: string[]          // 可选：后端兼容透传的拼音检索键（离线拼音检索以前端为主）
  // M2 返工扩展（schemaVersion 保持 2，无路径泄露，向后兼容）：
  category?: DesktopItemCategory // 四类筛选依据：app(.exe软件) | file(普通文件/.url/非.exe快捷方式) | folder(目录及目录快捷方式) | other(非.exe合法UWP应用)
  targetExt?: string | null      // 解析 .lnk 后的真实目标小写带点后缀（如 ".exe"、".pdf"、".docx"）；目录/UWP/无后缀/损坏/UNC 为 null
}

type Workspace = {
  items: DesktopItem[]
  targets: Target[]
  schemaVersion?: 1 | 2          // M2 后端固定返回 2
}

type M2ErrorCode =
  | AppError["code"]
  | "TARGET_LIMIT_EXCEEDED"
  | "TARGET_PROTECTED"
  | "DUPLICATE_ITEM"
  | "UNSUPPORTED_FILE"

type TargetPatch = {
  name?: string
  parentId?: string | null
  order?: number
  orbitIndex?: number | null
  orbitRadius?: number | null
  orbitSpeed?: number | null
  planetTheme?: string | null
}
```

### 1.1 多主星球树形模型与默认目标

* 采用**多主星球树形模型**：
  * `role: "main"` 的主星球恒满足 `parentId === null`。
  * `role: "satellite"` 的卫星星球恒满足 `parentId` 指向一个存在的 `role: "main"` 目标，不允许两级以上嵌套。
* 默认初始目标（与 M1 顺序一致）：
  * `main`（主星球，`role: "main"`, `parentId: null`, `order: 0`）
  * `work`（办公，`role: "satellite"`, `parentId: "main"`, `order: 0`）
  * `tools`（工具，`role: "satellite"`, `parentId: "main"`, `order: 1`）
  * `media`（影音，`role: "satellite"`, `parentId: "main"`, `order: 2`）
  * `files`（文件，`role: "satellite"`, `parentId: "main"`, `order: 3`）
* 目标总数上限：`MAX_TARGETS = 64`，超出返回 `TARGET_LIMIT_EXCEEDED`。
* `orbitIndex`、`orbitRadius`、`orbitSpeed`、`planetTheme` 由后端持久化在 `Target` 中；在 `update_target` patch 中传 `null` 表示清除自定义值，回退前端默认派生行为。

### 1.2 `orbitRadius` 与 `orbitSpeed` 语义约定

* `orbitRadius`：**相对倍率**（无量纲有限正数，范围 `[0.5, 2.0]`，缺省/清除等效 `1.0`）。前端将该倍率乘以轨道基础半径 `radiusCqw`，并按当前视口与恒星/容器安全边距钳制到合法区间，确保任何视口下不与恒星重叠、不溢出舞台。
* `orbitSpeed`：**公转速度倍率**（无量纲有限正数，范围 `[0.25, 4.0]`，缺省/清除等效 `1.0`）。数值越大公转越快，前端按 `effectivePeriodSec = basePeriodSec / orbitSpeed` 计算并做安全范围钳制。

## 2. `pywebview.api` 扩展接口

保留 M1 `get_workspace()`、`assign_item(itemId, targetId)`、`launch_item(itemId)` 签名与行为不变；所有新增接口均采用**位置参数**、`trusted()` 门控、严格参数数量与类型校验、以及固定脱敏错误文案（绝不暴露本机路径或堆栈）：

```ts
type PickMode = "file" | "folder"

type ApiM2 = Api & {
  // 多星球与卫星自定义
  create_target(name: string, role: TargetRole, parentId?: string | null): Promise<Result<Workspace>>
  update_target(targetId: string, patch: TargetPatch): Promise<Result<Workspace>>
  delete_target(targetId: string, reassignToTargetId: string | null): Promise<Result<Workspace>>
  reorder_targets(orderedIds: string[]): Promise<Result<Workspace>>

  // 置顶（星球或项目）
  set_pinned(kind: "item" | "target", id: string, pinned: boolean): Promise<Result<Workspace>>

  // 外部引用（原生选择器与可信 OS 原生拖放；严禁前端传入本地路径或文件名）
  pick_external_items(targetId: string | null, mode?: PickMode): Promise<Result<Workspace>>
  commit_external_drop(nonce: string, targetId: string | null): Promise<Result<Workspace>>
  remove_external_item(itemId: string): Promise<Result<Workspace>>
}
```

### 2.1 目标树校验规则

* `create_target(name, role, parentId?)`：
  * `name` 去首尾空白后长度 `1..24`，禁止控制字符（`ord < 32` 或 `127`）。
  * `role === "main"` 时，`parentId` 必须省略或为 `null`，否则返回 `INVALID_ARGUMENT`。
  * `role === "satellite"` 时，`parentId` 若省略或为 `null` 默认挂到当前第一个 `main` 目标；若指定非空字符串则必须指向已存在的 `role === "main"` 目标（不存在返回 `TARGET_NOT_FOUND`，指向非 `main` 返回 `INVALID_ARGUMENT`）。
  * 目标数量达到上限返回 `TARGET_LIMIT_EXCEEDED`。
* `update_target(targetId, patch)`：
  * `patch` 必须为非空 dict 且仅含白名单键 `name | parentId | order | orbitIndex | orbitRadius | orbitSpeed | planetTheme`，出现未知键或类型越界返回 `INVALID_ARGUMENT`。
  * **严禁自引用**：`parentId === targetId` 返回 `INVALID_ARGUMENT`。
  * **严禁成环**：沿 `parentId` 链向上检测，任何环路引用返回 `INVALID_ARGUMENT`。
  * **严禁指向非 `main` 目标**：
    * `role === "main"` 的目标不允许设置非 `null` 的 `parentId`（返回 `INVALID_ARGUMENT`）。
    * `role === "satellite"` 的目标若修改 `parentId`，新 `parentId` 必须为非空字符串且指向已存在的 `role === "main"` 目标（目标不存在返回 `TARGET_NOT_FOUND`，目标不是 `main` 返回 `INVALID_ARGUMENT`）。
  * `order` 为非负整数；`orbitIndex` 为 `0..15` 整数或 `null`；`orbitRadius` 为 `[0.5, 2.0]` 有限数（拒绝 `bool`/`NaN`/`Inf`）或 `null`；`orbitSpeed` 为 `[0.25, 4.0]` 有限数或 `null`；`planetTheme` 为 `1..32` 字符 `[a-zA-Z0-9_-]` 或 `null`。
* `delete_target(targetId, reassignToTargetId)`：
  * 目标不存在返回 `TARGET_NOT_FOUND`；若为最后一个 `role === "main"` 目标，禁止删除并返回 `TARGET_PROTECTED`。
  * `reassignToTargetId` 非 `null` 时必须为已存在且不等于 `targetId` 的目标（等于 `targetId` 返回 `INVALID_ARGUMENT`，不存在返回 `TARGET_NOT_FOUND`）。
  * 原归属到 `targetId` 的条目全部重分配至 `reassignToTargetId`（为 `null` 则回到未归类）。
  * 若被删目标为 `main` 且其下存在卫星，则其下卫星自动重挂至 `reassignToTargetId`（当其为 `main` 时）或剩余的第一个 `main` 目标，保证树结构无孤立卫星。
* `reorder_targets(orderedIds)`：
  * **同 `parentId` 层级内排序**：`orderedIds` 必须为非空字符串数组，不允许重复 ID。
  * 所有 ID 均须存在（否则返回 `TARGET_NOT_FOUND`），且必须拥有**相同的 `parentId`**（跨主星球混排或主星与卫星混排返回 `INVALID_ARGUMENT`）。
  * 同层级内按 `orderedIds` 顺序重排 `order`（`0, 1, 2, ...`），若该层级存在未列出的同级节点则保持其原有相对顺序顺延其后；其他层级 `order` 不受影响。

### 2.2 置顶与稳定排序

* `set_pinned(kind, id, pinned)`：
  * `kind` 仅允许 `"item"` 或 `"target"`，`pinned` 必须为 `bool`。
  * `kind === "item"`：须先完成首次 `get_workspace`（否则 `NOT_READY`），`id` 须为合法且当前存在于索引或外部引用中的条目（否则 `INVALID_ARGUMENT` / `ITEM_NOT_FOUND`）；置顶时分配递增 `pinOrder`，取消置顶清除 `pinned`/`pinOrder`（幂等）。
  * `kind === "target"`：`id` 须为存在的目标（否则 `TARGET_NOT_FOUND`），更新 `pinned` 标志（幂等）。
* **稳定排序规则**：
  * 条目列表按 `pinned desc`、`pinOrder asc`、`name.casefold()`、`source`、`id` 稳定排序。
  * 目标列表按层级组织：主星球按 `pinned desc`、`order asc`、`id` 排序，各主星球下的卫星按 `pinned desc`、`order asc`、`id` 排序。

### 2.3 外部引用基线（`pick_external_items`、可信原生拖放与失联保留）

* **选择入口**：提供原生文件/文件夹选择器 `pick_external_items(targetId, mode?)`（`mode` 可选 `"file"` 或 `"folder"`，缺省 `"file"`）及**单事件原子可信 OS 原生拖放** `ub-external-drop` + `commit_external_drop(nonce, targetId)`。严禁前端通过任何桥接参数传入本地路径、文件名或 URL；所有路径仅由宿主从原生 `webview.FileDialog` 或 WebView2 `CoreWebView2.WebMessageReceived` 的 `AdditionalObjects`（真类型 `CoreWebView2File` / `CoreWebView2FileSystemHandle`）获取。
* **可信原生拖放协议（单事件原子 `ub-external-drop` 精确绑定，旧双消息协议已停用拒写）**：
  * 宿主启用 `AllowExternalDrop = True`，同时保留三层防跳转/防注入红线：`restrict_navigation`（`NavigationStarting`、`FrameNavigationStarting`、`NewWindowRequested`、`AreDefaultContextMenusEnabled=False`）、`ALLOW_FILE_URLS=False`/`ALLOW_DOWNLOADS=False`/`OPEN_EXTERNAL_LINKS_IN_BROWSER=False`，以及双阶段 `DOM_GUARD_SCRIPT`（捕获阶段强拦纯 `text/uri-list` 链接拖入与 `a[href]` 点击；冒泡兜底对未被目标处理的 `Files` 拖放执行 `preventDefault()` 并在 `dragover` 设 `dropEffect='none'`）。
  * 仅在命中合法目标（主星/卫星/待整理区）的 `onDrop` 内同步按序执行：生成一次性 `nonce`（`[A-Za-z0-9_-]{8,128}`）→ `chrome.webview.postMessageWithAdditionalObjects({ type: 'ub-external-drop', nonce, targetId }, Array.from(e.dataTransfer.files))` → `await commit_external_drop(nonce, targetId)`。空白处松手或 `Esc` 取消绝不调用，后端零落盘。
  * 宿主在 WinForms UI 线程 `WebMessageReceived` 实施**非阻塞就绪门控与来源校对**：在 `window.events.loaded` 完成（`loaded_ready.is_set()`）前一律立即拒收并返回，**严禁在 UI 线程调用会阻塞等待 `window.events.loaded` 的 `window.get_current_url()`**；就绪后优先直接校对非阻塞属性 `str(args.Source) == url` 与非阻塞 `browser.url == url`。
  * **完整 `nonce` 防重放**：`PendingDropStore` 维护有界 `consumed_nonces`（`OrderedDict`，上限 `1024`，FIFO 淘汰，不按短 TTL 过期）。任何 `nonce` 一旦被消费、过期、目标不匹配、缺件提交或已存在未消费批次，后续再次 `bind_direct(same_nonce, ...)` 或 `commit(same_nonce)` 一律拒绝，绝不覆写或二次写入。
  * **唯一启用协议（单事件原子 `ub-external-drop`）**：宿主在 `pywebview 6.2.1` 下通过解绑并包装 `WebView2.WebMessageReceived`（原 `EdgeChrome.on_script_notify`）拦截单事件对象 `{"type": "ub-external-drop", "nonce": ..., "targetId": ...}` 及其同事件 `AdditionalObjects`（经 `CoreWebView2File` / `CoreWebView2FileSystemHandle` 过滤），直接执行 `bind_direct(nonce, targetId, paths)` 且不透传至 `on_script_notify`（零异常日志、零新依赖、彻底消灭 `pending_arm` 与时间窗口猜测；迟到 `ub-external-drop(A)` 无论迟到多久均因 `consumed_nonces` 拒收且绝不串入 `B`，失败后 `0s` 恢复）。
  * **旧版双消息协议已停用拒写（杜绝新旧协议混用）**：
    * 宿主 `WebMessageReceived` 收到旧版 `'"FilesDropped"'` 消息时直接拦截丢弃，绝不绑定任何路径，也不透传至 `pywebview`（保持零异常日志）；
    * `arm_external_drop` 已从 `pywebview.api` 对外桥接表面移除（仅暴露 `commit_external_drop` 及现有 M1/M2 方法，精确白名单共 11 个方法）；内部 `PendingDropStore.arm()` 与 `PendingDropStore.bind_files()` 固定返回 `False` 且不修改内部状态；
    * `commit_external_drop(nonce, targetId)` 仅接受由单事件 `ub-external-drop`（`bind_direct`）原子写入的批次（`direct=True`），并按精确 `nonce` 单次弹出消费（绝不使用纯 FIFO `popleft`），强校验未过期、未作废、`batch.target_id === targetId` 且路径非空；未匹配或空批次立即记入 `consumed_nonces` 并返回 `UNSUPPORTED_FILE`。
* **安全校验与去重**：对选取或拖入的每一项执行同等安全校验：
  * 仅限本地盘符绝对路径（`C:\...`），拒绝 UNC（`\\server\share`）、相对路径、控制字符路径。
  * 拒绝重解析点（Symlink / NTFS Junction / Mount Point），拒绝不存在的路径，绝不打开/复制/移动/删除磁盘原件。
  * **桌面直属项拖入去重**：若拖入路径的规范化父目录为当前用户桌面或公共桌面且通过 `identity()` 校验，则**直接复用已有桌面项 ID** 更新其 `assignments` 归属，绝不重复创建 `external` 项；已归属同一目标则计重复。
  * **非桌面外部项去重**：标识计算沿用 `sha256_utf16le("external\0" + normcase(normpath(strip_extended_prefix(path))))`。`pick_external_items` 对已存在外部项计重复；`commit_external_drop` 若拖到**不同** `targetId` 则直接迁移该已有外部引用归属（不重复建项），拖到同一 `targetId` 计重复；单次操作全部重复返回 `DUPLICATE_ITEM`，部分有效则保留有效项并跳过无效/重复项，全部无效返回 `UNSUPPORTED_FILE`；取消对话框返回最新 `Workspace`。
* **四类筛选与 `.lnk` 目标解析（`category` 与 `targetExt`）**：
  * 前端四类筛选顺序固定为：**全部 (`all`) / 软件 (`app`) / 文件 (`file`) / 文件夹 (`folder`)**；「文件」支持按小写后缀筛选（`.*` 表示全部 `category === "file"` 项含无后缀，以及 `.txt`/`.pdf`/`.doc`/`.docs`/`.docx` 与自定义扩展名，忽略大小写）。
  * 后端扫描期以只读 `STGM_READ` 方式解析 1 跳 `.lnk`（绝不调 `IShellLink.Resolve()`、绝不对 UNC 路径执行 `stat`/`exists`），按 `(id, stamp)` 缓存结果，不暴露任何目标路径，仅输出：
    * `category: "app"`（`targetExt: ".exe"`）：仅限真实目标后缀为 `.exe` 的普通文件及指向 `.exe` 的 `.lnk`（含失联 `.exe` `.lnk`）。
    * `category: "other"`（`targetExt: null`）：无 `.exe` 路径的合法 UWP/Store AUMID 快捷方式，在「全部」展示并可启动，不归入「软件」或「文件」。
    * `category: "folder"`（`targetExt: null`）：普通目录及指向目录的 `.lnk`（含目标已删但带 `FILE_ATTRIBUTE_DIRECTORY` 属性位的目录 `.lnk`）。
    * `category: "file"`（`targetExt` 为真实目标小写带点后缀长度 `2..32`，无后缀/损坏/UNC 为 `null`）：其余所有普通文件、`.url`、指向非 `.exe` 文件的 `.lnk`（含链式 `.lnk`）、损坏或 UNC `.lnk`。
* **失联保留策略**：
  * 外部引用磁盘原件失联（被外部移动、重命名、删除或替换为重解析点）时，`get_workspace` **保留该条目不自动删除**，标记 `missing: true`、`iconUrl: null`，保留其 `name`、`kind`、`category`、`targetExt`、`targetId`、`pinned` 信息，供前端灰显展示并提示手动移除；桌面或外部 `.lnk` 指向目标失联、损坏或为 UNC 时同样标记 `missing: true`。
  * 对外部失联引用调用 `launch_item` 返回 `ITEM_NOT_FOUND`（桌面损坏/失联 `.lnk` 返回 `LAUNCH_FAILED`），但允许对其调用 `assign_item`、`set_pinned` 与（仅 `external`）`remove_external_item`。
  * `remove_external_item(itemId)` 仅从 `workspace.json` 移除外部引用记录及其归属/置顶，**绝不移动、复制或删除磁盘原件**；对非 `external` 条目调用返回 `INVALID_ARGUMENT` 或 `ITEM_NOT_FOUND`。

### 2.4 离线拼音检索

* 离线拼音检索以前端对当前 `Workspace.items` 与 `Workspace.targets` 的纯离线即时过滤为主（零跨桥 IPC 抖动，支持原名、拼音全拼、拼音首字母）。
* 后端在 DTO 中兼容保留可选 `pinyinKeys?: string[]` 字段（未启用后端词库时省略或按需透传），不要求前端强依赖该字段。

## 3. 事件语义

沿用 M1 `window` `CustomEvent`：
* `desktop-changed`：载荷保持 `null`，在桌面目录防抖变动或任意写操作（`assign_item`、`create_target`、`update_target`、`delete_target`、`reorder_targets`、`set_pinned`、`pick_external_items`、`commit_external_drop`、`remove_external_item`）成功后派发。
* `window-visibility-changed`：载荷 `{ visible: boolean }` 不变；窗口隐藏、最小化、失焦或收纳至系统托盘时均为 `false`，恢复前台可见时为 `true`。

## 4. 单一 `workspace.json` 原子持久化与 M1 自动迁移

* **持久化文件**：统一使用 `%LOCALAPPDATA%\Universe Box\workspace.json`（`schemaVersion: 2`），单一文件原子保存 `targets`、`assignments`、`pinnedItems`、`externalItems`，确保跨实体状态严格一致。
* **原子写入**：每次写入前校验目标文件与父目录非重解析点；采用“同目录临时文件 → `flush` + `os.fsync` → `os.replace`（含 Windows 杀软短暂锁定 `PermissionError` 有限重试）”。
* **M1 `assignments.json` 兼容迁移与备份保护**：
  * 当 `workspace.json` 不存在且旧版 `assignments.json` 存在时，后端自动读取并校验 `assignments.json`（同样校验非重解析点与合法 JSON），将全部有效归属迁移写入 `workspace.json`，并**原样保留 `assignments.json` 作为备份**（绝不删除或覆盖旧版 `assignments.json`）。
  * 若 `workspace.json` 或待迁移的 `assignments.json` 损坏、非常规文件或为重解析点，一律返回 `IO_ERROR` 并**完整保留磁盘原文件**供排障。

## 5. 系统托盘与 UWP 快捷方式约定范围

* **系统托盘（Tray）**：
  * 在宿主窗口层（WinForms UI 线程）提供可选系统托盘能力（使用项目内置 `assets/icons/universe-box.ico`，无额外联网依赖）：支持关闭/最小化隐藏至托盘、左键双击或托盘菜单“显示主窗口”唤醒前台、托盘菜单“退出”彻底退出并清理托盘图标与监听线程。
  * 隐藏至托盘期间，窗口不可见，`window-visibility-changed` 同步派发 `{ visible: false }`，确保前端轨道动画暂停且 CPU 趋近 0%。
  * 托盘功能不暴露任何额外 `pywebview.api` 方法，保持桥接攻击面最小化。
* **UWP / Microsoft Store 快捷方式**：
  * UWP 应用仍作为标准 `DesktopItem`（`source: "user" | "public"`，`kind: "shortcut"`）纳入扫描、归类、置顶与启动，不引入额外 DTO 类型或专用启动接口。
  * 启动校验延续安全红线：
    * 常规 `.lnk` 仍强制校验 76 字节头 + `LNK_MAGIC` + 本地盘符绝对路径 `TargetPath` 且目标存在。
    * 当合法 `.lnk` 无传统 `TargetPath` 时，仅当能从 Shell 属性提取到合法的 `AppUserModelID`（严格白名单格式 `PackageFamilyName!AppId` 或合规 AUMID 字符集，禁止路径穿越、引号、空白、控制字符、协议前缀及命令元字符）时方视为有效 UWP 快捷方式并允许交由 Windows Shell 打开原 `.lnk`；任何无 `TargetPath` 且无合法 AUMID 的快捷方式一律拒绝启动并返回 `LAUNCH_FAILED`。


## 6. 设置桥接

`get_settings()`、`save_appearance(appearance)`、`reset_appearance()`、`set_autostart(enabled)` 均沿用受信任页面检查和项目的 `Result<Settings>` 响应封装。写操作失败后，前端重新调用 `get_settings()` 核对实际状态，不重放写操作。

```ts
type Appearance = {
  theme: "deep_space" | "aurora" | "nebula" | "amber"
  accent: string | null
  stardust_density: number
  soft_motion: boolean
}
type Settings = {
  appearance: Appearance
  autostart: { enabled: boolean; supported: boolean; conflict: boolean; error: string | null }
}
```

外观必须提交全部四个字段。强调色为 `#RRGGBB` 或跟随主题的 `null`，星尘密度为 0 至 100 的整数，动效开关只接受布尔值。默认值依次为 `deep_space`、`null`、`50`、`true`。预览只在页面生效。保存和重置仅原子写入应用数据目录的 `appearance.json`。缺失或损坏时读取默认值，读取过程不修复文件。

自启状态来自当前用户启动目录的 `Universe Box.lnk` 和 Windows 启动批准状态。只有用户明确切换布尔开关才创建、刷新或删除受管链接，不写系统批准记录。其他同名项目原样保留。自启和桌面入口使用相同的应用标识、工作目录和用户数据目录。同一登录会话内再次启动会通知已有实例显示窗口。

---

## 7. 轻量自动归类规则桥接（功能 6 · 目标版本 0.4.3）

> **向后兼容与零写入不变量**：`workspace.json`（`schemaVersion: 2`）与既有 5 份独立配置文件（`appearance.json`、`hotkey.json`、`launch_profiles.json`、`item_meta.json`、`usage_stats.json`）保持 100% 向后兼容。规则配置独立存储于 `%LOCALAPPDATA%\Universe Box\auto_rules.json`（`version: 1`），采用同目录临时文件 + `fsync` + `os.replace` 原子写盘；文件缺失时只读返回默认空配置且零写盘，文件损坏或为重解析点时安全降级为默认空配置且不修改/删除原损坏文件字节。

```ts
type AutoClassifyMatchMode = "any" | "all"

type AutoClassifyRule = {
  id: string                 // 唯一稳定 ID，1..64 字符 [a-zA-Z0-9_-]；提交缺省时由后端自动生成
  name: string               // 去首尾空白后 1..48 字符，禁止控制字符
  enabled: boolean           // 默认 true
  targetId: string           // 目标星球/卫星 ID；保存时校验存在，运行时目标若已被删则安全跳过
  extensions: string[]       // 统一转小写并补前导 .，去重保序，匹配 ^\.[a-z0-9]{1,16}$，每条最多 32 项
  keywords: string[]         // 去首尾空白、不区分大小写去重保序，每项 1..48 字符，每条最多 32 项
  matchMode: AutoClassifyMatchMode // 默认 "any"；extensions 与 keywords 至少一项非空
}

type AutoRulesConfig = {
  version: 1
  autoApplyOnNew: boolean    // 工作区级开关，默认 false
  rules: AutoClassifyRule[]  // 上限 MAX_AUTO_RULES = 64，按数组顺序决定优先级
  maxRules: 64
}

type AutoClassifySuggestion = {
  itemId: string
  ruleId: string
  ruleName: string
  targetId: string
  matchedBy: "extension" | "keyword" | "both"
  matchedValue: string
}

type AutoClassifyPreview = {
  suggestions: AutoClassifySuggestion[]
  totalUnassigned: number    // 参与规则评估的未归类且非失联条目总数
  matchedCount: number
}

type SaveAutoRulesResult = {
  config: AutoRulesConfig
  suggestions: AutoClassifySuggestion[]
  totalUnassigned: number
  matchedCount: number
}

type ApplyAutoClassifyResult = {
  appliedCount: number
  appliedIds: string[]
  skippedIds: string[]
  snapshot: Workspace
}

type ApiAutoRules = {
  get_auto_rules(): Promise<Result<AutoRulesConfig>>
  save_auto_rules(payload: { autoApplyOnNew?: boolean; rules: AutoClassifyRule[] }): Promise<Result<SaveAutoRulesResult>>
  preview_auto_classify(payload?: { rules?: AutoClassifyRule[] }): Promise<Result<AutoClassifyPreview>>
  apply_auto_classify(payload?: { itemIds?: string[]; ruleId?: string }): Promise<Result<ApplyAutoClassifyResult>>
}
```

### 7.1 匹配语义、非破坏性原则与 `autoApplyOnNew`

* **评估范围**：仅评估未归类（`targetId === null`）且非失联（`missing !== true`）的条目，绝不覆盖用户已手动归类的条目；目录条目（`kind === "folder"`）不参与扩展名匹配。
* **扩展名与关键词匹配**：
  * 扩展名匹配针对非目录条目的有效目标后缀（`targetExt`）与文件名后缀（小写带点，如 `.pdf`、`.exe`、`.lnk`）。
  * 关键词按不区分大小写子串匹配条目 `name`/文件名及 `item_meta.json` 中的别名 `alias`。
  * `matchMode === "any"`：扩展名条件或关键词条件任一满足即命中；若两者均命中，`matchedBy` 为 `"both"`。
  * `matchMode === "all"`：所有已填（非空）条件须全部满足——若同时配置了非空 `extensions` 与 `keywords`，则须同时命中扩展名与关键词（`matchedBy: "both"`）；若仅配置其中一项，则须满足该已填条件。
* **优先级确定性**：按 `rules` 数组顺序评估，首条命中的启用规则（且其 `targetId` 当前仍存在于工作区目标中）胜出。
* **全量校验与单次原子写盘**：
  * `save_auto_rules(payload)` 对整批规则执行上限、字段、ID 唯一性、条件非空及目标存在性全量校验；任意非法项导致整批拒绝且零写盘。
  * `preview_auto_classify(payload?)` 纯只读零写盘、零额外全量磁盘扫描，支持传入未保存草稿 `rules` 实时预览。
  * `apply_auto_classify(payload?)` 在同一把 `Desktop.lock` 内二次校验条目仍为未归类非失联且目标有效，至多执行 1 次 `workspace.json` 原子写盘（0 变更则 0 写盘且不派发 `desktop-changed`）。
* **`autoApplyOnNew` 约束**：
  * 默认 `false`：关闭时启动与目录扫描绝不自动归类或写盘。
  * 开启（`true`）时：仅对新出现且无手动归类/取消归类记录的未归类非失联桌面条目（`source` 为 `"user"` 或 `"public"`）自动应用首条命中启用规则，绝不将既有未归类条目或用户手动移回待整理区的条目自动拉回星球。

---

## 8. 配置本地导入 / 导出桥接（功能 7 · 目标版本 0.4.4）

> **纯本地 JSON 备份与零破坏原则**：提供 3 个桥接方法（`export_config`、`pick_import_config`、`import_config`），统一沿用受信任页面门控、`{ ok, data | error }` 信封与原生文件对话框抽象。仅备份/还原用户配置文件（星系与归类/置顶/外部引用、外观、快捷键、启动方案、条目别名备注、自动归类规则与可选使用统计），**严禁导出扫描缓存 `cache/desktop-v1.json`**，严禁向桌面写入任何备份文件，严禁在导入时篡改系统开机自启（`launchOnLogin`）。

### 8.1 备份文件格式（`UniverseBoxBackupV1`）

```ts
type ConfigBackupSection =
  | "workspace"
  | "appearance"
  | "hotkey"
  | "launchProfiles"
  | "itemMeta"
  | "autoRules"
  | "usageStats"

type UniverseBoxBackupV1 = {
  format: "universe-box-backup"
  backupVersion: 1
  appVersion: string
  exportedAt: string // ISO-8601 UTC 时间戳，如 "2027-01-02T07:30:00Z"
  sections: {
    workspace?: {
      schemaVersion: 1 | 2
      targets: Target[]
      assignments: Record<string, string>
      pinnedItems: Record<string, number>
      nextPinOrder: number
      externalItems: Record<string, {
        path: string
        name: string
        kind: "file" | "folder" | "shortcut"
        category?: DesktopItemCategory
        targetExt?: string | null
      }>
    }
    appearance?: Appearance // 仅视觉配置，绝不含 launchOnLogin；导入时若包含 launchOnLogin 将忽略并告警
    hotkey?: { enabled: boolean; accelerator: string; focus_search: boolean }
    launchProfiles?: { version: 1; targets: Record<string, { item_ids: string[]; delay_ms: number }> }
    itemMeta?: { version: 1; items: Record<string, { alias: string; note: string }> }
    autoRules?: { version: 1; autoApplyOnNew: boolean; rules: AutoClassifyRule[] }
    usageStats?: { version: 1; sort_mode: "default" | "most_used" | "recent"; items: Record<string, { launch_count: number; last_opened_at: number }> }
  }
}

type ConfigBackupSummary = {
  targetCount: number
  assignmentCount: number
  pinnedCount: number
  externalCount: number
  ruleCount: number
  launchProfileCount: number
  itemMetaCount: number
  usageStatsCount: number
  hasAppearance: boolean
  hasHotkey: boolean
}

type ExportConfigPayload = {
  path?: string
  includeUsageStats?: boolean
  sections?: ConfigBackupSection[]
}

type ExportConfigResult =
  | { cancelled: true }
  | {
      cancelled: false
      path: string
      byteSize: number
      exportedAt: string
      sectionsIncluded: ConfigBackupSection[]
      summary: ConfigBackupSummary
    }

type PickImportConfigPayload = {
  path?: string
}

type PickImportConfigResult =
  | { cancelled: true }
  | {
      cancelled: false
      path: string
      backupVersion: 1
      appVersion: string
      exportedAt: string
      availableSections: ConfigBackupSection[]
      summary: ConfigBackupSummary
      warnings: string[]
    }

type ImportConfigPayload = {
  path: string
  sections?: ConfigBackupSection[] // 省略时默认还原备份中全部有效分区
}

type ImportConfigResult = {
  importedSections: ConfigBackupSection[]
  skippedSections: ConfigBackupSection[]
  backupPath: string
  warnings: string[]
  snapshot: Workspace
  appearance: Appearance
  hotkey: HotkeySettings
  autoRules: AutoRulesConfig
}

type ConfigBackupErrorCode =
  | "INVALID_ARGUMENT"
  | "INVALID_BACKUP"
  | "BACKUP_TOO_LARGE"
  | "IO_ERROR"
  | "ACCESS_DENIED"
  | "NOT_READY"
  | "INTERNAL"

type ApiConfigBackup = {
  export_config(payload?: ExportConfigPayload): Promise<Result<ExportConfigResult>>
  pick_import_config(payload?: PickImportConfigPayload): Promise<Result<PickImportConfigResult>>
  import_config(payload: ImportConfigPayload): Promise<Result<ImportConfigResult>>
}
```

### 8.2 安全与卫生红线

* **路径与大小校验**：
  * 备份文件路径必须为本地绝对 `.json` 文件路径；拒绝相对路径、UNC 路径、协议 URI（`file://`、`http://`、`javascript:` 等）、`..` 越界段、符号链接/重解析点（文件及其父级目录）、Windows 保留设备名（`CON`/`PRN`/`AUX`/`NUL`/`COM1..9`/`LPT1..9`）及 NTFS 备用数据流。
  * 导入文件大小上限为 `MAX_BACKUP_BYTES = 4 * 1024 * 1024`（4 MiB），超限返回 `BACKUP_TOO_LARGE`。
  * 禁止导出直接覆盖应用数据目录内现网配置文件、`cache/` 或 `.pre-import-backup/`。
* **零写入不变量与整批拒绝**：
  * `export_config` 与 `pick_import_config` 对应用数据目录严格只读，绝不因读取默认配置或旧版 `assignments.json` 而创建缺失文件。
  * 非法、损坏、超限、未知字段、不兼容 `backupVersion`、非法 `schemaVersion`（仅允许 `1..2`）、0 个主星球、超过 64 目标、目标 `parentId` 成环、或外部项含危险协议/UNC/设备名路径的备份 JSON 整批拒绝（`INVALID_ARGUMENT` / `INVALID_BACKUP` / `BACKUP_TOO_LARGE` / `IO_ERROR`），对现网配置零写盘。
  * 外部项指向本机不存在的合法本地路径时不阻断导入，并在刷新快照后平滑标记 `missing: true`。
* **不篡改系统开机自启**：
  * 导出 `appearance` 仅包含 `theme`、`accent`、`stardust_density`、`soft_motion`。
  * 导入 `appearance` 仅还原上述视觉字段，若备份中出现 `launchOnLogin` 字段则忽略并记入 `warnings`，强制保留当前本机开机自启状态，严禁写入或删除 Windows 启动目录快捷方式。
* **导入前本地安全备份、原子落盘与即时生效**：
  * `import_config` 在同一把 `Desktop.lock` 内执行二次校验后，先将当前已有配置文件快照备份至 `%LOCALAPPDATA%\Universe Box\.pre-import-backup\`（仅保留最近 1 份，绝不写入桌面）。
  * 仅对用户选中的有效 `sections` 通过同目录临时文件 + `fsync` + `os.replace` 原子写盘；若任一分区写盘异常，自动按字节回滚已写入文件并返回 `IO_ERROR`。
  * 写盘成功后立即刷新内存态（工作区快照、外观、快捷键、自动归类规则、启动方案、条目元数据与使用统计），并派发 `desktop-changed` 事件；若快捷键热更新被系统占用（冲突），将冲突说明记入 `warnings` 而不中断整体导入。
* **原生对话框默认文件名**：
  * `export_config` 省略 `path` 时调用原生保存对话框，默认文件名为 `universe-box-backup-YYYYMMDD.json`；取消返回 `{ cancelled: true }`。
  * `pick_import_config` 省略 `path` 时调用原生打开 `.json` 对话框；取消返回 `{ cancelled: true }`。
