// Add-ons, the host's half (host/addons.js, host/addon-secrets.js, and the
// hooks in host/desk.js, host/agent.js and host/index.js): the real host
// against a stand-in board and a stand-in Claude Code.
//
// The board is a stand-in because what is held here is the host's side of
// the conversation: `addon` work goes out over the real /api/host/work, its
// answers come back over the real /api/host/events, and the one new route,
// POST /api/host/addon-secret, is played as the design has it (a one-time
// token, answered once). The board's own half has test/addons.mjs.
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
//
// The connectors are real: the fixtures in test/fixtures/addons are run by
// this machine's Node under --permission, by the host and by the stand-in.
//   npm run test:addon-host
import { spawn, execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { createHash, randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { chmodSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';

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
const SRC = `${FIX}/src`;         // the folders a person would choose
const STARTS = `${FIX}/starts.log`;
const CONTROLS = `${FIX}/controls.log`;
const REPLIES = `${FIX}/replies.log`;
const NO_SET = `${FIX}/no-set-servers.flag`;
const FIXTURES = realpathSync('./test/fixtures/addons');
const SECRET = 'k-SECRET-9f3a71';
const PERSON = 'the-persons-own-token';
process.env.ORCH_CLAUDE_HOME = CLAUDE_HOME;

const { validateManifest, saysOf, envOf, needsOf, hostOfSite, siteCovers } = await import('../host/addon-manifest.js');
// How long a desk's first message waits for its add-ons' tools, short for the one row that waits it out (read once, when the module loads); the hosts below keep the real one.
process.env.ORCH_ADDON_START_WAIT_MS = '400';
const { seams, blanked, connectorCommand, deskServer, converse, Addons, LIST_BASE, ARCHIVE_MOST, FETCH_MS, FETCHED_KEEP_MS, listBase } = await import('../host/addons.js');
const { packTgz } = await import('../host/addon-tar.js');
delete process.env.ORCH_ADDON_START_WAIT_MS;
const { fileStore, parentStore, openSecrets } = await import('../host/addon-secrets.js');
const { agentArgs } = await import('../host/agent.js');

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
const ownEnv = (env) => Object.fromEntries(Object.entries(env ?? {}).filter(([k]) => k !== '__CF_USER_TEXT_ENCODING'));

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

/* ───────────── the stand-in Claude Code ───────────── */

const STAND_IN = `${FIX}/claude.cjs`;
function fixture() {
  for (const d of [ALPHA, BETA, `${CLAUDE_HOME}/sessions`, SRC, `${FIX}/hostdata-real`]) mkdirSync(d, { recursive: true });
  // The host's own folder, reached through a link: what it hands a desk must name the real one.
  symlinkSync(`${FIX}/hostdata-real`, `${FIX}/hostdata`);
  writeFileSync(`${HOME}/.claude.json`, `${JSON.stringify({ projects: {} }, null, 2)}\n`);
  const bind = (dir, channel, agent) => writeFileSync(`${dir}/.mcp.json`, JSON.stringify({
    mcpServers: { orchestratinator: { type: 'http', url: `${BOARD}/mcp`, headers: { 'X-Channel': channel, 'X-Agent': agent, 'X-Orchestratinator-Key': KEY } } },
  }, null, 2));
  bind(ALPHA, 'fl-a', 'ada');
  bind(BETA, 'fl-b', 'bo');
  // A file no connector may read.
  writeFileSync(`${FIX}/outside.txt`, 'not the add-on\'s\n');
  // The folders a person chooses: the sample with things beside it that no
  // manifest names, reached through a link; a second folder claiming the
  // same id; one whose view is a link to a file elsewhere.
  cpSync(`${FIXTURES}/sample`, `${SRC}/sample-real`, { recursive: true });
  writeFileSync(`${SRC}/sample-real/notes.txt`, 'not named by the manifest\n');
  mkdirSync(`${SRC}/sample-real/node_modules/left-pad`, { recursive: true });
  writeFileSync(`${SRC}/sample-real/node_modules/left-pad/index.js`, 'module.exports = 1;\n');
  writeFileSync(`${SRC}/sample-real/.env`, 'TOKEN=not-copied\n');
  symlinkSync(`${SRC}/sample-real`, `${SRC}/sample`);
  cpSync(`${FIXTURES}/sample`, `${SRC}/impostor`, { recursive: true });
  cpSync(`${FIXTURES}/sample`, `${SRC}/linked`, { recursive: true });
  rmSync(`${SRC}/linked/view.html`);
  symlinkSync(`${FIX}/outside.txt`, `${SRC}/linked/view.html`);
  writeFileSync(`${FIX}/claude`, `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(STAND_IN)} "$@"\n`);
  chmodSync(`${FIX}/claude`, 0o755);
  writeFileSync(STAND_IN, [
    `const fs = require('fs'); const path = require('path'); const { randomUUID } = require('crypto'); const { spawn } = require('child_process');`,
    `const CLAUDE_HOME = ${JSON.stringify(CLAUDE_HOME)}; const STARTS = ${JSON.stringify(STARTS)}; const CONTROLS = ${JSON.stringify(CONTROLS)}; const REPLIES = ${JSON.stringify(REPLIES)}; const NO_SET = ${JSON.stringify(NO_SET)};`,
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
    `const result = (text) => { inTurn = false; out({ type: 'result', subtype: 'success', is_error: false, result: text, session_id: id }); for (const u of taken.splice(0)) out({ type: 'command_lifecycle', command_uuid: u, state: 'completed' }); };`,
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
    `require('readline').createInterface({ input: process.stdin }).on('line', async (line) => {`,
    `  let r; try { r = JSON.parse(line); } catch { return; }`,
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
    `  if (m) { const reply = await use(m[1], m[2], JSON.parse(m[3])); said(text, reply); result(reply); return; }`,
    // A turn held open, for the rows about a desk that is not idle.
    `  const w = /^WAIT (\\d+)$/.exec(text);`,
    `  if (w) await new Promise((res) => setTimeout(res, Number(w[1])));`,
    `  said(text, 'OK ' + text); result('OK ' + text);`,
    `});`,
    `process.stdin.on('end', () => leave(0));`,
  ].join('\n'));
}

const starts = () => lines(STARTS);
const controls = () => lines(CONTROLS);
/** Every mcp_set_servers a folder's Claude Codes were sent, oldest first. */
const setsTo = (dir) => controls().filter((c) => c.cwd === dir && c.subtype === 'mcp_set_servers');
const lastSet = (dir) => setsTo(dir).at(-1)?.servers ?? null;
const procOf = (dir) => starts().filter((s) => s.cwd === dir).at(-1) ?? null;

/** Say something to a desk from the floor, and wait for its Claude Code's answer. */
async function say(channel, agent, text, ms = 20000) {
  const dir = agent === 'ada' ? ALPHA : BETA;
  const before = lines(REPLIES).length;
  board.push('chat', { text }, { channel, agent });
  const r = await until(() => lines(REPLIES).slice(before).find((x) => x.cwd === dir && x.text === text) ?? null, ms);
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
/** The sample fixture as the list's tools pack it: its four files, a LICENSE and a README, in a folder named for its id. */
const packed = (version = '1.0.0', { over = {}, folder = 'sample', drop = [] } = {}) => {
  const fx = (name) => readFileSync(`${FIXTURES}/sample/${name}`);
  const files = [
    { name: 'addon.json', data: Buffer.from(`${JSON.stringify({ ...JSON.parse(fx('addon.json')), version, ...over }, null, 2)}\n`) },
    ...['connector.js', 'icon.svg', 'view.html'].map((name) => ({ name, data: fx(name) })),
    { name: 'LICENSE', data: Buffer.from('GPL-3.0-only\n') }, { name: 'README.md', data: Buffer.from('# Sample\n') },
  ].filter((f) => !drop.includes(f.name));
  return { files, bytes: packTgz(files, folder) };
};
/** What the board says of an archive: the four words a host is told. */
const entryFor = (bytes, id = 'sample', version = '1.0.0') => ({ id, version, size: bytes.length, sha256: sumOf(bytes) });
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
  h.kill('SIGTERM');
  await Promise.race([done, sleep(10000)]);
  if (h.exitCode === null && h.signalCode === null) h.kill('SIGKILL');
};
const registered = (id, from = 0) => until(() => board.registrations.slice(from).find((r) => r.host_id === id) ?? null);
/** The processes a pid started, as ps has them. */
const childrenOf = (pid) => {
  try { return execFileSync('ps', ['-Ao', 'pid=,ppid=,command='], { encoding: 'utf8' }).split('\n').map((l) => l.trim().match(/^(\d+)\s+(\d+)\s+(.*)$/)).filter((m) => m && Number(m[2]) === pid).map((m) => ({ pid: Number(m[1]), command: m[3] })); } catch { return []; }
};

const tidy = () => {
  for (const h of hosts) { try { h.kill('SIGKILL'); } catch { /* gone */ } }
  // Only what this run started: each stand-in wrote its own pid.
  for (const s of existsSync(STARTS) ? starts() : []) { try { process.kill(s.pid, 'SIGKILL'); } catch { /* gone */ } }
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
    assert(!validateManifest(raw, { connector: 1024 * 1024 + 1, view: 1, icon: 1 }).ok, 'a connector over 1 MB is a fault');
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
    assert(s.ok && s.dir === `${data}/addons` && s.secrets === 'file' && s.secretsFile === `${data}/addon-secrets.json` && s.node === '/usr/local/bin/node', 'a host told nothing uses a folder and a file beside its own config, and its own Node', s);
    assert(!existsSync(`${data}/addons`) && !existsSync(`${data}/addon-secrets.json`), 'and looking made neither');
    eq(seams({ ...base, configName: 'northwind' }).dir, `${data}/northwind.addons`, 'a second host beside it (another config) keeps a folder of its own');
    assert(!seams({ ...base, dataDir: '/nonexistent/orch-nowhere' }).ok, 'no capability with no folder that can be made');
    assert(!seams({ ...base, env: { ORCH_ADDONS_DIR: 'relative/addons' } }).ok, 'nor with a folder that is not a whole path');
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
    eq(connectorCommand('/n/node', '/real/sample', 'connector.js'), { command: '/n/node', args: ['--permission', '--allow-fs-read=/real/sample', '--disallow-code-generation-from-strings', '/real/sample/connector.js'] }, 'our own copy: Node under its permission model, reading its own folder and nothing else');
    const d = deskServer('/n/node', '/real/sample', 'connector.js', { SAMPLE_KEY: SECRET, SAMPLE_GREETING: 'Hi' });
    assert(d.type === 'stdio' && d.command === '/n/node' && Array.isArray(d.args) && d.args.slice(-4).join(' ') === '/real/sample connector.js SAMPLE_KEY SAMPLE_GREETING', 'a desk\'s: an argument list that ends in the folder, the file and the names to keep', d.args.slice(-5));
    assert(!JSON.stringify(d.args).includes(SECRET) && d.env.SAMPLE_KEY === SECRET, 'a value is in its environment and never among its arguments');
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
  }

  console.log('\na desk whose board server came by the same request, and one that does not answer');
  {
    // Addons itself, with a host and a Claude Code that are only what it calls: what it sends is what is read.
    mkdirSync(`${FIX}/unit-host`);
    const evs = [];
    const shim = { cfg: { hostId: 'unit' }, claudeVersion: '2.1.357', later: [], desks: new Map(), emit: (e) => evs.push(e), request: async () => ({ ok: true, id: 'sample', values: { key: SECRET } }) };
    const ad = new Addons(shim, { env: {}, dataDir: `${FIX}/unit-host` });
    const did = async (op, p = {}) => { const req = randomUUID(); await ad.work({ payload: { req, op, ...p } }); return until(() => evs.find((e) => e.req === req)); };
    await did('add', { path: `${FIXTURES}/sample` });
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
      await did2('add', { path: `${FIXTURES}/sample` });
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
    eq(askSummary({ tool: 'mcp__addon-sample__echo', title: 'Echo', input: { text: 'x'.repeat(400) } }).length, 'Echo: '.length + 300, 'cut at 300 characters, as a command is');
    eq([askSummary({ tool: 'Bash', input: { command: 'ls -la\nrm x', description: 'List' } }), askSummary({ tool: 'Read', input: { file_path: '/a/b', limit: 5 } }), askSummary({ tool: 'Task', input: { prompt: 'p' }, description: 'Look' })], ['Bash: ls -la', 'Read: /a/b', 'Task: Look'], 'any other tool reads as it did');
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
    await did('remove', { id: 'sample' });
    eq(readdirSync(`${FIX}/unit-host`), [], 'and the last one removed leaves the host\'s folder as it was');
  }

  await new Promise((ok) => server.listen(PORT, 'localhost', ok));

  /* ───────────── a host that was told nothing, and nothing added ───────────── */

  console.log('\nfrom the public list: where it is');
  {
    eq([LIST_BASE, ARCHIVE_MOST, FETCH_MS, FETCHED_KEEP_MS], ['https://raw.githubusercontent.com/appideasDOTcom/orchestratinator-add-ons/main', 4 * 1024 * 1024, 30000, 24 * 60 * 60 * 1000], 'one address in the code; 4 MB and 30 s at most; a fetched folder kept a day');
    eq([listBase({}), listBase({ ORCH_ADDONS_LIST: 'http://127.0.0.1:9000/' }), listBase({ ORCH_ADDONS_LIST: 'https://lists.example.com/mine' })], [LIST_BASE, 'http://127.0.0.1:9000', 'https://lists.example.com/mine'], 'ORCH_ADDONS_LIST in the host\'s own environment replaces it');
    eq(['http://localhost:9000', 'http://10.0.0.5:9000', 'http://lists.example.com', 'ftp://127.0.0.1/x', 'file:///etc', 'https://u:p@lists.example.com', 'https://lists.example.com/?to=x', 'nowhere'].map((v) => listBase({ ORCH_ADDONS_LIST: v })), Array(8).fill(null), 'anything but https is taken only for 127.0.0.1; an address not taken is no list, never the public one');
  }

  console.log('\nfrom the public list: a good archive, fetched and read');
  {
    const A = await listServer();
    const DECOY = await listServer();
    const UNIT = `${FIX}/unit-list`;
    const FETCHED = `${UNIT}/addon-fetched`;
    const evs = [];
    const shim = { cfg: { hostId: 'unit-list' }, claudeVersion: '2.1.357', later: [], desks: new Map(), emit: (e) => evs.push(e), request: async () => ({ ok: true, id: 'sample', values: { key: SECRET } }) };
    const opts = { env: { ORCH_ADDONS_LIST: A.base, ORCH_ADDON_FETCH_MS: '600' }, dataDir: UNIT };
    mkdirSync(UNIT);
    let ad = new Addons(shim, opts);
    // (a folder that is not there reads as null, so a row about one is red and the rows after it still run)
    const ls = (d) => { try { return readdirSync(d).sort(); } catch { return null; } };
    const modeOf = (f) => { try { return mode(f); } catch { return null; } };
    const sourceJson = () => { try { return JSON.parse(readFileSync(`${UNIT}/addons/sample/source.json`, 'utf8')); } catch { return null; } };
    const did = async (op, p = {}, on = ad) => { const req = randomUUID(); await on.work({ payload: { req, op, ...p } }); return until(() => evs.find((e) => e.req === req)); };
    const v1 = packed('1.0.0');
    const E1 = entryFor(v1.bytes);
    A.files.set(archiveAt(), v1.bytes);
    DECOY.files.set(archiveAt(), v1.bytes);
    eq([ad.capable(), ad.listCapable(), ls(UNIT), A.hits.length], [true, true, [], 0], 'a host that can says so, and has made nothing and fetched nothing for it');

    const r = await did('read', { list: E1 });
    eq([r?.type, r?.op, r?.ok, r?.manifest?.id, r?.manifest?.version, r?.source], ['addon', 'read', true, 'sample', '1.0.0', 'list:sample'], 'read with `list` is answered as a folder\'s read is, its source `list:<id>`');
    eq([typeof r.icon === 'string' && r.icon.startsWith('<svg'), Object.keys(r.sizes ?? {}).sort(), 'view' in r], [true, ['connector', 'icon', 'view'], false], 'with its icon and its files\' sizes, and no view\'s text');
    const hit = A.hits[0];
    const HOSTPKG = JSON.parse(readFileSync('host/package.json', 'utf8'));
    eq([A.hits.length, hit?.method, hit?.url, hit?.headers['user-agent']], [1, 'GET', '/add-ons/sample/sample-1.0.0.tgz', `appideas-orchestratinator/${HOSTPKG.version}`], 'one GET of <base>/add-ons/<id>/<id>-<version>.tgz, as the version that asks');
    eq(Object.keys(hit.headers).filter((k) => !['host', 'connection', 'user-agent', 'accept', 'accept-language', 'accept-encoding', 'sec-fetch-mode'].includes(k)), [], 'and nothing sent with it but what any fetch sends');
    eq([modeOf(FETCHED), modeOf(`${FETCHED}/sample-1.0.0`), ls(`${FETCHED}/sample-1.0.0`), [...new Set((ls(`${FETCHED}/sample-1.0.0`) ?? []).map((n) => modeOf(`${FETCHED}/sample-1.0.0/${n}`)))]], ['700', '700', ['LICENSE', 'README.md', 'addon.json', 'connector.js', 'icon.svg', 'view.html'], ['600']],
      'unpacked into <state>/addon-fetched/<id>-<version>, 0700, its files 0600');
    assert(v1.files.every((f) => { try { return readFileSync(`${FETCHED}/sample-1.0.0/${f.name}`).equals(f.data); } catch { return false; } }), 'each file as the archive holds it, byte for byte');
    assert(!existsSync(`${UNIT}/addons`), 'and nothing is copied into the host\'s add-ons: that is the Add');

    console.log('\nfrom the public list: no address from the work is ever used');
    {
      const n = A.hits.length;
      const evil = `${DECOY.base}${archiveAt()}`;
      const r2 = await did('read', { url: evil, base: DECOY.base, path: evil, list: { ...E1, url: evil, base: DECOY.base, archive: evil, path: `${DECOY.base}/add-ons/sample`, href: evil, host: new URL(DECOY.base).host } });
      eq([r2?.ok, A.hits.slice(n).map((x) => x.url), DECOY.hits.length], [true, ['/add-ons/sample/sample-1.0.0.tgz'], 0], 'a `list` that also names another address, in six fields and beside it: the host fetched from its own base alone, and that address was never asked');
      for (const [what, list] of [
        ['an id that climbs', { ...E1, id: '../../sample' }], ['an id that is an address', { ...E1, id: `${DECOY.base}/x` }], ['a version with a path in it', { ...E1, version: '1.0.0/../../../x' }], ['a version that is not one', { ...E1, version: 'latest' }],
        ['a size past 4 MB', { ...E1, size: ARCHIVE_MOST + 1 }], ['a size of none', { ...E1, size: 0 }], ['a size that is text', { ...E1, size: String(E1.size) }], ['a sum that is not one', { ...E1, sha256: 'zz' }], ['a sum in capitals', { ...E1, sha256: E1.sha256.toUpperCase() }],
        ['no entry at all', null], ['an address in place of an entry', evil],
      ]) {
        const m = A.hits.length;
        const no = await did('read', { list });
        eq([no?.ok, no?.error, A.hits.length - m, DECOY.hits.length], [false, 'addon_invalid', 0, 0], `${what}: addon_invalid, and nothing is fetched`);
      }
      eq(ls(FETCHED), ['sample-1.0.0'], 'and nothing was written anywhere but the one folder');
    }

    console.log('\nfrom the public list: an archive that is not what the list says');
    const gone = () => !ls(FETCHED)?.length;
    {
      await did('read', { list: E1 });
      ad.dropFetched('sample-1.0.0');
      assert(gone(), '(no fetched folder stands)');
      for (const [what, list, words] of [
        ['a byte fewer than the list says', { ...E1, size: E1.size + 1 }, /is \d+ bytes and the list gives \d+/],
        ['a byte more than the list says', { ...E1, size: E1.size - 1 }, /larger than the \d+ bytes the list gives/],
        ['another sha256 than the list says', { ...E1, sha256: E1.sha256.replace(/^./, (c) => (c === '0' ? '1' : '0')) }, /does not have the sha256 the list gives/],
      ]) {
        const no = await did('read', { list });
        assert(no?.ok === false && no.error === 'list_mismatch' && words.test(no.detail ?? '') && gone(), `${what}: list_mismatch, and nothing is unpacked`, no);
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
        ['a file outside any folder', rawTgz([{ path: 'addon.json', data: man.data }]), 'addon_invalid', /not inside a folder named for the add-on\.$/],
        ['two folders', rawTgz([man, { path: 'other/connector.js', data: Buffer.from('x') }]), 'addon_invalid', /holds two folders, sample and other/],
        ['a seventh file', rawTgz([man, ...['a.js', 'b.js', 'c.js', 'd.js', 'e.js', 'f.js'].map((n) => file(n))]), 'addon_invalid', /more than 6 files/],
        ['a file twice', rawTgz([man, file('a.js'), file('A.js')]), 'addon_invalid', /twice/],
        ['bytes that are no archive', Buffer.from('not a gzip file at all'), 'addon_invalid', /not a gzip file/],
        ['an archive cut short', gzipSync(Buffer.concat([Buffer.alloc(512, 1)])), 'addon_invalid', /damaged|ends in the middle/],
        ['a folder named for another add-on', packed('1.0.0', { folder: 'other' }).bytes, 'addon_invalid', /unpacks to a folder named other, not sample/],
        ['no addon.json in it', packed('1.0.0', { drop: ['addon.json'] }).bytes, 'addon_invalid', /no addon\.json/],
        ['a manifest that is not in order', packed('1.0.0', { over: { name: 'x'.repeat(30) } }).bytes, 'addon_invalid', /name is longer than 24/],
        ['a file its manifest names and it does not hold', packed('1.0.0', { drop: ['view.html'] }).bytes, 'addon_invalid', /view\.html, is not in the folder/],
        ['a manifest of another version than the list\'s', packed('2.0.0').bytes, 'list_mismatch', /is sample 2\.0\.0, and the list gives sample 1\.0\.0/],
        ['a manifest of another id than the list\'s', packed('1.0.0', { over: { id: 'other' } }).bytes, 'list_mismatch', /is other 1\.0\.0/],
      ];
      for (const [what, bytes, error, words] of bad) {
        A.files.set(archiveAt(), bytes);
        const no = await did('read', { list: entryFor(bytes) });
        assert(no?.ok === false && no.error === error && words.test(no.detail ?? '') && gone(), `${what}, its size and sum the list's own: ${error}, and no folder is left`, no);
      }
      A.files.set(archiveAt(), v1.bytes);
      eq([existsSync('/x.js'), existsSync(`${UNIT}/x.js`), existsSync(`${FIX}/x.js`)], [false, false, false], 'and nothing was written outside it');
    }

    console.log('\nfrom the public list: its limits on bytes and on time');
    {
      // 5 MB where the list says a few KB: read no further than the list's size.
      A.files.set(archiveAt(), { stream: 5 * 1024 * 1024, every: 10 });
      let t0 = Date.now();
      const big = await did('read', { list: E1 });
      await until(() => A.left !== null, 3000);
      assert(big?.ok === false && big.error === 'list_mismatch' && /larger than/.test(big.detail ?? '') && A.sent < 5 * 1024 * 1024 && A.left > 0 && gone(), 'a 5 MB body for an entry of a few KB is cut off at the entry\'s size: list_mismatch, with most of it never sent', { big, sent: A.sent, left: A.left, ms: Date.now() - t0 });
      // And at the cap, for an entry that says the most there is.
      A.files.set(archiveAt(), { stream: 5 * 1024 * 1024, every: 2 });
      const capped = await did('read', { list: { ...E1, size: ARCHIVE_MOST } });
      await until(() => A.left !== null, 3000);
      assert(capped?.ok === false && capped.error === 'list_mismatch' && A.sent < 5 * 1024 * 1024 && A.left > 0, 'and for an entry of 4 MB, at 4 MB', { capped, sent: A.sent, left: A.left });
      // 30 s when it ships; 600 ms for these two.
      for (const [what, at] of [['begins and stops', { half: v1.bytes }], ['never answers', { silent: true }]]) {
        A.files.set(archiveAt(), at);
        t0 = Date.now();
        const slow = await did('read', { list: E1 });
        const took = Date.now() - t0;
        assert(slow?.ok === false && slow.error === 'list_unreachable' && /did not answer within 0\.6 seconds/.test(slow.detail ?? '') && took >= 550 && took < 5000 && gone(), `a list that ${what} is given up at the limit: list_unreachable`, { slow, took });
      }
      // A slow fetch holds nothing else of add-ons.
      const order = [];
      const slowly = did('read', { list: E1 }).then(() => order.push('read'));
      const synced = did('sync', { addons: [] }).then(() => order.push('sync'));
      await Promise.all([slowly, synced]);
      eq(order, ['sync', 'read'], 'while one is being fetched, a sync is answered without waiting for it');
      for (const status of [301, 302, 307, 308]) {
        A.files.set(archiveAt(), { status, location: `${DECOY.base}${archiveAt()}` });
        const no = await did('read', { list: E1 });
        assert(no?.ok === false && no.error === 'list_unreachable' && new RegExp(`redirect \\(${status}\\)`).test(no.detail ?? '') && DECOY.hits.length === 0 && gone(), `a ${status} to another address is not followed: list_unreachable, and that address is never asked`, { no, decoy: DECOY.hits.length });
      }
      A.files.delete(archiveAt());
      const missing = await did('read', { list: E1 });
      assert(missing?.ok === false && missing.error === 'list_unreachable' && /answered 404/.test(missing.detail ?? ''), 'an archive that is not there: list_unreachable, with what the list answered', missing);
      const dead = await listServer();
      await dead.close();
      const off = new Addons(shim, { env: { ORCH_ADDONS_LIST: dead.base }, dataDir: `${FIX}/unit-list-off` });
      const none = await did('read', { list: E1 }, off);
      assert(none?.ok === false && none.error === 'list_unreachable' && /could not be reached \(ECONNREFUSED\)/.test(none.detail ?? ''), 'nothing answering at the address: list_unreachable', none);
      const m = A.hits.length;
      const untaken = await did('read', { list: E1 }, new Addons(shim, { env: { ORCH_ADDONS_LIST: A.base.replace('127.0.0.1', 'localhost') }, dataDir: `${FIX}/unit-list-off` }));
      eq([untaken?.error, A.hits.length - m], ['list_unreachable', 0], 'an address that is not taken: list_unreachable, and nothing is fetched from it or from the public list');
      const port = fakePort();
      mkdirSync(`${FIX}/unit-list-named`);
      const homeless = new Addons(shim, { env: { ORCH_ADDONS_LIST: A.base, ORCH_ADDONS_DIR: `${FIX}/unit-list-named`, ORCH_ADDON_SECRETS: 'parent', ORCH_ADDON_NODE: process.execPath }, port });
      eq([homeless.capable(), homeless.listCapable(), (await did('read', { list: E1 }, homeless))?.error], [true, false, 'addon_host_cannot'], 'a host with no folder of its own runs add-ons and does not say `addons_list`; asked anyway, it answers that it cannot');
      A.files.set(archiveAt(), v1.bytes);
    }

    console.log('\nfrom the public list: adding it');
    {
      const early = await did('add', { list: E1, expect_id: 'sample' });
      assert(early?.ok === false && early.error === 'addon_changed' && !existsSync(`${UNIT}/addons`), 'an add of one that is not held here is addon_changed, and fetches nothing', early);
      await did('read', { list: E1 });
      const n = A.hits.length;
      const other = await did('add', { list: { ...E1, sha256: 'f'.repeat(64) }, expect_id: 'sample' });
      eq([other?.ok, other?.error], [false, 'addon_changed'], 'nor is one held to another sum than the one asked for');
      const a = await did('add', { list: { ...E1, url: `${DECOY.base}${archiveAt()}` }, expect_id: 'sample' });
      eq([a?.ok, a?.manifest?.version, a?.source, a?.same_source, a?.dropped, A.hits.length - n, DECOY.hits.length], [true, '1.0.0', 'list:sample', false, [], 0, 0], 'add with `list` copies the fetched folder in: its source `list:<id>`, and nothing is fetched for it');
      eq(ls(`${UNIT}/addons/sample`), ['addon.json', 'connector.js', 'icon.svg', 'source.json', 'view.html'], 'the host\'s copy holds the files the manifest names and source.json: the LICENSE and README stay behind');
      eq(sourceJson(), { list: 'sample', version: '1.0.0', sha256: E1.sha256 }, 'source.json is { list, version, sha256 }');
      eq([existsSync(FETCHED), ad.fetched.size], [false, 0], 'and the fetched folder is gone after the add, with the folder that held it');
      const twice = await did('add', { list: E1, expect_id: 'sample' });
      eq(twice?.error, 'addon_changed', 'so a second add of it, with no read between, is addon_changed');

      // A later version from the list is the same source; a folder is not; and the list after a folder is not.
      await did('sync', { addons: [row('sample')] });
      const save = async () => { const s2 = await did('secret', { id: 'sample', keys: ['key'], take: 'once' }); return [s2?.ok, (await ad.secrets.get('sample', 'key')).value]; };
      eq(await save(), [true, SECRET], '(a sensitive value is saved)');
      const v11 = packed('1.1.0');
      const E11 = entryFor(v11.bytes, 'sample', '1.1.0');
      A.files.set(archiveAt('sample', '1.1.0'), v11.bytes);
      await did('read', { list: E11 });
      let up = await did('add', { list: E11, expect_id: 'sample' });
      eq([up?.ok, up?.manifest?.version, up?.same_source, up?.dropped, (await ad.secrets.get('sample', 'key')).value], [true, '1.1.0', true, [], SECRET], 'a later version from the list: the same source, and the saved value is kept');
      eq(sourceJson(), { list: 'sample', version: '1.1.0', sha256: E11.sha256 }, 'its source.json names the new version');
      up = await did('add', { path: `${FIXTURES}/sample`, expect_id: 'sample' });
      eq([up?.ok, up?.same_source, up?.dropped, (await ad.secrets.get('sample', 'key')).value ?? null, typeof sourceJson()?.path], [true, false, ['key'], null, 'string'], 'the same id from a folder: another source, and the value is forgotten');
      eq(await save(), [true, SECRET], '(saved again)');
      await did('read', { list: E11 });
      up = await did('add', { list: E11, expect_id: 'sample' });
      eq([up?.ok, up?.same_source, up?.dropped, (await ad.secrets.get('sample', 'key')).value ?? null], [true, false, ['key'], null], 'and the other way round: the list\'s after a folder\'s is another source too');
      // A source.json that names another add-on's list entry is no source at all.
      writeFileSync(`${UNIT}/addons/sample/source.json`, JSON.stringify({ list: 'other', version: '1.1.0', sha256: E11.sha256 }));
      eq(ad.sourceOf('sample'), null, 'a source.json that names another id\'s entry is not this one\'s source');
      // Its folder deleted by hand, then "Add again…".
      await did('read', { list: E11 });
      await did('add', { list: E11, expect_id: 'sample' });
      eq(await save(), [true, SECRET], '(added from the list, its value saved)');
      const gone = () => rmSync(`${UNIT}/addons/sample`, { recursive: true, force: true });
      const NOTE = `${UNIT}/addon-sources.json`;
      eq(JSON.parse(readFileSync(NOTE, 'utf8')), { sample: 'list:sample' }, 'the host notes where an add-on came from, outside its folder');
      gone();
      await did('read', { list: E11 });
      up = await did('add', { list: E11, expect_id: 'sample' });
      eq([up?.ok, up?.same_source, up?.dropped, (await ad.secrets.get('sample', 'key')).value], [true, true, [], SECRET], 'its folder deleted, and added from the list again: the same source, and its saved value is kept');
      gone();
      up = await did('add', { path: `${FIXTURES}/sample`, expect_id: 'sample' });
      eq([up?.ok, up?.same_source, (await ad.secrets.get('sample', 'key')).value ?? null], [true, false, null], 'its folder deleted, and that id added from somewhere else: another source, and the value is forgotten');
      eq(Object.keys(JSON.parse(readFileSync(NOTE, 'utf8'))).length === 1 && JSON.parse(readFileSync(NOTE, 'utf8')).sample === ad.sourceOf('sample') && !/^list:/.test(ad.sourceOf('sample')), true, 'and the note is the new source');
      // The folder says one thing and the note another: the folder's own word is taken.
      writeFileSync(NOTE, JSON.stringify({ sample: 'list:sample' }));
      assert(!/^list:/.test(ad.sourceOf('sample')), 'while its folder is there, its own source.json is what counts');
      ad.noteSource('sample', ad.sourceOf('sample'));
    }

    console.log('\nfrom the public list: a fetched folder that is never added');
    {
      const now = Date.now();
      await did('read', { list: E1 });
      assert(existsSync(`${FETCHED}/sample-1.0.0`), '(one is fetched and not added)');
      eq([ad.sweepFetched(now + FETCHED_KEEP_MS - 60_000), existsSync(`${FETCHED}/sample-1.0.0`)], [0, true], 'a minute short of a day on, it is still there');
      eq([ad.sweepFetched(now + FETCHED_KEEP_MS + 60_000), existsSync(FETCHED)], [1, false], 'a day on, it is gone, and the folder that held it');
      eq((await did('add', { list: E1, expect_id: 'sample' }))?.error, 'addon_changed', 'and an add of it is addon_changed');
      // The look that finds it: each registration's.
      await did('read', { list: E1 });
      if (ad.fetched.get('sample-1.0.0')) ad.fetched.get('sample-1.0.0').at -= FETCHED_KEEP_MS;
      ad.beat();
      await ad.queue;
      eq([existsSync(FETCHED), ad.fetched.size], [false, 0], 'the host looks at each registration: one a day old goes then');
      // And a new run of the host: whatever an earlier run left.
      await did('read', { list: E1 });
      mkdirSync(`${FETCHED}/.sample-9.9.9.half`, { recursive: true, mode: 0o700 });
      writeFileSync(`${FETCHED}/.sample-9.9.9.half/connector.js`, 'left by a host that was killed');
      eq(ls(FETCHED), ['.sample-9.9.9.half', 'sample-1.0.0'], '(a fetched folder and a half-written one stand)');
      ad = new Addons(shim, opts);
      eq([existsSync(FETCHED), (await did('add', { list: E1, expect_id: 'sample' }))?.error], [false, 'addon_changed'], 'a host that starts removes them all, and adds nothing an earlier run fetched');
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
  const cannot = await ask('read', { path: `${SRC}/sample` });
  assert(cannot?.ok === false && cannot.error === 'addon_host_cannot', 'asked anyway, it answers that it cannot', cannot);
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
  eq(first?.addons, 1, 'a host that has all three says `addons: 1` at registration');
  eq([first?.addons_list, 'addons_list' in bare], [1, false], 'and `addons_list: 1`: it also fetches from the public list; a host that runs no add-ons says neither');
  eq(Object.keys(first ?? {}).filter((k) => !(k in bare)), ['addons', 'addons_list'], 'and those two fields are all its registration has over a host without');
  eq(Object.keys(bare).filter((k) => !(k in (first ?? {}))), [], 'with nothing taken away');
  eq(await say('fl-a', 'ada', 'hello'), 'OK hello', 'a desk takes a message and answers');
  await sleep(1200);
  eq(readdirSync(DATA).filter((n) => /addon/i.test(n)), [], 'no folder and no file of add-ons is made beside the host\'s config');
  eq(LIST.hits, [], 'and the list is asked nothing');
  eq(setsTo(ALPHA), [], 'the desk\'s Claude Code is sent no mcp_set_servers');
  eq(board.events.filter((e) => e.host_id === HOST && (e.type === 'addon' || e.type === 'addon-state')), [], 'the board is sent no add-on event');
  eq(board.secretAsks, [], 'and asked for no secret');
  eq(childrenOf(h.pid).filter((c) => !c.command.includes(STAND_IN)).map((c) => c.command), [], 'the host runs no process but its desk\'s Claude Code');
  assert(!procOf(ALPHA).argv.includes('--mcp-config'), 'which was started with no --mcp-config', procOf(ALPHA).argv);
  eq([procOf(ALPHA).person, procOf(ALPHA).orch], [PERSON, []], '(a desk\'s Claude Code has the person\'s environment, and none of the host\'s)');
  // The person's home and Claude Code's own files as they are before any add-on: read again after every way a connector reaches a desk.
  const personsFiles = () => [readdirSync(HOME).sort(), readFileSync(`${HOME}/.claude.json`, 'utf8'), readdirSync(CLAUDE_HOME).sort(), existsSync(`${CLAUDE_HOME}/settings.json`), existsSync(`${ALPHA}/.claude`), readFileSync(`${ALPHA}/.mcp.json`, 'utf8')];
  const homeBefore = personsFiles();

  /* ───────────── read and add ───────────── */

  console.log('\nreading a folder');
  const REAL_SRC = realpathSync(`${SRC}/sample`);
  {
    const r = await ask('read', { path: `${SRC}/sample` });
    assert(r?.type === 'addon' && r.op === 'read' && r.ok === true, 'read is answered by one `addon` event carrying its req', r && { type: r.type, op: r.op, ok: r.ok });
    assert(r.manifest?.id === 'sample' && r.manifest.name === 'Sample' && r.manifest.server?.tools?.join() === 'echo,whoami,check', 'with the manifest', r.manifest);
    assert(typeof r.icon === 'string' && r.icon.startsWith('<svg'), 'its icon as text', r.icon?.slice(0, 20));
    eq(r.source, REAL_SRC, 'and the folder by its real path, though it was chosen through a link');
    assert(r.source !== `${SRC}/sample`, '(the path asked for was the link)');
    eq(Object.keys(r.sizes ?? {}).sort(), ['connector', 'icon', 'view'], 'and its files\' sizes');
    assert(!('view' in r), 'the view\'s text is not sent for a read');
    assert(!existsSync(STORE), 'nothing is copied');
    const none = await ask('read', { path: `${FIXTURES}/none` });
    assert(none?.ok === false && none.error === 'addon_none', 'a folder with no addon.json is addon_none', none);
    const gone = await ask('read', { path: `${FIX}/no-such-folder` });
    assert(gone?.ok === false && gone.error === 'addon_none', 'so is one that is not there', gone);
    const bad = await ask('read', { path: `${FIXTURES}/invalid` });
    assert(bad?.ok === false && bad.error === 'addon_invalid' && /^id is not lower case letters/.test(bad.detail ?? ''), 'an invalid manifest is addon_invalid, with its first fault as `detail`', bad);
    const link = await ask('read', { path: `${SRC}/linked` });
    assert(link?.ok === false && link.error === 'addon_invalid' && /view\.html is a link/.test(link.detail ?? ''), 'a named file that is a link to a file elsewhere is refused, not read', link);
    assert(!JSON.stringify(link).includes('not the add-on'), 'and what it points at is not in the answer');
  }

  console.log('\nadding one');
  {
    const wrong = await ask('add', { path: `${SRC}/sample`, expect_id: 'something-else' });
    assert(wrong?.ok === false && wrong.error === 'addon_changed' && !existsSync(STORE), 'a folder whose id is not the one expected is addon_changed, and nothing is copied', wrong);
    const a = await ask('add', { path: `${SRC}/sample`, expect_id: 'sample' });
    assert(a?.ok === true && a.op === 'add' && a.manifest?.id === 'sample', 'add is answered with the manifest', a && { ok: a.ok, error: a.error, detail: a.detail });
    assert(typeof a.view === 'string' && a.view.includes('<!doctype html>') && typeof a.icon === 'string', 'the view\'s text and the icon');
    eq([a.source, a.same_source, a.dropped], [REAL_SRC, false, []], 'its source by real path, not the same source as anything, nothing dropped');
    eq([Object.keys(a.sizes ?? {}).sort(), a.sizes?.connector], [['connector', 'icon', 'view'], statSync(`${FIXTURES}/sample/connector.js`).size], 'and its files\' sizes: the connector never goes to the board, so its size is the host\'s word');
    eq(readdirSync(`${STORE}/sample`).sort(), ['addon.json', 'connector.js', 'icon.svg', 'source.json', 'view.html'], 'the host\'s copy holds the files the manifest names and source.json, and nothing else from the folder');
    eq(JSON.parse(readFileSync(`${STORE}/sample/source.json`, 'utf8')).path, REAL_SRC, 'source.json keeps the folder it came from');
    eq(readFileSync(`${STORE}/sample/connector.js`, 'utf8'), readFileSync(`${FIXTURES}/sample/connector.js`, 'utf8'), 'the connector is copied byte for byte');
    eq([mode(STORE), mode(`${STORE}/sample`)], ['700', '700'], 'in folders only the person can open');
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
    eq([mode(SECRETS), JSON.parse(readFileSync(SECRETS, 'utf8'))], ['600', { sample: { key: SECRET } }], 'it is kept in the host\'s own file, mode 600');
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
    assert(s.args.includes(storeReal) && storeReal.startsWith(`${FIX}/hostdata-real/`), 'its folder is given by its real path', s.args.slice(-4));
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
    await saveSecret('sample', { key: SECRET });
    let a = await ask('add', { path: `${SRC}/sample-real`, expect_id: 'sample' });
    eq([a?.ok, a?.same_source, a?.dropped], [true, true, []], 'from the same folder: same_source, nothing dropped');
    eq(JSON.parse(readFileSync(SECRETS, 'utf8')), { sample: { key: SECRET } }, 'and its sensitive value is kept');
    // Its folder deleted while the host runs, and "Try again" pressed.
    assert(await until(() => Object.keys(lastSet(ALPHA) ?? {}).includes('addon-sample')), '(a desk has its tools)', lastSet(ALPHA));
    rmSync(`${STORE}/sample`, { recursive: true, force: true });
    const lost = mark();
    let c = await ask('check', { id: 'sample' });
    eq(c?.state, { code: 'missing' }, 'its folder deleted while the host runs: the first check says missing, not that it does not answer');
    eq(await stateAfter('sample', lost, 'missing'), { code: 'missing' }, 'and the board is told so');
    assert(await until(() => JSON.stringify(lastSet(ALPHA)) === '{}'), 'and its tools leave the desk');
    a = await ask('add', { path: `${SRC}/sample-real`, expect_id: 'sample' });
    eq([a?.ok, a?.same_source, a?.dropped, JSON.parse(readFileSync(SECRETS, 'utf8'))], [true, true, [], { sample: { key: SECRET } }], 'added again from where it came from: the same source, its value kept');
    // One file of it gone, then put back by hand.
    const conn = readFileSync(`${STORE}/sample/connector.js`);
    await until(async () => (await ask('check', { id: 'sample' }))?.state?.code === 'ok');
    rmSync(`${STORE}/sample/connector.js`);
    c = await ask('check', { id: 'sample' });
    writeFileSync(`${STORE}/sample/connector.js`, conn, { mode: 0o600 });
    const again = await ask('check', { id: 'sample' });
    eq([c?.state?.code, again?.state?.code], ['missing', 'ok'], 'its connector alone deleted reads missing too, and the file put back is found at the next press');
    const at = mark();
    a = await ask('add', { path: `${SRC}/impostor`, expect_id: 'sample' });
    eq([a?.ok, a?.same_source, a?.dropped], [true, false, ['key']], 'from another folder that claims the id: not the same source, and the key is dropped');
    assert(!existsSync(SECRETS), 'the value given to the first program is forgotten before the second is copied in');
    eq(await stateAfter('sample', at, 'needs_setting'), { code: 'needs_setting', field: 'key' }, 'so it reads needs_setting');
    eq(JSON.parse(readFileSync(`${STORE}/sample/source.json`, 'utf8')).path, `${SRC}/impostor`, 'and its source is the new folder');
  }

  /* ───────────── confinement, on the fixture that looks ───────────── */

  console.log('\nwhat a connector can see and do');
  const probeRow = (mode, more = {}) => row('probe', { all_floors: true, floors: [], settings: { site: 'svc.example.com', count: 3, flag: false, mode, ...more } });
  const WANT_ENV = { PROBE_KEY: SECRET, PROBE_URL: 'https://svc.example.com/api', PROBE_COUNT: '3', PROBE_FLAG: 'false' };
  {
    const a = await ask('add', { path: `${FIXTURES}/probe`, expect_id: 'probe' });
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
    assert(e?.structured?.env && !('HOME' in e.structured.env) && !('PATH' in e.structured.env) && !('PERSON_SECRET' in e.structured.env), 'no HOME, no PATH, nothing of the person\'s');
    eq(e.structured.argv, ['--permission', `--allow-fs-read=${realpathSync(`${STORE}/probe`)}`, '--disallow-code-generation-from-strings'], 'started under Node\'s permission model, reading its own folder by its real path');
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
    const a = await ask('add', { path: `${FIXTURES}/differs`, expect_id: 'differs' });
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
    await ask('add', { path: `${FIXTURES}/differs`, expect_id: 'differs' });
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
    await ask('add', { path: `${FIXTURES}/probe`, expect_id: 'probe' });
    await ask('sync', { addons: [sampleRow, probeRow('')] });
    await saveSecret('probe', { key: SECRET });
    assert(await until(() => existsSync(SECRETS) && /probe/.test(readFileSync(SECRETS, 'utf8'))), '(the probe is back, with a value saved)');
    rmSync(`${STORE}/probe`, { recursive: true, force: true });
    await sleep(400);   // past NEW_MS: a sync leaves alone what was added a moment before it
    await ask('sync', { addons: [sampleRow] });
    assert(!existsSync(SECRETS) && !/probe/.test(readFileSync(`${DATA}/addon-sources.json`, 'utf8')), 'an add-on whose folder was already gone, no longer on the board: its saved value is forgotten all the same');
    // Put back for the rows below.
    await ask('add', { path: `${FIXTURES}/probe`, expect_id: 'probe' });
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
    const STARTS_DIR = `${FIX}/hostdata/addon-starts`;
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
    eq([left?.files?.length, left?.files?.[0]?.mode?.toString(8), Object.keys(left?.defs ?? {}).sort().join()], [1, '600', 'addon-probe,addon-sample'], '(the fixture: the other desk\'s Claude Code started with a file too, and ended)', left);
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
    const v1 = packed('1.0.0');
    const E1 = entryFor(v1.bytes);
    const ls = (d) => { try { return readdirSync(d).sort(); } catch { return null; } };
    const json = (f) => { try { return JSON.parse(readFileSync(f, 'utf8')); } catch { return null; } };
    LIST.files.set(archiveAt(), v1.bytes);
    eq(LIST.hits, [], 'through every row above, no host asked the list anything');
    let lh = startHost(LISTED);
    await registered(LISTED);
    const r = await ask('read', { list: { ...E1, url: 'http://198.51.100.7/sample.tgz' } });
    eq([r?.ok, r?.source, r?.manifest?.version, LIST.hits.map((x) => x.url)], [true, 'list:sample', '1.0.0', ['/add-ons/sample/sample-1.0.0.tgz']], 'a `list` read through the host\'s own work: fetched from its own base, and read');
    eq([existsSync(FETCHED) && mode(FETCHED), ls(FETCHED)], ['700', ['sample-1.0.0']], 'into its folder beside the host\'s config');
    const a = await ask('add', { list: E1, expect_id: 'sample' });
    eq([a?.ok, a?.source, typeof a?.view, json(`${STORE}/sample/source.json`), existsSync(FETCHED), LIST.hits.length], [true, 'list:sample', 'string', { list: 'sample', version: '1.0.0', sha256: E1.sha256 }, false, 1],
      'and added from it: the view\'s text for the board, source.json as { list, version, sha256 }, the fetched folder gone, nothing fetched twice');
    const at = mark();
    await ask('sync', { addons: [row('sample')] });
    eq(await stateAfter('sample', at, 'needs_setting'), { code: 'needs_setting', field: 'key' }, 'it is an add-on like any other: its first state asks for its setting');
    // One fetched and never added, and a host that stops and starts.
    const v2 = packed('1.2.0');
    const E2 = entryFor(v2.bytes, 'sample', '1.2.0');
    LIST.files.set(archiveAt('sample', '1.2.0'), v2.bytes);
    const r2 = await ask('read', { list: E2 });
    eq([r2?.ok, ls(FETCHED)], [true, ['sample-1.2.0']], '(a later version is read, and not added)');
    await stopHost(lh);
    assert(existsSync(`${FETCHED}/sample-1.2.0`), '(a host that stops leaves it)');
    lh = startHost(LISTED);
    await registered(LISTED, board.registrations.length);
    eq([existsSync(FETCHED), /removed 1 add-on an earlier run fetched from the list and never added/.test(lh.log)], [false, true], 'the next run of the host removes it at its start, and says so in its log');
    const late = await ask('add', { list: E2, expect_id: 'sample' });
    eq([late?.ok, late?.error, json(`${STORE}/sample/addon.json`)?.version], [false, 'addon_changed', '1.0.0'], 'an add of what the earlier run fetched is addon_changed, and the one that is added is untouched');
    await ask('remove', { id: 'sample' });
    eq(readdirSync(DATA).filter((n) => /addon/i.test(n)), [], 'removed, no folder and no file of add-ons is left');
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
    const opened = await until(() => starts().slice(upFrom).find((x) => x.cwd === BETA && alive(x.pid)) ?? null);
    assert(!!opened, '(the fixture: a desk opened on a host with no add-on has its Claude Code running)');
    // Added while the store is away: the folder is new to this host, so what the store holds for the id is not its to keep.
    away = false;
    await ask('add', { path: `${SRC}/sample-real`, expect_id: 'sample' });
    await ask('add', { path: `${FIXTURES}/probe`, expect_id: 'probe' });
    assert(existsSync(`${FIX}/app-addons/sample/addon.json`), 'its files go in the folder it was told');
    assert(asked.some((m) => m.op === 'delete' && m.addon === 'sample' && !('key' in m)), 'a first add from a folder forgets whatever the store held under that id', asked.filter((m) => m.op === 'delete'));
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
    const born = starts().slice(was).find((x) => x.cwd === ALPHA);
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
} finally {
  // For whoever reads a red: each host's own log, kept where ADDON_HOST_TEST_LOGS names a folder.
  if (process.env.ADDON_HOST_TEST_LOGS) writeFileSync(join(process.env.ADDON_HOST_TEST_LOGS, 'events.json'), JSON.stringify(board.events, null, 1));
  if (process.env.ADDON_HOST_TEST_LOGS) hosts.forEach((x, i) => writeFileSync(join(process.env.ADDON_HOST_TEST_LOGS, `addon-host-${i}.log`), x.log));
  tidy();
}

console.log(failures ? `\n${failures} failing` : '\nall passing');
process.exit(failures ? 1 : 0);
