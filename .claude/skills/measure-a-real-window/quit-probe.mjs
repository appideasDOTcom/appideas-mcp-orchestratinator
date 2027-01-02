// C2 (0.19.3): an agent cut off mid-command by a quit that says nothing (what
// the Windows app does to its host), then the host started again, then moved to
// another conversation before anybody has spoken. It must read idle and not
// working, and a move back must be taken. REAL Claude Code, one desk on haiku,
// on a scratch board; nothing on screen.
//   node quit-probe.mjs <core tree with node_modules> [kill|stop] [port]
// kill = the host is ended at once (0.19.2 on Windows); stop = {type:'stop'}.
import { fork, execFileSync, spawn } from 'node:child_process';
import { mkdirSync, writeFileSync, readFileSync, readdirSync, openSync, realpathSync } from 'node:fs';
import { tmpdir, homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { randomBytes } from 'node:crypto';
import { pathToFileURL } from 'node:url';

const ROOT = resolve(process.argv[2]), HOW = process.argv[3] ?? 'kill', PORT = Number(process.argv[4] ?? 8995);
const { canonical } = await import(pathToFileURL(join(ROOT, 'host', 'claude.js')).href);
const B = `http://127.0.0.1:${PORT}`, H = 'quit-probe', CH = 'probe', A = 'ann';
// A folder a run: the command a hard quit cuts off outlives it on Windows and holds the last one open.
const ST = join(realpathSync(tmpdir()), `quit-probe-${PORT}-${process.pid}`), PINGS = 100 + (process.pid % 97);
// How many pings: -n on Windows, -c elsewhere, where -n is another option and the command ends at once.
const N = process.platform === 'win32' ? '-n' : '-c';
const leftover = () => process.platform !== 'win32' ? execFileSync('/bin/sh', ['-c', `pgrep -x ping | while read p; do ps -o args= -p $p; done | grep -c -- '-c ${PINGS} ' || true`], { encoding: 'utf8' }).trim() : execFileSync('powershell.exe', ['-NoProfile', '-Command', `(Get-CimInstance Win32_Process | Where-Object { $_.Name -like 'ping*' -and $_.CommandLine -like '*-n ${PINGS} *' } | Measure-Object).Count`], { encoding: 'utf8', windowsHide: true }).trim();
const dir = join(ST, 'folders', A);
mkdirSync(join(dir, '.claude'), { recursive: true });
writeFileSync(join(dir, '.claude', 'settings.json'), JSON.stringify({ model: 'haiku', permissions: { allow: ['Bash', 'PowerShell'] } }));
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(ORCH_|CLAUDE)/.test(k)));
env.ORCH_ADDONS_LIST = process.env.ORCH_ADDONS_LIST || 'off'; // never the public list
const KEY = randomBytes(16).toString('hex'), LOG = join(ST, 'host.log');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const j = async (p, b) => { const r = await fetch(B + p, b === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) }); const x = await r.json().catch(() => ({})); return { status: r.status, ...x }; };
const until = async (fn, ms = 90_000) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) return null; await sleep(300); } };
let fails = 0; const row = (ok, what, saw = '') => { if (!ok) fails++; console.log(`  ${ok ? '✓' : '✗'} ${what}${saw ? `  — ${String(saw).slice(0, 400)}` : ''}`); return ok; };
const desk = async () => ((await j('/api/floor')).channels?.find((c) => c.channel === CH)?.desks ?? []).find((d) => d.agent === A);
const sid = async () => (await desk())?.hosted?.session_id ?? null;
const turns = async () => (await j(`/api/floor/turns?channel=${CH}&agent=${A}&limit=500`)).rows ?? [];
const top = async () => Math.max(0, ...(await turns()).map((t) => t.id));
const reads = async () => { const d = await desk(); return { state: d?.hosted?.state ?? d?.session?.state, working: d?.working, held: d?.hosted?.held, window_open: d?.hosted?.window_open, session: d?.hosted?.session_id?.slice(0, 8), waiting: d?.waiting }; };
const ask = async (text, want) => { const m = await top(); const r = await j('/api/floor/chat', { channel: CH, agent: A, text }); if (!r.ok) return `refused ${JSON.stringify(r)}`; const t = await until(async () => (await turns()).find((x) => x.id > m && x.role === 'assistant' && want.test(x.text ?? ''))); await until(async () => !(await desk())?.working, 30_000); return t ? true : JSON.stringify((await turns()).filter((x) => x.id > m).map((x) => [x.role, (x.text ?? '').slice(0, 80)])); };
const SESS = join(homedir(), '.claude', 'sessions');
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const inFolder = () => readdirSync(SESS).filter((f) => f.endsWith('.json')).map((f) => { try { return JSON.parse(readFileSync(join(SESS, f), 'utf8')); } catch { return {}; } }).filter((r) => r.cwd && canonical(r.cwd) === canonical(dir) && alive(r.pid)).map((r) => r.pid);
const fresh = async () => { const was = await sid(); const r = await j('/api/floor/desks/new', { channel: CH, agents: [A] }); const now = await until(async () => { const s = await sid(); return s && s !== was && !String(s).startsWith('host:') ? s : null; }, 40_000); return now ?? `no new session: ${JSON.stringify(r)}`; };

