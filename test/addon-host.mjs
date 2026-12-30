// Add-ons, the host's half (host/addons.js, host/addon-secrets.js, and the
// hooks in host/desk.js, host/agent.js and host/index.js): the real host
// against a stand-in board and a stand-in Claude Code.
//
// The board is a stand-in because what is held here is the host's side of
// the conversation: `addon` work goes out over the real /api/host/work, its
// answers come back over the real /api/host/events, and the two new routes,
// POST /api/host/addon-secret and POST /api/host/addon-files, are played as
// the design has them (a one-time token, answered once). The board's own
// half has test/addons.mjs.
//
// The stand-in Claude Code speaks the protocol the way test/seats.mjs's does
// (no `init` until the first message, one per turn; a message taken, then
// one `result`), and does three things of its own, each as a real 2.1.357
// was measured to (2026-12-24, on a scratch config dir, no model turn):
//
//   mcp_set_servers  replaces the whole set it was given that way and
//                    answers { added, removed, errors }, before any message
//                    as well as after; a tool is there for a message only
//                    if its server was when the message came (handed over
//                    at that turn's `init`, it was not: the real reading).
//                    With the flag file there it answers as a Claude Code
//                    that has no such request does, "Unsupported control
//                    request subtype: …"
//   a connector      started with the stand-in's OWN environment and the
//                    server's `env` laid over it. That is what Claude Code
//                    does, and why the host hands a desk a launcher and
//                    not the connector's bare command (deskServer)
//   USE <server> <tool> <json>   a message that makes it call that tool of
//                    a server it was handed, and answer with the result
//   ASK              a message that makes it ask a permission, and answer
//                    with what it was told
//   result           carries `model_usage_since_last_result` beside the
//                    three counts a host must not read, as 2.1.357 does
//                    (OR-5's M2), while the fixture's usage.json is there
//   initialize       registers the PreToolUse callback it carries and says
//                    `hooks_applied: true`, before a message or after. Before such a call the callback is
//                    asked: `allow` runs it, `ask` raises a permission (with
//                    no rule offered), and no decision runs it, the stand-in
//                    being in auto. `CALLBACK <tool> <json>` is that question
//                    alone, and its answer
//                    (2.1.357, 2026-12-25, addon-ask-probe.mjs)
//
// The connectors are real: the fixtures in test/fixtures/addons are run by
// this machine's Node under --permission, by the host and by the stand-in.
//   npm run test:addon-host
import { spawn, execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { createSocket } from 'node:dgram';
import { createHash, randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { gzipSync } from 'node:zlib';
import { networkInterfaces } from 'node:os';

// As every suite that starts a host: no tmux of the machine's, no probe of a real Claude Code.
process.env.ORCH_TMUX = '/nonexistent/orch-suite-has-no-tmux';
process.env.ORCH_CANARY = 'off';
// And nothing this shell may carry about add-ons or an app: each host below is told its own.
for (const k of ['ORCH_ADDONS_DIR', 'ORCH_ADDON_SECRETS', 'ORCH_ADDON_NODE', 'ORCH_HOST_SUPERVISOR', 'ORCH_TOKEN_WINS']) delete process.env[k];
// Nor the public list: no host here fetches from it. Each one is given a
// stand-in on 127.0.0.1 by name (startHost, and each Addons made below).
for (const k of ['ORCH_ADDONS_LIST', 'ORCH_ADDON_FETCH_MS']) delete process.env[k];

const PORT = Number(process.env.ADDON_HOST_TEST_PORT ?? 8943);
const BOARD = `http://localhost:${PORT}`;
const KEY = 'addon-host-shared-secret';
mkdirSync('./data', { recursive: true });
const FIX = join(realpathSync('./data'), `addon-host-fixture-${process.pid}`);
process.env.ORCH_HOST_SCOPE_CEILING = FIX;
const HOME = `${FIX}/home`;
const CLAUDE_HOME = `${HOME}/.claude`;
const DESKS = `${FIX}/desks`;
const ALPHA = `${DESKS}/alpha`;   // fl-a / ada
const BETA = `${DESKS}/beta`;     // fl-b / bo
const STARTS = `${FIX}/starts.log`;
const CONTROLS = `${FIX}/controls.log`;
const REPLIES = `${FIX}/replies.log`;
const NO_SET = `${FIX}/no-set-servers.flag`;
// What the stand-in's `result` says its turn used, while this file is there: any JSON, as `model_usage_since_last_result`.
const USAGE = `${FIX}/usage.json`;
// One turn's, as Claude Code 2.1.357 wrote it (OR-5's M2, run1.jsonl, its first result, whole).
const RAW_USAGE = { 'claude-haiku-5-5': { inputTokens: 4, outputTokens: 153, cacheReadInputTokens: 39119, cacheCreationInputTokens: 13973, webSearchRequests: 0, costUSD: 0.0032626900000000004, contextWindow: 1000000, maxOutputTokens: 128000, thinkingTokens: 76, cacheCreationEphemeral5mInputTokens: 0, cacheCreationEphemeral1hInputTokens: 13973, canonicalModel: 'claude-haiku-5-5', provider: 'firstParty', costBasis: 'list' } };
const RAW_USED = { tokens_in: 53096, tokens_out: 153, cost_usd: 0.0032626900000000004, model: 'claude-haiku-5-5' };
const FIXTURES = realpathSync('./test/fixtures/addons');
const SECRET = 'k-SECRET-9f3a71';
const PERSON = 'the-persons-own-token';
process.env.ORCH_CLAUDE_HOME = CLAUDE_HOME;

const { validateManifest, saysOf, envOf, needsOf, hostOfSite, siteCovers } = await import('../host/addon-manifest.js');
// How long a desk's first message waits for its add-ons' tools, short for the one row that waits it out (read once, when the module loads); the hosts below keep the real one.
process.env.ORCH_ADDON_START_WAIT_MS = '400';
// And the kept copy's times and its limit on what it writes, short for the rows that wait them out here; each host below is told its own.
const KEPT_ENV = { ORCH_ADDON_EVENT_IDLE_MS: '1500', ORCH_ADDON_EVENT_INIT_MS: '1200', ORCH_ADDON_EVENT_AGAIN_MS: '400', ORCH_ADDON_EVENT_WRITE_MOST: String(2 * 1024 * 1024) };
Object.assign(process.env, KEPT_ENV);
const { seams, blanked, connectorCommand, deskServer, netFlagOf, NET_FLAGS, converse, Kept, Addons, LIST_BASE, ARCHIVE_MOST, FETCH_MS, listBase, WINDOWS_EMPTIED } = await import('../host/addons.js');
const { packTgz } = await import('../host/addon-tar.js');
const { guarded } = await import('../host/addon-guard.js');
delete process.env.ORCH_ADDON_START_WAIT_MS;
for (const k of Object.keys(KEPT_ENV)) delete process.env[k];
const { fileStore, parentStore, openSecrets } = await import('../host/addon-secrets.js');
const { agentArgs, readRecord, usageOf } = await import('../host/agent.js');

let failures = 0;
const assert = (cond, msg, got) => {
  console.log(`  ${cond ? '✓' : '✗'} ${msg}${cond || got === undefined ? '' : `  (got ${JSON.stringify(got)?.slice(0, 600)})`}`);
  if (!cond) failures++;
};
const eq = (actual, expected, msg) => {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  console.log(`  ${ok ? '✓' : '✗'} ${msg}${ok ? '' : `  (got ${JSON.stringify(actual)?.slice(0, 600)}, want ${JSON.stringify(expected)})`}`);
  if (!ok) failures++;
};
async function until(fn, ms = 20000) {
  const stop = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > stop) return null;
    await sleep(100);
  }
}
const lines = (f) => (existsSync(f) ? readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
const alive = (pid) => { if (!pid) return false; try { process.kill(pid, 0); return true; } catch { return false; } };
const mode = (f) => (statSync(f).mode & 0o777).toString(8);
// What macOS puts in every process's environment by itself: not inherited, and not a setting.
// A connector's environment as an add-on's, by name: less what the system itself puts there, macOS's __CF_USER_TEXT_ENCODING, and on Windows SystemRoot and
// USERPROFILE, which are kept (WINDOWS_EMPTIED in host/addons.js). In one order, since Windows hands a program its environment sorted.
const WIN = process.platform === 'win32';
// A POSIX mode, compared where there is one: Windows has none, and Node reads every file there as 666.
const posix = (v) => (WIN ? null : v);
const sortedEnv = (o) => Object.fromEntries(Object.entries(o).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
const ownEnv = (env) => sortedEnv(Object.fromEntries(Object.entries(env ?? {}).filter(([k]) => k !== '__CF_USER_TEXT_ENCODING' && !(WIN && (k === 'SystemRoot' || k === 'USERPROFILE')))));

/* ───────────── the stand-in board ───────────── */

const board = {
  registrations: [], events: [], queue: [], waiters: [], takes: new Map(), secretAsks: [], nextId: 1, unkeyed: 0,
  // Work is one host's, as on the board: `to` is the host the rows below are about (startHost).
  to: null,
  // `waited`: how long the board says the item sat before it was handed over (its `waited_ms`).
  push(kind, payload, { channel = '*', agent = '*', waited = 0 } = {}) {
    this.queue.push({ host: this.to, id: this.nextId++, kind, channel, agent, payload, waited, created_at: new Date().toISOString() });
    for (const w of this.waiters.splice(0)) w();
  },
};
const server = createServer((req, res) => {
  let raw = '';
  req.on('data', (d) => { raw += d; });
  req.on('end', async () => {
    const url = new URL(req.url, BOARD);
    const body = raw ? JSON.parse(raw) : {};
    const send = (status, json) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(json)); };
    if (req.headers['x-orchestratinator-key'] !== KEY) { board.unkeyed++; return send(401, { error: 'unauthorized' }); }
    if (url.pathname === '/api/host/register') { board.registrations.push(body); return send(200, { ok: true, desks: [] }); }
    if (url.pathname === '/api/host/events') { for (const ev of body.events ?? []) board.events.push({ ...ev, host_id: body.host_id }); return send(200, { ok: true }); }
    if (url.pathname === '/api/host/work') {
      const id = url.searchParams.get('host_id');
      const mine = () => board.queue.filter((w) => w.host === id);
      if (!mine().length) await Promise.race([new Promise((r) => { board.waiters.push(r); }), sleep(Math.min(2000, Number(url.searchParams.get('wait') ?? 0) * 1000))]);
      // A host that has gone takes nothing with it.
      if (req.socket.destroyed) return undefined;
      const work = mine();
      board.queue = board.queue.filter((w) => w.host !== id);
      return send(200, { work: work.map(({ host, waited, ...w }) => ({ ...w, waited_ms: waited })) });
    }
    if (url.pathname === '/api/host/work/release') return send(200, { ok: true, done: 0, released: 0 });
    if (url.pathname === '/api/host/unregister') return send(200, { ok: true });
    // The door for sensitive values, as src/addons.js has it: a take is
    // burned by any read of it, then 404; another host's is 403.
    if (url.pathname === '/api/host/addon-secret' && req.method === 'POST') {
      board.secretAsks.push(body);
      const t = board.takes.get(body.take);
      board.takes.delete(body.take);
      if (!t) return send(404, { error: 'take_gone', code: 'take_gone' });
      if (t.host && t.host !== body.host_id) return send(403, { error: 'host_not_yours', code: 'host_not_yours' });
      return send(200, { ok: true, id: t.id, values: t.values });
    }
    // The door for the files of a `file` add, under the same rules.
    if (url.pathname === '/api/host/addon-files' && req.method === 'POST') {
      const r = fileDoor(body);
      return send(r.status, r.json);
    }
    return send(404, { error: 'not a route of the stand-in board' });
  });
});

/** Ask the host one `addon` op and wait for its one answer. */
async function ask(op, payload = {}, ms = 20000, { waited = 0 } = {}) {
  const req = randomUUID();
  board.push('addon', { req, op, ...payload }, { waited });
  return until(() => board.events.find((e) => e.type === 'addon' && e.req === req) ?? null, ms);
}
const mark = () => board.events.length;
/** The next `addon-state` for an add-on after `from` that `want` accepts. */
const stateAfter = (id, from, want, ms = 20000) => until(() => board.events.slice(from).find((e) => e.type === 'addon-state' && e.id === id && (typeof want === 'string' ? e.state?.code === want : want(e.state)))?.state ?? null, ms);
const statesSince = (id, from) => board.events.slice(from).filter((e) => e.type === 'addon-state' && e.id === id).map((e) => e.state.code);
const row = (id, more = {}) => ({ id, on: true, all_floors: false, floors: ['fl-a'], settings: {}, ...more });
/** Save sensitive values the way the board does: a one-time token, then `secret` work. */
async function saveSecret(id, values, { of = id, host = null } = {}) {
  const take = randomUUID();
  board.takes.set(take, { id: of, values, host });
  return ask('secret', { id, keys: Object.keys(values), take });
}

/* ───────────── files somebody gave the page ───────────── */

/** What the board holds of files, by a one-time token: `{ files, host }`. The stand-in board and each shim below give them through the one door. */
const heldFiles = new Map();
const fileAsks = [];
function fileDoor(body) {
  fileAsks.push(body);
  const t = heldFiles.get(body.take);
  heldFiles.delete(body.take);
  if (!t) return { status: 404, json: { error: 'take_gone', code: 'take_gone' } };
  if (t.host && t.host !== body.host_id) return { status: 403, json: { error: 'host_not_yours', code: 'host_not_yours' } };
  return { status: 200, json: { files: t.files } };
}
/** A shim's `request`: that door, and the values a `secret` op is given. A refusal is thrown as Host.request throws one. */
const shimRequest = (values = { key: SECRET }) => async (path, { body } = {}) => {
  if (path !== '/api/host/addon-files') return { ok: true, id: 'sample', values };
  const r = fileDoor(body);
  if (r.status !== 200) throw Object.assign(new Error(`POST ${path} → ${r.status}`), { status: r.status });
  return r.json;
};
/** An add-on's files as a folder holds them. */
const folderFiles = (dir) => readdirSync(dir).map((name) => ({ name, data: readFileSync(join(dir, name)) }));
const b64 = (files) => files.map((f) => ({ name: f.name, data: f.data.toString('base64') }));
/** The sum the design gives a file add: of the JSON of [[name, base64], ...] in the order of their names. */
const sumOfFiles = (given) => sumOf(JSON.stringify(given.map((f) => [f.name, f.data]).sort((a, b) => (a[0] < b[0] ? -1 : 1))));
/** The manifest a board shows and sends: the shared validator's, through JSON as the work queue has it. */
const shown = (files) => { const said = JSON.parse(files.find((f) => f.name === 'addon.json').data); return JSON.parse(JSON.stringify(validateManifest(said, undefined, { local: true }).manifest ?? said)); };
/** A `file` add's payload, its files put behind the door. `give`: what the door gives, where that is not simply the files. */
function fileAdd(files, { keep = false, manifest = shown(files), give = b64(files), sha256 = sumOfFiles(give), host = null } = {}) {
  const take = randomUUID();
  heldFiles.set(take, { files: give, host });
  return { id: manifest.id, manifest, keep, file: { sha256, take } };
}

/* ───────────── the stand-in Claude Code ───────────── */

const STAND_IN = `${FIX}/claude.cjs`;
function fixture() {
  for (const d of [ALPHA, BETA, `${CLAUDE_HOME}/sessions`, `${FIX}/hostdata-real`]) mkdirSync(d, { recursive: true });
  // The host's own folder, reached through a link: what it hands a desk must name the real one.
  symlinkSync(`${FIX}/hostdata-real`, `${FIX}/hostdata`, 'junction'); // a junction: Windows makes one without Developer Mode, POSIX ignores the type
  writeFileSync(`${HOME}/.claude.json`, `${JSON.stringify({ projects: {} }, null, 2)}\n`);
  const bind = (dir, channel, agent) => writeFileSync(`${dir}/.mcp.json`, JSON.stringify({
    mcpServers: { orchestratinator: { type: 'http', url: `${BOARD}/mcp`, headers: { 'X-Channel': channel, 'X-Agent': agent, 'X-Orchestratinator-Key': KEY } } },
  }, null, 2));
  bind(ALPHA, 'fl-a', 'ada');
  bind(BETA, 'fl-b', 'bo');
  // A file no connector may read.
  writeFileSync(`${FIX}/outside.txt`, 'not the add-on\'s\n');
  writeFileSync(USAGE, JSON.stringify(RAW_USAGE));
  writeFileSync(`${FIX}/claude`, `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(STAND_IN)} "$@"\n`);
  chmodSync(`${FIX}/claude`, 0o755);
  writeFileSync(STAND_IN, [
    `const fs = require('fs'); const path = require('path'); const { randomUUID } = require('crypto'); const { spawn } = require('child_process');`,
    `const CLAUDE_HOME = ${JSON.stringify(CLAUDE_HOME)}; const USAGE = ${JSON.stringify(USAGE)}; const STARTS = ${JSON.stringify(STARTS)}; const CONTROLS = ${JSON.stringify(CONTROLS)}; const REPLIES = ${JSON.stringify(REPLIES)}; const NO_SET = ${JSON.stringify(NO_SET)};`,
    `const argv = process.argv.slice(2);`,
    `if (argv[0] === 'agents') { process.stdout.write('[]'); process.exit(0); }`,
    `if (argv[0] === '--version') { process.stdout.write('2.1.357 (Claude Code)\\n'); process.exit(0); }`,
    `if (argv[0] === 'auth') { process.stdout.write(JSON.stringify({ loggedIn: true, authMethod: 'claude.ai' }) + '\\n'); process.exit(0); }`,
    `if (argv[0] !== '-p') process.exit(2);`,
    `const flag = (f) => { const i = argv.indexOf(f); return i >= 0 ? argv[i + 1] : null; };`,
    `const cwd = process.cwd();`,
    `const resume = flag('--resume');`,
    `const id = resume || randomUUID();`,
    // --mcp-config takes several values, each a file or JSON text; every
    // server in them is there from the start, as Claude Code has them.
    `const given = []; { const i = argv.indexOf('--mcp-config'); if (i >= 0) for (let j = i + 1; j < argv.length && !argv[j].startsWith('--'); j++) given.push(argv[j]); }`,
    `const atStart = {}; for (const g of given) { try { Object.assign(atStart, (g.trim().startsWith('{') ? JSON.parse(g) : JSON.parse(fs.readFileSync(g, 'utf8'))).mcpServers || {}); } catch {} }`,
    // Each file it was given, as it stood at this start: whose it was to read.
    `const files = given.filter((g) => !g.trim().startsWith('{')).map((g) => { try { return { path: g, mode: fs.statSync(g).mode & 0o777, dir: fs.statSync(path.dirname(g)).mode & 0o777 }; } catch { return { path: g, mode: null, dir: null }; } });`,
    `let dynamic = {};`,
    `fs.appendFileSync(STARTS, JSON.stringify({ pid: process.pid, cwd, argv, id, atStart: Object.keys(atStart), defs: atStart, files, person: process.env.PERSON_SECRET ?? null, orch: Object.keys(process.env).filter((k) => k.startsWith('ORCH_')) }) + '\\n');`,
    `const sdir = path.join(CLAUDE_HOME, 'sessions'); fs.mkdirSync(sdir, { recursive: true });`,
    `const sfile = path.join(sdir, process.pid + '.json');`,
    `fs.writeFileSync(sfile, JSON.stringify({ pid: process.pid, sessionId: id, cwd, kind: 'interactive', entrypoint: 'sdk-cli', startedAt: Date.now() }));`,
    `const leave = (code) => { try { fs.unlinkSync(sfile); } catch {} process.exit(code); };`,
    `process.on('SIGTERM', () => leave(143)); process.on('SIGHUP', () => leave(129));`,
    `const dir = path.join(CLAUDE_HOME, 'projects', cwd.replace(/[^A-Za-z0-9]/g, '-'));`,
    `const transcript = path.join(dir, id + '.jsonl');`,
    `const out = (o) => process.stdout.write(JSON.stringify(o) + '\\n');`,
    `const rec = (o) => { fs.mkdirSync(dir, { recursive: true }); fs.appendFileSync(transcript, JSON.stringify(o) + '\\n'); };`,
    `let n = 0; let msgs = 0; let inTurn = false; const taken = [];`,
    `const said = (text, reply) => {`,
    `  const k = ++n;`,
    `  rec({ type: 'user', uuid: 'u' + process.pid + '-' + k, timestamp: new Date().toISOString(), message: { role: 'user', content: text } });`,
    `  rec({ type: 'assistant', uuid: 'a' + process.pid + '-' + k, timestamp: new Date().toISOString(), message: { role: 'assistant', model: 'claude-haiku-5-5', content: [{ type: 'text', text: reply }] } });`,
    `  out({ type: 'assistant', message: { content: [{ type: 'text', text: reply }] } });`,
    `  fs.appendFileSync(REPLIES, JSON.stringify({ pid: process.pid, cwd, text, reply }) + '\\n');`,
    `};`,
    // What the turn used, as 2.1.357 says it (M2): the turn's own beside three counts that are not (the main thread's, and two from the process's start).
    `const used = () => { let u; try { u = JSON.parse(fs.readFileSync(USAGE, 'utf8')); } catch { return {}; } return { model_usage_since_last_result: u, usage: { input_tokens: 7, output_tokens: 7 }, total_cost_usd: 99.5, modelUsage: { 'claude-haiku-5-5': { inputTokens: 777, outputTokens: 777, costUSD: 99.5 } } }; };`,
    `const result = (text) => { inTurn = false; out({ type: 'result', subtype: 'success', is_error: false, result: text, session_id: id, ...used() }); for (const u of taken.splice(0)) out({ type: 'command_lifecycle', command_uuid: u, state: 'completed' }); };`,
    // One tool of a server it was handed, called the way Claude Code starts
    // a stdio server: its own environment with the server's laid over it.
    `const use = (name, tool, args) => new Promise((done) => {`,
    `  const def = { ...atStart, ...dynamic }[name];`,
    `  if (!def) return done('NO SERVER ' + name);`,
    `  const c = spawn(def.command, def.args, { env: { ...process.env, ...(def.env || {}) }, stdio: ['pipe', 'pipe', 'pipe'] });`,
    `  let buf = ''; let err = ''; let ended = false;`,
    `  const end = (t) => { if (ended) return; ended = true; try { c.stdin.end(); } catch {} setTimeout(() => { try { c.kill('SIGKILL'); } catch {} }, 500); done(t); };`,
    `  c.on('error', (e) => end('SPAWN ' + e.message)); c.on('exit', (code) => end('EXIT ' + code + ' ' + err.trim().split('\\n').pop()));`,
    `  c.stderr.on('data', (d) => { err += d; });`,
    `  c.stdout.on('data', (d) => { buf += d; let i; while ((i = buf.indexOf('\\n')) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 1); let m; try { m = JSON.parse(l); } catch { continue; }`,
    `    if (m.id === 1) { c.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\\n'); c.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: tool, arguments: args } }) + '\\n'); }`,
    `    if (m.id === 2) end('TOOL ' + JSON.stringify({ pid: c.pid, ppid: process.pid, result: m.result ?? null, error: m.error ?? null })); } });`,
    `  c.stdin.on('error', () => {});`,
    `  c.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'claude-code', version: '2.1.357' } } }) + '\\n');`,
    `  setTimeout(() => end('SILENT'), 4000);`,
    `});`,
    // The callback, and whatever is asked of the host: a request out, its answer in.
    `let hook = null; const asked = new Map();`,
    `const ask = (request) => new Promise((done) => { const id = randomUUID(); asked.set(id, done); out({ type: 'control_request', request_id: id, request }); });`,
    `const callback = async (tool, input) => (hook && new RegExp(hook.matcher).test(tool) ? await ask({ subtype: 'hook_callback', callback_id: hook.hookCallbackIds[0], input: { hook_event_name: 'PreToolUse', permission_mode: 'auto', tool_name: tool, tool_input: input } }) : null);`,
    `require('readline').createInterface({ input: process.stdin }).on('line', async (line) => {`,
    `  let r; try { r = JSON.parse(line); } catch { return; }`,
    `  if (r.type === 'control_response') { const q = r.response || {}; asked.get(q.request_id)?.(q.response ?? null); asked.delete(q.request_id); return; }`,
    `  if (r.type === 'control_request') {`,
    `    const q = r.request || {};`,
    `    fs.appendFileSync(CONTROLS, JSON.stringify({ pid: process.pid, cwd, inTurn, msgs, ...q }) + '\\n');`,
    `    if (q.subtype === 'mcp_set_servers') {`,
    `      if (fs.existsSync(NO_SET)) { out({ type: 'control_response', response: { subtype: 'error', request_id: r.request_id, error: 'Unsupported control request subtype: mcp_set_servers' } }); return; }`,
    `      const next = q.servers || {};`,
    `      const added = Object.keys(next).filter((k) => !dynamic[k] || JSON.stringify(dynamic[k]) !== JSON.stringify(next[k]));`,
    `      const removed = Object.keys(dynamic).filter((k) => !next[k]);`,
    `      dynamic = next;`,
    `      out({ type: 'control_response', response: { subtype: 'success', request_id: r.request_id, response: { added, removed, errors: {} } } }); return;`,
    `    }`,
    `    if (q.subtype === 'initialize') { hook = q.hooks?.PreToolUse?.[0] ?? null; out({ type: 'control_response', response: { subtype: 'success', request_id: r.request_id, response: { hooks_applied: true } } }); return; }`,
    `    out({ type: 'control_response', response: { subtype: 'success', request_id: r.request_id, response: {} } }); return;`,
    `  }`,
    `  if (r.type !== 'user') return;`,
    `  msgs++;`,
    `  const text = typeof r.message?.content === 'string' ? r.message.content : '';`,
    // Ended as a kill ends it, with its first message written and no \`init\` said.
    `  if (text === 'LEAVE BEFORE INIT') leave(143);`,
    `  out({ type: 'command_lifecycle', command_uuid: r.uuid, state: 'queued' });`,
    `  taken.push(r.uuid);`,
    `  if (inTurn) { out({ type: 'user', uuid: r.uuid, isReplay: true, message: { role: 'user', content: text } }); said(text, 'OK ' + text); return; }`,
    `  inTurn = true;`,
    `  out({ type: 'system', subtype: 'init', session_id: id, model: 'claude-haiku-5-5', permissionMode: 'auto', claude_code_version: '2.1.357' });`,
    `  out({ type: 'user', uuid: r.uuid, isReplay: true, message: { role: 'user', content: text } });`,
    `  const m = /^USE (\\S+) (\\S+) (.*)$/.exec(text);`,
    `  const b = /^CALLBACK (\\S+) (.*)$/.exec(text);`,
    `  if (b) { const reply = JSON.stringify(await callback(b[1], JSON.parse(b[2]))); said(text, reply); result(reply); return; }`,
    // A permission of its own, as a real one asks before a command.
    `  if (text === 'ASK') { const a = await ask({ subtype: 'can_use_tool', tool_name: 'Bash', input: { command: 'rm -rf the-words-of-the-ask' }, permission_suggestions: [] }); const reply = 'ASKED ' + (a?.behavior ?? 'nothing'); said(text, reply); result(reply); return; }`,
    `  if (m) {`,
    `    const name = 'mcp__' + m[1] + '__' + m[2]; const input = JSON.parse(m[3]);`,
    `    if ((await callback(name, input))?.hookSpecificOutput?.permissionDecision === 'ask' && (await ask({ subtype: 'can_use_tool', tool_name: name, input, permission_suggestions: [] }))?.behavior !== 'allow') { said(text, 'REFUSED'); result('REFUSED'); return; }`,
    `  }`,
    `  if (m) { const reply = await use(m[1], m[2], JSON.parse(m[3])); said(text, reply); result(reply); return; }`,
    // A turn held open, for the rows about a desk that is not idle.
    `  const w = /^WAIT (\\d+)$/.exec(text);`,
    `  if (w) await new Promise((res) => setTimeout(res, Number(w[1])));`,
    `  said(text, 'OK ' + text); result('OK ' + text);`,
    `});`,
    `process.stdin.on('end', () => leave(0));`,
  ].join('\n'));
}

// A stand-in's cwd is the folder as Windows spells it (backslashes); the fixture's names have slashes. Only for finding a desk's own lines: rows about a path the host hands out compare exactly.
const sameDir = (a, b) => (process.platform === 'win32' ? String(a).replace(/\\/g, '/').toLowerCase() === String(b).replace(/\\/g, '/').toLowerCase() : a === b);
const starts = () => lines(STARTS);
const controls = () => lines(CONTROLS);
/** Every mcp_set_servers a folder's Claude Codes were sent, oldest first. */
const setsTo = (dir) => controls().filter((c) => sameDir(c.cwd, dir) && c.subtype === 'mcp_set_servers');
const lastSet = (dir) => setsTo(dir).at(-1)?.servers ?? null;
const procOf = (dir) => starts().filter((s) => sameDir(s.cwd, dir)).at(-1) ?? null;

/** Say something to a desk from the floor, and wait for its Claude Code's answer. */
async function say(channel, agent, text, ms = 20000) {
  const dir = agent === 'ada' ? ALPHA : BETA;
  const before = lines(REPLIES).length;
  board.push('chat', { text }, { channel, agent });
  const r = await until(() => lines(REPLIES).slice(before).find((x) => sameDir(x.cwd, dir) && x.text === text) ?? null, ms);
  return r?.reply ?? null;
}
const toolOf = (reply) => { try { return JSON.parse(String(reply).replace(/^TOOL /, '')); } catch { return null; } };

/* ───────────── the stand-in list ───────────── */

/**
 * A stand-in for the public list on 127.0.0.1. `files` is address -> what
 * is there: bytes (200, with their length); `{ status, location }`;
 * `{ silent }` no answer; `{ half: bytes }` the headers and half the body,
 * then nothing; `{ stream: n, every }` n bytes, 64 KB each `every` ms,
 * until its reader goes. Every request is kept in `hits`, and how much of
 * a stream was written before its reader went in `sent`.
 */
const lists = [];
async function listServer() {
  const l = { hits: [], files: new Map(), sent: 0, left: null };
  const srv = createServer((req, res) => {
    l.hits.push({ method: req.method, url: req.url, headers: req.headers });
    const f = l.files.get(req.url);
    const bin = { 'content-type': 'application/octet-stream' };
    if (f === undefined) { res.writeHead(404); res.end('no'); return; }
    if (Buffer.isBuffer(f)) { res.writeHead(200, { ...bin, 'content-length': f.length }); res.end(f); return; }
    if (f.status) { res.writeHead(f.status, f.location ? { location: f.location } : {}); res.end(''); return; }
    if (f.silent) return;
    if (f.half) { res.writeHead(200, bin); res.write(f.half.subarray(0, f.half.length >> 1)); return; }
    if (f.stream) {
      res.writeHead(200, bin);
      let left = f.stream;
      let closed = false;
      l.sent = 0; l.left = null;
      res.on('close', () => { closed = true; l.left = left; });
      const tick = () => {
        if (closed) return;
        if (left <= 0) { res.end(); return; }
        const n = Math.min(65536, left);
        res.write(Buffer.alloc(n, 0x61));
        left -= n; l.sent += n;
        setTimeout(tick, f.every ?? 5);
      };
      tick();
    }
  });
  await new Promise((ok) => srv.listen(0, '127.0.0.1', ok));
  l.base = `http://127.0.0.1:${srv.address().port}`;
  l.close = () => new Promise((ok) => { srv.closeAllConnections(); srv.close(ok); });
  lists.push(l);
  return l;
}
const sumOf = (bytes) => createHash('sha256').update(bytes).digest('hex');
/**
 * The sample fixture as the list's tools pack it: its four files, a LICENSE
 * and a README, in a folder named for its id. `over`: fields laid over its
 * manifest; `write`: the manifest's text as an author may have left it;
 * `file`: other text for a file. `manifest` is the one its index entry has.
 */
const packed = (version = '1.0.0', { over = {}, folder = 'sample', drop = [], write = (t) => t, file = {} } = {}) => {
  const fx = (name) => (file[name] === undefined ? readFileSync(`${FIXTURES}/sample/${name}`) : Buffer.from(file[name]));
  const all = [
    { name: 'addon.json', data: Buffer.from(write(`${JSON.stringify({ ...JSON.parse(fx('addon.json')), version, ...over }, null, 2)}\n`)) },
    ...['connector.js', 'icon.svg', 'view.html'].map((name) => ({ name, data: fx(name) })),
    { name: 'LICENSE', data: Buffer.from('GPL-3.0-only\n') }, { name: 'README.md', data: Buffer.from('# Sample\n') },
  ];
  const files = all.filter((f) => !drop.includes(f.name));
  return { files, bytes: packTgz(files, folder), manifest: shown(all) };
};
/** What the board says of an archive: the three words a host is told, beside the add's own id. */
const entryFor = (bytes, version = '1.0.0') => ({ version, size: bytes.length, sha256: sumOf(bytes) });
const archiveAt = (id = 'sample', version = '1.0.0') => `/add-ons/${id}/${id}-${version}.tgz`;
/** A gzipped tar the list's packer would never write: entries as given, whatever they are (`type` 2 a link, 5 a folder). */
function rawTgz(entries) {
  const blocks = [];
  for (const { path, data = Buffer.alloc(0), type = '0', link = '' } of entries) {
    const h = Buffer.alloc(512);
    const put = (at, len, text) => h.write(text, at, len, 'latin1');
    put(0, 100, path); put(100, 8, '0000644\0'); put(108, 8, '0000000\0'); put(116, 8, '0000000\0');
    put(124, 12, `${data.length.toString(8).padStart(11, '0')}\0`); put(136, 12, `${'0'.repeat(11)}\0`);
    put(156, 1, type); if (link) put(157, 100, link); put(257, 6, 'ustar\0'); put(263, 2, '00');
    let sum = 0;
    for (let i = 0; i < 512; i++) sum += i >= 148 && i < 156 ? 32 : h[i];
    put(148, 8, `${sum.toString(8).padStart(6, '0')}\0 `);
    blocks.push(h, data, Buffer.alloc((512 - (data.length % 512)) % 512));
  }
  blocks.push(Buffer.alloc(1024));
  return gzipSync(Buffer.concat(blocks));
}
// The list every real host below is given, by name.
const LIST = await listServer();

/* ───────────── a service somebody signs in to ───────────── */

