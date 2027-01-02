// What End task on the installed host does to a desk's messages (0.19.7, item 6),
// in the installed shape: a throwaway hidden scheduled task with install.ps1's
// settings runs conhost --headless node <wrapper>, which sets the host's env and
// imports a copy of the tree's host/supervise.mjs; supervise starts the host, the
// host the desk, each as the installed ones do. Then: a long turn with a message
// queued behind it, Stop-Process -Force on the host (Task Manager's End task),
// supervise starts it again, and the board is read; the next message; last,
// supervise's own stop (its stop file), and the task is unregistered.
//
//   node .claude\skills\measure-the-desktop\windows\installed-host-kill.mjs [tree] [port]
//
// tree: a core tree with node_modules (this repo by default). port: the scratch
// board's, 8989 by default. Claude Code on haiku, nothing on screen.
//
// The copy of supervise.mjs is written into the scratch folder, with its own
// folder (DIR) and its HERE moved: the real DIR is ~/.orchestratinator, where
// the installed host keeps its log and its stop file, and the lock and the stop
// file are moved by their own variables, so the installed host is never read,
// written or stopped. Stop-ScheduledTask is not the kill here: on this task it
// ends only conhost, and supervise, the host and the desks live on (measured).
// Measured on 9db898f: the desk outlives the host, the restarted host takes it
// up ("was left running by an earlier run of this host"), the queued message is
// answered and no note is left. Leaves the probe folder's entry in
// ~/.claude.json and its transcripts in ~/.claude/projects (named at the end):
// remove them after. core-windows, 2026-12-19.
import { readFileSync, writeFileSync, mkdirSync, openSync, mkdtempSync } from 'node:fs';
import { execFileSync, spawn } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { tmpdir, homedir } from 'node:os';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';

if (process.platform !== 'win32') { console.error('This is the Windows probe; on a Mac run measure-a-real-window/host-kill-probe.sh.'); process.exit(2); }
const TREE = resolve(process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..'));
const PORT = Number(process.argv[3] ?? 8989);
if ([8787, 6724].includes(PORT)) { console.log('refusing: live board'); process.exit(2); }
const TASK = 'orch-probe-installed-host-kill';
const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(ORCH_|CLAUDE)/.test(k)));
clean.ORCH_ADDONS_LIST = process.env.ORCH_ADDONS_LIST || 'off'; // never the public list
const ST = mkdtempSync(join(tmpdir(), 'orch-ihk-'));
const FOLDERS = join(ST, 'folders'); const FOLDER = join(FOLDERS, 'alpha');
mkdirSync(join(FOLDER, '.claude'), { recursive: true });
writeFileSync(join(FOLDER, 'wait60.mjs'), "setTimeout(() => console.log('NODE-OK'), 60000);\n");
writeFileSync(join(FOLDER, '.claude', 'settings.json'), JSON.stringify({ model: 'haiku', permissions: { allow: ['Bash(node wait60.mjs)', 'Bash(node:*)', 'mcp__orchestratinator'] } }) + '\n');
const BOARD = `http://127.0.0.1:${PORT}`; const HOST = 'installed-host-kill'; const KEY = randomBytes(16).toString('hex');
const CH = 'hk'; const AGENT = 'alpha';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const t0 = Date.now(); const ts = () => `+${((Date.now() - t0) / 1000).toFixed(1)}s`;
const log = (...a) => console.log(ts(), ...a);
const ps = (script) => execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8', windowsHide: true }).trim();
const kids = (pid) => { const o = ps(`Get-CimInstance Win32_Process -Filter "ParentProcessId=${pid}" | % { "$($_.ProcessId) $($_.Name)" }`); return o ? o.split(/\r?\n/).map((l) => { const [p, ...n] = l.trim().split(' '); return { pid: Number(p), name: n.join(' ') }; }) : []; };
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };

// The supervise copy: DIR and HERE change, nothing else.
const sup = readFileSync(join(TREE, 'host', 'supervise.mjs'), 'utf8');
const DIRLINE = "const DIR = join(homedir(), '.orchestratinator');";
const HERELINE = 'const HERE = dirname(fileURLToPath(import.meta.url));';
if (!sup.includes(DIRLINE) || !sup.includes(HERELINE)) { console.log('supervise.mjs no longer has the DIR and HERE lines this copies; stopping'); process.exit(2); }
const supCopy = join(ST, 'supervise-copy.mjs');
writeFileSync(supCopy, sup.replace(DIRLINE, 'const DIR = process.env.ORCH_PROBE_DIR;').replace(HERELINE, `const HERE = ${JSON.stringify(join(TREE, 'host'))};`));
const env = { ORCH_PROBE_DIR: join(ST, 'orch'), ORCH_ADDONS_LIST: clean.ORCH_ADDONS_LIST, ORCH_URL: BOARD, ORCH_AUTH_TOKEN: KEY, ORCH_HOST_ID: HOST, ORCH_HOST_NAME: HOST, ORCH_HOST_ROOTS: FOLDERS, ORCH_HOST_CONFIG: join(ST, 'orch', 'host.json'), ORCH_CANARY: 'off', ORCH_TMUX: 'C:/nonexistent/tmux', ORCH_SUPERVISE_RESTART_MS: '3000', ORCH_SUPERVISE_LOCK: '\\\\.\\pipe\\orch-probe-installed-host-kill', ORCH_SUPERVISE_STOP_FILE: join(ST, 'orch', 'host.stop') };
const wrapper = join(ST, 'wrapper.mjs');
writeFileSync(wrapper, `for (const k of Object.keys(process.env)) if (/^(ORCH_|CLAUDE)/.test(k)) delete process.env[k];\nObject.assign(process.env, ${JSON.stringify(env)});\nawait import(${JSON.stringify('file:///' + supCopy.replace(/\\/g, '/'))});\n`);
const LOGF = join(ST, 'orch', 'log', 'host.log');

