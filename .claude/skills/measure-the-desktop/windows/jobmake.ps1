# jobmake.ps1 -ProcessId <pid> -Ctl <file> : put <pid> in a new job of ours with no limits (so no breakaway), keep it.
# Writes "made ..." to <file>.out; then "list" rewrites the pids, "end" TerminateJobObject and exits, "quit" closes and exits.
param([Parameter(Mandatory)][int]$ProcessId, [Parameter(Mandatory)][string]$Ctl)
Add-Type @'
using System; using System.Runtime.InteropServices; using System.Collections.Generic;
public static class JobMake {
  [DllImport("kernel32.dll", SetLastError=true, CharSet=CharSet.Unicode)] public static extern IntPtr CreateJobObject(IntPtr a, string n);
  [DllImport("kernel32.dll", SetLastError=true)] public static extern IntPtr OpenProcess(int a, bool i, int p);
  [DllImport("kernel32.dll", SetLastError=true)] public static extern bool AssignProcessToJobObject(IntPtr j, IntPtr p);
  [DllImport("kernel32.dll", SetLastError=true)] public static extern bool TerminateJobObject(IntPtr j, uint c);
  [DllImport("kernel32.dll")] public static extern bool CloseHandle(IntPtr h);
  [DllImport("kernel32.dll", SetLastError=true)] static extern bool QueryInformationJobObject(IntPtr j, int c, IntPtr b, int l, out int r);
  public static string Pids(IntPtr d) { int r; var li = Marshal.AllocHGlobal(8 + 8 * 4096); string s = "?";
    if (QueryInformationJobObject(d, 3, li, 8 + 8 * 4096, out r)) { int c = Marshal.ReadInt32(li, 4); var ids = new List<string>(); for (int k = 0; k < c; k++) ids.Add(Marshal.ReadInt64(li, 8 + 8 * k).ToString()); s = string.Join(",", ids); }
    Marshal.FreeHGlobal(li); return s; } }
'@
$j = [JobMake]::CreateJobObject([IntPtr]::Zero, $null); $p = [JobMake]::OpenProcess(0x0101, $false, $ProcessId)
$ok = [JobMake]::AssignProcessToJobObject($j, $p); $err = [Runtime.InteropServices.Marshal]::GetLastWin32Error(); [void][JobMake]::CloseHandle($p)
Set-Content -Encoding ascii "$Ctl.out" "made assign=$ok err=$err pids=$([JobMake]::Pids($j))"
while ($true) { Start-Sleep -Milliseconds 300; if (-not (Test-Path $Ctl)) { continue }; $c = (Get-Content $Ctl -Raw).Trim(); Remove-Item $Ctl
  if ($c -eq 'list') { Set-Content -Encoding ascii "$Ctl.out" "list pids=$([JobMake]::Pids($j))" }
  elseif ($c -eq 'end') { [void][JobMake]::TerminateJobObject($j, 1); Set-Content -Encoding ascii "$Ctl.out" "ended pids=$([JobMake]::Pids($j))"; break }
  elseif ($c -eq 'quit') { [void][JobMake]::CloseHandle($j); Set-Content -Encoding ascii "$Ctl.out" 'quit'; break } }
