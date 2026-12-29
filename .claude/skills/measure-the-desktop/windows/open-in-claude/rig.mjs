// OR-225: Open in Claude on Windows with CLAUDE_CONFIG_DIR in the host's environment.
//   node rig.mjs <core> <exe|cmd> <dry|real> <name of the settings folder, or none> <cold|warm|both>
import { mkcjs } from './mkcjs.mjs'; import { spawn } from 'node:child_process'; import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'; import { join, resolve } from 'node:path'; import { setTimeout as sleep } from 'node:timers/promises';
const [coreIn, kind, how, dirName, when = 'both'] = process.argv.slice(2); const HERE = resolve('.'); const core = resolve(coreIn);
const PORT = 8971; const B = `http://127.0.0.1:${PORT}`; const KEY = 'or225-key'; const out = (...a) => console.log(...a);
const FIX = join(HERE, 'run'); rmSync(FIX, { recursive: true, force: true }); mkdirSync(FIX); const F = realpathSync.native(FIX);
const HOME = join(F, 'home'); const CFG = dirName === 'none' ? null : join(F, dirName); const CH = CFG ?? join(HOME, '.claude'); const desks = { cold: join(F, 'desks', 'cold one'), warm: join(F, 'desks', 'warm') };
const ID = { cold: '11111111-1111-4111-8111-111111111111', warm: '22222222-2222-4222-8222-222222222222' };
mkdirSync(join(CH, 'sessions'), { recursive: true }); mkdirSync(HOME, { recursive: true }); const projects = {};
for (const k of ['cold', 'warm']) { mkdirSync(desks[k], { recursive: true }); projects[desks[k].replace(/\\/g, '/')] = { hasTrustDialogAccepted: true, mcpServers: { orchestratinator: { type: 'http', url: `${B}/mcp`, headers: { 'X-Channel': 'or225', 'X-Agent': k, 'X-Orchestratinator-Key': KEY } } } };
}
for (const d of new Set([HOME, CFG].filter(Boolean))) writeFileSync(join(d, '.claude.json'), JSON.stringify({ projects }, null, 1));
const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(ORCH_|CLAUDE|WT_|NODE_OPTIONS$|PATH$|HOME$|USERPROFILE$|SHELL$|MSYS|MINGW)/i.test(k)));
const P = `${join(HERE, kind)};${how === 'dry' ? `${join(HERE, 'wtfake')};` : ''}${(process.env.PATH ?? process.env.Path).split(';').filter((d) => d && !['claude.exe', 'claude.cmd', 'claude.ps1', 'claude'].some((f) => existsSync(join(d, f)))).join(';')}`; mkcjs(join(F, 'claude.cjs'), CH, join(F, 'starts.log'), join(F, 'controls.log'), join(F, 'replies.log'));
const recs = [join(HERE, kind, 'record.jsonl'), join(HERE, 'wtfake', 'record.jsonl')]; for (const r of recs) rmSync(r, { force: true });
const lines = (f) => (existsSync(f) ? readFileSync(f, 'utf8').split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l)) : []);
const start = (args, env) => { const p = spawn(process.execPath, args, { cwd: core, env: { ...clean, ...env }, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] }); p.log = ''; for (const s of [p.stdout, p.stderr]) s.on('data', (d) => { p.log += d; }); return p; };
const until = async (fn, ms) => { const stop = Date.now() + ms; for (;;) { const v = await fn(); if (v) return v; if (Date.now() > stop) return null; await sleep(150); } };
const board = start(['src/server.js'], { PATH: P, USERPROFILE: HOME, PORT: String(PORT), HOST: '127.0.0.1', DB_PATH: join(F, 'board.db'), ORCH_AUTH_TOKEN: KEY, ORCH_ADDONS_LIST: 'off' });
let host = null; const holders = [];
try {
  if (!await until(() => fetch(`${B}/health`).then((r) => r.ok, () => false), 15000)) throw new Error(`board: ${board.log}`);
  host = start(['host/index.js'], { PATH: P, USERPROFILE: HOME, RIG_MARK: 'from-the-host', RIG_NODE: process.execPath, RIG_CJS: join(F, 'claude.cjs'), ORCH_CLAUDE_HOME: CH, ...(CFG ? { CLAUDE_CONFIG_DIR: CFG } : {}), ORCH_URL: B, ORCH_AUTH_TOKEN: KEY, ORCH_HOST_ROOTS: join(F, 'desks'), ORCH_HOST_ID: 'or225-pc', ORCH_HOST_NAME: 'OR-225 PC', ORCH_HOST_WATCH_MS: '300', ORCH_HOST_CONFIG: join(F, 'hostdata', 'host.json'), ORCH_HOST_SEATS: join(F, 'seats'), ORCH_DESK_PIDS_DIR: join(F, 'pids'), ORCH_CANARY: 'off', ORCH_TMUX: 'none', ORCH_ADDONS_LIST: 'off', ORCH_HOST_HEARTBEAT_MS: '2000' });
  const floor = () => fetch(`${B}/api/floor`).then((r) => r.json());
  if (!await until(async () => { const t = JSON.stringify(await floor()); return t.includes('"cold"') && t.includes('"warm"'); }, 20000)) throw new Error('desks not seen ' + host.log.slice(-1500));
  if (!host.log.includes('OR-225 PC')) throw new Error('host');
  if (!await until(() => lines(recs[0]).some((x) => x.argv[0] === 'auth'), 8000)) throw new Error('the host is not running the stand-in: nothing is opened');
  for (const k of ['cold', 'warm']) { const m = await fetch(`${B}/api/floor/chat`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ channel: 'or225', agent: k, text: 'hello ' + k }) }); if (m.status >= 300) throw new Error(`chat ${m.status} ${await m.text()}`); }
  if (!await until(() => lines(join(F, 'replies.log')).length >= 2, 15000)) throw new Error('no replies: ' + host.log.slice(-2500));
  await sleep(1500);
  for (const k of when === 'both' ? ['cold', 'warm'] : [when]) {
    if (k === 'warm' && how === 'real') { // a Windows Terminal that was open already, started with no such variable
      const h = spawn('wt.exe', ['-w', 'new', 'new-tab', '--title', 'OR-225 test, closes by itself', '--suppressApplicationTitle', join(HERE, 'rec.exe'), 'hold', '16000'], { env: { ...clean, PATH: process.env.PATH ?? process.env.Path, USERPROFILE: process.env.USERPROFILE }, stdio: 'ignore', detached: true }); h.unref(); holders.push(h.pid); await sleep(3500); }
    const n = lines(recs[0]).filter((r) => r.argv.includes('--resume')).length;
    const r = await fetch(`${B}/api/floor/claude`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ channel: 'or225', agent: k }) }); out(`\n${k}: POST /api/floor/claude ${r.status} ${JSON.stringify(await r.json())}`);
    const got = await until(() => (how === 'dry' ? lines(recs[1])[k === 'cold' ? 0 : 1] : lines(recs[0]).filter((x) => x.argv.includes('--resume'))[n]), 15000);
    out(got ? JSON.stringify(got, null, 1) : 'NO claude --resume RECORDED'); await sleep(how === 'dry' ? 500 : 9500);
  }
  out('\nhost log:', host.log.split(/\r?\n/).filter((l) => /terminal|front|error|warn/i.test(l)).join('\n'));
  out('told:', JSON.stringify((await floor())).match(/handed to [^"]*/g));
} finally { if (host) { if (host.connected) host.send({ type: 'stop' }); await Promise.race([new Promise((r) => host.once('exit', r)), sleep(6000)]); if (host.exitCode === null) host.kill('SIGKILL'); } board.kill('SIGKILL'); }
process.exit(0);
