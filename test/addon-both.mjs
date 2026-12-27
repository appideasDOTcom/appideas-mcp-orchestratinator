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
// an add's answer passing the board's own check, a file's bytes going from
// the page through the board to the host, a sensitive value going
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
// Between the two is Sign in (0.20): an add-on whose service hosts its own
// tools, with a service and a browser of this file's own on 127.0.0.1. The
// address the host would have opened is written to a file (ORCH_OPEN_URL),
// and nothing opens on a screen.
//
//   npm run test:addon-both        ADDON_BOTH_TEST_PORT, when 8909 is taken
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';
import { chmodSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, join, normalize, resolve, sep } from 'node:path';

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
// A folder as the page sends one it was given: the files its manifest names, by name.
const give = async (dir, again = null) => {
  const m = JSON.parse(readFileSync(`${dir}/addon.json`, 'utf8'));
  const files = Object.fromEntries(['addon.json', m.server?.entry_point, m.view?.entry_point, m.icon].filter(Boolean).map((n) => [n, readFileSync(`${dir}/${n}`).toString('base64')]));
  return post(`/api/addons/file${again ? `?again=${again}` : ''}`, { files });
};
const row = async (id = 'sample') => (await api('GET', '/api/addons')).body.addons?.find((a) => a.id === id) ?? null;
const stateIs = (code, id = 'sample', ms = 20000) => until(async () => { const r = await row(id); return r?.state?.code === code ? r.state : null; }, ms);

for (const d of [DESK, `${CLAUDE_HOME}/sessions`, DATA, `${FIX}/src`]) mkdirSync(d, { recursive: true });
writeFileSync(`${HOME}/.claude.json`, '{"projects":{}}\n');
writeFileSync(`${DESK}/.mcp.json`, JSON.stringify({ mcpServers: { orchestratinator: { type: 'http', url: `${B}/mcp`, headers: { 'X-Channel': 'alpha', 'X-Agent': 'dev', 'X-Orchestratinator-Key': KEY } } } }, null, 2));
cpSync(`${FIXTURES}/sample`, `${FIX}/src/sample`, { recursive: true });
cpSync(`${FIXTURES}/sample`, `${FIX}/src/impostor`, { recursive: true });
// A Claude Code that is only what these rows read: it takes mcp_set_servers and the callback an add-on from the list needs, and one message a turn.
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
  `    let response = {}; if (q.subtype === 'mcp_set_servers') { const next = q.servers || {}; response = { added: Object.keys(next).filter((k) => !dynamic[k]), removed: Object.keys(dynamic).filter((k) => !next[k]), errors: {} }; dynamic = next; } if (q.subtype === 'initialize') response = { hooks_applied: !!q.hooks?.PreToolUse };`,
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
  if (req.method !== 'GET' || !file.startsWith(`${normalize(ROOT)}${sep}`) || !existsSync(file) || !statSync(file).isFile()) { res.writeHead(404); res.end('404: Not Found'); return; }
  const bytes = readFileSync(file);
  res.writeHead(200, { 'content-type': file.endsWith('.json') ? 'text/plain; charset=utf-8' : 'application/octet-stream', 'content-length': bytes.length });
  res.end(bytes);
});
await new Promise((ok) => listSrv.listen(0, '127.0.0.1', ok));
LIST.base = `http://127.0.0.1:${listSrv.address().port}`;

