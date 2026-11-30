# T-31-A15 P3 (check-tab-switch-app.mjs). # Sets the client-independent outer size of the biggest visible window of -ProcId (position untouched: the off-screen helper owns it).
#   powershell -File win-size.ps1 -ProcId <pid> -W <px> -H <px>     prints the rect after the change
param([Parameter(Mandatory)][int]$ProcId, [Parameter(Mandatory)][int]$W, [Parameter(Mandatory)][int]$H)
Add-Type @"
using System; using System.Runtime.InteropServices;
public static class WS {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc f, IntPtr l);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr a, int x, int y, int cx, int cy, uint f);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; }
}
"@
$best = [IntPtr]::Zero; $bestArea = 0
$cb = [WS+EnumProc]{ param($h, $l)
  $p = 0; [void][WS]::GetWindowThreadProcessId($h, [ref]$p)
  if ($p -eq $ProcId -and [WS]::IsWindowVisible($h)) { $r = New-Object WS+RECT; [void][WS]::GetWindowRect($h, [ref]$r); $a = ($r.R - $r.L) * ($r.B - $r.T); if ($a -gt $script:bestArea) { $script:bestArea = $a; $script:best = $h } }
  return $true }
[void][WS]::EnumWindows($cb, [IntPtr]::Zero)
if ($best -eq [IntPtr]::Zero) { Write-Host "no visible window for pid $ProcId"; exit 3 }
[void][WS]::SetWindowPos($best, [IntPtr]::Zero, 0, 0, $W, $H, 0x0002 -bor 0x0004 -bor 0x0010)  # NOMOVE|NOZORDER|NOACTIVATE
$r = New-Object WS+RECT; [void][WS]::GetWindowRect($best, [ref]$r)
Write-Host "rect $($r.L) $($r.T) $($r.R - $r.L)x$($r.B - $r.T)"
