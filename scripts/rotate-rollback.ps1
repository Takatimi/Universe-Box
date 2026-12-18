param([switch]$Accepted)
$ErrorActionPreference = 'Stop'
if (!$Accepted) { throw 'Integration acceptance required' }
$Root = Split-Path -Parent $PSScriptRoot
Push-Location -LiteralPath $Root
try {
    $Dirty = git status --porcelain --untracked-files=no
    if ($LASTEXITCODE -ne 0 -or $Dirty) { throw 'Commit tracked changes first' }
    $Head = git rev-parse --verify HEAD
    if ($LASTEXITCODE -ne 0) { throw 'Missing commit' }
    $Store = Join-Path $Root '.rollback'
    [IO.Directory]::CreateDirectory($Store) | Out-Null
    if ((Get-Item -LiteralPath $Store -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) {
        throw 'Invalid rollback directory'
    }
    $Name = 'ub-' + [DateTime]::UtcNow.ToString('yyyyMMddHHmmssfffffff') + '-' + $Head
    $Zip = Join-Path $Store "$Name.zip"
    git archive --format=zip --output=$Zip $Head
    if ($LASTEXITCODE -ne 0) { throw 'Archive failed' }
    (Get-FileHash -LiteralPath $Zip -Algorithm SHA256).Hash | Set-Content -LiteralPath "$Zip.sha256" -Encoding ascii
    $Owned = Get-ChildItem -LiteralPath $Store -File | Where-Object {
        $_.Name -cmatch '^ub-[0-9]{21}-[0-9a-f]{40}\.zip$' -and
        !($_.Attributes -band [IO.FileAttributes]::ReparsePoint) -and
        (Test-Path -LiteralPath ($_.FullName + '.sha256') -PathType Leaf)
    } | Sort-Object Name -Descending
    foreach ($Old in ($Owned | Select-Object -Skip 3)) {
        $HashPath = $Old.FullName + '.sha256'
        if ((Get-Item -LiteralPath $HashPath).Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Invalid checksum path' }
        if ((Get-FileHash -LiteralPath $Old.FullName).Hash -ne (Get-Content -LiteralPath $HashPath -Raw).Trim()) {
            throw 'Invalid old archive, retained for review'
        }
        Remove-Item -LiteralPath $Old.FullName
        Remove-Item -LiteralPath $HashPath
    }
    Write-Output $Zip
} finally {
    Pop-Location
}
