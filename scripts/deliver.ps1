$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot
Push-Location -LiteralPath $Root
try {
    $Python = & py -3.12 -c "import sys; print(sys.executable)"
    if ($LASTEXITCODE -ne 0) { throw 'Python 3.12 required' }
    $Pythonw = Join-Path (Split-Path $Python) 'pythonw.exe'
    if (!(Test-Path -LiteralPath $Pythonw -PathType Leaf)) { throw 'pythonw missing' }
    & $Python -c "import webview, pythonnet, win32api, win32gui, win32ui, PIL.Image, watchdog.observers, win32com.shell.shell"
    if ($LASTEXITCODE -ne 0) { throw 'M1 dependencies missing. No installation attempted.' }
    & $Python -m unittest discover -s tests
    if ($LASTEXITCODE -ne 0) { throw 'Backend tests failed' }
    foreach ($Tool in 'vite','tsc') {
        if (!(Test-Path -LiteralPath "node_modules\.bin\$Tool.cmd")) { throw "Missing local $Tool" }
    }
    & npm.cmd --offline run build
    if ($LASTEXITCODE -ne 0) { throw 'Build failed' }
    & $Python -c "from backend.ui import bundle; from pathlib import Path; assert bundle(Path.cwd()/'dist')['index.html'][1]"
    if ($LASTEXITCODE -ne 0) { throw 'Build output invalid' }
    $Desktop = [Environment]::GetFolderPath('DesktopDirectory')
    if (!$Desktop) { throw 'No desktop directory' }
    & "$PSScriptRoot\shortcut.ps1" -Desktop $Desktop -Root $Root -Pythonw $Pythonw
} finally {
    Pop-Location
}
