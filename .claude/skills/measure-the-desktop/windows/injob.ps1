param([uint32]$Desk, [uint32]$Target)
# Is $Target in the desk's job (Local\orchestratinator-desk-<Desk>), and in any job?
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class QJob {
  [DllImport("kernel32.dll", SetLastError=true, CharSet=CharSet.Unicode)] public static extern IntPtr OpenJobObject(uint acc, bool inh, string n);
  [DllImport("kernel32.dll", SetLastError=true)] public static extern IntPtr OpenProcess(uint acc, bool inh, uint pid);
  [DllImport("kernel32.dll", SetLastError=true)] public static extern bool IsProcessInJob(IntPtr p, IntPtr j, out bool r);
  [DllImport("kernel32.dll")] public static extern bool CloseHandle(IntPtr h);
  public static string Check(uint desk, uint target) {
    IntPtr p = OpenProcess(0x1000, false, target);
    if (p == IntPtr.Zero) return "no process";
    bool any; IsProcessInJob(p, IntPtr.Zero, out any);
    IntPtr j = OpenJobObject(0x0004, false, "Local\\orchestratinator-desk-" + desk);
    string ours;
    if (j == IntPtr.Zero) ours = "our job not found (" + Marshal.GetLastWin32Error() + ")";
    else { bool r; IsProcessInJob(p, j, out r); ours = r ? "in OUR job" : "NOT in our job"; CloseHandle(j); }
    CloseHandle(p);
    return ours + ", in any job: " + any;
  }
}
"@
[QJob]::Check($Desk, $Target)
