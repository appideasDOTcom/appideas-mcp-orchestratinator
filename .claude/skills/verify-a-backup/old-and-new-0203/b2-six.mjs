// B2: one tree's real board and real host (test/addon-both.mjs's pattern: its stand-in Claude Code, a scratch HOME), the six listed add-ons added from a stand-in list.
//   node b2-six.mjs <old|new> <board port> <list port>
import { execFileSync, spawn } from 'node:child_process';
import { appendFileSync, chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import Database from '/private/tmp/or5-core-proof/new/node_modules/better-sqlite3/lib/index.js';
import { assert, eq, fails, save, P } from './lib.mjs';
const [tree, PORT, LPORT] = process.argv.slice(2);
const B = `http://127.0.0.1:${PORT}`; const LIST = `http://127.0.0.1:${LPORT}`; const KEY = 'or5-b2-key';
const FIX = `${P}/B/${tree}`;
if (existsSync(FIX)) { console.error(`${FIX} is there already`); process.exit(2); }
const HOME = `${FIX}/home`; const CLAUDE_HOME = `${HOME}/.claude`; const DESK = `${FIX}/desks/alpha`; const DATA = `${FIX}/hostdata`;
const CONTROLS = `${FIX}/controls.log`; const STARTS = `${FIX}/starts.log`; const REPLIES = `${FIX}/replies.log`;
for (const d of [DESK, `${CLAUDE_HOME}/sessions`, DATA]) mkdirSync(d, { recursive: true });
writeFileSync(`${HOME}/.claude.json`, '{"projects":{}}\n');
writeFileSync(`${DESK}/.mcp.json`, JSON.stringify({ mcpServers: { orchestratinator: { type: 'http', url: `${B}/mcp`, headers: { 'X-Channel': 'alpha', 'X-Agent': 'dev', 'X-Orchestratinator-Key': KEY } } } }, null, 2));
// The suite's own stand-in Claude Code, taken from this tree's test/addon-both.mjs as written.
{
  const src = readFileSync(`${P}/${tree}/test/addon-both.mjs`, 'utf8');
  const from = src.indexOf('writeFileSync(`${FIX}/claude.cjs`'); const to = src.indexOf("].join('\\n'));", from) + "].join('\\n'));".length;
  new Function('writeFileSync', 'FIX', 'STARTS', 'CLAUDE_HOME', 'CONTROLS', 'REPLIES', src.slice(from, to))(writeFileSync, FIX, STARTS, CLAUDE_HOME, CONTROLS, REPLIES);
  writeFileSync(`${FIX}/claude`, `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(`${FIX}/claude.cjs`)} "$@"\n`);
  chmodSync(`${FIX}/claude`, 0o755);
}
const until = async (fn, ms = 30000) => { const stop = Date.now() + ms; for (;;) { const v = await fn(); if (v) return v; if (Date.now() > stop) return null; await sleep(200); } };
const lines = (f) => (existsSync(f) ? readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
const api = async (method, path, body) => { const r = await fetch(`${B}${path}`, { method, headers: body === undefined ? {} : { 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }); const text = await r.text(); let json = null; try { json = JSON.parse(text); } catch { /* not JSON */ } return { status: r.status, body: json ?? text }; };
const procs = [];
const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^ORCH_|^CLAUDE/.test(k)));
const start = (name, cwd, args, env) => { const p = spawn(process.execPath, args, { cwd, env: { ...clean, ...env }, stdio: ['ignore', 'pipe', 'pipe'] }); const log = (d) => appendFileSync(`${FIX}/${name}.log`, d); p.stdout.on('data', log); p.stderr.on('data', log); procs.push(p); return p; };
const stop = async (p) => { if (p.exitCode !== null || p.signalCode !== null) return; const done = new Promise((ok) => p.once('exit', ok)); p.kill('SIGTERM'); await Promise.race([done, sleep(10000)]); if (p.exitCode === null && p.signalCode === null) p.kill('SIGKILL'); };
const kids = (pid) => { try { return execFileSync('pgrep', ['-P', String(pid)], { encoding: 'utf8' }).split('\n').filter(Boolean).map((k) => execFileSync('ps', ['-ww', '-o', 'pid=,command=', '-p', k], { encoding: 'utf8' }).trim()); } catch { return []; } };
const NET = { OR5_NET_LOG: `${FIX}/net.log` };
const PRE = ['--import', `${P}/kit/preload.mjs`];
let list; let server; let host;
try {
  list = start('list', `${P}/kit/list`, [`${P}/kit/list/serve.mjs`, LPORT], {});
  server = start('board', `${P}/${tree}`, [...PRE, 'src/server.js'], { ...NET, PORT, HOST: '127.0.0.1', DB_PATH: `${FIX}/board.db`, ORCH_AUTH_TOKEN: KEY, ORCH_RELAY_SECRET: 'd'.repeat(64), ORCH_ADDONS_LIST: LIST, ORCH_OPEN_URL: `file:${FIX}/opened-board.txt` });
  const health = await until(async () => { try { const r = await fetch(`${B}/health`); return r.ok ? r.json() : null; } catch { return null; } });
  assert(!!health, `the ${tree} board is up`, 'no /health');
  console.log(`  board ${health?.version}, pid ${server.pid}`);
  host = start('host', `${P}/${tree}`, [...PRE, 'host/index.js'], { ...NET, HOME, ORCH_TMUX: '/nonexistent/orch-suite-has-no-tmux', ORCH_CANARY: 'off', ORCH_HOST_SCOPE_CEILING: FIX, ORCH_CLAUDE_HOME: CLAUDE_HOME, ORCH_URL: B, ORCH_AUTH_TOKEN: KEY, ORCH_HOST_ROOTS: `${FIX}/desks`, ORCH_HOST_ID: `or5-${tree}`, ORCH_HOST_NAME: 'Proof Mac', ORCH_HOST_CLAUDE: `${FIX}/claude`, ORCH_HOST_WATCH_MS: '300', ORCH_HOST_CONFIG: `${DATA}/host.json`, ORCH_HOST_SEATS: `${FIX}/seats`, ORCH_DESK_PIDS_DIR: `${FIX}/pids`, ORCH_HOST_HEARTBEAT_MS: '2000', ORCH_STOP_GRACE_MS: '2000', ORCH_ADDONS_LIST: LIST, ORCH_OPEN_URL: `file:${FIX}/opened.txt` });
  const can = await until(async () => (await api('GET', '/api/addons')).body?.can_add?.find((h) => h.host_id === `or5-${tree}`) ?? null);
  assert(!!can, 'the real host registered, and the board lists it as a computer an add-on can be added on', (await api('GET', '/api/addons')).body);
  console.log(`  host pid ${host.pid}`);
  const listed = await api('GET', '/api/addons/list');
  save(`${FIX}/list-answer.json`, listed.body);
  const entries = listed.body?.list ?? [];
  eq([listed.status, entries.map((e) => e.id ?? e.manifest?.id).sort()], [200, ['canva', 'jira', 'linear', 'pages-and-databases', 'sentry', 'trello']], 'GET /api/addons/list: the six, from the stand-in list');
  const adds = {};
  for (const e of entries) {
    const id = e.id ?? e.manifest?.id;
    const r = await api('POST', '/api/addons/add', { host_id: `or5-${tree}`, list: id, sha256: e.sha256, floors: 'all' });
    adds[id] = r;
    assert(r.status === 200 && r.body?.id === id, `${id} ${e.version ?? e.manifest?.version}: POST /api/addons/add is taken (${r.status}${r.body?.error ? ` ${r.body.error}` : ''})`, r.body);
  }
  save(`${FIX}/add-answers.json`, adds);
  const rows = async () => (await api('GET', '/api/addons')).body;
  await until(async () => (await rows()).addons?.length === 6 && (await rows()).addons.every((a) => a.state?.code && !['waiting_host', 'checking'].includes(a.state.code)), 30000);
  await sleep(4000);   // two more of the host's registrations, a sync among them
  const now = await rows();
  save(`${FIX}/addons.json`, now);
  for (const a of now.addons ?? []) console.log(`  ${a.id} ${a.version}: state ${JSON.stringify(a.state)}, can ${JSON.stringify(a.can)}, on ${a.on}, signed_in ${a.signed_in}`);
  const before = kids(host.pid);
  eq(before, [], 'the host has no child process: no connector is kept');
  // A turn on the desk: what its Claude Code is handed.
  const chat = await api('POST', '/api/floor/chat', { channel: 'alpha', agent: 'dev', text: 'what do you have' });
  const reply = await until(() => lines(REPLIES).at(-1)?.reply ?? null, 30000);
  const sets = lines(CONTROLS).filter((c) => c.subtype === 'mcp_set_servers').map((c) => Object.keys(c.servers ?? {}).sort());
  console.log(`  chat ${chat.status}; the desk's stand-in Claude Code answered ${JSON.stringify(reply)}; mcp_set_servers: ${JSON.stringify(sets)}`);
  await sleep(1500);
  const after = kids(host.pid).map((l) => l.replace(/^\d+ /, '').replaceAll(FIX, '<run>'));
  console.log(`  the host's children after the turn: ${JSON.stringify(after)}`);
  const then = await rows();
  save(`${FIX}/addons-after-turn.json`, then);
  const d = new Database(`${FIX}/board.db`, { readonly: true });
  const tables = d.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('work_spans', 'addon_store') ORDER BY name").all().map((r) => r.name);
  const counts = Object.fromEntries(tables.map((t) => [t, d.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n]));
  d.close();
  console.log(`  new tables on this board: ${JSON.stringify(counts)}`);
  const walk = (dir, at = '') => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(`${dir}/${e.name}`, `${at}${e.name}/`) : [`${at}${e.name}`])).sort();
  save(`${FIX}/summary.json`, { tree, version: health?.version, at: new Date().toISOString(), children_before_turn: before, children_after_turn: after, reply, mcp_set_servers: sets, counts, host_files: walk(DATA), opened: existsSync(`${FIX}/opened.txt`) ? readFileSync(`${FIX}/opened.txt`, 'utf8') : null, net: existsSync(`${FIX}/net.log`) ? readFileSync(`${FIX}/net.log`, 'utf8').split('\n').filter(Boolean) : [], list_hits: readFileSync(`${FIX}/list.log`, 'utf8').split('\n').filter(Boolean).map((l) => l.split(' ').slice(1).join(' ')) });
} finally {
  for (const p of [host, server, list]) if (p) await stop(p);
  // The desk's stand-in Claude Code, if the host left one: by pid, and only if its command line names this run's folder.
  for (const s of lines(STARTS)) { try { const c = execFileSync('ps', ['-ww', '-o', 'command=', '-p', String(s.pid)], { encoding: 'utf8' }); if (c.includes(FIX)) { process.kill(s.pid, 'SIGKILL'); console.log(`  ended the stand-in Claude Code ${s.pid}`); } } catch { /* gone */ } }
}
console.log(fails() ? `FAIL ${fails()}` : 'PASS', new Date().toISOString());
process.exit(fails() ? 1 : 0);