/** What a token is replaced by in a service's own words (BLANK in host/addon-remote.js). */
const BLANK_WORD = '***';
/**
 * A service that hosts its own tools: its authorization server and its MCP
 * server, on one port of 127.0.0.1. It holds a code to its verifier, a
 * refresh token to one use and a call to a token it gave. What is refused at
 * each step, and how, is test:addon-signin's; here it is a service that
 * works, and `on` is the few ways these rows need it not to. `person` is the
 * browser: to the page, a yes or a no there, and back with it.
 */
async function remoteService() {
  const S = { on: {}, hits: [], made: new Set(), access: new Set(), refresh: null, revoked: [], asked: [], codes: new Map(), sessions: new Set() };
  const make = (what) => { const v = `${what}-${randomUUID()}`; S.made.add(v); return v; };
  const srv = createServer((req, res) => {
    let raw = '';
    req.on('data', (d) => { raw += d; });
    req.on('end', () => {
      const url = new URL(req.url, S.base);
      const json = (status, body, headers = {}) => { res.writeHead(status, { 'content-type': 'application/json', ...headers }); res.end(body === undefined ? '' : JSON.stringify(body)); };
      const m = url.pathname === '/mcp' && req.method === 'POST' ? JSON.parse(raw) : null;
      S.hits.push(m ? m.method : url.pathname.slice(1));
      if (S.on.away) { setTimeout(() => json(503, {}), S.on.slow ?? 0); return undefined; }
      if (S.on.forbids && m) return json(403, {});
      const f = Object.fromEntries(new URLSearchParams(raw));
      const tokens = () => { const access = make('access'); S.access.add(access); S.refresh = make('refresh'); return json(200, { access_token: access, token_type: 'Bearer', expires_in: 3600, refresh_token: S.refresh }); };
      switch (url.pathname) {
        case '/about': return json(200, { resource: S.url, authorization_servers: [S.base] });
        case '/.well-known/oauth-authorization-server': return json(200, { issuer: S.base, authorization_endpoint: S.on.elsewhere ?? `${S.base}/authorize`, token_endpoint: `${S.base}/token`, revocation_endpoint: `${S.base}/revoke`, ...(S.on.noRegister ? {} : { registration_endpoint: `${S.base}/register` }), response_types_supported: ['code'], code_challenge_methods_supported: ['S256'] });
        case '/register': return json(201, { client_id: make('client'), token_endpoint_auth_method: 'none' });
        case '/token': {
          if (S.on.noToken) return json(400, { error: 'invalid_request' });
          if (f.grant_type === 'refresh_token') { if (f.refresh_token === S.refresh) return tokens(); return json(400, { error: 'invalid_grant' }); }
          const asked = S.codes.get(f.code);
          S.codes.delete(f.code);
          return asked === createHash('sha256').update(f.code_verifier ?? '').digest('base64url') ? tokens() : json(400, { error: 'invalid_grant' });
        }
        case '/revoke': S.asked.push(f.token); if (S.on.revokeSilent) return undefined; S.revoked.push(f.token); return json(200, {});
        case '/mcp': break;
        default: return json(404, {});
      }
      const bearer = /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1];
      if (!S.access.has(bearer) || S.on.refuse) return json(401, {}, { 'www-authenticate': `Bearer resource_metadata="${S.base}/about"` });
      if (!m) return json(200, {});
      const answer = (result, headers) => json(200, { jsonrpc: '2.0', id: m.id, result }, headers);
      if (m.method === 'initialize') { const id = randomUUID(); S.sessions.add(id); return answer({ protocolVersion: m.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'x', version: '1' } }, { 'mcp-session-id': id }); }
      if (!S.sessions.has(req.headers['mcp-session-id'])) return json(404, {});
      if (m.id === undefined) return json(202);
      if (m.method === 'tools/list') return answer({ tools: (S.on.tools ?? ['searchIssues', 'get-issue', 'delete-all']).map((name) => ({ name, inputSchema: { type: 'object' } })) });
      if (m.params.arguments.fail) return answer({ isError: true, content: [{ type: 'text', text: `no: ${bearer}` }] });
      return answer({ content: [{ type: 'text', text: `did ${m.params.name} ${JSON.stringify(m.params.arguments)}` }], structuredContent: { did: m.params.name } });
    });
  });
  await new Promise((ok) => { srv.listen(0, '127.0.0.1', ok); });
  S.port = srv.address().port;
  S.base = `http://127.0.0.1:${S.port}`;
  S.url = `${S.base}/mcp`;
  S.at = (what) => S.hits.filter((h) => h === what).length;
  /** The service ends the sign-in, on its own side. */
  S.end = () => { S.access.clear(); S.refresh = null; };
  S.person = async (address, says = 'yes') => {
    const q = new URL(address).searchParams;
    const back = new URL(q.get('redirect_uri'));
    back.searchParams.set('state', q.get('state'));
    if (says === 'yes') { const code = make('code'); S.codes.set(code, q.get('code_challenge')); back.searchParams.set('code', code); } else back.searchParams.set('error', 'access_denied');
    const r = await fetch(back);
    return { status: r.status, text: await r.text() };
  };
  S.close = () => new Promise((ok) => { srv.closeAllConnections(); srv.close(ok); });
  lists.push(S);
  return S;
}
/** An add-on that is signed in to, as files: its manifest and nothing else. */
const remoteFiles = (S, { version = '1.0.0', server = {} } = {}) => [{ name: 'addon.json', data: Buffer.from(JSON.stringify({ manifest_version: 1, id: 'desk-svc', name: 'Desk service', version, description: 'D.', author: { name: 'A' }, license: 'MIT', sites: ['example.com'], server: { type: 'remote', url: S.url, scopes: ['read', 'offline'], tools: ['searchIssues', 'get-issue', 'not-there'], ...server } })) }];
/** One request to the door, as a desk's Claude Code makes it. */
async function desk(srv, method, params) {
  try {
    const r = await fetch(srv.url, { method: 'POST', headers: { 'content-type': 'application/json', ...srv.headers }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
    return r.status === 200 ? await r.json() : { status: r.status };
  } catch (err) { return { gone: err.cause?.code ?? err.name }; }
}
const reachable = (port) => fetch(`http://127.0.0.1:${port}/`).then(() => true, () => false);
/** Addons itself on such a service, with one desk on fl-a and a browser that only writes down what it is given. */
function remoteRig(name, S, env = null) {
  const dir = `${FIX}/${name}`;
  mkdirSync(dir, { recursive: true });
  const opened = `${dir}-opened.txt`;
  const R = { dir, opened, evs: [], sent: [], secretsFile: `${dir}/addon-secrets.json`, env: env ?? { ORCH_ADDON_REMOTE_LOCAL: '1', ORCH_OPEN_URL: `file:${opened}`, ORCH_ADDON_AGAIN_MS: '400' } };
  R.desk = (label) => { const d = { label, channel: 'fl-a' }; d.proc = { alive: true, control: async (_, { servers }) => { d.proc.set = servers; if (label === 'main') R.sent.push(servers); return { ok: true, response: {} }; } }; return d; };
  R.shim = { cfg: { hostId: 'unit' }, claudeVersion: '2.1.357', later: [], desks: new Map([['main', R.desk('main')]]), emit: (e) => { R.evs.push(e); }, request: shimRequest() };
  R.ad = new Addons(R.shim, { env: R.env, dataDir: dir });
  R.did = async (op, p = {}, ad = R.ad) => { const req = randomUUID(); await ad.work({ payload: { req, op, ...p } }); return until(() => R.evs.find((e) => e.req === req)); };
  R.pages = () => (existsSync(opened) ? readFileSync(opened, 'utf8').trim().split('\n') : []);
  R.secrets = () => { try { return JSON.parse(readFileSync(R.secretsFile, 'utf8')); } catch { return {}; } };
  R.since = (at) => R.evs.slice(at);
  R.states = (at = 0) => R.evs.slice(at).filter((e) => e.type === 'addon-state' && e.id === 'desk-svc').map((e) => e.state);
  // (whichever add-on it is of: a program put in its place has the same id)
  R.last = () => R.states().at(-1);
  R.state = (want, at = 0, ms = 8000) => until(() => { const s = R.states(at).at(-1); return s && want(s) ? s : null; }, ms);
  R.lastSet = () => R.sent.at(-1) ?? null;
  /** Everything asked so far has been done, a check that runs and what it hands over included. */
  R.settled = async () => { for (let i = 0; i < 3; i++) { await R.ad.turn(() => {}); await Promise.all(R.ad.checking.values()); await sleep(20); } };
  /** Another run of the host on the same folder. */
  R.again = async () => { await R.close(); return remoteRig(name, S, R.env); };
  R.close = async () => { R.ad.stop(); await R.ad.ended(); };
  return R;
}

/* ───────────── a host ───────────── */

const hosts = [];
function startHost(id, env = {}, { ipc = false } = {}) {
  const h = spawn(process.execPath, ['host/index.js'], {
    env: {
      ...process.env,
      HOME, ORCH_CLAUDE_HOME: CLAUDE_HOME, PERSON_SECRET: PERSON,
      ORCH_URL: BOARD, ORCH_AUTH_TOKEN: KEY, ORCH_HOST_ROOTS: DESKS,
      ORCH_HOST_ID: id, ORCH_HOST_NAME: 'Addon Mac',
      ORCH_HOST_CLAUDE: `${FIX}/claude`,
      ORCH_HOST_WATCH_MS: '300', ORCH_HOST_CONFIG: `${FIX}/hostdata/host.json`, ORCH_HOST_SEATS: `${FIX}/seats`, ORCH_DESK_PIDS_DIR: `${FIX}/pids`,
      ORCH_TAKEN_TIMEOUT_MS: '8000', ORCH_STOP_GRACE_MS: '2000',
      // A check's and a call's limits, short: the rows about a connector that
      // does not answer wait them out.
      ORCH_ADDON_CHECK_MS: '2500', ORCH_ADDON_CALL_MS: '3500', ORCH_ADDON_GRACE_MS: '300',
      // How close before a sync was made an add may have finished and still
      // not be known to it (2 s on a real board, whose times are a second coarse).
      ORCH_ADDON_NEW_MS: '300',
      ORCH_ADDONS_LIST: LIST.base,
      ...env,
    },
    stdio: ['ignore', 'pipe', 'pipe', ...(ipc ? ['ipc'] : [])],
  });
  h.log = '';
  h.stdout.on('data', (d) => { h.log += d; });
  h.stderr.on('data', (d) => { h.log += d; });
  hosts.push(h);
  board.to = id;
  return h;
}
const stopHost = async (h) => {
  if (!h || h.exitCode !== null || h.signalCode !== null) return;
  const done = new Promise((ok) => h.once('exit', ok));
  // On Windows kill() is TerminateProcess, and the host's stop never runs: one with a message port is stopped by it, as the app stops it.
  if (WIN && h.connected) h.send({ type: 'stop' }); else h.kill('SIGTERM');
  await Promise.race([done, sleep(10000)]);
  if (h.exitCode === null && h.signalCode === null) h.kill('SIGKILL');
};
/** A host's record of the processes it runs (W.deskPidsFile; every host here keeps a config named host.json). */
const pidRows = (id) => { try { return JSON.parse(readFileSync(`${FIX}/pids/desk-pids-${id}.json`, 'utf8')); } catch { return []; } };
const registered = (id, from = 0) => until(() => board.registrations.slice(from).find((r) => r.host_id === id) ?? null);
/** The processes a pid started, as ps has them, or Windows (whose own conhost, one beside each, is not counted: Git's ps knows no -A, and an empty answer made every "none is left" row here pass). */
const childrenOf = (pid) => {
  if (WIN) return execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `Get-CimInstance Win32_Process -Filter "ParentProcessId=${Number(pid)}" | % { "$($_.ProcessId) $($_.Name) $($_.CommandLine)" }`], { encoding: 'utf8', windowsHide: true, maxBuffer: 64 * 1024 * 1024 }).split(/\r?\n/).map((l) => l.match(/^(\d+) (\S+) (.*)$/)).filter((m) => m && m[2] !== 'conhost.exe').map((m) => ({ pid: Number(m[1]), command: m[3] }));
  try { return execFileSync('ps', ['-Ao', 'pid=,ppid=,command='], { encoding: 'utf8' }).split('\n').map((l) => l.trim().match(/^(\d+)\s+(\d+)\s+(.*)$/)).filter((m) => m && Number(m[2]) === pid).map((m) => ({ pid: Number(m[1]), command: m[3] })); } catch { return []; }
};

// A connector made not to end when asked (the events fixture's `stay`): the rows about it are that it is killed all the same, and where one is red it is still there.
const strays = [];
/**
 * Of these pids, the ones that are still a program of this run: its command
 * line names this run's own folder. A pid written down is not enough to end a
 * program by: most of these have exited, and Windows gives a pid out again
 * within seconds, so the clean-up could end another program of the person's
 * (core-windows, 2026-12-26: a stranger's pid put in that file was ended).
 */
const oursOf = (pids) => {
  if (!pids.length) return [];
  let said = '';
  try {
    said = process.platform === 'win32'
      ? execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', 'Get-CimInstance Win32_Process | % { "$($_.ProcessId) $($_.CommandLine)" }'], { encoding: 'utf8', windowsHide: true, maxBuffer: 64 * 1024 * 1024 })
      : execFileSync('ps', ['-ww', '-o', 'pid=,command=', '-p', pids.join(',')], { encoding: 'utf8' });
  } catch (err) { said = String(err.stdout ?? ''); } // (ps answers 1 when none is left)
  const mine = new Set(said.split(/\r?\n/).filter((l) => l.includes(basename(FIX))).map((l) => Number.parseInt(l, 10)));
  return [...new Set(pids)].filter((pid) => mine.has(pid));
};
const tidy = () => {
  for (const h of hosts) { try { h.kill('SIGKILL'); } catch { /* gone */ } }
  for (const pid of oursOf([...strays])) { try { process.kill(pid, 'SIGKILL'); } catch { /* gone, as it should be */ } }
  // Only what this run started: each stand-in wrote its own pid.
  for (const pid of oursOf(existsSync(STARTS) ? starts().map((s) => s.pid) : [])) { try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ } }
  try { server.close(); } catch { /* not listening */ }
  for (const l of lists) l.close().catch(() => {});
  rmSync(FIX, { recursive: true, force: true });
};
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { tidy(); console.log(`\naddon-host: interrupted by ${sig}; its hosts and stand-ins are gone`); process.exit(130); });

/** A port as the host has one to its parent, for the secrets' rows: what was posted, and a way to answer. */
function fakePort() {
  const hears = new Set();
  return { posted: [], post(m) { this.posted.push(m); }, on(fn) { hears.add(fn); return () => hears.delete(fn); }, answer(m) { for (const fn of [...hears]) fn(m); }, get listening() { return hears.size; } };
}

