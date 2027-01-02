// The Windows port of measure-a-real-window/host-kill-probe (0.19.7, item 6),
// which is POSIX (pgrep, bash, perl, kill -9). The same phases: K1 a long turn
// with a message queued behind it, the host killed and started again; K2 a
// first message to a stopped desk, the host killed as its Claude Code starts;
// K3 the next message. Then S: the host's own stop ends the desk.
// With K0=1 first: a turn that runs a Bash tool and a PowerShell tool (run
// watch-windows.ps1 beside it to see whether anything shows a window).
//
//   node .claude\skills\measure-the-desktop\windows\host-kill-probe-win.mjs [tree] [port]
//
// tree: a core tree with node_modules (this repo by default; an archive of a
// commit to measure that one). port: the scratch board's, 8987 by default.
// The tree's host is forked, as the app and supervise.mjs start it, with every
// ORCH_ and CLAUDE variable unset. Claude Code on haiku, nothing on screen.
// The kill is TerminateProcess (process.kill on win32); a desk is found as a
// claude child in Win32_Process. Read the lines, as with the Mac's probe.
// Measured on 0.19.6's host: K1's turn and queued message lost, its "queued"
// note standing for good, K2's answer never written. Node puts a child spawned
// without detached:true in a job ended with its parent, so the desk died with
// the host. Leaves the probe folder's entry in ~/.claude.json and its
// transcripts in ~/.claude/projects (named at the end): remove them after.
// core-windows, 2026-12-19.
import { readFileSync, existsSync, writeFileSync, mkdirSync, openSync, readdirSync, rmSync, mkdtempSync } from 'node:fs';
import { execFileSync, spawn, fork } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { tmpdir, homedir } from 'node:os';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';

if (process.platform !== 'win32') { console.error('This is the Windows probe; on a Mac run measure-a-real-window/host-kill-probe.sh.'); process.exit(2); }
const TREE = resolve(process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..'));
const PORT = Number(process.argv[3] ?? 8987);
if ([8787, 6724].includes(PORT)) { console.log('refusing: live board'); process.exit(2); }
const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(ORCH_|CLAUDE)/.test(k)));
clean.ORCH_ADDONS_LIST = process.env.ORCH_ADDONS_LIST || 'off'; // never the public list
const ST = mkdtempSync(join(tmpdir(), 'cw-hkp-'));
const FOLDERS = join(ST, 'folders');
const FOLDER = join(FOLDERS, 'alpha');
mkdirSync(join(FOLDER, '.claude'), { recursive: true });
writeFileSync(join(FOLDER, 'wait60.mjs'), "setTimeout(() => console.log('NODE-OK'), 60000);\n");
writeFileSync(join(FOLDER, '.claude', 'settings.json'), JSON.stringify({ model: 'haiku', permissions: { allow: ['Bash(node wait60.mjs)', 'Bash(node:*)', 'mcp__orchestratinator'] } }) + '\n');
const BOARD = `http://127.0.0.1:${PORT}`; const HOST = 'host-kill-probe-win'; const KEY = randomBytes(16).toString('hex');
const CH = 'hk'; const AGENT = 'alpha';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const t0 = Date.now(); const ts = () => `+${((Date.now() - t0) / 1000).toFixed(1)}s`;
const log = (...a) => console.log(ts(), ...a);

try { await fetch(`${BOARD}/health`, { signal: AbortSignal.timeout(1000) }); console.log(`refusing: ${PORT} answers`); process.exit(2); } catch { /* free */ }
const boardLog = openSync(join(ST, 'board.log'), 'a');
const board = spawn(process.execPath, ['src/server.js'], { cwd: TREE, env: { ...clean, PORT: String(PORT), DB_PATH: join(ST, 'board.db'), ORCH_AUTH_TOKEN: KEY, ORCH_WAKE_SPACING_MS: '0' }, stdio: ['ignore', boardLog, boardLog], windowsHide: true });
for (let i = 0; i < 40; i++) { try { await fetch(`${BOARD}/health`, { signal: AbortSignal.timeout(1000) }); break; } catch { await sleep(250); } }

