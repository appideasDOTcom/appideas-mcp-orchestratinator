using System; using System.IO; using System.Text; using System.Threading; using System.Diagnostics; using System.Runtime.InteropServices;
static class R {
  [StructLayout(LayoutKind.Sequential)] struct PBI { public IntPtr a; public IntPtr b; public IntPtr c; public IntPtr d; public IntPtr id; public IntPtr parent; }
  [DllImport("ntdll.dll")] static extern int NtQueryInformationProcess(IntPtr h, int c, ref PBI p, int l, out int r);
  static string J(string s) { if (s == null) return "null"; var b = new StringBuilder("\""); foreach (char c in s) { if (c == '"' || c == '\\') b.Append('\\').Append(c); else if (c < 32 || c > 126) b.Append("\\u").Append(((int)c).ToString("x4")); else b.Append(c); } return b.Append('"').ToString(); }
  static string Up() { var o = new StringBuilder(); try { var p = Process.GetCurrentProcess(); for (int i = 0; i < 5; i++) { var x = new PBI(); int r; if (NtQueryInformationProcess(p.Handle, 0, ref x, Marshal.SizeOf(x), out r) != 0) break; p = Process.GetProcessById(x.parent.ToInt32()); o.Append(p.ProcessName).Append(' ').Append(p.Id).Append(" < "); } } catch { } return o.ToString(); }
  static void Pump(Stream i, Stream o) { var b = new byte[65536]; int n; try { while ((n = i.Read(b, 0, b.Length)) > 0) { o.Write(b, 0, n); o.Flush(); } } catch { } }
  static int Main(string[] a) {
    string me = Process.GetCurrentProcess().MainModule.FileName; string dir = Path.GetDirectoryName(me);
    string cfg = Environment.GetEnvironmentVariable("CLAUDE_CONFIG_DIR");
    string id = null; for (int i = 0; i + 1 < a.Length; i++) if (a[i] == "--resume") id = a[i + 1];
    string home = cfg ?? Path.Combine(Environment.GetEnvironmentVariable("USERPROFILE") ?? "", ".claude");
    bool found = false; try { if (id != null) found = Directory.GetFiles(Path.Combine(home, "projects"), id + ".jsonl", SearchOption.AllDirectories).Length > 0; } catch { }
    string[] q = new string[a.Length]; for (int i = 0; i < a.Length; i++) q[i] = J(a[i]);
    string line = "{\"at\":" + J(DateTime.UtcNow.ToString("o")) + ",\"exe\":" + J(Path.GetFileName(me)) + ",\"pid\":" + Process.GetCurrentProcess().Id + ",\"argv\":[" + string.Join(",", q) + "],\"cwd\":" + J(Environment.CurrentDirectory) + ",\"CLAUDE_CONFIG_DIR\":" + J(cfg) + ",\"RIG_MARK\":" + J(Environment.GetEnvironmentVariable("RIG_MARK")) + ",\"WT_SESSION\":" + (Environment.GetEnvironmentVariable("WT_SESSION") != null ? "true" : "false") + ",\"conversation_found\":" + (found ? "true" : "false") + ",\"parents\":" + J(Up()) + "}\r\n";
    for (int i = 0; i < 20; i++) { try { File.AppendAllText(Path.Combine(dir, "record.jsonl"), line); break; } catch { Thread.Sleep(50); } }
    if (a.Length > 0 && a[0] == "agents") { Console.Write("[]"); return 0; }
    if (a.Length > 0 && a[0] == "--version") { Console.WriteLine("2.1.358 (Claude Code)"); return 0; }
    if (a.Length > 0 && a[0] == "auth") { Console.WriteLine("{\"loggedIn\":true,\"authMethod\":\"claude.ai\"}"); return 0; }
    if (a.Length > 0 && a[0] == "-p") { var s = new ProcessStartInfo(Environment.GetEnvironmentVariable("RIG_NODE")); s.UseShellExecute = false; s.Arguments = "\"" + Environment.GetEnvironmentVariable("RIG_CJS") + "\" " + string.Join(" ", Array.ConvertAll(a, x => "\"" + x.Replace("\\", "\\\\").Replace("\"", "\\\"") + "\"")); s.RedirectStandardInput = true; s.RedirectStandardOutput = true; s.CreateNoWindow = true; var p = Process.Start(s); var t = new Thread(() => { Pump(Console.OpenStandardInput(), p.StandardInput.BaseStream); try { p.StandardInput.Close(); } catch { } }); t.IsBackground = true; t.Start(); Pump(p.StandardOutput.BaseStream, Console.OpenStandardOutput()); p.WaitForExit(); return p.ExitCode; }
    if (a.Length > 0 && a[0] == "hold") { Console.WriteLine("A test window of core-windows (OR-225). It closes by itself."); Thread.Sleep(int.Parse(a[1])); return 0; }
    if (id != null && Environment.GetEnvironmentVariable("WT_SESSION") != null) { Console.WriteLine("A test window of core-windows (OR-225). It closes by itself."); Thread.Sleep(7000); return 0; }
    return id != null ? 0 : 2;
  }
}
