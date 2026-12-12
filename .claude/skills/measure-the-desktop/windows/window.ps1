# One app's windows by handle: list them front to back, bring one forward,
# picture it, click or type in it, close it. shot.ps1 pictures the desktop and
# press-keys.ps1 finds a window by title; this is for several windows whose
# titles are alike, as two VS Code windows on folders of one name are.
#
#   window.ps1 list  -Process Code                      z-order, handle, [FRONT], title
#   window.ps1 front -Hwnd 1769888                      ALT tap, then the front
#   window.ps1 shot  -Hwnd 1769888 -Out w.png           that window alone, covered or not
#   window.ps1 click -Hwnd 1769888 -X 515 -Y 306        in the PICTURE's pixels (same -Scale)
#   window.ps1 type  -Hwnd 1769888 -Text 'Duplicate As' [-Keys '{F1}' first]
#   window.ps1 close -Hwnd 1769888                      WM_CLOSE, as its x does
#
# click and type refuse unless that window is the foreground, and type checks
# before every character: what is sent goes to whatever is in front. Type
# sends one character every 40 ms, because VS Code's palette loses text sent
# at once. A window that puts up a dialog has a second handle: list again.
# Measured 2026-12-12 on VS Code 1.150 (core-windows, the 0.18.6 review).
[CmdletBinding(PositionalBinding = $false)]
param([Parameter(Mandatory, Position = 0)][ValidateSet('list', 'front', 'shot', 'click', 'type', 'close')][string]$Do,
  [string]$Process = '', [long]$Hwnd = 0, [string]$Out, [double]$X, [double]$Y, [string]$Text = '', [string]$Keys = '', [double]$Scale = 0.6)
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
Add-Type -AssemblyName System.Drawing, System.Windows.Forms
Add-Type @'
using System; using System.Text; using System.Collections.Generic; using System.Runtime.InteropServices;
public static class OrchWin {
  public delegate bool EnumProc(IntPtr h, IntPtr l); public struct Rect { public int L, T, R, B; }
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc f, IntPtr l);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out Rect r);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr h, IntPtr dc, uint flags);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint f, uint x, uint y, uint d, UIntPtr e);
  [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint f, UIntPtr e);
  public static List<string> List(string process) {
    var o = new List<string>(); int z = 0; IntPtr fg = GetForegroundWindow();
    EnumWindows((h, l) => {
      if (!IsWindowVisible(h)) return true;
      var s = new StringBuilder(512); GetWindowText(h, s, 512); if (s.Length == 0) return true;
      uint pid; GetWindowThreadProcessId(h, out pid); string name = "";
      try { name = System.Diagnostics.Process.GetProcessById((int)pid).ProcessName; } catch { }
      z++;
      if (process == "" || string.Equals(name, process, StringComparison.OrdinalIgnoreCase))
        o.Add("z" + z + " " + h + (h == fg ? " [FRONT]" : "") + (IsIconic(h) ? " [min]" : "") + "  " + name + "  " + s);
      return true;
    }, IntPtr.Zero);
    return o;
  }
}
'@
[void][OrchWin]::SetProcessDPIAware()   # without it a click lands off by the display's scaling
$h = [IntPtr]$Hwnd
if ($Do -ne 'list' -and $Hwnd -eq 0) { 'give -Hwnd (list prints them)'; exit 2 }
function Ok { [OrchWin]::GetForegroundWindow() -eq $h }
$r = New-Object OrchWin+Rect
switch ($Do) {
  'list' { [OrchWin]::List($Process) }
  'front' {
    # Already in front, the tap would open that window's own menu, which eats the
    # next character typed (seen: the first letter of eight gone).
    if (Ok) { 'in front'; exit 0 }
    [OrchWin]::keybd_event(0x12, 0, 0, [UIntPtr]::Zero); [OrchWin]::keybd_event(0x12, 0, 2, [UIntPtr]::Zero)
    [void][OrchWin]::SetForegroundWindow($h); Start-Sleep -Milliseconds 700
    if (Ok) { 'in front' } else { 'not in front'; exit 1 }
  }
  'shot' {
    if (-not $Out) { 'give -Out <png>'; exit 2 }
    if (-not [OrchWin]::GetWindowRect($h, [ref]$r)) { 'no such window'; exit 1 }
    $b = New-Object Drawing.Bitmap ($r.R - $r.L), ($r.B - $r.T); $g = [Drawing.Graphics]::FromImage($b)
    $dc = $g.GetHdc(); [void][OrchWin]::PrintWindow($h, $dc, 2); $g.ReleaseHdc($dc)
    $n = New-Object Drawing.Bitmap $b, ([int]($b.Width * $Scale)), ([int]($b.Height * $Scale))
    $n.Save($Out, [Drawing.Imaging.ImageFormat]::Png); "saved $Out $($n.Width)x$($n.Height)"
  }
  'click' {
    if (-not (Ok)) { 'refused: not the foreground'; exit 1 }
    [void][OrchWin]::GetWindowRect($h, [ref]$r)
    [void][OrchWin]::SetCursorPos([int]($r.L + $X / $Scale), [int]($r.T + $Y / $Scale)); Start-Sleep -Milliseconds 150
    [OrchWin]::mouse_event(2, 0, 0, 0, [UIntPtr]::Zero); [OrchWin]::mouse_event(4, 0, 0, 0, [UIntPtr]::Zero); 'clicked'
  }
  'type' {
    if (-not (Ok)) { 'refused: not the foreground'; exit 1 }
    if ($Keys) { [Windows.Forms.SendKeys]::SendWait($Keys); Start-Sleep -Milliseconds 900 }
    $sent = 0
    foreach ($c in $Text.ToCharArray()) {
      if (-not (Ok)) { "stopped after $sent characters: it lost the front"; exit 1 }
      $k = [string]$c; if ('+^%~(){}[]'.Contains($k)) { $k = "{$k}" }
      [Windows.Forms.SendKeys]::SendWait($k); $sent++; Start-Sleep -Milliseconds 40
    }
    "typed $sent"
  }
  'close' { [void][OrchWin]::PostMessage($h, 0x10, [IntPtr]::Zero, [IntPtr]::Zero); 'asked to close' }
}
