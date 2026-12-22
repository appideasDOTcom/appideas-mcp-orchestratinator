// bgjob-probe.mjs <scratch CLAUDE_CONFIG_DIR> [kill|close] : does claude.exe hold a Job object that has a desk's
// background work in it, and can a holder of a duplicate handle keep it past claude.exe's end and end it on cue?
// Real Claude Code, haiku, stream-json, hidden, scratch folder; ends only the pids it started or the job listed.
import { spawn, execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync, rmSync, readFileSync, existsSync, realpathSync } from 'node:fs';
import { join } from 'node:path'; import { tmpdir } from 'node:os';
const CFG = process.argv[2], HOW = process.argv[3] ?? 'kill', HERE = new URL('.', import.meta.url).pathname.replace(/^\//, '');
const ST = join(realpathSync(tmpdir()), 'bgjob-probe'); rmSync(ST, { recursive: true, force: true }); mkdirSync(join(ST, '.claude'), { recursive: true });
writeFileSync(join(ST, '.claude', 'settings.json'), JSON.stringify({ model: 'haiku', permissions: { allow: ['Bash', 'PowerShell'] } }));
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(ORCH_|CLAUDE|ANTHROPIC_API_KEY)/.test(k))); env.CLAUDE_CONFIG_DIR = CFG;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ps = (c) => { try { return execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', c], { encoding: 'utf8', windowsHide: true }).trim(); } catch { return ''; } };
const pings = () => ps(`Get-CimInstance Win32_Process -Filter "Name='PING.EXE'" | Where-Object { $_.CommandLine -match ' -n 9(07|08) ' } | ForEach-Object { "$($_.ProcessId):$($_.CommandLine)" }`).split(/\r?\n/).filter(Boolean);
const alive = (p) => { try { process.kill(p, 0); return true; } catch { return false; } };
const c = spawn('claude', ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--model', 'haiku', '--permission-mode', 'acceptEdits', '--allowedTools', 'Bash'], { cwd: ST, env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, shell: false });
let out = ''; c.stdout.on('data', (d) => { out += d; }); c.stderr.on('data', (d) => { out += d; });
const exe = () => ps(`Get-CimInstance Win32_Process -Filter "ParentProcessId=${c.pid}" | Where-Object Name -eq 'claude.exe' | ForEach-Object ProcessId`) || String(c.pid);
const OURS = join(ST, 'ours');
let made = null;
if (HOW.startsWith('route')) {
  made = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', join(HERE, 'jobmake.ps1'), '-ProcessId', String(c.pid), '-Ctl', OURS], { stdio: 'ignore', windowsHide: true });
  for (let i = 0; i < 60 && !existsSync(OURS + '.out'); i++) await sleep(250);
  console.log('our job: ' + readFileSync(OURS + '.out', 'utf8').trim());
}
const tell = async (f, w) => { writeFileSync(f, w); for (let i = 0; i < 20 && existsSync(f); i++) await sleep(250); await sleep(300); return readFileSync(f + '.out', 'utf8').trim(); };
const say = (t) => c.stdin.write(JSON.stringify({ type: 'user', message: { role: 'user', content: t } }) + '\n');
say('Run these two with the Bash tool, then reply DONE and nothing else: first `ping -n 907 127.0.0.1 > /dev/null &` as a plain command; second `ping -n 908 127.0.0.1` with run_in_background set to true.');
const t = Date.now(); while (!/"type":"result"/.test(out) && Date.now() - t < 180_000) await sleep(500);
const cp = Number(exe()); const before = pings();
console.log(`claude pid ${c.pid}, claude.exe ${cp}; result ${/"type":"result"/.test(out) ? 'seen' : 'NOT seen'}; pings: ${before.length}`); before.forEach((l) => console.log('  ' + l));
console.log('jobs claude.exe holds:'); console.log(execFileSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', join(HERE, 'jobsof.ps1'), '-ProcessId', String(cp)], { encoding: 'utf8', windowsHide: true }));
if (HOW === 'find') {
  const fj = (t) => execFileSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', join(HERE, 'findjob.ps1'), '-Target', t], { encoding: 'utf8', windowsHide: true }).trim();
  const ids = before.map((l) => Number(l.split(':')[0]));
  const tree = (p) => ps(`$q=@(${p}); $all=Get-CimInstance Win32_Process; $out=@(); while ($q.Count) { $n=$q[0]; $q=$q[1..($q.Count)]; $x=$all | ? ProcessId -eq $n; if ($x) { $out += "$($x.ProcessId)<-$($x.ParentProcessId) $($x.Name)" } }; $out -join '; '`);
  console.log('pings and their parents: ' + ids.map((p) => tree(p)).join(' | '));
  console.log('before the kill:\n' + fj([...ids, cp].join(',')));
  try { process.kill(cp, 'SIGKILL'); } catch {}
  await sleep(10_000);
  console.log(`+10 s after kill: claude.exe alive ${alive(cp)}; pings alive ${ids.map((p) => `${p}=${alive(p)}`).join(' ')}`);
  console.log('after the kill:\n' + fj(ids.join(',')));
  for (const p of [...ids, cp, c.pid]) if (alive(p)) { try { process.kill(p, 'SIGKILL'); console.log(`cleaned ${p}`); } catch {} }
  await sleep(2000); try { rmSync(ST, { recursive: true, force: true }); } catch (e) { console.log('folder: ' + e.code); } process.exit(0);
}
const ctl = join(ST, 'ctl'); const h = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', join(HERE, 'jobhold.ps1'), '-ProcessId', String(cp), '-Ctl', ctl], { stdio: 'ignore', windowsHide: true });
for (let i = 0; i < 60 && !existsSync(ctl + '.out'); i++) await sleep(500); console.log('holder: ' + readFileSync(ctl + '.out', 'utf8').trim());
if (HOW.startsWith('route')) console.log('our job before: ' + await tell(OURS, 'list'));
if (HOW === 'kill' || HOW === 'route-kill') { try { process.kill(cp, 'SIGKILL'); } catch {} } else c.stdin.end();
await sleep(10_000); const ids = before.map((l) => Number(l.split(':')[0]));
console.log(`+10 s after ${HOW}: claude.exe alive ${alive(cp)}; pings alive ${ids.map((p) => `${p}=${alive(p)}`).join(' ')}`);
writeFileSync(ctl, 'list'); await sleep(1500); console.log('holder: ' + readFileSync(ctl + '.out', 'utf8').trim());
if (HOW.startsWith('route')) console.log('our job after: ' + await tell(OURS, 'list'));
writeFileSync(ctl, 'end'); await sleep(2000); console.log('holder: ' + readFileSync(ctl + '.out', 'utf8').trim());
if (HOW.startsWith('route')) console.log('our job: ' + await tell(OURS, 'end'));
console.log(`after end: pings alive ${ids.map((p) => `${p}=${alive(p)}`).join(' ')}`);
await sleep(1500); for (const p of [...ids, cp, c.pid, h.pid, made?.pid].filter(Boolean)) if (alive(p)) { try { process.kill(p, 'SIGKILL'); console.log(`cleaned ${p}`); } catch {} }
await sleep(2000); try { rmSync(ST, { recursive: true, force: true }); } catch (e) { console.log('folder: ' + e.code); } process.exit(0);