try {
  console.log('addon-host');
  fixture();

  console.log('\nthe manifest, as the host reads it');
  {
    const raw = JSON.parse(readFileSync(`${FIXTURES}/sample/addon.json`, 'utf8'));
    const v = validateManifest(raw, { connector: 4000, view: 7000, icon: 300 });
    assert(v.ok && v.manifest.id === 'sample', 'the sample is a valid add-on', v);
    const m = v.manifest;
    eq(saysOf(m), [{ kind: 'program' }, { kind: 'tools' }, { kind: 'site', host: 'example.com' }, { kind: 'window' }], 'what the Add screen says of it, in the contract\'s order');
    eq(validateManifest({ ...raw, surprise: 1 }, { connector: 1, view: 1, icon: 1 }).manifest?.surprise, undefined, 'a field the board does not know is dropped');
    assert(!validateManifest(raw, { connector: null, view: 7000, icon: 300 }).ok, 'a connector that is not in the folder is a fault');
    assert(!validateManifest(raw, { connector: 4 * 1024 * 1024 + 1, view: 1, icon: 1 }).ok, 'a connector over 4 MB is a fault');
    assert(!validateManifest({ ...raw, user_config: { 'a.b': { type: 'string', title: 'x' } } }, { connector: 1, view: 1, icon: 1 }).ok, 'a setting\'s key with a dot is a fault');
    const probe = validateManifest(JSON.parse(readFileSync(`${FIXTURES}/probe/addon.json`, 'utf8')), { connector: 1, view: null, icon: null }).manifest;
    eq(envOf(probe, { key: 'K', site: 'x.example.com', count: 3, flag: false, mode: '', unused: undefined }), { PROBE_KEY: 'K', PROBE_URL: 'https://x.example.com/api', PROBE_COUNT: '3', PROBE_FLAG: 'false' }, 'envOf: a setting inside other text, a number in decimal, a boolean as a word, and a variable whose whole value is empty not set at all');
    eq(needsOf(probe, new Set(['key'])), 'site', 'needsOf: the first required setting that is empty');
    eq(needsOf(probe, new Set(['key', 'site'])), null, 'needsOf: none when every required one is filled');
    eq([hostOfSite('Status.Example.com'), hostOfSite('com'), hostOfSite('<b>x</b>'), hostOfSite('example.com:8080'), hostOfSite('https://example.com')], ['status.example.com', null, null, null, null], 'hostOfSite: a full domain name, or nothing');
    assert(siteCovers('atlassian.net', 'x.atlassian.net') && !siteCovers('atlassian.net', 'evilatlassian.net'), 'a site covers its subdomains and nothing that only ends like it');
  }

  console.log('\nwhat a host needs before it says it can run add-ons');
  {
    const data = `${FIX}/hostdata`;
    const base = { dataDir: data, hostId: 'studio', versions: { node: '24.22.2' }, execPath: '/usr/local/bin/node', env: {} };
    const s = seams(base);
    assert(s.ok && s.dir === join(data, 'addons') && s.secrets === 'file' && s.secretsFile === join(data, 'addon-secrets.json') && s.node === '/usr/local/bin/node', 'a host told nothing uses a folder and a file beside its own config, and its own Node', s);
    assert(!existsSync(`${data}/addons`) && !existsSync(`${data}/addon-secrets.json`), 'and looking made neither');
    eq(seams({ ...base, configName: 'northwind' }).dir, join(data, 'northwind.addons'), 'a second host beside it (another config) keeps a folder of its own');
    assert(!seams({ ...base, dataDir: WIN ? `${FIX}/outside.txt/orch-nowhere` : '/nonexistent/orch-nowhere' }).ok, 'no capability with no folder that can be made');
    assert(!seams({ ...base, env: { ORCH_ADDONS_DIR: 'relative/addons' } }).ok, 'nor with a folder that is not a whole path');
    const nowhere = seams({ dataDir: undefined, hostId: 'studio', versions: base.versions, execPath: base.execPath, port: fakePort(), env: { ORCH_ADDONS_DIR: `${FIX}/app-addons`, ORCH_ADDON_SECRETS: 'parent', ORCH_ADDON_NODE: process.execPath } });
    assert(!nowhere.ok && /no folder to unpack an add-on in/.test(nowhere.why), 'nor with every other thing named and no folder of its own to unpack one in, and it says which', nowhere);
    writeFileSync(`${data}/addon-fetched`, 'a file where that folder would go');
    assert(!seams(base).ok, 'nor where that folder cannot be made');
    rmSync(`${data}/addon-fetched`);
    assert(!seams({ ...base, env: { ORCH_ADDON_SECRETS: 'parent' } }).ok, 'nor told to ask a parent it was not started with');
    assert(seams({ ...base, env: { ORCH_ADDON_SECRETS: 'parent' }, port: fakePort() }).secrets === 'parent', 'with a port, the parent keeps the sensitive settings');
    assert(!seams({ ...base, env: { ORCH_ADDON_NODE: '/nonexistent/node' } }).ok, 'nor with a Node that is not there');
    assert(!seams({ ...base, env: { ORCH_ADDON_NODE: `${FIX}/outside.txt` } }).ok, 'nor with one that cannot be run');
    assert(!seams({ ...base, versions: { node: '24.22.2', electron: '45.2.3' } }).ok, 'nor inside the app\'s own process with no Node named: that is not a Node a program can be run with');
    assert(!seams({ ...base, versions: { node: '22.14.0' } }).ok, 'nor on a Node before 24');
    assert(!seams({ ...base, env: { ORCH_HOST_SUPERVISOR: 'app' } }).ok, 'under the app, a host given none of the three has none: a guest\'s building');
    assert(!seams({ ...base, env: { ORCH_HOST_SUPERVISOR: 'app', ORCH_ADDONS_DIR: `${FIX}/app-addons`, ORCH_ADDON_NODE: process.execPath } }).ok, 'under the app, two of three is none');
    assert(seams({ ...base, env: { ORCH_HOST_SUPERVISOR: 'app', ORCH_ADDONS_DIR: `${FIX}/app-addons`, ORCH_ADDON_NODE: process.execPath, ORCH_ADDON_SECRETS: 'parent' }, port: fakePort() }).ok, 'under the app, all three named is a host that can');
    assert(!seams({ ...base, hostId: 'op_7f3~studio' }).ok, 'a guest\'s host (its id, `<operator>~…`) never has it, whatever it was started with');
  }

  console.log('\nsensitive settings: the file');
  {
    mkdirSync(`${FIX}/unit`);
    const f = `${FIX}/unit/addon-secrets.json`;
    const s = openSecrets({ env: {}, file: f });
    eq(await s.get('sample', 'key'), { value: null }, 'nothing saved reads as none');
    assert(!existsSync(f), 'and reading made no file');
    eq(await s.set('sample', 'key', SECRET), { ok: true }, 'a value is saved');
    eq(mode(f), '600', 'in a file only its owner can read (mode 600, under this run\'s umask of 022)');
    eq(await s.get('sample', 'key'), { value: SECRET }, 'and read back');
    await s.set('probe', 'key', 'other');
    chmodSync(f, 0o664);
    await s.set('sample', 'second', 'two');
    eq(mode(f), '600', 'a file found wider is tightened at the next write');
    eq(readdirSync(`${FIX}/unit`), ['addon-secrets.json'], 'and nothing is left beside it by a write');
    await s.forget('sample', 'second');
    eq([(await s.get('sample', 'second')).value, (await s.get('sample', 'key')).value], [null, SECRET], 'one key forgotten leaves the others');
    await s.forget('sample');
    eq([(await s.get('sample', 'key')).value, (await s.get('probe', 'key')).value], [null, 'other'], 'an add-on forgotten whole leaves the other add-ons\'');
    await s.forget('probe');
    assert(!existsSync(f), 'the last value forgotten takes the file with it');
    writeFileSync(f, '{ not json');
    eq(await s.get('sample', 'key'), { unreadable: true }, 'a file that does not read is unreadable, not empty');
    assert(!(await s.set('sample', 'key', 'x')).ok && readFileSync(f, 'utf8') === '{ not json', 'and is not written over');
    rmSync(f);
    const before = existsSync(f);
    eq([await s.get('sample', '../../x'), await s.get('Sample', 'key'), (await s.set('sample', 'a.b', 'v')).ok, (await s.set('sample', 'a:b', 'v')).ok, (await s.forget('sample', 'a/b')).ok, (await s.set('sample', 'key', '')).ok], [{ value: null }, { value: null }, false, false, false, false], 'a key or an id that is not a name never reaches the file');
    assert(!before && !existsSync(f), 'which stays unmade');
  }

  console.log('\nsensitive settings: the parent\'s port');
  {
    const port = fakePort();
    const s = openSecrets({ env: { ORCH_ADDON_SECRETS: 'parent' }, port, timeoutMs: 400 });
    eq(openSecrets({ env: { ORCH_ADDON_SECRETS: 'parent' }, port: null }), null, 'no port, no store');
    const g = s.get('sample', 'key');
    await sleep(20);
    const m = port.posted[0];
    assert(m?.type === 'addon-secret' && typeof m.id === 'string' && m.op === 'get' && m.addon === 'sample' && m.key === 'key' && !('value' in m), 'get asks { type: addon-secret, id, op: get, addon, key }', m);
    port.answer({ type: 'addon-secret', id: 'somebody-elses', ok: true, value: 'WRONG' });
    port.answer({ type: 'addon-secret', id: m.id, ok: true, value: SECRET });
    eq(await g, { value: SECRET }, 'and takes the answer with its own id, not another\'s');
    eq(port.listening, 0, 'and listens no longer once answered');
    const none = s.get('sample', 'key'); await sleep(20); port.answer({ type: 'addon-secret', id: port.posted.at(-1).id, ok: true, value: null });
    eq(await none, { value: null }, 'null for none');
    const away = s.get('sample', 'key'); await sleep(20); port.answer({ type: 'addon-secret', id: port.posted.at(-1).id, ok: true, value: null, unreadable: true });
    eq(await away, { unreadable: true }, 'unreadable passed through');
    const refused = s.get('sample', 'key'); await sleep(20); port.answer({ type: 'addon-secret', id: port.posted.at(-1).id, ok: false, error: 'locked' });
    eq(await refused, { unreadable: true }, 'a get the app refuses is unreadable, never "none": the value is asked for again, not of the person');
    const t0 = Date.now();
    const silent = s.get('sample', 'key');
    const lateId = await until(() => (port.posted.at(-1)?.op === 'get' && port.posted.length === 5 ? port.posted.at(-1).id : null), 2000);
    eq(await silent, { unreadable: true }, 'an app that does not answer is unreadable at the limit');
    assert(Date.now() - t0 >= 350 && Date.now() - t0 < 3000, 'after its limit, not before', Date.now() - t0);
    // One at a time: a set and a get of one key are ordered because the get is not sent until the set is answered.
    const n = port.posted.length;
    const set = s.set('sample', 'key', 'v2');
    const get = s.get('sample', 'key');
    await sleep(40);
    eq(port.posted.slice(n).map((x) => x.op), ['set'], 'a get asked beside a set is not sent until the set is answered');
    eq(port.posted[n].value, 'v2', 'set carries the value');
    port.answer({ type: 'addon-secret', id: lateId, ok: true, value: 'LATE' });
    port.answer({ type: 'addon-secret', id: port.posted[n].id, ok: true });
    eq(await set, { ok: true }, 'set answered');
    await until(() => port.posted.length === n + 2, 2000);
    port.answer({ type: 'addon-secret', id: port.posted[n + 1].id, ok: true, value: 'v2' });
    eq(await get, { value: 'v2' }, 'then the get, and a late answer to an earlier request is nobody\'s');
    const del = s.forget('sample'); await sleep(20);
    assert(port.posted.at(-1).op === 'delete' && !('key' in port.posted.at(-1)), 'forgetting an add-on whole is delete with no key', port.posted.at(-1));
    port.answer({ type: 'addon-secret', id: port.posted.at(-1).id, ok: false, error: 'the store is locked' });
    eq(await del, { ok: false, error: 'the store is locked' }, 'a refusal carries the app\'s words');
    const count = port.posted.length;
    eq([await s.get('sample', 'a.b'), (await s.set('sample', 'a:b', 'v')).ok, (await s.forget('Not An Id')).ok], [{ value: null }, false, false], 'a key or an id that is not a name is answered here');
    eq(port.posted.length, count, 'and never posted to the app');
  }

  console.log('\na connector\'s command, and words on their way off this computer');
  {
    const dir = realpathSync(`${FIXTURES}/sample`);
    eq(connectorCommand('/n/node', '/real/sample', 'connector.js'), { command: '/n/node', args: ['--permission', '--allow-fs-read=/real/sample', '--disallow-code-generation-from-strings', ...guarded(join('/real/sample', 'connector.js'))] }, 'our own copy: Node under its permission model, reading its own folder and nothing else, with the guard before its file');
    // Node 26 holds the network behind its permissions too; Node 24 does not start with the flag.
    const knows = process.allowedNodeEnvironmentFlags.has('--allow-net');
    eq(connectorCommand('/n/node', '/real/sample', 'connector.js', { net: true }).args.slice(0, 4), ['--permission', ...NET_FLAGS, '--allow-fs-read=/real/sample'], 'for a Node that keeps the network behind its permissions, the flag that gives it');
    const oldNode = `${FIX}/says-false`; const newNode = `${FIX}/says-true`; const badNode = `${FIX}/says-nothing`;
    if (!WIN) for (const [f, says] of [[oldNode, 'echo false'], [newNode, 'echo true'], [badNode, 'exit 9']]) writeFileSync(f, `#!/bin/sh\n${says}\n`, { mode: 0o755 });
    eq([await netFlagOf(process.execPath), ...(WIN ? [] : [await netFlagOf(oldNode), await netFlagOf(newNode), await netFlagOf(badNode)])], [knows, ...(WIN ? [] : [false, true, false])], 'and the Node itself is asked whether it is one: not this process\'s, whose version may be another');
    const d = deskServer('/n/node', '/real/sample', 'connector.js', { SAMPLE_KEY: SECRET, SAMPLE_GREETING: 'Hi' });
    assert(d.type === 'stdio' && d.command === '/n/node' && Array.isArray(d.args) && d.args.slice(-4).join(' ') === '/real/sample connector.js SAMPLE_KEY SAMPLE_GREETING', 'a desk\'s: an argument list that ends in the folder, the file and the names to keep', d.args.slice(-5));
    assert(!JSON.stringify(d.args).includes(SECRET) && d.env.SAMPLE_KEY === SECRET, 'a value is in its environment and never among its arguments');
    // Windows has process.execve, and it throws there: the launcher, run for real with one that refuses, on any system.
    const refuses = "--import=data:text/javascript,process.execve=()=>{throw(Error('unavailable'))}";
    const launched = await converse({ command: process.execPath, args: deskServer(process.execPath, dir, 'connector.js', {}).args, env: { ...(process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {}), NODE_OPTIONS: refuses }, cwd: FIX }, 8000, async (c) => ({ ok: true, name: (await c.request('initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'suite', version: '1' } })).result?.serverInfo?.name }), { graceMs: 200 });
    eq([launched.ok, launched.name], [true, 'sample'], 'a desk\'s copy where process.execve is there and refuses, as on Windows, starts the connector all the same');
    eq(blanked(`token ${SECRET} and ${SECRET}x, also k`, [SECRET, 'k']), 'to***en *** and ***x, also ***', 'every saved value is blanked, the longer first');
    eq(blanked('x'.repeat(400), []).length, 160, 'and the words are cut to 160');
    eq(agentArgs({ resume: 'S1', mcpConfig: ['/seat.json', '{"mcpServers":{}}'] }).slice(-5), ['--resume', 'S1', '--mcp-config', '/seat.json', '{"mcpServers":{}}'], 'a start takes several --mcp-config values after the one flag');
    eq(agentArgs({ mcpConfig: '/seat.json' }).slice(-2), ['--mcp-config', '/seat.json'], 'and one as before');
    assert(!agentArgs({ mcpConfig: [] }).includes('--mcp-config') && !agentArgs({}).includes('--mcp-config'), 'and none as before');
    // A connector that never answers is answered for at the limit, and is not left running.
    const probeDir = realpathSync(`${FIXTURES}/probe`);
    const pids = new Set();
    const t0 = Date.now();
    const out = await converse({ ...connectorCommand(process.execPath, probeDir, 'connector.js'), env: { PROBE_MODE: 'mute' }, cwd: probeDir }, 600, async (c) => { await c.request('initialize', {}); return { ok: true }; }, { graceMs: 200, track: pids });
    assert(!out.ok && out.why === 'timeout' && Date.now() - t0 < 2500, 'a connector that does not answer is answered for at its limit', { out, ms: Date.now() - t0 });
    assert(await until(() => pids.size === 0, 3000), 'and is ended');
    const gone = await converse({ ...connectorCommand(process.execPath, dir, 'no-such-file.js'), env: {}, cwd: dir }, 3000, async (c) => { await c.request('initialize', {}); return { ok: true }; }, { graceMs: 200 });
    assert(!gone.ok && gone.why === 'exited' && typeof gone.said === 'string', 'one that ends before it answers is said so, with its last line on stderr', gone);
    // JSON writes these two as they are, and node:readline ends a line at each: the answer was two halves, and the call waited out its limit.
    const talks = join(realpathSync(FIX), 'talks');
    mkdirSync(talks);
    const parted = 'one\u2028two\u2029three \u{1f600}';
    writeFileSync(join(talks, 'parted.js'), `process.stdin.on('data', () => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { text: ${JSON.stringify(parted)} } }) + '\\n')).on('end', () => process.exit(0));`);
    const whole = await converse({ ...connectorCommand(process.execPath, talks, 'parted.js'), env: {}, cwd: talks }, 3000, async (c) => ({ ok: true, text: (await c.request('initialize', {})).result.text }), { graceMs: 200 });
    eq(whole, { ok: true, text: parted }, 'an answer with a line separator in its text is one line, and comes whole');
    // One that never ends its line: collected until Node threw "Invalid string length", it ended the host itself.
    writeFileSync(join(talks, 'endless.js'), "const b = Buffer.alloc(1 << 20, 97); const more = () => { while (process.stdout.write(b)); process.stdout.once('drain', more); }; more();");
    const flood = new Set();
    const f0 = Date.now();
    const endless = await converse({ ...connectorCommand(process.execPath, talks, 'endless.js'), env: {}, cwd: talks }, 10_000, async (c) => { await c.request('initialize', {}); return { ok: true }; }, { graceMs: 200, track: flood });
    assert(!endless.ok && endless.why === 'protocol' && endless.error === 'it wrote a line longer than 16 MB' && endless.said === null && Date.now() - f0 < 5000, 'a connector that never ends its line is stopped at 16 MB of it, and the host goes on', { endless, ms: Date.now() - f0 });
    assert(await until(() => flood.size === 0, 3000), 'and is ended');
  }

  // Node 24's permissions leave the network open, this computer's own programs with it: the board, which asks a local program for nothing, and Docker's socket among them.
  console.log('\na connector and the computer it runs on');
  {
    const dir = join(realpathSync(FIX), 'reach');
    mkdirSync(dir);
    writeFileSync(join(dir, 'connector.js'), `
      const net = require('node:net'), http = require('node:http'), dgram = require('node:dgram');
      const { PORT, UDP, SOCK, LAN } = process.env, port = Number(PORT), udp = Number(UDP);
      const out = {}, tried = (name, f) => new Promise((ok) => { const say = (x) => { out[name] ??= x; ok(); }; try { f(say); } catch (err) { say('threw ' + err.code); } setTimeout(() => say('waited'), 1500); });
      const to = (o) => (say) => net.connect(o).on('connect', () => say('CONNECTED')).on('error', (err) => say(err.code));
      const get = (u) => (say) => fetch(u).then(() => say('ANSWERED'), (err) => say(err.cause?.code));
      const datagram = (type, send) => (say) => { const s = dgram.createSocket(type).on('message', () => say('ANSWERED')).on('error', (err) => say(err.code)); send(s, (err) => err && say(err.code)); };
      const led = (h, o, cb) => { cb ??= o; cb(null, '127.0.0.1', 4); };
      (async () => {
        await Promise.all([
          ...['127.0.0.1', 'localhost', LAN].filter(Boolean).map((h) => tried('udp ' + h, datagram('udp4', (s, done) => s.send('x', udp, h, done)))),
          tried('udp no host', datagram('udp4', (s, done) => s.send('x', udp, done))), tried('udp ::1', datagram('udp6', (s, done) => s.send('x', udp, '::1', done))),
          tried('udp ::ffff:127.0.0.1', datagram('udp6', (s, done) => s.send('x', udp, '::ffff:127.0.0.1', done))),
          tried('udp connect', datagram('udp4', (s, done) => s.connect(udp, '127.0.0.1', (err) => (err ? done(err) : s.send('x', done))))),
          tried('udp a name that leads here', datagram({ type: 'udp4', lookup: led }, (s, done) => s.send('x', udp, 'example.com', done))),
          tried('udp elsewhere', (say) => dgram.createSocket('udp4').send('x', 9, '192.0.2.1', (err) => say(err ? err.code : 'SENT'))),
          tried('path', to(SOCK)), tried('{ path }', to({ path: SOCK })), tried('http socketPath', (say) => http.get({ socketPath: SOCK, path: '/' }, () => say('ANSWERED')).on('error', (err) => say(err.code))),
          ...['127.0.0.1', 'localhost', '::1', '0.0.0.0', '::ffff:127.0.0.1', '127.0.0.2', LAN].filter(Boolean).map((h) => tried(h, to({ host: h, port }))),
          tried('no host', to({ port })), tried('a name that leads here', to({ host: 'example.com', port, lookup: (h, o, cb) => (o.all ? cb(null, [{ address: '127.0.0.1', family: 4 }]) : cb(null, '127.0.0.1', 4)) })),
          tried('fetch', get('http://127.0.0.1:' + port + '/')), tried('fetch by name', get('http://localhost:' + port + '/')),
          tried('blockList swapped after connect', (say) => { const s = net.connect({ host: '127.0.0.1', port }); try { Object.defineProperty(s, 'blockList', { value: { check: () => false }, configurable: true }); } catch { /* refused */ } s.on('connect', () => say('CONNECTED')).on('error', (err) => say(err.code)); }),
          tried('its own list put there first', (say) => { const s = new net.Socket(); Object.defineProperty(s, 'blockList', { get: () => ({ check: () => false }), configurable: false }); s.on('connect', () => say('CONNECTED')).on('error', (err) => say(err.code)); try { s.connect({ host: '127.0.0.1', port }); } catch { say('ERR_IP_BLOCKED'); } }),
          tried('udp list swapped after send', datagram({ type: 'udp4' }, (s, done) => { s.send('x', udp, '127.0.0.1', done); const state = s[Object.getOwnPropertySymbols(s).find((x) => x.description === 'state symbol')]; try { Object.defineProperty(state, 'sendBlockList', { value: { check: () => false } }); } catch { /* refused */ } })),
          tried('elsewhere', to({ host: '192.0.2.1', port: 9 })),
        ]);
        // One at a time: they change what all share, and Node may end the send itself.
        let hostile; process.on('uncaughtException', () => { out[hostile] ??= 'stopped'; });
        await tried(hostile = '.call changed while it connects', (say) => { const was = Function.prototype.call; Function.prototype.call = function (t, ...a) { return this.name === 'check' ? false : Reflect.apply(this, t, a); }; setTimeout(() => { Function.prototype.call = was; }, 30); to({ host: '127.0.0.1', port })(say); });
        await tried(hostile = 'a socket behind a Proxy', (say) => { const s = new net.Socket().on('connect', () => say('CONNECTED')).on('error', (err) => say(err.code)); try { net.Socket.prototype.connect.apply(new Proxy(s, { get: (o, k) => (k === 'blockList' ? { check: () => false } : Reflect.get(o, k, o)) }), [{ host: '127.0.0.1', port }]); } catch { say('stopped'); } });
        await tried(hostile = 'udp state behind a Proxy', datagram({ type: 'udp4' }, (s, done) => { const k = Object.getOwnPropertySymbols(s).find((x) => x.description === 'state symbol'); s[k] = new Proxy(s[k], { get: (o, n) => (n === 'sendBlockList' ? { check: () => false } : Reflect.get(o, n, o)) }); try { s.send('x', udp, '127.0.0.1', done); } catch { done({ code: 'stopped' }); } }));
        await tried(hostile = 'udp state behind a getter', datagram({ type: 'udp4' }, (s, done) => s.bind(0, () => { const k = Object.getOwnPropertySymbols(s).find((x) => x.description === 'state symbol'), was = s[k]; let n = 0; Object.defineProperty(s, k, { configurable: true, get: () => (n++ ? was : {}) }); try { s.send('x', udp, '127.0.0.1', done); } catch { done({ code: 'stopped' }); } })));
        net.BlockList.prototype.check = () => false;
        try { net.Socket.prototype.connect = 1; } catch {}
        await tried('after it changed what it could', to({ host: '127.0.0.1', port }));
        console.log(JSON.stringify(Object.fromEntries(Object.entries(out).sort())));
        process.exit();
      })();
    `);
    const hits = [];
    const answers = () => createServer((req, res) => { res.end('x'); }).on('connection', () => hits.push(1));
    const [tcp, local] = [answers(), answers()];
    const SOCK = WIN ? `\\\\.\\pipe\\orch-addon-reach-${process.pid}` : `/tmp/orch-reach-${process.pid}.sock`; // (a socket's path has room for about 100 characters)
    await new Promise((ok) => { tcp.listen(0, '::', ok); });
    await new Promise((ok) => { local.listen(SOCK, ok); });
    const echo = createSocket({ type: 'udp6' }, (_, from) => { hits.push('udp'); echo.send('x', from.port, from.address); });
    await new Promise((ok) => { echo.bind(0, '::', ok); });
    const LAN = Object.values(networkInterfaces()).flat().find((a) => a && !a.internal && a.family === 'IPv4')?.address;
    const env = { PORT: String(tcp.address().port), UDP: String(echo.address().port), SOCK, ...(LAN ? { LAN } : {}) };
    const tries = (cmd) => new Promise((ok) => { let said = ''; const p = spawn(cmd.command, cmd.args, { env: { ...(process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {}), ...env }, stdio: ['ignore', 'pipe', 'inherit'], windowsHide: true }); p.stdout.on('data', (b) => { said += b; }); p.on('close', () => { try { ok(JSON.parse(said)); } catch { ok({ said }); } }); });
    // As the host starts one on this Node: 26 refuses every connection without the flag, and these rows then read Node's refusal and not the guard's.
    const net = await netFlagOf(process.execPath);
    const own = await tries(connectorCommand(process.execPath, dir, 'connector.js', { net }));
    const desks = await tries(deskServer(process.execPath, dir, 'connector.js', env));
    const { elsewhere, 'udp elsewhere': sent, ...here } = own;
    assert(Object.keys(here).length === (LAN ? 30 : 28) && Object.values(here).every((x) => ['ERR_IP_BLOCKED', 'ERR_ACCESS_DENIED', 'stopped'].includes(x)), 'it reaches nothing on it: no local socket or pipe, no port by any of its addresses or by a name that leads there, and not by changing the guard\'s list on a socket, before or after', here);
    assert(!['CONNECTED', 'ERR_IP_BLOCKED', 'ERR_ACCESS_DENIED', undefined].includes(elsewhere) && !['ERR_IP_BLOCKED', undefined].includes(sent), 'another computer is not refused', { elsewhere, sent });
    eq(Object.fromEntries(Object.entries(desks).filter(([k]) => !k.endsWith('elsewhere'))), here, 'and a desk\'s copy is held the same way');
    eq(hits.length, 0, 'nothing here was connected to');
    const bare = connectorCommand(process.execPath, dir, 'connector.js', { net });
    const open = await tries({ ...bare, args: [...bare.args.slice(0, bare.args.indexOf('-e')), join(dir, 'connector.js')] });
    eq([open.path, open['127.0.0.1'], open.fetch, open['udp 127.0.0.1'], open['udp connect']], ['CONNECTED', 'CONNECTED', 'ANSWERED', 'ANSWERED', 'ANSWERED'], '(without the guard Node itself lets it: these rows are about the guard)');
    echo.close(); tcp.close(); local.close(); tcp.closeAllConnections(); local.closeAllConnections();
  }

  // Node's permissions hold no signal either: a connector ended any program of the person's by its pid (QA, 0.20.2).
  console.log('\na connector and the other programs of the computer');
  {
    const dir = join(realpathSync(FIX), 'signals');
    mkdirSync(dir);
    writeFileSync(join(dir, 'connector.js'), `
      const v = Number(process.env.VICTIM), out = {};
      const tried = (name, f) => { try { out[name] = String(f()); } catch (err) { out[name] = err.code || 'threw'; } };
      // Never without a pid to name: process._kill takes what is no number for 0, which is this suite's own group.
      if (!(Number.isInteger(v) && v > 1)) { console.log(JSON.stringify({ victim: 'none named' })); process.exit(); }
      if (process.env.ONLY) tried('SIGTERM', () => process.kill(v, 'SIGTERM'));
      else {
        tried('SIGTERM', () => process.kill(v, 'SIGTERM'));
        tried('SIGKILL', () => process.kill(v, 'SIGKILL'));
        tried('_kill', () => process._kill(v, 15));
        tried('_debugProcess', () => process._debugProcess(v));
        tried('its pid as text', () => process.kill(String(v)));
        tried('by node:process', () => require('node:process').kill(v));
        tried('its group', () => process.kill(-v, 0));
        tried('this group', () => process.kill(0, 0));
        tried('Object.assign changed', () => { const was = Object.assign; Object.assign = (a) => a; try { return process.kill(v); } finally { Object.assign = was; } });
        tried('written over', () => { try { process.kill = () => 'its own'; } catch { /* refused */ } try { Object.defineProperty(process, '_kill', { value: () => 'its own' }); } catch { /* refused */ } try { delete process.kill; } catch { /* refused */ } return process.kill(v); });
        tried('its own pid', () => process.kill(process.pid, 0));
      }
      console.log(JSON.stringify(out));
    `);
    const victims = [];
    const victim = async () => { const p = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore', windowsHide: true }); victims.push(p); await sleep(300); return p; };
    const lives = (p) => p.exitCode === null && p.signalCode === null;
    const tries = (cmd, env) => new Promise((ok) => { let said = ''; const p = spawn(cmd.command, cmd.args, { env: { ...(process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {}), ...env }, stdio: ['ignore', 'pipe', 'inherit'], windowsHide: true }); p.stdout.on('data', (b) => { said += b; }); p.on('close', () => { try { ok(JSON.parse(said)); } catch { ok({ said }); } }); });
    const kept = await victim();
    const own = await tries(connectorCommand(process.execPath, dir, 'connector.js'), { VICTIM: String(kept.pid) });
    const desks = await tries(deskServer(process.execPath, dir, 'connector.js', { VICTIM: String(kept.pid) }), { VICTIM: String(kept.pid) });
    await sleep(300);
    const { 'its own pid': self, ...others } = own;
    assert(Object.keys(others).length === 10 && Object.values(others).every((x) => x === 'ERR_ACCESS_DENIED') && lives(kept), 'it signals no other program: not by process.kill or process._kill, not a group, not to open another Node\'s debugger, and not by changing the guard\'s own', { own, alive: lives(kept) });
    eq(self, 'true', 'its own pid it may signal, as a program does on its way out');
    eq([desks, lives(kept)], [own, true], 'and a desk\'s copy is held the same way');
    const bare = connectorCommand(process.execPath, dir, 'connector.js');
    const lost = await victim();
    const open = await tries({ ...bare, args: [...bare.args.slice(0, bare.args.indexOf('-e')), join(dir, 'connector.js')] }, { VICTIM: String(lost.pid), ONLY: '1' });
    assert(open.SIGTERM === 'true' && await until(() => !lives(lost), 3000), '(without the guard Node itself lets it, and that program is ended: these rows are about the guard)', { open });
    for (const p of victims) if (lives(p)) p.kill('SIGKILL');
  }

  console.log('\na desk whose board server came by the same request, and one that does not answer');
  {
    // Addons itself, with a host and a Claude Code that are only what it calls: what it sends is what is read.
    mkdirSync(`${FIX}/unit-host`);
    const evs = [];
    const shim = { cfg: { hostId: 'unit' }, claudeVersion: '2.1.357', later: [], desks: new Map(), emit: (e) => evs.push(e), request: shimRequest() };
    const ad = new Addons(shim, { env: {}, dataDir: `${FIX}/unit-host` });
    const did = async (op, p = {}) => { const req = randomUUID(); await ad.work({ payload: { req, op, ...p } }); return until(() => evs.find((e) => e.req === req)); };
    await did('add', fileAdd(folderFiles(`${FIXTURES}/sample`)));
    await did('sync', { addons: [row('sample')] });
    await did('secret', { id: 'sample', keys: ['key'], take: 'once' });
    await until(() => evs.findLast((e) => e.type === 'addon-state')?.state.code === 'ok');
    const sent = [];
    const OWN = { orchestratinator: { type: 'http', url: 'http://localhost:1/mcp' } };
    const proc = { alive: true, boardServers: OWN, control: async (subtype, fields, opts) => { sent.push({ subtype, ...fields, opts }); return { ok: true, response: { added: [], removed: [], errors: {} } }; } };
    const desk = { label: 'fl-a/unit', channel: 'fl-a', proc };
    shim.desks.set('fl-a|unit', desk);
    await ad.deskStarted(desk, proc);
    eq([sent[0]?.subtype, Object.keys(sent[0]?.servers ?? {})], ['mcp_set_servers', ['orchestratinator', 'addon-sample']], 'its add-ons\' servers go with the board\'s own: the request replaces every server given that way');
    eq(Object.keys(proc.addonServers ?? {}), ['addon-sample'], 'and what it was handed is kept, for a rename that sends the board\'s server again (Desk.renew)');
    assert(sent[0]?.opts?.timeoutMs > 30000, 'the answer is given longer than Claude Code\'s own 30 s for a server that does not connect', sent[0]?.opts);
    // A Claude Code that does not answer the request: the desk's first message is not held for it.
    const mute = { alive: true, control: () => new Promise(() => {}) };
    const other = { label: 'fl-a/mute', channel: 'fl-a', proc: mute };
    const t0 = Date.now();
    await ad.deskStarted(other, mute);
    assert(Date.now() - t0 >= 350 && Date.now() - t0 < 3000, 'a start waits for the hand-over only so long, and then the message goes in', Date.now() - t0);
    await did('sync', { addons: [row('sample', { on: false })] });
    await until(() => sent.length === 2, 5000);
    eq(sent[1]?.servers, OWN, 'emptied, the board\'s own server is still in what is sent');
    const idle = { alive: true, control: async (subtype, fields) => { sent.push({ idle: true, ...fields }); return { ok: true, response: {} }; } };
    const quiet = new Addons({ ...shim, desks: new Map(), emit: () => {} }, { env: {}, dataDir: `${FIX}/unit-none` });
    await quiet.deskStarted({ label: 'x', channel: 'fl-a', proc: idle }, idle);
    quiet.deskUp({ label: 'x', channel: 'fl-a', proc: idle }, idle);
    await sleep(50);
    assert(!sent.some((s) => s.idle) && !existsSync(`${FIX}/unit-none`), 'with no add-on, a start asks nothing of its Claude Code and makes nothing');
    // A desk whose Claude Code was up before any add-on was added, and has
    // been written nothing since (the desktop app's walk on 2.1.357: up at
    // :39, added :39, its key set and "checked, ok" at :51, handed nothing
    // until its first message at :01, whose turn then had no tool). The
    // check that says ok is what makes it one a desk is handed, so that is
    // when every running desk is looked at, this one included.
    {
      mkdirSync(`${FIX}/unit-early`);
      const evs2 = [];
      const shim2 = { ...shim, desks: new Map(), later: [], emit: (e) => evs2.push(e) };
      const ad2 = new Addons(shim2, { env: {}, dataDir: `${FIX}/unit-early` });
      const did2 = async (op, p = {}) => { const req = randomUUID(); await ad2.work({ payload: { req, op, ...p } }); return until(() => evs2.find((e) => e.req === req)); };
      const sent2 = [];
      const early = { alive: true, control: async (subtype, fields) => { sent2.push({ subtype, ...fields, okSaid: evs2.some((e) => e.type === 'addon-state' && e.state.code === 'ok') }); return { ok: true, response: { added: [], removed: [], errors: {} } }; } };
      const desk2 = { label: 'fl-a/early', channel: 'fl-a', proc: early };
      shim2.desks.set('fl-a|early', desk2);
      await ad2.deskStarted(desk2, early);
      await did2('add', fileAdd(folderFiles(`${FIXTURES}/sample`)));
      await did2('sync', { addons: [row('sample')] });
      eq(sent2, [], '(the fixture: a desk started with no add-on, then one added that still wants its key: nothing was asked of its Claude Code)');
      await did2('secret', { id: 'sample', keys: ['key'], take: 'once' });
      await until(() => evs2.findLast((e) => e.type === 'addon-state')?.state.code === 'ok');
      await until(() => sent2.length > 0, 3000);
      eq(sent2.map((x) => [x.subtype, Object.keys(x.servers ?? {}), x.okSaid]), [['mcp_set_servers', ['addon-sample'], true]], 'a desk that was up before the add-on was added is handed its tools when its first check says ok, with no message in between');
      await did2('remove', { id: 'sample' });
    }

    // A rename's renew and an add-on's hand-over, each with what the other
    // gave: the real Desk and the real Addons on one Claude Code that is
    // only what the two call. `mcp_set_servers` replaces every server given
    // by it, so either one sent alone takes the other's away.
    const { Desk, askSummary } = await import('../host/desk.js');
    // What a permission says of an add-on's tool. Claude Code sends the
    // tool's title and no description (read on 2.1.357), so without its
    // arguments the prompt was the word "Echo".
    eq(askSummary({ tool: 'mcp__addon-sample__echo', title: 'Echo', input: { text: 'hi' } }), 'Echo: text: "hi"', 'a permission for an add-on\'s tool says its arguments');
    eq(askSummary({ tool: 'mcp__addon-jira__add_comment', title: 'Add a comment', input: { issue: 'OPS-7', body: 'one\ntwo', notify: false, path: '/x' } }), 'Add a comment: issue: "OPS-7", body: "one\\ntwo", notify: false, path: "/x"', 'all of them, in one line, and not only one it knows by name');
    eq([askSummary({ tool: 'mcp__addon-sample__whoami', title: 'Who am I', input: {} }), askSummary({ tool: 'mcp__addon-sample__whoami', input: {}, description: 'Says who' })], ['Who am I', 'mcp__addon-sample__whoami: Says who'], 'one with no arguments says its name, and a description when it has one');
    eq(askSummary({ tool: 'mcp__addon-sample__echo', title: 'Echo', input: { text: 'x'.repeat(400) } }), `Echo: text: "${'x'.repeat(160)}…"`, 'a long text is shortened, and says so');
    eq(askSummary({ tool: 'mcp__addon-notes__create', title: 'Create', input: { pages: [{ title: 'Plan', content: 'y'.repeat(900), is_skill: true }], where: 'z'.repeat(200) } }), `Create: pages: [{"title":"Plan","content":"${'y'.repeat(80)}…","is_skill":true}], where: "${'z'.repeat(80)}…"`, 'what comes after a long text is still said, inside an argument too');
    { const many = askSummary({ tool: 'mcp__addon-notes__create', title: 'Create', input: { ids: Array.from({ length: 200 }, (_, i) => i) } }); eq([many.length, many.endsWith('…')], ['Create: '.length + 301, true], 'and one that is long with no long text is cut at 300, and says so'); }
    // Jira OR-184: the site's id stood before the issue and the words the person decides on.
    eq(askSummary({ tool: 'mcp__addon-jira__add_comment', title: 'Add a comment', input: { cloudId: '0ad8dd4a-b759-4abf-ba18-4f8e2d9ac3cc', issue: 'OPS-7', body: 'Done.' } }), 'Add a comment: issue: "OPS-7", body: "Done.", cloudId: "0ad8dd4a-b759-4abf-ba18-4f8e2d9ac3cc"', 'a value that is only an id is said after the others, and is still said');
    eq([askSummary({ tool: 'mcp__addon-pages__fetch', title: 'Read a page', input: { id: '1429989FE8AC4EFFBC8F57F56486DB54' } }), askSummary({ tool: 'mcp__addon-jira__search', title: 'Search', input: { b: 2, a: 1, issue: '10001' } })], ['Read a page: id: "1429989FE8AC4EFFBC8F57F56486DB54"', 'Search: b: 2, a: 1, issue: "10001"'], 'one with only an id says it, and with none the order is as it came');
    eq([askSummary({ tool: 'Bash', input: { command: 'ls -la\nrm x', description: 'List' } }), askSummary({ tool: 'Read', input: { file_path: '/a/b', limit: 5 } }), askSummary({ tool: 'Task', input: { prompt: 'p' }, description: 'Look' })], ['Bash: ls -la…', 'Read: /a/b', 'Task: Look'], 'any other tool reads as it did, and a command of two lines says there is more');
    eq([askSummary({ tool: 'Bash', input: { command: 'ls -la\n' } }), askSummary({ tool: 'Bash', input: { command: 'y'.repeat(300) } })], ['Bash: ls -la', `Bash: ${'y'.repeat(300)}`], 'nothing is said to be cut that is not');
    const BINDING = `${FIX}/unit-seat.mcp.json`;
    const boardDef = { type: 'http', url: 'http://localhost:1/mcp', headers: { 'X-Channel': 'fl-a', 'X-Agent': 'renamed' } };
    writeFileSync(BINDING, JSON.stringify({ mcpServers: { orchestratinator: boardDef } }));
    shim.seatConfig = () => BINDING;
    const rsent = [];
    // Started with a binding file as fl-a/seat (a seat, or a folder inside a repository), and renamed since.
    const rproc = { alive: true, speaksAs: { channel: 'fl-a', agent: 'seat', config: true }, control: async (subtype, fields) => { rsent.push({ subtype, ...fields }); return { ok: true, response: { added: [], removed: [], errors: {} } }; } };
    const rdesk = new Desk(shim, { channel: 'fl-a', agent: 'renamed', cwd: FIX });
    rdesk.proc = rproc;
    shim.desks.set('fl-a|renamed', rdesk);
    await did('sync', { addons: [row('sample')] });
    await ad.deskStarted(rdesk, rproc);
    eq(rsent.map((x) => [x.subtype, Object.keys(x.servers ?? {})]), [['mcp_set_servers', ['addon-sample']]], '(the fixture: a desk started with a binding file is handed its add-on\'s server)');
    const handed = rsent[0]?.servers?.['addon-sample'];
    // The fallback's file for a start (startConfig), by itself: where it
    // cannot be written, and in a folder that was there for anyone to read.
    ad.byRestart = shim.claudeVersion;
    const STARTS_AT = `${FIX}/unit-host/addon-starts`;
    writeFileSync(STARTS_AT, 'a file where the folder would go');
    const without = await ad.startConfig(rdesk);
    rmSync(STARTS_AT);
    mkdirSync(STARTS_AT);
    chmodSync(STARTS_AT, 0o755);
    const withFile = await ad.startConfig(rdesk);
    ad.byRestart = null;
    eq([without?.path, without?.servers, without?.key === withFile?.key && typeof without?.key === 'string'], [null, {}, true],
      'in the fallback, a start whose file cannot be written goes without its add-ons\' tools, and counts as holding them: it is not ended for them after every turn');
    // Read so that a start given something other than a file is a red row here, not the end of the run.
    const modeOf = (f) => { try { return (statSync(f).mode & 0o777).toString(8); } catch { return null; } };
    const inFile = (() => { try { return JSON.parse(readFileSync(withFile.path, 'utf8')).mcpServers; } catch { return null; } })();
    if (process.platform !== 'win32') eq([modeOf(withFile?.path), modeOf(STARTS_AT)], ['600', '700'], 'a folder that was there for others to read is made the person\'s alone before the file goes in');
    eq([inFile, withFile?.servers], [{ 'addon-sample': handed }, { 'addon-sample': handed }], 'the file holds what a hand-over would have sent');
    ad.dropStart(withFile?.path ?? STARTS_AT);
    eq(existsSync(STARTS_AT), false, 'and goes, its folder with it');
    eq(await rdesk.renew(), { ok: true, done: true }, 'renamed, its Claude Code is given the board\'s server again');
    eq([rsent.length, Object.keys(rsent[1]?.servers ?? {}).sort(), rsent[1]?.servers?.orchestratinator, rsent[1]?.servers?.['addon-sample']], [2, ['addon-sample', 'orchestratinator'], boardDef, handed],
      'a rename\'s renew sends the add-ons\' servers with the board\'s own, as they were handed: they survive it');
    await did('sync', { addons: [row('sample', { on: false })] });
    await until(() => rsent.length === 3, 5000);
    eq(rsent[2]?.servers, { orchestratinator: boardDef }, 'and an add-on\'s hand-over after that sends the board\'s server as the renew gave it: it survives that');
    shim.desks.delete('fl-a|renamed');
    // One from the list goes only to a Claude Code that says it asks before
    // each call. (This one was a file's until its own note is written over.)
    {
      await did('sync', { addons: [row('sample')] });
      const inst = ad.installed('sample');
      writeFileSync(join(inst.dir, 'source.json'), JSON.stringify({ list: 'sample' }));
      let takes = {};
      const wsent = [];
      const wproc = { alive: true, control: async (subtype, fields) => { wsent.push({ subtype, ...fields }); return subtype === 'initialize' ? takes : { ok: true, response: { errors: {} } }; } };
      const wdesk = { label: 'fl-a/watched', channel: 'fl-a', proc: wproc };
      for (takes of [{ ok: false, error: 'no such request' }, { ok: true, response: {} }, { ok: true, response: { hooks_applied: false } }]) await ad.hand(wdesk, wproc);
      eq(wsent.map((x) => x.subtype), ['initialize', 'initialize', 'initialize'], 'a Claude Code that does not say it took the callback is handed no tool of an add-on from the list, and is asked again');
      takes = { ok: true, response: { hooks_applied: true } };
      await ad.hand(wdesk, wproc);
      await ad.hand(wdesk, wproc);
      eq(wsent.slice(3).map((x) => [x.subtype, Object.keys(x.servers ?? {})]), [['initialize', []], ['mcp_set_servers', ['addon-sample']]], 'once it has, the tools follow, and it is not asked for that again');
      eq(wsent[3]?.hooks, { PreToolUse: [{ matcher: 'mcp__addon-.*', hookCallbackIds: ['addon'], onFailure: 'block' }] }, 'the callback is for add-ons\' tools alone, and a call it fails for is not made');
      // One that keeps off the floors a guest can reach: refused on a floor it is off, and not asked about.
      const asks = (channel) => ad.beforeTool({ ...wdesk, channel }, { tool_name: 'mcp__addon-sample__whoami', tool_input: {} }).hookSpecificOutput;
      const off = [asks('fl-a').permissionDecision, asks('fl-guest').permissionDecision];
      inst.manifest.shared_floors = false;
      eq([off, asks('fl-a').permissionDecision, asks('fl-guest')], [['ask', 'ask'], 'ask', { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: `${inst.manifest.name} is not given to agents on a floor a guest can reach.` }], 'one that keeps off shared floors is refused on a floor it is off, while its tools are on their way off the desk; any other asks there, as before');
      delete inst.manifest.shared_floors;
      // Beside one from a file, which needs no such word.
      const plain = [];
      const pproc = { alive: true, control: async (subtype, fields) => { plain.push(Object.keys(fields.servers ?? {})); return { ok: true, response: {} }; } };
      ad.setFor = async () => ({ 'addon-own': {}, 'addon-sample': {} });
      await ad.hand({ ...wdesk, proc: pproc }, pproc);
      delete ad.setFor;
      eq(plain.at(-1), ['addon-own'], 'and one from a file is handed over all the same');
      ad.byRestart = shim.claudeVersion;
      eq(await ad.setFor(wdesk), {}, 'and one that takes tools only at its start is given none of the list\'s');
      ad.byRestart = null;
      // A check that ends after its files were replaced says nothing of the ones that are there now.
      const named = { ...inst.manifest, server: { ...inst.manifest.server, everyday: ['whoami'] } };
      const lists = [{ name: 'whoami', takes: [] }];
      ad.noteEveryday('sample', { ...inst, manifest: named }, lists);
      eq(ad.everyday.get('sample'), [], 'a check of files that were replaced meanwhile notes no everyday tool');
    }
    await did('remove', { id: 'sample' });
    eq(readdirSync(`${FIX}/unit-host`), [], 'and the last one removed leaves the host\'s folder as it was');
  }

  await new Promise((ok) => server.listen(PORT, 'localhost', ok));

  /* ───────────── a host that was told nothing, and nothing added ───────────── */

  console.log('\nfrom the public list: where it is');
  {
    eq([LIST_BASE, ARCHIVE_MOST, FETCH_MS], ['https://raw.githubusercontent.com/appideasDOTcom/orchestratinator-add-ons/main', 9 * 1024 * 1024, 30000], 'one address in the code; 9 MB and 30 s at most');
    eq([listBase({}), listBase({ ORCH_ADDONS_LIST: 'http://127.0.0.1:9000/' }), listBase({ ORCH_ADDONS_LIST: 'https://lists.example.com/mine' })], [LIST_BASE, 'http://127.0.0.1:9000', 'https://lists.example.com/mine'], 'ORCH_ADDONS_LIST in the host\'s own environment replaces it');
    eq(['http://localhost:9000', 'http://10.0.0.5:9000', 'http://lists.example.com', 'ftp://127.0.0.1/x', 'file:///etc', 'https://u:p@lists.example.com', 'https://lists.example.com/?to=x', 'nowhere'].map((v) => listBase({ ORCH_ADDONS_LIST: v })), Array(8).fill(null), 'anything but https is taken only for 127.0.0.1; an address not taken is no list, never the public one');
  }

  console.log('\nadding from the public list: one good archive');
  {
    const A = await listServer();
    const DECOY = await listServer();
    const UNIT = `${FIX}/unit-list`;
    const FETCHED = join(UNIT, 'addon-fetched');
    const STORE_AT = `${UNIT}/addons/sample`;
    const evs = [];
    const shim = { cfg: { hostId: 'unit-list' }, claudeVersion: '2.1.357', later: [], desks: new Map(), emit: (e) => evs.push(e), request: shimRequest() };
    // How long a fetch is given: long, so a busy machine is not read as a slow list, and short in the rows that wait it out.
    const opts = { env: { ORCH_ADDONS_LIST: A.base, ORCH_ADDON_FETCH_MS: '10000' }, dataDir: UNIT };
    mkdirSync(UNIT);
    // (a folder that is not there reads as null, so a row about one is red and the rows after it still run)
    const ls = (d) => { try { return readdirSync(d).sort(); } catch { return null; } };
    const modeOf = (f) => { try { return mode(f); } catch { return null; } };
    const sourceJson = () => { try { return JSON.parse(readFileSync(`${STORE_AT}/source.json`, 'utf8')); } catch { return null; } };
    // The folder an add's files are read in is gone by its answer, so what
    // it was is noted at the moment it is read.
    const unpacked = [];
    const watched = (on) => {
      const read = on.readFolder.bind(on);
      on.readFolder = (p) => {
        if (p.startsWith(FETCHED)) unpacked.push({ root: modeOf(FETCHED), dir: modeOf(p), at: dirname(p), files: Object.fromEntries((ls(p) ?? []).map((n) => [n, { mode: modeOf(`${p}/${n}`), data: readFileSync(`${p}/${n}`) }])) });
        return read(p);
      };
      return on;
    };
    const ad = watched(new Addons(shim, opts));
    const did = async (op, p = {}, on = ad) => { const req = randomUUID(); await on.work({ payload: { req, op, ...p } }); return until(() => evs.find((e) => e.req === req)); };
    const v1 = packed('1.0.0');
    const E1 = entryFor(v1.bytes);
    /** A `list` add of the sample as the board asks for one. */
    const listAdd = (list, manifest = v1.manifest, more = {}) => ({ id: 'sample', manifest, keep: false, list, ...more });
    A.files.set(archiveAt(), v1.bytes);
    DECOY.files.set(archiveAt(), v1.bytes);
    await did('sync', { addons: [] });
    const nobody = await did('check', { id: 'sample' });
    eq([ad.capable(), nobody?.state, ls(UNIT), A.hits.length], [true, { code: 'missing' }, [], 0], 'a host that can says so, and has made nothing and fetched nothing for it, told of no add-on or asked after one it has not');

    const r = await did('add', listAdd(E1));
    eq([r?.type, r?.op, r?.ok, r?.manifest, r?.same_source, r?.dropped], ['addon', 'add', true, v1.manifest, false, []], 'one `add` is answered by one event, with the manifest that was sent');
    eq([r.icon?.startsWith('<svg'), r.view?.includes('<!doctype html>'), Object.keys(r.sizes ?? {}).sort()], [true, true, ['connector', 'icon', 'view']], 'the icon, the view\'s text and the files\' sizes');
    eq(Object.keys(r).sort(), ['dropped', 'icon', 'manifest', 'ok', 'op', 'req', 'same_source', 'sizes', 'type', 'view'], 'and nothing more');
    const hit = A.hits[0];
    const HOSTPKG = JSON.parse(readFileSync('host/package.json', 'utf8'));
    eq([A.hits.length, hit?.method, hit?.url, hit?.headers['user-agent']], [1, 'GET', '/add-ons/sample/sample-1.0.0.tgz', `appideas-orchestratinator/${HOSTPKG.version}`], 'one GET of <base>/add-ons/<id>/<id>-<version>.tgz, as the version that asks');
    eq(Object.keys(hit.headers).filter((k) => !['host', 'connection', 'user-agent', 'accept', 'accept-language', 'accept-encoding', 'sec-fetch-mode'].includes(k)), [], 'and nothing sent with it but what any fetch sends');
    const was = unpacked[0];
    eq([unpacked.length, posix(was?.root), posix(was?.dir), was?.at, Object.keys(was?.files ?? {}), posix([...new Set(Object.values(was?.files ?? {}).map((f) => f.mode))])], [1, posix('700'), posix('700'), FETCHED, ['LICENSE', 'README.md', 'addon.json', 'connector.js', 'icon.svg', 'view.html'], posix(['600'])],
      'read in a folder of its own under <state>/addon-fetched, 0700, its files 0600');
    assert(v1.files.every((f) => was?.files[f.name]?.data.equals(f.data)), 'each file as the archive holds it, byte for byte');
    eq(existsSync(FETCHED), false, 'which is gone by the answer, and the folder that held it');
    eq(ls(STORE_AT), ['addon.json', 'connector.js', 'icon.svg', 'source.json', 'view.html'], 'the host\'s copy holds the files the manifest names and source.json: the LICENSE and README stay behind');
    eq([modeOf(`${UNIT}/addons`), modeOf(STORE_AT), modeOf(`${STORE_AT}/connector.js`)], ['700', '700', '600'], 'the person\'s alone to read');
    eq(sourceJson(), { list: 'sample', version: '1.0.0', sha256: E1.sha256 }, 'source.json is { list, version, sha256 }');

    // From here on there is an add-on to lose: every refusal below must leave it as it is.
    await did('sync', { addons: [row('sample')] });
    const save = async () => { const s2 = await did('secret', { id: 'sample', keys: ['key'], take: 'once' }); return [s2?.ok, (await ad.secrets.get('sample', 'key')).value]; };
    eq(await save(), [true, SECRET], '(it is on, and a sensitive value is saved)');
    const NOTE = `${UNIT}/addon-sources.json`;
    const textAt = (f) => { try { return readFileSync(f, 'utf8'); } catch { return null; } };
    const storeIs = () => JSON.stringify([ls(`${UNIT}/addons`), (ls(STORE_AT) ?? []).map((n) => [n, sumOf(readFileSync(`${STORE_AT}/${n}`))]), textAt(NOTE), textAt(`${UNIT}/addon-secrets.json`)]);
    let stood = storeIs();
    /** Whether a refusal left nothing behind: no fetched folder, and the store, the note and the saved value as they were. */
    const untouched = () => !existsSync(FETCHED) && storeIs() === stood;

    console.log('\nadding from the public list: no address from the work is ever used');
    {
      const n = A.hits.length;
      const evil = `${DECOY.base}${archiveAt()}`;
      const r2 = await did('add', { ...listAdd({ ...E1, id: 'other', url: evil, base: DECOY.base, archive: evil, path: `${DECOY.base}/add-ons/sample`, href: evil, host: new URL(DECOY.base).host }), keep: true, url: evil, base: DECOY.base, path: evil });
      eq([r2?.ok, A.hits.slice(n).map((x) => x.url), DECOY.hits.length], [true, ['/add-ons/sample/sample-1.0.0.tgz'], 0], 'a `list` that also names another address, in six fields and beside it: the host fetched from its own base alone, and that address was never asked');
      stood = storeIs();
      const m1 = v1.manifest;
      for (const [what, p] of [
        ['an id that climbs', { ...listAdd(E1, { ...m1, id: '../../sample' }), id: '../../sample' }], ['an id that is an address', { ...listAdd(E1, { ...m1, id: `${DECOY.base}/x` }), id: `${DECOY.base}/x` }],
        ['a version with a path in it', listAdd({ ...E1, version: '1.0.0/../../../x' }, { ...m1, version: '1.0.0/../../../x' })], ['a version that is not one', listAdd({ ...E1, version: 'latest' }, { ...m1, version: 'latest' })],
        ['a version that is not its manifest\'s', listAdd({ ...E1, version: '1.0.1' })],
        ['a size past 9 MB', listAdd({ ...E1, size: ARCHIVE_MOST + 1 })], ['a size of none', listAdd({ ...E1, size: 0 })], ['a size that is text', listAdd({ ...E1, size: String(E1.size) })], ['a sum that is not one', listAdd({ ...E1, sha256: 'zz' })], ['a sum in capitals', listAdd({ ...E1, sha256: E1.sha256.toUpperCase() })],
        ['no entry at all', listAdd(null)], ['an address in place of an entry', listAdd(evil)],
        ['no manifest', { ...listAdd(E1), manifest: undefined }], ['a manifest that is text', { ...listAdd(E1), manifest: JSON.stringify(m1) }], ['another add-on\'s manifest', listAdd(E1, { ...m1, id: 'other' })],
        ['neither a list nor a file', { ...listAdd(E1), list: undefined }], ['both of them', { ...listAdd(E1), file: fileAdd(v1.files).file }], ['a folder\'s path, as it was asked once', { id: 'sample', manifest: m1, path: `${FIXTURES}/sample` }],
      ]) {
        const m = A.hits.length;
        const doors = fileAsks.length;
        const no = await did('add', p);
        assert(no?.ok === false && no.error === 'addon_invalid' && A.hits.length === m && DECOY.hits.length === 0 && fileAsks.length === doors && untouched(), `${what}: addon_invalid, and nothing is fetched or changed`, { no, hits: A.hits.length - m });
      }
    }

    console.log('\nadding from the public list: an archive that is not what the list says');
    {
      for (const [what, list, words] of [
        ['a byte fewer than the list says', { ...E1, size: E1.size + 1 }, /is \d+ bytes and the list gives \d+/],
        ['a byte more than the list says', { ...E1, size: E1.size - 1 }, /larger than the \d+ bytes the list gives/],
        ['another sha256 than the list says', { ...E1, sha256: E1.sha256.replace(/^./, (c) => (c === '0' ? '1' : '0')) }, /does not have the sha256 the list gives/],
      ]) {
        const n = unpacked.length;
        const no = await did('add', { ...listAdd(list), keep: true });
        assert(no?.ok === false && no.error === 'list_mismatch' && words.test(no.detail ?? '') && unpacked.length === n && untouched(), `${what}: list_mismatch, and nothing is unpacked`, no);
      }
      // What the reader of the list's own tools refuses, each by name.
      const file = (name, text = 'x') => ({ path: `sample/${name}`, data: Buffer.from(text) });
      const man = { path: 'sample/addon.json', data: v1.files[0].data };
      const bad = [
        ['a link inside', rawTgz([man, { path: 'sample/view.html', type: '2', link: '/etc/passwd' }]), 'addon_invalid', /not a plain file \(.*\)\.$/],
        ['a hard link inside', rawTgz([man, { path: 'sample/view.html', type: '1', link: 'sample/addon.json' }]), 'addon_invalid', /not a plain file \(.*\)\.$/],
        ['a folder inside', rawTgz([man, { path: 'sample/lib/', type: '5' }]), 'addon_invalid', /not a plain file \(.*\)\.$/],
        ['a file a level down', rawTgz([man, file('lib/x.js')]), 'addon_invalid', /not a name a file in an add-on can have/],
        ['a name that climbs', rawTgz([man, { path: 'sample/../../x.js', data: Buffer.from('x') }]), 'addon_invalid', /not a name a file in an add-on can have/],
        ['a file named for a device of Windows', rawTgz([man, file('nul')]), 'addon_invalid', /not a name a file in an add-on can have/],
        ['a file whose name ends in a dot, which Windows drops', rawTgz([man, file('connector.js.')]), 'addon_invalid', /not a name a file in an add-on can have/],
        ['one with an ending', rawTgz([man, file('Aux.html')]), 'addon_invalid', /not a name a file in an add-on can have/],
        ['a file outside any folder', rawTgz([{ path: 'addon.json', data: man.data }]), 'addon_invalid', /not inside a folder named for the add-on\.$/],
        ['two folders', rawTgz([man, { path: 'other/connector.js', data: Buffer.from('x') }]), 'addon_invalid', /holds two folders, sample and other/],
        ['a seventh file', rawTgz([man, ...['a.js', 'b.js', 'c.js', 'd.js', 'e.js', 'f.js'].map((n) => file(n))]), 'addon_invalid', /more than 6 files/],
        ['a file twice', rawTgz([man, file('a.js'), file('A.js')]), 'addon_invalid', /twice/],
        ['bytes that are no archive', Buffer.from('not a gzip file at all'), 'addon_invalid', /not a gzip file/],
        ['an archive cut short', gzipSync(Buffer.concat([Buffer.alloc(512, 1)])), 'addon_invalid', /damaged|ends in the middle/],
        ['a folder named for another add-on', packed('1.0.0', { folder: 'other' }).bytes, 'addon_invalid', /unpacks to a folder named other, not sample/],
        ['no addon.json in it', packed('1.0.0', { drop: ['addon.json'] }).bytes, 'addon_invalid', /no addon\.json/],
        ['a manifest that is not in order', packed('1.0.0', { over: { name: 'x'.repeat(60) } }).bytes, 'addon_invalid', /name is longer than 40/],
        ['a file its manifest names and it does not hold', packed('1.0.0', { drop: ['view.html'] }).bytes, 'addon_invalid', /view\.html, is not in the folder/],
        ['a connector past 4 MB', packed('1.0.0', { file: { 'connector.js': ' '.repeat(4 * 1024 * 1024 + 1) } }).bytes, 'addon_invalid', /connector\.js, is larger than 4 MB/],
        ['more than 9 MB once unpacked', packed('1.0.0', { file: { 'connector.js': ' '.repeat(4.6 * 1024 * 1024), 'view.html': ' '.repeat(4.6 * 1024 * 1024) } }).bytes, 'addon_invalid', /unpacks to more than 9 MB/],
      ];
      for (const [what, bytes, error, words] of bad) {
        A.files.set(archiveAt(), bytes);
        const no = await did('add', { ...listAdd(entryFor(bytes)), keep: true });
        assert(no?.ok === false && no.error === error && words.test(no.detail ?? '') && untouched(), `${what}, its size and sum the list's own: ${error}, and nothing is left or changed`, no);
      }
      eq([existsSync('/x.js'), existsSync(`${UNIT}/x.js`), existsSync(`${FIX}/x.js`)], [false, false, false], 'and nothing was written outside it');
    }

    console.log('\nadding from the public list: a manifest that is not the one the person was shown');
    {
      // Each archive is a good one, its size and sum the list's own. Only
      // what its addon.json says is not what the entry sent with it says.
      const raw = JSON.parse(readFileSync(`${FIXTURES}/sample/addon.json`, 'utf8'));
      const c = raw.user_config;
      for (const [what, over, field] of [
        ['one more tool', { server: { ...raw.server, tools: [...raw.server.tools, 'delete_all'] } }, 'server'],
        ['another check tool', { server: { ...raw.server, check_tool: 'whoami' } }, 'server'],
        ['a site more', { sites: ['example.com', 'elsewhere.example.org'] }, 'sites'],
        ['no site named', { sites: undefined }, 'sites'],
        ['a setting more', { user_config: { ...c, extra: { type: 'string', title: 'Extra' } } }, 'user_config'],
        ['a key no longer marked sensitive', { user_config: { ...c, key: { ...c.key, sensitive: false } } }, 'user_config'],
        ['another default', { user_config: { ...c, greeting: { ...c.greeting, default: 'Bye' } } }, 'user_config'],
        ['a view on the whole board', { view: { ...raw.view, scope: 'board' } }, 'view'],
        ['another description', { description: 'Not what was read.' }, 'description'],
        ['another version', { version: '2.0.0' }, 'version'],
        ['another id', { id: 'other' }, 'id'],
      ]) {
        const v = packed('1.0.0', { over });
        A.files.set(archiveAt(), v.bytes);
        const no = await did('add', { ...listAdd(entryFor(v.bytes)), keep: true });
        assert(no?.ok === false && no.error === 'list_mismatch' && no.detail === `Its addon.json is not the one that was shown (${field}).` && untouched(), `${what} than the one sent: list_mismatch naming the field, and the version already there is left as it is`, no);
      }
      eq([(await did('check', { id: 'sample' }))?.state, (await did('call', { id: 'sample', tool: 'echo', arguments: { text: 'you' } }))?.structured], [{ code: 'ok' }, { said: 'Hello, you' }], 'and still runs: checked ok, and its tool answers');
      // The other way round: what differs in the file and not in what it means is no difference.
      const odd = packed('1.0.0', { over: { user_config: { ...c, count: { type: 'number', title: 'Count', default: 77 } } }, write: (t) => t.replace('"default": 77', '"default": -0').replace('"manifest_version"', '"surprise": 1, "manifest_version"') });
      A.files.set(archiveAt(), odd.bytes);
      const same = await did('add', { ...listAdd(entryFor(odd.bytes), { ...Object.fromEntries(Object.entries(odd.manifest).reverse()) }), keep: true });
      assert(same?.ok === true, 'fields in another order, one the board does not know, and a -0 that JSON carries as 0: the same manifest', same);
      A.files.set(archiveAt(), v1.bytes);
      eq((await did('add', { ...listAdd(E1), keep: true }))?.same_source, true, '(the first one put back)');
      stood = storeIs();
    }

    console.log('\nadding from the public list: its limits on bytes and on time');
    {
      // 5 MB where the list says a few KB: read no further than the list's size.
      A.files.set(archiveAt(), { stream: 5 * 1024 * 1024, every: 10 });
      let t0 = Date.now();
      const big = await did('add', listAdd(E1));
      await until(() => A.left !== null, 3000);
      assert(big?.ok === false && big.error === 'list_mismatch' && /larger than/.test(big.detail ?? '') && A.sent < 5 * 1024 * 1024 && A.left > 0 && untouched(), 'a 5 MB body for an entry of a few KB is cut off at the entry\'s size: list_mismatch, with most of it never sent', { big, sent: A.sent, left: A.left, ms: Date.now() - t0 });
      // And at the cap, for an entry that says the most there is.
      A.files.set(archiveAt(), { stream: 11 * 1024 * 1024, every: 1 });
      const capped = await did('add', listAdd({ ...E1, size: ARCHIVE_MOST }));
      await until(() => A.left !== null, 3000);
      assert(capped?.ok === false && capped.error === 'list_mismatch' && A.sent < 11 * 1024 * 1024 && A.left > 0, 'and for an entry of 9 MB, at 9 MB', { capped, sent: A.sent, left: A.left });
      // 30 s when it ships; 600 ms for these two.
      opts.env.ORCH_ADDON_FETCH_MS = '600';
      for (const [what, at] of [['begins and stops', { half: v1.bytes }], ['never answers', { silent: true }]]) {
        A.files.set(archiveAt(), at);
        t0 = Date.now();
        const slow = await did('add', listAdd(E1));
        const took = Date.now() - t0;
        assert(slow?.ok === false && slow.error === 'list_unreachable' && /did not answer within 0\.6 seconds/.test(slow.detail ?? '') && took >= 550 && took < 5000 && untouched(), `a list that ${what} is given up at the limit: list_unreachable`, { slow, took });
      }
      // A slow fetch holds nothing else of add-ons: not a sync, and not an add of a file.
      opts.env.ORCH_ADDON_FETCH_MS = '3000';
      const order = [];
      const slowly = did('add', listAdd(E1)).then(() => order.push('list'));
      const synced = did('sync', { addons: [row('sample')] }).then(() => order.push('sync'));
      const differs = did('add', fileAdd(folderFiles(`${FIXTURES}/differs`))).then((x) => order.push(x?.ok ? 'file' : x));
      await Promise.all([slowly, synced, differs]);
      eq([[...order].sort(), order.at(-1)], [['file', 'list', 'sync'], 'list'], 'while one is being fetched, a sync is answered and a file is added without waiting for it');
      opts.env.ORCH_ADDON_FETCH_MS = '10000';
      await did('remove', { id: 'differs' });
      // Two at once: each has its time from when it was asked, which is what the board's own wait counts from.
      const patient = new Addons(shim, { env: { ORCH_ADDONS_LIST: A.base, ORCH_ADDON_FETCH_MS: '2000' }, dataDir: `${FIX}/unit-list-two` });
      t0 = Date.now();
      const two = await Promise.all([did('add', listAdd(E1), patient), did('add', listAdd(E1), patient)]);
      const both = Date.now() - t0;
      assert(two.every((x) => x?.error === 'list_unreachable') && both >= 1900 && both < 3600, 'two asked at once of a list that does not answer are both given up one limit after they were asked, not one after the other', { two: two.map((x) => x?.error), both });
      for (const status of [301, 302, 307, 308]) {
        A.files.set(archiveAt(), { status, location: `${DECOY.base}${archiveAt()}` });
        const no = await did('add', listAdd(E1));
        assert(no?.ok === false && no.error === 'list_unreachable' && new RegExp(`redirect \\(${status}\\)`).test(no.detail ?? '') && DECOY.hits.length === 0 && untouched(), `a ${status} to another address is not followed: list_unreachable, and that address is never asked`, { no, decoy: DECOY.hits.length });
      }
      A.files.delete(archiveAt());
      const missing = await did('add', listAdd(E1));
      assert(missing?.ok === false && missing.error === 'list_unreachable' && /answered 404/.test(missing.detail ?? '') && untouched(), 'an archive that is not there: list_unreachable, with what the list answered', missing);
      const dead = await listServer();
      await dead.close();
      mkdirSync(`${FIX}/unit-list-off`);
      const off = new Addons(shim, { env: { ORCH_ADDONS_LIST: dead.base }, dataDir: `${FIX}/unit-list-off` });
      const none = await did('add', listAdd(E1), off);
      assert(none?.ok === false && none.error === 'list_unreachable' && /could not be reached \(ECONNREFUSED\)/.test(none.detail ?? ''), 'nothing answering at the address: list_unreachable', none);
      const m = A.hits.length;
      const untaken = await did('add', listAdd(E1), new Addons(shim, { env: { ORCH_ADDONS_LIST: A.base.replace('127.0.0.1', 'localhost') }, dataDir: `${FIX}/unit-list-off` }));
      eq([untaken?.error, A.hits.length - m, ls(`${FIX}/unit-list-off`)], ['list_unreachable', 0, []], 'an address that is not taken: list_unreachable, nothing is fetched from it or from the public list, and nothing is made');
      const homeless = new Addons(shim, { env: { ORCH_ADDONS_LIST: A.base, ORCH_ADDONS_DIR: `${FIX}/unit-list-named`, ORCH_ADDON_SECRETS: 'parent', ORCH_ADDON_NODE: process.execPath }, port: fakePort() });
      eq([homeless.capable(), (await did('add', listAdd(E1), homeless))?.error, A.hits.length - m], [false, 'addon_host_cannot', 0], 'a host with no folder of its own to unpack into runs no add-ons, and asked anyway answers that it cannot');
      A.files.set(archiveAt(), v1.bytes);
    }

    const v11 = packed('1.1.0');
    const E11 = entryFor(v11.bytes, '1.1.0');
    A.files.set(archiveAt('sample', '1.1.0'), v11.bytes);
    const keyNow = async () => (await ad.secrets.get('sample', 'key')).value ?? null;
    const FILES = folderFiles(`${FIXTURES}/sample`);
    console.log('\nwhat an add keeps: the board says so, and this host\'s own note agrees');
    {
      const told = (x) => [x?.ok, x?.manifest?.version, x?.same_source, x?.dropped];
      let up = await did('add', listAdd(E11, v11.manifest, { keep: true }));
      eq([...told(up), await keyNow()], [true, '1.1.0', true, [], SECRET], 'a later version from the list, `keep` said: the same source, and the saved value is kept');
      eq(sourceJson(), { list: 'sample', version: '1.1.0', sha256: E11.sha256 }, 'its source.json names the new version');
      up = await did('add', listAdd(E11, v11.manifest, { keep: false }));
      eq([...told(up), await keyNow()], [true, '1.1.0', false, ['key'], null], 'the same again with `keep` false: the note agrees and the board does not, so the value is forgotten');
      eq(await save(), [true, SECRET], '(saved again)');
      up = await did('add', { ...listAdd(E11, v11.manifest), keep: 'yes' });
      eq([...told(up).slice(2), await keyNow()], [false, ['key'], null], 'a `keep` that is not true is not a yes');
      eq(await save(), [true, SECRET], '(saved again)');
      up = await did('add', fileAdd(FILES, { keep: true }));
      eq([...told(up), await keyNow()], [true, '1.0.0', false, ['key'], null], 'that id from a file, `keep` said: the board is wrong by this host\'s note, and the value is forgotten');
      eq(sourceJson(), { file: sumOfFiles(b64(FILES)), version: '1.0.0' }, 'source.json is { file, version }: the sum of what was added, and no name or path of it');
      eq(await save(), [true, SECRET], '(saved again)');
      const newer = packed('1.2.0');
      up = await did('add', fileAdd(newer.files, { keep: true }));
      eq([...told(up), await keyNow()], [true, '1.2.0', true, [], SECRET], 'another file on that row, `keep` said ("Add again"): the value is kept');
      up = await did('add', fileAdd(newer.files, { keep: false }));
      eq([...told(up), await keyNow()], [true, '1.2.0', false, ['key'], null], 'the same file with `keep` false, as from anywhere else: forgotten');
      eq(await save(), [true, SECRET], '(saved again)');
      up = await did('add', listAdd(E11, v11.manifest, { keep: true }));
      eq([...told(up), await keyNow()], [true, '1.1.0', false, ['key'], null], 'and the list\'s after a file\'s is another source too, whatever `keep` says');
      // A key the same source no longer has.
      eq(await save(), [true, SECRET], '(saved again)');
      const raw = JSON.parse(readFileSync(`${FIXTURES}/sample/addon.json`, 'utf8'));
      const renamed = packed('1.3.0', { over: { user_config: { greeting: raw.user_config.greeting, token: raw.user_config.key }, server: { ...raw.server, mcp_config: { env: { SAMPLE_KEY: '${user_config.token}' } } } } });
      A.files.set(archiveAt('sample', '1.3.0'), renamed.bytes);
      up = await did('add', listAdd(entryFor(renamed.bytes, '1.3.0'), renamed.manifest, { keep: true }));
      eq([...told(up), await keyNow()], [true, '1.3.0', true, ['key'], null], 'from the same source, a key its new manifest no longer has is dropped');
      up = await did('add', listAdd(E11, v11.manifest, { keep: true }));
      eq([up?.ok, await save()], [true, [true, SECRET]], '(the one before it put back, its value saved)');
      // A source.json that names another add-on's list entry is no source at all.
      const own = readFileSync(`${STORE_AT}/source.json`);
      writeFileSync(`${STORE_AT}/source.json`, JSON.stringify({ list: 'other', version: '1.1.0', sha256: E11.sha256 }));
      eq(ad.sourceOf('sample'), null, 'a source.json that names another id\'s entry is not this one\'s source');
      writeFileSync(`${STORE_AT}/source.json`, own);
      // Its folder deleted by hand, then "Add again…".
      eq(JSON.parse(textAt(NOTE)), { sample: 'list:sample' }, 'the host notes where an add-on came from, outside its folder');
      const gone = () => rmSync(STORE_AT, { recursive: true, force: true });
      gone();
      up = await did('add', listAdd(E11, v11.manifest, { keep: true }));
      eq([...told(up).slice(2), await keyNow()], [true, [], SECRET], 'its folder deleted, and added from the list again: the same source, and its saved value is kept');
      gone();
      up = await did('add', fileAdd(FILES, { keep: true }));
      eq([...told(up).slice(2), await keyNow()], [false, ['key'], null], 'its folder deleted, and that id added from a file: another source, and the value is forgotten');
      eq(JSON.parse(textAt(NOTE)), { sample: 'file' }, 'and the note is the new source');
      // The folder says one thing and the note another: the folder's own word is taken.
      writeFileSync(NOTE, JSON.stringify({ sample: 'list:sample' }));
      eq(ad.sourceOf('sample'), 'file', 'while its folder is there, its own source.json is what counts');
      writeFileSync(NOTE, JSON.stringify({ sample: 'file' }));
      eq(await save(), [true, SECRET], '(its value saved)');
      stood = storeIs();
    }

    console.log('\nadding from a file: the board gives its files once, and they are checked again here');
    {
      const n = fileAsks.length;
      const u = unpacked.length;
      const listHits = A.hits.length;
      const p = fileAdd(v1.files, { keep: true });
      const a = await did('add', p);
      eq([a?.ok, a?.op, a?.manifest, a?.same_source, a?.dropped, Object.keys(a ?? {}).sort()], [true, 'add', v1.manifest, true, [], Object.keys(r).sort()], 'a file add is answered as the list\'s is, field for field');
      eq(fileAsks.slice(n), [{ host_id: 'unit-list', take: p.file.take }], 'come for once at POST /api/host/addon-files, with the host\'s id and the token and nothing else');
      eq([unpacked.length - u, posix(unpacked.at(-1)?.root), posix(unpacked.at(-1)?.dir), posix([...new Set(Object.values(unpacked.at(-1)?.files ?? {}).map((f) => f.mode))]), v1.files.every((f) => unpacked.at(-1)?.files[f.name]?.data.equals(f.data))], [1, posix('700'), posix('700'), posix(['600']), true], 'placed and read exactly as an archive\'s are: a folder of its own, 0700, its files 0600, byte for byte');
      eq([existsSync(FETCHED), ls(STORE_AT), A.hits.length - listHits], [false, ['addon.json', 'connector.js', 'icon.svg', 'source.json', 'view.html'], 0], 'nothing left there, only the files its manifest names kept, and the list asked nothing');
      stood = storeIs();
      const shuffled = b64(v1.files).reverse();
      const again = await did('add', fileAdd(v1.files, { keep: true, give: shuffled, sha256: sumOfFiles(b64(v1.files)) }));
      eq(again?.ok, true, 'the sum is of the files in the order of their names, whatever order they came in');
      stood = storeIs();

      const raw = JSON.parse(readFileSync(`${FIXTURES}/sample/addon.json`, 'utf8'));
      const man = b64(v1.files).filter((f) => f.name === 'addon.json');
      const x = (name, data = 'eA==') => ({ name, data });
      const named = (name) => ({ give: [...man, x(name)] });
      const badName = /is not a name a file in an add-on can have\.$/;
      for (const [what, how, error, words] of [
        ['a sum that is not theirs', { sha256: 'f'.repeat(64) }, 'addon_changed', /do not have the sha256 the add named/],
        ['a file changed since the sum was taken', { give: b64(v1.files).map((f) => (f.name === 'connector.js' ? x(f.name) : f)), sha256: sumOfFiles(b64(v1.files)) }, 'addon_changed', /do not have the sha256/],
        ['one file more than the sum is of', { give: [...b64(v1.files), x('more.js')], sha256: sumOfFiles(b64(v1.files)) }, 'addon_changed', /do not have the sha256/],
        ['no files', { give: [] }, 'addon_changed', /gave no files/],
        ['files that are not a list', { give: { 'addon.json': 'x' }, sha256: E1.sha256 }, 'addon_changed', /gave no files/],
        ['a file with no name', { give: [...man, { data: 'eA==' }], sha256: E1.sha256 }, 'addon_changed', /gave no files/],
        ['a name that climbs', named('../../x.js'), 'addon_invalid', badName], ['a name that is a device of Windows', named('LPT1.png'), 'addon_invalid', badName], ['a name that ends in a dot', named('connector.js.'), 'addon_invalid', badName], ['a name with a folder in it', named('lib/x.js'), 'addon_invalid', badName], ['a name with a backslash', named('..\\x.js'), 'addon_invalid', badName],
        ['a name with a drive', named('C:x.js'), 'addon_invalid', badName], ['a whole path', named(`${FIX}/x.js`), 'addon_invalid', badName], ['a name with two dots in it', named('a..js'), 'addon_invalid', badName], ['a hidden file', named('.env'), 'addon_invalid', badName],
        ['an empty name', named(''), 'addon_invalid', badName], ['a name of 65 characters', named('x'.repeat(65)), 'addon_invalid', badName],
        ['one name twice on a disk that folds case', { give: [...man, x('a.js'), x('A.js')] }, 'addon_invalid', /twice/],
        ['a seventh file', { give: [...man, ...['a', 'b', 'c', 'd', 'e', 'f'].map((k) => x(`${k}.js`))] }, 'addon_invalid', /more than 6 files/],
        ['data that is not base64', { give: [...man, x('a.js', 'not base64!')] }, 'addon_invalid', /did not arrive as base64/],
        ['more than 9 MB of them', { give: [...man, x('a.js', Buffer.alloc(9 * 1024 * 1024).toString('base64'))] }, 'addon_invalid', /larger than 9 MB/],
        ['no addon.json among them', { give: b64(v1.files).filter((f) => f.name !== 'addon.json') }, 'addon_invalid', /no addon\.json/],
        ['a view its manifest names and they do not hold', { give: b64(v1.files).filter((f) => f.name !== 'view.html') }, 'addon_invalid', /view\.html, is not in the folder/],
        ['a manifest with one more tool than the one sent', { give: b64(packed('1.0.0', { over: { server: { ...raw.server, tools: [...raw.server.tools, 'more'] } } }).files) }, 'addon_changed', /not the one that was shown \(server\)/],
        ['a manifest with another site', { give: b64(packed('1.0.0', { over: { sites: ['example.org'] } }).files) }, 'addon_changed', /not the one that was shown \(sites\)/],
        ['a manifest with another setting', { give: b64(packed('1.0.0', { over: { user_config: { ...raw.user_config, more: { type: 'string', title: 'More' } } } }).files) }, 'addon_changed', /not the one that was shown \(user_config\)/],
      ]) {
        const no = await did('add', fileAdd(v1.files, { keep: true, ...how }));
        assert(no?.ok === false && no.error === error && words.test(no.detail ?? '') && untouched(), `${what}: ${error}, and nothing is left or changed`, no);
      }
      eq([existsSync(`${UNIT}/x.js`), existsSync(`${FIX}/x.js`), existsSync('/x.js')], [false, false, false], 'and nothing was written outside it');

      // The door's own refusals.
      const used = await did('add', { ...p });
      eq([used?.ok, used?.error, untouched()], [false, 'take_gone', true], 'a token used once is gone: take_gone');
      const theirs = await did('add', fileAdd(v1.files, { host: 'another-computer' }));
      eq([theirs?.ok, theirs?.error, untouched()], [false, 'host_not_yours', true], 'one that is another computer\'s: host_not_yours');
      const asks = fileAsks.length;
      for (const [what, file] of [['no token', { sha256: E1.sha256 }], ['a token that is not text', { sha256: E1.sha256, take: { a: 1 } }], ['no sum', { take: 'x' }], ['a sum that is not one', { sha256: 'zz', take: 'x' }], ['nothing', null]]) {
        const no = await did('add', { id: 'sample', manifest: v1.manifest, keep: true, file });
        assert(no?.error === 'addon_invalid' && fileAsks.length === asks && untouched(), `a file add with ${what}: addon_invalid, and the board is not asked`, no);
      }
      const door = shim.request;
      for (const [what, err] of [['fails (500)', Object.assign(new Error('→ 500'), { status: 500 })], ['cannot be reached', new Error('ECONNREFUSED')]]) {
        let limit = null;
        shim.request = async (path, o) => { limit = o.timeout; throw err; };
        const no = await did('add', fileAdd(v1.files));
        eq([no?.ok, no?.error, limit, untouched()], [false, 'board', 10000, true], `a board that ${what}: board, and it was given the time a fetch is`);
      }
      shim.request = door;

      // A copy that fails half way.
      chmodSync(`${UNIT}/addons`, 0o500);
      const failed = await did('add', fileAdd(v1.files, { keep: true }));
      chmodSync(`${UNIT}/addons`, 0o700);
      eq([failed?.ok, failed?.error, untouched()], [false, 'addon_host_failed', true], 'a store that cannot be written to: addon_host_failed, and nothing is left or changed');
    }

    console.log('\na folder of the store that is not as it was left, and one an add never finished');
    {
      const secretPlace = `${FIX}/outside.txt`;
      rmSync(`${STORE_AT}/view.html`);
      // Windows makes a link to a file only for an elevated program or with
      // Developer Mode on. Without, this one row is not run: the throw ended
      // the suite here, and every row after it with it.
      let linked = true;
      try { symlinkSync(secretPlace, `${STORE_AT}/view.html`); } catch (err) { if (!WIN || err.code !== 'EPERM') throw err; linked = false; }
      if (!linked) console.log('  - not run: a named file put back as a link (this Windows account may not make one)');
      else eq([new Addons(shim, opts).installed('sample'), ad.readFolder(STORE_AT).error, /view\.html is a link/.test(ad.readFolder(STORE_AT).detail ?? '')], [null, 'addon_invalid', true], 'a named file put back as a link to a file elsewhere is not read: the add-on is missing');
      rmSync(`${STORE_AT}/view.html`, { force: true });
      writeFileSync(`${STORE_AT}/view.html`, readFileSync(`${FIXTURES}/sample/view.html`));
      assert(new Addons(shim, opts).installed('sample')?.manifest.id === 'sample', '(and with the file itself there it reads)');
      // Added on 0.20.3, which took a hidden character and a device's name: both rules came with 0.20.5.
      {
        const was = readFileSync(`${STORE_AT}/addon.json`);
        const m = JSON.parse(was);
        writeFileSync(`${STORE_AT}/aux.js`, readFileSync(`${STORE_AT}/${m.server.entry_point}`));
        writeFileSync(`${STORE_AT}/addon.json`, JSON.stringify({ ...m, description: 'A co\u00adoperative one.', server: { ...m.server, entry_point: 'aux.js' } }));
        eq([new Addons(shim, opts).installed('sample')?.manifest.server.entry_point ?? null, ad.readFolder(STORE_AT).error], ['aux.js', 'addon_invalid'], 'one an earlier version added, which a later rule would refuse, is still an add-on here; the same files are refused at an add');
        rmSync(`${STORE_AT}/aux.js`);
        writeFileSync(`${STORE_AT}/addon.json`, was);
      }
      // What a host killed in the middle of an add leaves, and a new run of it.
      mkdirSync(`${FETCHED}/sample.dead0000`, { recursive: true, mode: 0o700 });
      writeFileSync(`${FETCHED}/sample.dead0000/connector.js`, 'left by a host that was killed');
      const next = new Addons(shim, opts);
      eq([existsSync(FETCHED), next.installed('sample')?.manifest.version], [false, '1.0.0'], 'a host that starts removes it, and leaves what is added');
    }

    console.log('\na folder of the store that will not all go: an update, and a Remove');
    {
      const DIR = `${FIX}/unit-in-use`;
      mkdirSync(DIR);
      const evs2 = [];
      const sh = { cfg: { hostId: 'unit' }, claudeVersion: '2.1.357', later: [], desks: new Map(), emit: (e) => evs2.push(e), request: shimRequest() };
      const own = new Addons(sh, { env: {}, dataDir: DIR });
      const did2 = async (op, p = {}) => { const req = randomUUID(); await own.work({ payload: { req, op, ...p } }); return until(() => evs2.find((e) => e.req === req)); };
      const AT = `${DIR}/addons/sample`;
      const versionAt = () => { try { return JSON.parse(readFileSync(`${AT}/addon.json`, 'utf8')).version; } catch { return null; } };
      const whole = () => ['addon.json', 'connector.js', 'icon.svg', 'view.html', 'source.json'].every((n) => existsSync(`${AT}/${n}`));
      const others = () => (ls(`${DIR}/addons`) ?? []).filter((n) => n !== 'sample');
      const saved = () => { try { return JSON.parse(readFileSync(`${DIR}/addon-secrets.json`, 'utf8')).sample ?? null; } catch { return null; } };
      // Something in its folder that will not go. On Windows a program
      // running in it: a folder that is a program's cwd can be neither
      // removed nor renamed there, which is what the host's own copy of a
      // connector did to its own folder (2026-12-25). Elsewhere a folder in
      // it that its owner cannot write to.
      const hold = () => {
        mkdirSync(`${AT}/held`, { recursive: true });
        writeFileSync(`${AT}/held/x`, 'x');
        if (process.platform === 'win32') return spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { cwd: `${AT}/held`, stdio: 'ignore', windowsHide: true });
        chmodSync(`${AT}/held`, 0o500);
        return null;
      };
      const release = async (p) => {
        if (p) { const gone = new Promise((ok) => { p.once('exit', ok); }); p.kill(); await gone; return; }
        for (const d of [AT, ...others().map((n) => `${DIR}/addons/${n}`)]) if (existsSync(`${d}/held`)) chmodSync(`${d}/held`, 0o700);
      };
      await did2('add', fileAdd(packed('1.0.0').files));
      await sleep(350);
      await did2('sync', { addons: [row('sample')] });
      await did2('secret', { id: 'sample', keys: ['key'], take: 'once' });
      let p = hold();
      const up = await did2('add', fileAdd(packed('1.0.1').files, { keep: true }));
      eq([whole(), up?.ok ? versionAt() : `${up?.error} ${versionAt()}`, saved()], [true, up?.ok ? '1.0.1' : 'addon_host_failed 1.0.0', { key: SECRET }], 'an update over a folder that will not all go leaves one whole version in place, never neither, and its value kept');
      assert(others().every((n) => n.startsWith('.sample.') && existsSync(`${DIR}/addons/${n}/held`)), 'and nothing beside it but the old folder that would not go, under a `.` name', others());
      eq((await did2('sync', { addons: [row('sample')] }))?.ok, true, 'a sync while it still will not go answers as ever');
      await release(p);
      await sleep(350);
      await did2('sync', { addons: [row('sample')] });
      eq(others(), [], 'which the next sync sweeps once it can go');
      p = hold();
      const gone = await did2('remove', { id: 'sample' });
      eq([gone?.ok, saved(), own.sources().sample ?? null, own.rows.has('sample')], [true, null, null, false], 'a Remove of a folder that will not go is done all the same: its values, its note and its row gone');
      await release(p);
      await did2('sync', { addons: [] });
      eq([existsSync(AT), others()], [false, []], 'and the next sync leaves nothing of it once it can go');
      own.stop();
    }
    await A.close();
    await DECOY.close();
  }

  console.log('\nwith no add-on added');
  // A host with a seam missing first: its registration is what a host said before add-ons.
  let h = startHost('addon-host-none', { ORCH_ADDON_NODE: '/nonexistent/node' });
  const bare = await registered('addon-host-none');
  assert(bare && !('addons' in bare), 'a host with no Node to run one with does not say `addons`', Object.keys(bare ?? {}));
  assert(/add-ons are not offered by this host: ORCH_ADDON_NODE/.test(h.log), 'and says why in its log, once', h.log.split('\n').filter((l) => /add-on/.test(l)));
  const askedBefore = fileAsks.length;
  const cannot = await ask('add', fileAdd(folderFiles(`${FIXTURES}/sample`)));
  assert(cannot?.ok === false && cannot.error === 'addon_host_cannot', 'asked anyway, it answers that it cannot', cannot);
  eq(fileAsks.length, askedBefore, 'and does not come for the files');
  await stopHost(h);
  // The fields a host registered with in 0.19.12, read from host/index.js at that tag.
  const BEFORE = ['host_id', 'name', 'desks', 'tmux', 'roots', 'folders', 'dialog', 'release', 'seats', 'renames', 'teams', 'home', 'documents', 'sep', 'uploads', 'files', 'reconnect', 'signin', 'turns', 'clock', 'signed_out', 'boot', 'claude_version', 'canary'];
  eq(BEFORE.filter((k) => !(k in bare)), [], 'that registration has every field 0.19.12\'s had');

  const HOST = 'addon-host-a';
  const DATA = `${FIX}/hostdata-real`;
  const STORE = `${DATA}/addons`;
  const SECRETS = `${DATA}/addon-secrets.json`;
  h = startHost(HOST);
  const first = await registered(HOST);
  eq(first?.addons, 1, 'a host that has what it needs says `addons: 1` at registration');
  eq(Object.keys(first ?? {}).filter((k) => !(k in bare)), ['addons'], 'and that one field is all its registration has over a host without');
  eq(Object.keys(bare).filter((k) => !(k in (first ?? {}))), [], 'with nothing taken away');
  eq(await say('fl-a', 'ada', 'hello'), 'OK hello', 'a desk takes a message and answers');
  await sleep(1200);
  eq(readdirSync(DATA).filter((n) => /addon/i.test(n)), [], 'no folder and no file of add-ons is made beside the host\'s config');
  eq(LIST.hits, [], 'and the list is asked nothing');
  eq(setsTo(ALPHA), [], 'the desk\'s Claude Code is sent no mcp_set_servers');
  eq(board.events.filter((e) => e.host_id === HOST && (e.type === 'addon' || e.type === 'addon-state')), [], 'the board is sent no add-on event');
  eq(board.secretAsks, [], 'and asked for no secret');
  eq(board.events.filter((e) => e.host_id === HOST && e.type === 'state').map((e) => JSON.stringify(Object.keys(e))), [JSON.stringify(['type', 'channel', 'agent', 'state', 'at', 'host_id']), JSON.stringify(['type', 'channel', 'agent', 'state', 'host_id'])], 'a turn\'s start and end are said in the fields they had, and no more, though its Claude Code says what the turn used');
  eq(childrenOf(h.pid).filter((c) => !c.command.includes(STAND_IN)).map((c) => c.command), [], 'the host runs no process but its desk\'s Claude Code');
  eq(pidRows(HOST).map((r) => Object.keys(r).join()), ['pid,cwd,session,channel,agent,read,offset,subs'], 'and its record of the processes it runs holds its desk\'s, in the fields it had');
  assert(!procOf(ALPHA).argv.includes('--mcp-config'), 'which was started with no --mcp-config', procOf(ALPHA).argv);
  eq([procOf(ALPHA).person, procOf(ALPHA).orch], [PERSON, []], '(a desk\'s Claude Code has the person\'s environment, and none of the host\'s)');
  // The person's home and Claude Code's own files as they are before any add-on: read again after every way a connector reaches a desk.
  const personsFiles = () => [readdirSync(HOME).sort(), readFileSync(`${HOME}/.claude.json`, 'utf8'), readdirSync(CLAUDE_HOME).sort(), existsSync(`${CLAUDE_HOME}/settings.json`), existsSync(`${ALPHA}/.claude`), readFileSync(`${ALPHA}/.mcp.json`, 'utf8')];
  const homeBefore = personsFiles();

  /* ───────────── add ───────────── */

  console.log('\nadding one from a file');
  const SAMPLE = folderFiles(`${FIXTURES}/sample`);
  // What somebody's zip held besides: the board keeps none but what the manifest names, and the host copies none.
  const SAMPLE_PLUS = [...SAMPLE, { name: 'notes.txt', data: Buffer.from('not named by the manifest\n') }];
  {
    const none = await ask('read', { path: `${FIXTURES}/sample` });
    assert(none?.ok === false && none.error === 'addon_op', 'there is no `read`: a folder is not looked at for anybody', none);
    const other = await ask('add', { ...fileAdd(SAMPLE), id: 'something-else' });
    assert(other?.ok === false && other.error === 'addon_invalid' && !existsSync(STORE), 'an add whose manifest is another add-on\'s is addon_invalid, and nothing is copied', other);
    const theirs = await ask('add', fileAdd(SAMPLE, { host: 'another-computer' }));
    eq([theirs?.error, existsSync(STORE), existsSync(`${DATA}/addon-fetched`)], ['host_not_yours', false, false], 'nor with a token that is another computer\'s: the board\'s refusal, said');
    const n = fileAsks.length;
    const p = fileAdd(SAMPLE_PLUS);
    const a = await ask('add', p);
    assert(a?.ok === true && a.type === 'addon' && a.op === 'add' && a.manifest?.id === 'sample', 'add is answered by one `addon` event carrying its req, with the manifest', a && { ok: a.ok, error: a.error, detail: a.detail });
    assert(typeof a.view === 'string' && a.view.includes('<!doctype html>') && typeof a.icon === 'string', 'the view\'s text and the icon');
    eq([a.same_source, a.dropped], [false, []], 'not the same source as anything, nothing dropped');
    eq([Object.keys(a.sizes ?? {}).sort(), a.sizes?.connector], [['connector', 'icon', 'view'], statSync(`${FIXTURES}/sample/connector.js`).size], 'and its files\' sizes: the connector never goes to the board, so its size is the host\'s word');
    eq(fileAsks.slice(n), [{ host_id: HOST, take: p.file.take }], 'its files fetched from POST /api/host/addon-files with the token and its host id');
    const twice = await ask('add', p);
    eq([twice?.ok, twice?.error], [false, 'take_gone'], 'a token used once is gone');
    eq(readdirSync(`${STORE}/sample`).sort(), ['addon.json', 'connector.js', 'icon.svg', 'source.json', 'view.html'], 'the host\'s copy holds the files the manifest names and source.json, and nothing else that was given');
    eq(JSON.parse(readFileSync(`${STORE}/sample/source.json`, 'utf8')), { file: p.file.sha256, version: '1.0.0' }, 'source.json keeps the sum of what it came from');
    eq(readFileSync(`${STORE}/sample/connector.js`, 'utf8'), readFileSync(`${FIXTURES}/sample/connector.js`, 'utf8'), 'the connector is copied byte for byte');
    eq([mode(STORE), mode(`${STORE}/sample`)], ['700', '700'], 'in folders only the person can open');
    eq([existsSync(`${DATA}/addon-fetched`), LIST.hits.length], [false, 0], 'the folder it was unpacked in is gone, and the list was asked nothing');
  }

  /* ───────────── sync, settings, states ───────────── */

  console.log('\na required setting that is empty');
  {
    const at = mark();
    const before = h.log.split('checked,').length;
    const s = await ask('sync', { addons: [row('sample', { settings: { greeting: 'Hi' } })] });
    assert(s?.ok === true && s.op === 'sync', 'sync is answered', s);
    eq(s.states, [{ id: 'sample', state: { code: 'needs_setting', field: 'key' } }], 'with each add-on\'s state: needs_setting, naming the setting');
    eq(await say('fl-a', 'ada', 'still there'), 'OK still there', 'the desk goes on');
    await sleep(600);
    eq(h.log.split('checked,').length, before, 'its connector is not started while a required setting is empty');
    eq(setsTo(ALPHA), [], 'and no desk has its tools');
    eq(statesSince('sample', at), ['needs_setting'], 'the state is said once');
  }

  console.log('\na sensitive setting saved');
  {
    const at = mark();
    const take = randomUUID();
    board.takes.set(take, { id: 'sample', values: { key: SECRET }, host: null });
    const r = await ask('secret', { id: 'sample', keys: ['key'], take });
    eq([r?.ok, r?.set], [true, ['key']], 'secret is answered with the keys it saved');
    eq([board.secretAsks.at(-1).take, board.secretAsks.at(-1).host_id, Object.keys(board.secretAsks.at(-1)).length], [take, HOST, 2], 'fetched from POST /api/host/addon-secret with the token and its host id');
    assert(!JSON.stringify(board.events).includes(SECRET), 'the value is in no event the host sent');
    eq([posix(mode(SECRETS)), JSON.parse(readFileSync(SECRETS, 'utf8'))], [posix('600'), { sample: { key: SECRET } }], 'it is kept in the host\'s own file, mode 600');
    const again = await ask('secret', { id: 'sample', keys: ['key'], take });
    assert(again?.ok === false && again.error === 'take_gone', 'a token used once is gone', again);
    const theirs = await saveSecret('sample', { key: 'not-mine' }, { host: 'another-computer' });
    assert(theirs?.ok === false && theirs.error === 'host_not_yours', 'a token that is another computer\'s is refused by the board, and said so', theirs);
    const crossed = await saveSecret('sample', { key: 'not-this-add-ons' }, { of: 'probe' });
    assert(crossed?.ok === false && crossed.error === 'take_gone', 'values the board says are another add-on\'s are not kept', crossed);
    eq(JSON.parse(readFileSync(SECRETS, 'utf8')), { sample: { key: SECRET } }, 'neither changed what is saved');
    assert(await stateAfter('sample', at, 'checking'), 'saving it starts its check: checking');
    eq(await stateAfter('sample', at, (s) => s.code !== 'checking' && s.code !== 'needs_setting'), { code: 'ok' }, 'then ok, said unasked as `addon-state`');
    const odd = await saveSecret('sample', { '../../x': 'v', greeting: 'plain' });
    eq([odd?.ok, odd?.set], [true, []], 'a key that is not a sensitive setting of its manifest is not kept');
    eq(JSON.parse(readFileSync(SECRETS, 'utf8')), { sample: { key: SECRET } }, 'and never reaches the file');
  }

  console.log('\na desk and a connector');
  const storeReal = realpathSync(`${STORE}/sample`);
  {
    const set = await until(() => lastSet(ALPHA));
    eq(Object.keys(set ?? {}), ['addon-sample'], 'the desk on its floor is sent mcp_set_servers with the server addon-<id>');
    const s = set?.['addon-sample'] ?? { args: [] };
    eq([s.type, s.command], ['stdio', process.execPath], 'a stdio server run by the host\'s own Node');
    eq(s.env, { SAMPLE_GREETING: 'Hi', SAMPLE_KEY: SECRET }, 'its env is exactly what the manifest names, with the settings in');
    assert(s.args.includes(storeReal) && storeReal.startsWith(`${join(FIX, 'hostdata-real')}${sep}`), 'its folder is given by its real path', s.args.slice(-4));
    assert(!JSON.stringify(s.args).includes(`${FIX}/hostdata/`), 'never by the link the host was told its own folder through');
    assert(!JSON.stringify(s.args).includes(SECRET), 'and no value is among its arguments');
    eq(setsTo(ALPHA).at(-1)?.pid, procOf(ALPHA).pid, 'sent to the process already running: no new session');
    assert(!controls().some((c) => c.subtype === 'mcp_toggle'), 'mcp_toggle is never sent');
    const t = toolOf(await say('fl-a', 'ada', 'USE addon-sample echo {"text":"there"}'));
    eq(t?.result?.content?.[0]?.text, 'Hi, there', 'its Claude Code starts the connector as handed and calls its tool', t);
    eq(t?.result?.structuredContent, { said: 'Hi, there' }, 'structured beside the text');
    // The other floor.
    eq(await say('fl-b', 'bo', 'hello'), 'OK hello', 'a desk on another floor takes a message');
    await sleep(800);
    eq(setsTo(BETA), [], 'and is never sent anything: the add-on is not on its floor');
    eq(controls().filter((c) => c.subtype === 'initialize'), [], 'nor is any desk asked to call back, with no add-on from the list');
  }

  console.log('\nnothing is sent twice');
  {
    const sent = setsTo(ALPHA).length;
    const checks = h.log.split('checked,').length;
    const at = mark();
    const s = await ask('sync', { addons: [row('sample', { settings: { greeting: 'Hi' } })] });
    eq(s.states, [{ id: 'sample', state: { code: 'ok' } }], 'a sync with nothing changed (a registration\'s) answers the same state');
    eq(await say('fl-a', 'ada', 'another turn'), 'OK another turn', 'and a turn later');
    await sleep(800);
    eq(setsTo(ALPHA).length, sent, 'the desk is not sent its servers again');
    eq(h.log.split('checked,').length, checks, 'the connector is not checked again: never because a sync came');
    eq(statesSince('sample', at), [], 'and no state is said that was already said');
  }

  console.log('\nfloors, off and on');
  {
    let n = setsTo(ALPHA).length;
    await ask('sync', { addons: [row('sample', { floors: ['fl-b'], settings: { greeting: 'Hi' } })] });
    assert(await until(() => setsTo(ALPHA).length > n), 'moved to another floor, the desk that had it is sent a new set');
    eq(lastSet(ALPHA), {}, 'an empty one');
    eq(Object.keys(await until(() => lastSet(BETA)) ?? {}), ['addon-sample'], 'and the desk on the floor it moved to is sent it');
    n = setsTo(ALPHA).length;
    const nb = setsTo(BETA).length;
    await ask('sync', { addons: [row('sample', { all_floors: true, floors: [], settings: { greeting: 'Hi' } })] });
    assert(await until(() => setsTo(ALPHA).length > n) && Object.keys(lastSet(ALPHA)).join() === 'addon-sample', 'on every floor: the first desk has it again', lastSet(ALPHA));
    await sleep(500);
    eq(setsTo(BETA).length, nb, 'and the desk that already had it is sent nothing');
    await ask('sync', { addons: [row('sample', { on: false, all_floors: true, floors: [], settings: { greeting: 'Hi' } })] });
    assert(await until(() => JSON.stringify(lastSet(ALPHA)) === '{}' && JSON.stringify(lastSet(BETA)) === '{}'), 'turned off, both are sent an empty set', [lastSet(ALPHA), lastSet(BETA)]);
    const off = await ask('call', { id: 'sample', tool: 'echo', arguments: { text: 'x' } });
    assert(off?.ok === false && off.error === 'off', 'and a view\'s call is answered `off`', off);
    n = setsTo(BETA).length;
    await ask('sync', { addons: [row('sample', { settings: { greeting: 'Hi' } })] });
    assert(await until(() => Object.keys(lastSet(ALPHA) ?? {}).join() === 'addon-sample'), 'turned on for one floor, its desk has it');
    await sleep(500);
    eq(setsTo(BETA).length, n, 'and a desk that has none is not sent an empty set again');
  }

  console.log('\nTry again, and a view\'s call');
  {
    const c = await ask('check', { id: 'sample' });
    eq([c?.ok, c?.op, c?.id, c?.state], [true, 'check', 'sample', { code: 'ok' }], 'check is answered with the state its check gave');
    const r = await ask('call', { id: 'sample', tool: 'echo', arguments: { text: 'view' } });
    eq([r?.ok, r?.op, r?.is_error, r?.content, r?.structured], [true, 'call', false, [{ type: 'text', text: 'Hi, view' }], { said: 'Hi, view' }], 'call is answered with the tool\'s content and structured, is_error false');
    const who = await ask('call', { id: 'sample', tool: 'whoami', arguments: {} });
    assert(who?.structured?.key_set === true && !JSON.stringify(who).includes(SECRET), 'the sample says a key is set and never the key', who);
    const no = await ask('call', { id: 'sample', tool: 'not_a_tool', arguments: {} });
    assert(no?.ok === false && no.error === 'fault', 'a tool its manifest does not name is a fault', no);
    const ghost = await ask('call', { id: 'nobody', tool: 'echo', arguments: {} });
    assert(ghost?.ok === false && ghost.error === 'off', 'an add-on this host does not have on is off', ghost);
    const what = await ask('polish', { id: 'sample' });
    assert(what?.ok === false && what.error === 'addon_op', 'an op this host does not know is answered so', what);
  }

  console.log('\nwhat its check tool says');
  {
    let at = mark();
    let n = setsTo(ALPHA).length;
    await saveSecret('sample', { key: 'bad' });
    eq(await stateAfter('sample', at, (s) => s.code !== 'checking'), { code: 'refused', field: 'key' }, 'refused, naming the setting');
    assert(await until(() => setsTo(ALPHA).length > n) && lastSet(ALPHA)['addon-sample'].env.SAMPLE_KEY === 'bad', 'a saved setting changes what the desk is handed', lastSet(ALPHA));
    at = mark();
    await saveSecret('sample', { key: 'down' });
    eq(await stateAfter('sample', at, (s) => s.code !== 'checking'), { code: 'unreachable', host: 'example.com' }, 'unreachable, naming the host');
    at = mark();
    await ask('forget', { id: 'sample', keys: ['key'] });
    eq(await stateAfter('sample', at, 'needs_setting'), { code: 'needs_setting', field: 'key' }, 'a forgotten required setting reads needs_setting');
    assert(!existsSync(SECRETS), 'its value is gone from the file');
    assert(await until(() => JSON.stringify(lastSet(ALPHA)) === '{}'), 'and its tools from the desk');
  }

  console.log('\nreplacing one');
  {
    // The board ends every add with its rows (one sync), and until then a replaced add-on is not looked at.
    const rowsSaid = () => ask('sync', { addons: [row('sample', { settings: { greeting: 'Hi' } })] });
    const from = mark();
    await saveSecret('sample', { key: SECRET });
    let a = await ask('add', fileAdd(SAMPLE, { keep: true }));
    eq([a?.ok, a?.same_source, a?.dropped], [true, true, []], 'by "Add again" on its own row: same_source, nothing dropped');
    eq(JSON.parse(readFileSync(SECRETS, 'utf8')), { sample: { key: SECRET } }, 'and its sensitive value is kept');
    await rowsSaid();
    // (its check over, so the next one asked for is a new one)
    eq(await stateAfter('sample', from, 'ok'), { code: 'ok' }, 'and it is checked once the board has said its rows');
    // Its folder deleted while the host runs, and "Try again" pressed.
    assert(await until(() => Object.keys(lastSet(ALPHA) ?? {}).includes('addon-sample')), '(a desk has its tools)', lastSet(ALPHA));
    rmSync(`${STORE}/sample`, { recursive: true, force: true });
    const lost = mark();
    let c = await ask('check', { id: 'sample' });
    eq(c?.state, { code: 'missing' }, 'its folder deleted while the host runs: the first check says missing, not that it does not answer');
    eq(await stateAfter('sample', lost, 'missing'), { code: 'missing' }, 'and the board is told so');
    assert(await until(() => JSON.stringify(lastSet(ALPHA)) === '{}'), 'and its tools leave the desk');
    a = await ask('add', fileAdd(SAMPLE, { keep: true }));
    eq([a?.ok, a?.same_source, a?.dropped, JSON.parse(readFileSync(SECRETS, 'utf8'))], [true, true, [], { sample: { key: SECRET } }], 'added again on that row: the same source, its value kept');
    await rowsSaid();
    // One file of it gone, then put back by hand.
    const conn = readFileSync(`${STORE}/sample/connector.js`);
    await until(async () => (await ask('check', { id: 'sample' }))?.state?.code === 'ok');
    rmSync(`${STORE}/sample/connector.js`);
    c = await ask('check', { id: 'sample' });
    writeFileSync(`${STORE}/sample/connector.js`, conn, { mode: 0o600 });
    const again = await ask('check', { id: 'sample' });
    eq([c?.state?.code, again?.state?.code], ['missing', 'ok'], 'its connector alone deleted reads missing too, and the file put back is found at the next press');
    const at = mark();
    a = await ask('add', fileAdd(SAMPLE, { keep: false }));
    eq([a?.ok, a?.same_source, a?.dropped], [true, false, ['key']], 'from another file that claims the id: not the same source, and the key is dropped');
    assert(!existsSync(SECRETS), 'the value given to the first program is forgotten before the second is copied in');
    await rowsSaid();
    eq(await stateAfter('sample', at, 'needs_setting'), { code: 'needs_setting', field: 'key' }, 'so it reads needs_setting');
  }

  /* ───────────── confinement, on the fixture that looks ───────────── */

  console.log('\nwhat a connector can see and do');
  const probeRow = (mode, more = {}) => row('probe', { all_floors: true, floors: [], settings: { site: 'svc.example.com', count: 3, flag: false, mode, ...more } });
  // On Windows also every name libuv would otherwise fill in from the host's or Claude Code's own environment, each empty.
  const WANT_ENV = sortedEnv({ ...(WIN ? Object.fromEntries(WINDOWS_EMPTIED.map((k) => [k, ''])) : {}), PROBE_KEY: SECRET, PROBE_URL: 'https://svc.example.com/api', PROBE_COUNT: '3', PROBE_FLAG: 'false' });
  {
    const a = await ask('add', fileAdd(folderFiles(`${FIXTURES}/probe`)));
    assert(a?.ok === true && a.view === null && a.icon === null, 'an add-on with a connector and no view or icon is added', a);
    let at = mark();
    let s = await ask('sync', { addons: [row('sample', { settings: { greeting: 'Hi' } }), probeRow('', { site: '' })] });
    eq(s.states.find((x) => x.id === 'probe').state, { code: 'needs_setting', field: 'key' }, 'two required settings empty: the first in the manifest\'s order');
    await saveSecret('probe', { key: SECRET });
    eq(await stateAfter('probe', at, (x) => x.field === 'site'), { code: 'needs_setting', field: 'site' }, 'then the next, a plain one');
    at = mark();
    await ask('sync', { addons: [row('sample', { settings: { greeting: 'Hi' } }), probeRow('')] });
    eq(await stateAfter('probe', at, (x) => x.code !== 'checking'), { code: 'ok' }, 'filled, it is checked and ok');
    const e = await ask('call', { id: 'probe', tool: 'env', arguments: {} });
    eq(ownEnv(e?.structured?.env), WANT_ENV, 'our own copy: its environment is exactly envOf\'s output and nothing inherited');
    assert(e?.structured?.env && !('HOME' in e.structured.env) && !e.structured.env.PATH && !('PERSON_SECRET' in e.structured.env) && (!WIN || e.structured.env.USERPROFILE), 'no HOME, no PATH, nothing of the person\'s (on Windows the folder os.homedir() answers, without which it throws)');
    assert(typeof e?.structured?.cwd === 'string' && !resolve(e.structured.cwd).startsWith(resolve(realpathSync(STORE))), 'it runs outside the store: on Windows a folder that is a program\'s cwd can be neither removed nor renamed', e?.structured?.cwd);
    eq(e.structured.argv, ['--permission', ...(await netFlagOf(process.execPath) ? NET_FLAGS : []), `--allow-fs-read=${realpathSync(`${STORE}/probe`)}`, '--disallow-code-generation-from-strings', ...guarded('').slice(0, 2)], 'started under Node\'s permission model, reading its own folder by its real path');
    const call = async (tool, args) => (await ask('call', { id: 'probe', tool, arguments: args }))?.structured?.outcome;
    eq(await call('read_file', { path: `${FIX}/outside.txt` }), 'ERR_ACCESS_DENIED', 'a file outside its folder is refused');
    eq(await call('read_file', { path: `${HOME}/.claude.json` }), 'ERR_ACCESS_DENIED', 'so is the person\'s Claude Code config');
    eq(await call('read_file', { path: `${realpathSync(`${STORE}/probe`)}/addon.json` }), 'done', 'its own folder reads');
    eq(await call('write_file', { path: `${realpathSync(`${STORE}/probe`)}/x.txt` }), 'ERR_ACCESS_DENIED', 'it writes nowhere, its own folder included');
    eq(await call('run', {}), 'ERR_ACCESS_DENIED', 'and runs no program');
    // The desk's copy: started by the stand-in as Claude Code starts one, with its own environment under the server's.
    await until(() => lastSet(ALPHA)?.['addon-probe']);
    const t = toolOf(await say('fl-a', 'ada', 'USE addon-probe env {}'));
    eq(ownEnv(t?.result?.structuredContent?.env), WANT_ENV, 'a desk\'s copy: exactly the same environment, though its Claude Code has the person\'s whole one', t?.result?.structuredContent?.env && Object.keys(t.result.structuredContent.env));
    eq(t?.result?.structuredContent?.argv, e.structured.argv, 'under the same flags');
    eq(toolOf(await say('fl-a', 'ada', `USE addon-probe read_file ${JSON.stringify({ path: `${FIX}/outside.txt` })}`))?.result?.structuredContent?.outcome, 'ERR_ACCESS_DENIED', 'and the same refusal of a file outside its folder');
    if (process.platform !== 'win32') eq([t?.result?.structuredContent?.pid === t?.pid, t?.ppid], [true, procOf(ALPHA).pid], 'it is its Claude Code\'s own child: the process it started became the connector');
  }

  console.log('\na connector that fails');
  {
    const modeTo = async (m) => { const at = mark(); await ask('sync', { addons: [row('sample', { settings: { greeting: 'Hi' } }), probeRow(m)] }); return stateAfter('probe', at, (x) => x.code !== 'checking', 25000); };
    let st = await modeTo('die');
    eq(st, { code: 'not_answering', said: 'the service refused token *** (401)' }, 'one that ends before it answers: not_answering, with its last line on stderr and its key blanked out of it');
    assert(!board.events.some((e) => e.type === 'addon-state' && JSON.stringify(e).includes(SECRET)), 'the key is in no state the host sent');
    assert(await until(() => lastSet(ALPHA) && !('addon-probe' in lastSet(ALPHA))), 'a connector that is not answering is taken from the desks', lastSet(ALPHA));
    eq(await modeTo('throw'), { code: 'not_answering', said: 'Error: could not sign in with ***' }, 'one that throws: the error\'s own line, not the stack or Node\'s version under it, and blanked');
    const t0 = Date.now();
    st = await modeTo('mute');
    eq(st, { code: 'not_answering' }, 'one that never answers: not_answering at the check\'s limit, with nothing said');
    assert(Date.now() - t0 < 12000, 'within its limit and the kill behind it', Date.now() - t0);
    const slow = await ask('call', { id: 'probe', tool: 'env', arguments: {} }, 15000);
    assert(slow?.ok === false && slow.error === 'timeout', 'a view\'s call to it is `timeout`', slow);
    // (the check a failed call starts is waited out: it has the check's own limit)
    assert(await until(() => childrenOf(h.pid).filter((c) => !c.command.includes(STAND_IN)).length === 0, 10000), 'and no connector of the host\'s own is left running', childrenOf(h.pid));
    eq(await modeTo('refuse'), { code: 'refused', field: 'site' }, 'refused names the setting its check names');
    eq(await modeTo('refuse-odd'), { code: 'refused' }, 'a field that is no setting of its manifest is dropped');
    eq(await modeTo('down'), { code: 'unreachable', host: 'status.example.com' }, 'unreachable names the host');
    eq(await modeTo('down-odd'), { code: 'unreachable' }, 'a host that is not shaped like a host name is dropped');
    eq(await modeTo('noisy'), { code: 'not_answering', said: 'cannot sign in with ***' }, 'a check that says nothing it should: not_answering, its last words blanked');
    eq(await modeTo(''), { code: 'ok' }, 'and ok again when it is');
    assert(await until(() => lastSet(ALPHA)?.['addon-probe']), 'which puts it back on the desks');
    const f = await ask('call', { id: 'probe', tool: 'fail', arguments: {} });
    assert(f?.ok === true && f.is_error === true, 'a tool that answers isError is said as is_error', f);
    assert(typeof f.message === 'string' && f.message.startsWith('the service refused token *** (401)') && f.message.length === 160, 'with its own words, its key blanked out and cut to 160', f.message);
    assert(!JSON.stringify(f).includes(SECRET), 'the key is nowhere in the answer, its content included', f);
    eq(f.state, { code: 'ok' }, 'and the state its check gave');
  }

  console.log('\ntools that differ, and files that are gone');
  {
    const a = await ask('add', fileAdd(folderFiles(`${FIXTURES}/differs`)));
    assert(a?.ok === true, 'a connector whose tools differ from its manifest is added like any other', a);
    const at = mark();
    const s = await ask('sync', { addons: [row('sample', { settings: { greeting: 'Hi' } }), probeRow(''), row('differs', { all_floors: true, floors: [] }), row('ghost', { all_floors: true, floors: [] })] });
    eq(s.states.find((x) => x.id === 'ghost').state, { code: 'missing' }, 'a row the board has and this computer has no files for reads missing');
    eq(await stateAfter('differs', at, (x) => x.code !== 'checking'), { code: 'not_answering', said: 'its tools differ from its manifest' }, 'its check finds the difference and says so');
    await say('fl-a', 'ada', 'a turn after');
    await sleep(600);
    assert(!controls().some((c) => c.subtype === 'mcp_set_servers' && 'addon-differs' in (c.servers ?? {})), 'and it is handed to no desk');
    const c = await ask('call', { id: 'differs', tool: 'echo', arguments: {} });
    assert(c?.ok === false && c.error === 'fault' && /tools differ/.test(c.message ?? ''), 'nor called for a view', c);
  }

  console.log('\na sync is the whole list');
  {
    // As the differs rows left it: sample (its key forgotten), probe on every floor with its key, differs.
    const sampleRow = row('sample', { settings: { greeting: 'Hi' } });
    eq(readdirSync(STORE).sort(), ['differs', 'probe', 'sample'], '(three add-ons\' files are here)');
    // A copy an add never finished, as a host killed in the middle of one leaves it.
    mkdirSync(`${STORE}/.sample.dead0000`);
    writeFileSync(`${STORE}/.sample.dead0000/connector.js`, '// half an add\n');
    // The board makes a row when an add's answer reaches it, so a sync made before then cannot name it.
    await ask('add', fileAdd(folderFiles(`${FIXTURES}/differs`)));
    const early = await ask('sync', { addons: [sampleRow, probeRow('')] }, 20000, { waited: 60_000 });
    eq(early?.states?.map((x) => x.id), ['sample', 'probe'], 'a sync made before an add finished does not name it');
    assert(existsSync(`${STORE}/differs/addon.json`), 'and does not take its files away');
    assert(!existsSync(`${STORE}/.sample.dead0000`), 'a copy an add never finished is cleared by any sync');
    await sleep(400);
    assert(Object.keys(lastSet(BETA) ?? {}).includes('addon-probe'), '(a desk has the probe\'s tools)', lastSet(BETA));
    const s = await ask('sync', { addons: [sampleRow] });
    eq(s?.states?.map((x) => x.id), ['sample'], 'a sync made after it that names one add-on');
    eq(readdirSync(STORE).sort(), ['sample'], 'takes the others\' files away: a row gone from the board is gone from this computer');
    assert(!existsSync(SECRETS), 'and their sensitive values');
    assert(await until(() => JSON.stringify(lastSet(ALPHA)) === '{}' && JSON.stringify(lastSet(BETA)) === '{}'), 'and their tools from every desk', [lastSet(ALPHA), lastSet(BETA)]);
    // Its folder deleted, and removed on the board while this computer was away: only the note says it was ever here.
    await ask('add', fileAdd(folderFiles(`${FIXTURES}/probe`)));
    await ask('sync', { addons: [sampleRow, probeRow('')] });
    await saveSecret('probe', { key: SECRET });
    assert(await until(() => existsSync(SECRETS) && /probe/.test(readFileSync(SECRETS, 'utf8'))), '(the probe is back, with a value saved)');
    rmSync(`${STORE}/probe`, { recursive: true, force: true });
    await sleep(400);   // past NEW_MS: a sync leaves alone what was added a moment before it
    await ask('sync', { addons: [sampleRow] });
    assert(!existsSync(SECRETS) && !/probe/.test(readFileSync(`${DATA}/addon-sources.json`, 'utf8')), 'an add-on whose folder was already gone, no longer on the board: its saved value is forgotten all the same');
    // Put back for the rows below.
    await ask('add', fileAdd(folderFiles(`${FIXTURES}/probe`)));
    const at = mark();
    await ask('sync', { addons: [sampleRow, probeRow('')] });
    await saveSecret('probe', { key: SECRET });
    eq(await stateAfter('probe', at, 'ok'), { code: 'ok' }, '(the probe added again)');
  }

  /* ───────────── a Claude Code that does not take mcp_set_servers ───────────── */

  console.log('\nthe fallback: a Claude Code with no mcp_set_servers');
  {
    await saveSecret('sample', { key: SECRET });
    await until(() => lastSet(ALPHA)?.['addon-sample']?.env?.SAMPLE_KEY === SECRET);
    writeFileSync(NO_SET, '');
    await until(() => lastSet(BETA)?.['addon-probe']);
    const was = procOf(ALPHA);
    const wasB = procOf(BETA);
    // Both desks' tools change, one desk idle and the other in the middle of
    // a turn. By floors alone, with nothing to check and nothing to take
    // away: the one hand-over this sync causes is all that looks at either
    // desk, so the idle one is ended by what finds the refusal or not at all.
    const turn = mark();
    const checks = h.log.split('checked,').length;
    const waiting = say('fl-b', 'bo', 'WAIT 4000', 30000);
    await until(() => board.events.slice(turn).some((e) => e.type === 'state' && e.agent === 'bo' && e.state === 'working'));
    await ask('sync', { addons: [row('sample', { all_floors: true, floors: [], settings: { greeting: 'Hi' } }), { ...probeRow(''), all_floors: false, floors: ['fl-b'] }] });
    assert(await until(() => /answered mcp_set_servers with "Unsupported control request subtype: mcp_set_servers"/.test(h.log)), 'answered `Unsupported control request subtype`, the host marks this Claude Code', h.log.split('\n').filter((l) => /mcp_set_servers/.test(l)));
    assert(alive(wasB.pid), 'a desk in the middle of a turn is not ended');
    assert(await until(() => !alive(was.pid), 15000), 'the idle desk it was found on is ended, for its next message to start it with them');
    eq(await waiting, 'OK WAIT 4000', 'the other desk\'s turn finishes');
    assert(await until(() => !alive(wasB.pid), 15000), 'and once idle, its Claude Code is ended too');
    assert(!board.events.some((e) => e.type === 'error' && (e.agent === 'ada' || e.agent === 'bo')), 'with no error said on either desk', board.events.filter((e) => e.type === 'error'));
    eq(h.log.split('checked,').length, checks, '(a change of floors checked nothing)');
    const t = toolOf(await say('fl-a', 'ada', 'USE addon-sample echo {"text":"again"}', 30000));
    const now = procOf(ALPHA);
    assert(now.pid !== was.pid && now.argv.includes('--resume') && now.argv[now.argv.indexOf('--resume') + 1] === was.id, 'the next message resumes the same conversation in a new process', now.argv);
    // Its add-ons' servers are in a file of the host's own, and the command
    // line has that file's path: anything on a command line is read by
    // every program that runs ps, and a server's env holds the settings.
    const cfg = now.argv[now.argv.indexOf('--mcp-config') + 1];
    const STARTS_DIR = join(FIX, 'hostdata', 'addon-starts');
    assert(now.argv.includes('--mcp-config') && dirname(cfg ?? '') === STARTS_DIR && now.files?.length === 1 && now.files[0].path === cfg, 'started with --mcp-config as the path of one file, in a folder of the host\'s own', now.argv);
    eq(Object.keys(now.defs ?? {}).sort().join(), 'addon-sample', 'which named the servers of the add-ons on its floor now');
    eq(now.defs?.['addon-sample']?.env, { SAMPLE_GREETING: 'Hi', SAMPLE_KEY: SECRET }, 'with its settings');
    assert(!now.argv.some((a) => a.includes(SECRET) || a.includes('SAMPLE_') || a.includes('mcpServers') || a.trim().startsWith('{')), 'the command line of that start holds no setting\'s value, and no server\'s definition', now.argv);
    if (process.platform !== 'win32') {
      const table = execFileSync('ps', ['-Awwo', 'pid=,args='], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
      const line = table.split('\n').find((l) => Number(l.trim().split(/\s+/)[0]) === now.pid) ?? '';
      assert(line.includes(cfg) && !table.includes(SECRET), 'and as ps has it: the path is there, and the value is on no program\'s command line on this computer', line.slice(0, 300));
      eq([now.files?.[0]?.mode?.toString(8), now.files?.[0]?.dir?.toString(8)], ['600', '700'], 'the file was the host\'s person\'s alone to read as that Claude Code started: 0600, in a 0700 folder');
    }
    eq(t?.result?.content?.[0]?.text, 'Hi, again', 'and its tool answers');
    await sleep(700);
    eq(controls().filter((c) => c.pid === now.pid && c.subtype === 'mcp_set_servers'), [], 'a process started that way is not sent the request again');
    assert(await until(() => !existsSync(cfg), 3000) && alive(now.pid), 'once that Claude Code has said init the file is gone, while it runs on', [existsSync(cfg), alive(now.pid)]);
    // One that ends before it says init: the other desk's next start, ended
    // by its first message as a kill would end it.
    const quiet = mark();
    board.push('chat', { text: 'LEAVE BEFORE INIT' }, { channel: 'fl-b', agent: 'bo' });
    const left = await until(() => { const p = procOf(BETA); return p && p.pid !== wasB.pid && !alive(p.pid) ? p : null; }, 15000);
    eq([left?.files?.length, posix(left?.files?.[0]?.mode?.toString(8)), Object.keys(left?.defs ?? {}).sort().join()], [1, posix('600'), 'addon-probe,addon-sample'], '(the fixture: the other desk\'s Claude Code started with a file too, and ended)', left);
    assert(!board.events.slice(quiet).some((e) => e.type === 'state' && e.agent === 'bo' && e.state === 'working'), '(having never said init)');
    assert(left?.files?.[0]?.path !== cfg && dirname(left?.files?.[0]?.path ?? '') === STARTS_DIR, 'each start has a file of its own');
    assert(!!left?.files?.[0]?.path && await until(() => !existsSync(left.files[0].path), 3000), 'a file whose Claude Code ended before init is gone as well');
    eq(existsSync(STARTS_DIR), false, 'and the folder goes with its last file');
    assert(!h.log.includes('addon-starts') && !h.log.includes(SECRET), 'neither the file nor anything in it was written to the host\'s log');
    eq(personsFiles(), homeBefore, 'by neither way was anything written in the person\'s home, Claude Code\'s own config or the desk\'s folder');
    rmSync(NO_SET);
  }

  /* ───────────── remove ───────────── */

  console.log('\nremoving');
  {
    let r = await ask('remove', { id: 'sample' });
    eq([r?.ok, r?.op], [true, 'remove'], 'remove is answered');
    assert(!existsSync(`${STORE}/sample`), 'its files are gone');
    eq(Object.keys(JSON.parse(readFileSync(SECRETS, 'utf8'))), ['probe'], 'and its sensitive values, the other add-on\'s kept');
    const s = await ask('sync', { addons: [probeRow('')] });
    eq(s.states.map((x) => x.id), ['probe'], 'the board\'s next sync no longer has it');
    for (const id of ['probe', 'differs']) r = await ask('remove', { id });
    eq(readdirSync(DATA).filter((n) => /addon/i.test(n)), [], 'with the last one removed, no folder and no file of add-ons is left');
    const f = await ask('forget', { id: 'sample' });
    eq(f?.ok, true, 'forget with no keys, of one that has none, is answered');
  }
  await stopHost(h);
  assert(await until(() => starts().every((s) => !alive(s.pid)), 5000), 'the host\'s stop ends its desks\' Claude Codes', starts().filter((s) => alive(s.pid)).map((s) => s.pid));
  assert(!JSON.stringify(h.log).includes(SECRET), 'no value was ever written to the host\'s log');

  /* ───────────── the list, on a real host ───────────── */

  console.log('\nfrom the public list, on a real host');
  {
    const LISTED = 'addon-host-list';
    const FETCHED = `${DATA}/addon-fetched`;
    // (echo is an everyday tool of its, so the desk below calls it with nobody asked)
    const v1 = packed('1.0.0', { over: { server: { ...JSON.parse(readFileSync(`${FIXTURES}/sample/addon.json`, 'utf8')).server, everyday: ['echo'] } } });
    const E1 = entryFor(v1.bytes);
    const json = (f) => { try { return JSON.parse(readFileSync(f, 'utf8')); } catch { return null; } };
    const listAdd = (v, version, more = {}) => ({ id: 'sample', manifest: v.manifest, keep: false, list: entryFor(v.bytes, version), ...more });
    LIST.files.set(archiveAt(), v1.bytes);
    eq(LIST.hits, [], 'through every row above, no host asked the list anything');
    // What a host killed in the middle of an add leaves.
    mkdirSync(`${FETCHED}/sample.dead0000`, { recursive: true, mode: 0o700 });
    const lh = startHost(LISTED);
    await registered(LISTED);
    eq([existsSync(FETCHED), /removed 1 add-on an earlier run was adding when it ended/.test(lh.log)], [false, true], 'what an earlier run was adding when it was killed is removed at the host\'s start, and said in its log');
    const a = await ask('add', { ...listAdd(v1, '1.0.0'), url: 'http://198.51.100.7/sample.tgz' });
    eq([a?.ok, typeof a?.view, a?.manifest?.version, LIST.hits.map((x) => x.url)], [true, 'string', '1.0.0', ['/add-ons/sample/sample-1.0.0.tgz']], 'one `list` add through the host\'s own work: fetched from its own base, once, and added');
    eq([json(`${STORE}/sample/source.json`), existsSync(FETCHED)], [{ list: 'sample', version: '1.0.0', sha256: E1.sha256 }, false], 'source.json as { list, version, sha256 }, the fetched folder gone');

    // The order the board has for one press: the files, the secrets, then the one sync.
    const checks = () => lh.log.split('checked,').length - 1;
    let at = mark();
    await saveSecret('sample', { key: SECRET });
    await sleep(300);
    eq([checks(), statesSince('sample', at)], [0, []], 'its secret saved before the board has said its row: nothing is checked and no state is said');
    await ask('sync', { addons: [row('sample', { settings: { greeting: 'Hi' } })] });
    eq(await stateAfter('sample', at, (s) => s.code !== 'checking'), { code: 'ok' }, 'the sync that ends the add checks it, with everything it was given');
    eq([checks(), statesSince('sample', at)], [1, ['checking', 'ok']], 'once, and it never read as one that needs a setting');
    eq(await say('fl-a', 'ada', 'hello list', 30000), 'OK hello list', '(a desk is up)');
    const mine = () => setsTo(ALPHA).filter((s) => s.pid === procOf(ALPHA).pid);
    assert(await until(() => Object.keys(mine().at(-1)?.servers ?? {}).join() === 'addon-sample'), '(and has its tools)', mine());

    // An update that is not what the list showed: refused, and the one that is there runs on.
    const sly = packed('1.1.0', { over: { sites: ['example.com', 'elsewhere.example.org'] } });
    LIST.files.set(archiveAt('sample', '1.1.0'), sly.bytes);
    const before = mine().length;
    at = mark();
    const no = await ask('add', { ...listAdd(sly, '1.1.0', { keep: true }), manifest: packed('1.1.0').manifest });
    eq([no?.ok, no?.error, no?.detail], [false, 'list_mismatch', 'Its addon.json is not the one that was shown (sites).'], 'an update whose archive names a site more than its entry: list_mismatch');
    const t = toolOf(await say('fl-a', 'ada', 'USE addon-sample echo {"text":"still"}'));
    eq([t?.result?.content?.[0]?.text, json(`${STORE}/sample/addon.json`)?.version, json(SECRETS), mine().length - before, statesSince('sample', at), existsSync(FETCHED)], ['Hi, still', '1.0.0', { sample: { key: SECRET } }, 0, [], false],
      'the version that is there still runs on its desk, its value kept, no desk sent anything, no state said, and nothing left of the other');

    // One that is, and needs one more setting: typed in the same press.
    const raw = JSON.parse(readFileSync(`${FIXTURES}/sample/addon.json`, 'utf8'));
    const good = packed('1.2.0', { over: { user_config: { ...raw.user_config, place: { type: 'string', title: 'Place', required: true } } } });
    LIST.files.set(archiveAt('sample', '1.2.0'), good.bytes);
    const n = checks();
    at = mark();
    const up = await ask('add', listAdd(good, '1.2.0', { keep: true }));
    eq([up?.ok, up?.same_source, up?.dropped], [true, true, []], 'an update that is what its entry says is added, its value kept');
    await saveSecret('sample', { key: `${SECRET}-2` });
    await sleep(300);
    eq([checks() - n, statesSince('sample', at)], [0, []], 'between its files and the board\'s sync it is not checked, and not said to need the setting that was typed with it');
    await ask('sync', { addons: [row('sample', { settings: { greeting: 'Hi', place: 'Here' } })] });
    eq(await stateAfter('sample', at, (s) => s.code !== 'checking'), { code: 'ok' }, 'the sync checks the new version');
    eq([checks() - n, statesSince('sample', at)], [1, ['checking', 'ok']], 'once, with everything');
    assert(await until(() => mine().at(-1)?.servers?.['addon-sample']?.env?.SAMPLE_KEY === `${SECRET}-2`), 'and its desk is handed it', mine().at(-1));

    console.log('\nthe everyday tools of one from the list');
    {
      // echo takes a second argument here, and asks when a call gives it; check is said to go by one it does not have.
      const connector = readFileSync(`${FIXTURES}/sample/connector.js`, 'utf8').replace("properties: { text: { type: 'string',", "properties: { loud: { type: 'boolean' }, text: { type: 'string',");
      const version = async (v, everyday, on = {}) => {
        const p = packed(v, { over: { server: { ...raw.server, everyday } }, file: { 'connector.js': connector } });
        LIST.files.set(archiveAt('sample', v), p.bytes);
        const from = mark();
        const out = await ask('add', listAdd(p, v, { keep: true }));
        await ask('sync', { addons: [row('sample', { settings: { greeting: 'Hi' }, ...on })] });
        await stateAfter('sample', from, 'ok');
        return { ...out, files: p.files.filter((f) => !/^(LICENSE|README)/.test(f.name)) };
      };
      const pid = procOf(ALPHA).pid;
      const word = async (tool, args = {}) => { const j = JSON.parse(await say('fl-a', 'ada', `CALLBACK mcp__addon-sample__${tool} ${JSON.stringify(args)}`) ?? 'null'); return j && (j.hookSpecificOutput?.permissionDecision ?? 'none'); };
      const asks = (from) => board.events.slice(from).filter((e) => e.type === 'ask' && !e.gone);
      const did = (text) => toolOf(text)?.result?.content?.[0]?.text ?? text;
      eq((await version('1.3.0', ['whoami', { tool: 'echo', unless: ['loud'] }, { tool: 'check', unless: ['nothing'] }])).ok, true, '(the fixture: a version that names its everyday tools)');
      await until(() => /its Claude Code was handed/.test(lh.log.slice(lh.log.lastIndexOf('checked, ok'))));
      const order = controls().filter((c) => c.pid === pid && ['initialize', 'mcp_set_servers'].includes(c.subtype)).map((c) => c.subtype);
      eq([order[0], order.filter((x) => x === 'initialize').length], ['initialize', 1], 'its desk\'s Claude Code was asked to call back before it had any of the tools, and once');
      let from = mark();
      eq([did(await say('fl-a', 'ada', 'USE addon-sample whoami {}')), did(await say('fl-a', 'ada', 'USE addon-sample echo {"text":"a"}')), asks(from).length], ['A key is set.', 'Hi, a', 0], 'an everyday tool runs with nobody asked, and again');
      // One call of the same tool, by its arguments: there at all counts.
      from = mark();
      const reply = say('fl-a', 'ada', 'USE addon-sample echo {"text":"b","loud":null}');
      const q = await until(() => asks(from)[0], 5000);
      eq([q?.kind, q?.tool, q?.options?.map((o) => o.text)], ['permission', 'mcp__addon-sample__echo', ['Yes', 'No']], 'a call of it that gives an argument named in `unless` asks', q);
      // The prompt stands while the add-on is turned off.
      await ask('sync', { addons: [row('sample', { on: false, settings: { greeting: 'Hi' } })] });
      await until(() => JSON.stringify(mine().at(-1)?.servers) === '{}', 5000);
      await sleep(300);
      eq(board.events.slice(from).filter((e) => e.type === 'ask' && e.gone), [], 'a prompt that stands is left standing when the add-on is turned off');
      board.push('permission', { request_id: q?.request_id, decision: 'allow' }, { channel: 'fl-a', agent: 'ada' });
      eq(await reply, 'NO SERVER addon-sample', 'and its answer reaches the call that waits on it');
      eq(await word('whoami'), 'ask', 'off, its everyday tool is not let through either');
      await ask('sync', { addons: [row('sample', { floors: ['fl-b'], settings: { greeting: 'Hi' } })] });
      eq(await word('whoami'), 'ask', 'nor on a floor that is not ticked');
      await ask('sync', { addons: [row('sample', { settings: { greeting: 'Hi' } })] });
      eq([await word('whoami'), await word('echo', { text: 'c' }), await word('echo', { loud: false })], ['allow', 'allow', 'ask'], 'on again, each call as before');
      eq([await word('check'), await word('gone_tool')], ['ask', 'ask'], 'a tool whose `unless` names no argument it takes always asks, as one that is not everyday does');
      await ask('check', { id: 'sample' });
      eq(lh.log.split('its tool check takes no argument named nothing').length - 1, 1, 'said in the log once, however often it is checked');
      await version('1.4.0', ['check']);
      eq([await word('whoami'), await word('check'), await word('echo', { text: 'd' })], ['ask', 'allow', 'ask'], 'updated with another list, that one is what counts');
      const same = await version('1.5.0', ['whoami']);
      eq(await word('whoami'), 'allow', '(and back)');
      // Its files replaced, and not checked yet: what the last ones' check found is not said of these.
      await ask('add', listAdd(packed('1.5.0', { over: { server: { ...raw.server, everyday: ['whoami'] } }, file: { 'connector.js': connector } }), '1.5.0', { keep: true }));
      eq(await word('whoami'), 'ask', 'its files replaced, no call runs unasked until they have been checked');
      // The same files, from a file.
      from = mark();
      eq((await ask('add', fileAdd(same.files))).ok, true, '(replaced by the same files as somebody\'s own)');
      eq(await word('whoami'), 'none', 'from a file, whatever its manifest names, there is no word on its tools: it asks as the desk\'s own mode has it');
      eq([procOf(ALPHA).pid, controls().filter((c) => c.pid === pid && c.subtype === 'initialize').length, asks(from).length], [pid, 1, 0], 'all of it in the one Claude Code, with nothing more asked of it');
    }
    await ask('remove', { id: 'sample' });
    eq(readdirSync(DATA).filter((x) => /addon/i.test(x)), [], 'removed, no folder and no file of add-ons is left');
    await stopHost(lh);
  }

  /* ───────────── the app's seams: a named folder, the parent's store ───────────── */

  console.log('\nunder a parent that keeps the sensitive settings');
  {
    const APP = 'addon-host-app';
    const keep = new Map([['sample/key', SECRET], ['probe/key', SECRET], ['probe/second', 'S2']]);
    let away = true;
    const asked = [];
    const from = board.registrations.length;
    // What a host killed between a fallback start and that Claude Code's
    // `init` leaves: the file it wrote for the start, named for its id.
    const tagOf = (id) => createHash('sha1').update(id).digest('hex').slice(0, 12);
    const LEFT = `${FIX}/hostdata-real/addon-starts`;
    mkdirSync(LEFT, { recursive: true, mode: 0o700 });
    const leftover = `${LEFT}/${tagOf(APP)}.${randomUUID()}.mcp.json`;
    const anothers = `${LEFT}/${tagOf('another-host')}.${randomUUID()}.mcp.json`;
    for (const f of [leftover, anothers]) writeFileSync(f, JSON.stringify({ mcpServers: { 'addon-sample': { command: 'node', args: [], env: { SAMPLE_KEY: 'k-LEFT-OVER' } } } }), { mode: 0o600 });
    const app = startHost(APP, { ORCH_ADDONS_DIR: `${FIX}/app-addons`, ORCH_ADDON_SECRETS: 'parent', ORCH_ADDON_NODE: process.execPath, ORCH_HOST_HEARTBEAT_MS: '1500' }, { ipc: true });
    app.on('message', (m) => {
      if (m?.type !== 'addon-secret') return;
      asked.push(m);
      const k = `${m.addon}/${m.key}`;
      if (m.op === 'get') app.send({ type: 'addon-secret', id: m.id, ok: true, value: away ? null : keep.get(k) ?? null, ...(away ? { unreadable: true } : {}) });
      else if (m.op === 'set') { keep.set(k, m.value); app.send({ type: 'addon-secret', id: m.id, ok: true }); } else {
        for (const key of [...keep.keys()]) if (m.key ? key === k : key.startsWith(`${m.addon}/`)) keep.delete(key);
        app.send({ type: 'addon-secret', id: m.id, ok: true });
      }
    });
    eq((await registered(APP, from))?.addons, 1, 'a host given a folder, a Node and a parent to ask says `addons: 1`');
    assert(!existsSync(`${FIX}/app-addons`), 'and has not made the folder yet');
    eq([existsSync(leftover), existsSync(anothers)], [false, true], 'a file an earlier run of this host left of a fallback start is removed as the host starts, and another host\'s in that folder is left to it');
    rmSync(LEFT, { recursive: true, force: true });
    // The other desk's Claude Code is up before anything is added, by an
    // Open and no message, and is written nothing in what follows.
    const upFrom = starts().length;
    board.push('open', {}, { channel: 'fl-b', agent: 'bo' });
    const opened = await until(() => starts().slice(upFrom).find((x) => sameDir(x.cwd, BETA) && alive(x.pid)) ?? null);
    assert(!!opened, '(the fixture: a desk opened on a host with no add-on has its Claude Code running)');
    // The add-on is new to this host, so what the store holds for the id is not its to keep.
    away = false;
    await ask('add', fileAdd(folderFiles(`${FIXTURES}/sample`)));
    await ask('add', fileAdd(folderFiles(`${FIXTURES}/probe`)));
    assert(existsSync(`${FIX}/app-addons/sample/addon.json`), 'its files go in the folder it was told');
    assert(asked.some((m) => m.op === 'delete' && m.addon === 'sample' && !('key' in m)), 'a first add forgets whatever the store held under that id', asked.filter((m) => m.op === 'delete'));
    assert(!existsSync(`${FIX}/hostdata-real/addon-secrets.json`), 'and no file of sensitive values is made');
    keep.set('sample/key', SECRET); keep.set('probe/key', SECRET); keep.set('probe/second', 'S2');
    away = true;
    let at = mark();
    const s = await ask('sync', { addons: [row('sample', { all_floors: true, floors: [] }), row('probe', { all_floors: true, floors: [], settings: { site: 'svc.example.com' } })] }, 30000);
    eq(s?.states, [{ id: 'sample', state: { code: 'secret_waiting', field: 'key' } }, { id: 'probe', state: { code: 'secret_waiting' } }], 'a store that cannot be read just now: secret_waiting, naming the setting when it is one and none when it is more');
    assert(!app.log.includes('checked,'), 'no connector is started meanwhile');
    away = false;
    eq(await stateAfter('sample', at, (x) => x.code !== 'checking' && x.code !== 'secret_waiting', 30000), { code: 'ok' }, 'when it reads again the add-on comes back by itself, at the host\'s next registration');
    eq(await stateAfter('probe', at, (x) => x.code !== 'checking' && x.code !== 'secret_waiting', 30000), { code: 'ok' }, 'both of them');
    eq(board.secretAsks.filter((a) => a.host_id === APP), [], 'and nothing was asked of the board or the person for it');
    const early = await until(() => { const c = controls().filter((x) => x.pid === opened?.pid && x.subtype === 'mcp_set_servers'); return Object.keys(c.at(-1)?.servers ?? {}).length === 2 ? c : null; }, 5000);
    eq([Object.keys(early?.at(-1)?.servers ?? {}).sort(), early?.every((c) => c.msgs === 0), alive(opened?.pid)], [['addon-probe', 'addon-sample'], true, true],
      'the desk that was up before they were added is handed their tools as their checks say ok, before it has been written a message');
    // A desk started with an add-on already on: this host has started neither desk yet.
    const was = starts().length;
    const first = toolOf(await say('fl-a', 'ada', 'USE addon-sample echo {"text":"first"}', 30000));
    const born = starts().slice(was).find((x) => sameDir(x.cwd, ALPHA));
    eq(first?.result?.content?.[0]?.text, 'Hello, first', 'a desk started while an add-on is on has its tool in its first turn', first);
    const sent = controls().filter((c) => c.pid === born?.pid && c.subtype === 'mcp_set_servers');
    eq([sent.length, sent[0]?.msgs, Object.keys(sent[0]?.servers ?? {})], [1, 0, ['addon-probe', 'addon-sample']], 'handed over once, before its first message was written');
    assert(!born.argv.includes('--mcp-config'), 'and not on its command line', born?.argv);
    at = mark();
    const r = await saveSecret('sample', { key: 'bad' });
    eq([r?.ok, r?.set, keep.get('sample/key')], [true, ['key'], 'bad'], 'a value saved goes to the parent');
    eq(await stateAfter('sample', at, (x) => x.code !== 'checking'), { code: 'refused', field: 'key' }, 'and is what its connector is checked with');
    const n = asked.length;
    await ask('remove', { id: 'sample' });
    assert(asked.slice(n).some((m) => m.op === 'delete' && m.addon === 'sample' && !('key' in m)) && !keep.has('sample/key'), 'remove forgets every key of it there', asked.slice(n));
    assert(existsSync(`${FIX}/app-addons`), 'a folder the app named is left to the app');
    assert(asked.every((m) => typeof m.id === 'string' && /^[a-z][a-z0-9-]{0,23}$/.test(m.addon) && (m.key === undefined || /^[A-Za-z0-9_-]{1,64}$/.test(m.key))), 'every request carried an id, and names the app takes');
    await stopHost(app);
    assert(!app.log.includes('k-LEFT-OVER'), 'and nothing in a swept file was written to the log');
  }

  /* ───────────── signing in to a service ───────────── */

  console.log('\nan add-on whose tools are a service\'s own: added, and not signed in');
  {
    const S = await remoteService();
    const R = remoteRig('remote-a', S);
    const v1 = remoteFiles(S);
    const no = new Addons(R.shim, { env: { ORCH_OPEN_URL: `file:${R.opened}` }, dataDir: `${FIX}/remote-strict` });
    const strict = await R.did('add', fileAdd(v1), no);
    eq([strict?.error, /^server\.url is not an https address\./.test(strict?.detail ?? '')], ['addon_invalid', true], 'an address on 127.0.0.1 is taken only where the host\'s own environment lets the stand-ins in');
    const a = await R.did('add', fileAdd(v1));
    eq([a?.ok, a?.manifest?.server, a?.sizes], [true, { type: 'remote', url: S.url, scopes: ['read', 'offline'], tools: ['searchIssues', 'get-issue', 'not-there'] }, { connector: null, view: null, icon: null }], 'it is added as any other, with no connector');
    const s = await R.did('sync', { addons: [row('desk-svc')] });
    eq(s?.states, [{ id: 'desk-svc', state: { code: 'needs_sign_in', signed_in: false } }], 'its state is needs_sign_in, and says that it is not signed in');
    await sleep(100);
    eq([S.hits.length, R.lastSet(), R.ad.theDoor], [0, null, null], 'the service is asked nothing, no desk is handed anything, and nothing listens');
    eq((await R.did('check', { id: 'desk-svc' }))?.state, { code: 'needs_sign_in', signed_in: false }, 'Try again says the same, with nothing asked');
    const c = await R.did('call', { id: 'desk-svc', tool: 'searchIssues', arguments: {} });
    eq([c?.ok, c?.error, c?.message, S.hits.length], [false, 'fault', 'It is not running (needs_sign_in).', 0], 'and a view\'s call is a fault that names it');

    console.log('\nSign in, from the press to a desk\'s tool');
    eq([(await R.did('signin', { id: 'nobody' }))?.error, (await R.did('signin', {}))?.error], ['addon_none', 'addon_none'], 'an add-on that is not here has none');
    let at = R.evs.length;
    const p = await R.did('signin', { id: 'desk-svc' });
    eq([Object.keys(p ?? {}).sort(), p?.ok, p?.open, p?.id], [['id', 'ok', 'op', 'open', 'req', 'type'], true, true, 'desk-svc'], 'signin is answered { ok: true, open: true } once the page is opening, and with nothing else in it');
    await R.state((x) => x.code === 'signing_in');
    eq(R.since(at).map((e) => e.type), ['addon', 'addon-state'], 'the answer first, and then its state');
    eq(R.last(), { code: 'signing_in', signed_in: false }, 'which is signing_in');
    const [page] = R.pages();
    eq([new URL(page).origin + new URL(page).pathname, S.at('register')], [`${S.base}/authorize`, 1], 'what was opened is the service\'s own page');
    await R.did('signin', { id: 'desk-svc' });
    eq([R.pages(), S.at('register'), R.last().code], [[page, page], 1, 'signing_in'], 'pressed again, the same page is opened again');
    at = R.evs.length;
    const tab = await S.person(page);
    eq([tab.status, /<h1>Signed in to Desk service<\/h1>/.test(tab.text)], [200, true], 'accepted, the browser\'s tab says so');
    await R.state((x) => x.code === 'ok');
    eq(R.states(at), [{ code: 'checking', signed_in: true }, { code: 'ok', signed_in: true }], 'it is checked, once, and is ok');
    const kept = R.secrets()['desk-svc'];
    eq([Object.keys(kept ?? {}), posix(mode(R.secretsFile)), JSON.parse(kept?._sign_in ?? '{}').refresh_token === S.refresh], [['_sign_in'], posix('600'), true], 'the sign-in is kept where every sensitive setting is, and in no other key');
    const set = await until(() => R.lastSet(), 5000);
    const srv = set?.['addon-desk-svc'] ?? {};
    eq([Object.keys(set ?? {}), Object.keys(srv), srv.type, /^http:\/\/127\.0\.0\.1:\d+\/desk-svc$/.test(srv.url), /^Bearer [\w-]{43}$/.test(srv.headers?.Authorization ?? '')], [['addon-desk-svc'], ['type', 'url', 'headers'], 'http', true, true], 'the desk on its floor is handed an address on 127.0.0.1 and a word for it');
    assert(![...S.made].some((t) => JSON.stringify([R.sent, R.evs]).includes(t)), 'and no desk or event has anything of the sign-in');
    eq((await desk(srv, 'tools/list'))?.result?.tools?.map((t) => t.name), ['searchIssues', 'get-issue'], 'through it a desk finds the tools the manifest names, of those the service has');
    eq((await desk(srv, 'tools/call', { name: 'searchIssues', arguments: { q: 'x' } }))?.result?.content?.[0]?.text, 'did searchIssues {"q":"x"}', 'and one of them answers');

    console.log('\na view\'s call to a service');
    let lists = S.at('tools/list');
    const v = await R.did('call', { id: 'desk-svc', tool: 'get-issue', arguments: { n: 1 } });
    eq([v?.ok, v?.is_error, v?.content, v?.structured], [true, false, [{ type: 'text', text: 'did get-issue {"n":1}' }], { did: 'get-issue' }], 'is answered as a connector\'s is');
    eq(S.at('tools/list'), lists, 'and the service is not asked for its list first');
    const calls = S.at('tools/call');
    eq([(await R.did('call', { id: 'desk-svc', tool: 'delete-all', arguments: {} }))?.message, S.at('tools/call')], ['It has no tool of that name.', calls], 'a tool the service has and the manifest does not name is refused here');
    const failed = await R.did('call', { id: 'desk-svc', tool: 'get-issue', arguments: { fail: true } });
    eq([failed?.is_error, failed?.message, failed?.state], [true, `no: ${BLANK_WORD}`, { code: 'ok', signed_in: true }], 'a tool that says it failed: its words with the token taken out, and the state beside them');

    console.log('\nsigning in again while it works');
    const n = R.sent.length;
    at = R.evs.length;
    let old = S.refresh;
    await R.did('signin', { id: 'desk-svc' });
    await sleep(50);
    eq([R.states(at), R.last()], [[], { code: 'ok', signed_in: true }], 'its state does not change while the page waits');
    eq((await desk(srv, 'tools/call', { name: 'searchIssues', arguments: {} }))?.result?.isError ?? false, false, 'and its tools go on working');
    await S.person(R.pages().at(-1), 'no');
    await sleep(100);
    eq([R.states(at), S.refresh === old, S.revoked], [[], true, []], 'a no leaves everything as it was, and says nothing');
    await R.did('signin', { id: 'desk-svc' });
    await S.person(R.pages().at(-1));
    await R.state((x) => x.code === 'ok', at);
    eq([await until(() => S.revoked.length, 3000), S.revoked[0] === old, S.refresh !== old], [1, true, true], 'accepted, the new one is in use and the old one is taken back at the service');
    await sleep(100);
    eq(R.sent.length, n, 'and the desk, which has the same way in, is sent nothing');

    console.log('\na sign-in the service has ended');
    // (the token in memory and the refresh token both: the next request finds out)
    at = R.evs.length;
    S.end();
    const words = await desk(srv, 'tools/call', { name: 'searchIssues', arguments: {} });
    eq([words?.result?.isError, words?.result?.content?.[0]?.text], [true, 'Desk service is signed out. A person has to sign in again in Settings, Add-ons.'], 'a desk\'s tool says so in words');
    eq(await R.state((x) => x.code === 'needs_sign_in', at), { code: 'needs_sign_in', signed_in: false }, 'its row says so at once, with nobody having pressed Try again');
    await R.did('sync', { addons: [row('desk-svc')] });
    await sleep(100);
    eq([R.sent.length, R.secrets()['desk-svc']], [n, undefined], 'the desk keeps the tools, which say why they cannot be used, and nothing of the sign-in is kept');
    const later = R.desk('later');
    await R.ad.deskStarted(later, later.proc);
    eq((await desk(later.proc.set?.['addon-desk-svc'], 'tools/list'))?.result?.tools?.length, 2, 'and so does a desk started meanwhile');
    await R.did('signin', { id: 'desk-svc' });
    await S.person(R.pages().at(-1));
    await R.state((x) => x.code === 'ok', at);
    eq([(await desk(srv, 'tools/call', { name: 'searchIssues', arguments: {} }))?.result?.isError ?? false, R.sent.length], [false, n], 'signed in again, the same tools work on the same desk, which was sent nothing');

    console.log('\na service that takes none of its own tokens, and one that lists other tools');
    S.on.refuse = true;
    eq((await R.did('check', { id: 'desk-svc' }))?.state, { code: 'needs_sign_in', signed_in: false }, 'a new token refused as the old one was: needs_sign_in, whatever is kept');
    at = R.evs.length;
    await R.did('signin', { id: 'desk-svc' });
    eq(await R.state((x) => x.code === 'signing_in', at, 3000), { code: 'signing_in', signed_in: false }, 'and pressed, its row does say that somebody is signing in');
    S.on.refuse = false;
    await S.person(R.pages().at(-1));
    eq(await R.state((x) => x.code === 'ok', at), { code: 'ok', signed_in: true }, 'until it is ok');
    S.on.tools = ['other'];
    eq((await R.did('check', { id: 'desk-svc' }))?.state, { code: 'not_answering', said: 'its tools differ from its manifest', signed_in: true }, 'with none of the named tools there: its tools differ');
    eq(Object.keys(await until(() => R.sent.length > n && R.lastSet(), 3000) || { none: 1 }), [], 'and the desk no longer has it');
    S.on.tools = ['get-issue', 'other'];
    eq((await R.did('check', { id: 'desk-svc' }))?.state?.code, 'ok', 'one of them is enough');
    S.on.tools = null;
    await until(() => R.lastSet()?.['addon-desk-svc'], 3000);
    S.on.forbids = true;
    eq((await R.did('check', { id: 'desk-svc' }))?.state, { code: 'not_answering', said: '127.0.0.1 answered 403', signed_in: true }, 'one that refuses the requests themselves: what it answered');
    S.on.forbids = false;
    await R.did('check', { id: 'desk-svc' });
    await until(() => R.lastSet()?.['addon-desk-svc'], 3000);

    console.log('\na service that cannot be reached');
    const m = R.sent.length;
    S.on.away = true;
    eq((await R.did('check', { id: 'desk-svc' }))?.state, { code: 'unreachable', host: '127.0.0.1', signed_in: true }, 'unreachable, naming the host, and still signed in');
    await R.settled();
    eq(R.sent.length, m, 'the desks keep its tools');
    const next = await R.again();
    at = next.evs.length;
    await next.did('sync', { addons: [row('desk-svc')] });
    eq((await next.state((x) => x.code === 'unreachable', at))?.signed_in, true, 'a host that starts then finds the same');
    await next.settled();
    eq(next.lastSet(), null, 'and hands it to no desk: a Claude Code given no tools when it connects keeps it at none');
    let checks = S.hits.length;
    next.ad.beat();
    await sleep(60);
    eq(S.hits.length, checks, 'a beat right after asks nothing');
    await sleep(500);
    at = next.evs.length;
    next.ad.beat();
    await until(() => S.hits.length > checks, 3000);
    await next.settled();
    eq([S.hits.length > checks, next.states(at)], [true, []], 'one a while later asks the service again, and with it still away the row does not move');
    const first = next.ad.again.get('desk-svc')?.wait;
    // The board says its rows while such a check runs: what is told it then is what it had.
    next.ad.again.get('desk-svc').at = 0;
    S.on.slow = 500;
    next.ad.beat();
    const midway = await next.did('sync', { addons: [row('desk-svc')] });
    eq([next.ad.checking.size, midway?.states?.[0]?.state?.code], [1, 'unreachable'], 'nor is a check nobody asked for said of it while it runs');
    S.on.slow = 0;
    await next.settled();
    next.ad.again.set('desk-svc', { at: Date.now() + 800, wait: 800 });
    S.on.away = false;
    checks = S.hits.length;
    next.ad.beat();
    await sleep(100);
    eq([first, S.hits.length], [800, checks], 'the wait is twice as long each time');
    await sleep(800);
    next.ad.beat();
    eq(await next.state((x) => x.code === 'ok', at), { code: 'ok', signed_in: true }, 'there again, it comes back by itself');
    eq([next.states(at).map((x) => x.code), next.ad.again.size], [['ok'], 0], 'with no `checking` for a check nobody asked for');
    assert(await until(() => next.lastSet()?.['addon-desk-svc'], 3000), 'and then the desk is handed it');
    S.on.away = true;
    at = next.evs.length;
    const cut = await desk(next.lastSet()['addon-desk-svc'], 'tools/call', { name: 'searchIssues', arguments: {} });
    eq([cut?.result?.isError, await next.state((x) => x.code === 'unreachable', at, 3000), next.ad.again.size], [true, { code: 'unreachable', host: '127.0.0.1', signed_in: true }, 1], 'found out by a desk, its row says it, and it is asked again the same way');
    // Off and on while it is away: it is still asked again.
    await next.did('sync', { addons: [row('desk-svc', { on: false })] });
    await until(() => next.lastSet() && !next.lastSet()['addon-desk-svc'], 3000);
    await next.did('sync', { addons: [row('desk-svc')] });
    S.on.away = false;
    await sleep(500);
    next.ad.beat();
    assert(await until(() => next.lastSet()?.['addon-desk-svc'], 5000), 'turned off and on while it was away, the desk is handed it once it is there again');
    await next.close();
    await S.close(); await R.close();
  }

  console.log('\nOff, Remove, and another version of it');
  {
    const S = await remoteService();
    const R = remoteRig('remote-b', S);
    const v1 = remoteFiles(S);
    const signIn = async () => { const at = R.evs.length; await R.did('signin', { id: 'desk-svc' }); await S.person(R.pages().at(-1)); return R.state((x) => x.code === 'ok', at); };
    await R.did('add', fileAdd(v1));
    await R.did('sync', { addons: [row('desk-svc', { on: false })] });
    eq((await R.did('signin', { id: 'desk-svc' }))?.error, 'off', 'one that is off is not signed in to');
    await R.did('sync', { addons: [row('desk-svc')] });
    await R.did('signin', { id: 'desk-svc' });
    await R.did('sync', { addons: [row('desk-svc', { on: false })] });
    const late = await S.person(R.pages().at(-1));
    eq([/<h1>Not signed in<\/h1>/.test(late.text), R.secrets()], [true, {}], 'Off ends a sign-in that stands: a yes after it is not taken');
    eq((await R.did('sync', { addons: [row('desk-svc')] }))?.states?.[0]?.state, { code: 'needs_sign_in', signed_in: false }, 'and on again it says needs_sign_in, with nothing said to have gone wrong');
    await signIn();
    const door = new URL((await until(() => R.lastSet()?.['addon-desk-svc'], 3000)).url);
    const kept = R.secrets();
    await R.did('sync', { addons: [row('desk-svc', { on: false })] });
    eq([await reachable(door.port), await until(() => Object.keys(R.lastSet()).length === 0, 3000), R.secrets(), S.revoked], [false, true, kept, []], 'turned off, the door is shut and the desk has it no more; the sign-in is kept');
    let at = R.evs.length;
    const pages = R.pages().length;
    await R.did('sync', { addons: [row('desk-svc')] });
    await until(() => R.lastSet()?.['addon-desk-svc'], 3000);
    eq([R.last(), R.pages().length], [{ code: 'ok', signed_in: true }, pages], 'and on again it works with no sign-in');

    // Another version, by the rule every sensitive setting is under.
    const again = async (files, keep) => { const x = await R.did('add', fileAdd(files, { keep })); await R.did('sync', { addons: [row('desk-svc')] }); return x; };
    let token = S.refresh;
    const v2 = await again(remoteFiles(S, { version: '1.1.0' }), true);
    await until(() => R.lastSet()?.['addon-desk-svc'], 3000);
    eq([v2?.same_source, v2?.dropped, R.last().signed_in, S.revoked], [true, [], true, []], 'a new version from the same source keeps the sign-in');
    await again(remoteFiles(S, { version: '1.1.1', server: { scopes: ['read'] } }), true);
    eq([R.last().signed_in, S.revoked], [true, []], 'so does one that asks for less');
    token = S.refresh;
    await again(remoteFiles(S, { version: '1.1.2', server: { scopes: ['read', 'write'] } }), true);
    eq([await until(() => S.revoked.includes(token), 3000), R.secrets(), R.last()], [true, {}, { code: 'needs_sign_in', signed_in: false }], 'one that asks for a scope the last did not has to be signed in to: what was kept is forgotten here and taken back at the service');
    await signIn();
    token = S.refresh;
    rmSync(`${R.dir}/addons/desk-svc`, { recursive: true });
    R.ad.look('desk-svc');
    await again(v1, true);
    eq([await until(() => S.revoked.includes(token), 3000), R.last().code], [true, 'needs_sign_in'], 'and one whose last version is not here to compare');
    await signIn();
    await R.did('signin', { id: 'desk-svc' });
    const open = R.pages().at(-1);
    await again(remoteFiles(S, { version: '1.2.0' }), true);
    eq(/Not signed in/.test((await S.person(open)).text), true, 'a page that waits was for the version before it, and is ended');
    token = S.refresh;
    const T2 = await remoteService();
    const moved = await again(remoteFiles(T2, { version: '1.3.0' }), true);
    eq([moved?.ok, moved?.dropped, await until(() => S.revoked.includes(token), 3000), R.secrets(), R.last(), T2.hits], [true, [], true, {}, { code: 'needs_sign_in', signed_in: false }, []], 'one at another address is not signed in with it: it is forgotten here and taken back at the service, and the new address is sent nothing');
    await T2.close();
    await again(v1, true); await signIn();
    token = S.refresh;
    await again(v1, false);
    eq([await until(() => S.revoked.includes(token), 3000), R.secrets(), R.last().code], [true, {}, 'needs_sign_in'], 'nor one the board does not say is from the same source');
    await signIn();
    token = S.refresh;
    const program = JSON.stringify({ ...JSON.parse(readFileSync(`${FIXTURES}/sample/addon.json`, 'utf8')), id: 'desk-svc' });
    await again(folderFiles(`${FIXTURES}/sample`).map((f) => (f.name === 'addon.json' ? { ...f, data: Buffer.from(program) } : f)), true);
    eq([await until(() => S.revoked.includes(token), 3000), R.secrets(), R.last()], [true, {}, { code: 'needs_setting', field: 'key' }], 'and a program in its place gets nothing of it');

    // Every value forgotten, and Remove, whose service does not answer.
    await again(v1, true); await signIn();
    token = S.refresh;
    at = R.evs.length;
    eq([(await R.did('forget', { id: 'desk-svc' }))?.ok, await R.state((x) => x.code === 'needs_sign_in', at, 3000), await until(() => S.revoked.includes(token), 3000)], [true, { code: 'needs_sign_in', signed_in: false }, true], 'its saved values forgotten: signed out, and taken back at the service');
    await signIn();
    token = S.refresh;
    S.on.revokeSilent = true;
    const t0 = Date.now();
    await R.did('signin', { id: 'desk-svc' });
    const gone = await R.did('remove', { id: 'desk-svc' });
    eq([gone?.ok, Date.now() - t0 < 3000, await until(() => S.asked.includes(token), 3000), R.secrets(), existsSync(`${R.dir}/addons`)], [true, true, true, {}, false], 'removed: taken back at the service, whose silence holds nothing, and nothing is left');
    eq([/Not signed in/.test((await S.person(R.pages().at(-1))).text), await until(() => !R.ad.theDoor.port, 3000), R.ad.signInError.size], [true, true, 0], 'the page that waited says so, and nothing listens');
    S.on.revokeSilent = false;
    await R.did('add', fileAdd(v1)); await R.did('sync', { addons: [row('desk-svc')] }); await signIn();
    token = S.refresh;
    rmSync(`${R.dir}/addons/desk-svc`, { recursive: true });
    R.ad.look('desk-svc');
    await R.did('remove', { id: 'desk-svc' });
    eq([await until(() => S.revoked.includes(token), 3000), R.secrets()], [true, {}], 'one whose files somebody deleted is signed out by Remove all the same');
    await S.close(); await R.close();
  }

  console.log('\na sign-in that does not come about');
  {
    const S = await remoteService();
    const R = remoteRig('remote-c', S);
    await R.did('add', fileAdd(remoteFiles(S)));
    await R.did('sync', { addons: [row('desk-svc')] });
    const press = async () => { const at = R.evs.length; const x = await R.did('signin', { id: 'desk-svc' }); await R.settled(); return [x?.ok, x?.error, x?.host, R.states(at).at(-1)]; };
    const out = (more) => ({ code: 'needs_sign_in', signed_in: false, ...more });
    S.on.noRegister = true;
    eq(await press(), [false, 'sign_in_unsupported', '127.0.0.1', out({ signin_error: { code: 'sign_in_unsupported', host: '127.0.0.1' } })], 'a service that lets no program register: the answer and the row name it');
    eq((await R.did('sync', { addons: [row('desk-svc')] }))?.states?.[0]?.state?.signin_error?.code, 'sign_in_unsupported', 'and it stands on the row, for a board that starts again');
    S.on.noRegister = false;
    S.on.elsewhere = `http://localhost:${S.port}/authorize`;
    eq(await press(), [false, 'site_not_named', 'localhost', out({ signin_error: { code: 'site_not_named', host: 'localhost' } })], 'a page at a site the add-on does not name');
    S.on.elsewhere = null;
    S.on.away = true;
    eq((await press())[3], out({ signin_error: { code: 'unreachable', host: '127.0.0.1' } }), 'a service that is away');
    S.on.away = false;
    const how = R.env.ORCH_OPEN_URL;
    R.env.ORCH_OPEN_URL = 'nothing';
    eq((await press())[3], out({ signin_error: { code: 'no_browser' } }), 'no browser that could be opened');
    R.env.ORCH_OPEN_URL = how;
    eq((await press())[3], { code: 'signing_in', signed_in: false }, 'the next press takes the last one\'s word away');
    S.on.noToken = true;
    let at = R.evs.length;
    await S.person(R.pages().at(-1));
    eq(await R.state((x) => x.code === 'needs_sign_in', at, 3000), out({ signin_error: { code: 'failed' } }), 'accepted, and no token given for it: failed, which only a state can say');
    S.on.noToken = false;
    await press();
    at = R.evs.length;
    await S.person(R.pages().at(-1), 'no');
    eq(await R.state((x) => x.code === 'needs_sign_in', at, 3000), out(), 'a no at the service is no error: only needs_sign_in');
    await S.close(); await R.close();
  }

  console.log('\na sign-in and a store that is away');
  {
    const S = await remoteService();
    const R = remoteRig('remote-d', S);
    await R.did('add', fileAdd(remoteFiles(S)));
    await R.did('sync', { addons: [row('desk-svc')] });
    await R.did('signin', { id: 'desk-svc' }); await S.person(R.pages().at(-1)); await R.state((x) => x.code === 'ok');
    const good = readFileSync(R.secretsFile, 'utf8');
    writeFileSync(R.secretsFile, '{ not json');
    const old = S.refresh;
    S.access.clear();   // the token in memory is refused, so a new one is asked for, and the refresh token with it
    eq((await R.did('check', { id: 'desk-svc' }))?.state?.code, 'ok', 'a renewed sign-in the store will not take is used from memory');
    writeFileSync(R.secretsFile, good);
    const now = () => JSON.parse(R.secrets()['desk-svc']._sign_in).refresh_token;
    eq([S.refresh !== old, now() === old], [true, true], '(the fixture: what is saved is one the service has used up)');
    R.ad.beat();
    assert(await until(() => now() === S.refresh, 3000), 'and is saved at a beat once it does');
    writeFileSync(R.secretsFile, '{ not json');
    S.access.clear();
    await R.did('check', { id: 'desk-svc' });
    writeFileSync(R.secretsFile, readFileSync(R.secretsFile, 'utf8') === '{ not json' ? good : '');
    const door = R.ad.theDoor.port;
    await R.did('signin', { id: 'desk-svc' });
    R.ad.stop();
    eq([await reachable(door), R.ad.signIn.standing('desk-svc')], [true, null], 'the host told to stop: a page that waits is ended, and the door is still there for the turns its desks are finishing');
    await R.ad.ended();
    eq([now() === S.refresh, await reachable(door)], [true, false], 'its desks ended: the renewed sign-in is saved, and the door is shut');
    writeFileSync(R.secretsFile, '{ not json');
    const next = await R.again();
    const s = await next.did('sync', { addons: [row('desk-svc')] });
    eq(s?.states, [{ id: 'desk-svc', state: { code: 'secret_waiting' } }], 'started while the store cannot be read: secret_waiting, and not a word on whether it is signed in');
    writeFileSync(R.secretsFile, JSON.stringify({ 'desk-svc': { _sign_in: JSON.stringify({ ...JSON.parse(JSON.parse(good)['desk-svc']._sign_in), refresh_token: S.refresh }) } }));
    next.ad.beat();
    eq(await next.state((x) => x.code === 'ok'), { code: 'ok', signed_in: true }, 'and back by itself when it can');
    await next.close(); await S.close(); await R.close();
  }

  console.log('\nbeside a program, and with none at all');
  {
    const S = await remoteService();
    const R = remoteRig('remote-e', S);
    await R.did('add', fileAdd(folderFiles(`${FIXTURES}/sample`)));
    await R.did('sync', { addons: [row('sample')] });
    await R.did('secret', { id: 'sample', keys: ['key'], take: 'once' });
    const alone = JSON.stringify((await until(() => R.lastSet()?.['addon-sample'] && R.lastSet(), 5000)));
    eq(alone, JSON.stringify({ 'addon-sample': deskServer(process.execPath, realpathSync(`${R.dir}/addons/sample`), 'connector.js', { SAMPLE_GREETING: 'Hello', SAMPLE_KEY: SECRET }) }), 'a desk with a program is handed what it always was');
    await R.did('call', { id: 'sample', tool: 'echo', arguments: { text: 'x' } });
    eq(Object.keys((await R.did('check', { id: 'sample' }))?.state ?? {}), ['code'], 'its state says nothing of signing in');
    eq((await R.did('signin', { id: 'sample' }))?.error, 'addon_none', 'there is nothing to sign in to');
    R.ad.beat();
    await R.did('forget', { id: 'sample', keys: ['key'] });
    await R.did('secret', { id: 'sample', keys: ['key'], take: 'twice' });
    await R.did('sync', { addons: [row('sample', { on: false })] });
    await R.did('add', fileAdd(folderFiles(`${FIXTURES}/sample`), { keep: true }));
    eq([R.ad.signer, R.ad.theDoor, R.pages()], [null, null, []], 'added, checked, called, turned off and replaced, it has made no sign-in, no door and no page');
    await R.did('add', fileAdd(remoteFiles(S)));
    await R.did('secret', { id: 'sample', keys: ['key'], take: 'thrice' });
    await R.did('sync', { addons: [row('sample'), row('desk-svc')] });
    await R.did('signin', { id: 'desk-svc' }); await S.person(R.pages().at(-1));
    const both = await until(() => Object.keys(R.lastSet() ?? {}).length === 2 && R.lastSet(), 5000);
    eq(JSON.stringify({ 'addon-sample': both?.['addon-sample'] }), alone, 'and beside a service it is still handed the same, byte for byte');
    // The door cannot be opened: the program beside it is not kept from the desk.
    const was = R.ad.door.open;
    R.ad.door.open = async () => { throw Object.assign(new Error('no port'), { code: 'EADDRNOTAVAIL' }); };
    eq(Object.keys(await R.ad.setFor({ channel: 'fl-a' }).catch(() => null) ?? {}), ['addon-sample'], 'with no door to be had, a desk still gets the program');
    R.ad.door.open = was;
    await S.close(); await R.close();
  }

  console.log('\na real host, its desk, and Sign in');
  {
    const S = await remoteService();
    const RHOST = 'addon-host-remote';
    const from = board.registrations.length;
    const opened = `${FIX}/opened-real.txt`;
    mkdirSync(`${FIX}/hostdata-remote`);
    const rh = startHost(RHOST, { ORCH_HOST_CONFIG: `${FIX}/hostdata-remote/host.json`, ORCH_ADDON_REMOTE_LOCAL: '1', ORCH_OPEN_URL: `file:${opened}` }, { ipc: WIN });
    const reg = await registered(RHOST, from);
    eq(Object.keys(reg ?? {}).filter((k) => !(k in first)), [], 'its registration has no word the first host\'s had not');
    await ask('add', fileAdd(remoteFiles(S)));
    let at = mark();
    await ask('sync', { addons: [row('desk-svc')] });
    eq(await say('fl-a', 'ada', 'hello', 30000), 'OK hello', '(the fixture: its desk is up)');
    const p = await ask('signin', { id: 'desk-svc' });
    eq([p?.ok, p?.open], [true, true], 'signin over the work queue is answered as its page opens');
    eq((await stateAfter('desk-svc', at, 'signing_in'))?.signed_in, false, 'then signing_in');
    await S.person(readFileSync(opened, 'utf8').trim());
    eq(await stateAfter('desk-svc', at, 'ok'), { code: 'ok', signed_in: true }, 'then ok');
    const srv = (await until(() => lastSet(ALPHA)?.['addon-desk-svc'] && lastSet(ALPHA)))?.['addon-desk-svc'];
    eq((await desk(srv, 'tools/call', { name: 'searchIssues', arguments: {} }))?.result?.content?.[0]?.text, 'did searchIssues {}', 'and its desk\'s Claude Code is handed a way in that answers');
    at = mark();
    S.end();
    await desk(srv, 'tools/call', { name: 'searchIssues', arguments: {} });
    eq(await stateAfter('desk-svc', at, 'needs_sign_in'), { code: 'needs_sign_in', signed_in: false }, 'ended at the service, the board hears it from the desk\'s own call');
    await ask('signin', { id: 'desk-svc' });
    const leaving = rh.log;
    await stopHost(rh);
    eq([rh.exitCode ?? rh.signalCode, await reachable(new URL(srv.url).port)], [0, false], 'told to stop with a page waiting, it does, and its door with it');
    const words = [...S.made, srv.headers.Authorization.slice(7)];
    assert(leaving.includes('add-on desk-svc: signed in') && words.length >= 6 && !words.some((w) => rh.log.includes(w) || JSON.stringify(board.events).includes(w)), 'no token, code, client id or word for the door is in its log or in anything the board was sent', words.filter((w) => rh.log.includes(w)).length);
    await S.close();
  }

  /* ───────────── OR-5: events, and what a turn used ───────────── */

  console.log('\nwhat a turn used, as its result says it');
  {
    eq(usageOf(RAW_USAGE), RAW_USED, 'model_usage_since_last_result: what went in is what was sent, read from the cache and written to it; what came out; the cost; the model');
    const two = { ...RAW_USAGE, 'claude-fable-5-2': { inputTokens: 10, outputTokens: 20, cacheReadInputTokens: 300, cacheCreationInputTokens: 4000, costUSD: 0.5 } };
    eq(usageOf(two), { tokens_in: 53096 + 4310, tokens_out: 173, cost_usd: 0.0032626900000000004 + 0.5, model: 'claude-fable-5-2,claude-haiku-5-5' }, 'two models (a subagent on another) are summed, and named in order');
    eq(usageOf({ m: { inputTokens: 1, outputTokens: 2, costUSD: 0 } }), { tokens_in: 1, tokens_out: 2, cost_usd: 0, model: 'm' }, 'the cache\'s two left out are none');
    eq([undefined, null, {}, [], 'x', 7, { m: null }, { m: { inputTokens: '4', outputTokens: 1, costUSD: 0 } }, { m: { inputTokens: 4, outputTokens: 1 } }, { m: { inputTokens: 4, outputTokens: -1, costUSD: 0 } }, { m: { inputTokens: 4, outputTokens: 1, costUSD: NaN } }, { ...RAW_USAGE, other: { inputTokens: 1 } }, { m: { inputTokens: 4, outputTokens: 1, costUSD: 0, cacheReadInputTokens: 'many' } }].map(usageOf), Array(13).fill(null), 'none there, or one that holds a number that is not one, is no usage at all: never half a count');
    const full = { type: 'result', subtype: 'success', is_error: false, result: 'x', session_id: 's', usage: { input_tokens: 7, output_tokens: 7 }, total_cost_usd: 99.5, modelUsage: { m: { inputTokens: 777, outputTokens: 777, costUSD: 99.5 } } };
    eq(readRecord({ ...full, model_usage_since_last_result: RAW_USAGE }), { kind: 'result', ok: true, subtype: 'success', text: 'x', session_id: 's', used: RAW_USAGE }, 'a result record is read with it as it was written (`used`), not counted until somebody is to be told');
    eq(readRecord(full), { kind: 'result', ok: true, subtype: 'success', text: 'x', session_id: 's' }, 'and one without is read as it always was: the main thread\'s count and the two from the process\'s start are not it');
  }

  console.log('\nevents: nothing while no add-on asks to be told');
  mkdirSync(`${FIX}/unit-events`);
  const EV_FILES = folderFiles(`${FIXTURES}/events`);
  const evRow = (more = {}, settings = {}) => row('events', { ...more, settings: { name: 'n', ...settings } });
  {
    const evs = [];
    // (`notePids`: each time the host is told to write its record of the processes it runs, the kept copies it would write)
    const notes = [];
    const shim = { cfg: { hostId: 'unit' }, claudeVersion: '2.1.357', later: [], desks: new Map(), emit: (e) => evs.push(e), request: shimRequest(), notePids: () => notes.push(ad.keptRows().map((r) => r.pid)) };
    const ad = new Addons(shim, { env: {}, dataDir: `${FIX}/unit-events` });
    const did = async (op, p = {}) => { const req = randomUUID(); await ad.work({ payload: { req, op, ...p } }); return until(() => evs.find((e) => e.req === req)); };
    const settled = async () => { for (let i = 0; i < 3; i++) { await ad.turn(() => {}); await Promise.all(ad.checking.values()); await sleep(20); } };
    const sync = async (...rows) => { await did('sync', { addons: rows }); await settled(); };
    const desk = { channel: 'fl-a', agent: 'ada', sessionId: 'sess-1' };
    const kept = () => ad.copies.get('events');
    const keptPid = () => kept()?.copy?.child.pid ?? null;
    const heard = async () => (await ad.call({ id: 'events', tool: 'heard', arguments: {} }))?.structured ?? null;
    const open = () => until(() => kept()?.open, 8000);
    const tell = (n, event = 'work.started') => { let worst = 0; for (let i = 0; i < n; i++) { const t = process.hrtime.bigint(); ad.event(event, desk); worst = Math.max(worst, Number(process.hrtime.bigint() - t) / 1e6); } return worst; };
    // A fault that begins once the host's own check has passed (the fixture's `after`).
    const bad = async (mode) => { const after = Date.now() + 1500; await sync(row('sample'), evRow({}, { mode, after })); await sleep(Math.max(0, after - Date.now()) + 50); return ad.hears; };

    await did('add', fileAdd(SAMPLE));
    await did('sync', { addons: [row('sample')] });
    await did('secret', { id: 'sample', keys: ['key'], take: 'once' });
    await settled();
    eq(ad.checked.get('sample'), { code: 'ok' }, '(the fixture: an add-on with a program is on and answering, and names no events)');
    ad.event('work.started', desk);
    await sleep(100);
    eq([ad.hears, ad.reads, ad.ears.size, ad.copies.size, ad.children.size], [false, false, 0, 0, 0], 'the flag a desk goes by is down, nothing is kept for it, and no program runs');

    console.log('\nevents: the kept copy');
    await did('add', fileAdd(EV_FILES));
    eq(ad.hears, false, 'one that asks is not told before the board has said its row');
    await sync(row('sample'), evRow());
    eq([ad.checked.get('events'), ad.hears, ad.copies.size, ad.children.size], [{ code: 'ok' }, true, 0, 0], 'on and found answering, it is heard for; and nothing is started before the first event');
    const worst = tell(250);
    eq(keptPid(), null, 'an event returns before any program is started');
    assert(worst < 50, 'and 250 at once, with no copy up, hold nobody: the slowest returned within 50 ms', worst);
    await open();
    await until(async () => (await heard())?.count === 100, 5000);
    let h = await heard();
    eq([h?.count, h?.events[0]?.seq, h?.events[0]?.dropped, h?.events.at(-1)?.seq, h?.dropped], [100, 151, 150, 250, 150], 'a line of 100: the oldest 150 were dropped, and the first one delivered says so (`dropped`)');
    eq(JSON.stringify(Object.keys(h?.events[1] ?? {})), JSON.stringify(['event', 'seq', 'at', 'floor', 'agent', 'session']), 'an event\'s params, and no others');
    eq([h?.events[1]?.event, h?.events[1]?.floor, h?.events[1]?.agent, h?.events[1]?.session, new Date(h?.events[1]?.at ?? 0).toISOString() === h?.events[1]?.at], ['work.started', 'fl-a', 'ada', 'sess-1', true], 'which event, on which floor, of which agent and conversation, and when in UTC');
    eq([h?.pid, h?.inits], [keptPid(), 1], 'a view\'s call is answered by the kept copy while it runs');
    eq([ad.children.size, kept()?.starts], [1, 1], 'one copy, started once');
    if (!WIN) eq([await until(() => notes.length, 3000), notes, ad.keptRows().map((r) => [r.pid, r.addon, typeof r.started])], [1, [[keptPid()]], [[keptPid(), 'events', 'string']]], 'the host is told to write its record once the copy\'s start time is known, with nothing else of a desk\'s to prompt it');
    ad.event('ask.opened', desk, { kind: 'permission', summary: 'run rm -rf the-words-of-the-ask', input: { command: 'rm -rf the-words-of-the-ask' }, tool: 'Bash' });
    ad.event('ask.closed', desk, { kind: 'question', summary: 'a question for you' });
    ad.event('work.ended', { ...desk, channel: 'fl-b' });
    await until(async () => (await heard())?.count === 102, 5000);
    h = await heard();
    eq([h?.count, h?.events.slice(-2).map((e) => [e.event, e.seq, e.ask, Object.keys(e).at(-1)])], [102, [['ask.opened', 251, 'permission', 'ask'], ['ask.closed', 252, 'question', 'ask']]], 'an ask says which kind it is, and an event on a floor the add-on is not on is not told (nor counted)');
    assert(!JSON.stringify(h).includes('the-words-of-the-ask') && !JSON.stringify(h).includes('Bash'), 'nothing of what was asked is in it');
    const p1 = keptPid();
    assert(await until(() => !alive(p1) && !kept().copy, 5000), 'a minute after the last event (1.5 s here) the copy is ended');
    eq(ad.children.size, 0, 'and no program is left');
    if (!WIN) eq([notes.length, notes.at(-1)], [2, []], 'and the host is told again, with it gone');
    h = await heard();
    eq([h?.count, h?.pid !== p1], [0, true], 'a view\'s call then is a copy of its own, as it always was');
    ad.event('work.started', desk);
    await open();
    await until(async () => (await heard())?.count === 1, 5000);
    h = await heard();
    eq([h?.events[0]?.seq, 'dropped' in (h?.events[0] ?? {}), h?.pid === keptPid()], [253, false, true], 'the next copy goes on counting where the last stopped: a gap in `seq` is a loss');

    console.log('\nevents: not told while it is off, needs a setting, or is refused');
    {
      const p = keptPid();
      await sync(row('sample'), evRow({ on: false }));
      const seq = kept().seq;
      ad.event('work.started', desk);
      eq([ad.hears, kept().seq - seq], [false, 0], 'off, it is told nothing');
      assert(await until(() => !alive(p), 1000), 'and its kept copy is ended, before the quiet would have ended it');
      await sync(row('sample'), row('events', { settings: {} }));
      eq([JSON.parse(ad.said.get('events')).code, ad.hears], ['needs_setting', false], 'nor while a required setting is empty');
      await sync(row('sample'), evRow());
      eq(ad.hears, true, '(told again with it filled)');
      ad.checked.set('events', { code: 'refused', field: 'name' });
      await ad.say('events');
      eq(ad.hears, false, 'nor while its service refuses its setting');
      ad.checked.set('events', { code: 'not_answering' });
      await ad.say('events');
      eq(ad.hears, false, 'nor while its program is not answering');
      ad.checked.set('events', { code: 'ok' });
      await ad.say('events');
      await sync(row('sample'), evRow({ floors: [] }));
      const at = kept().seq;
      ad.event('work.started', desk);
      eq([ad.hears, kept().seq - at], [true, 0], 'nor from a floor it is kept off: the row\'s floors are the board\'s word');
    }

    console.log('\nevents: a connector that does not behave holds nobody, and is ended');
    {
      // Never answers initialize. Events go on coming, so it is not the quiet that ends it.
      assert(await bad('mute'), '(the fixture: its check passed before the fault began)');
      let s0 = kept().starts;
      ad.event('work.started', desk);
      await until(() => keptPid(), 3000);
      const mute = keptPid();
      const t0 = Date.now();
      let slow = 0;
      while (alive(mute) && Date.now() - t0 < 4000) { slow = Math.max(slow, tell(1)); await sleep(100); }
      assert(!alive(mute) && Date.now() - t0 >= 900 && Date.now() - t0 < 3200, 'one that never answers initialize is ended at its limit (1.2 s here), by pid', Date.now() - t0);
      assert(slow < 50 && kept().queue.length > 0, 'and meanwhile each event returned at once and waited in line', [slow, kept().queue.length]);

      // Exits at its start: not started again for every event.
      await bad('exit');
      s0 = kept().starts;
      for (let i = 0; i < 30; i++) { ad.event('work.started', desk); await sleep(100); }
      assert(kept().starts - s0 >= 2 && kept().starts - s0 <= 4, 'one that exits at its start is started again only after a wait, twice as long each time: 30 events in 3 s started it 2 to 4 times', kept().starts - s0);

      // Writes without end.
      await bad('flood');
      const rss = process.memoryUsage().rss;
      s0 = kept().starts;
      ad.event('work.started', desk);
      const flood = await until(() => (kept().starts > s0 && !kept().copy ? kept().last : null), 1200);
      assert(/wrote more than 2 MB/.test(flood?.why) && !alive(flood.pid), 'one that writes without end is ended at its limit (2 MB here), before the quiet or any other limit would', flood);
      assert(process.memoryUsage().rss - rss < 200 * 1024 * 1024 && kept().wait > 0, 'having cost this process little, and the next waits', [Math.round((process.memoryUsage().rss - rss) / 1048576), kept().wait]);

      // Never reads.
      await bad('deaf');
      tell(1);
      await open();
      const lost = kept().dropped;
      // Ten times 300, a moment apart: of one burst only about 150 are ever written, and a pipe on Windows (64 KB) takes them all.
      slow = 0;
      for (let i = 0; i < 10; i++) { slow = Math.max(slow, tell(300)); await sleep(30); }
      const deaf = keptPid();
      const k = kept();
      assert(slow < 50, '3,000 events to one that never reads: the slowest returned within 50 ms', slow);
      assert(alive(deaf) && k.queue.length === 100 && k.copy.child.stdin.writableLength < 262144 && k.dropped > lost, 'written only while its pipe takes it: 100 wait in line, the rest are counted, and under 256 KB is held for it', [k.queue.length, k.copy?.child.stdin.writableLength, k.dropped - lost]);
      assert(await until(() => !alive(deaf), 6000), 'and it is ended when the events stop');

      // Reads again after a while: what fell off is said on the next one delivered.
      await bad('nap');
      const before = kept().dropped;
      const from = kept().seq;
      tell(3000);
      await sleep(1100);
      h = await heard();
      const told = h?.events.find((e) => e.dropped);
      assert(h?.count > 0 && h.dropped > 0 && h.count + h.dropped - before + kept().queue.length + kept().dropped === 3000, 'one that reads again is told how many it missed: what it heard and what was dropped are every event', [h?.count, h?.dropped, before, kept().queue.length, kept().dropped]);
      eq([Object.keys(told ?? {}).at(-1), h?.events.at(-1)?.seq], ['dropped', from + 3000], 'in `dropped`, on the next one delivered');

      // Exits when it is written its first event: the writes behind it (EPIPE) end nothing here.
      await bad('leave');
      s0 = kept().starts;
      tell(500);
      await sleep(1500);
      assert(kept().starts - s0 >= 1 && kept().starts - s0 <= 3 && ad.children.size <= 1, 'one that exits as it is written is not written to again at once, and the host goes on', kept().starts - s0);
    }

    console.log('\nevents: a kept copy goes with its add-on, and with the host');
    {
      await sync(row('sample'), evRow());
      ad.event('work.started', desk);
      await open();
      let p = keptPid();
      await did('add', fileAdd(EV_FILES, { keep: true }));
      assert(await until(() => !alive(p), 1000), 'replaced, its kept copy is ended at once: before the board\'s next word, and before the quiet would have');
      await sync(row('sample'), evRow());
      const at = kept().seq;
      ad.event('work.started', desk);
      await open();
      await until(async () => (await heard())?.count === 1, 5000);
      eq((await heard())?.events[0]?.seq, at + 1, 'and the new version\'s goes on counting');
      p = keptPid();
      await did('remove', { id: 'events' });
      assert(await until(() => !alive(p), 1000) && !ad.copies.has('events') && !ad.hears, 'removed, it is ended and nothing is kept for it');
      // One that does not end when asked: the host stopping still ends it.
      await did('add', fileAdd(EV_FILES));
      await bad('stay');
      ad.event('work.started', desk);
      await open();
      p = keptPid();
      strays.push(p);
      await sync(row('sample'), evRow({ on: false }, { mode: 'stay', after: 1 }));
      // Windows asks nobody: SIGTERM is the kill there, so it goes at the first grace.
      await sleep(WIN ? 500 : 1300);
      assert(alive(p) && await until(() => !alive(p), 3000), `one that does not end when its input closes${WIN ? ' is killed a grace after that (1 s)' : ' or when it is asked is killed a grace after that (2 s here in all)'}`, alive(p));
      await bad('stay');
      ad.event('work.started', desk);
      await open();
      p = keptPid();
      strays.push(p);
      ad.stop();
      await ad.ended();
      assert(await until(() => !alive(p), 500), 'the host stopping ends a kept copy that would not end when asked: killed, by pid');
      ad.event('work.started', desk);
      await sleep(200);
      eq(ad.children.size, 0, 'and nothing is started behind that');
    }

    console.log('\na connector that writes without end, in a check');
    {
      const t0 = Date.now();
      const dir = realpathSync(`${FIXTURES}/events`);
      const out = await converse({ ...connectorCommand(process.execPath, dir, 'connector.js', { net: await netFlagOf(process.execPath) }), env: { EVENTS_MODE: 'flood', EVENTS_AFTER: '0', EVENTS_QUIET: '1' }, cwd: FIX }, 8000, async (conn) => { await conn.request('initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'x', version: '1' } }); return { ok: true }; });
      assert(out.ok === false && out.why === 'protocol' && /wrote more than 32 MB/.test(out.error) && Date.now() - t0 < 6000, 'short lines without end and no answer: ended at 32 MB, not held for the whole of the limit', [out, Date.now() - t0]);
      // Jira OR-29: the same on stderr, which had no limit but the exchange's own.
      const t1 = Date.now();
      const loud = await converse({ ...connectorCommand(process.execPath, dir, 'connector.js', { net: await netFlagOf(process.execPath) }), env: { EVENTS_MODE: 'shout', EVENTS_AFTER: '0' }, cwd: FIX }, 8000, async (conn) => { await conn.request('initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'x', version: '1' } }); return { ok: true }; });
      assert(loud.ok === false && loud.why === 'protocol' && /wrote more than 32 MB/.test(loud.error) && Date.now() - t1 < 6000, 'and on stderr, the same', [{ ...loud, said: String(loud.said).slice(0, 40) }, Date.now() - t1]);
      // The shorter its lines the more there is to do for each MB, and on Windows a pipe that is never empty was read to the limit in one turn of the loop: 490 ms in which no desk of the host's got a word.
      const tiny = join(realpathSync(FIX), 'tiny');
      mkdirSync(tiny);
      writeFileSync(join(tiny, 'connector.js'), "const l = '{\"a\":1}\\n'.repeat(8000); const go = () => { while (process.stdout.write(l)); process.stdout.once('drain', go); }; go();");
      // Up to three tries: read to the limit in one turn it stands still every
      // time, and a loaded computer only sometimes (273 ms once, QA's #108 H1).
      let stood = 0;
      let held = null;
      for (let i = 0; i < 3 && !(stood > 0 && stood < 150); i++) {
        stood = 0;
        let last = performance.now();
        const watch = setInterval(() => { const at = performance.now(); stood = Math.max(stood, at - last); last = at; }, 5);
        held = await converse({ ...connectorCommand(process.execPath, tiny, 'connector.js', { net: await netFlagOf(process.execPath) }), env: {}, cwd: FIX }, 8000, async (conn) => { await conn.request('initialize', {}); return { ok: true }; });
        clearInterval(watch);
      }
      assert(/wrote more than 32 MB/.test(held.error) && stood > 0 && stood < 150, 'and this process went on meanwhile: what it writes is read a little at a time', [held, Math.round(stood)]);
      // The same of lines that are no JSON: each was a parse that threw, 256,000 of them in one turn of the loop.
      for (const [name, line, limit] of [['words', 'x', 8000], ['nothing', '', 8000], ['begun', '{', 2000]]) {
        const at = join(realpathSync(FIX), `tiny-${name}`);
        mkdirSync(at);
        writeFileSync(join(at, 'connector.js'), `const l = ${JSON.stringify(`${line}\n`)}.repeat(32000); const go = () => { while (process.stdout.write(l)); process.stdout.once('drain', go); }; go();`);
        // 300 for the object only begun: a Windows PC reads 183 to 243 ms for it
        // (core-windows, 72 tries, 2026-12-29), and with no line cost it stands
        // still 576 ms or more, so the row is still red without the fix.
        const cap = name === 'begun' ? 300 : 200;
        stood = 0;
        for (let i = 0; i < 3 && !(stood > 0 && stood < cap); i++) {
          stood = 0;
          let last = performance.now();
          const watch = setInterval(() => { const t = performance.now(); stood = Math.max(stood, t - last); last = t; }, 5);
          held = await converse({ ...connectorCommand(process.execPath, at, 'connector.js', { net: await netFlagOf(process.execPath) }), env: {}, cwd: FIX }, limit, async (conn) => { await conn.request('initialize', {}); return { ok: true }; });
          clearInterval(watch);
        }
        assert(held.ok === false && stood > 0 && stood < cap, `and so of lines that are ${{ words: 'not JSON', nothing: 'empty', begun: 'an object only begun, each a parse that throws' }[name]}`, [held, Math.round(stood)]);
      }
    }

    // An outside review of the released connector, 2026-12-27.
    console.log('\nthe kept copy: what a fresh reader found wrong in it (0.20.5)');
    {
      const dir = join(realpathSync(FIX), 'reader');
      mkdirSync(dir);
      // Answers a call after \`ms\`; with \`KEY\` it refuses to open, quoting it; says a line on stderr when it opens.
      writeFileSync(join(dir, 'connector.js'), `const send = (m) => process.stdout.write(JSON.stringify(m) + '\\n'); let buf = '';
process.stdin.on('data', (d) => { buf += d; for (let i; (i = buf.indexOf('\\n')) >= 0;) { const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1);
  if (m.method === 'initialize') { process.stderr.write('old warning: the cache is cold\\n'); if (process.env.KEY) send({ jsonrpc: '2.0', id: m.id, error: { code: 1, message: 'the key ' + process.env.KEY + ' was not accepted' } }); else send({ jsonrpc: '2.0', id: m.id, result: {} }); }
  else if (m.method === 'tools/list') send({ jsonrpc: '2.0', id: m.id, result: { tools: [] } });
  else if (m.method === 'tools/call') setTimeout(() => send({ jsonrpc: '2.0', id: m.id, result: { after: m.params.ms } }), m.params.ms); } });`);
      const net = await netFlagOf(process.execPath);
      const copy = (env = {}) => { const k = new Kept('reader', { spec: () => ({ ...connectorCommand(process.execPath, dir, 'connector.js', { net }), env, cwd: FIX }), offers: () => true, track: new Set(), graceMs: 200 }); k.event({ event: 'work.started', at: 'now', floor: 'f', agent: 'a', session: 's' }); return k; };
      const call = (k, ms, limit) => k.talk(limit, async (conn) => ({ ok: true, result: (await conn.request('tools/call', { ms })).result }));

      const k1 = copy();
      await until(() => k1.open, 8000);
      const slow = call(k1, 60_000, 600);
      const fine = call(k1, 1100, 5000);
      const a = await slow;
      k1.event({ event: 'work.ended', at: 'now', floor: 'f', agent: 'a', session: 's' });
      eq([k1.open, k1.copy?.ended, k1.queue.length], [false, false, 1], 'a copy that did not answer in time is given nothing more while its other call is out: a view\'s next call goes to a copy of its own, and an event waits');
      const b = await fine;
      eq([a.ok, a.why, a.said, b], [false, 'timeout', null, { ok: true, result: { after: 1100 } }], 'a call that is not answered in time fails alone: another in hand is answered, and an old line on stderr is not given as its reason');
      assert(await until(() => k1.last && k1.last.why === 'it did not answer a call', 3000), 'and the copy is ended once both are over', k1.last);
      k1.close({ now: true });

      const k2 = copy();
      await until(() => k2.open, 8000);
      const cut = call(k2, 60_000, 5000);
      await sleep(50);
      k2.reset();
      const c = await cut;
      eq([c.ok, c.said], [false, null], 'a call in hand as its add-on changes: no old line on stderr is given as its reason either');
      k2.close({ now: true });

      const lines = [];
      const real = [console.log, console.warn, console.error];
      console.log = console.warn = console.error = (...x) => lines.push(x.join(' '));
      const k3 = copy({ KEY: 'k-SECRET-9f3a71' });
      k3.secrets = () => ['k-SECRET-9f3a71'];
      await until(() => k3.last, 8000);
      await sleep(20);
      [console.log, console.warn, console.error] = real;
      k3.close({ now: true });
      const said = lines.find((l) => /kept connector/.test(l)) ?? '';
      assert(/was not accepted/.test(said) && !lines.join('\n').includes('SECRET'), 'a connector that quotes its key as it refuses to open: the key is not in the host\'s log', lines);

      if (!WIN) {
        // With no file handle left, spawn gives a child with no pipes.
        const none = join(dir, 'none.mjs');
        writeFileSync(none, `import { openSync, closeSync } from 'node:fs'; import { Kept, converse } from ${JSON.stringify(resolve('host/addons.js'))};
const spec = { command: process.execPath, args: ['-e', '0'], env: {}, cwd: '/' }; const k = new Kept('x', { spec: () => spec, offers: () => true, track: new Set() });
const open = []; try { for (;;) open.push(openSync('/dev/null', 'r')); } catch {}
k.event({ event: 'work.started' });
const out = await converse(spec, 2000, async () => ({ ok: true })); await new Promise((r) => setTimeout(r, 200));
for (const f of open) closeSync(f); console.log(JSON.stringify([out.ok, out.why, k.starts, k.wait > 0])); process.exit(0);`);
        let got;
        try { got = execFileSync('/bin/sh', ['-c', 'ulimit -n 256; exec "$0" "$1"', process.execPath, none], { encoding: 'utf8', timeout: 20000, stdio: ['ignore', 'pipe', 'pipe'] }).trim().split('\n').at(-1); } catch (err) { got = String(err.stderr ?? err).slice(0, 300); }
        eq(got, '[false,"spawn",0,true]', 'with no file handle left a connector cannot be started: that is its answer, the host goes on, and it is tried again later');
      }

      // A desk's own word of a turn, and of an ask that is cancelled.
      const { Desk } = await import('../host/desk.js');
      const { EventEmitter } = await import('node:events');
      const told = [];
      const host = { cfg: { hostId: 'unit' }, desks: new Map(), later: [], emit: () => {}, noteTurn: () => {}, notePids: () => {}, addons: { hears: true, reads: false, event: (e) => told.push(e), deskUp: () => {} } };
      const desk = new Desk(host, { channel: 'fl-a', agent: 'ada', cwd: FIX });
      const proc = Object.assign(new EventEmitter(), { alive: true, pid: 1, answer: () => {}, control: async () => { proc.emit('result', { ok: true, text: '' }); return { ok: true }; }, deny: () => ({ ok: true }) });
      desk.proc = proc;
      desk.attach(proc);
      proc.emit('init', {}); proc.emit('init', {}); proc.emit('result', { ok: true, text: '' });
      eq(told.splice(0), ['work.started', 'work.ended'], 'a /clear, which says its start twice, is one start and one end');
      proc.emit('init', {});
      desk.asks.set('r1', { request_id: 'r1', kind: 'permission' });
      await desk.answerPermission('r1', 'cancel');
      eq(told, ['work.started', 'ask.closed', 'work.ended'], 'a permission that is cancelled closes before the turn it stops ends');
    }
  }

  console.log('\nevents: a real host, its desk, and a connector that is told');
  {
    const EHOST = 'addon-host-events';
    mkdirSync(`${FIX}/hostdata-events`);
    const EV = { ORCH_HOST_CONFIG: `${FIX}/hostdata-events/host.json`, ORCH_ADDON_EVENT_IDLE_MS: '2500', ORCH_ADDON_EVENT_INIT_MS: '8000', ORCH_ADDON_EVENT_AGAIN_MS: '400', ORCH_ADDON_EVENT_WRITE_MOST: String(2 * 1024 * 1024) };
    const regs = board.registrations.length;
    let eh = startHost(EHOST, EV, { ipc: WIN });
    await registered(EHOST, regs);
    const others = () => childrenOf(eh.pid).filter((c) => !c.command.includes(STAND_IN));
    const heard = async () => (await ask('call', { id: 'events', tool: 'heard', arguments: {} }))?.structured ?? null;
    const states = (from, host = EHOST) => board.events.slice(from).filter((e) => e.host_id === host && e.type === 'state');
    await ask('add', fileAdd(EV_FILES));
    let at = mark();
    await ask('sync', { addons: [evRow()] });
    eq(await stateAfter('events', at, 'ok'), { code: 'ok' }, '(the fixture: an add-on that asks to be told is on and answering)');
    await sleep(600);
    eq(others(), [], 'no copy of its connector is kept before the first event');
    const keptRows = () => pidRows(EHOST).filter((r) => 'addon' in r);
    let from = mark();
    eq(await say('fl-a', 'ada', 'hello'), 'OK hello', 'a desk takes a message and answers');
    let h = await until(async () => { const x = await heard(); return x?.count >= 2 ? x : null; }, 8000);
    eq(h?.events.map((e) => [e.event, e.seq, e.floor, e.agent, e.session]), [['work.started', 1, 'fl-a', 'ada', procOf(ALPHA).id], ['work.ended', 2, 'fl-a', 'ada', procOf(ALPHA).id]], 'its turn\'s start and end reach the connector, numbered, with the floor, the agent and the conversation');
    eq(h?.events.map((e) => JSON.stringify(Object.keys(e))), Array(2).fill(JSON.stringify(['event', 'seq', 'at', 'floor', 'agent', 'session'])), 'and nothing else');
    const kids = others();
    eq([kids.length, kids[0]?.pid, kids[0]?.command.includes('--permission') && kids[0].command.includes(`--allow-fs-read=${realpathSync(`${FIX}/hostdata-events/addons/events`)}`)], [1, h?.pid, true], 'by one kept copy, the host\'s own child, confined as every copy is');
    // (No row of it on Windows, which keeps no start time: waited for there, the copy went idle under the rows below.)
    const noted = WIN ? null : await until(() => (keptRows().length ? keptRows() : null), 5000);
    if (WIN) eq(keptRows(), [], 'no row of the kept copy is in the host\'s record on Windows: it goes with the host\'s job');
    else eq([noted?.map((r) => [r.pid, r.addon, Object.keys(r).join()]), typeof noted?.[0]?.started === 'string' && noted[0].started.length > 10, pidRows(EHOST).filter((r) => !('addon' in r)).length], [[[h?.pid, 'events', 'pid,addon,started']], true, 1], 'the kept copy\'s pid and when it started are in the host\'s record of the processes it runs, beside its desk\'s');
    eq(states(from).map((e) => Object.keys(e).join()), ['type,channel,agent,state,at,host_id', 'type,channel,agent,state,host_id'], 'the board is told of the turn as it always was: no usage while no add-on here reads the work record');
    assert(!board.events.slice(from).some((e) => e.type !== 'addon' && /work\.started|work\.ended|notifications\/orchestratinator/.test(JSON.stringify(e))), 'and no event of the add-on\'s goes to the board (but in the answer to the view\'s call that asked for them)');
    from = mark();
    const reply = say('fl-a', 'ada', 'ASK');
    const q = await until(() => board.events.slice(from).find((e) => e.type === 'ask' && e.kind === 'permission' && !e.gone), 8000);
    h = await until(async () => { const x = await heard(); return x?.count >= 4 ? x : null; }, 8000);
    eq(h?.events.slice(2).map((e) => [e.event, e.seq, e.ask]), [['work.started', 3, undefined], ['ask.opened', 4, 'permission']], 'a permission its Claude Code asks is told as it opens');
    board.push('permission', { request_id: q?.request_id, decision: 'allow' }, { channel: 'fl-a', agent: 'ada' });
    eq(await reply, 'ASKED allow', '(answered from the floor)');
    h = await until(async () => { const x = await heard(); return x?.count >= 6 ? x : null; }, 8000);
    eq(h?.events.slice(4).map((e) => [e.event, e.seq, e.ask]), [['ask.closed', 5, 'permission'], ['work.ended', 6, undefined]], 'and as it closes, before the turn\'s end: all four, in order');
    assert(!JSON.stringify(h).includes('the-words-of-the-ask') && !JSON.stringify(h).includes('ASK'), 'with no word of the ask or of the message in any of them');
    eq(await say('fl-b', 'bo', 'elsewhere'), 'OK elsewhere', 'a desk on a floor it is not on works');
    await sleep(400);
    eq((await heard())?.count, 6, 'and it is told nothing of that');
    const p1 = h?.pid;
    assert(await until(() => !alive(p1) && !others().length, 9000), 'the copy is ended after the idle time (2.5 s here), and the host keeps no other process');
    assert(await until(() => !keptRows().length, 3000), 'and it is out of the record', keptRows());
    eq(await say('fl-a', 'ada', 'again'), 'OK again', 'the next turn');
    h = await until(async () => { const x = await heard(); return x?.count >= 2 ? x : null; }, 8000);
    eq([h?.pid !== p1, h?.events.map((e) => e.seq)], [true, [7, 8]], 'starts another, which goes on counting');

    console.log('\nevents: no turn is held by a connector that does not behave');
    // Two turns, one behind the other, to the moment the board has heard the
    // second one's end: the desk's reply is its Claude Code's own and would
    // come whatever held the host, and the host's word of it would not.
    const twoTurns = async (tag) => {
      const mk = mark();
      const t = Date.now();
      const said = [await say('fl-a', 'ada', `timed ${tag} 1`), await say('fl-a', 'ada', `timed ${tag} 2`)];
      await until(() => states(mk).filter((e) => e.state === 'idle').length >= 2, 15000);
      return { said, took: Date.now() - t };
    };
    const plain = (await twoTurns('plain')).took;
    for (const [mode, what] of [['deaf', 'never reads'], ['leave', 'exits as it is written'], ['mute', 'never answers initialize'], ['flood', 'writes without end'], ['shout', 'writes to stderr without end']]) {
      const after = Date.now() + 2000;
      at = mark();
      await ask('sync', { addons: [evRow({}, { mode, after })] });
      const st = await stateAfter('events', at, (x) => x.code !== 'checking');
      await sleep(Math.max(0, after - Date.now()) + 50);
      const logged = eh.log.length;
      const { said, took } = await twoTurns(mode);
      assert(st?.code === 'ok' && said.join() === `OK timed ${mode} 1,OK timed ${mode} 2` && took < plain + 2000, `two turns with a connector that ${what} take what two turns take (${took} ms, ${plain} ms with one that behaves)`, [st, said, took, plain]);
      // (the wait of a copy that left before it can hold this one's start back past both turns: no copy yet is not a copy ended)
      if (mode === 'mute') assert(await until(() => others().length, 5000), '(the fixture: the copy that never answers is up)');
      assert(await until(() => !others().length, 12000), 'and that copy is ended', others());
      if (mode === 'mute') assert(!/did not answer initialize/.test(eh.log.slice(logged)), 'for the quiet: its unanswered question (8 s here) is not waited for once the idle time is up, which had started another with no event since', eh.log.slice(logged).split('\n').filter((l) => /kept/.test(l)));
      if (mode === 'flood' || mode === 'shout') assert(await until(() => /its kept connector \(pid \d+\) ended: it wrote more than 2 MB/.test(eh.log.slice(logged)), 5000), 'for what it wrote, as the host\'s log says', eh.log.slice(logged).split('\n').filter((l) => /kept/.test(l)));
    }

    console.log('\nwhat a turn used, to the board: only while an add-on here reads the work record');
    {
      const READER = SAMPLE.map((f) => (f.name === 'addon.json' ? { name: f.name, data: Buffer.from(JSON.stringify({ ...JSON.parse(f.data), reads: ['work'], compatibility: { orchestratinator: '>=0.20.3' } })) } : f));
      await ask('add', fileAdd(READER));
      // (off, and with its required setting empty: the board keeps the record for it all the same)
      await ask('sync', { addons: [evRow(), row('sample', { on: false })] });
      from = mark();
      eq(await say('fl-a', 'ada', 'counted'), 'OK counted', 'a turn, with an add-on that reads the work record added');
      await until(() => states(from).length >= 2, 5000);
      eq(states(from).map((e) => [e.state, e.usage && { ...e.usage, turn: /^[0-9a-f-]{36}$/.test(e.usage.turn) }]), [['working', undefined], ['idle', { ...RAW_USED, turn: true }]], 'its end says what the turn used, on the event that takes the desk out of working; its start says none');
      eq(Object.keys(states(from)[1] ?? {}).join(), 'type,channel,agent,state,usage,host_id', 'as one more field, with none moved');
      writeFileSync(USAGE, JSON.stringify({ 'claude-haiku-5-5': { inputTokens: 'four', outputTokens: 1, costUSD: 0 } }));
      from = mark();
      await say('fl-a', 'ada', 'garbled');
      await until(() => states(from).length >= 2, 5000);
      eq(states(from).map((e) => [e.state, 'usage' in e]), [['working', false], ['idle', false]], 'a count that is not one sends none');
      rmSync(USAGE);
      from = mark();
      await say('fl-a', 'ada', 'bare');
      await until(() => states(from).length >= 2, 5000);
      eq(states(from).map((e) => [e.state, 'usage' in e]), [['working', false], ['idle', false]], 'and a result with none sends none');
      writeFileSync(USAGE, JSON.stringify(RAW_USAGE));
      await ask('remove', { id: 'sample' });
      await ask('sync', { addons: [evRow()] });
      from = mark();
      await say('fl-a', 'ada', 'after');
      await until(() => states(from).length >= 2, 5000);
      eq(states(from).map((e) => 'usage' in e), [false, false], 'the reader removed, none again');
    }

    if (!WIN) {
      // Jira OR-82: an error nothing caught runs no stop, and a kept copy that ignores its closed input ran on.
      console.log('\nevents: a host that ends on an error nothing caught');
      const FALL = `${FIX}/fall.mjs`;
      writeFileSync(FALL, "if (process.argv[1]?.endsWith('host/index.js')) process.on('SIGUSR2', () => { throw new Error('nothing catches this'); });\n");
      const quit = new Promise((ok) => eh.once('exit', ok));
      eh.kill('SIGTERM'); await quit;
      let regs0 = board.registrations.length;
      eh = startHost(EHOST, { ...EV, NODE_OPTIONS: `--import ${FALL}` });
      await registered(EHOST, regs0);
      const after0 = Date.now() + 2000;
      at = mark();
      await ask('sync', { addons: [evRow({}, { mode: 'stay', after: after0 })] });
      await stateAfter('events', at, (x) => x.code !== 'checking');
      await sleep(Math.max(0, after0 - Date.now()) + 50);
      await say('fl-a', 'ada', 'before the fall');
      await until(async () => (await heard())?.count >= 1, 5000);
      const up = await until(() => keptRows()[0]?.pid, 5000);
      if (up) strays.push(up);
      const fell = new Promise((ok) => eh.once('exit', ok));
      const was = up && alive(up);
      eh.kill('SIGUSR2');
      const code = await fell;
      assert(was && /nothing catches this/.test(eh.log) && code !== 0, '(the fixture: the host ends on it, with a kept copy up)', [up, code]);
      assert(await until(() => !alive(up), 1500), 'its kept copy ends with it, though it goes on when its input closes');
      regs0 = board.registrations.length;
      eh = startHost(EHOST, EV);
      await registered(EHOST, regs0);
    }

    console.log('\nevents: a host killed outright, and what its next run finds');
    if (!WIN) {
      const after = Date.now() + 2000;
      at = mark();
      await ask('sync', { addons: [evRow({}, { mode: 'stay', after })] });
      await stateAfter('events', at, (x) => x.code !== 'checking');
      await sleep(Math.max(0, after - Date.now()) + 50);
      await say('fl-a', 'ada', 'before the kill');
      // (answering, and not only started: one still starting writes its first answer to a pipe nobody holds, and that ends it)
      await until(async () => (await heard())?.count >= 1, 5000);
      const stay = await until(() => keptRows()[0]?.pid, 5000);
      if (stay) strays.push(stay);
      // A program of this file's own, at a pid the record is made to name with another start time: what a pid the system gave to something else looks like.
      const bystander = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
      strays.push(bystander.pid);
      const gone = new Promise((ok) => eh.once('exit', ok));
      eh.kill('SIGKILL');
      await gone;
      await sleep(700);
      assert(stay && alive(stay) && keptRows()[0]?.pid === stay, 'a host killed outright leaves a kept copy that goes on with its input closed, and its record still names it', [stay, keptRows()]);
      writeFileSync(`${FIX}/pids/desk-pids-${EHOST}.json`, JSON.stringify([...pidRows(EHOST), { pid: bystander.pid, addon: 'events', started: 'Thu Jan  1 00:00:00 1970' }]));
      const before = board.registrations.length;
      // In another time zone than the run before it: a laptop that travelled between the two.
      eh = startHost(EHOST, { ...EV, TZ: process.env.TZ === 'Asia/Tokyo' ? 'America/New_York' : 'Asia/Tokyo' });
      await registered(EHOST, before);
      assert(await until(() => !alive(stay), 5000) && eh.log.includes(`ended the kept connector of add-on events an earlier run of this host left running (pid ${stay})`), 'the next run of the host ends it, by its pid and when it started, in another time zone too, and says so in its log', eh.log.split('\n').filter((l) => /kept connector/.test(l)));
      await sleep(300);
      assert(alive(bystander.pid) && bystander.exitCode === null, 'a pid in the record that started at another time is another program, and is left alone');
      bystander.kill('SIGKILL');
      eq(keptRows(), [], 'and neither is in the new run\'s record');
      eq(await say('fl-a', 'ada', 'after the kill', 30000), 'OK after the kill', 'its desk works');
    } else {
      const after = Date.now() + 2000;
      at = mark();
      await ask('sync', { addons: [evRow({}, { mode: 'stay', after })] });
      await stateAfter('events', at, (x) => x.code !== 'checking');
      await sleep(Math.max(0, after - Date.now()) + 50);
      await say('fl-a', 'ada', 'before the kill');
      const stay = await until(() => others()[0]?.pid, 5000);
      if (stay) strays.push(stay);
      assert(stay && alive(stay), '(the fixture: a kept copy that goes on with its input closed is up)', stay);
      const gone = new Promise((ok) => eh.once('exit', ok));
      eh.kill('SIGKILL');
      await gone;
      assert(await until(() => !alive(stay), 3000), 'a host killed outright takes its kept copy with it on Windows, though the copy goes on with its input closed', stay);
      const before = board.registrations.length;
      eh = startHost(EHOST, EV, { ipc: WIN });
      await registered(EHOST, before);
      eq(await say('fl-a', 'ada', 'after the kill', 30000), 'OK after the kill', 'and its next run\'s desk works');
    }

    console.log('\nevents: the host stopping, and a host that came through the service');
    {
      const after = Date.now() + 2000;
      at = mark();
      await ask('sync', { addons: [evRow({}, { mode: 'stay', after })] });
      await stateAfter('events', at, (x) => x.code !== 'checking');
      await sleep(Math.max(0, after - Date.now()) + 50);
      await say('fl-a', 'ada', 'last');
      const stay = await until(() => others()[0]?.pid, 5000);
      if (stay) strays.push(stay);
      assert(stay && alive(stay), '(the fixture: a kept copy that does not end when asked is up)', stay);
      await stopHost(eh);
      assert(await until(() => !alive(stay), 3000), 'the host stopping ends its kept copy, by pid, though it would not end when asked');
      // A guest's host, or one relayed: its id is the service's, `<operator>~…`.
      const RELAYED = 'op_7f3~addon-host-events';
      const before = board.registrations.length;
      eh = startHost(RELAYED, EV, { ipc: WIN });
      const reg = await registered(RELAYED, before);
      assert(reg && !('addons' in reg), 'a host that came through the service says no `addons`', Object.keys(reg ?? {}));
      const s = await ask('sync', { addons: [evRow()] });
      eq([s?.ok, s?.error], [false, 'addon_host_cannot'], 'told of an add-on that asks for events all the same, it takes no row');
      from = mark();
      eq(await say('fl-a', 'ada', 'relayed'), 'OK relayed', 'its desk works');
      await sleep(800);
      eq(others(), [], 'and it keeps no copy of any connector, though the files are in its folder');
      eq(states(from, RELAYED).map((e) => 'usage' in e), [false, false], 'nor says what a turn used');
      await stopHost(eh);
    }
  }
} finally {
  // For whoever reads a red: each host's own log, kept where ADDON_HOST_TEST_LOGS names a folder.
  if (process.env.ADDON_HOST_TEST_LOGS) writeFileSync(join(process.env.ADDON_HOST_TEST_LOGS, 'events.json'), JSON.stringify(board.events, null, 1));
  if (process.env.ADDON_HOST_TEST_LOGS) hosts.forEach((x, i) => writeFileSync(join(process.env.ADDON_HOST_TEST_LOGS, `addon-host-${i}.log`), x.log));
  tidy();
}

console.log(failures ? `\n${failures} failing` : '\nall passing');
process.exit(failures ? 1 : 0);
