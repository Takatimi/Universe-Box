# M1 IPC 契约 v1 · 2026-12-18

前端使用 @tauri-apps/api/core 的 invoke 和 @tauri-apps/api/event 的 listen。JSON 字段均必填，null 显式表示未分类或图标加载失败。以下为冻结接口，当前轮仅搭建配置。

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
```

| 命令 | invoke 参数 | 成功结果 |
|---|---|---|
| get_workspace | 无 | Workspace |
| assign_item | { itemId: string, targetId: string 或 null } | Workspace |
| launch_item | { itemId: string } | null |

Rust 参数 item_id、target_id 映射为 camelCase。业务失败 reject AppError，前端另行捕获桥接失败。错误信息不含绝对路径。先监听再取快照，卸载时解除监听。desktop-changed 载荷 null，目录或分配变更后触发，重新取完整快照，串行刷新避免旧结果覆盖。window-visibility-changed 载荷 { visible: boolean }，实际显示或隐藏后触发。

* 仅枚举 Windows 已知文件夹 Desktop 和 PublicDesktop 的直接子项，忽略隐藏、系统项，不递归或跟随链接扫描。name 为显示名。同名不同来源独立保留。id 为来源与规范化绝对路径 UTF-16LE 的 SHA-256 十六进制摘要，重启稳定，改名视为新项。目标 ID 持久化，名称变更不影响 ID。
* iconUrl 为 Windows Shell 提取真实图标的 data:image/png;base64,...，缓存由后端管理，失败返回 null。前端不拼路径，不用模拟图标冒充真实图标。
* 拖放仅提交两个 ID，null 清除归属。后端校验索引与目标，串行原子写入应用数据目录 assignments.json，成功再发布快照与事件，重复写同一归属幂等。失败保留旧状态，前端回滚。绝不移动、复制、删除桌面原件。
* 启动只接受当前索引 ID，重新验证来源和条目存在，调用 Windows Shell 打开原项（含 .lnk 和 .url），不接受路径、命令或参数。成功仅表示系统已接收。
首次默认 targets 顺序为 main 主星球、work 办公、tools 工具、media 影音、files 文件。后四个为卫星。未归类为 null，不覆盖已有归类。