const hostEnv = { ...clean, ORCH_URL: BOARD, ORCH_AUTH_TOKEN: KEY, ORCH_HOST_ID: HOST, ORCH_HOST_NAME: HOST, ORCH_HOST_ROOTS: FOLDERS, ORCH_HOST_CONFIG: join(ST, 'host.json'), ORCH_CANARY: 'off', ORCH_TMUX: 'C:/nonexistent/tmux' };
let host = null;
const startHost = () => { const fd = openSync(join(ST, 'host.log'), 'a'); host = fork(join(TREE, 'host', 'index.js'), [], { cwd: TREE, env: hostEnv, stdio: ['ignore', fd, fd, 'ipc'], windowsHide: true }); return host.pid; };
const ps = (script) => execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8', windowsHide: true }).trim();
const kids = (pid) => { const o = ps(`Get-CimInstance Win32_Process -Filter "ParentProcessId=${pid}" | % { "$($_.ProcessId) $($_.Name)" }`); return o ? o.split(/\r?\n/).map((l) => { const [p, ...n] = l.trim().split(' '); return { pid: Number(p), name: n.join(' ') }; }) : []; };
const ccKids = (pid) => kids(pid).filter((k) => /claude/i.test(k.name)).map((k) => k.pid);
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const allCc = new Set();
const killHost = () => { const n = host.pid; const k = ccKids(n); k.forEach((p) => allCc.add(p)); process.kill(n, 'SIGKILL'); return { node: n, kids: k }; };

const json = (path, body) => fetch(`${BOARD}${path}`, body === undefined ? { headers: { 'x-orchestratinator-key': KEY }, signal: AbortSignal.timeout(5000) } : { method: 'POST', headers: { 'content-type': 'application/json', 'x-orchestratinator-key': KEY }, body: JSON.stringify(body), signal: AbortSignal.timeout(5000) });
const until = async (fn, ms = 60_000, every = 300) => { const end = Date.now() + ms; for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() > end) return null; await sleep(every); } };
const deskOf = async () => ((await (await json('/api/floor')).json()).channels.find((c) => c.channel === CH)?.desks ?? []).find((d) => d.agent === AGENT) ?? null;
const rows = async () => ((await (await json(`/api/floor/turns?channel=${CH}&agent=${AGENT}&limit=500`)).json()).rows ?? []).sort((a, b) => a.id - b.id);
const chat = async (text) => { const r = await json('/api/floor/chat', { channel: CH, agent: AGENT, text }); return `${r.status} ${JSON.stringify(await r.json().catch(() => ({}))).slice(0, 120)}`; };
const projDir = join(homedir(), '.claude', 'projects', FOLDER.replace(/[^A-Za-z0-9]/g, '-'));
const transcript = () => { try { return readdirSync(projDir).filter((f) => f.endsWith('.jsonl')).map((f) => readFileSync(join(projDir, f), 'utf8')).join(''); } catch { return ''; } };
const words = (list) => { const t = transcript(); return list.map((w) => `${w}:${t.split(w).length - 1}`).join(' '); };
const said = async (re) => (await rows()).filter((r) => re.test(r.text ?? '')).map((r) => `${r.id}/${r.role}`).join(',') || 'none';
const view = async (list) => { const d = await deskOf(); return `working=${!!d?.working} held=${d?.held ?? d?.session?.held ?? d?.hosted?.held ?? '-'} window=${d?.session?.window ?? d?.window ?? '-'} delivery=${JSON.stringify(d?.delivery ?? null)} err=${d?.session?.awaiting_kind === 'error' ? `${d.session.awaiting_code}:${(d.session.awaiting_message ?? '').slice(0, 60)}` : '-'} hosted=${d?.hosted?.state}/${d?.hosted?.live} | board ${(await Promise.all(list.map(async (w) => `${w}=${await said(new RegExp(w))}`))).join(' ')} | transcript ${words(list)}`; };
let allowing = true;
(async () => { while (allowing) { try { const d = await deskOf(); if (d?.permission?.request_id) { await json('/api/floor/permission', { channel: CH, agent: AGENT, request_id: d.permission.request_id, decision: 'allow' }); log('allowed', d.permission.summary ?? d.permission.tool); } } catch {} await sleep(700); } })();