const boardLog = openSync(join(ST, 'board.log'), 'a');
const board = spawn(process.execPath, ['src/server.js'], { cwd: TREE, env: { ...clean, PORT: String(PORT), DB_PATH: join(ST, 'board.db'), ORCH_AUTH_TOKEN: KEY, ORCH_WAKE_SPACING_MS: '0' }, stdio: ['ignore', boardLog, boardLog], windowsHide: true });
for (let i = 0; i < 40; i++) { try { await fetch(`${BOARD}/health`, { signal: AbortSignal.timeout(1000) }); break; } catch { await sleep(250); } }

const json = (path, body) => fetch(`${BOARD}${path}`, body === undefined ? { headers: { 'x-orchestratinator-key': KEY }, signal: AbortSignal.timeout(5000) } : { method: 'POST', headers: { 'content-type': 'application/json', 'x-orchestratinator-key': KEY }, body: JSON.stringify(body), signal: AbortSignal.timeout(5000) });
const until = async (fn, ms = 60_000, every = 300) => { const end = Date.now() + ms; for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() > end) return null; await sleep(every); } };
const deskOf = async () => ((await (await json('/api/floor')).json()).channels.find((c) => c.channel === CH)?.desks ?? []).find((d) => d.agent === AGENT) ?? null;
const rows = async () => ((await (await json(`/api/floor/turns?channel=${CH}&agent=${AGENT}&limit=500`)).json()).rows ?? []).sort((a, b) => a.id - b.id);
const chat = async (text) => { const r = await json('/api/floor/chat', { channel: CH, agent: AGENT, text }); return `${r.status}`; };
const said = async (re) => (await rows()).filter((r) => re.test(r.text ?? '')).map((r) => `${r.id}/${r.role}`).join(',') || 'none';
const view = async (list) => { const d = await deskOf(); return `working=${!!d?.working} delivery=${d?.delivery ? `${d.delivery.state}:${(d.delivery.text ?? '').slice(-12)}` : 'none'} hosted=${d?.hosted?.state}/${d?.hosted?.live} | board ${(await Promise.all(list.map(async (w) => `${w}=${await said(new RegExp(w))}`))).join(' ')}`; };
let allowing = true;
(async () => { while (allowing) { try { const d = await deskOf(); if (d?.permission?.request_id) { await json('/api/floor/permission', { channel: CH, agent: AGENT, request_id: d.permission.request_id, decision: 'allow' }); log('allowed', d.permission.summary ?? d.permission.tool); } } catch {} await sleep(700); } })();

