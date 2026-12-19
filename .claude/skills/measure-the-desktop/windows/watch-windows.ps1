# Every 100 ms: each visible top-level window whose process started after this watcher did. And
# every new process named conhost/cmd/powershell/pwsh/OpenConsole/WindowsTerminal/bash, with its parent.
param([string]$Out, [string]$StopFile)
Add-Type @'
using System; using System.Text; using System.Runtime.InteropServices; using System.Collections.Generic;
public static class W {
  public delegate bool P(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumWindows(P p, IntPtr l);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  public static List<string> Visible() {
    var r = new List<string>();
    EnumWindows((h, l) => { if (IsWindowVisible(h)) { uint pid; GetWindowThreadProcessId(h, out pid); var t = new StringBuilder(256); GetWindowText(h, t, 256); var c = new StringBuilder(256); GetClassName(h, c, 256); r.Add(pid + "|" + h + "|" + c + "|" + t); } return true; }, IntPtr.Zero);
    return r;
  }
}
'@
$start = Get-Date
$seenWin = @{}
$seenProc = @{}
foreach ($p in Get-Process) { $seenProc[$p.Id] = 1 }
foreach ($w in [W]::Visible()) { $seenWin[$w] = 1 }
"watching from $($start.ToString('HH:mm:ss.fff'))" | Out-File -FilePath $Out -Encoding utf8
$names = 'conhost','cmd','powershell','pwsh','OpenConsole','WindowsTerminal','bash','claude','node'
while (-not (Test-Path $StopFile)) {
  foreach ($w in [W]::Visible()) {
    if (-not $seenWin.ContainsKey($w)) {
      $seenWin[$w] = 1
      $wpid = [int]($w -split '\|')[0]
      $pr = Get-Process -Id $wpid -ErrorAction SilentlyContinue
      "{0} WINDOW pid={1} proc={2} started={3} | {4}" -f (Get-Date).ToString('HH:mm:ss.fff'), $wpid, $pr.ProcessName, $(if ($pr) { $pr.StartTime.ToString('HH:mm:ss.fff') } else { '?' }), $w | Out-File -FilePath $Out -Append -Encoding utf8
    }
  }
  foreach ($p in Get-Process -Name $names -ErrorAction SilentlyContinue) {
    if (-not $seenProc.ContainsKey($p.Id)) {
      $seenProc[$p.Id] = 1
      $par = (Get-CimInstance Win32_Process -Filter "ProcessId=$($p.Id)" -ErrorAction SilentlyContinue).ParentProcessId
      "{0} PROC {1} pid={2} parent={3} hwnd={4}" -f (Get-Date).ToString('HH:mm:ss.fff'), $p.ProcessName, $p.Id, $par, $p.MainWindowHandle | Out-File -FilePath $Out -Append -Encoding utf8
    }
  }
  Start-Sleep -Milliseconds 100
}
"stopped $((Get-Date).ToString('HH:mm:ss.fff'))" | Out-File -FilePath $Out -Append -Encoding utf8
