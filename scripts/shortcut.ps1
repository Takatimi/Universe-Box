param(
    [Parameter(Mandatory)][string]$Desktop,
    [Parameter(Mandatory)][string]$Root,
    [string]$Pythonw,
    [string]$Python
)
$ErrorActionPreference = 'Stop'
if (!$Pythonw) {
    $VenvPythonw = Join-Path $Root '.venv\Scripts\pythonw.exe'
    if (Test-Path -LiteralPath $VenvPythonw -PathType Leaf) {
        if ((Get-Item -LiteralPath $VenvPythonw -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) {
            throw 'Invalid .venv pythonw'
        }
        $Pythonw = $VenvPythonw
    } else {
        $PyExe = & py -3.12 -c "import sys; print(sys.executable)"
        if ($LASTEXITCODE -ne 0) { throw 'Python 3.12 required' }
        $Pythonw = Join-Path (Split-Path $PyExe) 'pythonw.exe'
    }
}
if (!(Test-Path -LiteralPath $Pythonw -PathType Leaf)) { throw 'pythonw missing' }
if (!$Python) { $Python = Join-Path (Split-Path $Pythonw) 'python.exe' }
if (!(Test-Path -LiteralPath $Python -PathType Leaf) -or
    ((Get-Item -LiteralPath $Python -Force).Attributes -band [IO.FileAttributes]::ReparsePoint)) {
    throw 'Invalid shortcut helper interpreter'
}
$Icon = Join-Path $Root 'assets\icons\universe-box.ico'
if (!(Test-Path -LiteralPath $Icon -PathType Leaf)) { throw 'Application icon missing' }
$Shell = New-Object -ComObject WScript.Shell
$Path = Join-Path $Desktop 'Universe Box.lnk'
$Marker = 'Universe Box | Python desktop M1'
$Existing = Test-Path -LiteralPath $Path
if ($Existing) {
    $Item = Get-Item -LiteralPath $Path -Force
    if ($Item.PSIsContainer -or ($Item.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw 'Shortcut conflict' }
    $OriginalHash = (Get-FileHash -LiteralPath $Path).Hash
    $Old = $Shell.CreateShortcut($Path)
    if ($Old.Description -cne $Marker -or $Old.WorkingDirectory -ne $Root -or
        $Old.Arguments -cne '-m backend' -or $Old.TargetPath -ne $Pythonw) {
        throw 'Unrelated shortcut preserved'
    }
}
$Temp = Join-Path $Desktop (([guid]::NewGuid().ToString()) + '.lnk')
try {
    $Link = $Shell.CreateShortcut($Temp)
    $Link.TargetPath = $Pythonw
    $Link.Arguments = '-m backend'
    $Link.WorkingDirectory = $Root
    $Link.Description = $Marker
    $Link.IconLocation = "$Icon,0"
    $Link.Save()
    & $Python -I -B "$PSScriptRoot\..\backend\appearance.py" $Temp
    if ($LASTEXITCODE -ne 0) { throw 'Could not set shortcut AppUserModelID' }
    if ($Existing) {
        if (((Get-Item -LiteralPath $Path -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) -or
            (Get-FileHash -LiteralPath $Path).Hash -ne $OriginalHash) { throw 'Shortcut changed during refresh' }
        [IO.File]::Replace($Temp, $Path, [System.Management.Automation.Language.NullString]::Value)
    }
    else { [IO.File]::Move($Temp, $Path) }
} finally {
    if (Test-Path -LiteralPath $Temp) { Remove-Item -LiteralPath $Temp }
}

