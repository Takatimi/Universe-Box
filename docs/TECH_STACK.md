# Universe Box M1
Windows，Python 3.12 + pywebview（edgechromium，系统 WebView2 / pythonnet）。桌面服务使用 Python 标准库、Win32 和系统 Windows PowerShell。React 19、TypeScript 5、Vite 6、Tailwind 4、Zustand、lucide-react。生产只加载本地 dist，不连接开发服务。保留 src-tauri 历史草稿，不参与构建。
离线模式禁止下载、安装与重试。Python 3.12.8 可用，当前缺 pywebview、pythonnet 和完整前端依赖。
方案 A 使用 pywin32 调用 Shell 已知文件夹、图标句柄和 .lnk，Pillow 转换 PNG，watchdog 双目录监听防抖。M2 pypinyin 索引与模糊匹配，M3 事务快照校验回退。requirements.txt 为声明范围，未锁版，只接受兼容 CPython 3.12 x64 的 wheel，不编译 C++。
