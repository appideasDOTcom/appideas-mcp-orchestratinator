// After move-fail-probe.mjs: one desk's real Claude Code started on the
// binding the failed move put back. The probe's own scratch (its board's
// database, the case's settings file and folder), a host of this tree with
// the real claude.exe behind a tee, one message from the floor; reads Claude
// Code's init line (mcp_servers) and what the board saw. Nothing on screen;
// ends what it started, by pid.
//   node data/01912/desk-on-putback.mjs <core dir> <preload> [case]
import { spawn, fork } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const [CORE, PRELOAD, order = 'vscode-first'] = process.argv.slice(2);
if (!CORE || !PRELOAD) { console.error('usage: desk-on-putback.mjs <core dir> <preload> [case]'); process.exit(2); }
const S = join(tmpdir(), 'orch-01912-move'), C = join(S, order), D = join(C, 'desk-run');
const fwd = (p) => p.replaceAll('\\', '/');
const PORT = 8971, BOARD = `http://127.0.0.1:${PORT}`, KEY = 'move-probe-key', CH = 'mv';
const CLAUDE = join(process.env.USERPROFILE, '.local', 'bin', 'claude.exe');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const env0 = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(ORCH_|CLAUDE|NODE_OPTIONS$)/i.test(k)));
env0.ORCH_ADDONS_LIST = process.env.ORCH_ADDONS_LIST || 'off'; // never the public list
const api = (path, body) => fetch(`${BOARD}${path}`, { method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json', 'x-orchestratinator-key': KEY }, body: body ? JSON.stringify(body) : undefined });
async function until(fn, ms) { const t = Date.now(); while (Date.now() - t < ms) { const v = await fn().catch(() => null); if (v) return v; await sleep(250); } return null; }
const mine = [];
mkdirSync(D, { recursive: true });
const cfg = join(C, 'cfg'), dir = join(C, 'roots', 'desk'), home = join(C, 'home');
const file = join(cfg, '.claude.json');
const show = () => { const p = JSON.parse(readFileSync(file, 'utf8')).projects; return Object.fromEntries(Object.entries(p).map(([k, v]) => [k.slice(0, 2) + '…', Object.fromEntries(Object.entries(v.mcpServers ?? {}).map(([n, e]) => [n, `${e.headers?.['X-Channel']}/${e.headers?.['X-Agent']}`]))])); };
const before = show();

// The tee: the real claude.exe, its stdout also written to a file; its pid kept.
const out = join(D, 'claude-stdout.jsonl'), pids = join(D, 'claude-pids.log');
writeFileSync(join(D, 'tee.cjs'), `const fs = require('fs');
const c = require('child_process').spawn(${JSON.stringify(CLAUDE)}, process.argv.slice(2), { stdio: ['inherit', 'pipe', 'inherit'], windowsHide: true });
fs.appendFileSync(${JSON.stringify(pids)}, c.pid + ' ' + process.argv.slice(2, 4).join(' ') + '\\n');
c.stdout.on('data', (d) => { fs.appendFileSync(${JSON.stringify(out)}, d); process.stdout.write(d); });
c.on('exit', (code) => process.exit(code ?? 1));
`);
const tee = join(D, 'claude-tee');
writeFileSync(tee, `#!/bin/sh\nexec ${JSON.stringify(fwd(process.execPath))} ${JSON.stringify(fwd(join(D, 'tee.cjs')))} "$@"\n`);

const board = spawn(process.execPath, ['src/server.js'], { cwd: CORE, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
  env: { ...env0, PORT: String(PORT), DB_PATH: join(S, 'board.db'), ORCH_AUTH_TOKEN: KEY, ORCH_AUTH_MODE: 'enforce', ORCH_UPLOAD_DIR: join(S, 'staged') } });
mine.push(board);
let boardLog = ''; board.stdout.on('data', (d) => { boardLog += d; }); board.stderr.on('data', (d) => { boardLog += d; });
const res = { order, before };
let host = null;
try {
  if (!(await until(async () => (await fetch(`${BOARD}/health`)).ok, 20000))) throw new Error('board never healthy');
  const id = `cw-desk-${order}`;
  host = fork(join(CORE, 'host', 'index.js'), [], { cwd: CORE, windowsHide: true, silent: true, execArgv: ['--import', `file:///${fwd(PRELOAD)}`],
    env: { ...env0, HOME: home, USERPROFILE: home, WIN_SUITE_HOME: home, WIN_SUITE_REFUSED: join(D, 'refused.log'),
      ORCH_HOST_ROOTS: join(C, 'roots'), CLAUDE_CONFIG_DIR: cfg, ORCH_HOST_CONFIG: join(D, 'none', 'host.json'), ORCH_HOST_CLAUDE: tee,
      ORCH_URL: BOARD, ORCH_AUTH_TOKEN: KEY, ORCH_HOST_ID: id, ORCH_HOST_NAME: 'Desk probe', ORCH_HOST_HEARTBEAT_MS: '1000',
      ORCH_HANDED_FILE: join(D, 'handed.json'), ORCH_HOST_SEATS: join(D, 'seats'), ORCH_DESK_PIDS_DIR: join(D, 'pids'), ORCH_HOST_UPLOADS: join(D, 'uploads'),
      ORCH_HOST_RENAMED: join(D, 'renamed.json'), ORCH_EDITOR_OPEN: join(D, 'none', 'editor'), ORCH_TERMINAL: 'none-in-probe', ORCH_FOLDER_DIALOG: join(D, 'none', 'dialog'),
      ORCH_CANARY: 'off', ORCH_CLAUDE_VERSION_FILE: join(D, 'claude-version.json') } });
  mine.push(host);
  let log = ''; host.stdout.on('data', (d) => { log += d; }); host.stderr.on('data', (d) => { log += d; });
  const desk = async () => (await (await api('/api/floor')).json()).channels?.find((c) => c.channel === CH)?.desks.find((d) => d.agent === 'mv-a') ?? null;
  res.deskLive = !!(await until(async () => ((await desk())?.hosted?.live && (await desk())?.hosted?.host_id === id ? true : null), 30000));
  const said = await api('/api/floor/chat', { channel: CH, agent: 'mv-a', text: 'Reply with the one word pong and nothing else.' });
  res.chat = { status: said.status, body: await said.json().catch(() => null) };
  const init = await until(async () => { const l = existsSync(out) ? readFileSync(out, 'utf8').split('\n').find((x) => /"subtype":"init"/.test(x)) : null; return l ? JSON.parse(l) : null; }, 60000);
  res.init = init ? { claude_code_version: init.claude_code_version, cwd: init.cwd, mcp_servers: init.mcp_servers, orchTools: (init.tools ?? []).filter((t) => /^mcp__orchestratinator__/.test(t)).length } : null;
  // Whatever the turn says after init (this scratch settings file is signed out).
  await sleep(8000);
  res.afterInit = existsSync(out) ? readFileSync(out, 'utf8').split('\n').filter(Boolean).filter((x) => !/"subtype":"init"/.test(x)).map((x) => { try { const j = JSON.parse(x); return `${j.type}/${j.subtype ?? ''} ${String(j.result ?? j.message?.content?.[0]?.text ?? j.error ?? '').slice(0, 160)}`; } catch { return x.slice(0, 160); } }).slice(0, 8) : [];
  const d = await desk();
  res.desk = d ? { held: d.hosted?.held, window: d.hosted?.window ?? d.hosted?.window_id ?? null, session: d.hosted?.session_id ?? null, state: d.hosted?.state ?? d.state ?? null, connected: d.connected ?? d.mcp ?? null, last_seen: d.last_seen ?? null } : null;
  res.boardSawMcp = boardLog.split(/\r?\n/).filter((l) => /mv-a/.test(l)).slice(-6);
  res.hostLines = log.split(/\r?\n/).filter((l) => /mv-a|Claude Code|binding|bound/.test(l)).map((l) => l.replace(/^\[host\] /, '').slice(0, 260)).slice(0, 12);
  res.after = show();
  writeFileSync(join(D, 'host.log'), log);
} catch (e) { res.error = e.message; }
finally {
  if (host) { try { host.send({ type: 'stop' }); } catch { /* gone */ } await Promise.race([new Promise((r) => host.once('exit', r)), sleep(10000)]); if (host.exitCode === null) try { process.kill(host.pid); } catch { /* gone */ } }
  try { process.kill(board.pid); } catch { /* gone */ }
  await sleep(1500);
  writeFileSync(join(D, 'board.log'), boardLog);
  // Read only, never ended: a pid the tee wrote down belonged to a child that
  // may have exited long ago, and Windows hands its number to the next
  // process (2026-12-23: two such pids, ended here, were most likely not mine).
  // A tee's child dies with the tee (libuv's kill-on-close job).
  res.claudeRuns = existsSync(pids) ? readFileSync(pids, 'utf8').split('\n').filter(Boolean).length : 0;
  res.started = mine.map((c) => c.pid); res.left = mine.filter((c) => c.exitCode === null && c.signalCode === null).map((c) => c.pid);
  writeFileSync(join(D, 'result.json'), JSON.stringify(res, null, 1));
  console.log(JSON.stringify(res, null, 1));
}
