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

* 仅枚举 Windows 已知文件夹 Desktop 和 PublicDesktop 的直接子项，忽略隐藏、系统项，不递归或跟随链接扫描。name 为显示名。同名不同来源独立保留。id 为来源与规范化绝对路径 UTF-16LE 的 SHA-256 十六进制摘要，重启稳定，改名视为新项。目标 ID 持久化，名称变更不影响 ID。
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
  missing?: boolean              // 仅 external 项：磁盘原件失联时为 true，保留条目不自动删除，供前端灰显与手动移除
  pinyinKeys?: string[]          // 可选：后端兼容透传的拼音检索键（离线拼音检索以前端为主）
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

  // 外部引用（文件/文件夹原生选择器基线，严禁前端传入本地路径字符串）
  pick_external_items(targetId: string | null, mode?: PickMode): Promise<Result<Workspace>>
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

### 2.3 外部引用基线（`pick_external_items` 与失联保留）

* **选择入口**：在禁止 WebView2 外部文件拖放导航的安全前提下，统一以 `pick_external_items(targetId, mode?)` 作为文件/文件夹选择基线（`mode` 可选 `"file"` 或 `"folder"`，缺省 `"file"`）。严禁前端通过任何桥接参数传入本地路径或 URL；所有路径仅由宿主调用原生 `webview.FileDialog`（文件多选或文件夹单选）获取。
* **安全校验**：对选取的每一项执行与桌面项同等的安全校验：
  * 仅限本地盘符绝对路径（`C:\...`），拒绝 UNC（`\\server\share`）、相对路径、控制字符路径。
  * 拒绝重解析点（Symlink / NTFS Junction / Mount Point），拒绝不存在的路径。
  * 标识计算沿用 `sha256_utf16le("external\0" + normcase(normpath(strip_extended_prefix(path))))`，支持与桌面项完全隔离且去重；单次选择全部为已存在项时返回 `DUPLICATE_ITEM`，部分重复则保留新增项并跳过重复项；全部不符合安全策略时返回 `UNSUPPORTED_FILE`；用户取消对话框时视为幂等空操作返回最新 `Workspace`。
* **失联保留策略**：
  * 外部引用原件被外部移动、重命名、删除或替换为重解析点时，`get_workspace` **保留该条目不自动删除**，标记 `missing: true`、`iconUrl: null`，保留其 `name`、`kind`、`targetId`、`pinned` 信息，由前端灰显展示并提示用户手动移除。
  * 对 `missing: true` 的外部引用调用 `launch_item` 返回 `ITEM_NOT_FOUND`，但允许对其调用 `assign_item`、`set_pinned` 与 `remove_external_item`。
  * `remove_external_item(itemId)` 仅从 `workspace.json` 移除外部引用记录及其归属/置顶，**绝不移动、复制或删除磁盘原件**；对非 `external` 条目调用返回 `INVALID_ARGUMENT` 或 `ITEM_NOT_FOUND`。

### 2.4 离线拼音检索

* 离线拼音检索以前端对当前 `Workspace.items` 与 `Workspace.targets` 的纯离线即时过滤为主（零跨桥 IPC 抖动，支持原名、拼音全拼、拼音首字母）。
* 后端在 DTO 中兼容保留可选 `pinyinKeys?: string[]` 字段（未启用后端词库时省略或按需透传），不要求前端强依赖该字段。

## 3. 事件语义

沿用 M1 `window` `CustomEvent`：
* `desktop-changed`：载荷保持 `null`，在桌面目录防抖变动或任意写操作（`assign_item`、`create_target`、`update_target`、`delete_target`、`reorder_targets`、`set_pinned`、`pick_external_items`、`remove_external_item`）成功后派发。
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

