# 构建问题
2026-12-18 初始化时 docs 目录及 vswhere 不存在，已创建文档并复核 VS 实例与注册表。配置写入命令首次因转义解析失败，修正后重试成功。临时 pnpm 10.28.0 可用，npm 官方源下载多项依赖 ECONNRESET，重试中。
Python M1 缺 pywebview/pythonnet/pywin32/Pillow/watchdog，无法真机验证就绪顺序、WebView2 原生窗口句柄、监听线程和 Shell。仅本地资源与模拟接口测试通过，未生成可运行包。
交付预检缺 webview 按预期中止。临时 git 四份轮换通过，快捷方式二次刷新失败，PowerShell 将 File.Replace 的 $null 转为空路径，改用 NullString。
本地集成复核 QA-M1-22，缺参导致 TypeError 在入口封装前抛出。QA-M1-24 至 26 仅加载后校验 URL、拦截文件，缺导航前与新窗口防护。协调者确认 ub05bb 的 node_modules 与 dist 后已移至回收站，前端日志为早期记录。
导航修改脚本首次按 GBK 读 UTF-8 报错，改用补丁后 compileall 与桥接单测 5/5 通过。WebView2 原生事件绑定仍待真机验证。
