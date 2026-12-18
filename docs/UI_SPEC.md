# Universe Box 界面约定
- 深空底色 #060c18，冰白文字、青蓝焦点、细轨道。左侧工作区以发光主星为中心，卫星带名称与数量，右侧固定待整理列表。窄屏上下排列。星体和图标均支持键盘操作。
- CSS transform 公转，标签保持正向。悬停或键盘聚焦平滑制动，拖动、隐藏、最小化与减少动态偏好立即停止。点击星体查看成员，点击条目启动，拖放或菜单分配，仅更新归属，不移动桌面文件。
- Mock 仅在普通浏览器显式使用 ?mock=1 时开启，刷新重置，不读写桌面、不执行程序，模拟启动明确提示。真实宿主禁止静默回退示例。采用 get_workspace、assign_item(itemId,targetId)、launch_item(itemId)，desktop-changed 刷新快照，window-visibility-changed 控制运动。条目含稳定 ID、名称、类型、桌面来源、图标引用、归属。具体字段以后台契约为准。
冻结契约采用 master bacc96d。主星取 main，其余按返回顺序排列，null 可清除归属。
默认等待 pywebviewready。若入口加载时三个方法都已注入，则按契约直接连接。原生模式初始暂停，等待 window-visibility-changed。