/* The service that is signed in to: it registers any program, says yes at once, and has one tool the add-on names and one it does not. */
const SVC = { secrets: new Set(), good: new Set(), refresh: null, codes: new Map(), client: 0, calls: [], seen: new Set(), says: 'yes' };
const token = (what) => { const v = `${what}-${randomBytes(18).toString('base64url')}`; SVC.secrets.add(v); return v; };
SVC.srv = createServer((req, res) => {
  let raw = '';
  req.on('data', (d) => { raw += d; });
  req.on('end', () => {
    const url = new URL(req.url, SVC.base);
    const json = (status, body, headers = {}) => { res.writeHead(status, { 'content-type': 'application/json', ...headers }); res.end(JSON.stringify(body)); };
    SVC.seen.add(url.pathname);
    if (url.pathname === '/prm') return json(200, { resource: `${SVC.base}/mcp`, authorization_servers: [SVC.base] });
    if (url.pathname === '/.well-known/oauth-authorization-server') return json(200, { issuer: SVC.base, authorization_endpoint: `${SVC.base}/authorize`, token_endpoint: `${SVC.base}/token`, registration_endpoint: `${SVC.base}/register`, revocation_endpoint: `${SVC.base}/revoke`, response_types_supported: ['code'], code_challenge_methods_supported: ['S256'] });
    if (url.pathname === '/register') return json(201, { client_id: `client-${++SVC.client}`, token_endpoint_auth_method: 'none' });
    if (url.pathname === '/authorize') {
      const back = new URL(url.searchParams.get('redirect_uri'));
      back.searchParams.set('state', url.searchParams.get('state'));
      if (SVC.says === 'yes') { const code = token('code'); SVC.codes.set(code, url.searchParams.get('code_challenge')); back.searchParams.set('code', code); } else back.searchParams.set('error', 'access_denied');
      res.writeHead(302, { location: back.href });
      return res.end();
    }
    if (url.pathname === '/token') {
      const f = new URLSearchParams(raw);
      const good = f.get('grant_type') === 'refresh_token' ? f.get('refresh_token') === SVC.refresh : SVC.codes.get(f.get('code')) === createHash('sha256').update(f.get('code_verifier') ?? '').digest('base64url');
      SVC.codes.delete(f.get('code'));
      if (!good) return json(400, { error: 'invalid_grant' });
      const access = token('access'); SVC.good.add(access); SVC.refresh = token('refresh');
      return json(200, { access_token: access, token_type: 'Bearer', expires_in: 28800, refresh_token: SVC.refresh });
    }
    if (url.pathname === '/revoke') { const t = new URLSearchParams(raw).get('token'); if (t === SVC.refresh) { SVC.refresh = null; SVC.good.clear(); } return json(200, {}); }
    if (url.pathname !== '/mcp') return json(404, {});
    if (!SVC.good.has(/^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1])) return json(401, {}, { 'www-authenticate': `Bearer resource_metadata="${SVC.base}/prm"` });
    if (req.method === 'DELETE') return json(200, {});
    const m = JSON.parse(raw);
    if (m.id === undefined) { res.writeHead(202); return res.end(); }
    if (m.method === 'initialize') return json(200, { jsonrpc: '2.0', id: m.id, result: { protocolVersion: m.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'tracker', version: '1' } } }, { 'mcp-session-id': 'one' });
    if (m.method === 'tools/list') return json(200, { jsonrpc: '2.0', id: m.id, result: { tools: ['findIssue', 'deleteAll'].map((name) => ({ name, description: 'One.', inputSchema: { type: 'object' } })) } });
    SVC.calls.push(m.params);
    return json(200, { jsonrpc: '2.0', id: m.id, result: { content: [{ type: 'text', text: `found ${m.params?.arguments?.text}` }] } });
  });
});
await new Promise((ok) => SVC.srv.listen(0, '127.0.0.1', ok));
SVC.base = `http://127.0.0.1:${SVC.srv.address().port}`;
/** The person's browser: the address the host opened last, the service's page, and back. Answers what the tab says. */
const opened = () => (existsSync(`${FIX}/opened.txt`) ? readFileSync(`${FIX}/opened.txt`, 'utf8').split('\n').filter(Boolean) : []);
const inBrowser = async () => { const r = await fetch(opened().at(-1), { redirect: 'manual' }); SVC.back = r.headers.get('location'); return (await fetch(SVC.back)).text(); };
const REPO = process.env.ORCH_ADDONS_REPO || resolve('..', 'orchestratinator-add-ons');
const BY_REPO = existsSync(join(REPO, 'tools', 'pack.mjs')) && existsSync(join(REPO, 'template', 'addon.json'));
/**
 * Publish a version of the sample into ROOT: its archive, and index.json.
 * By the repository's own tools/pack.mjs on its template (the author's
 * name, an id, a name, a description and a README of its own: the tool
 * refuses the template's), which starts the connector the way the app does
 * before it packs. Without the repository, by the host's copy of the list's packer
 * on this tree's fixture, the index line written as indexEntry writes it.
 * Answers the archive's sha256 and how many tools its manifest names.
 */
