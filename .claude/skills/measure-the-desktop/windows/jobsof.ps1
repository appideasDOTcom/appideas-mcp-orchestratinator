# jobsof.ps1 -ProcessId <pid> : the Job objects a process holds handles to, and the pids in each. Read-only:
# each handle is duplicated into this process, queried, and the duplicate closed.
param([Parameter(Mandatory)][int]$ProcessId)
Add-Type @'
using System; using System.Runtime.InteropServices; using System.Collections.Generic;
public static class JobsOf {
  [DllImport("ntdll.dll")] static extern int NtQuerySystemInformation(int c, IntPtr b, int l, out int r);
  [DllImport("kernel32.dll", SetLastError=true)] static extern IntPtr OpenProcess(int a, bool i, int p);
  [DllImport("kernel32.dll")] static extern IntPtr GetCurrentProcess();
  [DllImport("kernel32.dll", SetLastError=true)] static extern bool DuplicateHandle(IntPtr sp, IntPtr sh, IntPtr tp, out IntPtr th, int a, bool i, int o);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
  [DllImport("kernel32.dll", SetLastError=true)] static extern bool QueryInformationJobObject(IntPtr j, int c, IntPtr b, int l, out int r);
  [DllImport("kernel32.dll")] static extern bool IsProcessInJob(IntPtr p, IntPtr j, out bool r);
  public static List<string> Read(int pid) {
    var o = new List<string>(); int len = 1 << 24, r; IntPtr buf;
    while (true) { buf = Marshal.AllocHGlobal(len); int s = NtQuerySystemInformation(64, buf, len, out r); if (s == 0) break; Marshal.FreeHGlobal(buf); if (s != unchecked((int)0xC0000004)) throw new Exception("query " + s); len *= 2; }
    try {
      long n = Marshal.ReadInt64(buf); var src = OpenProcess(0x0040 | 0x0400, false, pid); if (src == IntPtr.Zero) throw new Exception("open " + Marshal.GetLastWin32Error());
      var self = GetCurrentProcess(); bool inAny; IsProcessInJob(src, IntPtr.Zero, out inAny); o.Add("in a job: " + inAny);
      for (long i = 0; i < n; i++) {
        IntPtr e = buf + 16 + (int)(i * 40);
        if (Marshal.ReadInt64(e, 8) != pid) continue;
        IntPtr hv = new IntPtr(Marshal.ReadInt64(e, 16)); IntPtr d;
        if (!DuplicateHandle(src, hv, self, out d, 0x0004 | 0x0008, false, 0)) continue; // JOB_OBJECT_QUERY | JOB_OBJECT_TERMINATE... only a job accepts these as a whole
        var li = Marshal.AllocHGlobal(8 + 8 * 4096);
        if (QueryInformationJobObject(d, 3, li, 8 + 8 * 4096, out r)) {
          int cnt = Marshal.ReadInt32(li, 4); var ids = new List<string>(); for (int k = 0; k < cnt; k++) ids.Add(Marshal.ReadInt64(li, 8 + 8 * k).ToString());
          bool me; IsProcessInJob(src, d, out me);
          var ext = Marshal.AllocHGlobal(144); string lim = "?"; if (QueryInformationJobObject(d, 9, ext, 144, out r)) lim = "0x" + Marshal.ReadInt32(ext, 16).ToString("x");
          Marshal.FreeHGlobal(ext);
          o.Add("job handle 0x" + hv.ToInt64().ToString("x") + " limits " + lim + " holds this process: " + me + " pids: " + string.Join(",", ids));
        }
        Marshal.FreeHGlobal(li); CloseHandle(d);
      }
      CloseHandle(src);
    } finally { Marshal.FreeHGlobal(buf); }
    return o; } }
'@
[JobsOf]::Read($ProcessId)
