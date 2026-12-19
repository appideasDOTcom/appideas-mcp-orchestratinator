// Which Bash-tool children outlive a desk stopped as the host stops one
// (Agent.kill: taskkill /PID <pid> /T /F), without Claude Code: a root node
// process stands in for Claude Code and runs each command through Git Bash as
// a tool call does (bash -c, waits for it, stays alive). For 0.19.9's P18;
// measured 2026-12-19 by core-windows: every `&` form escapes (its bash exits
// first, so /T never reaches the child), every foreground call is ended.
// node bash-escape-win.mjs            (Windows, Git Bash installed)
import { spawn, execFileSync } from 'node:child_process';

const BASH = process.env.P18_BASH ?? 'C:/Program Files/Git/bin/bash.exe';
if (process.argv[2] === 'root') {
  const cmds = JSON.parse(process.argv[3]);
  const one = (c) => new Promise((res) => { const p = spawn(BASH, ['-c', c], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }); p.stdout.resume(); p.stderr.resume(); const t = setTimeout(res, 8000); p.on('exit', () => { clearTimeout(t); res(); }); });
  for (const c of cmds) await one(c);
  // A tool call still running when the stop comes: the foreground one.
  spawn(BASH, ['-c', 'sleep 6030'], { stdio: 'ignore', windowsHide: true });
  process.stdout.write('ready\n');
  setInterval(() => {}, 1e6);
} else {
  // Each command's process is named by a unique sleep length; the clean-up
  // below ends only pids this run saw descend from its own root, never a
  // process picked by its command line (2026-12-19: a loose match ended two
  // of the person's Chrome processes).
  const cmds = [
    'sleep 6011 &',
    'nohup sleep 6012 >/dev/null 2>&1 &',
    '(exec sleep 6013) &',
    'sleep 6014 & disown',
    'node -e "setTimeout(()=>{},6015000)" &',
    'powershell -NoProfile -Command "Start-Sleep 6016" &',
    'exec sleep 6018',
    'node -e "setTimeout(()=>{},6019000)"',
  ];
  const ps = (s) => execFileSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', s], { windowsHide: true, encoding: 'utf8' });
  const table = () => JSON.parse(ps('Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,Name,CommandLine,@{n="Start";e={$_.CreationDate.ToFileTimeUtc()}} | ConvertTo-Json -Compress')).map((p) => ({ pid: p.ProcessId, ppid: p.ParentProcessId, name: p.Name, cmd: p.CommandLine ?? '', start: p.Start }));
  const before0 = new Set(table().map((p) => `${p.pid}:${p.start}`));
  const root = spawn(process.execPath, [process.argv[1], 'root', JSON.stringify(cmds)], { stdio: ['ignore', 'pipe', 'inherit'], windowsHide: true });
  await new Promise((r) => root.stdout.on('data', (d) => { if (/ready/.test(d)) r(); }));
  await new Promise((r) => setTimeout(r, 2500));
  const before = table();
  // Ours: every process that did not exist before the run and whose chain of
  // parents reaches the root, or reached it while it ran (a bash that has
  // exited leaves its child's parent pid pointing at a process now gone).
  const fresh = before.filter((p) => !before0.has(`${p.pid}:${p.start}`));
  const freshPids = new Set(fresh.map((p) => p.pid));
  const inTree = new Set([root.pid]);
  for (let grew = true; grew;) { grew = false; for (const p of before) if (inTree.has(p.ppid) && !inTree.has(p.pid)) { inTree.add(p.pid); grew = true; } }
  const isOurs = (p) => freshPids.has(p.pid) && /^(sleep|node|powershell|bash)\.exe$/i.test(p.name) && /60(1\d|30)/.test(p.cmd);
  const ours = fresh.filter(isOurs);
  console.log('root', root.pid);
  for (const p of ours) console.log('BEFORE', p.pid, 'ppid', p.ppid, inTree.has(p.pid) ? 'in-tree' : 'OUTSIDE (parent gone)', p.name, p.cmd.replace(/\s+/g, ' ').slice(0, 80));
  execFileSync('taskkill', ['/PID', String(root.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
  await new Promise((r) => setTimeout(r, 3000));
  const after = table();
  const left = after.filter((p) => ours.some((o) => o.pid === p.pid && o.start === p.start));
  for (const p of left) console.log('LEFT  ', p.pid, 'ppid', p.ppid, p.name, p.cmd.replace(/\s+/g, ' ').slice(0, 80));
  console.log('left', left.length, 'of', ours.length);
  for (const p of left) { try { execFileSync('taskkill', ['/PID', String(p.pid), '/F'], { windowsHide: true, stdio: 'ignore' }); } catch { /* gone */ } }
  const again = table().filter((p) => ours.some((o) => o.pid === p.pid && o.start === p.start));
  console.log('after clean-up', again.length);
}
