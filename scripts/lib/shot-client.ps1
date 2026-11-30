# T-31-A15 P3: a real-window shot of one process's main window (the composited Zumi window: main webview + its native guest webviews), by
# PrintWindow with PW_RENDERFULLCONTENT, so the window may stay off-screen and no click or key reaches the desktop (alpha.11 shot-window.ps1).
# The shot is the CLIENT area (no title bar), optionally cropped to -Crop x,y,w,h in client pixels, and scaled so the long side is <= -Max.
#   powershell -File shot-client.ps1 -ProcId <pid> -Out <file.png> [-Crop x,y,w,h] [-Max 1600]
param([Parameter(Mandatory)][int]$ProcId, [Parameter(Mandatory)][string]$Out, [string]$Crop = '', [int]$Max = 1600)
Add-Type -AssemblyName System.Drawing
Add-Type @"
using System; using System.Runtime.InteropServices;
public static class SC {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc f, IntPtr l);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool GetClientRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool ClientToScreen(IntPtr h, ref POINT p);
  [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr h, IntPtr hdc, uint flags);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; }
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X, Y; }
}
"@
$best = [IntPtr]::Zero; $bestArea = 0
$cb = [SC+EnumProc]{ param($h, $l)
  $p = 0; [void][SC]::GetWindowThreadProcessId($h, [ref]$p)
  if ($p -eq $ProcId -and [SC]::IsWindowVisible($h)) { $r = New-Object SC+RECT; [void][SC]::GetWindowRect($h, [ref]$r); $a = ($r.R - $r.L) * ($r.B - $r.T); if ($a -gt $script:bestArea) { $script:bestArea = $a; $script:best = $h } }
  return $true }
[void][SC]::EnumWindows($cb, [IntPtr]::Zero)
if ($best -eq [IntPtr]::Zero) { Write-Host "no visible window for pid $ProcId"; exit 3 }
$wr = New-Object SC+RECT; [void][SC]::GetWindowRect($best, [ref]$wr)
$cr = New-Object SC+RECT; [void][SC]::GetClientRect($best, [ref]$cr)
$pt = New-Object SC+POINT; [void][SC]::ClientToScreen($best, [ref]$pt)
$w = $wr.R - $wr.L; $h = $wr.B - $wr.T
$bmp = New-Object System.Drawing.Bitmap $w, $h
$g = [System.Drawing.Graphics]::FromImage($bmp); $hdc = $g.GetHdc()
$ok = [SC]::PrintWindow($best, $hdc, 2); $g.ReleaseHdc($hdc); $g.Dispose()
$ox = $pt.X - $wr.L; $oy = $pt.Y - $wr.T
$sx = $ox; $sy = $oy; $sw = $cr.R; $sh = $cr.B
if ($Crop) { $c = $Crop.Split(',') | ForEach-Object { [int]$_ }; $sx = $ox + $c[0]; $sy = $oy + $c[1]; $sw = [Math]::Min($c[2], $cr.R - $c[0]); $sh = [Math]::Min($c[3], $cr.B - $c[1]) }
$s = [Math]::Min(1.0, $Max / [Math]::Max($sw, $sh))
$ow = [int]($sw * $s); $oh = [int]($sh * $s)
$o = New-Object System.Drawing.Bitmap $ow, $oh
$g2 = [System.Drawing.Graphics]::FromImage($o); $g2.InterpolationMode = 'HighQualityBicubic'
$g2.DrawImage($bmp, (New-Object System.Drawing.Rectangle 0, 0, $ow, $oh), (New-Object System.Drawing.Rectangle $sx, $sy, $sw, $sh), [System.Drawing.GraphicsUnit]::Pixel); $g2.Dispose()
$o.Save($Out, [System.Drawing.Imaging.ImageFormat]::Png); $bmp.Dispose(); $o.Dispose()
Write-Host "printwindow=$ok client=$($cr.R)x$($cr.B) saved=${ow}x${oh} $Out"
