# 预检问题
2026-12-18 master dc65eaf。Node v24.18.1、WebView2 Runtime 159.0.4402.55 可用。PATH 未发现 rustc、cargo、pnpm、cl，默认 vswhere.exe 不存在。原生编译受阻。最小补齐命令（尚未执行，安装后重开终端）：

```powershell
winget install -e --id Microsoft.VisualStudio.2022.BuildTools --override "--wait --passive --add Microsoft.VisualStudio.Workload.VCTools --includeRecommended"
winget install -e --id Rustlang.Rustup
rustup default stable-x86_64-pc-windows-msvc
npm install -g pnpm@10
```
2026-12-18 微软构建工具首轮组件下载取消，日志 0x8013153B，原因未确定。后端工程师独占安装并已重试，Rust 下载中，rustup 初次复查无已安装工具链。
