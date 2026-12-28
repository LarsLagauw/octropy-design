# On a Windows computer, with design.exe in this folder: the real mouse on the bar, the buttons and the edges that the app draws itself.
$ErrorActionPreference = "Continue"; 
Add-Type @"
using System; using System.Runtime.InteropServices; using System.Text;
public class W {
  [StructLayout(LayoutKind.Sequential)] public struct R { public int l, t, r, b; }
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out R r);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint f, int x, int y, uint d, IntPtr e);
  [DllImport("user32.dll")] public static extern bool IsZoomed(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int n);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool MoveWindow(IntPtr h, int x, int y, int w, int g, bool b);
}
"@
function At($h) { $r = New-Object W+R; [void][W]::GetWindowRect($h, [ref]$r); "$($r.l),$($r.t) $($r.r-$r.l)x$($r.b-$r.t) max=$([W]::IsZoomed($h)) min=$([W]::IsIconic($h))" }
function Rect($h) { $r = New-Object W+R; [void][W]::GetWindowRect($h, [ref]$r); $r }
function Click([int]$x, [int]$y) { [void][W]::SetCursorPos($x, $y); Start-Sleep -Milliseconds 150; [W]::mouse_event(2,0,0,0,[IntPtr]::Zero); Start-Sleep -Milliseconds 60; [W]::mouse_event(4,0,0,0,[IntPtr]::Zero); Start-Sleep -Milliseconds 700 }
function Drag([int]$x, [int]$y, [int]$dx, [int]$dy) { [void][W]::SetCursorPos($x, $y); Start-Sleep -Milliseconds 150; [W]::mouse_event(2,0,0,0,[IntPtr]::Zero); Start-Sleep -Milliseconds 250; 1..10 | % { [void][W]::SetCursorPos($x + $dx*$_/10, $y + $dy*$_/10); Start-Sleep -Milliseconds 40 }; Start-Sleep -Milliseconds 150; [W]::mouse_event(4,0,0,0,[IntPtr]::Zero); Start-Sleep -Milliseconds 700 }
Remove-Item -Recurse -Force home-hand -ErrorAction SilentlyContinue
Remove-Item Env:DESIGN_TRY -ErrorAction SilentlyContinue
$env:DESIGN_HOME = "$PWD\home-hand"; $env:DESIGN_OCTROPY = "$PWD\none"
$p = Start-Process .\design.exe -PassThru
$end = (Get-Date).AddSeconds(25); do { Start-Sleep -Milliseconds 300; $p.Refresh() } while ($p.MainWindowHandle -eq 0 -and (Get-Date) -lt $end)
Start-Sleep 5; $p.Refresh(); $h = $p.MainWindowHandle; [void][W]::SetForegroundWindow($h)
"opened     $(At $h)" # Over the whole screen when that is small.
if ([W]::IsZoomed($h)) { [void][W]::ShowWindow($h, 9); Start-Sleep 1; "smaller    $(At $h)" }
[void][W]::MoveWindow($h, 60, 40, 880, 620, $true); Start-Sleep 1
"title '$($p.MainWindowTitle)'"; "start      $(At $h)"
$r = Rect $h; Click ($r.r - 56) ($r.t + 20); "maximise   $(At $h)"
$r = Rect $h; Click ($r.r - 56) ($r.t + 20); "back       $(At $h)"
$r = Rect $h; Drag ($r.l + 150) ($r.t + 20) 40 30; "dragged    $(At $h)"
$r = Rect $h; Drag ($r.r - 3) ($r.b - 3) -80 -60; "corner     $(At $h)"
$r = Rect $h; Drag ($r.l + 2) (($r.t + $r.b)/2) 50 0; "left edge  $(At $h)"
$r = Rect $h; Click ($r.l + 150) ($r.t + 20); [W]::mouse_event(2,0,0,0,[IntPtr]::Zero); [W]::mouse_event(4,0,0,0,[IntPtr]::Zero); "one click  $(At $h)"
$r = Rect $h; [void][W]::SetCursorPos($r.l + 150, $r.t + 20); 1..2 | % { [W]::mouse_event(2,0,0,0,[IntPtr]::Zero); Start-Sleep -Milliseconds 40; [W]::mouse_event(4,0,0,0,[IntPtr]::Zero); Start-Sleep -Milliseconds 90 }; Start-Sleep 1; "two clicks $(At $h)"
if ([W]::IsZoomed($h)) { $r = Rect $h; Click ($r.r - 56) ($r.t + 20); "back       $(At $h)" }
$r = Rect $h; Click ($r.r - 88) ($r.t + 20); "minimise   $(At $h)"; [void][W]::ShowWindow($h, 9); Start-Sleep 1; "restored   $(At $h)"
$r = Rect $h; Click ($r.r - 24) ($r.t + 20); Start-Sleep 2; $p.Refresh(); "closed     $($p.HasExited)"
if (-not $p.HasExited) { $p.Kill() }