const claude = process.platform === 'win32' ? join(homedir(), '.local', 'bin', 'claude.exe') : 'claude';
console.log(`quit-probe: ${execFileSync(claude, ['--version'], { encoding: 'utf8', windowsHide: true }).trim()}, ${process.platform}, quit by ${HOW}, ${ROOT}, board :${PORT}`);
const out = openSync(join(ST, 'board.log'), 'a'), hout = openSync(LOG, 'a');
const board = spawn(process.execPath, ['src/server.js'], { cwd: ROOT, env: { ...env, PORT: String(PORT), HOST: '127.0.0.1', DB_PATH: join(ST, 'board.db'), ORCH_AUTH_TOKEN: KEY }, stdio: ['ignore', out, out], windowsHide: true });
const startHost = () => fork(join(ROOT, 'host', 'index.js'), [], { cwd: ROOT, env: { ...env, ORCH_AUTH_TOKEN: KEY, ORCH_URL: B, ORCH_HOST_ID: H, ORCH_HOST_NAME: H, ORCH_HOST_ROOTS: join(ST, 'folders'), ORCH_HOST_CONFIG: join(ST, 'host.json'), ORCH_CANARY: 'off', ORCH_TMUX: join(ST, 'no-tmux') }, stdio: ['ignore', hout, hout, 'ipc'], windowsHide: true });
const gone = (h, ms = 30_000) => Promise.race([new Promise((r) => (h.exitCode !== null || h.signalCode !== null ? r(true) : h.once('exit', () => r(true)))), sleep(ms).then(() => false)]);
let host = null;
try {
  if (!row(await until(async () => { try { return (await fetch(`${B}/health`)).ok; } catch { return false; } }, 15_000), 'the board is up')) throw new Error('no board');
  host = startHost();
  await until(async () => (await j('/api/floor')).hosts?.some((h) => h.host_id === H), 20_000);
  await j('/api/floor/browse', { host_id: H, path: join(ST, 'folders') }); await sleep(1500);
  const t = await j('/api/floor/desk', { host_id: H, path: dir, channel: CH, agent: A });
  if (!row(t.ok === true && await until(async () => (await desk())?.hosted?.held === 'floor', 40_000), 'ann is seated and its Claude Code runs', t.ok ? '' : JSON.stringify(t))) throw new Error('no desk');
  row((await ask('Reply with exactly: FIRST-TALK', /FIRST-TALK/)) === true, 'ann speaks in the first conversation');
  const ONE = await sid();
  const TWO = await fresh(); row(/^[0-9a-f-]{36}$/.test(TWO) && TWO !== ONE, 'a second conversation', `${ONE} → ${TWO}`);
  const m0 = await top();
  const r0 = await j('/api/floor/chat', { channel: CH, agent: A, text: `Run this exact command with the Bash tool, in the foreground, with a timeout of 300000, and say DONE when it ends: ping ${N} ${PINGS} 127.0.0.1` });
  row(r0.ok && await until(async () => (await turns()).some((x) => x.id > m0 && x.role === 'tool'), 60_000), 'the fixture: ann is running a command', JSON.stringify(await reads()));
  await sleep(3000);

  console.log(`the host is ended (${HOW})`);
  const pids = inFolder(), t0 = Date.now();
  if (HOW === 'stop') host.send({ type: 'stop' }); else host.kill();
  row(await gone(host), 'the host is gone', `exit ${host.exitCode ?? host.signalCode}, ${Date.now() - t0} ms`);
  console.log(`  (the command cut off still runs after the quit: ${leftover()})`);
  const left = await until(async () => !inFolder().length, 240_000);
  row(left, 'its Claude Code has gone too', `pids ${pids.join(',')}, after ${Date.now() - t0} ms`);

  console.log('the host is started again; nobody has spoken');
  const before = (await j('/api/floor')).hosts?.find((h) => h.host_id === H)?.last_seen;
  host = startHost();
  await until(async () => /(registered|desk)/i.test(readFileSync(LOG, 'utf8').slice(-2000)) && (await desk())?.hosted?.live, 30_000); await sleep(8000);
  const a = await reads(); row(a.working === false && a.state === 'idle', 'ann reads idle and not working', JSON.stringify(a));
  row((await turns()).sort((x, y) => y.id - x.id).find((x) => x.role !== 'context')?.role === 'tool', 'the fixture: the cut-off command is still the newest line', JSON.stringify((await turns()).sort((x, y) => y.id - x.id).slice(0, 3).map((x) => [x.role, x.tool_name, (x.text ?? '').slice(0, 60)])));

  console.log('moved to the first conversation, before any message');
  const r1 = await j('/api/floor/reopen', { channel: CH, agent: A, session_id: ONE });
  row(r1.ok === true && await until(async () => await sid() === ONE && (await desk())?.hosted?.window_open, 40_000), 'the move is taken', JSON.stringify(r1));
  const seen = []; for (let i = 0; i < 20; i++) { const x = await reads(); seen.push(`${x.state}/${x.working}`); await sleep(500); }
  const b = await reads(); row(b.working === false && b.state === 'idle', 'and ann reads idle and not working', `${JSON.stringify(b)} samples ${[...new Set(seen)].join(' ')}`);
  const r2 = await j('/api/floor/reopen', { channel: CH, agent: A, session_id: TWO });
  row(r2.ok === true && await until(async () => await sid() === TWO && (await desk())?.hosted?.window_open, 40_000), 'a move back is taken', JSON.stringify(r2));
  if (r2.ok) { const c = await reads(); row(c.working === false && c.state === 'idle', 'and there ann reads idle and not working', JSON.stringify(c)); }

  console.log('a turn still reads as one');
  const m1 = await top(); await j('/api/floor/chat', { channel: CH, agent: A, text: `Run this exact command with the Bash tool, in the foreground, then reply with exactly: ALL-DONE. The command: ping ${N} 8 127.0.0.1` });
  const w = await until(async () => { const d = await desk(); return d?.working && (await turns()).some((x) => x.id > m1 && x.role === 'tool') ? await reads() : null; }, 60_000);
  row(w, 'ann reads working during a command', JSON.stringify(w));
  row(await until(async () => (await turns()).some((x) => x.id > m1 && x.role === 'assistant' && /ALL-DONE/.test(x.text ?? '')), 90_000) && await until(async () => !(await desk())?.working, 20_000), 'and not after it answers', JSON.stringify(await reads()));
} catch (e) { row(false, 'the probe stopped', e.stack); } finally {
  await j('/api/floor/desk/leave', { channel: CH, agent: A }).catch(() => {}); await sleep(4000);
  if (host?.connected) { host.send({ type: 'stop' }); await gone(host); }
  console.log(`  (host ended: ${host?.exitCode ?? host?.signalCode}; Claude Codes left in the folder: ${inFolder().length})`);
  board.kill(); await sleep(500);
}
console.log(fails ? `RED: ${fails}` : 'every row green'); process.exit(fails ? 1 : 0);