async function publish(version, over = {}) {
  const from = `${FIX}/src/for-the-list`;
  rmSync(from, { recursive: true, force: true });
  cpSync(BY_REPO ? join(REPO, 'template') : `${FIXTURES}/sample`, from, { recursive: true });
  const m = { ...JSON.parse(readFileSync(`${from}/addon.json`, 'utf8')), version, ...over };
  Object.assign(m, { id: 'listed', name: 'Listed', description: 'An add-on on a stand-in list.', author: { ...m.author, name: 'APPideas' } });
  writeFileSync(`${from}/addon.json`, `${JSON.stringify(m, null, 2)}\n`);
  writeFileSync(`${from}/README.md`, '# Listed\n');
  if (BY_REPO) writeFileSync(`${from}/LICENSE`, readFileSync(`${from}/LICENSE`, 'utf8').replace('Your name', 'APPideas'));
  const archive = `${ROOT}/add-ons/${m.id}/${m.id}-${version}.tgz`;
  if (BY_REPO) {
    const r = spawnSync(process.execPath, [join(REPO, 'tools', 'pack.mjs'), from, '--root', ROOT], { encoding: 'utf8', windowsHide: true, timeout: 60000 });
    if (r.status !== 0) throw new Error(`tools/pack.mjs: ${r.status} ${r.stderr || r.stdout}`);
  } else {
    const { packTgz } = await import('../host/addon-tar.js');
    writeFileSync(`${from}/LICENSE`, 'GPL-3.0-only\n');
    const names = ['addon.json', m.server.entry_point, m.view.entry_point, m.icon, 'LICENSE', 'README.md'];
    const bytes = packTgz(names.map((name) => ({ name, data: readFileSync(`${from}/${name}`) })), m.id);
    rmSync(`${ROOT}/add-ons/${m.id}`, { recursive: true, force: true });
    mkdirSync(`${ROOT}/add-ons/${m.id}`, { recursive: true });
    writeFileSync(archive, bytes);
    writeFileSync(`${ROOT}/index.json`, `${JSON.stringify({ index: 1, addons: [{ manifest: m, icon: readFileSync(`${from}/${m.icon}`, 'utf8'), path: `add-ons/${m.id}`, archive: `${m.id}-${version}.tgz`, size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') }] }, null, 2)}\n`);
  }
  return { sha256: createHash('sha256').update(readFileSync(archive)).digest('hex'), tools: m.server.tools.length, from };
}

const procs = [];
const start = (args, env) => { const p = spawn(process.execPath, args, { env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] }); p.log = ''; p.stdout.on('data', (d) => { p.log += d; }); p.stderr.on('data', (d) => { p.log += d; }); procs.push(p); return p; };
const stop = async (p) => { if (p.exitCode !== null || p.signalCode !== null) return; const done = new Promise((ok) => p.once('exit', ok)); p.kill('SIGTERM'); await Promise.race([done, sleep(10000)]); if (p.exitCode === null && p.signalCode === null) p.kill('SIGKILL'); };
const hostEnv = { HOME, ORCH_CLAUDE_HOME: CLAUDE_HOME, ORCH_URL: B, ORCH_AUTH_TOKEN: KEY, ORCH_HOST_ROOTS: `${FIX}/desks`, ORCH_HOST_ID: 'both-mac', ORCH_HOST_NAME: 'Both Mac', ORCH_HOST_CLAUDE: `${FIX}/claude`, ORCH_HOST_WATCH_MS: '300', ORCH_HOST_CONFIG: `${DATA}/host.json`, ORCH_HOST_SEATS: `${FIX}/seats`, ORCH_DESK_PIDS_DIR: `${FIX}/pids`, ORCH_HOST_HEARTBEAT_MS: '2000', ORCH_STOP_GRACE_MS: '2000', ORCH_ADDONS_LIST: LIST.base, ORCH_ADDON_REMOTE_LOCAL: '1', ORCH_OPEN_URL: `file:${FIX}/opened.txt` };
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
const tidy = () => { for (const p of procs) { try { p.kill('SIGKILL'); } catch { /* gone */ } } for (const pid of oursOf(lines(STARTS).map((s) => s.pid))) { try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ } } try { for (const s of [listSrv, SVC.srv]) { s.closeAllConnections(); s.close(); } } catch { /* not listening */ } rmSync(FIX, { recursive: true, force: true }); };
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { tidy(); process.exit(130); });

