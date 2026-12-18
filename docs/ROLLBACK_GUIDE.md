# 本地交付与源代码回退

所有命令在项目根目录 Windows PowerShell 执行。仅使用本机已有依赖，缺包立即停止。

1. 运行 `py -3.12 -m unittest discover -s tests -v`。测试使用临时目录和本机回环，快捷方式不会写入真实桌面。
2. 依赖齐备且前端合入后运行 `.\scripts\deliver.ps1`。它检查 Python 和本地工具、运行测试、离线构建并检查 dist，成功才会刷新当前用户已知桌面的 Universe Box.lnk。同名无关文件导致中止。此版依赖原项目目录、pythonw 和本机包，未制作独立 EXE。只构建前端的 npm run build 不交付快捷方式。
3. 联调验收后提交全部交付源码并检查 git status。执行 `.\scripts\rotate-rollback.ps1 -Accepted`。脚本仅归档已提交 HEAD，归档位于 .rollback，按 UTC 时间保留最近三对 ZIP 与 SHA-256。忽略的 dist、依赖、未跟踪文件及用户数据均不在内。校验异常时保留现场，手动核查。未验收勿生成正式快照。
4. 回退前关闭应用，保留当前目录和 %LOCALAPPDATA%\Universe Box。选定完整路径 $Zip 后在 PowerShell 验证并展开到新目录。

```powershell
if ((Get-FileHash -LiteralPath $Zip).Hash -ne (Get-Content -LiteralPath "$Zip.sha256" -Raw).Trim()) { throw 'Checksum mismatch' }
$Destination = Join-Path (Split-Path $PWD.Path) ("UniverseBox-restore-" + [guid]::NewGuid())
Expand-Archive -LiteralPath $Zip -DestinationPath $Destination
```

确认还原源码和本机依赖匹配，再在新目录构建并用 py -3.12 -m backend 验证。旧快捷方式指向原目录，跨目录交付会提示冲突，保留旧链接并在确认后手动改名。M3 再实现带用户数据的事务回退。
