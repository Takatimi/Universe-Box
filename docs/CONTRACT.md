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
归类存于 %LOCALAPPDATA%\Universe Box\assignments.json，损坏时返回 IO_ERROR 并保留原件。M1 固定目标，外部拖入及目标 CRUD 属 M2，禁止默认文件拖入导航。