let server; let host;
try {
  console.log('both halves: the real board and the real host');
  server = start(['src/server.js'], { PORT: String(PORT), HOST: '127.0.0.1', DB_PATH: `${FIX}/board.db`, ORCH_AUTH_TOKEN: KEY, ORCH_RELAY_SECRET: 'd'.repeat(64), ORCH_ADDONS_LIST: LIST.base, ORCH_ADDON_REMOTE_LOCAL: '1' });
  assert(await until(async () => { try { return (await fetch(`${B}/health`)).ok; } catch { return false; } }), 'the board is up');
  host = start(['host/index.js'], hostEnv);
  const can = await until(async () => (await api('GET', '/api/addons')).body?.can_add?.find((h) => h.host_id === 'both-mac') ?? null);
  assert(!!can, 'the host registered, and the board lists it as a computer an add-on can be added on', (await api('GET', '/api/addons')).body);
  await sleep(2500);
  assert(!existsSync(`${DATA}/addons`) && !/add-on/i.test(host.log), 'with none added, two registrations in, the host was asked nothing and made nothing', host.log.split('\n').filter((l) => /add-on/i.test(l)));

  console.log('\na folder, added with its key in one press');
  const src = `${FIX}/src/sample`;
  let r = await give(src);
  const file = r.body.file;
  assert(r.status === 200 && r.body.id === 'sample' && r.body.replaces === null && /^[0-9a-f]{64}$/.test(file ?? ''), 'POST /api/addons/file: the board read the folder itself', r);
  eq(r.body.says?.map((s) => s.kind), ['program', 'tools', 'site', 'window'], 'what the setup says');
  assert(!/add-on/i.test(host.log) && !existsSync(`${DATA}/addons`), 'and the host was asked nothing for it');
  r = await post('/api/addons/add', { host_id: 'both-mac', file, floors: ['alpha'], settings: { greeting: 'Hi', key: SECRET } });
  assert(r.status === 200 && r.body.id === 'sample' && r.body.host_id === 'both-mac' && r.body.from_file === true && r.body.unsaved === undefined, 'POST /api/addons/add: taken, its settings with it', r);
  assert(!JSON.stringify(r.body).includes(SECRET), 'and the answer does not carry the sensitive one');
  eq(readdirSync(`${DATA}/addons/sample`).sort(), ['addon.json', 'connector.js', 'icon.svg', 'source.json', 'view.html'], 'the host holds its files');
  assert(['addon.json', 'connector.js', 'icon.svg', 'view.html'].every((n) => readFileSync(`${DATA}/addons/sample/${n}`).equals(readFileSync(`${src}/${n}`))), 'byte for byte the ones the page was given');
  const kept = await until(() => { try { return JSON.parse(readFileSync(`${DATA}/addon-secrets.json`, 'utf8')); } catch { return null; } }, 3000);
  eq(kept, { sample: { key: SECRET } }, 'the value came through the door and is in the host\'s file');
  const dbBytes = Buffer.concat(readdirSync(FIX).filter((f) => f.startsWith('board.db')).map((f) => readFileSync(`${FIX}/${f}`)));
  assert(dbBytes.length > 0 && !dbBytes.includes(SECRET), 'and in no file of the board\'s database', dbBytes.length);
  eq(r.body.settings?.find?.((s) => s.key === 'key')?.set ?? r.body.settings?.key?.set ?? 'see row', true, 'the board marks the setting as set (from the host\'s answer)');
  eq(await stateIs('ok'), { code: 'ok' }, 'its check ran on the saved setting, and the row reads ok');
  await sleep(1200);
  eq(host.log.split('checked,').length - 1, 1, 'checked once: everything was there before the first check');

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
  r = await give(src, 'sample');
  eq([r.body.replaces?.same_source, r.body.settings?.find((x) => x.key === 'key')?.set], [true, true], 'Add again on its own row: the same source, its key kept');
  r = await post('/api/addons/add', { host_id: 'both-mac', file: r.body.file, again: true });
  eq([r.status, JSON.parse(readFileSync(`${DATA}/addon-secrets.json`, 'utf8'))], [200, { sample: { key: SECRET } }], 'and its key is still in the host\'s file');
  eq(await stateIs('ok'), { code: 'ok' }, 'and it is ok, with nothing typed again');
  r = await give(`${FIX}/src/impostor`);
  eq([r.body.replaces?.same_source, r.body.settings?.find((x) => x.key === 'key')?.set], [false, false], 'a file that claims the id, not given on its row, is read as another source');
  r = await post('/api/addons/add', { host_id: 'both-mac', file: r.body.file });
  assert(r.status === 200 && !existsSync(`${DATA}/addon-secrets.json`), 'and added, its key is gone from the host', r);
  eq((await stateIs('needs_setting')), { code: 'needs_setting', field: 'key' }, 'so the row asks for it again');
  r = await post('/api/addons/remove', { id: 'sample' });
  assert(r.status === 200 && await until(() => readdirSync(DATA).filter((n) => /addon/i.test(n)).length === 0), 'POST /api/addons/remove: nothing of it is left on the host', readdirSync(DATA));
  // The gap named for the host to close: a copy the board has no row for.
  cpSync(`${FIXTURES}/differs`, `${DATA}/addons/differs`, { recursive: true });
  r = await give(src);
  r = await post('/api/addons/add', { host_id: 'both-mac', file: r.body.file, floors: ['alpha'] });
  assert(r.status === 200 && await until(() => !existsSync(`${DATA}/addons/differs`)), 'files the board has no row for go at the next sync it sends', existsSync(`${DATA}/addons`) ? readdirSync(`${DATA}/addons`) : null);

  console.log('\nevents: an add-on that is told of a desk\'s turns (0.20.3)');
  {
    r = await give(`${FIXTURES}/events`);
    assert(r.status === 200 && r.body.id === 'events' && r.body.says?.some((x) => x.kind === 'events'), 'POST /api/addons/file: the board reads a manifest that names events, and says so on the Add screen', r.body);
    r = await post('/api/addons/add', { host_id: 'both-mac', file: r.body.file, floors: ['alpha'], settings: { name: 'n' } });
    eq([r.status, await stateIs('ok', 'events')], [200, { code: 'ok' }], 'added through the board, the host has it on and answering');
    const said = lines(REPLIES).length;
    const taken = (await api('GET', '/api/activity?limit=1')).body;
    await post('/api/floor/chat', { channel: 'alpha', agent: 'dev', text: 'a turn to be told of' });
    await until(() => lines(REPLIES).length > said);
    const heard = await until(async () => { const c = await post('/api/addons/call', { id: 'events', tool: 'heard', arguments: {} }); return c.body?.structured?.count >= 2 ? c.body.structured : null; }, 10000);
    eq(heard?.events.map((e) => [e.event, e.seq, e.floor, e.agent]), [['work.started', 1, 'alpha', 'dev'], ['work.ended', 2, 'alpha', 'dev']], 'the desk\'s turn is told to its connector, and a view\'s call through the board is answered by the copy that heard it');
    // Nothing of an event is the board's: it is in no row of its work line.
    const { DatabaseSync } = await import('node:sqlite');
    const db = new DatabaseSync(`${FIX}/board.db`, { readOnly: true });
    const rows = db.prepare("SELECT payload FROM host_outbox WHERE payload LIKE '%work.started%' OR payload LIKE '%work.ended%' OR payload LIKE '%orchestratinator/event%'").all().map((x) => JSON.parse(x.payload).op);
    db.close();
    eq([rows, JSON.stringify(taken).includes('work.started')], [['add'], false], 'and no row of the board\'s work line carries an event: the only one that names any is the add, whose manifest lists them');
    const kept = heard?.pid;
    r = await post('/api/addons/remove', { id: 'events' });
    assert(r.status === 200 && await until(() => { try { process.kill(kept, 0); return false; } catch { return true; } }, 8000), 'removed on the board, its kept copy is ended on the host', kept);
  }

  console.log('\nSign in: an add-on whose service hosts its own tools');
  {
    await post('/api/addons/remove', { id: 'sample' });
    mkdirSync(`${FIX}/src/tracker`);
    writeFileSync(`${FIX}/src/tracker/addon.json`, JSON.stringify({ manifest_version: 1, id: 'tracker', name: 'Tracker', version: '1.0.0', description: 'Finds issues.', author: { name: 'A' }, license: 'MIT', sites: ['example.com'], server: { type: 'remote', url: `${SVC.base}/mcp`, tools: ['findIssue'] } }));
    const hostSecrets = () => { try { return JSON.parse(readFileSync(`${DATA}/addon-secrets.json`, 'utf8')); } catch { return null; } };
    const servers = () => lines(CONTROLS).filter((c) => c.subtype === 'mcp_set_servers').at(-1)?.servers ?? null;
    const signed = async (is) => until(async () => { const x = await row('tracker'); return x?.signin?.signed_in === is ? x : null; });
    r = await give(`${FIX}/src/tracker`);
    eq([r.status, r.body.signin, r.body.asks_floors, r.body.settings, r.body.says], [200, true, true, [], [{ kind: 'tools' }, { kind: 'site', host: 'example.com', sure: true }]], 'the setup: it is signed in to, it has no program and nothing to fill in, and its sites are certain');
    r = await post('/api/addons/add', { host_id: 'both-mac', file: r.body.file, floors: ['alpha'], signin: true });
    eq([r.status, r.body.state, r.body.signin, r.body.signin_error, opened().length], [200, { code: 'signing_in' }, { signed_in: false }, undefined, 1], 'one press: added, the service\'s page opened on that computer, and the row waits for it');
    assert(servers()?.['addon-tracker'] === undefined, 'no desk is handed it before that', servers());
    r = await post('/api/addons/signin', { id: 'tracker' });
    eq([r.status, r.body.state, opened().length, opened()[0] === opened()[1]], [200, { code: 'signing_in' }, 2, true], 'Sign in pressed while the page waits opens the same address again');
    const tab = await inBrowser();
    assert(/Signed in to Tracker/.test(tab), 'yes in the browser: the tab says so', tab.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').slice(-200));
    const well = await until(async () => { const x = await row('tracker'); return x?.state?.code === 'ok' && x.signin.signed_in ? x : null; });
    eq([well?.state, well?.signin, well?.signin_error], [{ code: 'ok' }, { signed_in: true }, undefined], 'and the row reads ok, signed in, with nothing more pressed');
    // (The host was started again above, so the desk's Claude Code is not running until it is written to.)
    await post('/api/floor/chat', { channel: 'alpha', agent: 'dev', text: 'and now' });
    const at = await until(() => servers()?.['addon-tracker'] ?? null);
    assert(at?.type === 'http' && /^http:\/\/127\.0\.0\.1:\d+\/tracker$/.test(at.url), 'the desk on its floor is handed an address on this computer', at?.url);
    const ask = async (method, params) => { const x = await fetch(at.url, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...at.headers }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) }); return x.json(); };
    await ask('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'desk', version: '1' } });
    eq([(await ask('tools/list')).result?.tools?.map((x) => x.name), (await ask('tools/call', { name: 'findIssue', arguments: { text: 'OR-2' } })).result?.content?.[0]?.text], [['findIssue'], 'found OR-2'], 'where it finds the one tool the add-on names, and its call reaches the service');
    await ask('tools/call', { name: 'deleteAll', arguments: {} });
    eq(SVC.calls.map((c) => c.name), ['findIssue'], 'a tool the add-on does not name never reaches it');
    const has = (text) => [...SVC.secrets].filter((v) => text.includes(v)).map((v) => v.split('-')[0]);
    const files = readdirSync(FIX).filter((f) => f.startsWith('board.db')).map((f) => readFileSync(`${FIX}/${f}`).toString('latin1')).join('');
    eq([has(JSON.stringify(hostSecrets())), Object.keys(hostSecrets()?.tracker ?? {})], [['refresh'], ['_sign_in']], 'what is kept is on the add-on\'s computer: one value, and of its secrets only the one that outlives a restart');
    eq([has(files), has(JSON.stringify((await api('GET', '/api/addons')).body)), has(server.log), has(procs.slice(1).map((p) => p.log).join('')), has(readFileSync(CONTROLS, 'utf8')), has(readFileSync(STARTS, 'utf8'))], [[], [], [], [], [], []], 'no token and no code is in the board\'s database, its answers, either log, or anything a desk was handed');

    await stop(host);
    host = start(['host/index.js'], hostEnv);
    const again = await until(async () => (/add-on tracker: checked, ok/.test(host.log) ? row('tracker') : null));
    eq([again?.state, again?.signin, opened().length], [{ code: 'ok' }, { signed_in: true }, 2], 'a new run of the host is still signed in, and opens nothing');

    SVC.good.clear(); SVC.refresh = null;    // taken back at the service
    r = await post('/api/addons/check', { id: 'tracker' });
    const out = await signed(false);
    eq([out?.state, out?.signin], [{ code: 'needs_sign_in' }, { signed_in: false }], 'its access taken back at the service: the row asks for a sign-in');
    SVC.says = 'no';
    await post('/api/addons/signin', { id: 'tracker' });
    assert(/Not signed in/.test(await inBrowser()), 'no in the browser: the tab says that');
    eq([await stateIs('needs_sign_in', 'tracker'), (await row('tracker')).signin_error], [{ code: 'needs_sign_in' }, undefined], 'and the row asks as before, with no fault on it');
    SVC.says = 'yes';
    await post('/api/addons/signin', { id: 'tracker' });
    await inBrowser();
    eq(await stateIs('ok', 'tracker'), { code: 'ok' }, 'yes the next time: ok');
    const last = SVC.refresh;
    r = await post('/api/addons/remove', { id: 'tracker' });
    assert(r.status === 200 && await until(() => SVC.refresh === null && readdirSync(DATA).filter((n) => /addon/i.test(n)).length === 0) && !!last, 'Remove: revoked at the service, and nothing of it left on the computer', [SVC.refresh === null, readdirSync(DATA)]);
    await post('/api/addons/add', { host_id: 'both-mac', file: (await give(src)).body.file, floors: ['alpha'] });
  }

  console.log(`\nthe public list, end to end (${BY_REPO ? 'the repository\'s template, packed by its own tools/pack.mjs' : 'NOT the repository\'s tools, which are not beside this tree: the fixture, packed by the host\'s copy of them'})`);
  {
    const board = await import('../src/addon-list.js');
    const hostSide = await import('../host/addons.js');
    const tried = [undefined, '', 'http://127.0.0.1:9000/', 'http://127.0.0.1:9000/a/b//', 'https://lists.example.com/mine', 'http://localhost:9000', 'http://10.0.0.5:9000', 'http://lists.example.com', 'ftp://127.0.0.1/x', 'https://u:p@lists.example.com', 'https://lists.example.com/?to=x', 'https://lists.example.com/#x', 'nowhere'];
    eq([hostSide.LIST_BASE, hostSide.ARCHIVE_MOST, tried.map((v) => hostSide.listBase({ ORCH_ADDONS_LIST: v }))], [board.LIST_BASE, board.ARCHIVE_MOST, tried.map((v) => board.listBase({ ORCH_ADDONS_LIST: v }))], 'the host and the board hold one address for the list, one limit on an archive, and one rule for an address that replaces it');
    eq(LIST.hits, [], 'through every row above, neither the board nor the host asked the list anything');
    await post('/api/addons/remove', { id: 'sample' });
    assert(await until(() => readdirSync(DATA).filter((n) => /addon/i.test(n)).length === 0), '(the file\'s sample is removed first, so that what is there after is the list\'s)');
    const one = await publish('1.0.0');
    const ls = (d) => { try { return readdirSync(d).sort(); } catch { return null; } };
    const json = (f) => { try { return JSON.parse(readFileSync(f, 'utf8')); } catch { return null; } };
    const urls = () => LIST.hits.map((h) => h.url);
    const entry = async () => (await api('GET', '/api/addons/list')).body.list?.find((e) => e.id === 'listed') ?? null;

    let e = await entry();
    eq([e?.version, e?.says?.map((x) => x.kind), e?.settings?.map((x) => x.key), e?.view, e?.asks_floors, e?.needs, e?.replaces, e?.sha256, e?.update, e?.page, typeof e?.icon === 'string' && e.icon.startsWith('data:image/svg+xml;base64,')],
      ['1.0.0', ['program', 'tools', 'site', 'window'], ['greeting', 'key'], { scope: 'floor' }, true, null, null, one.sha256, false, 'https://github.com/appideasDOTcom/orchestratinator-add-ons/tree/main/add-ons/listed', true],
      'GET /api/addons/list: the index the list\'s tools wrote passes the board\'s own reading of it, and says all a setup draws');
    eq(urls(), ['/index.json'], 'and only the index has been asked for: no archive is fetched to draw it');

    r = await post('/api/addons/add', { host_id: 'both-mac', list: 'listed', sha256: e.sha256, floors: ['alpha'], settings: { greeting: 'Hi', key: SECRET } });
    eq([r.status, r.body.id, r.body.version, r.body.host_id, r.body.listed, r.body.from_file], [200, 'listed', '1.0.0', 'both-mac', true, undefined], 'POST /api/addons/add with `list`: fetched, held to the list\'s sum and manifest, and added, its settings with it');
    eq([urls(), ls(`${DATA}/addons/listed`), json(`${DATA}/addons/listed/source.json`), ls(`${DATA}/addon-fetched`)], [['/index.json', '/add-ons/listed/listed-1.0.0.tgz'], ['addon.json', 'connector.js', 'icon.svg', 'source.json', 'view.html'], { list: 'listed', version: '1.0.0', sha256: one.sha256 }, null],
      'one GET of the archive, by the host; it holds the files, with where they came from; and nothing stays of the unpacking');
    eq(await stateIs('ok', 'listed'), { code: 'ok' }, 'its key saved, its connector (the list\'s own) answers its check: ok');
    r = await post('/api/addons/call', { id: 'listed', tool: 'echo', arguments: { text: 'list' } });
    eq([r.status, r.body.ok, r.body.content?.[0]?.text], [200, true, 'Hi, list'], 'and a tool of it answers');
    // Counted from here: the desk was handed the same connector, with the same key, further up.
    const before = lines(CONTROLS).length;
    await post('/api/floor/chat', { channel: 'alpha', agent: 'dev', text: 'and from the list' });
    assert(await until(() => lines(CONTROLS).slice(before).some((c) => c.subtype === 'mcp_set_servers' && c.servers?.['addon-listed']?.env?.SAMPLE_KEY === SECRET)), 'the desk on its floor is handed its connector, with the key');
    e = await entry();
    eq([e?.replaces?.version, e?.replaces?.host_id, e?.replaces?.same_source, e?.settings?.find((x) => x.key === 'key')?.set, e?.update], ['1.0.0', 'both-mac', true, true, false], 'the list shows it added, its key set, with no update');

    console.log('\nthe public list: a later version');
    const two = await publish('1.1.0', { sites: ['example.com', 'example.org'] });
    e = await entry();
    eq([e?.version, e?.update, urls().filter((u) => u === '/index.json').length], ['1.0.0', false, 1], 'inside the board\'s 10 minutes it has not looked again');
    // The copy it holds names an archive that has left the list.
    r = await post('/api/addons/add', { host_id: 'both-mac', list: 'listed', sha256: e.sha256 });
    eq([r.status, r.body.code, r.body.computer, urls().at(-1), json(`${DATA}/addons/listed/source.json`)?.version], [409, 'list_unreachable', 'Both Mac', '/add-ons/listed/listed-1.0.0.tgz', '1.0.0'], 'an add by that copy asks for the archive that was replaced: 409 list_unreachable, naming the computer, and the one added stands');
    const old = e.sha256;
    e = await entry();
    eq([e?.version, e?.replaces?.version, e?.replaces?.says?.length, e?.says?.length, e?.update], ['1.1.0', '1.0.0', 4, 5, true], 'which let the copy go: the list read again has the new version, the site it adds, and an update for the one added');
    r = await post('/api/addons/add', { host_id: 'both-mac', list: 'listed', sha256: old });
    eq([r.status, r.body.code, r.body.entry?.version, r.body.entry?.sha256], [409, 'list_changed', '1.1.0', two.sha256], 'pressed on what was drawn before: 409 list_changed, with the new entry to draw');
    r = await post('/api/addons/add', { host_id: 'some-other-computer', list: 'listed', sha256: two.sha256 });
    eq([r.status, r.body.version, r.body.host_id, json(`${DATA}/addon-secrets.json`), json(`${DATA}/addons/listed/source.json`)], [200, '1.1.0', 'both-mac', { listed: { key: SECRET } }, { list: 'listed', version: '1.1.0', sha256: two.sha256 }], 'the higher version replaces it on the computer it is on, whatever is named, and the saved key is kept: the list is the same source');
    eq(await stateIs('ok', 'listed'), { code: 'ok' }, 'so it is still ok, with nothing typed again');
    e = await entry();
    eq([e?.replaces?.version, e?.update], ['1.1.0', false], 'and the list has no update for it');

    console.log('\nthe public list: its files deleted from the computer');
    rmSync(`${DATA}/addons/listed`, { recursive: true, force: true });
    r = await post('/api/addons/check', { id: 'listed' });
    eq([r.status, r.body.state?.code], [200, 'missing'], 'Try again says at the first press that its files are not there');
    r = await post('/api/addons/add', { host_id: 'both-mac', list: 'listed', sha256: two.sha256 });
    eq([r.status, r.body.version, json(`${DATA}/addon-secrets.json`), json(`${DATA}/addon-sources.json`)], [200, '1.1.0', { listed: { key: SECRET } }, { listed: 'list:listed' }], 'added again, with the key it had and the host\'s own note of where it came from');
    eq(await stateIs('ok', 'listed'), { code: 'ok' }, 'and it is ok, with nothing typed again');

    console.log('\nthe public list: the same id from a file');
    const twin = `${FIX}/src/twin`;
    cpSync(src, twin, { recursive: true });
    writeFileSync(`${twin}/addon.json`, JSON.stringify({ ...JSON.parse(readFileSync(`${src}/addon.json`, 'utf8')), id: 'listed', name: 'Listed' }));
    r = await give(twin);
    eq([r.status, r.body.replaces?.version, r.body.replaces?.same_source, r.body.settings?.find((x) => x.key === 'key')?.set], [200, '1.1.0', false, false], 'a file that holds its id is read as another source');
    r = await post('/api/addons/add', { host_id: 'both-mac', file: r.body.file });
    assert(r.status === 200 && !existsSync(`${DATA}/addon-secrets.json`), 'and added, the key given to the list\'s program is gone from the host', r);
    eq(await stateIs('needs_setting', 'listed'), { code: 'needs_setting', field: 'key' }, 'so the row asks for it again');
    e = await entry();
    eq([e?.replaces?.host_id, e?.replaces?.same_source, e?.update], ['both-mac', false, false], 'the list shows it added, and offers no update over a file\'s copy');
    const all = JSON.stringify(LIST.hits);
    eq([[...new Set(urls())].sort(), LIST.hits.every((h) => h.method === 'GET'), all.includes(SECRET) || all.includes(KEY), LIST.hits.some((h) => 'x-orchestratinator-key' in h.headers || 'cookie' in h.headers || 'authorization' in h.headers)], [['/add-ons/listed/listed-1.0.0.tgz', '/add-ons/listed/listed-1.1.0.tgz', '/index.json'], true, false, false],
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
