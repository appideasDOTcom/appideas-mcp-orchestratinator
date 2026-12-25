// Add-ons, both halves from this one tree: the real board (src/server.js,
// the routes a page calls) and a real host (host/index.js) that the board
// reaches by its work line, with a stand-in Claude Code behind the host's
// one desk.
//
// test/addons.mjs proves the board against a stand-in host, and
// test/addon-host.mjs the host against a stand-in board. Each stand-in is
// what its author believed the other half says, and the two were written
// apart: the host's first cut had the door's answer in another shape and
// sent a sync as changes where the board sends the whole list, and both
// suites were green. So these rows are the ones that need both to be real:
// a read's answer passing the board's own check, a sensitive value going
// through the door into the host's file and into no file of the board's,
// a state the host said reaching the row a page reads, a desk's tools
// following the row, and what a new run of the host is told by itself.
//
// Nothing here is a real Claude Code or a real service: the sample add-on
// (test/fixtures/addons/sample) answers from its settings alone.
//
// The public list (0.20 Stage 2) is the last section, and the same reason
// over again with a third party to it: the add-ons repository's own tools
// pack its template into a scratch folder, a stand-in on 127.0.0.1 serves
// that folder as raw.githubusercontent.com serves the repository, and the
// board and the host, each told the stand-in's address by ORCH_ADDONS_LIST,
// read and fetch from it. The repository is the folder beside this one
// (or ORCH_ADDONS_REPO). Where it is not there, this tree's own fixture is
// packed with the host's copy of the list's packer, and the rows say so.
// The real list is never asked.
//
//   npm run test:addon-both        ADDON_BOTH_TEST_PORT, when 8909 is taken
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';
import { chmodSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, normalize, resolve } from 'node:path';

