// 0.19.12, coordinator-2's ask: one real move on a scratch board whose
// `claude mcp add` fails. Is the folder's old local-scope entry back under
// BOTH spellings (C:/… and c:/…), and is its .mcp.json byte for byte?
//   node move-fail-probe.mjs <patched core dir with node_modules> <host-preload.mjs> [order…]
// order: "cli-first" (C:/… listed first in the settings file) and/or
// "vscode-first" (c:/… first). The real claude.exe answers every command
// but `mcp add`, which a .cmd wrapper refuses. A scratch HOME, config dir,
// board (its own port and database) and host; nothing on screen; every
// process this starts is ended by its own pid.
import { fork, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const [CORE, PRELOAD, ...orders] = process.argv.slice(2);
const S = join(tmpdir(), 'orch-01912-move');
const fwd = (p) => p.replaceAll('\\', '/');
const PORT = 8971, BOARD = `http://127.0.0.1:${PORT}`, KEY = 'move-probe-key', CH = 'mv';
const CLAUDE = join(process.env.USERPROFILE, '.local', 'bin', 'claude.exe');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const env0 = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(ORCH_|CLAUDE|NODE_OPTIONS$)/i.test(k)));
env0.ORCH_ADDONS_LIST = process.env.ORCH_ADDONS_LIST || 'off'; // never the public list
const api = (path, body) => fetch(`${BOARD}${path}`, { method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json', 'x-orchestratinator-key': KEY }, body: body ? JSON.stringify(body) : undefined });
async function until(fn, ms) { const t = Date.now(); while (Date.now() - t < ms) { const v = await fn().catch(() => null); if (v) return v; await sleep(250); } return null; }
const mine = [];

rmSync(S, { recursive: true, force: true });
mkdirSync(S, { recursive: true });
// The wrapper: `mcp add` refused, everything else the real Claude Code. In
// the shape host-preload.mjs starts as node itself (a .cmd it refuses).
const wrapper = join(S, 'claude-noadd');
const wrapperJs = join(S, 'claude-noadd.cjs');
writeFileSync(wrapperJs, `const a = process.argv.slice(2);
require('fs').appendFileSync(${JSON.stringify(join(S, 'claude-calls.log'))}, a.slice(0, 3).join(' ') + ' cwd=' + process.cwd() + '\\n');
if (a[0] === 'mcp' && a[1] === 'add') { process.stderr.write('the probe refuses mcp add\\n'); process.exit(1); }
const r = require('child_process').spawnSync(${JSON.stringify(CLAUDE)}, a, { stdio: 'inherit', windowsHide: true });
process.exit(r.status ?? 1);
`);
writeFileSync(wrapper, `#!/bin/sh\nexec ${JSON.stringify(fwd(process.execPath))} ${JSON.stringify(fwd(wrapperJs))} "$@"\n`);

const board = spawn(process.execPath, ['src/server.js'], { cwd: CORE, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
  env: { ...env0, PORT: String(PORT), DB_PATH: join(S, 'board.db'), ORCH_AUTH_TOKEN: KEY, ORCH_AUTH_MODE: 'enforce', ORCH_UPLOAD_DIR: join(S, 'staged') } });
mine.push(board);
let boardLog = ''; board.stdout.on('data', (d) => { boardLog += d; }); board.stderr.on('data', (d) => { boardLog += d; });
if (!(await until(async () => (await fetch(`${BOARD}/health`)).ok, 20000))) { console.log('board never healthy', boardLog.slice(-400)); process.exit(1); }

const results = [];
for (const order of orders.length ? orders : ['cli-first', 'vscode-first']) {
  const C = join(S, order), home = join(C, 'home'), cfg = join(C, 'cfg'), roots = join(C, 'roots'), dir = join(roots, 'desk');
  for (const d of [home, cfg, dir]) mkdirSync(d, { recursive: true });
  const U = fwd(dir), L = U.replace(/^([A-Z]):/, (_, c) => `${c.toLowerCase()}:`);
  const entry = (agent) => ({ type: 'http', url: `${BOARD}/mcp`, headers: { 'X-Channel': CH, 'X-Agent': agent, 'X-Orchestratinator-Key': KEY } });
  const proj = () => ({ allowedTools: [], mcpServers: { orchestratinator: entry('mv-a') }, hasTrustDialogAccepted: true });
  const projects = order === 'cli-first' ? { [U]: proj(), [L]: proj() } : { [L]: proj(), [U]: proj() };
  const file = join(cfg, '.claude.json');
  writeFileSync(file, JSON.stringify({ numStartups: 4, projects, userID: 'scratch' }, null, 2) + '\n');
  // A .mcp.json of the repository's own: this board's entry beside another
  // server, four spaces and CRLF, so a rewrite shows in the bytes.
  const mcpJson = join(dir, '.mcp.json');
  const mcpBytes = JSON.stringify({ mcpServers: { github: { type: 'stdio', command: 'gh-mcp' }, orchestratinator: entry('mv-a') } }, null, 4).replaceAll('\n', '\r\n') + '\r\n';
  writeFileSync(mcpJson, mcpBytes);
  const id = `cw-move-${order}`;
  const host = fork(join(CORE, 'host', 'index.js'), [], { cwd: CORE, windowsHide: true, silent: true, execArgv: ['--import', `file:///${fwd(PRELOAD)}`],
    env: { ...env0, HOME: home, USERPROFILE: home, WIN_SUITE_HOME: home, WIN_SUITE_REFUSED: join(C, 'refused.log'),
      ORCH_HOST_ROOTS: roots, CLAUDE_CONFIG_DIR: cfg, ORCH_HOST_CONFIG: join(C, 'none', 'host.json'), ORCH_HOST_CLAUDE: wrapper,
      ORCH_URL: BOARD, ORCH_AUTH_TOKEN: KEY, ORCH_HOST_ID: id, ORCH_HOST_NAME: 'Move probe', ORCH_HOST_HEARTBEAT_MS: '1000',
      ORCH_HANDED_FILE: join(C, 'handed.json'), ORCH_HOST_SEATS: join(C, 'seats'), ORCH_DESK_PIDS_DIR: join(C, 'pids'), ORCH_HOST_UPLOADS: join(C, 'uploads'),
      ORCH_HOST_RENAMED: join(C, 'renamed.json'), ORCH_EDITOR_OPEN: join(C, 'none', 'editor'), ORCH_TERMINAL: 'none-in-probe', ORCH_FOLDER_DIALOG: join(C, 'none', 'dialog') } });
  mine.push(host);
  let log = ''; host.stdout.on('data', (d) => { log += d; }); host.stderr.on('data', (d) => { log += d; });
  const live = await until(async () => { const f = await (await api('/api/floor')).json(); return f.channels?.find((c) => c.channel === CH)?.desks.find((d) => d.agent === 'mv-a' && d.hosted?.live) ?? null; }, 30000);
  const r = await api('/api/floor/desk', { host_id: id, path: dir, channel: CH, agent: 'mv-b', open: false });
  const taken = { status: r.status, body: await r.json().catch(() => null) };
  const said = await until(async () => (/put back|could not bind/.test(log) ? log : null), 45000);
  await sleep(1500);
  const p = JSON.parse(readFileSync(file, 'utf8')).projects;
  const show = (k) => { const s = p[k]?.mcpServers ?? {}; return Object.fromEntries(Object.entries(s).map(([n, e]) => [n, `${e.headers?.['X-Channel']}/${e.headers?.['X-Agent']}`])); };
  const res = {
    order, keysInFile: Object.keys(p).map((k) => (k === U ? 'C:/…' : k === L ? 'c:/…' : k)),
    deskLiveBefore: !!live, take: taken,
    hostLines: log.split(/\r?\n/).filter((l) => /mv-b|mv-a|put back|could not|refuses|local-scope|\.mcp\.json/.test(l)).map((l) => l.replace(/^\[host\] /, '').slice(0, 300)),
    after: { 'C:/…': show(U), 'c:/…': show(L) },
    mcpJsonSame: readFileSync(mcpJson, 'utf8') === mcpBytes,
    oldUnderBoth: JSON.stringify(show(U)) === JSON.stringify({ orchestratinator: `${CH}/mv-a` }) && JSON.stringify(show(L)) === JSON.stringify({ orchestratinator: `${CH}/mv-a` }),
    saidPutBack: !!said && /so the old binding was put back/.test(said),
  };
  res.fullLog = join(C, "host.log"); writeFileSync(res.fullLog, log); writeFileSync(join(C, "board-at-end.log"), boardLog);
  results.push(res);
  console.log(JSON.stringify(res, null, 1));
  // Ended as the app ends it: by message, then by its pid.
  try { host.send({ type: 'stop' }); } catch { /* gone */ }
  await Promise.race([new Promise((d) => host.once('exit', d)), sleep(8000)]);
  if (host.exitCode === null) try { process.kill(host.pid); } catch { /* gone */ }
}
try { process.kill(board.pid); } catch { /* gone */ }
await sleep(1500);
writeFileSync(join(S, 'results.json'), JSON.stringify(results, null, 1));
const calls = join(S, 'claude-calls.log');
console.log('claude calls:\n' + (existsSync(calls) ? readFileSync(calls, 'utf8').split('\n').filter((l) => /^mcp /.test(l)).join('\n') : 'none'));
console.log('pids started:', mine.map((c) => c.pid).join(' '), 'still running:', mine.filter((c) => c.exitCode === null && c.signalCode === null).map((c) => c.pid).join(' ') || 'none');
