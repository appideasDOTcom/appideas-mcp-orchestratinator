# findjob.ps1 -Target <pid>[,<pid>] : every Job object on this machine (that this user can open) holding a target,
# by the processes holding a handle to it. Read-only: each handle is duplicated, queried and closed.
param([Parameter(Mandatory)][string]$Target)
Add-Type @'
using System; using System.Runtime.InteropServices; using System.Collections.Generic;
public static class FindJob {
  [DllImport("ntdll.dll")] static extern int NtQuerySystemInformation(int c, IntPtr b, int l, out int r);
  [DllImport("kernel32.dll", SetLastError=true)] static extern IntPtr OpenProcess(int a, bool i, int p);
  [DllImport("kernel32.dll")] static extern IntPtr GetCurrentProcess();
  [DllImport("kernel32.dll")] static extern int GetCurrentProcessId();
  [DllImport("kernel32.dll", SetLastError=true)] static extern bool DuplicateHandle(IntPtr sp, IntPtr sh, IntPtr tp, out IntPtr th, int a, bool i, int o);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
  [DllImport("kernel32.dll", SetLastError=true, CharSet=CharSet.Unicode)] static extern IntPtr CreateJobObject(IntPtr a, string n);
  [DllImport("kernel32.dll", SetLastError=true)] static extern bool QueryInformationJobObject(IntPtr j, int c, IntPtr b, int l, out int r);
  [DllImport("kernel32.dll")] static extern bool IsProcessInJob(IntPtr p, IntPtr j, out bool r);
  public static List<string> Find(int[] targets) {
    var o = new List<string>(); int len = 1 << 24, r; IntPtr buf;
    IntPtr mine = CreateJobObject(IntPtr.Zero, null); int me = GetCurrentProcessId();
    while (true) { buf = Marshal.AllocHGlobal(len); int s = NtQuerySystemInformation(64, buf, len, out r); if (s == 0) break; Marshal.FreeHGlobal(buf); if (s != unchecked((int)0xC0000004)) throw new Exception("query " + s); len *= 2; }
    long n = Marshal.ReadInt64(buf); int jobType = -1;
    for (long i = 0; i < n; i++) { IntPtr e = buf + 16 + (int)(i * 40); if (Marshal.ReadInt64(e, 8) == me && Marshal.ReadInt64(e, 16) == mine.ToInt64()) { jobType = Marshal.ReadInt16(e, 30); break; } }
    if (jobType < 0) throw new Exception("job type not found");
    var tp = new Dictionary<int, IntPtr>(); foreach (var t in targets) { var h = OpenProcess(0x1000, false, t); if (h != IntPtr.Zero) tp[t] = h; else o.Add("target " + t + ": cannot open"); }
    var procs = new Dictionary<long, IntPtr>(); var seen = new HashSet<string>();
    for (long i = 0; i < n; i++) {
      IntPtr e = buf + 16 + (int)(i * 40); if (Marshal.ReadInt16(e, 30) != jobType) continue;
      long pid = Marshal.ReadInt64(e, 8); if (pid == me) continue; IntPtr src;
      if (!procs.TryGetValue(pid, out src)) { src = OpenProcess(0x0040, false, (int)pid); procs[pid] = src; }
      if (src == IntPtr.Zero) continue; IntPtr d;
      if (!DuplicateHandle(src, new IntPtr(Marshal.ReadInt64(e, 16)), GetCurrentProcess(), out d, 0x0004, false, 0)) continue;
      foreach (var kv in tp) { bool inj; if (IsProcessInJob(kv.Value, d, out inj) && inj) {
          var li = Marshal.AllocHGlobal(8 + 8 * 4096); string ids = "?"; if (QueryInformationJobObject(d, 3, li, 8 + 8 * 4096, out r)) { int c = Marshal.ReadInt32(li, 4); var l = new List<string>(); for (int k = 0; k < c; k++) l.Add(Marshal.ReadInt64(li, 8 + 8 * k).ToString()); ids = string.Join(",", l); }
          Marshal.FreeHGlobal(li); var ex = Marshal.AllocHGlobal(144); string lim = "?"; if (QueryInformationJobObject(d, 9, ex, 144, out r)) lim = "0x" + Marshal.ReadInt32(ex, 16).ToString("x"); Marshal.FreeHGlobal(ex);
          o.Add("target " + kv.Key + " in a job held by pid " + pid + " (handle 0x" + Marshal.ReadInt64(e, 16).ToString("x") + ", object 0x" + Marshal.ReadInt64(e, 0).ToString("x") + ") limits " + lim + " pids " + ids); } }
      CloseHandle(d);
    }
    foreach (var h in procs.Values) if (h != IntPtr.Zero) CloseHandle(h); foreach (var h in tp.Values) CloseHandle(h); CloseHandle(mine); Marshal.FreeHGlobal(buf);
    if (o.Count == 0) o.Add("no job this user can open holds the targets"); return o; } }
'@
[FindJob]::Find(($Target -split ',' | ForEach-Object { [int]$_ }))