process.env.ORCH_TMUX = '/nonexistent/orch-suite-has-no-tmux';
process.env.ORCH_CANARY = 'off';
for (const k of ['ORCH_ADDONS_DIR', 'ORCH_ADDON_SECRETS', 'ORCH_ADDON_NODE', 'ORCH_HOST_SUPERVISOR', 'ORCH_ADDONS_LIST', 'ORCH_ADDON_FETCH_MS']) delete process.env[k];
const PORT = Number(process.env.ADDON_BOTH_TEST_PORT ?? 8909);
const B = `http://127.0.0.1:${PORT}`;
const KEY = 'both-shared-key';
mkdirSync('./data', { recursive: true });
const FIX = join(realpathSync('./data'), `addon-both-${process.pid}`);
process.env.ORCH_HOST_SCOPE_CEILING = FIX;
const HOME = `${FIX}/home`; const CLAUDE_HOME = `${HOME}/.claude`; const DESK = `${FIX}/desks/alpha`; const DATA = `${FIX}/hostdata`;
const CONTROLS = `${FIX}/controls.log`; const STARTS = `${FIX}/starts.log`; const REPLIES = `${FIX}/replies.log`;
const FIXTURES = realpathSync('./test/fixtures/addons');
const SECRET = 'k-BOTH-SECRET-41c7';
let failures = 0;
const assert = (c, m, got) => { console.log(`  ${c ? '✓' : '✗'} ${m}${c || got === undefined ? '' : `  (got ${JSON.stringify(got)?.slice(0, 700)})`}`); if (!c) failures++; };
const eq = (a, b, m) => assert(JSON.stringify(a) === JSON.stringify(b), m, a);
const until = async (fn, ms = 20000) => { const stop = Date.now() + ms; for (;;) { const v = await fn(); if (v) return v; if (Date.now() > stop) return null; await sleep(150); } };
const lines = (f) => (existsSync(f) ? readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
const api = async (method, path, body) => { const r = await fetch(`${B}${path}`, { method, headers: body === undefined ? {} : { 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }); const text = await r.text(); let json = null; try { json = JSON.parse(text); } catch { /* not JSON */ } return { status: r.status, body: json ?? text }; };
const post = (p, b) => api('POST', p, b);
const row = async (id = 'sample') => (await api('GET', '/api/addons')).body.addons?.find((a) => a.id === id) ?? null;
const stateIs = (code, id = 'sample', ms = 20000) => until(async () => { const r = await row(id); return r?.state?.code === code ? r.state : null; }, ms);

for (const d of [DESK, `${CLAUDE_HOME}/sessions`, DATA, `${FIX}/src`]) mkdirSync(d, { recursive: true });
writeFileSync(`${HOME}/.claude.json`, '{"projects":{}}\n');
writeFileSync(`${DESK}/.mcp.json`, JSON.stringify({ mcpServers: { orchestratinator: { type: 'http', url: `${B}/mcp`, headers: { 'X-Channel': 'alpha', 'X-Agent': 'dev', 'X-Orchestratinator-Key': KEY } } } }, null, 2));
cpSync(`${FIXTURES}/sample`, `${FIX}/src/sample`, { recursive: true });
cpSync(`${FIXTURES}/sample`, `${FIX}/src/impostor`, { recursive: true });
// A Claude Code that is only what these rows read: it takes mcp_set_servers, and one message a turn.
writeFileSync(`${FIX}/claude.cjs`, [
  `const fs = require('fs'); const path = require('path'); const { randomUUID } = require('crypto');`,
  `const argv = process.argv.slice(2);`,
  `if (argv[0] === 'agents') { process.stdout.write('[]'); process.exit(0); }`,
  `if (argv[0] === '--version') { process.stdout.write('2.1.357 (Claude Code)\\n'); process.exit(0); }`,
  `if (argv[0] === 'auth') { process.stdout.write(JSON.stringify({ loggedIn: true, authMethod: 'claude.ai' }) + '\\n'); process.exit(0); }`,
  `if (argv[0] !== '-p') process.exit(2);`,
  `const i = argv.indexOf('--resume'); const id = i >= 0 ? argv[i + 1] : randomUUID(); const cwd = process.cwd();`,
  `fs.appendFileSync(${JSON.stringify(STARTS)}, JSON.stringify({ pid: process.pid, cwd, argv }) + '\\n');`,
  `const sfile = path.join(${JSON.stringify(CLAUDE_HOME)}, 'sessions', process.pid + '.json');`,
  `fs.writeFileSync(sfile, JSON.stringify({ pid: process.pid, sessionId: id, cwd, kind: 'interactive', entrypoint: 'sdk-cli', startedAt: Date.now() }));`,
  `const leave = (c) => { try { fs.unlinkSync(sfile); } catch {} process.exit(c); }; process.on('SIGTERM', () => leave(143));`,
  `const dir = path.join(${JSON.stringify(CLAUDE_HOME)}, 'projects', cwd.replace(/[^A-Za-z0-9]/g, '-')); const out = (o) => process.stdout.write(JSON.stringify(o) + '\\n');`,
  `const rec = (o) => { fs.mkdirSync(dir, { recursive: true }); fs.appendFileSync(path.join(dir, id + '.jsonl'), JSON.stringify(o) + '\\n'); };`,
  `let n = 0; let msgs = 0; let dynamic = {};`,
  `require('readline').createInterface({ input: process.stdin }).on('line', (line) => { let r; try { r = JSON.parse(line); } catch { return; }`,
  `  if (r.type === 'control_request') { const q = r.request || {}; fs.appendFileSync(${JSON.stringify(CONTROLS)}, JSON.stringify({ pid: process.pid, msgs, ...q }) + '\\n');`,
  `    let response = {}; if (q.subtype === 'mcp_set_servers') { const next = q.servers || {}; response = { added: Object.keys(next).filter((k) => !dynamic[k]), removed: Object.keys(dynamic).filter((k) => !next[k]), errors: {} }; dynamic = next; }`,
  `    out({ type: 'control_response', response: { subtype: 'success', request_id: r.request_id, response } }); return; }`,
  `  if (r.type !== 'user') return; msgs++; const text = typeof r.message?.content === 'string' ? r.message.content : ''; const k = ++n;`,
  `  out({ type: 'command_lifecycle', command_uuid: r.uuid, state: 'queued' });`,
  `  out({ type: 'system', subtype: 'init', session_id: id, model: 'claude-haiku-5-5', permissionMode: 'auto', claude_code_version: '2.1.357' });`,
  `  out({ type: 'user', uuid: r.uuid, isReplay: true, message: { role: 'user', content: text } });`,
  `  const reply = 'HAS ' + Object.keys(dynamic).sort().join(',');`,
  `  rec({ type: 'user', uuid: 'u' + k, timestamp: new Date().toISOString(), message: { role: 'user', content: text } });`,
  `  rec({ type: 'assistant', uuid: 'a' + k, timestamp: new Date().toISOString(), message: { role: 'assistant', model: 'claude-haiku-5-5', content: [{ type: 'text', text: reply }] } });`,
  `  out({ type: 'assistant', message: { content: [{ type: 'text', text: reply }] } });`,
  `  fs.appendFileSync(${JSON.stringify(REPLIES)}, JSON.stringify({ text, reply }) + '\\n');`,
  `  out({ type: 'result', subtype: 'success', is_error: false, result: reply, session_id: id }); out({ type: 'command_lifecycle', command_uuid: r.uuid, state: 'completed' });`,
  `});`,
  `process.stdin.on('end', () => leave(0));`,
].join('\n'));
writeFileSync(`${FIX}/claude`, `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(`${FIX}/claude.cjs`)} "$@"\n`);
chmodSync(`${FIX}/claude`, 0o755);

/* The list: a folder laid out as the add-ons repository is, and a stand-in that serves it and keeps what it was asked. */
const ROOT = `${FIX}/list-root`;
mkdirSync(ROOT);
const LIST = { hits: [] };
const listSrv = createServer((req, res) => {
  LIST.hits.push({ method: req.method, url: req.url, headers: req.headers });
  const file = normalize(join(ROOT, decodeURIComponent(req.url.split('?')[0])));
  if (req.method !== 'GET' || !file.startsWith(`${ROOT}/`) || !existsSync(file) || !statSync(file).isFile()) { res.writeHead(404); res.end('404: Not Found'); return; }
  const bytes = readFileSync(file);
  res.writeHead(200, { 'content-type': file.endsWith('.json') ? 'text/plain; charset=utf-8' : 'application/octet-stream', 'content-length': bytes.length });
  res.end(bytes);
});
await new Promise((ok) => listSrv.listen(0, '127.0.0.1', ok));
LIST.base = `http://127.0.0.1:${listSrv.address().port}`;
const REPO = process.env.ORCH_ADDONS_REPO || resolve('..', 'orchestratinator-add-ons');
const BY_REPO = existsSync(join(REPO, 'tools', 'pack.mjs')) && existsSync(join(REPO, 'template', 'addon.json'));
/**
 * Publish a version of the sample into ROOT: its archive, and index.json.
 * By the repository's own tools/pack.mjs on its template (the author's
 * name filled in, as its README asks: the tool refuses the template's own
 * "Your name"), which starts the connector the way the app does before it
 * packs. Without the repository, by the host's copy of the list's packer
 * on this tree's fixture, the index line written as indexEntry writes it.
 * Answers the archive's sha256 and how many tools its manifest names.
 */
async function publish(version, over = {}) {
  const from = `${FIX}/src/for-the-list`;
  rmSync(from, { recursive: true, force: true });
  cpSync(BY_REPO ? join(REPO, 'template') : `${FIXTURES}/sample`, from, { recursive: true });
  const m = { ...JSON.parse(readFileSync(`${from}/addon.json`, 'utf8')), version, ...over };
  m.author = { ...m.author, name: 'APPideas' };
  writeFileSync(`${from}/addon.json`, `${JSON.stringify(m, null, 2)}\n`);
  const archive = `${ROOT}/add-ons/${m.id}/${m.id}-${version}.tgz`;
  if (BY_REPO) {
    const r = spawnSync(process.execPath, [join(REPO, 'tools', 'pack.mjs'), from, '--root', ROOT], { encoding: 'utf8', windowsHide: true, timeout: 60000 });
    if (r.status !== 0) throw new Error(`tools/pack.mjs: ${r.status} ${r.stderr || r.stdout}`);
  } else {
    const { packTgz } = await import('../host/addon-tar.js');
    for (const [name, text] of [['LICENSE', 'GPL-3.0-only\n'], ['README.md', '# Sample\n']]) writeFileSync(`${from}/${name}`, text);
    const names = ['addon.json', m.server.entry_point, m.view.entry_point, m.icon, 'LICENSE', 'README.md'];
    const bytes = packTgz(names.map((name) => ({ name, data: readFileSync(`${from}/${name}`) })), m.id);
    rmSync(`${ROOT}/add-ons/${m.id}`, { recursive: true, force: true });
    mkdirSync(`${ROOT}/add-ons/${m.id}`, { recursive: true });
    writeFileSync(archive, bytes);
    writeFileSync(`${ROOT}/index.json`, `${JSON.stringify({ index: 1, addons: [{ id: m.id, name: m.name, version, description: m.description, author: m.author, license: m.license, icon: readFileSync(`${from}/${m.icon}`, 'utf8'), sites: m.sites ?? [], server: true, tools: m.server.tools.length, view: true, compatibility: m.compatibility, path: `add-ons/${m.id}`, archive: `${m.id}-${version}.tgz`, size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') }] }, null, 2)}\n`);
  }
  return { sha256: createHash('sha256').update(readFileSync(archive)).digest('hex'), tools: m.server.tools.length, from };
}

const procs = [];
const start = (args, env) => { const p = spawn(process.execPath, args, { env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] }); p.log = ''; p.stdout.on('data', (d) => { p.log += d; }); p.stderr.on('data', (d) => { p.log += d; }); procs.push(p); return p; };
const stop = async (p) => { if (p.exitCode !== null || p.signalCode !== null) return; const done = new Promise((ok) => p.once('exit', ok)); p.kill('SIGTERM'); await Promise.race([done, sleep(10000)]); if (p.exitCode === null && p.signalCode === null) p.kill('SIGKILL'); };
const hostEnv = { HOME, ORCH_CLAUDE_HOME: CLAUDE_HOME, ORCH_URL: B, ORCH_AUTH_TOKEN: KEY, ORCH_HOST_ROOTS: `${FIX}/desks`, ORCH_HOST_ID: 'both-mac', ORCH_HOST_NAME: 'Both Mac', ORCH_HOST_CLAUDE: `${FIX}/claude`, ORCH_HOST_WATCH_MS: '300', ORCH_HOST_CONFIG: `${DATA}/host.json`, ORCH_HOST_SEATS: `${FIX}/seats`, ORCH_DESK_PIDS_DIR: `${FIX}/pids`, ORCH_HOST_HEARTBEAT_MS: '2000', ORCH_STOP_GRACE_MS: '2000', ORCH_ADDONS_LIST: LIST.base };
const tidy = () => { for (const p of procs) { try { p.kill('SIGKILL'); } catch { /* gone */ } } for (const s of lines(STARTS)) { try { process.kill(s.pid, 'SIGKILL'); } catch { /* gone */ } } try { listSrv.closeAllConnections(); listSrv.close(); } catch { /* not listening */ } rmSync(FIX, { recursive: true, force: true }); };
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { tidy(); process.exit(130); });

