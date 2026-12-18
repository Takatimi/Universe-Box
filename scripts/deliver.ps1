param([string]$Desktop)
$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot
Push-Location -LiteralPath $Root
try {
    $VenvPython = Join-Path $Root '.venv\Scripts\python.exe'
    if (Test-Path -LiteralPath $VenvPython -PathType Leaf) {
        if ((Get-Item -LiteralPath $VenvPython -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) {
            throw 'Invalid .venv python'
        }
        $Python = & $VenvPython -c "import sys; assert sys.version_info[:2] == (3, 12); print(sys.executable)"
        if ($LASTEXITCODE -ne 0) { throw 'Python 3.12 required in .venv' }
    } else {
        $Python = & py -3.12 -c "import sys; print(sys.executable)"
        if ($LASTEXITCODE -ne 0) { throw 'Python 3.12 required' }
    }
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
    & $Python -c "from backend.ui import verify_build; from pathlib import Path; verify_build(Path.cwd())"
    if ($LASTEXITCODE -ne 0) { throw 'Build output invalid' }
    if (!$Desktop) { $Desktop = [Environment]::GetFolderPath('DesktopDirectory') }
    if (!$Desktop) { throw 'No desktop directory' }
    & "$PSScriptRoot\shortcut.ps1" -Desktop $Desktop -Root $Root -Pythonw $Pythonw
} finally {
    Pop-Location
}
