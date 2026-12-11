param([int]$Seconds = 70)

Add-Type @"
using System;
using System.Runtime.InteropServices;
public class Win {
  [StructLayout(LayoutKind.Sequential)]
  public struct RECT { public int Left, Top, Right, Bottom; }
  [DllImport("user32.dll")]
  public static extern bool GetWindowRect(IntPtr hWnd, out RECT rect);
  [DllImport("user32.dll")]
  public static extern bool IsWindowVisible(IntPtr hWnd);
}
"@

$start = Get-Date
$seen = @{}
while (((Get-Date) - $start).TotalSeconds -lt $Seconds) {
  foreach ($p in @(Get-Process SunoDL -ErrorAction SilentlyContinue)) {
    if ($p.MainWindowHandle -eq 0) { continue }
    $key = "$($p.Id)-$($p.MainWindowHandle)"
    if ($seen.ContainsKey($key)) { continue }
    $seen[$key] = $true
    $rect = New-Object Win+RECT
    [void][Win]::GetWindowRect($p.MainWindowHandle, [ref]$rect)
    $width = $rect.Right - $rect.Left
    $height = $rect.Bottom - $rect.Top
    $elapsed = [math]::Round(((Get-Date) - $start).TotalSeconds, 1)
    Write-Output ("{0,5}s  pid {1}  window {2}x{3}  visible={4}  title='{5}'" -f $elapsed, $p.Id, $width, $height, [Win]::IsWindowVisible($p.MainWindowHandle), $p.MainWindowTitle)
  }
  Start-Sleep -Milliseconds 400
}