let server; let host;
try {
  console.log('both halves: the real board and the real host');
  server = start(['src/server.js'], { PORT: String(PORT), HOST: '127.0.0.1', DB_PATH: `${FIX}/board.db`, ORCH_AUTH_TOKEN: KEY, ORCH_RELAY_SECRET: 'd'.repeat(64), ORCH_ADDONS_LIST: LIST.base });
  assert(await until(async () => { try { return (await fetch(`${B}/health`)).ok; } catch { return false; } }), 'the board is up');
  host = start(['host/index.js'], hostEnv);
  const can = await until(async () => (await api('GET', '/api/addons')).body?.can_add?.find((h) => h.host_id === 'both-mac') ?? null);
  assert(!!can, 'the host registered, and the board lists it as a computer an add-on can be added on', (await api('GET', '/api/addons')).body);
  await sleep(2500);
  assert(!existsSync(`${DATA}/addons`) && !/add-on/i.test(host.log), 'with none added, two registrations in, the host was asked nothing and made nothing', host.log.split('\n').filter((l) => /add-on/i.test(l)));

  console.log('\nread, add, a key');
  const src = `${FIX}/src/sample`;
  let r = await post('/api/addons/read', { host_id: 'both-mac', path: src });
  assert(r.status === 200 && r.body.id === 'sample' && Array.isArray(r.body.says), 'POST /api/addons/read: the host\'s answer passes the board\'s own validation', r);
  eq(r.body.says?.map((s) => s.kind), ['program', 'tools', 'site', 'window'], 'what the Add screen says');
  r = await post('/api/addons/add', { host_id: 'both-mac', path: src, floors: ['alpha'] });
  assert(r.status === 200 && r.body.id === 'sample' && r.body.host_id === 'both-mac', 'POST /api/addons/add: taken', r);
  eq(r.body.state, { code: 'needs_setting', field: 'key' }, 'its row reads needs_setting, the field named, as the host said in its sync\'s answer');
  eq(readdirSync(`${DATA}/addons/sample`).sort(), ['addon.json', 'connector.js', 'icon.svg', 'source.json', 'view.html'], 'the host holds its files');
  r = await post('/api/addons/set', { id: 'sample', settings: { greeting: 'Hi', key: SECRET } });
  assert(r.status === 200, 'POST /api/addons/set with a sensitive value', r);
  const kept = await until(() => { try { return JSON.parse(readFileSync(`${DATA}/addon-secrets.json`, 'utf8')); } catch { return null; } }, 3000);
  eq(kept, { sample: { key: SECRET } }, 'the value came through the door and is in the host\'s file');
  const dbBytes = Buffer.concat(readdirSync(FIX).filter((f) => f.startsWith('board.db')).map((f) => readFileSync(`${FIX}/${f}`)));
  assert(dbBytes.length > 0 && !dbBytes.includes(SECRET), 'and in no file of the board\'s database', dbBytes.length);
  eq(r.body.settings?.find?.((s) => s.key === 'key')?.set ?? r.body.settings?.key?.set ?? 'see row', true, 'the board marks the setting as set (from the host\'s `set`)');
  eq(await stateIs('ok'), { code: 'ok' }, 'its check ran on the saved setting, and the row reads ok');

  console.log('\na view\'s call, Try again, a refused key');
  r = await post('/api/addons/call', { id: 'sample', tool: 'echo', arguments: { text: 'both' } });
  eq([r.status, r.body.ok, r.body.content?.[0]?.text, r.body.structured], [200, true, 'Hi, both', { said: 'Hi, both' }], 'POST /api/addons/call: the tool\'s answer');
  r = await post('/api/addons/check', { id: 'sample' });
  eq([r.status, r.body.state], [200, { code: 'ok' }], 'POST /api/addons/check: ok');
  await post('/api/addons/set', { id: 'sample', settings: { key: 'bad' } });
  eq(await stateIs('refused'), { code: 'refused', field: 'key' }, 'a key its service refuses: refused, the setting named');
  await post('/api/addons/set', { id: 'sample', settings: { key: 'down' } });
  eq(await stateIs('unreachable'), { code: 'unreachable', host: 'example.com' }, 'a service that is away: unreachable, the host named');
  await post('/api/addons/set', { id: 'sample', settings: { key: SECRET } });
  await stateIs('ok');

  console.log('\na desk on its floor');
  r = await post('/api/floor/chat', { channel: 'alpha', agent: 'dev', text: 'what do you have' });
  const reply = await until(() => lines(REPLIES).at(-1)?.reply ?? null);
  eq([r.status, reply], [200, 'HAS addon-sample'], 'a desk on the floor it was added to has its server in its first turn');
  const sent = lines(CONTROLS).filter((c) => c.subtype === 'mcp_set_servers');
  eq([sent.length, sent[0]?.msgs, sent[0]?.servers?.['addon-sample']?.env], [1, 0, { SAMPLE_GREETING: 'Hi', SAMPLE_KEY: SECRET }], 'handed over once, before its first message, with the settings from both places');
  await post('/api/addons/set', { id: 'sample', on: false });
  assert(await until(() => JSON.stringify(lines(CONTROLS).filter((c) => c.subtype === 'mcp_set_servers').at(-1)?.servers) === '{}'), 'turned off on the board, its tools leave the desk');
  eq((await row())?.state, { code: 'off' }, 'and the row reads off');
  await post('/api/addons/set', { id: 'sample', on: true });
  assert(await until(() => !!lines(CONTROLS).filter((c) => c.subtype === 'mcp_set_servers').at(-1)?.servers?.['addon-sample']), 'turned on, they are back');

  const listed = await api('GET', '/api/addons');
  assert(listed.status === 200 && !JSON.stringify(listed.body).includes(SECRET), 'the list a page reads never carries the value', listed.status);
  assert(!server.log.includes(SECRET) && !host.log.includes(SECRET), 'and neither the board\'s log nor the host\'s has it');

  console.log('\na new run of the host');
  await stop(host);
  host = start(['host/index.js'], hostEnv);
  assert(await until(() => /add-on sample: checked, ok/.test(host.log)), 'the board tells a new run its rows by itself, and the host checks each once', host.log.split('\n').filter((l) => /add-on/.test(l)));
  eq(await stateIs('ok'), { code: 'ok' }, 'the row reads ok again');
  await sleep(4500);
  eq(host.log.split('checked,').length - 1, 1, 'and two registrations later it has not been checked again');

  console.log('\nreplace, and remove');
  await post('/api/addons/read', { host_id: 'both-mac', path: src });
  r = await post('/api/addons/add', { host_id: 'both-mac', path: src });
  assert(r.status === 200 && existsSync(`${DATA}/addon-secrets.json`), 'replaced from the same folder: its key is kept', r);
  r = await post('/api/addons/read', { host_id: 'both-mac', path: `${FIX}/src/impostor` });
  eq(r.body.replaces?.same_source, false, 'another folder claiming the id is read as not the same source');
  r = await post('/api/addons/add', { host_id: 'both-mac', path: `${FIX}/src/impostor` });
  assert(r.status === 200 && !existsSync(`${DATA}/addon-secrets.json`), 'and added, its key is gone from the host', r);
  eq((await stateIs('needs_setting')), { code: 'needs_setting', field: 'key' }, 'so the row asks for it again');
  r = await post('/api/addons/remove', { id: 'sample' });
  assert(r.status === 200 && await until(() => readdirSync(DATA).filter((n) => /addon/i.test(n)).length === 0), 'POST /api/addons/remove: nothing of it is left on the host', readdirSync(DATA));
  // The gap named for the host to close: a copy the board has no row for.
  cpSync(`${FIXTURES}/differs`, `${DATA}/addons/differs`, { recursive: true });
  await post('/api/addons/read', { host_id: 'both-mac', path: src });
  r = await post('/api/addons/add', { host_id: 'both-mac', path: src, floors: ['alpha'] });
  assert(r.status === 200 && await until(() => !existsSync(`${DATA}/addons/differs`)), 'files the board has no row for go at the next sync it sends', existsSync(`${DATA}/addons`) ? readdirSync(`${DATA}/addons`) : null);

  console.log(`\nthe public list, end to end (${BY_REPO ? 'the repository\'s template, packed by its own tools/pack.mjs' : 'NOT the repository\'s tools, which are not beside this tree: the fixture, packed by the host\'s copy of them'})`);
  {
    const board = await import('../src/addon-list.js');
    const hostSide = await import('../host/addons.js');
    const tried = [undefined, '', 'http://127.0.0.1:9000/', 'http://127.0.0.1:9000/a/b//', 'https://lists.example.com/mine', 'http://localhost:9000', 'http://10.0.0.5:9000', 'http://lists.example.com', 'ftp://127.0.0.1/x', 'https://u:p@lists.example.com', 'https://lists.example.com/?to=x', 'https://lists.example.com/#x', 'nowhere'];
    eq([hostSide.LIST_BASE, hostSide.ARCHIVE_MOST, tried.map((v) => hostSide.listBase({ ORCH_ADDONS_LIST: v }))], [board.LIST_BASE, board.ARCHIVE_MOST, tried.map((v) => board.listBase({ ORCH_ADDONS_LIST: v }))], 'the host and the board hold one address for the list, one limit on an archive, and one rule for an address that replaces it');
    eq(LIST.hits, [], 'through every row above, neither the board nor the host asked the list anything');
    await post('/api/addons/remove', { id: 'sample' });
    assert(await until(() => readdirSync(DATA).filter((n) => /addon/i.test(n)).length === 0), '(the folder\'s sample is removed first: the list\'s has the same id)');
    const one = await publish('1.0.0');
    const ls = (d) => { try { return readdirSync(d).sort(); } catch { return null; } };
    const json = (f) => { try { return JSON.parse(readFileSync(f, 'utf8')); } catch { return null; } };
    const urls = () => LIST.hits.map((h) => h.url);
    const entry = async () => (await api('GET', '/api/addons/list')).body.list?.find((e) => e.id === 'sample') ?? null;

    let e = await entry();
    eq([e?.version, e?.server, e?.tools, e?.view, e?.needs, e?.added, e?.update, e?.page, typeof e?.icon === 'string' && e.icon.startsWith('data:image/svg+xml;base64,')], ['1.0.0', true, one.tools, true, null, null, false, 'https://github.com/appideasDOTcom/orchestratinator-add-ons/tree/main/add-ons/sample', true],
      'GET /api/addons/list: the index the list\'s tools wrote passes the board\'s own reading of it, entry and icon');
    eq(urls(), ['/index.json'], 'and only the index has been asked for: no archive is fetched to draw the list');

    r = await post('/api/addons/read', { host_id: 'both-mac', list: 'sample' });
    eq([r.status, r.body.id, r.body.version, r.body.says?.map((x) => x.kind), r.body.replaces, r.body.host_id, r.body.computer], [200, 'sample', '1.0.0', ['program', 'tools', 'site', 'window'], null, 'both-mac', 'Both Mac'], 'POST /api/addons/read with `list`: the host fetched the archive, held it to the list\'s sum, unpacked it and read it, and the board took its answer');
    eq([urls(), ls(`${DATA}/addon-fetched`), existsSync(`${DATA}/addons`)], [['/index.json', '/add-ons/sample/sample-1.0.0.tgz'], ['sample-1.0.0'], false], 'one GET of the archive, by the host; unpacked beside its config, and nothing added yet');
    r = await post('/api/addons/add', { host_id: 'both-mac', list: 'sample', floors: ['alpha'] });
    eq([r.status, r.body.id, r.body.version, r.body.host_id, r.body.state], [200, 'sample', '1.0.0', 'both-mac', { code: 'needs_setting', field: 'key' }], 'POST /api/addons/add with `list`: added, and its row asks for its setting');
    eq([ls(`${DATA}/addons/sample`), json(`${DATA}/addons/sample/source.json`), existsSync(`${DATA}/addon-fetched`), urls().length], [['addon.json', 'connector.js', 'icon.svg', 'source.json', 'view.html'], { list: 'sample', version: '1.0.0', sha256: one.sha256 }, false, 2],
      'the host holds its files, with where they came from; the fetched folder is gone; and the add fetched nothing');
    await post('/api/addons/set', { id: 'sample', settings: { greeting: 'Hi', key: SECRET } });
    eq(await stateIs('ok'), { code: 'ok' }, 'its key saved, its connector (the list\'s own) answers its check: ok');
    r = await post('/api/addons/call', { id: 'sample', tool: 'echo', arguments: { text: 'list' } });
    eq([r.status, r.body.ok, r.body.content?.[0]?.text], [200, true, 'Hi, list'], 'and a tool of it answers');
    assert(await until(() => lines(CONTROLS).filter((c) => c.subtype === 'mcp_set_servers').at(-1)?.servers?.['addon-sample']?.env?.SAMPLE_KEY === SECRET), 'the desk on its floor is handed its connector, with the key');
    e = await entry();
    eq([e?.added, e?.update], [{ version: '1.0.0', host_id: 'both-mac' }, false], 'the list shows it added, with no update');

    console.log('\nthe public list: a later version');
    const two = await publish('1.1.0', { sites: ['example.com', 'example.org'] });
    e = await entry();
    eq([e?.version, e?.update, urls().filter((u) => u === '/index.json').length], ['1.0.0', false, 1], 'inside the board\'s 10 minutes it has not looked again');
    // The copy it holds names an archive that has left the list.
    r = await post('/api/addons/read', { id: 'sample', list: 'sample' });
    eq([r.status, r.body.code, r.body.computer, urls().at(-1)], [409, 'list_unreachable', 'Both Mac', '/add-ons/sample/sample-1.0.0.tgz'], 'a read by that copy asks for the archive that was replaced: 409 list_unreachable, naming the computer');
    e = await entry();
    eq([e?.version, e?.added, e?.update], ['1.1.0', { version: '1.0.0', host_id: 'both-mac' }, true], 'which let the copy go: the list read again has the new version, and an update for the one added');
    r = await post('/api/addons/read', { id: 'sample', list: 'sample', host_id: 'some-other-computer' });
    eq([r.status, r.body.version, r.body.host_id, r.body.replaces?.version, r.body.replaces?.same_source, r.body.replaces?.says?.length, r.body.says?.length, r.body.settings?.find((x) => x.key === 'key')?.set], [200, '1.1.0', 'both-mac', '1.0.0', true, 4, 5, true],
      'the update\'s read goes to the computer it is on whatever is named, and says what it replaces, what that one asked for, the site this one adds, and that the key will be kept');
    r = await post('/api/addons/add', { id: 'sample', list: 'sample' });
    eq([r.status, r.body.version, json(`${DATA}/addon-secrets.json`), json(`${DATA}/addons/sample/source.json`)], [200, '1.1.0', { sample: { key: SECRET } }, { list: 'sample', version: '1.1.0', sha256: two.sha256 }], 'the higher version replaces it, and the saved key is kept: the list is the same source');
    eq(await stateIs('ok'), { code: 'ok' }, 'so it is still ok, with nothing typed again');
    e = await entry();
    eq([e?.added, e?.update], [{ version: '1.1.0', host_id: 'both-mac' }, false], 'and the list has no update for it');

    console.log('\nthe public list: its files deleted from the computer');
    rmSync(`${DATA}/addons/sample`, { recursive: true, force: true });
    r = await post('/api/addons/check', { id: 'sample' });
    eq([r.status, r.body.state?.code], [200, 'missing'], 'Try again says at the first press that its files are not there');
    r = await post('/api/addons/read', { id: 'sample', list: 'sample' });
    eq([r.status, r.body.settings?.find((x) => x.key === 'key')?.set], [200, true], 'adding it again is read as the same source: its key is still kept');
    r = await post('/api/addons/add', { id: 'sample', list: 'sample' });
    eq([r.status, r.body.version, json(`${DATA}/addon-secrets.json`), json(`${DATA}/addon-sources.json`)], [200, '1.1.0', { sample: { key: SECRET } }, { sample: 'list:sample' }], 'added again, with the key it had and the host\'s own note of where it came from');
    eq(await stateIs('ok'), { code: 'ok' }, 'and it is ok, with nothing typed again');

    console.log('\nthe public list: the same id from a folder');
    r = await post('/api/addons/read', { host_id: 'both-mac', path: src });
    eq([r.status, r.body.replaces?.version, r.body.replaces?.same_source, r.body.settings?.find((x) => x.key === 'key')?.set], [200, '1.1.0', false, false], 'a folder that holds its id is read as another source');
    r = await post('/api/addons/add', { host_id: 'both-mac', path: src });
    assert(r.status === 200 && !existsSync(`${DATA}/addon-secrets.json`), 'and added, the key given to the list\'s program is gone from the host', r);
    eq(await stateIs('needs_setting'), { code: 'needs_setting', field: 'key' }, 'so the row asks for it again');
    e = await entry();
    eq([e?.added?.host_id, e?.update], ['both-mac', false], 'the list shows it added, and offers no update over a folder\'s copy');
    const all = JSON.stringify(LIST.hits);
    eq([[...new Set(urls())].sort(), LIST.hits.every((h) => h.method === 'GET'), all.includes(SECRET) || all.includes(KEY), LIST.hits.some((h) => 'x-orchestratinator-key' in h.headers || 'cookie' in h.headers || 'authorization' in h.headers)], [['/add-ons/sample/sample-1.0.0.tgz', '/add-ons/sample/sample-1.1.0.tgz', '/index.json'], true, false, false],
      'all the list was ever asked: its index and two archives, by GET, with no key and no value of anybody\'s');
    assert(!server.log.includes(SECRET) && procs.slice(1).every((p) => !p.log.includes(SECRET)), 'and neither the board\'s log nor the host\'s has the key');
  }
} catch (err) {
  failures++;
  console.log(`  ✗ stopped: ${err.stack}`);
} finally {
  // For whoever reads a red: the board's log and each run of the host's, kept where ADDON_BOTH_TEST_LOGS names a folder.
  if (process.env.ADDON_BOTH_TEST_LOGS) { writeFileSync(join(process.env.ADDON_BOTH_TEST_LOGS, 'addon-both-server.log'), server?.log ?? ''); writeFileSync(join(process.env.ADDON_BOTH_TEST_LOGS, 'addon-both-host.log'), procs.slice(1).map((p) => p.log).join('\n=====\n')); }
  for (const p of procs.slice(1)) await stop(p);
  if (server) await stop(server);
  tidy();
}
console.log(failures ? `\n${failures} failing` : '\nall passing');
process.exit(failures ? 1 : 0);