const conhost = join(process.env.SystemRoot, 'System32', 'conhost.exe');
const q = (s) => `'${s.replace(/'/g, "''")}'`;
const supPid = () => Number(ps(`(Get-CimInstance Win32_Process -Filter "Name='node.exe'" | ? { $_.CommandLine -like '*${ST.split('\\').pop()}*wrapper.mjs*' }).ProcessId`)) || null;
const hostPid = (sp) => kids(sp).find((k) => /node/i.test(k.name))?.pid ?? null;
const ccOf = (hp) => kids(hp).filter((k) => /claude/i.test(k.name)).map((k) => k.pid);
let code = 0; const allCc = new Set();
try {
  ps(`$a = New-ScheduledTaskAction -Execute ${q(conhost)} -Argument ${q(`--headless "${process.execPath}" "${wrapper}"`)} -WorkingDirectory ${q(join(TREE, 'host'))}; ` +
    `$p = New-ScheduledTaskPrincipal -UserId "$env:USERDOMAIN\\$env:USERNAME" -LogonType Interactive -RunLevel Limited; ` +
    `$s = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -ExecutionTimeLimit ([TimeSpan]::Zero) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable; ` +
    `Register-ScheduledTask -TaskName ${q(TASK)} -Action $a -Principal $p -Settings $s -Force | Out-Null; Start-ScheduledTask -TaskName ${q(TASK)}`);
  log('task started');
  const sp = await until(async () => supPid(), 20_000, 500); log('supervise pid', sp);
  await until(async () => hostPid(sp), 20_000, 500); log('host pid', hostPid(sp));
  await sleep(4000);
  await json('/api/floor/browse', { host_id: HOST, path: FOLDERS }); await sleep(2000);
  log('take', (await json('/api/floor/desk', { host_id: HOST, path: FOLDER, channel: CH, agent: AGENT })).status);
  log('live', !!(await until(async () => (await deskOf())?.hosted?.live)));
  log('chat', await chat('Reply with exactly: READY'));
  log('READY', !!(await until(async () => (await rows()).some((r) => r.role === 'assistant' && /READY/.test(r.text ?? '')) && !(await deskOf()).working, 180_000)));
  console.log('\n== T1: a long turn, a message queued, End task on the host');
  log('chat', await chat('Use the Bash tool (not in the background) to run exactly: node wait60.mjs . Then reply with exactly: T1-LONG-DONE'));
  log('command running', !!(await until(async () => { const r = await rows(); const i = r.findIndex((x) => x.role === 'tool' && /wait60/.test(x.text ?? '')); return i >= 0 && !r.slice(i + 1).some((x) => x.role === 'assistant'); }, 90_000)));
  await sleep(2000);
  log('chat queued', await chat('Reply with exactly: T1-QUEUED'));
  await sleep(2500);
  const h1 = hostPid(sp); const cc = ccOf(h1); cc.forEach((p) => allCc.add(p));
  log('before', await view(['T1-LONG-DONE', 'T1-QUEUED']), `host ${h1} desk ${cc.join(',')}`);
  ps(`Stop-Process -Id ${h1} -Force`); log('Stop-Process -Force on the host', h1);
  await sleep(3000);
  log('after 3 s: host', alive(h1), 'desk', cc.map((p) => `${p}:${alive(p)}`).join(' '), 'supervise', alive(sp));
  for (const wait of [5000, 10000, 15000, 15000, 30000, 30000]) { await sleep(wait); log('T1', await view(['T1-LONG-DONE', 'T1-QUEUED']), 'host', hostPid(sp), 'desk', cc.map((p) => alive(p)).join(',')); }
  console.log('\n== T2: the next message');
  log('chat', await chat('Reply with exactly: T2-AFTER'));
  await sleep(30000);
  log('T2', await view(['T1-LONG-DONE', 'T1-QUEUED', 'T2-AFTER']));
  log('board order', (await rows()).filter((r) => /T[12]-/.test(r.text ?? '')).map((r) => `${r.id}:${r.role}:${(r.text ?? '').slice(0, 26).replace(/\s+/g, ' ')}`).join(' | '));
  console.log('\n== the stop file (supervise\'s own stop)');
  const h2 = hostPid(sp); const cc2 = ccOf(h2); cc2.forEach((p) => allCc.add(p));
  writeFileSync(join(ST, 'orch', 'host.stop'), '');
  await sleep(12000);
  log('after stop file: supervise', alive(sp), 'host', alive(h2), 'desk', cc2.map((p) => `${p}:${alive(p)}`).join(' ') || 'none');
  console.log('\n== supervisor and host log, leftover lines');
  console.log(readFileSync(LOGF, 'utf8').split(/\r?\n/).filter((l) => /supervisor|left running|Claude Code started|ended/i.test(l)).map((l) => l.slice(0, 220)).join('\n'));
} catch (e) { console.log('PROBE FAILED', e.stack); code = 1; }
// Each step on its own, so one that fails leaves the rest to run: the first
// cut asked Get-ScheduledTask for the task it had just removed, which exits 1
// on a task that is not there, and every step after it was skipped.
allowing = false;
const step = (what, fn) => { try { fn(); } catch (e) { console.log(`${what} failed: ${e.message.split('\n')[0]}`); } };
step('unregister', () => ps(`Stop-ScheduledTask -TaskName ${q(TASK)} -ErrorAction SilentlyContinue; Unregister-ScheduledTask -TaskName ${q(TASK)} -Confirm:$false -ErrorAction SilentlyContinue`));
step('desk', () => { for (const p of allCc) if (alive(p)) process.kill(p); });
step('supervise', () => { const s = supPid(); if (s) process.kill(s); });
step('binding', () => execFileSync('claude', ['mcp', 'remove', '-s', 'local', 'orchestratinator'], { cwd: FOLDER, env: clean, windowsHide: true, stdio: 'ignore' }));
step('board', () => board.kill());
step('check', () => log('task gone', ps(`@(Get-ScheduledTask -TaskName ${q(TASK)} -ErrorAction SilentlyContinue).Count`) === '0'));
console.log(`-- logs in ${ST}; transcripts in ${join(homedir(), '.claude', 'projects', FOLDER.replace(/[^A-Za-z0-9]/g, '-'))}`);
process.exit(code);
