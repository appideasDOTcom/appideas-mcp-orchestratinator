// QA 18258's real-machine rows W2, W3, W4 on the PC, core at the copy given.
//   node w-rows.mjs <core dir with node_modules> [W2] [W3] [W4]
// A scratch board (its own port and database) and, per scene, a scratch HOME,
// CLAUDE_CONFIG_DIR, roots and a real host (host-preload.mjs, as check-host
// runs it) whose Claude Code is the real claude.exe (signed out there, so no
// desk starts; every binding command is the real CLI). Nothing on screen.
// Every process this starts is held as a ChildProcess and ended by it.
import { fork, spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const [CORE, ...want] = process.argv.slice(2);
const scenes = want.length ? want : ['W2', 'W3', 'W4'];
const PRELOAD = join(CORE, '.claude', 'skills', 'measure-the-desktop', 'windows', 'host-preload.mjs');
const S = join(tmpdir(), 'orch-01912qa-w');
const fwd = (p) => p.replaceAll('\\', '/');
const lowDrive = (p) => p.replace(/^([A-Z]):/, (_, c) => `${c.toLowerCase()}:`);
const PORT = 8973, BOARD = `http://127.0.0.1:${PORT}`, KEY = 'w-rows-key', CH = 'wq';
const OTHER = 'http://127.0.0.1:9'; // a second board's origin, for W4's seat row
const CLAUDE = join(process.env.USERPROFILE, '.local', 'bin', 'claude.exe');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const env0 = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(ORCH_|CLAUDE|NODE_OPTIONS$)/i.test(k)));
env0.ORCH_ADDONS_LIST = process.env.ORCH_ADDONS_LIST || 'off'; // never the public list
const api = async (path, body) => {
  const r = await fetch(`${BOARD}${path}`, { method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json', 'x-orchestratinator-key': KEY }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => null) };
};
async function until(fn, ms) { const t = Date.now(); while (Date.now() - t < ms) { const v = await fn().catch(() => null); if (v) return v; await sleep(250); } return null; }
const mine = [];
const out = {};

rmSync(S, { recursive: true, force: true });
mkdirSync(S, { recursive: true });
// host-preload.mjs starts a `#!/bin/sh` Claude Code as node and refuses an
// .exe or .cmd, so the host's Claude Code is this shape: every call passed
// to the real claude.exe, each logged.
const wrapperJs = join(S, 'claude-pass.cjs');
writeFileSync(wrapperJs, `const a = process.argv.slice(2);
require('fs').appendFileSync(${JSON.stringify(join(S, 'claude-calls.log'))}, a.slice(0, 4).join(' ') + ' cwd=' + process.cwd() + '\\n');
const r = require('child_process').spawnSync(${JSON.stringify(CLAUDE)}, a, { stdio: 'inherit', windowsHide: true });
process.exit(r.status ?? 1);
`);
const WRAPPER = join(S, 'claude-pass');
writeFileSync(WRAPPER, `#!/bin/sh\nexec ${JSON.stringify(fwd(process.execPath))} ${JSON.stringify(fwd(wrapperJs))} "$@"\n`);
const board = spawn(process.execPath, ['src/server.js'], { cwd: CORE, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
  env: { ...env0, PORT: String(PORT), DB_PATH: join(S, 'board.db'), ORCH_AUTH_TOKEN: KEY, ORCH_AUTH_MODE: 'enforce', ORCH_UPLOAD_DIR: join(S, 'staged') } });
mine.push(board);
let boardLog = ''; board.stdout.on('data', (d) => { boardLog += d; }); board.stderr.on('data', (d) => { boardLog += d; });
if (!(await until(async () => (await fetch(`${BOARD}/health`)).ok, 20000))) { console.log('board never healthy', boardLog.slice(-400)); process.exit(1); }

const entry = (agent) => ({ type: 'http', url: `${BOARD}/mcp`, headers: { 'X-Channel': CH, 'X-Agent': agent, 'X-Orchestratinator-Key': KEY } });

/** A scene: its own HOME, config dir, roots, folder and host. `both` files
 *  the folder under C:/… and c:/… (as the CLI and a VS Code tab write it). */
async function scene(name, { bound = null, both = false, differ = false } = {}) {
  const C = join(S, name), home = join(C, 'home'), cfg = join(C, 'cfg'), roots = join(C, 'roots'), dir = join(roots, 'desk');
  for (const d of [home, cfg, dir]) mkdirSync(d, { recursive: true });
  const U = fwd(dir), L = lowDrive(U);
  const proj = (agent) => ({ allowedTools: [], mcpServers: agent ? { orchestratinator: entry(agent) } : {}, hasTrustDialogAccepted: true });
  // `differ`: the c:/… entry has a second server beside this board's, so the
  // two entries are not identical, Claude Code's remove clears C:/… only, and
  // the host's own write (editEverySpelling, writeJson) has c:/… to change.
  const lower = differ ? { ...proj(bound), mcpServers: { ...proj(bound).mcpServers, other: { type: 'stdio', command: 'other-mcp' } } } : proj(bound);
  const projects = both ? { [U]: proj(bound), [L]: lower } : bound ? { [U]: proj(bound) } : {};
  const file = join(cfg, '.claude.json');
  writeFileSync(file, JSON.stringify({ numStartups: 4, projects, userID: 'scratch' }, null, 2) + '\n');
  const id = `cw-w-${name.toLowerCase()}`;
  const pids = join(C, 'pids');
  const host = fork(join(CORE, 'host', 'index.js'), [], { cwd: CORE, windowsHide: true, silent: true, execArgv: ['--import', `file:///${fwd(PRELOAD)}`],
    env: { ...env0, HOME: home, USERPROFILE: home, WIN_SUITE_HOME: home, WIN_SUITE_REFUSED: join(C, 'refused.log'),
      ORCH_HOST_ROOTS: roots, CLAUDE_CONFIG_DIR: cfg, ORCH_HOST_CONFIG: join(C, 'none', 'host.json'), ORCH_HOST_CLAUDE: WRAPPER,
      ORCH_URL: BOARD, ORCH_AUTH_TOKEN: KEY, ORCH_HOST_ID: id, ORCH_HOST_NAME: `W rows ${name}`, ORCH_HOST_HEARTBEAT_MS: '1000',
      ORCH_HANDED_FILE: join(C, 'handed.json'), ORCH_HOST_SEATS: join(C, 'seats'), ORCH_DESK_PIDS_DIR: pids, ORCH_HOST_UPLOADS: join(C, 'uploads'),
      ORCH_HOST_RENAMED: join(C, 'renamed.json'), ORCH_EDITOR_OPEN: join(C, 'none', 'editor'), ORCH_TERMINAL: 'none-in-probe', ORCH_FOLDER_DIALOG: join(C, 'none', 'dialog') } });
  mine.push(host);
  const s = { C, home, cfg, dir, U, L, file, id, host, pids, log: '' };
  host.stdout.on('data', (d) => { s.log += d; }); host.stderr.on('data', (d) => { s.log += d; });
  s.lines = (re) => s.log.split(/\r?\n/).filter((l) => re.test(l)).map((l) => l.replace(/^\[host\] /, '').slice(0, 400));
  s.desk = async (agent) => { const f = await api('/api/floor'); return f.body?.channels?.find((c) => c.channel === CH)?.desks.find((d) => d.agent === agent) ?? null; };
  s.live = (agent, ms = 30000) => until(async () => { const d = await s.desk(agent); return d?.hosted?.live ? d : null; }, ms);
  s.gone = (agent, ms = 30000) => until(async () => { const d = await s.desk(agent); return !d?.hosted?.live ? true : null; }, ms);
  s.keys = () => {
    const p = JSON.parse(readFileSync(file, 'utf8')).projects ?? {};
    const show = (k) => (k in p ? Object.fromEntries(Object.entries(p[k]?.mcpServers ?? {}).map(([n, e]) => [n, `${e.headers?.['X-Channel']}/${e.headers?.['X-Agent']}`])) : '(no key)');
    return { 'C:/…': show(U), 'c:/…': show(L), other: Object.keys(p).filter((k) => k !== U && k !== L) };
  };
  // What a real Claude Code started in the folder finds, with its working
  // directory spelled C:\… (the CLI) and c:\… (as a VS Code tab may start it).
  s.cliSees = () => Object.fromEntries([['C:\\…', dir], ['c:\\…', lowDrive(dir)]].map(([k, cwd]) => {
    const r = spawnSync(CLAUDE, ['mcp', 'get', 'orchestratinator'], { cwd, env: { ...env0, HOME: home, USERPROFILE: home, CLAUDE_CONFIG_DIR: cfg }, encoding: 'utf8', windowsHide: true, timeout: 60000 });
    const t = `${r.stdout}${r.stderr}`;
    return [k, /X-Agent: *([\w-]+)/i.test(t) ? `found, X-Agent ${RegExp.$1}` : t.trim().split('\n')[0].slice(0, 160)];
  }));
  s.leftovers = () => readdirSync(cfg).filter((f) => f !== '.claude.json' && f.startsWith('.claude.json'));
  s.rule = () => { const f = join(dir, '.claude', 'settings.local.json'); return existsSync(f) ? (JSON.parse(readFileSync(f, 'utf8')).permissions?.allow ?? []) : '(no file)'; };
  s.stop = async () => {
    writeFileSync(join(C, 'host.log'), s.log);
    try { host.send({ type: 'stop' }); } catch { /* gone */ }
    await Promise.race([new Promise((d) => host.once('exit', d)), sleep(8000)]);
    if (host.exitCode === null && host.signalCode === null) try { process.kill(host.pid); } catch { /* gone */ }
  };
  return s;
}
/** Wait until the host has done the work the board queued: a line in its log. */
const said = (s, re, ms = 30000) => until(async () => (re.test(s.log) ? true : null), ms);
// Asked again while the board answers no_host: a host with no desk yet takes a moment to register.
const take = async (s, agent) => (await until(async () => { const r = await api('/api/floor/desk', { host_id: s.id, path: s.dir, channel: CH, agent, open: false }); return r.body?.code === 'no_host' ? null : r; }, 30000)) ?? { status: 0, body: 'no_host for 30 s' };
const errorsOn = async (agent) => { const d = await (async () => { const f = await api('/api/floor'); return f.body?.channels?.find((c) => c.channel === CH)?.desks.find((x) => x.agent === agent) ?? null; })(); return d ? Object.fromEntries(Object.entries({ ...d, ...(d.hosted ?? {}) }).filter(([k, v]) => /await|error|notice|state/i.test(k) && v != null)) : null; };
// The desk's own lines the floor shows (an error from the host is one, labeled as the host's).
const linesOn = async (agent) => { const r = await api(`/api/floor/turns?channel=${CH}&agent=${agent}&limit=10`); return (r.body?.turns ?? r.body ?? []).slice?.(-6).map((t) => `${t.kind ?? t.role ?? ''}: ${String(t.text ?? '').slice(0, 300)}`) ?? r.status; };

/** A process holding the settings file open, as an editor or a second Claude Code may. */
function holdOpen(file) {
  const c = spawn(process.execPath, ['-e', `const fs=require('fs');const fd=fs.openSync(${JSON.stringify(file)},'r');process.stdout.write('held\\n');setInterval(()=>{},1e6)`], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
  mine.push(c);
  return new Promise((r) => c.stdout.once('data', () => r(c)));
}
const release = async (c) => { try { c.kill(); } catch { /* gone */ } await Promise.race([new Promise((d) => c.once('exit', d)), sleep(3000)]); };

if (scenes.includes('W2')) {
  const s = await scene('W2', { bound: 'w2-a', both: true });
  const r = { start: s.keys(), live: !!(await s.live('w2-a')) };
  r.cliAtStart = s.cliSees();
  r.rename = await api('/api/admin/rename/agent', { channel: CH, agent: 'w2-a', to: 'w2-r' });
  await said(s, /w2-r/); await s.live('w2-r'); await sleep(1500);
  r.afterRename = s.keys(); r.cliAfterRename = s.cliSees();
  r.retake = await take(s, 'w2-t');
  await said(s, /wq\/w2-t: bound|could not bind|not bound/); await s.live('w2-t'); await sleep(1500);
  r.afterRetake = s.keys(); r.cliAfterRetake = s.cliSees();
  r.leave = await api('/api/floor/desk/leave', { channel: CH, agent: 'w2-t' });
  await said(s, /removed the local-scope entry|could not remove/); await s.gone('w2-t'); await sleep(1500);
  r.afterLeave = s.keys(); r.cliAfterLeave = s.cliSees();
  r.leftovers = s.leftovers();
  r.hostLines = s.lines(/w2-|local-scope|spelling|settings file/);
  await s.stop();
  out.W2 = r; console.log('W2', JSON.stringify(r, null, 1));
}

if (scenes.includes('W3')) {
  const s = await scene('W3', { bound: 'w3-a', both: true, differ: true });
  const r = { start: s.keys(), live: !!(await s.live('w3-a')) };
  let h = await holdOpen(s.file);
  const n0 = s.log.length;
  r.rename = await api('/api/admin/rename/agent', { channel: CH, agent: 'w3-a', to: 'w3-r' });
  await until(async () => (s.log.length > n0 && /w3-r|w3-a/.test(s.log.slice(n0)) ? true : null), 30000); await sleep(4000);
  r.renameHeld = { keys: s.keys(), leftovers: s.leftovers(), floor: await errorsOn('w3-r') ?? await errorsOn('w3-a'), deskLines: [await linesOn('w3-r'), await linesOn('w3-a')], lines: s.log.slice(n0).split(/\r?\n/).filter(Boolean).map((l) => l.slice(0, 400)) };
  await release(h); await sleep(4000);
  r.renameAfterRelease = { keys: s.keys(), leftovers: s.leftovers() };
  const deskNow = (await s.desk('w3-r'))?.hosted?.live ? 'w3-r' : 'w3-a';
  h = await holdOpen(s.file);
  const n1 = s.log.length;
  r.leave = await api('/api/floor/desk/leave', { channel: CH, agent: deskNow });
  await until(async () => (/removed the local-scope|could not|unbind/.test(s.log.slice(n1)) ? true : null), 30000); await sleep(4000);
  r.leaveHeld = { agent: deskNow, keys: s.keys(), leftovers: s.leftovers(), floor: await errorsOn(deskNow), deskLines: await linesOn(deskNow), lines: s.log.slice(n1).split(/\r?\n/).filter(Boolean).map((l) => l.slice(0, 400)) };
  await release(h); await sleep(4000);
  r.leaveAfterRelease = { keys: s.keys(), leftovers: s.leftovers(), live: !!(await s.desk(deskNow))?.hosted?.live };
  await s.stop();
  out.W3 = r; console.log('W3', JSON.stringify(r, null, 1));
}

if (scenes.includes('W3b')) {
  // The host's own write under the hold: c:/… holds this board's entry under
  // another name ("orch2"), which `claude mcp remove orchestratinator` does
  // not touch, so the rename's editEverySpelling has to rewrite it (writeJson).
  const s = await scene('W3b', { bound: 'w3b-a' });
  const p = JSON.parse(readFileSync(s.file, 'utf8'));
  p.projects[s.L] = { allowedTools: [], mcpServers: { orch2: entry('w3b-a') }, hasTrustDialogAccepted: true };
  writeFileSync(s.file, JSON.stringify(p, null, 2) + '\n');
  const r = { start: s.keys(), live: !!(await s.live('w3b-a')) };
  const h = await holdOpen(s.file);
  const n0 = s.log.length;
  r.rename = await api('/api/admin/rename/agent', { channel: CH, agent: 'w3b-a', to: 'w3b-r' });
  await until(async () => (/w3b-r/.test(s.log.slice(n0)) ? true : null), 30000); await sleep(5000);
  r.held = { keys: s.keys(), leftovers: s.leftovers(), floor: await errorsOn('w3b-r') ?? await errorsOn('w3b-a'), lines: s.log.slice(n0).split(/\r?\n/).filter(Boolean).map((l) => l.slice(0, 400)) };
  await release(h); await sleep(6000);
  r.afterRelease = { keys: s.keys(), leftovers: s.leftovers(), cli: s.cliSees() };
  await s.stop();
  out.W3b = r; console.log('W3b', JSON.stringify(r, null, 1));
}

if (scenes.includes('W4')) {
  // The folder's desk taken from the floor (so the rule is the host's, on
  // record), then a second session's seat recorded in the shared seats file
  // by another board's host, its folder spelled as given; then Leave.
  const spellings = { exact: (d) => d, lowerDrive: (d) => lowDrive(d), slashes: (d) => fwd(d) };
  out.W4 = {};
  for (const [label, spell] of Object.entries(spellings)) {
    const s = await scene(`W4-${label}`);
    const agent = `w4-${label.toLowerCase()}`;
    const r = { take: await take(s, agent) };
    await said(s, new RegExp(`${agent}: bound|could not bind`)); r.live = !!(await s.live(agent));
    r.ruleAfterTake = s.rule();
    const seatCwd = spell(s.dir);
    mkdirSync(join(s.C, 'seats'), { recursive: true });
    writeFileSync(join(s.C, 'seats', 'seats.json'), JSON.stringify({ seats: [{ channel: CH, agent: `${agent}-2`, cwd: seatCwd, board: OTHER }] }, null, 2) + '\n');
    r.seatCwd = seatCwd; r.deskCwd = s.dir;
    r.leave = await api('/api/floor/desk/leave', { channel: CH, agent });
    await said(s, new RegExp(`${agent}: removed the local-scope|${agent}: could not|unbind_failed`)); await s.gone(agent); await sleep(1500);
    r.ruleAfterLeave = s.rule();
    r.ruleTaken = Array.isArray(r.ruleAfterTake) && r.ruleAfterTake.includes('mcp__orchestratinator') && !(Array.isArray(r.ruleAfterLeave) && r.ruleAfterLeave.includes('mcp__orchestratinator'));
    r.hostLines = s.lines(new RegExp(`${agent}|tools rule`));
    await s.stop();
    out.W4[label] = r; console.log(`W4 ${label}`, JSON.stringify(r, null, 1));
  }
}

try { board.kill(); } catch { /* gone */ }
await sleep(1500);
writeFileSync(join(S, 'results.json'), JSON.stringify(out, null, 1));
writeFileSync(join(S, 'board.log'), boardLog);
const calls = join(S, 'claude-calls.log');
console.log('claude calls:\n' + (existsSync(calls) ? readFileSync(calls, 'utf8').split('\n').filter((l) => /^mcp /.test(l)).join('\n') : 'none'));
console.log('pids started:', mine.map((c) => c.pid).join(' '), 'still running:', mine.filter((c) => c.exitCode === null && c.signalCode === null).map((c) => c.pid).join(' ') || 'none');
