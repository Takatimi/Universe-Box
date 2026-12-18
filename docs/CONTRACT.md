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

# M2 契约草案（待前后端评审）· 2026-12-18

> **兼容原则**：完全向后兼容 M1 的 `pywebview.api` 位置参数调用、统一信封 `{ ok: true, data } | { ok: false, error: { code, message } }`、`pywebviewready` 握手门控、`CustomEvent` 派发与安全红线。所有 M2 新增字段均为可选或带 M1 默认语义。

## 1. 兼容 M1 的数据模型扩展（DTO）

```ts
type TargetRole = "main" | "satellite"

type Target = {
  id: string
  name: string
  // M2 可选扩展（缺省时按 M1 语义：id === "main" 为 main，其余为 satellite）
  role?: TargetRole
  parentId?: string | null       // 卫星归属的主星球 id；主星球为 null
  order?: number                 // 同层级排序权重（非负整数）
  pinned?: boolean               // 星球置顶标志，默认 false
  orbitIndex?: number            // 用户自定义轨道序号（缺省由前端按 id 确定性派生）
  orbitRadius?: number           // 用户自定义轨道半径（可选）
  orbitSpeed?: number            // 用户自定义公转周期/速度（可选）
  planetTheme?: string           // 前端白名单视觉主题标识
}

type DesktopItem = {
  id: string
  name: string
  source: "user" | "public" | "external"
  kind: "file" | "folder" | "shortcut"
  iconUrl: string | null
  targetId: string | null
  // M2 可选扩展
  pinned?: boolean               // 项目置顶标志，默认 false
  pinOrder?: number              // 置顶顺序
  missing?: boolean              // 外部引用原件失联标记（仅 external）
  pinyinKeys?: string[]          // 可选：全拼/首字母检索键（若由后端提供）
}

type Workspace = {
  items: DesktopItem[]
  targets: Target[]
  schemaVersion?: 1 | 2
}

type M2ErrorCode =
  | AppError["code"]
  | "TARGET_LIMIT_EXCEEDED"
  | "TARGET_PROTECTED"
  | "DUPLICATE_ITEM"
  | "UNSUPPORTED_FILE"
```

## 2. 兼容 M1 的 `pywebview.api` 扩展

保留 M1 `get_workspace()`、`assign_item(itemId, targetId)`、`launch_item(itemId)` 签名与行为不变；新增方法同样采用**位置参数**、`trusted()` 门控、`*extra` 严格校验与固定脱敏错误文案：

```ts
type ApiM2 = Api & {
  // 多星球与卫星自定义
  create_target(name: string, role: TargetRole, parentId?: string | null): Promise<Result<Workspace>>
  update_target(
    targetId: string,
    patch: { name?: string; parentId?: string | null; order?: number; orbitIndex?: number; orbitRadius?: number; orbitSpeed?: number; planetTheme?: string }
  ): Promise<Result<Workspace>>
  delete_target(targetId: string, reassignToTargetId: string | null): Promise<Result<Workspace>>
  reorder_targets(orderedIds: string[]): Promise<Result<Workspace>>

  // 置顶（星球或项目）
  set_pinned(kind: "item" | "target", id: string, pinned: boolean): Promise<Result<Workspace>>

  // 外部引用（严禁前端传入本地路径字符串，仅通过宿主原生选择器选取）
  pick_external_items(targetId: string | null): Promise<Result<Workspace>>
  remove_external_item(itemId: string): Promise<Result<Workspace>>
}
```

## 3. 事件与搜索语义

1. **事件兼容**：沿用 `window` `CustomEvent`：
   - `desktop-changed`：载荷保持 `null`（或可选扩展，M1 消费者忽略 `detail` 仍可触发刷新）。
   - `window-visibility-changed`：`{ visible: boolean }` 不变。
2. **置顶排序**：同一目标内按 `pinned desc`、`pinOrder asc`、`name.casefold()`、`source` 稳定排序；星球按 `pinned desc`、`order asc`、`id` 排序。
3. **拼音搜索**：M2 优先在前端对当前 `Workspace.items` 与 `targets` 做纯离线即时过滤（支持原名、拼音全拼、拼音首字母），避免输入过程频繁跨桥 IPC；仅当需要系统级多音字词库时由后端在 `DesktopItem.pinyinKeys` 补充。

## 4. 持久化与原子恢复语义

- 数据目录仍为 `%LOCALAPPDATA%\Universe Box\`，所有持久化文件禁止符号链接/重解析点，写入沿用“同目录临时文件 + `fsync` + `os.replace`（含杀软短暂锁定重试）”。
- **M1 -> M2 迁移**：首次以 M2 模式加载时，若存在 `assignments.json` 且尚未生成 M2 状态文件（如 `workspace.json`），后端自动迁移既有归属并保留 `assignments.json` 备份；损坏的 JSON 文件一律返回 `IO_ERROR` 且保留原文件供排障。

## 5. 验证与安全语义（延续 M1 红线）

- **目标自定义校验**：`name` 去首尾空白后长度 1..24、禁止控制字符；`parentId` 须指向存在的 `role: "main"` 目标；禁止删除最后一个 `main` 星球（返回 `TARGET_PROTECTED`）；`planetTheme` 等字段校验类型与长度上限。
- **外部引用安全边界**：
  - 严禁前端通过桥接参数传入任意本地路径或 URL；必须由宿主通过 `webview.FileDialog` 原生对话框选取。
  - 后端对选取路径执行与桌面项同等的安全校验：仅限本地盘符绝对路径、拒绝 UNC (`\\server\share`)、拒绝重解析点（Symlink / NTFS Junction / Mount Point）、计算 `sha256_utf16le("external\0" + norm_path)` 去重。
  - `remove_external_item` 仅移除应用内引用记录与归属，**绝不移动、复制或删除磁盘原件**。
- **启动校验**：`launch_item` 对 `external` 项同样只接受 `itemId`，启动前复核路径存在性、文件身份、非重解析点及 `.lnk`/`.url` 合法性。

## 6. 待前后端评审问题

1. **多星球层级模型**：M2 是否采用“多主星球各自挂载卫星（`parentId`）”的树形模型，还是仅支持多主星球切换视图？
2. **外部引用交互入口**：在 WebView2 禁止外部文件拖放导航的前提下，是否统一采用 `pick_external_items` 原生文件选择器，还是需要宿主层面额外支持安全的原生拖放路径捕获？
3. **失联外部引用处理**：磁盘原件被外部移动或删除后，`get_workspace` 应保留条目并标记 `missing: true`（供前端灰显和手动移除），还是静默移除/仅在启动时报错？
4. **拼音搜索索引归属**：拼音全拼与首字母词表由前端纯离线 TS 模块维护，还是由后端在扫描时生成 `pinyinKeys`？
5. **持久化文件组织**：采用单一 `workspace.json`（跨目标/归属/置顶/外部引用原子一致）还是分文件（保留 `assignments.json` 独立存在）？
6. **外观/轨道自定义存储**：`orbitIndex` / `orbitRadius` / `orbitSpeed` / `planetTheme` 由后端 `Target` 持久化，还是由前端独立保存？
7. **系统托盘与 UWP 快捷方式边界**：M1 保持关闭窗口即退出与拒绝无 `TargetPath` 的 `.lnk`；M2 是否引入系统托盘最小化/唤醒，以及是否需要针对 UWP/Store 应用快捷方式补充 AUMID 白名单校验？
