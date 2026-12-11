Add-Type -AssemblyName System.Drawing

$targets = @(
  @{ Exe = "$PSScriptRoot\..\dist\SunoDL.exe";            Out = "$env:TEMP\icon-portable.png" },
  @{ Exe = "$PSScriptRoot\..\dist\win-unpacked\SunoDL.exe"; Out = "$env:TEMP\icon-inner.png" }
)

foreach ($target in $targets) {
  if (Test-Path $target.Exe) {
    $icon = [System.Drawing.Icon]::ExtractAssociatedIcon((Resolve-Path $target.Exe))
    $bitmap = $icon.ToBitmap()
    $bitmap.Save($target.Out, [System.Drawing.Imaging.ImageFormat]::Png)
    Write-Output ("{0} -> {1} ({2}x{3})" -f $target.Exe, $target.Out, $bitmap.Width, $bitmap.Height)
  } else {
    Write-Output ("missing: " + $target.Exe)
  }
}
