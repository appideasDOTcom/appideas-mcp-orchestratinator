import { execFile, fork } from 'node:child_process'; import { readFileSync, rmSync } from 'node:fs'; import { dirname, join, resolve } from 'node:path'; import { fileURLToPath } from 'node:url';
export const HERE = dirname(fileURLToPath(import.meta.url)); export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const alive = (p) => { try { process.kill(p, 0); return true; } catch { return false; } };
export const [tree, node = process.execPath] = process.argv.slice(2);
const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(ORCH_|CLAUDE|NODE_OPTIONS$)/i.test(k)));
export const ps = (s) => new Promise((ok, no) => execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', s], { encoding: 'utf8', windowsHide: true, maxBuffer: 1e8 }, (e, o) => (e ? no(e) : ok(o.trim()))));
export const under = async (pids) => JSON.parse(await ps(`$s=@(${pids.join(',')}); ConvertTo-Json -Compress @(Get-CimInstance Win32_Process | ? { $s -contains $_.ProcessId -or $s -contains $_.ParentProcessId } | % { [pscustomobject]@{ pid=$_.ProcessId; parent=$_.ParentProcessId; name=$_.Name; ws=[math]::Round($_.WorkingSetSize/1MB,1) } })`));
export const windowsOf = async (pids) => { const all = (await ps(`Add-Type 'using System; using System.Collections.Generic; using System.Runtime.InteropServices; public static class W { delegate bool P(IntPtr h, IntPtr l); [DllImport("user32.dll")] static extern bool EnumWindows(P p, IntPtr l); [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h); [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint p); public static string All() { var r = new List<string>(); EnumWindows((h, l) => { uint p; GetWindowThreadProcessId(h, out p); r.Add(p + ":" + (IsWindowVisible(h) ? "visible" : "hidden")); return true; }, IntPtr.Zero); return string.Join(",", r); } }'; [W]::All()`)).split(','); return { on_the_desktop: all.length, of_the_copies: all.filter((w) => pids.includes(Number(w.split(':')[0]))) }; };
export const jobsOf = (pids) => ps(`& ([scriptblock]::Create([IO.File]::ReadAllText('${join(resolve(tree), '.claude/skills/measure-the-desktop/windows/findjob.ps1')}'))) -Target '${pids.join(',')}'`).then((s) => s.split(/\r?\n/));
export const gone = async (pids, ms = 6000) => { const t = performance.now(); while (performance.now() - t < ms) { if (!pids.some(alive)) return Math.round(performance.now() - t); await sleep(5); } return `STILL THERE ${pids.filter(alive)}`; };
export async function up(modes) {
  const h = fork(join(HERE, 'host.mjs'), [tree, node, modes.join(',')], { env: { ...clean, ...JSON.parse(process.env.KEPT_ENV ?? '{}') }, windowsHide: true, silent: true });
  const u = { h, log: '', copies: [], left: [], n: 0, re: 0 }; const waits = new Map();
  for (const s of [h.stdout, h.stderr]) s.on('data', (d) => { u.log += d; });
  u.exit = new Promise((r) => h.once('exit', r));
  await new Promise((ok, no) => { h.on('message', (m) => { if (m.kind === 'up') { Object.assign(u, m); ok(); } else if (m.kind === 'bad') no(new Error(JSON.stringify(m) + u.log)); else if (m.kind === 'copy') u.copies.push(m); else if (m.kind === 'left') u.left.push(m); else waits.get(m.re)?.(m); }); u.exit.then((c) => no(new Error(`stand-in ended ${c}: ${u.log}`))); });
  u.ask = (o) => new Promise((r) => { const re = ++u.re; waits.set(re, r); h.send({ ...o, re }); });
  u.events = async (count, gap) => { for (let i = 0; i < count; i++) { h.send({ do: 'event', n: u.n++ }); await sleep(gap); } };
  u.standing = () => u.copies.filter((c) => !u.left.some((l) => l.pid === c.pid));
  u.tidy = async () => { if (h.exitCode === null && h.signalCode === null) h.kill('SIGKILL'); await u.exit; await sleep(200); rmSync(u.data, { recursive: true, force: true }); };
  return u;
}
