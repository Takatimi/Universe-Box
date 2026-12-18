param(
    [Parameter(Mandatory)][string]$Desktop,
    [Parameter(Mandatory)][string]$Root,
    [Parameter(Mandatory)][string]$Pythonw
)
$ErrorActionPreference = 'Stop'
$Shell = New-Object -ComObject WScript.Shell
$Path = Join-Path $Desktop 'Universe Box.lnk'
$Marker = 'Universe Box | Python desktop M1'
$Existing = Test-Path -LiteralPath $Path
if ($Existing) {
    $Item = Get-Item -LiteralPath $Path -Force
    if ($Item.PSIsContainer -or ($Item.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw 'Shortcut conflict' }
    $Old = $Shell.CreateShortcut($Path)
    if ($Old.Description -ne $Marker -or $Old.WorkingDirectory -ne $Root -or $Old.Arguments -ne '-m backend') {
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
    $Link.Save()
    if ($Existing) { [IO.File]::Replace($Temp, $Path, [System.Management.Automation.Language.NullString]::Value) }
    else { [IO.File]::Move($Temp, $Path) }
} finally {
    if (Test-Path -LiteralPath $Temp) { Remove-Item -LiteralPath $Temp }
}