let code = 0;
try {
  console.log(`### ${TREE} · ${execFileSync('claude', ['--version'], { encoding: 'utf8', env: clean, windowsHide: true }).trim()} · ${process.platform} · node ${process.version} · scratch ${ST}`);
  startHost(); await sleep(4000);
  await json('/api/floor/browse', { host_id: HOST, path: FOLDERS }); await sleep(2000);
  log('take', (await json('/api/floor/desk', { host_id: HOST, path: FOLDER, channel: CH, agent: AGENT })).status);
  log('live', !!(await until(async () => (await deskOf())?.hosted?.live)));
  log('chat', await chat('Reply with exactly: READY'));
  log('READY', !!(await until(async () => (await rows()).some((r) => r.role === 'assistant' && /READY/.test(r.text ?? '')) && !(await deskOf()).working, 180_000)));

  if (process.env.K0) {
    console.log('\n== K0: a turn that runs a Bash tool and a PowerShell tool (windows watched)');
    log('cc pid', ccKids(host.pid).join(','));
    log('chat', await chat('Run these two, one after the other, each in its own tool call and not in the background: first, with the Bash tool: node -e "console.log(\'BASH-\'+\'OK\')" ; then, with the PowerShell tool (or, if you have none, Bash: powershell -NoProfile -Command ...): Write-Output (\'PS-\'+\'OK\') . Then reply with exactly: K0-DONE and the name of each tool you used.'));
    log('K0', !!(await until(async () => (await rows()).some((r) => r.role === 'assistant' && /K0-DONE/.test(r.text ?? '')) && !(await deskOf()).working, 180_000)));
    log('K0 tools', (await rows()).filter((r) => r.role === 'tool').slice(-4).map((r) => (r.text ?? '').slice(0, 90).replace(/\s+/g, ' ')).join(' | '));
    log('K0 answer', (await rows()).filter((r) => r.role === 'assistant').pop()?.text?.slice(0, 160).replace(/\s+/g, ' '));
  }

  console.log('\n== K1: a long turn, a message queued behind it, the host killed');
  log('chat', await chat('Use the Bash tool (not in the background) to run exactly: node wait60.mjs . Then reply with exactly: K1-LONG-DONE'));
  log('command running', !!(await until(async () => { const r = await rows(); const i = r.findIndex((x) => x.role === 'tool' && /wait60/.test(x.text ?? '')); return i >= 0 && !r.slice(i + 1).some((x) => x.role === 'assistant'); }, 90_000)));
  await sleep(2000);
  log('chat queued', await chat('Reply with exactly: K1-QUEUED'));
  await sleep(2500);
  log('before kill', await view(['K1-LONG-DONE', 'K1-QUEUED']));
  let k = killHost(); log('KILLED host', JSON.stringify(k));
  await sleep(3000);
  log('cc alive after kill', k.kids.map((p) => `${p}:${alive(p)}`).join(' ') || 'no claude child found');
  startHost(); log('host started again', host.pid);
  for (const wait of [5000, 10000, 15000, 15000, 30000, 30000]) { await sleep(wait); log(`K1 ${ts()}`, await view(['K1-LONG-DONE', 'K1-QUEUED']), 'cc', k.kids.map((p) => alive(p)).join(',')); }

  console.log('\n== K2: a stopped desk, a first message, the host killed as its Claude Code starts');
  host.send({ type: 'stop' }); await sleep(8000); log('stopped cleanly', !alive(host.pid));
  startHost(); await until(async () => (await deskOf())?.hosted?.live, 30_000); await sleep(3000);
  log('desk running before K2', ccKids(host.pid).length);
  const n2 = host.pid;
  log('chat', await chat('Reply with exactly: K2-FIRST'));
  const kid = await until(async () => ccKids(n2)[0] ?? null, 20_000, 50);
  log('cc child appeared', kid); await sleep(500);
  k = killHost(); log('KILLED host', JSON.stringify(k));
  await sleep(3000); log('cc alive after kill', k.kids.map((p) => `${p}:${alive(p)}`).join(' ') || 'no claude child found');
  startHost(); log('host started again', host.pid);
  for (const wait of [10000, 20000, 30000]) { await sleep(wait); log(`K2 ${ts()}`, await view(['K2-FIRST'])); }

  console.log('\n== K3: the next message');
  log('chat', await chat('Reply with exactly: K3-AFTER'));
  await sleep(40000);
  log('K3', await view(['K1-QUEUED', 'K2-FIRST', 'K3-AFTER']));
  log('board order', (await rows()).filter((r) => /K[123]-/.test(r.text ?? '')).map((r) => `${r.id}:${r.role}:${(r.text ?? '').slice(0, 30).replace(/\s+/g, ' ')}`).join(' | '));
  console.log('\n== S: the host\'s normal stop ends the desk');
  const sk = ccKids(host.pid); sk.forEach((p) => allCc.add(p));
  log('desk pids before stop', sk.join(',') || 'none');
  host.send({ type: 'stop' }); await sleep(8000);
  log('after stop: host alive', alive(host.pid), 'desk', sk.map((p) => `${p}:${alive(p)}`).join(' ') || 'none');
  startHost(); await until(async () => (await deskOf())?.hosted?.live, 30_000);
  const hl = readFileSync(join(ST, 'host.log'), 'utf8').split(/\r?\n/).filter((l) => /left running|leftover|ended|held/i.test(l));
  console.log('\n== host log, leftover lines\n' + hl.join('\n'));
} catch (e) { console.log('PROBE FAILED', e.stack); code = 1; }
allowing = false;
try { host.send({ type: 'stop' }); } catch {}
await sleep(6000);
for (const p of allCc) if (alive(p)) { try { process.kill(p); } catch {} }
try { if (alive(host.pid)) process.kill(host.pid); } catch {}
try { execFileSync('claude', ['mcp', 'remove', '-s', 'local', 'orchestratinator'], { cwd: FOLDER, env: clean, windowsHide: true, stdio: 'ignore' }); } catch {}
board.kill();
console.log(`-- logs in ${ST}; transcripts in ${projDir}`);
process.exit(code);
