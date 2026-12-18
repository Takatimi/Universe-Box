param(
    [Parameter(Mandatory)][string]$Desktop,
    [Parameter(Mandatory)][string]$Root,
    [Parameter(Mandatory)][string]$Pythonw
)
$ErrorActionPreference = 'Stop'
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
    if ($Existing) {
        if (((Get-Item -LiteralPath $Path -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) -or
            (Get-FileHash -LiteralPath $Path).Hash -ne $OriginalHash) { throw 'Shortcut changed during refresh' }
        [IO.File]::Replace($Temp, $Path, [System.Management.Automation.Language.NullString]::Value)
    }
    else { [IO.File]::Move($Temp, $Path) }
} finally {
    if (Test-Path -LiteralPath $Temp) { Remove-Item -LiteralPath $Temp }
}

