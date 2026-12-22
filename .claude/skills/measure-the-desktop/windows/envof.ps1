# envof.ps1 -ProcessId <pid> [-Names ORCH_AGENT,ORCH_DESK_CONFIG] : another process's environment, read-only, from its PEB (x64).
param([Parameter(Mandatory)][int]$ProcessId,[string[]]$Names)
Add-Type @'
using System; using System.Runtime.InteropServices; using System.Text;
public static class EnvOf {
  [DllImport("kernel32.dll")] static extern IntPtr OpenProcess(int a, bool i, int p);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
  [DllImport("kernel32.dll")] static extern bool ReadProcessMemory(IntPtr h, IntPtr a, byte[] b, IntPtr n, out IntPtr r);
  [DllImport("ntdll.dll")] static extern int NtQueryInformationProcess(IntPtr h, int c, byte[] i, int l, out int r);
  static long Q(IntPtr h, long a) { var b = new byte[8]; IntPtr r; if (!ReadProcessMemory(h, new IntPtr(a), b, new IntPtr(8), out r)) throw new Exception("read " + Marshal.GetLastWin32Error()); return BitConverter.ToInt64(b, 0); }
  public static string Read(int pid) {
    var h = OpenProcess(0x0410, false, pid); if (h == IntPtr.Zero) throw new Exception("open " + Marshal.GetLastWin32Error());
    try {
      var pbi = new byte[48]; int rl; int s = NtQueryInformationProcess(h, 0, pbi, 48, out rl); if (s != 0) throw new Exception("query " + s);
      long peb = BitConverter.ToInt64(pbi, 8), pp = Q(h, peb + 0x20), env = Q(h, pp + 0x80), size = Q(h, pp + 0x3F0);
      var b = new byte[size]; IntPtr r; if (!ReadProcessMemory(h, new IntPtr(env), b, new IntPtr(size), out r)) throw new Exception("env " + Marshal.GetLastWin32Error());
      return Encoding.Unicode.GetString(b, 0, (int)r);
    } finally { CloseHandle(h); } } }
'@
if ($Names) { $Names = @($Names | ForEach-Object { $_ -split "," }) }
$vars = [EnvOf]::Read($ProcessId).Split([char]0) | Where-Object { $_ -match '^[^=]+=' }
if ($Names) { $vars | Where-Object { $n = $_.Split('=')[0]; $Names -contains $n } } else { $vars }
