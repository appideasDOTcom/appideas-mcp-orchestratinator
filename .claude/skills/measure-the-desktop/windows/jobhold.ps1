# jobhold.ps1 -ProcessId <pid> -Ctl <file> : duplicate every Job handle <pid> holds into this process and keep them.
# Writes "held <n>: <handle>=<pids>;..." to <file>.out, then polls <file>: "list" rewrites the pids, "end" calls
# TerminateJobObject on each held job and exits, "quit" closes the duplicates and exits.
param([Parameter(Mandatory)][int]$ProcessId, [Parameter(Mandatory)][string]$Ctl)
Add-Type @'
using System; using System.Runtime.InteropServices; using System.Collections.Generic;
public static class JobHold {
  [DllImport("ntdll.dll")] static extern int NtQuerySystemInformation(int c, IntPtr b, int l, out int r);
  [DllImport("kernel32.dll", SetLastError=true)] static extern IntPtr OpenProcess(int a, bool i, int p);
  [DllImport("kernel32.dll")] static extern IntPtr GetCurrentProcess();
  [DllImport("kernel32.dll", SetLastError=true)] static extern bool DuplicateHandle(IntPtr sp, IntPtr sh, IntPtr tp, out IntPtr th, int a, bool i, int o);
  [DllImport("kernel32.dll")] public static extern bool CloseHandle(IntPtr h);
  [DllImport("kernel32.dll", SetLastError=true)] static extern bool QueryInformationJobObject(IntPtr j, int c, IntPtr b, int l, out int r);
  [DllImport("kernel32.dll", SetLastError=true)] public static extern bool TerminateJobObject(IntPtr j, uint code);
  public static List<IntPtr> Held = new List<IntPtr>();
  public static string Pids(IntPtr d) { int r; var li = Marshal.AllocHGlobal(8 + 8 * 4096); string s = "?";
    if (QueryInformationJobObject(d, 3, li, 8 + 8 * 4096, out r)) { int c = Marshal.ReadInt32(li, 4); var ids = new List<string>(); for (int k = 0; k < c; k++) ids.Add(Marshal.ReadInt64(li, 8 + 8 * k).ToString()); s = string.Join(",", ids); }
    Marshal.FreeHGlobal(li); return s; }
  public static string Limits(IntPtr d) { int r; var e = Marshal.AllocHGlobal(144); string s = "?"; if (QueryInformationJobObject(d, 9, e, 144, out r)) s = "0x" + Marshal.ReadInt32(e, 16).ToString("x"); Marshal.FreeHGlobal(e); return s; }
  public static void Take(int pid) {
    int len = 1 << 24, r; IntPtr buf;
    while (true) { buf = Marshal.AllocHGlobal(len); int s = NtQuerySystemInformation(64, buf, len, out r); if (s == 0) break; Marshal.FreeHGlobal(buf); if (s != unchecked((int)0xC0000004)) throw new Exception("query " + s); len *= 2; }
    var src = OpenProcess(0x0040, false, pid); if (src == IntPtr.Zero) throw new Exception("open " + Marshal.GetLastWin32Error());
    long n = Marshal.ReadInt64(buf);
    for (long i = 0; i < n; i++) { IntPtr e = buf + 16 + (int)(i * 40); if (Marshal.ReadInt64(e, 8) != pid) continue;
      IntPtr d; if (!DuplicateHandle(src, new IntPtr(Marshal.ReadInt64(e, 16)), GetCurrentProcess(), out d, 0x0004 | 0x0008, false, 0)) continue;
      int rr; var li = Marshal.AllocHGlobal(16); if (QueryInformationJobObject(d, 3, li, 16, out rr) || Marshal.GetLastWin32Error() == 234) Held.Add(d); else CloseHandle(d); Marshal.FreeHGlobal(li); }
    CloseHandle(src); Marshal.FreeHGlobal(buf); } }
'@
function Write-State($tag) { $s = ($([JobHold]::Held) | ForEach-Object { "{0}[{1}]={2}" -f $_, [JobHold]::Limits($_), [JobHold]::Pids($_) }) -join ';'; Set-Content -Encoding ascii "$Ctl.out" "$tag $([JobHold]::Held.Count): $s" }
[JobHold]::Take($ProcessId); Write-State 'held'
while ($true) { Start-Sleep -Milliseconds 300; if (-not (Test-Path $Ctl)) { continue }; $c = (Get-Content $Ctl -Raw).Trim(); Remove-Item $Ctl
  if ($c -eq 'list') { Write-State 'list' }
  elseif ($c -eq 'end') { foreach ($h in [JobHold]::Held) { [void][JobHold]::TerminateJobObject($h, 1) }; Write-State 'ended'; break }
  elseif ($c -eq 'quit') { foreach ($h in [JobHold]::Held) { [void][JobHold]::CloseHandle($h) }; Set-Content -Encoding ascii "$Ctl.out" 'quit'; break } }
