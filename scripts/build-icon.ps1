$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Drawing
$Dir=Join-Path (Split-Path $PSScriptRoot) 'assets\icons'
$Image=[Drawing.Bitmap]::FromFile("$Dir\universe-box.png")
$Sizes=16,20,24,32,40,48,64,96,128,256
$Frames=@()
foreach ($Size in $Sizes) {
    $Bitmap=New-Object Drawing.Bitmap $Size,$Size
    $G=[Drawing.Graphics]::FromImage($Bitmap)
    $G.InterpolationMode='HighQualityBicubic'
    $G.PixelOffsetMode='HighQuality'
    $Scale=$Size/[Math]::Max($Image.Width,$Image.Height)
    $W=$Scale*$Image.Width
    $H=$Scale*$Image.Height
    $G.DrawImage($Image,[single](($Size-$W)/2),[single](($Size-$H)/2),[single]$W,[single]$H)
    $G.Dispose()
    $M=New-Object IO.MemoryStream
    $Bitmap.Save($M,[Drawing.Imaging.ImageFormat]::Png)
    $Frames+=,($M.ToArray())
    $M.Dispose()
    $Bitmap.Dispose()
}
$Image.Dispose()
$Writer=New-Object IO.BinaryWriter ([IO.File]::Create("$Dir\universe-box.ico"))
try {
    $Writer.Write([uint16]0)
    $Writer.Write([uint16]1)
    $Writer.Write([uint16]$Sizes.Count)
    $Offset=6+16*$Sizes.Count
    for ($I=0;$I -lt $Sizes.Count;$I++) {
        $Writer.Write([byte]($Sizes[$I]%256))
        $Writer.Write([byte]($Sizes[$I]%256))
        $Writer.Write([uint16]0)
        $Writer.Write([uint16]1)
        $Writer.Write([uint16]32)
        $Writer.Write([int]$Frames[$I].Length)
        $Writer.Write([int]$Offset)
        $Offset+=$Frames[$I].Length
    }
    foreach($Frame in $Frames){ $Writer.Write([byte[]]$Frame) }
} finally { $Writer.Dispose() }
