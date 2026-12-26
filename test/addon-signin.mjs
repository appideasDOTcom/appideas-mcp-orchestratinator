// Signing in, for an add-on whose service hosts its own tools: the
// manifest's "remote" server, host/open-url.js, host/addon-signin.js and
// host/addon-remote.js, each spoken to directly.
//
// The service is a stand-in on 127.0.0.1, an authorization server and an MCP
// server both (class Service), and so is the browser: a function that goes
// to the address it is given, says yes or no there, and takes the answer
// back to the callback, as a person's would. Nothing is opened on a screen
// and no other computer is asked anything.
//
// "Outside the add-on's sites" is http://localhost:<the stand-in's port>.
// It is a name no manifest can have as a site and it is really there, so a
// request that should never have been sent is one the stand-in has counted,
// and not a name that did not resolve.
//
// The two modules are given their store, their opener, their clock and their
// log. Everything they log is kept to the end, and searched there for every
// token, code, verifier, client id and word that was ever made.
//   npm run test:addon-signin
import { fork } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { createServer, request as httpRequest } from 'node:http';
import net from 'node:net';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { networkInterfaces, tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

for (const k of ['ORCH_OPEN_URL', 'ORCH_ADDON_REMOTE_LOCAL']) delete process.env[k];

/* A program told to ask its parent, for the row that does it for real (this file, forked). */
if (process.argv[2] === 'ask-parent') {
  const { openUrl } = await import('../host/open-url.js');
  const { parentPort } = await import('../host/dialog.js');
  const r = await openUrl(process.argv[3], { env: { ORCH_OPEN_URL: 'parent' }, port: parentPort(), timeoutMs: Number(process.argv[4]) });
  process.send({ type: 'result', r }, () => process.exit(0));
  await new Promise(() => {});
}

// Every address anything here listens on, as the operating system has it.
const bound = [];
const listen = net.Server.prototype.listen;
net.Server.prototype.listen = function listenKept(...a) { this.once('listening', () => bound.push(this.address())); return listen.apply(this, a); };

const { validateManifest, saysOf, strictFaults } = await import('../host/addon-manifest.js');
const { openUrl, openerFor } = await import('../host/open-url.js');
const { SignIn, SIGN_IN_KEY, SIGN_IN_MS, LINGER_MS, STEP_MS, STEP_MOST, REVOKE_MS, ADDRESS_MOST, TAB, tabPage, allowed, resourceCovers, resourceMetadataOf, metadataPlaces } = await import('../host/addon-signin.js');
const { talk, Door } = await import('../host/addon-remote.js');
const { fileStore } = await import('../host/addon-secrets.js');

let failures = 0;
const assert = (cond, msg, got) => {
  console.log(`  ${cond ? '✓' : '✗'} ${msg}${cond || got === undefined ? '' : `  (got ${JSON.stringify(got)?.slice(0, 600)})`}`);
  if (!cond) failures++;
};
// A POSIX mode, compared where there is one: Windows has none, and Node reads every file there as 666.
const posix = (v) => (process.platform === 'win32' ? null : v);
const eq = (actual, expected, msg) => {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  console.log(`  ${ok ? '✓' : '✗'} ${msg}${ok ? '' : `  (got ${JSON.stringify(actual)?.slice(0, 600)}, want ${JSON.stringify(expected)})`}`);
  if (!ok) failures++;
};
async function until(fn, ms = 8000) {
  const stop = Date.now() + ms;
  for (;;) { const v = await fn(); if (v) return v; if (Date.now() > stop) return null; await sleep(15); }
}
/** A promise that should come soon: its value, or 'nothing' when it did not. */
const soon = (p, ms = 8000) => Promise.race([p, sleep(ms, 'nothing', { ref: false })]);
const section = (s) => console.log(`\n${s}`);
const FIX = mkdtempSync(join(tmpdir(), 'orch-addon-signin-'));

/** Everything that may be in no log line and no answer, by what it is. */
const hidden = new Map();
const hide = (what, v) => { if (typeof v === 'string' && v.length > 7) hidden.set(v, what); return v; };
const make = (what) => hide(what, `${what.replace(/\W/g, '-')}-${randomBytes(18).toString('base64url')}`);
const logged = [];
const answers = [];
const log = (...a) => { logged.push(a.join(' ')); };

/* ───────────────────────── the stand-in service ───────────────────────── */

const TOOLS = [{ name: 'searchIssues', description: 'Finds.', inputSchema: { type: 'object' } }, { name: 'delete-all', description: 'Deletes.', inputSchema: { type: 'object' } }, { name: 'get-issue', description: 'Reads one.', inputSchema: { type: 'object' } }];

let PORT = 0;
const services = new Map();
const front = createServer((req, res) => {
  let raw = '';
  req.on('data', (d) => { raw += d; });
  req.on('end', () => {
    const url = new URL(req.url, 'http://x');
    // Which service: the first part of a path that is one's name, wherever the well-known part is.
    const s = url.pathname.split('/').map((p) => services.get(p)).find(Boolean);
    if (!s) { res.writeHead(404).end(); return; }
    s.serve(req, res, url, raw).catch((err) => { console.log(`  ✗ the stand-in threw: ${err.stack}`); failures++; res.destroy(); });
  });
});
await new Promise((r) => { front.listen(0, '127.0.0.1', r); });
PORT = front.address().port;
let made = 0;

/** One service: `on` replaces what it does at a step. `hits` is every request that reached it. */
class Service {
  constructor(on = {}) {
    this.name = `svc${++made}`;
    this.on = on;
    this.hits = [];
    this.base = `http://127.0.0.1:${PORT}/${this.name}`;
    this.outside = `http://localhost:${PORT}/${this.name}`;
    this.codes = new Map();
    this.refresh = null;      // the one refresh token that is good
    this.access = new Set();
    this.sessions = new Set();
    this.revoked = [];
    this.life = 28800;
    services.set(this.name, this);
  }

  get url() { return `${this.base}/mcp`; }
  at(step) { return this.hits.filter((h) => h.step === step); }
  meta() {
    return {
      issuer: this.base, authorization_endpoint: `${this.base}/authorize`, token_endpoint: `${this.base}/token`, registration_endpoint: `${this.base}/register`, revocation_endpoint: `${this.base}/revoke`,
      response_types_supported: ['code'], code_challenge_methods_supported: ['S256'], ...this.on.meta,
    };
  }

  tokens(scope) {
    const access = make('access token');
    this.access.add(access);
    const refresh = this.on.noRefresh ? undefined : this.on.sameRefresh && this.refresh ? this.refresh : make('refresh token');
    this.refresh = refresh ?? null;
    return { access_token: access, token_type: 'Bearer', ...(this.life ? { expires_in: this.life } : {}), refresh_token: refresh, scope, ...this.on.given };
  }

  async serve(req, res, url, raw) {
    const p = url.pathname;
    const step = p.startsWith('/.well-known/oauth-protected-resource') ? 'resource' : /\.well-known/.test(p) ? 'metadata' : p.split('/')[2];
    const hit = { step, method: req.method, path: p, search: url.search, host: req.headers.host, headers: req.headers, raw };
    this.hits.push(hit);
    const json = (status, body, headers = {}) => { res.writeHead(status, { 'content-type': 'application/json', ...headers }); res.end(JSON.stringify(body)); };
    const special = this.on[step];
    if (typeof special === 'function') { const done = await special.call(this, { req, res, url, raw, hit, json }); if (done !== 'go on') return undefined; }
    if (step === 'prm' || step === 'resource') return json(200, { resource: this.url, authorization_servers: [this.base], ...this.on.about });
    if (step === 'metadata') {
      if (this.on.place && p !== this.on.place.replace('SVC', this.name)) return json(404, {});
      return json(200, this.meta());
    }
    if (step === 'register') { hit.body = JSON.parse(raw); return json(201, { client_id: (this.client = make('client id')), token_endpoint_auth_method: 'none', ...this.on.registered }); }
    if (step === 'authorize') {
      const q = Object.fromEntries(url.searchParams);
      const code = make('code');
      this.codes.set(code, q);
      const back = new URL(q.redirect_uri);
      const said = this.on.say ? this.on.say.call(this, { code, q }) : { code, state: q.state };
      for (const [k, v] of Object.entries(said)) if (v !== undefined) back.searchParams.set(k, v);
      res.writeHead(302, { location: back.href }).end();
      return undefined;
    }
    if (step === 'token') {
      const f = Object.fromEntries(new URLSearchParams(raw));
      hit.form = f;
      if (f.code_verifier) hide('verifier', f.code_verifier);
      if (f.grant_type === 'authorization_code') {
        const q = this.codes.get(f.code);
        this.codes.delete(f.code);
        const good = q && q.client_id === f.client_id && q.redirect_uri === f.redirect_uri && q.resource === f.resource && createHash('sha256').update(f.code_verifier ?? '').digest('base64url') === q.code_challenge;
        return good ? json(200, this.tokens(q.scope)) : json(400, { error: 'invalid_grant' });
      }
      if (f.grant_type === 'refresh_token' && f.refresh_token && f.refresh_token === this.refresh) return json(200, this.tokens('again'));
      return json(400, { error: 'invalid_grant', error_description: `no such token ${f.refresh_token}` });
    }
    if (step === 'revoke') { this.revoked.push(new URLSearchParams(raw).get('token')); return json(200, {}); }
    if (step === 'mcp') return this.mcp(hit, json, res);
    return json(404, {});
  }

  mcp(hit, json, res) {
    const bearer = /^Bearer (.+)$/.exec(hit.headers.authorization ?? '')?.[1];
    if (!this.access.has(bearer)) {
      return json(401, { error: `not ${bearer}` }, this.on.noHeader ? {} : { 'www-authenticate': `Basic realm="x", Bearer error="invalid_token", resource_metadata="${this.on.prmAt ?? `${this.base}/prm`}"` });
    }
    const sid = hit.headers['mcp-session-id'];
    if (hit.method === 'DELETE') { this.sessions.delete(sid); return json(200, {}); }
    const m = (hit.body = JSON.parse(hit.raw));
    if (m.method === 'initialize') {
      const id = `session-${randomBytes(6).toString('hex')}`;
      this.sessions.add(id);
      return json(200, { jsonrpc: '2.0', id: m.id, result: { protocolVersion: m.params.protocolVersion, capabilities: { tools: {}, prompts: {}, resources: {} }, serverInfo: { name: 'stand-in', version: '9' }, instructions: 'Use prompts.' } }, { 'mcp-session-id': id });
    }
    if (!this.sessions.has(sid)) return json(404, { error: 'no such session' });
    if (m.id === undefined) { res.writeHead(202).end(); return undefined; }
    if (this.on.call) { const done = this.on.call.call(this, { m, json, res, bearer }); if (done !== 'go on') return undefined; }
    if (m.method === 'tools/list') {
      // Two pages, one tool on the second.
      return m.params?.cursor === 'two' ? json(200, { jsonrpc: '2.0', id: m.id, result: { tools: TOOLS.slice(2) } }) : json(200, { jsonrpc: '2.0', id: m.id, result: { tools: TOOLS.slice(0, 2), nextCursor: 'two' } });
    }
    if (m.method === 'tools/call') return json(200, { jsonrpc: '2.0', id: m.id, result: { content: [{ type: 'text', text: `did ${m.params.name} ${JSON.stringify(m.params.arguments)}` }] } });
    return json(200, { jsonrpc: '2.0', id: m.id, error: { code: -32601, message: 'no such method' } });
  }
}

const manifestOf = (svc, over = {}) => ({
  manifest_version: 1, id: 'jira', name: 'Jira', version: '1.0.0', description: 'D.', author: { name: 'A' }, sites: ['example.com'],
  server: { type: 'remote', url: svc.url, scopes: ['offline_access', 'read:issues'], tools: ['searchIssues', 'get-issue', 'not-there'], ...over.server }, ...over.more,
});

/** A store that keeps what it is given, and can be told to refuse or to be away. */
function memory() {
  const kept = new Map();
  return {
    kept, away: false, refuse: false, ops: [],
    async get(a, k) { this.ops.push('get'); return this.away ? { unreadable: true } : { value: kept.get(`${a}/${k}`) ?? null }; },
    async set(a, k, v) { this.ops.push('set'); if (this.refuse || (this.away && !this.takes)) return { ok: false, error: 'the keychain refused it' }; kept.set(`${a}/${k}`, v); return { ok: true }; },
    async forget(a, k) { this.ops.push('forget'); kept.delete(`${a}/${k}`); return { ok: true }; },
    value(a = 'jira') { const v = kept.get(`${a}/${SIGN_IN_KEY}`); return v ? JSON.parse(v) : null; },
  };
}

const LOCAL = { ORCH_ADDON_REMOTE_LOCAL: '1' };
/** The browser: to the page, a yes or a no there, and back to the callback with it. What the tab shows. */
async function browse(address, { change = (u) => u } = {}) {
  const r = await fetch(address, { redirect: 'manual' });
  const back = change(new URL(r.headers.get('location')));
  hide('state', new URL(address).searchParams.get('state'));
  let page;
  try { page = await fetch(back); } catch { return { status: 0, text: 'nothing listens there', headers: new Headers(), back }; }
  return { status: page.status, text: await page.text(), headers: page.headers, back };
}
/** One host's SignIn on a service, with a browser that says yes at once unless `person` says otherwise. */
function rig(on = {}, { person = (address) => { browse(address).catch(() => {}); return { ok: true }; }, store = memory(), svc = new Service(on), ...opts } = {}) {
  const opened = [];
  const clock = { ahead: 0 };
  const signIn = new SignIn({
    secrets: store, now: () => Date.now() + clock.ahead, log, warn: log, env: LOCAL, stepMs: 3000, lingerMs: 400, ...opts,
    openUrl: async (address) => { opened.push(address); return person(address); },
  });
  const m = manifestOf(svc);
  return {
    svc, store, opened, clock, signIn, m,
    async start(man = m) { const r = await signIn.start('jira', man); const { done, ...said } = r; answers.push(said); if (done) done.then((d) => answers.push(d)); return r; },
    async signedIn(man = m) { const r = await this.start(man); return r.ok ? soon(r.done) : r; },
    async token(opt) { const t = await signIn.token('jira', m, opt); const { token, ...rest } = t; answers.push(rest); return t; },
  };
}
const NOBODY = { person: () => ({ ok: true }) };
/** The one outcome of a sign-in, wherever it came out. */
const outcome = async (r) => { const s = await r.signedIn(); return { ok: s.ok, error: s.error, host: s.host }; };

try {
  /* ───────────────────────── the manifest ───────────────────────── */

  section('the manifest: a server that is the service\'s own');
  {
    const R = (server = {}, over = {}) => ({
      manifest_version: 1, id: 'jira', name: 'Jira', version: '1.0.0', description: 'D.', author: { name: 'A' }, license: 'MIT', sites: ['atlassian.com'],
      server: { type: 'remote', url: 'https://mcp.atlassian.com/v2/mcp', tools: ['getJiraIssue'], ...server }, ...over,
    });
    const whole = validateManifest(R({ scopes: ['offline_access', 'read:x'], tools: ['getJiraIssue', 'create-issue'], homepage: 'x' }), { connector: null, view: null, icon: null });
    eq([whole.ok, whole.manifest?.server], [true, { type: 'remote', url: 'https://mcp.atlassian.com/v2/mcp', scopes: ['offline_access', 'read:x'], tools: ['getJiraIssue', 'create-issue'] }], 'is taken with its address, scopes and tools, no program being asked for in the folder');
    const x = (n) => 'a'.repeat(n);
    const rows = [
      ['an https address', { url: 'https://mcp.atlassian.com/' }, { url: 'http://mcp.atlassian.com/' }, /^server\.url is not an https address\.$/],
      ['an address there is', {}, { url: undefined }, /^server\.url is missing\.$/],
      ['an address with a query, and no fragment', { url: 'https://mcp.atlassian.com/v2/mcp?tools=all' }, { url: 'https://mcp.atlassian.com/v2/mcp#' }, /^server\.url has a fragment in it\.$/],
      ['an address with no user', {}, { url: 'https://me:pw@mcp.atlassian.com/' }, /^server\.url is not an https address\.$/],
      ['an address its sites cover', { url: 'https://atlassian.com/mcp' }, { url: 'https://mcp.notatlassian.com/' }, /^server\.url is at mcp\.notatlassian\.com, which sites does not name\.$/],
      ['never this computer\'s own', {}, { url: 'http://127.0.0.1:9/mcp' }, /^server\.url is not an https address\.$/],
      ['24 scopes', { scopes: [...Array(24)].map((_, i) => `s${i}`) }, { scopes: [...Array(25)].map((_, i) => `s${i}`) }, /^server\.scopes has more than 24 scopes\.$/],
      ['one scope at least, when any are said', { scopes: ['a'] }, { scopes: [] }, /^server\.scopes is not a list of scopes\.$/],
      ['a scope of 100', { scopes: [x(100)] }, { scopes: [x(101)] }, /100 at most\.$/],
      ['a scope of printable characters', { scopes: ['read:jira-work!#~'] }, { scopes: ['read write'] }, /^A scope in server\.scopes, "read write", is not printable characters/],
      ['a scope with no quote', { scopes: ['a'] }, { scopes: ['a"b'] }, /is not printable characters/],
      ['a scope with no backslash', { scopes: ['a'] }, { scopes: ['a\\b'] }, /is not printable characters/],
      ['each scope once', { scopes: ['a', 'b'] }, { scopes: ['a', 'a'] }, /^server\.scopes has "a" twice\.$/],
      ['a tool with capitals and a hyphen', { tools: ['get-JiraIssue_2'] }, { tools: ['get.issue'] }, /is not letters, digits, underscores and hyphens, 40 at most\.$/],
      ['at least one tool', {}, { tools: [] }, /^server\.tools is not a list of the service's tool names\.$/],
      ['no entry_point', {}, { entry_point: 'c.js' }, /^server\.entry_point does not go with a "remote" server\.$/],
      ['no mcp_config', {}, { mcp_config: { env: {} } }, /^server\.mcp_config does not go with a "remote" server\.$/],
      ['no check_tool', {}, { check_tool: 'getJiraIssue' }, /^server\.check_tool does not go with a "remote" server\.$/],
    ];
    for (const [what, good, bad, words] of rows) {
      const a = validateManifest(R(good)); const b = validateManifest(R(bad));
      assert(a.ok && !b.ok && words.test(b.fault ?? ''), `${what}: taken, and the other refused in one sentence`, `taken: ${a.ok || a.fault}; refused: ${b.fault ?? 'no'}`);
    }
    let bare;
    try { bare = validateManifest(R({}, { sites: undefined })).fault; } catch (err) { bare = `it threw: ${err.message}`; }
    eq(bare, 'sites is missing, and an add-on with a "remote" server has to name every site it goes to.', 'its sites have to be named');
    const config = { user_config: { k: { type: 'string', title: 'K' } } };
    eq([validateManifest(R({}, config)).fault, validateManifest(R({}, { ...config, view: { entry_point: 'v.html', scope: 'board' } })).ok], ['user_config goes with a "remote" server only when the add-on has a view.', true], 'settings only beside a view, which is all that could read one');
    eq(validateManifest({ ...R(), server: { type: 'node', entry_point: 'c.js', tools: ['getIssue'] } }).ok, false, 'a connector\'s own tools are still lower case');
    eq([validateManifest({ ...R(), server: undefined, view: { entry_point: 'v.html', scope: 'board' }, user_config: { _sign_in: { type: 'string', title: 'K' } } }).fault, validateManifest({ ...R(), server: undefined, view: { entry_point: 'v.html', scope: 'board' }, user_config: { sign_in: { type: 'string', title: 'K' } } }).ok], ['A user_config key, "_sign_in", starts with an underscore.', true], 'and no setting may be under a key that starts with an underscore, where the sign-in is kept');
    eq(saysOf(validateManifest(R({}, { view: { entry_point: 'v.html', scope: 'board' } })).manifest), [{ kind: 'tools' }, { kind: 'site', host: 'atlassian.com', sure: true }, { kind: 'window' }], 'it runs no program, and its sites are sure, since this computer goes nowhere else for it');
    eq([strictFaults(R({ scopes: ['a'] })), strictFaults(R({ entry_point: 'c.js' })), strictFaults({ ...R(), server: { type: 'node', url: 'x' } })], [[], ['server.entry_point is not a field of manifest_version 1.'], ['server.url is not a field of manifest_version 1.']], 'the list\'s validator knows each kind\'s own fields');
    eq([validateManifest(R({ url: 'http://127.0.0.1:9800/a?b=c' }), undefined, { local: true }).ok, validateManifest(R({ url: 'http://127.0.0.1.evil.com/' }), undefined, { local: true }).ok, validateManifest(R({ url: 'http://localhost:9800/' }), undefined, { local: true }).ok], [true, false, false], 'a suite\'s stand-in on 127.0.0.1 is taken only when the caller says so, and nothing that looks like it');
    assert(readFileSync('src/addon-manifest.js').equals(readFileSync('host/addon-manifest.js')), 'the board\'s copy and the host\'s are one file');
  }

  /* ───────────────────────── opening the browser ───────────────────────── */

  section('opening a page: host/open-url.js');
  {
    const file = join(FIX, 'opened.txt');
    const env = { ORCH_OPEN_URL: `file:${file}` };
    writeFileSync(file, '', { mode: 0o644 });
    eq([await openUrl('https://a.example.com/x?b=1&c=2', { env }), await openUrl('https://b.example.com/', { env })], [{ ok: true }, { ok: true }], 'with a file named, it says it opened the page');
    eq([readFileSync(file, 'utf8'), posix((statSync(file).mode & 0o777).toString(8))], ['https://a.example.com/x?b=1&c=2\nhttps://b.example.com/\n', posix('600')], 'and has only added the address to that file, which nobody else can read');
    eq([await openUrl('https://a.example.com/', { env: { ORCH_OPEN_URL: 'file:here.txt' } }), await openUrl('https://a.example.com/secret-path', { env: { ORCH_OPEN_URL: `file:${FIX}/no/such` } })], [{ ok: false, error: 'ORCH_OPEN_URL names a file by a path that is not absolute' }, { ok: false, error: 'the file of ORCH_OPEN_URL could not be written (ENOENT)' }], 'a file that is not one is said, without the address');
    const never = { run: () => { throw new Error('a program was run'); }, leave: () => { throw new Error('a program was run'); } };
    const bad = [];
    for (const u of ['http://a.example.com/', 'file:///etc/passwd', 'javascript:alert(1)', 'vscode://x', '-a Calculator', 'https://me:pw@a.example.com/', 'http://127.0.0.1:9/', undefined]) bad.push((await openUrl(u, { env: {}, ...never })).error);
    assert(bad.length === 8 && bad.every((e) => e === 'that is not an https address'), 'only an https address is opened: not http, a file, a script, a program\'s own scheme, an option, or one with a user', bad);
    eq((await openUrl('http://127.0.0.1:9/x', { env: { ...env, ...LOCAL } })).ok, true, 'and http on 127.0.0.1 where the stand-ins are let in');
    eq(await openUrl('https://a.example.com/', { env: { ORCH_OPEN_URL: 'nothing' }, ...never }), { ok: false, error: 'ORCH_OPEN_URL is neither "parent" nor "file:<path>"' }, 'a word it does not know opens nothing');

    // The parent, for real: a process of its own that asks this one.
    const ask = async (answer, limit = 5000) => {
      const child = fork(fileURLToPath(import.meta.url), ['ask-parent', 'https://a.example.com/auth?state=S1&x=2', String(limit)], { env: { ...process.env } });
      const got = [];
      const r = await soon(new Promise((resolve) => {
        child.on('message', (m) => { got.push(m); if (m.type === 'result') resolve(m.r); else for (const a of [answer(m)].flat().filter(Boolean)) child.send(a); });
      }));
      if (child.exitCode === null) await soon(new Promise((x) => { child.once('exit', x); }), 2000);
      return { r, asked: got.filter((m) => m.type !== 'result') };
    };
    const yes = await ask((m) => [{ type: 'open-url', id: 'another', ok: false, error: 'not yours' }, { type: 'open-url', id: m.id, ok: true }]);
    eq([yes.r, yes.asked.length, yes.asked[0]?.type, yes.asked[0]?.url, typeof yes.asked[0]?.id, Object.keys(yes.asked[0] ?? {})], [{ ok: true }, 1, 'open-url', 'https://a.example.com/auth?state=S1&x=2', 'string', ['type', 'id', 'url']], 'the parent is asked by one message and answers by its id');
    const no = await ask((m) => ({ type: 'open-url', id: m.id, ok: false, error: 'could not open https://a.example.com/auth?state=S1&x=2 here' }));
    eq(no.r, { ok: false, error: 'could not open the address here' }, 'what it says of a refusal comes back without the address');
    eq((await ask(() => null, 300)).r, { ok: false, error: 'the app did not answer within 0s' }, 'one that does not answer is waited on for so long and no longer');
    eq((await openUrl('https://a.example.com/', { env: { ORCH_OPEN_URL: 'parent' }, ...never })).ok, false, 'told to ask a parent with none there, it opens nothing itself');

    const u = 'https://a.example.com/x?b=1&c=2^3';
    eq([openerFor(u, { platform: 'darwin' }), openerFor(u, { platform: 'linux' }), openerFor(u, { platform: 'win32', env: { SystemRoot: 'D:\\Win' } })], [
      { command: '/usr/bin/open', args: [u], stays: false }, { command: 'xdg-open', args: [u], stays: true },
      { command: 'D:\\Win\\System32\\rundll32.exe', args: ['url.dll,FileProtocolHandler', u], stays: false },
    ], 'with neither set, each system\'s own program, given the address as one argument and no shell to read it');
    const runs = [];
    eq([await openUrl('https://a.example.com/a b"c?d=e&f', { env: {}, platform: 'win32', run: async (...a) => { runs.push(a); } }), runs[0]?.[0].split('\\').pop(), runs[0]?.[1], runs[0]?.[2]?.timeout], [{ ok: true }, 'rundll32.exe', ['url.dll,FileProtocolHandler', 'https://a.example.com/a%20b%22c?d=e&f'], 10_000], 'and no space or quote is left in it');
    const failed = Object.assign(new Error('Command failed: /usr/bin/open https://a.example.com/auth?state=S1'), { code: 1 });
    eq(await openUrl('https://a.example.com/auth?state=S1', { env: {}, platform: 'darwin', run: async () => { throw failed; } }), { ok: false, error: 'open ended with code 1' }, 'a program that fails is named with its code, and never by its command line');
    // Linux's way, run for real with a stand-in for xdg-open alone on PATH.
    // A #!/bin/sh stand-in cannot be started on Windows.
    if (process.platform !== 'win32') {
    const bin = join(FIX, 'bin');
    mkdirSync(bin);
    const was = process.env.PATH;
    const xdg = (body) => { writeFileSync(join(bin, 'xdg-open'), `#!/bin/sh\n${body}\n`); chmodSync(join(bin, 'xdg-open'), 0o755); };
    process.env.PATH = bin;
    try {
      const none = await openUrl(u, { env: {}, platform: 'linux', settleMs: 3000 });
      xdg('exit 4');
      const four = await openUrl(u, { env: {}, platform: 'linux', settleMs: 3000 });
      xdg(`echo "$1" > ${JSON.stringify(join(FIX, 'xdg.txt'))}\nexec /bin/sleep 2`);
      const t0 = Date.now();
      const up = await openUrl(u, { env: {}, platform: 'linux', settleMs: 500 });
      eq([none, four, up, Date.now() - t0 < 1900, readFileSync(join(FIX, 'xdg.txt'), 'utf8')], [{ ok: false, error: 'xdg-open could not be started (ENOENT)' }, { ok: false, error: 'xdg-open ended with code 4' }, { ok: true }, true, `${u}\n`], 'on Linux one that is not there and one that fails are said, and one that stays up is not waited on');
    } finally { process.env.PATH = was; }
    }
  }

  /* ───────────────────────── the sign-in ───────────────────────── */

  section('a sign-in, from the press to the tab');
  {
    let tab = null;
    const r = rig({}, { person: (address) => { tab = browse(address); return { ok: true }; } });
    eq(await r.signIn.state('jira', r.m), 'needs_sign_in', 'before it, the add-on needs one');
    const said = await r.start();
    eq([said.ok, said.open, r.opened.length], [true, true, 1], 'the press is answered once the page is opening');
    eq(await soon(said.done), { ok: true }, 'the person says yes in the browser, and it is signed in');
    const page = await tab;
    eq([page.status, page.text, page.headers.get('cache-control')], [200, tabPage('Signed in to Jira'), 'no-store'], 'the tab says so, and is kept by no cache');
    const steps = r.svc.hits.map((h) => h.step);
    eq(steps, ['mcp', 'prm', 'metadata', 'register', 'authorize', 'token'], 'the server, what it says of itself, its sign-in\'s metadata, the registration, the page, the tokens, and nothing else');
    const [first] = r.svc.hits;
    eq([first.headers.authorization, JSON.parse(first.raw).method], [undefined, 'initialize'], 'the first is an initialize with no token');
    const q = new URL(r.opened[0]).searchParams;
    const back = /^http:\/\/127\.0\.0\.1:\d+\/callback$/;
    eq([q.get('response_type'), q.get('client_id') === r.svc.client, back.test(q.get('redirect_uri')), q.get('scope'), q.get('resource'), q.get('code_challenge_method'), q.get('state').length >= 43, q.get('code_challenge').length], ['code', true, true, 'offline_access read:issues', r.svc.url, 'S256', true, 43], 'the page is asked with its scopes, its resource, PKCE and a state');
    const [reg] = r.svc.at('register');
    eq([reg.body, q.get('redirect_uri') === reg.body.redirect_uris[0]], [{ client_name: 'Orchestratinator', redirect_uris: reg.body.redirect_uris, grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none' }, true], 'and it registered as a program with no secret, for that one callback');
    const [ex] = r.svc.at('token');
    eq([ex.form.grant_type, ex.form.resource, createHash('sha256').update(ex.form.code_verifier).digest('base64url') === q.get('code_challenge')], ['authorization_code', r.svc.url, true], 'the code is exchanged with the verifier the challenge was made of');
    const v = r.store.value();
    eq([Object.keys(v), v.v, v.url, v.refresh_token === r.svc.refresh], [['v', 'url', 'resource', 'sites', 'client_id', 'token_endpoint', 'revocation_endpoint', 'refresh_token', 'scope'], 1, r.svc.url, true], 'what is kept is the refresh token and where to use it');
    assert(![...r.svc.access].some((t) => JSON.stringify([...r.store.kept]).includes(t)), 'and not the access token, which stays in memory');
    const t = await r.token();
    eq([t.ok, r.svc.access.has(t.token), r.svc.at('token').length, await r.signIn.state('jira', r.m)], [true, true, 1, 'signed_in'], 'it can be used at once, with nothing more asked');

    // The service's own query and hash, the empty scope, the name in the tab.
    const plain = rig({ meta: {} }, {});
    plain.svc.on.meta = { authorization_endpoint: `${plain.svc.base}/authorize?audience=a%26b` };
    const m2 = { ...plain.m, name: 'A&B <x>', server: { ...plain.m.server, scopes: undefined } };
    let shown = null;
    plain.signIn.openUrl = async (a) => { plain.opened.push(a); shown = browse(a); return { ok: true }; };
    eq(await plain.signedIn(m2), { ok: true }, 'a page whose address has a query of its own is signed in on');
    const p2 = new URL(plain.opened[0]).searchParams;
    eq([p2.get('audience'), p2.has('scope')], ['a&b', false], 'which it keeps, and with no scopes in the manifest none are asked for');
    const html = (await shown).text;
    assert(html.includes('<h1>Signed in to A&#38;B &#60;x&#62;</h1>') && !html.includes('<x>') && !html.includes('{{HEAD}}') && !html.includes('<!--'), 'the add-on\'s name is escaped in the tab', html.slice(-200));
    eq(createHash('sha256').update(TAB).digest('hex'), 'fa808cfe93d1e012fc33914b0a9093f3105ece57209eaabcafa7bac8ee2479b8', 'the page is the designer\'s, byte for byte');
    eq([SIGN_IN_MS, LINGER_MS, STEP_MS, STEP_MOST, REVOKE_MS, ADDRESS_MOST], [900_000, 60_000, 10_000, 262_144, 5000, 2081], 'its limits: 15 minutes, 60 s, 10 s and 256 KB a request, 5 s to revoke, 2,081 characters');
  }

  section('finding the way there');
  {
    const wk = rig({ noHeader: true });
    eq([await outcome(wk), wk.svc.hits.slice(0, 3).map((h) => h.path)], [{ ok: true }, [`/${wk.svc.name}/mcp`, `/.well-known/oauth-protected-resource/${wk.svc.name}/mcp`, `/.well-known/oauth-authorization-server/${wk.svc.name}`]], 'a server whose refusal says nothing: its well-known address, then the metadata with the issuer\'s path put in');
    const root = rig({ noHeader: true, resource({ hit, json }) { if (/mcp$/.test(hit.path)) { json(404, {}); return undefined; } return 'go on'; } });
    root.svc.on.about = { resource: `http://127.0.0.1:${PORT}` };
    // (its root well-known address belongs to no one service of the stand-in, so it is this one's while asked for)
    services.set('oauth-protected-resource', root.svc);
    eq(await outcome(root), { ok: true }, 'or the well-known address of its origin, for a resource that is the whole origin');
    services.delete('oauth-protected-resource');
    for (const [place, what] of [['/SVC/.well-known/oauth-authorization-server', 'after it'], ['/.well-known/openid-configuration/SVC', 'OpenID\'s, put in'], ['/SVC/.well-known/openid-configuration', 'OpenID\'s, after it']]) {
      const r = rig({ place });
      eq([await outcome(r), r.svc.at('metadata').at(-1).path], [{ ok: true }, place.replace('SVC', r.svc.name)], `metadata only at the issuer's path ${what}: found`);
    }
    eq([metadataPlaces('https://a.com'), metadataPlaces('https://a.com/t/1/')], [['https://a.com/.well-known/oauth-authorization-server', 'https://a.com/.well-known/openid-configuration'], ['https://a.com/.well-known/oauth-authorization-server/t/1', 'https://a.com/t/1/.well-known/oauth-authorization-server', 'https://a.com/.well-known/openid-configuration/t/1', 'https://a.com/t/1/.well-known/openid-configuration']], 'each place once, in the standard\'s order');
    eq([resourceMetadataOf('Basic realm="a", Bearer resource_metadata="https://a.com/x", scope="b"'), resourceMetadataOf('Bearer resource_metadata=https://a.com/y'), resourceMetadataOf('Bearer x_resource_metadata="https://a.com/z"'), resourceMetadataOf(null)], ['https://a.com/x', 'https://a.com/y', null, null], 'the refusal\'s address is read among other challenges');
    const M = 'https://a.com/v2/mcp?tools=all';
    eq([['https://a.com/v2/mcp', 'https://a.com/v2/mcp/', 'https://a.com/v2', 'https://a.com', 'https://a.com/', M].map((x) => resourceCovers(x, M)), ['https://a.com/v2/mc', 'https://a.com/v2/mcp/x', 'https://b.com/v2/mcp', 'http://a.com/v2/mcp', 'https://a.com/v2/mcp?tools=some', 'https://a.com/v2/mcp#x', 'mcp'].map((x) => resourceCovers(x, M))], [Array(6).fill(true), Array(7).fill(false)], 'a resource is the server\'s address, or its origin, or a path above it; with a query on the address the resource may have none');

    const query = rig();
    query.m.server.url = `${query.svc.url}?tools=all`;
    eq([await outcome(query), query.svc.hits[0].search, new URL(query.opened[0]).searchParams.get('resource'), query.svc.at('token')[0]?.form.resource, query.store.value()?.url === query.m.server.url], [{ ok: true }, '?tools=all', query.svc.url, query.svc.url, true], 'a server\'s address with a query is called as written, and the resource is sent as the service gives it');
    const out = await talk({ id: 'jira', manifest: query.m, signIn: query.signIn, env: LOCAL }, 5000, async (c) => { await c.request('initialize', { protocolVersion: '2025-11-25' }); return { ok: true }; });
    eq([out.ok, query.svc.at('mcp').filter((h) => h.method === 'POST').every((h) => h.search === '?tools=all')], [true, true], 'and with that query in each request after');
  }

  section('what is refused, and with which words');
  {
    const no = (code, svc) => ({ ok: false, error: code, ...(svc === null ? {} : { host: '127.0.0.1' }) });
    const each = async (on, want, msg, after) => { const r = rig(on, NOBODY); eq([await outcome(r), r.opened.length, r.svc.at('register').length], [want, 0, after ?? 0], `${msg}, before a page is opened`); return r; };
    await each({ meta: { issuer: 'https://auth.example.com' } }, no('sign_in_unsupported'), 'metadata of another issuer');
    await each({ meta: { code_challenge_methods_supported: ['plain'] } }, no('sign_in_unsupported'), 'a service with PKCE and no S256');
    await each({ meta: { code_challenge_methods_supported: undefined } }, no('sign_in_unsupported'), 'one that does not say');
    await each({ meta: { registration_endpoint: undefined } }, no('sign_in_unsupported'), 'one that registers nobody');
    await each({ meta: { response_types_supported: ['token'] } }, no('sign_in_unsupported'), 'one without the code flow');
    await each({ about: { resource: 'https://other.example.com/mcp' } }, no('sign_in_unsupported'), 'a description of another resource');
    await each({ about: { authorization_servers: [] } }, no('sign_in_unsupported'), 'one that names no place to sign in');
    await each({ mcp: ({ json }) => { json(200, {}); } }, no('sign_in_unsupported'), 'a server that asks for no sign-in');
    await each({ mcp: ({ json }) => { json(503, {}); } }, no('unreachable'), 'a server that is away');
    await each({ metadata: ({ json }) => { json(404, {}); } }, no('sign_in_unsupported'), 'no metadata anywhere');
    await each({ register: ({ json }) => { json(400, { error: 'invalid_client_metadata' }); } }, no('sign_in_unsupported'), 'a registration that is refused', 1);
    await each({ registered: { token_endpoint_auth_method: 'client_secret_basic', client_secret: 'x' } }, no('sign_in_unsupported'), 'one given only with a secret', 1);
    const slash = rig({}); slash.svc.on.about = { authorization_servers: [`${slash.svc.base}/`] };
    eq(await outcome(slash), { ok: true }, 'an issuer written with a slash in one place and without in the other is one issuer');

    // Slow and oversized answers, at a step that is read.
    const slow = rig({ metadata: () => {} }, { ...NOBODY, stepMs: 300 });
    const t0 = Date.now();
    eq([await outcome(slow), Date.now() - t0 < 2500], [no('unreachable'), true], 'an answer that does not come is waited on for one limit');
    const drip = rig({ metadata: ({ res }) => { res.writeHead(200); res.write('{'); } }, { ...NOBODY, stepMs: 300 });
    eq(await outcome(drip), no('unreachable'), 'and so is one that begins and does not end');
    let sent = 0;
    const big = rig({ metadata: ({ res }) => { res.writeHead(200); const t = setInterval(() => { sent += 65536; res.write(' '.repeat(65536)); }, 2); res.on('close', () => clearInterval(t)); } }, NOBODY);
    eq([await outcome(big), sent < 8 * 1024 * 1024], [no('sign_in_unsupported'), true], 'one that is too large is let go, and not read to its end');
    const gone = rig({}, NOBODY);
    gone.m.server.url = 'http://127.0.0.1:1/mcp';
    eq(await outcome(gone), no('unreachable'), 'a service that is not there');
    const longest = rig({}, NOBODY);
    longest.m.server.scopes = [...Array(24)].map((_, i) => `${i}-${'s'.repeat(90)}`);
    eq([await outcome(longest), longest.opened.length, logged.some((l) => /characters, and more than 2081/.test(l))], [{ ok: false, error: 'failed' }, 0, true], 'an address longer than Windows opens is not sent to the browser, and the log says why');
    const near = rig({}, NOBODY);
    near.m.server.scopes = ['s'];
    const len = (await near.start(), near.opened[0].length);
    near.signIn.stop('jira');
    near.m.server.scopes = ['s'.repeat(ADDRESS_MOST - len + 1)];
    const at = await near.start();
    // (the port and the client id are as long as before, or a digit off)
    assert(at.ok && Math.abs(near.opened[1].length - ADDRESS_MOST) <= 1, 'and one just as long is', [at.ok, near.opened[1]?.length]);
    near.signIn.close();
  }

  section('no address outside the add-on\'s sites is contacted');
  {
    eq([allowed('https://auth.example.com/x', ['example.com'], {}).ok, allowed('https://example.com.evil.net/', ['example.com'], {}), allowed('http://auth.example.com/', ['example.com'], {}), allowed('https://u:p@auth.example.com/', ['example.com'], {}).code, allowed('http://127.0.0.1:9/', ['example.com'], {}), allowed('http://127.0.0.1:9/', ['example.com'], LOCAL).ok, allowed('http://127.0.0.2:9/', ['example.com'], LOCAL).ok, allowed('mailto:x', ['example.com'], {}).ok], [true, { ok: false, code: 'site_not_named', host: 'example.com.evil.net' }, { ok: false, code: 'sign_in_unsupported', host: 'auth.example.com' }, 'sign_in_unsupported', { ok: false, code: 'site_not_named', host: '127.0.0.1' }, true, false, false], 'https at a site it names; 127.0.0.1 only where this host\'s own environment lets a stand-in in');
    const outside = { ok: false, error: 'site_not_named', host: 'localhost' };
    const local = (svc) => svc.hits.filter((h) => h.host.startsWith('localhost'));
    const at = async (msg, change) => {
      const r = rig({}, NOBODY);
      change(r);
      const got = await outcome(r);
      eq([got, local(r.svc).length, r.opened.length], [outside, 0, 0], msg);
      r.signIn.close();
      return r;
    };
    await at('the server itself', (r) => { r.m.server.url = `${r.svc.outside}/mcp`; });
    await at('where it describes itself', (r) => { r.svc.on.prmAt = `${r.svc.outside}/prm`; });
    await at('where it signs in', (r) => { r.svc.on.about = { authorization_servers: [r.svc.outside] }; });
    const early = [];
    for (const [msg, k, p] of [['the sign-in page, which the browser is not opened on', 'authorization_endpoint', 'authorize'], ['where the tokens are', 'token_endpoint', 'token'], ['where programs register', 'registration_endpoint', 'register'], ['where tokens are taken back', 'revocation_endpoint', 'revoke']]) early.push((await at(msg, (r) => { r.svc.on.meta = { [k]: `${r.svc.outside}/${p}` }; })).svc.at('register').length);
    eq(early, [0, 0, 0, 0], 'each of them found before anything was registered');

    // The token endpoint once more, where it counts: the address the find
    // gave is changed under it, as a fault anywhere before would.
    let flow = null;
    const late = rig({}, { person: (a) => { flow = late.signIn.entry('jira').flow; flow.found.token = `${late.svc.outside}/token`; browse(a).catch(() => {}); return { ok: true }; } });
    eq([await outcome(late), late.svc.at('token').length], [outside, 0], 'a code goes to no token endpoint outside them, whatever was found before');
    // And at a refresh, by the manifest as it is then.
    const later = rig();
    await later.signedIn();
    const v = later.store.value();
    later.store.kept.set(`jira/${SIGN_IN_KEY}`, JSON.stringify({ ...v, token_endpoint: `${later.svc.outside}/token` }));
    const next = rig({}, { store: later.store, svc: later.svc });
    eq([await next.token(), later.svc.at('token').length], [{ ok: false, error: 'needs_sign_in' }, 1], 'and a kept refresh token goes to none either');

    const led = async (step, to, want, msg) => {
      const r = rig({ [step]({ res }) { res.writeHead(302, { location: to === 'outside' ? `${this.outside}/token` : `${this.base}/elsewhere` }).end(); } });
      eq([await outcome(r), local(r.svc).length, r.svc.at('elsewhere').length], [want, 0, 0], msg);
    };
    await led('mcp', 'outside', outside, 'a redirect from the server is not followed, and is said as where it led');
    await led('metadata', 'outside', outside, 'nor one from its metadata');
    await led('register', 'outside', outside, 'nor one from the registration');
    await led('token', 'outside', outside, 'nor one from the token endpoint, with the code in it');
    await led('mcp', 'inside', { ok: false, error: 'sign_in_unsupported', host: '127.0.0.1' }, 'nor one to a site it does name');
  }

  section('what comes back to the callback');
  {
    const r = rig({}, NOBODY);
    const said = await r.start();
    const address = r.opened[0];
    const cb = new URL(new URL(address).searchParams.get('redirect_uri'));
    const get = async (path, init) => { const x = await fetch(new URL(path, cb), init); await x.arrayBuffer(); return x.status; };
    eq([await get('/'), await get('/callback/x?state=1'), await get('/favicon.ico')], [404, 404, 404], 'another path is not there');
    eq([await get('/callback'), await get('/callback?code=x&state=wrong'), await get(`/callback?error=access_denied&state=${'x'.repeat(43)}`)], [400, 400, 400], 'a wrong state, or none, is refused');
    const { searchParams } = new URL(address);
    eq([await get(`/callback?state=${searchParams.get('state')}`), await get(`/callback?code=x&state=${searchParams.get('state')}`, { method: 'POST' })], [400, 405], 'and so is an answer with nothing in it, and one that is not a browser coming back');
    eq([r.signIn.standing('jira'), r.svc.at('token').length], [{ again: false }, 0], 'none of them ended the sign-in');
    const page = await browse(address);
    eq([await soon(said.done), page.text === tabPage('Signed in to Jira')], [{ ok: true }, true], 'and the right one after them is taken');

    const iss = rig({ say({ code, q }) { return { code, state: q.state, iss: 'https://evil.example.com' }; } });
    eq([await outcome(iss), iss.svc.at('token').length], [{ ok: false, error: 'failed' }, 0], 'an answer from another issuer is not exchanged');
    const mute = rig({ meta: { authorization_response_iss_parameter_supported: true } });
    eq([await outcome(mute), mute.svc.at('token').length], [{ ok: false, error: 'failed' }, 0], 'nor one that does not say, from a service that says it always does');
    const right = rig({ say({ code, q }) { return { code, state: q.state, iss: this.base }; }, meta: { authorization_response_iss_parameter_supported: true } });
    eq(await outcome(right), { ok: true }, 'the right issuer is taken');

    let tab = null;
    const person = (a) => { tab = browse(a); return { ok: true }; };
    const denied = rig({ say: ({ q }) => ({ error: 'access_denied', error_description: 'The user said no', state: q.state }) }, { person });
    eq([await outcome(denied), (await tab).text === tabPage('Not signed in'), denied.svc.at('token').length, denied.store.value()], [{ ok: false, error: 'denied' }, true, 0, null], 'a no at the service is a no, and the tab says it is not signed in');
    const other = rig({ say: ({ q }) => ({ error: 'server_error', state: q.state }) });
    eq(await outcome(other), { ok: false, error: 'failed' }, 'any other error of the service\'s did not work');

    // Held until it is kept: the tab must not say so before.
    let release; let entered = null;
    const slow = rig({ token() { entered = true; return new Promise((x) => { release = () => x('go on'); }); } }, { person });
    const going = await slow.start();
    await until(() => entered);
    let shown = false;
    tab.then(() => { shown = true; });
    const second = browse(slow.opened[0]);
    await sleep(80);
    const waited = shown;
    release();
    eq([waited, (await tab).text === tabPage('Signed in to Jira'), (await second).text === tabPage('Signed in to Jira'), slow.svc.at('token').length, await soon(going.done)], [false, true, true, 1, { ok: true }], 'the tab waits until the sign-in is kept, a second tab with it, and one code is exchanged');
    const bad = rig({ token: ({ json }) => { json(400, { error: 'invalid_grant', error_description: 'x' }); } }, { person });
    eq([await outcome(bad), (await tab).text === tabPage('Not signed in')], [{ ok: false, error: 'failed' }, true], 'a code the service will not exchange: not signed in, in the tab too');
    const down = rig({ token: ({ json }) => { json(502, {}); } });
    eq(await outcome(down), { ok: false, error: 'unreachable', host: '127.0.0.1' }, 'a token endpoint that is away is said as that');
    const mac = rig({ given: { token_type: 'mac' } });
    eq(await outcome(mac), { ok: false, error: 'failed' }, 'and a token of a kind this host cannot send is none');
    const full = rig({}, { person });
    full.store.refuse = true;
    eq([await outcome(full), (await tab).text === tabPage('Not signed in'), await until(() => full.svc.revoked.length), full.svc.revoked[0] === full.svc.refresh, await full.signIn.state('jira', full.m)], [{ ok: false, error: 'failed' }, true, 1, true, 'needs_sign_in'], 'a sign-in the store will not keep is not one, and is given back to the service');
  }

  section('how a sign-in ends');
  {
    const closed = async (address) => { try { const x = await fetch(new URL(address).searchParams.get('redirect_uri')); await x.arrayBuffer(); return false; } catch { return true; } };
    const late = rig({}, { ...NOBODY, limitMs: 500, lingerMs: 500 });
    const l = await late.start();
    eq(await soon(l.done), { ok: false, error: 'timeout' }, 'nobody answers: it ends at its limit');
    eq([(await browse(late.opened[0])).text === tabPage('Not signed in'), late.svc.at('token').length, late.signIn.standing('jira')], [true, 0, null], 'a yes after that is told so, and is not exchanged');
    assert(await until(() => closed(late.opened[0])), 'and a while later nothing listens there');
    const r = rig({}, { lingerMs: 500 });
    await r.signedIn();
    const back = new URL(r.opened[0]).searchParams;
    const again = await fetch(`${back.get('redirect_uri')}?code=other&state=${back.get('state')}`).catch(() => new Response('nothing listens there', { status: 503 }));
    eq([again.status, (await again.text()) === tabPage('Signed in to Jira'), r.svc.at('token').length], [200, true, 1], 'a tab gone back to after a yes says it is signed in, and exchanges nothing');
    assert(await until(() => closed(r.opened[0])), 'and there too the listener closes');

    const off = rig({}, NOBODY);
    const o = await off.start();
    eq([off.signIn.stop('jira'), await soon(o.done), off.signIn.standing('jira'), off.signIn.stop('jira'), (await browse(off.opened[0])).text === tabPage('Not signed in'), off.store.value()], [true, { ok: false, error: 'stopped' }, null, false, true, null], 'stopped by Off, it is over, and a yes in the tab does nothing');
    let release; let entered;
    const mid = rig({ token() { entered = true; return new Promise((x) => { release = () => x('go on'); }); } });
    const m = await mid.start();
    await until(() => entered);
    mid.signIn.stop('jira');
    release();
    eq([await soon(m.done), await until(() => mid.svc.revoked.length), mid.store.value(), await mid.signIn.state('jira', mid.m)], [{ ok: false, error: 'stopped' }, 1, null, 'needs_sign_in'], 'stopped while the code is being exchanged, what comes of it is given back and not kept');
    let there;
    const early = rig({ prm: () => { there = true; } }, NOBODY);
    const e = early.start();
    await until(() => there);
    early.signIn.stop('jira');
    eq([await soon(e, 1500).then(({ ok, error }) => ({ ok, error })), early.opened.length], [{ ok: false, error: 'stopped' }, 0], 'and stopped while its page is looked for, no page opens');
    const none = rig({}, { person: () => ({ ok: false, error: 'no program for it' }) });
    eq([await outcome(none), none.signIn.standing('jira'), logged.some((x) => /could not be opened \(no program for it\)/.test(x))], [{ ok: false, error: 'no_browser' }, null, true], 'with no browser to open, it says that and is over');
    const threw = rig({}, { person: (a) => { throw Object.assign(new Error(`spawn ${a}`), { code: 'EPERM' }); } });
    eq(await outcome(threw), { ok: false, error: 'no_browser' }, 'and so it does when the opener throws');
  }

  section('pressed again');
  {
    const r = rig({}, NOBODY);
    const a = await r.start();
    const b = await r.start();
    eq([b.ok, r.opened.length, r.opened[0] === r.opened[1], r.svc.at('register').length], [true, 2, true, 1], 'while one stands, the same address is opened again and nothing is asked of the service');
    await browse(r.opened[1]);
    eq([await soon(a.done), await soon(b.done)], [{ ok: true }, { ok: true }], 'and a yes in either tab is the answer to both');
    const two = rig({}, NOBODY);
    const both = await Promise.all([two.start(), two.start()]);
    eq([both.map((x) => x.ok), two.opened.length, two.svc.at('register').length], [[true, true], 1, 1], 'two presses at once are one sign-in and one page');
    two.signIn.stop('jira');
    const side = rig({}, NOBODY);
    const other = { ...side.m, id: 'other', name: 'Other' };
    const [x, y] = await Promise.all([side.start(), side.signIn.start('other', other)]);
    eq([x.ok, y.ok, new Set(side.opened.map((u) => new URL(u).searchParams.get('redirect_uri'))).size], [true, true, 2], 'two add-ons sign in side by side, each with a callback of its own');
    await browse(side.signIn.entry('other').flow.address);
    eq([await soon(y.done), side.signIn.standing('other'), side.signIn.standing('jira')], [{ ok: true }, null, { again: false }], 'and a yes to one is no yes to the other');
    side.signIn.close();
    const moved = rig({}, NOBODY);
    const old = await moved.start();
    const scoped = { ...moved.m, server: { ...moved.m.server, scopes: ['more'] } };
    const fresh = await moved.start(scoped);
    eq([await soon(old.done), fresh.ok, new URL(moved.opened[1]).searchParams.get('scope')], [{ ok: false, error: 'stopped' }, true, 'more'], 'an add-on replaced meanwhile by one that asks for more is asked for anew');
    moved.signIn.close();

    // Signed in already, for a browser that was on the wrong account.
    const well = rig({}, NOBODY);
    const one = await well.start(); await browse(well.opened[0]); await soon(one.done);
    const before = await well.token();
    const kept = well.store.value().refresh_token;
    const next = await well.start();
    eq([well.signIn.standing('jira'), await well.signIn.state('jira', well.m), (await well.token()).token === before.token, well.store.value().refresh_token === kept, well.svc.revoked.length], [{ again: true }, 'signed_in', true, true, 0], 'on one that is signed in, the sign-in it has stays in use');
    well.svc.on.say = ({ q }) => ({ error: 'access_denied', state: q.state });
    await browse(well.opened[1]);
    eq([await soon(next.done), (await well.token()).token === before.token, well.store.value().refresh_token === kept, well.svc.revoked.length], [{ ok: false, error: 'denied' }, true, true, 0], 'and after a no it still has it');
    well.svc.on.say = undefined;
    const third = await well.start(); await browse(well.opened[2]); await soon(third.done);
    const after = await well.token();
    eq([after.token !== before.token, after.epoch > before.epoch, await until(() => well.svc.revoked.length), well.svc.revoked[0] === kept, well.store.value().refresh_token !== kept], [true, true, 1, true, true], 'once the new one is accepted it takes its place, and the old one is taken back at the service');
  }

  /* ───────────────────────── what is kept ───────────────────────── */

  section('a token that has run out');
  {
    const r = rig();
    await r.signedIn();
    const a = await r.token();
    const first = r.store.value().refresh_token;
    r.clock.ahead += 28_000_000;
    eq([(await r.token()).token === a.token, r.svc.at('token').length], [true, 1], 'before its time it is used as it is');
    r.clock.ahead += 800_000;
    let atUse = null;
    const set = r.store.set;
    r.store.set = async function s(...x) { await sleep(60); const out = await set.apply(this, x); atUse = 'saved'; return out; };
    const [b, c, d] = await Promise.all([r.token(), r.token(), r.token({ refused: a.token })]);
    eq([b.ok, b.token !== a.token, b.token === c.token && c.token === d.token, r.svc.at('token').length, atUse], [true, true, true, 2, 'saved'], 'after it, three that ask at once cause one refresh, and get their token once the new refresh token is saved');
    const f = r.svc.at('token')[1].form;
    eq([f.grant_type, f.refresh_token === first, f.client_id === r.svc.client, f.resource, r.store.value().refresh_token === r.svc.refresh && r.svc.refresh !== first], ['refresh_token', true, true, r.svc.url, true], 'asked with the old one, for the same resource, and the new one kept in its place');
    // Killed between the save and the use: another run of the host, on the same store.
    const next = rig({}, { store: r.store, svc: r.svc });
    eq([await next.signIn.state('jira', next.m), (await next.token()).ok, r.svc.at('token').length], ['signed_in', true, 3], 'a host killed right after a save starts from what was saved');
    eq([(await next.token({ refused: 'an older token' })).ok, r.svc.at('token').length], [true, 3], 'a token refused after a newer one was given is no reason for another refresh');
    r.svc.on.sameRefresh = true;
    const sets = r.store.ops.filter((o) => o === 'set').length;
    next.clock.ahead += 30_000_000;
    eq([(await next.token()).ok, r.store.ops.filter((o) => o === 'set').length - sets], [true, 0], 'a service that gives the same refresh token again causes no save');

    const plain = rig({ noRefresh: true });
    await plain.signedIn();
    const only = plain.store.value();
    const again = rig({}, { store: plain.store, svc: plain.svc });
    const t = await again.token();
    eq([only.refresh_token, plain.svc.access.has(only.access_token), t.token === only.access_token], [undefined, true, true], 'a service that gives no refresh token: the token itself is what is kept, and is used after a restart');
    eq([await again.token({ refused: t.token }), plain.store.value(), await again.signIn.state('jira', again.m)], [{ ok: false, error: 'needs_sign_in' }, null, 'needs_sign_in'], 'and once refused it is over, and forgotten');
  }

  section('a refresh that fails');
  {
    const HOUR = 30_000_000;
    const after = async (on, opts) => { const r = rig({}, opts); await r.signedIn(); r.svc.on.token = on; r.clock.ahead += HOUR; return r; };
    for (const code of ['invalid_grant', 'invalid_client']) {
      const r = await after(({ json }) => { json(400, { error: code, error_description: `token ${r.svc.refresh}` }); });
      eq([await r.token(), r.store.value(), await r.signIn.state('jira', r.m)], [{ ok: false, error: 'needs_sign_in' }, null, 'needs_sign_in'], `${code}: signed out, and forgotten`);
    }
    let r0;   // (the rig in hand, whose token the service says back)
    for (const [what, on, want] of [
      ['a 500', ({ json }) => { json(500, { error: 'invalid_grant', error_description: `token ${r0.svc.refresh}` }); }, { ok: false, error: 'unreachable', host: '127.0.0.1', said: '127.0.0.1 answered 500.' }],
      ['too many requests', ({ json }) => { json(429, {}); }, { ok: false, error: 'unreachable', host: '127.0.0.1', said: '127.0.0.1 answered 429.' }],
      ['a 400 of another kind', ({ json }) => { json(400, { error: 'invalid_request', error_description: `token ${r0.svc.refresh}` }); }, { ok: false, error: 'not_answering', said: '127.0.0.1 answered 400.' }],
      ['a connection cut', ({ res }) => { res.destroy(); }, { ok: false, error: 'unreachable', host: '127.0.0.1' }],
    ]) {
      const r = r0 = await after(on);
      const kept = r.store.value();
      const got = await r.token();
      r.svc.on.token = undefined;
      eq([got, r.store.value(), await r.signIn.state('jira', r.m), (await r.token()).ok], [want, kept, 'signed_in', true], `${what}: the sign-in stays, and works again when the service does`);
    }
    // The store: away, or refusing.
    const s = await after(undefined);
    s.store.refuse = true;
    const got = await s.token();
    eq([got.ok, s.store.value().refresh_token !== s.svc.refresh, logged.some((l) => /renewed sign-in could not be saved \(the keychain refused it\)/.test(l))], [true, true, true], 'a new refresh token the store will not take is in use from memory, and the log says so');
    await s.signIn.beat();
    s.clock.ahead += HOUR;
    eq([(await s.token()).ok, s.svc.at('token').length], [true, 3], 'the next refresh is made with it');
    s.store.refuse = false;
    await s.signIn.beat();
    const ops = s.store.ops.length;
    await s.signIn.beat();
    eq([s.store.value().refresh_token === s.svc.refresh, s.store.ops.length - ops], [true, 0], 'and the save is tried again until it is taken, and then no more');

    const w = await after(undefined);
    w.store.away = true; w.store.takes = true;
    const kept = w.store.value().refresh_token;
    const sets = w.store.ops.filter((o) => o === 'set').length;
    eq([(await w.token()).ok, w.store.ops.filter((o) => o === 'set').length - sets, w.store.value().refresh_token === kept], [true, 0, true], 'a store that cannot be read just now is not written over');
    w.store.away = false;
    await w.signIn.beat();
    eq(w.store.value().refresh_token === w.svc.refresh, true, 'until it can be');
    const cold = rig({}, { store: w.store, svc: w.svc });
    w.store.away = true;
    eq([await cold.signIn.state('jira', cold.m), await cold.token()], ['secret_waiting', { ok: false, error: 'secret_waiting' }], 'a host that starts while the store is away is waiting, not signed out');
    w.store.away = false;
    eq(await cold.signIn.state('jira', cold.m), 'signed_in', 'and is signed in once it can be read');
    const press = rig({}, { store: w.store, svc: w.svc });
    w.store.away = true;
    eq([await press.signedIn(), w.store.value().refresh_token === w.svc.refresh], [{ ok: true }, true], 'a sign-in the person has just pressed for is kept all the same');
  }

  section('another address, and Remove');
  {
    const r = rig();
    await r.signedIn();
    const elsewhere = { ...r.m, server: { ...r.m.server, url: `${r.svc.url}/2` } };
    eq([await r.signIn.state('jira', elsewhere), await r.signIn.token('jira', elsewhere), await r.signIn.state('jira', r.m)], ['needs_sign_in', { ok: false, error: 'needs_sign_in' }, 'signed_in'], 'a sign-in at one address is not used at another');
    for (const junk of ['not json', '{"v":2}', '[]', '{"v":1,"url":"x"}']) {
      const j = rig(); j.store.kept.set(`jira/${SIGN_IN_KEY}`, junk);
      if (await j.signIn.state('jira', j.m) !== 'needs_sign_in') { assert(false, `a kept value that is no sign-in: ${junk}`); }
    }
    const kept = r.svc.refresh;
    const out = await r.signIn.forget('jira');
    eq([out.ok, await out.revoked, r.svc.revoked[0] === kept, r.store.value(), await r.signIn.state('jira', r.m)], [true, true, true, null, 'needs_sign_in'], 'removed: forgotten here, and taken back at the service');
    assert(logged.some((l) => /an ended sign-in: \S+ was asked to take it back and answered 200$/.test(l)), 'and the log says what the service answered');
    const hang = rig({ revoke: () => {} }, { revokeMs: 400 });
    await hang.signedIn();
    const t0 = Date.now();
    const h = await hang.signIn.forget('jira');
    const took = Date.now() - t0;
    eq([h.ok, took < 300, hang.store.value(), await soon(h.revoked, 3000)], [true, true, null, false], 'a service that does not answer holds nothing: it is forgotten at once, and given up on later', took);
    assert(logged.some((l) => /could not be taken back: .*did not answer within/.test(l)), 'and the log says that too');
    const never = rig();
    eq(await never.signIn.forget('jira').then(async (f) => [f.ok, await f.revoked]), [true, false], 'with none kept there is nothing to take back');
    const standing = rig({}, NOBODY);
    const s = await standing.start();
    await standing.signIn.forget('jira');
    eq(await soon(s.done), { ok: false, error: 'stopped' }, 'and a sign-in that stands ends with it');

    // Removed while a refresh is on its way: what comes back must not be kept.
    let release; let entered;
    const race = rig();
    await race.signedIn();
    race.svc.on.token = () => { entered = true; return new Promise((x) => { release = () => x('go on'); }); };
    race.clock.ahead += 30_000_000;
    const asked = race.token();
    await until(() => entered);
    await race.signIn.forget('jira');
    release();
    eq([await soon(asked), race.store.value(), await until(() => race.svc.revoked.length === 2), race.svc.revoked.includes(race.svc.refresh)], [{ ok: false, error: 'needs_sign_in' }, null, true, true], 'a refresh on its way when it was removed is not kept, and its new token is taken back too');

    // For real, in the store the host has.
    const file = join(FIX, 'addon-secrets.json');
    const f = rig({}, { store: fileStore(file) });
    await f.signedIn();
    eq([posix((statSync(file).mode & 0o777).toString(8)), Object.keys(JSON.parse(readFileSync(file, 'utf8')).jira)], [posix('600'), ['_sign_in']], 'in the host\'s own file it is under the add-on, with that file\'s mode');
    await f.signIn.forget('jira');
    eq(existsSync(file), false, 'and nothing of it is left after');
  }

  /* ───────────────────────── speaking to the service ───────────────────────── */

  const INIT = { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'orchestratinator', version: '1' } };
  /** A signed-in rig, and one exchange with its service. */
  const signed = async (on, opts) => { const r = rig(on, opts); const s = await r.signedIn(); if (!s.ok) throw new Error(`the rig is not signed in: ${s.error}`); r.svc.hits.length = 0; return r; };
  const speak = async (r, fn, ms = 5000, more = {}) => { const out = await talk({ id: 'jira', manifest: r.m, signIn: r.signIn, env: LOCAL, ...more }, ms, async (c) => { await c.request('initialize', INIT); c.notify('notifications/initialized'); return fn(c); }); answers.push(out); return out; };
  const call = (name = 'searchIssues', args = { q: 1 }) => async (c) => ({ ok: true, m: await c.request('tools/call', { name, arguments: args }) });
  const text = (out) => out.m?.result?.content?.[0]?.text ?? out.result?.content?.[0]?.text;

  section('talk: one exchange with the service');
  {
    const r = await signed();
    const out = await speak(r, call());
    const [init, note, tool] = r.svc.hits;
    eq([text(out), r.svc.hits.map((h) => h.body?.method ?? h.method)], ['did searchIssues {"q":1}', ['initialize', 'notifications/initialized', 'tools/call', ...(r.svc.hits.length > 3 ? ['DELETE'] : [])]], 'it opens, says so, and calls, in that order');
    const sid = note.headers['mcp-session-id'];
    eq([init.headers['mcp-session-id'], /^session-/.test(sid), tool.headers['mcp-session-id'] === sid, tool.headers['mcp-protocol-version'], init.headers.accept], [undefined, true, true, '2025-11-25', 'application/json, text/event-stream'], 'with the session and the version the service gave');
    assert(await until(() => !r.svc.sessions.size), 'and gives the session back at the end');

    const ev = await signed({
      call({ m, res }) {
        if (m.method !== 'tools/call') return 'go on';
        res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8' });
        const reply = JSON.stringify({ jsonrpc: '2.0', id: m.id, result: { content: [{ type: 'text', text: 'streamed é' }] } }, null, 1);
        const all = Buffer.from(`: hello\r\n\r\nevent: message\r\ndata: {"jsonrpc":"2.0","method":"notifications/progress","params":{}}\r\n\r\ndata: {"jsonrpc":"2.0","id":${m.id},"method":"ping"}\r\n\r\ndata: {"jsonrpc":"2.0","id":9999,"result":{"content":[]}}\n\n${reply.split('\n').map((l) => `data: ${l}`).join('\r\n')}\r\n\r\n`);
        // In pieces that cut a line, a CRLF and a letter of two bytes; and never ended.
        let at = 0;
        const next = () => { if (at >= all.length || res.destroyed) return; res.write(all.subarray(at, at += 7)); setImmediate(next); };
        next();
        return undefined;
      },
    });
    eq(text(await speak(ev, call())), 'streamed é', 'an answer as a stream of events is read to the reply, past what is not it, and not to its end');
    const cut = await signed({ call({ m, res }) { if (m.method !== 'tools/call') return 'go on'; res.writeHead(200, { 'content-type': 'text/event-stream' }).end(': nothing\n\n'); return undefined; } });
    eq((({ ok, why, host, said }) => ({ ok, why, host, said }))(await speak(cut, call())), { ok: false, why: 'protocol', host: '127.0.0.1', said: null }, 'a stream that ends without it is no answer');

    // The token.
    const old = await signed();
    old.svc.access.clear();
    const o = await speak(old, call());
    eq([text(o), old.svc.at('token').length], ['did searchIssues {"q":1}', 1], 'a 401 is answered with a new token, once, and the call goes on');
    const shut = await signed({ call: ({ json }) => { json(401, {}); } });
    const n = await speak(shut, call());
    eq([n.ok, n.why, shut.svc.at('token').length, shut.svc.hits.filter((h) => h.body?.method === 'tools/call').length], [false, 'needs_sign_in', 1, 2], 'a second 401 is signed out, with nothing tried a third time');
    const ended = await signed();
    ended.svc.access.clear(); ended.svc.refresh = null;
    eq([(await speak(ended, call())).why, ended.store.value()], ['needs_sign_in', null], 'and so is a sign-in the service has ended');

    // The session.
    let lost = 0;
    const l = await signed({ call({ m, json }) { if (m.method === 'tools/call' && !lost++) { this.sessions.clear(); json(404, {}); return undefined; } return 'go on'; } });
    const lo = await speak(l, call());
    eq([text(lo), l.svc.hits.map((h) => h.body?.method).filter(Boolean)], ['did searchIssues {"q":1}', ['initialize', 'notifications/initialized', 'tools/call', 'initialize', 'notifications/initialized', 'tools/call']], 'a session the service has lost is begun again, and the call made in the new one');
    const always = await signed({ call({ m, json }) { if (m.method === 'tools/call') { json(404, {}); return undefined; } return 'go on'; } });
    eq([(await speak(always, call())).why, always.svc.hits.filter((h) => h.body?.method === 'tools/call').length], ['protocol', 2], 'once, and no more');

    // Answers that cannot be used.
    const faults = [];
    for (const [status, body, headers] of [[503, {}], [302, {}, { location: 'http://localhost:1/' }], [403, {}], [200, { jsonrpc: '2.0', id: 1, nothing: true }]]) {
      const f = await signed({ call: ({ m, json }) => { if (m.method !== 'tools/call') return 'go on'; json(status, body, headers); return undefined; } });
      const x = await speak(f, call());
      faults.push([x.why, x.error, f.svc.hits.filter((h) => h.body?.method === 'tools/call').length]);
    }
    eq(faults, [['unreachable', '127.0.0.1 answered 503', 1], ['protocol', '127.0.0.1 answered with a redirect (302)', 1], ['protocol', '127.0.0.1 answered 403', 1], ['protocol', '127.0.0.1 answered with no reply to what was asked', 1]], 'a service that is away, a redirect, a refusal and an answer that is none are each said, and no call is made twice');
    const err = await signed({ call: ({ m, json }) => { if (m.method !== 'tools/call') return 'go on'; json(400, { jsonrpc: '2.0', id: m.id, error: { code: -32602, message: 'no such project' } }); return undefined; } });
    eq((await speak(err, call())).m, { error: { code: -32602, message: 'no such project' } }, 'an error of the protocol\'s own is handed over as one, whatever the status');
    const slow = await signed({ call: ({ m }) => (m.method === 'tools/call' ? undefined : 'go on') });
    const t0 = Date.now();
    const s = await speak(slow, call(), 700);
    eq([s.ok, s.why, s.error, Date.now() - t0 < 2500], [false, 'timeout', 'it did not answer within 1s', true], 'the whole of it has one limit');
    const big = await signed({ call: ({ m, res }) => { if (m.method !== 'tools/call') return 'go on'; res.writeHead(200, { 'content-type': 'application/json' }); res.end(`"${'x'.repeat(300_000)}"`); return undefined; } });
    eq((await speak(big, call(), 5000, { answerMost: 100 * 1024 })).error, '127.0.0.1 answered with more than 100 KB', 'and so has the size of an answer');
    const echo = await signed({ call: ({ m, json, bearer }) => { if (m.method !== 'tools/call') return 'go on'; json(200, { jsonrpc: '2.0', id: m.id, result: { content: [{ type: 'text', text: `you sent ${bearer}` }] } }); return undefined; } });
    eq(text(await speak(echo, call())), 'you sent ***', 'a service that says the token back has it taken out');
    const thrown = await speak(await signed(), async () => { throw new Error('the caller\'s own'); });
    eq([thrown.ok, thrown.why, thrown.error], [false, 'protocol', 'the caller\'s own'], 'and what the caller throws is a failed exchange, as it is with a connector');
    const away = rig({}, { store: Object.assign(memory(), { away: true }) });
    eq((await speak(away, call())).why, 'secret_waiting', 'a store that cannot be read is said as that');
    const outside = await signed();
    const v = outside.store.value();
    outside.m.server = { ...outside.m.server, url: `${outside.svc.outside}/mcp` };
    outside.store.kept.set(`jira/${SIGN_IN_KEY}`, JSON.stringify({ ...v, url: outside.m.server.url }));
    const cold = rig({}, { store: outside.store, svc: outside.svc });
    eq([(await talk({ id: 'jira', manifest: outside.m, signIn: cold.signIn, env: LOCAL }, 3000, (c) => c.request('initialize', INIT))).ok, outside.svc.hits.filter((h) => h.host.startsWith('localhost')).length], [false, 0], 'and a server outside the add-on\'s sites is never called');
  }

  section('the door for the desks');
  {
    const faults = [];
    const doorOf = (r, opts = {}) => new Door({ signIn: r.signIn, env: LOCAL, log, warn: log, onFault: (id, f) => faults.push([id, f.why, f.host]), ...opts });
    const r = await signed();
    const door = doorOf(r);
    eq([door.port, r.svc.hits.length], [null, 0], 'with no add-on signed in there is none');
    const srv = await door.open('jira', r.m);
    hide('the door\'s word', srv.headers.Authorization.slice(7));
    eq([srv.type, srv.url, /^Bearer [\w-]{43}$/.test(srv.headers.Authorization), Object.keys(srv)], ['http', `http://127.0.0.1:${door.port}/jira`, true, ['type', 'url', 'headers']], 'a desk is handed an address on 127.0.0.1 and a word');
    eq([await door.open('jira', r.m), r.svc.hits.length], [srv, 0], 'the same at every hand-over, and nothing is asked of the service for it');
    assert(![...r.svc.access, r.svc.refresh].some((t) => JSON.stringify(srv).includes(t)), 'with nothing of the sign-in in it');
    const raw = (path, { method = 'POST', headers = {}, body } = {}) => new Promise((resolve, reject) => {
      const q = httpRequest({ host: '127.0.0.1', port: door.port, path, method, headers: { authorization: srv.headers.Authorization, 'content-type': 'application/json', ...headers } }, (x) => { let t = ''; x.on('data', (d) => { t += d; }); x.on('end', () => resolve({ status: x.statusCode, headers: x.headers, json: t ? JSON.parse(t) : null })); });
      q.on('error', reject);
      q.end(body === undefined ? JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }) : body);
    });
    const rpc = async (method, params, opts = {}) => (await raw('/jira', { body: JSON.stringify({ jsonrpc: '2.0', id: 'a1', method, params }), ...opts })).json;

    const statuses = async (cases) => { const out = []; for (const c of cases) out.push((await raw(...c)).status); return out; };
    eq((await raw('/jira')).json, { jsonrpc: '2.0', id: 1, result: {} }, 'with the word it answers');
    eq(await statuses([['/jira', { headers: { authorization: 'Bearer wrong' } }], ['/jira', { headers: { authorization: '' } }], ['/jira', { headers: { authorization: srv.headers.Authorization.slice(7) } }], ['/jira', { headers: { authorization: `${srv.headers.Authorization}x` } }]]), [404, 404, 404, 404], 'a wrong word, or none, is answered as though nothing were there, and not with 401');
    eq(await statuses([['/jira', { headers: { host: `localhost:${door.port}` } }], ['/jira', { headers: { host: 'evil.example.com' } }], ['/jira', { headers: { host: '127.0.0.1' } }]]), [404, 404, 404], 'so is another name for this computer');
    eq(await statuses([['/jira', { headers: { origin: `http://127.0.0.1:${door.port}` } }], ['/jira', { headers: { origin: 'null' } }]]), [404, 404], 'and any page of a browser, whatever it says it is');
    eq(await statuses([['/'], ['/other'], ['/jira/x'], ['/jira?x=1']]), [404, 404, 404, 404], 'and any other path');
    const g = await raw('/jira', { method: 'GET', body: '' });
    eq([g.status, g.headers.allow, (await raw('/jira', { method: 'DELETE', body: '' })).status, (await raw('/jira', { method: 'GET', body: '', headers: { authorization: 'x' } })).status], [405, 'POST', 405, 404], 'it has no stream to listen to and no session to end');
    eq(await statuses([['/jira', { body: 'not json' }], ['/jira', { body: '[{"jsonrpc":"2.0","id":1,"method":"ping"}]' }], ['/jira', { body: '{"jsonrpc":"2.0","method":"notifications/initialized"}' }]]), [400, 400, 202], 'a body that is not one request is refused, and a notification taken');
    eq(r.svc.hits.length, 0, 'and none of that reached the service');

    const init = await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {} });
    eq([init.id, init.result, r.svc.hits.length], ['a1', { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'Jira', version: '1.0.0' } }, 0], 'it says it has tools, and no prompts or resources, without waiting for the service');
    eq((await rpc('initialize', { protocolVersion: '1999-01-01' })).result.protocolVersion, '2025-11-25', 'in this host\'s own version for one it does not know');
    const before = door.listed('jira');
    const list = await rpc('tools/list');
    eq([before, door.listed('jira'), door.listed('other')], [false, true, false], 'the host can ask whether a desk has had its tools listed');
    eq([list.result.tools, r.svc.hits.filter((h) => h.body?.method === 'tools/list').length, 'nextCursor' in list.result], [[TOOLS[0], TOOLS[2]], 2, false], 'of the service\'s tools, both pages, those the manifest names, as the service describes them; one it names that is not there is not there');
    const done = await rpc('tools/call', { name: 'get-issue', arguments: { key: 'OR-2' }, _meta: { progressToken: 7 }, task: {} });
    const sent = r.svc.hits.at(-1).body.params;
    eq([text(done), sent], ['did get-issue {"key":"OR-2"}', { name: 'get-issue', arguments: { key: 'OR-2' } }], 'a tool is called with its name and what it is given, and no more');
    const count = r.svc.hits.length;
    const unnamed = await rpc('tools/call', { name: 'delete-all', arguments: {} });
    eq([unnamed.error, r.svc.hits.length - count], [{ code: -32602, message: 'Jira has no tool of that name.' }, 0], 'one the manifest does not name is refused here, and the service never hears of it');
    const nots = [];
    for (const m of ['prompts/list', 'resources/read', 'sampling/createMessage', 'logging/setLevel', 'tasks/list']) nots.push((await rpc(m)).error?.code);
    eq([nots, r.svc.hits.length - count], [Array(5).fill(-32601), 0], 'and nothing else is passed at all');
    await Promise.all([rpc('tools/call', { name: 'searchIssues' }), rpc('tools/call', { name: 'get-issue' })]);
    eq([r.svc.hits.filter((h) => h.body?.method === 'initialize').length, r.svc.sessions.size], [1, 1], 'every desk is in one session of the service\'s');
    r.svc.access.clear();
    const both = await Promise.all([rpc('tools/call', { name: 'searchIssues' }), rpc('tools/call', { name: 'get-issue' }), rpc('tools/call', { name: 'searchIssues' })]);
    eq([both.every((x) => /^did /.test(text(x))), r.svc.at('token').length], [true, 1], 'three calls whose token has run out cause one refresh, and all three are answered');

    // Another account signed in to: the session of the one before is not used for it.
    const s1 = [...r.svc.sessions][0];
    await r.signedIn();
    r.svc.hits.length = 0;
    eq([text(await rpc('tools/call', { name: 'searchIssues' })), r.svc.hits.filter((h) => h.body).map((h) => h.body.method), r.svc.hits.at(-1).headers['mcp-session-id'] !== s1], ['did searchIssues undefined'.replace('undefined', '{}'), ['initialize', 'notifications/initialized', 'tools/call'], true], 'signed in again, a session of its own is begun');

    // Signed out, and away.
    faults.length = 0;
    r.svc.on.call = ({ json }) => { json(503, {}); };
    const down = await rpc('tools/call', { name: 'searchIssues' });
    eq([down.result.isError, text(down), faults], [true, 'Jira cannot be used just now: 127.0.0.1 answered 503.', [['jira', 'unreachable', '127.0.0.1']]], 'a service that is away: the tool says so in words, and the host hears of it');
    eq((await rpc('tools/list')).result?.tools.length, 2, 'its tools are still listed, as they last were');
    r.svc.on.call = undefined;
    r.svc.access.clear(); r.svc.refresh = null; faults.length = 0;
    const res = await raw('/jira', { body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'searchIssues' } }) });
    eq([res.status, res.headers['www-authenticate'], res.json.result, faults], [200, undefined, { content: [{ type: 'text', text: 'Jira is signed out. A person has to sign in again in Settings, Add-ons.' }], isError: true }, [['jira', 'needs_sign_in', '127.0.0.1']]], 'signed out: the tool says that, by an answer that is no 401');
    eq((await rpc('initialize', {})).result.serverInfo.name, 'Jira', 'and a desk that starts then is still answered');

    // Slow, large, and a desk that leaves.
    const slow = await signed({ call: ({ m, res: x }) => { if (m.method !== 'tools/call') return 'go on'; slow.left = false; x.on('close', () => { slow.left = true; }); return undefined; } });
    const d2 = doorOf(slow, { toolMs: 400, askMost: 2000 });
    const at2 = await d2.open('jira', slow.m);
    hide('the door\'s word', at2.headers.Authorization.slice(7));
    const post = (body, init = {}) => fetch(at2.url, { method: 'POST', headers: at2.headers, body: JSON.stringify(body), ...init });
    const j = await (await post({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'searchIssues' } })).json();
    eq(text(j), 'Jira cannot be used just now: 127.0.0.1 did not answer within 0.4s.', 'a tool that takes too long is given up on, in words');
    d2.toolMs = 20_000; faults.length = 0; slow.left = null;
    const ac = new AbortController();
    const leaving = post({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'searchIssues' } }, { signal: ac.signal }).catch(() => 'left');
    await until(() => slow.left === false);
    ac.abort();
    eq([await leaving, await until(() => slow.left), faults], ['left', true, []], 'a desk that goes away is not waited for at the service, and is no fault of it');
    eq((await post({ jsonrpc: '2.0', id: 1, method: 'ping', params: { x: 'x'.repeat(5000) } })).status, 413, 'and a request that is too large is not read');

    // Two add-ons, and the last one's end.
    const port = door.port;
    const other = await door.open('other', { ...r.m, id: 'other', name: 'Other' });
    hide('the door\'s word', other.headers.Authorization.slice(7));
    eq([new URL(other.url).port, other.headers.Authorization !== srv.headers.Authorization, (await raw('/other')).status, (await raw('/other', { headers: { authorization: other.headers.Authorization } })).status], [String(port), true, 404, 200], 'a second add-on is behind the same door, and one\'s word does not open the other');
    await door.close('jira');
    eq([(await raw('/jira')).status, (await raw('/other', { headers: { authorization: other.headers.Authorization } })).status], [404, 200], 'one closed is not there, and the other is');
    await door.close('other');
    eq([door.port, await fetch(`http://127.0.0.1:${port}/other`).then(() => 'open', () => 'closed')], [null, 'closed'], 'and with the last of them the door is gone');
    const back = await door.open('jira', r.m);
    eq(back.headers.Authorization, srv.headers.Authorization, 'opened again, an add-on has the word it had in this run of the host');
    const run2 = doorOf(r); const fresh = await run2.open('jira', r.m);
    hide('the door\'s word', fresh.headers.Authorization.slice(7));
    assert(fresh.headers.Authorization !== srv.headers.Authorization, 'and another in the next');

    // 127.0.0.1 and nowhere else.
    const lan = Object.values(networkInterfaces()).flat().find((i) => i.family === 'IPv4' && !i.internal)?.address;
    const reach = (host, p) => new Promise((resolve) => { const c = net.connect({ host, port: p, timeout: 1500 }, () => { c.destroy(); resolve('open'); }); c.on('error', () => resolve('closed')); c.on('timeout', () => { c.destroy(); resolve('closed'); }); });
    const w = rig({}, NOBODY);
    await w.start();
    const cb = Number(new URL(new URL(w.opened[0]).searchParams.get('redirect_uri')).port);
    eq([await reach('127.0.0.1', run2.port), await reach('127.0.0.1', cb), ...(await Promise.all([['::1', run2.port], ['::1', cb], ...(lan ? [[lan, run2.port], [lan, cb]] : [])].map((x) => reach(...x))))], ['open', 'open', ...Array(lan ? 4 : 2).fill('closed')], `the door and the callback are on 127.0.0.1, and not on ::1${lan ? ' or this computer\'s own address on its network' : ''}`);
    w.signIn.close();
    eq(await until(() => reach('127.0.0.1', cb).then((x) => x === 'closed')), true, 'a host that stops closes a sign-in\'s listener at once');
    await run2.stop(); await d2.stop(); await door.stop();
    assert(bound.length > 60 && bound.every((a) => a?.address === '127.0.0.1'), `nothing here ever listened anywhere else (${bound.length} listeners)`, bound.filter((a) => a?.address !== '127.0.0.1'));
  }

  section('what was logged and answered');
  {
    const all = [...logged, ...answers.map((a) => JSON.stringify(a))];
    const found = [...hidden].filter(([v]) => all.some((l) => l.includes(v) || l.includes(encodeURIComponent(v)))).map(([, what]) => what);
    const kinds = new Set(hidden.values());
    eq([[...new Set(found)], ['access token', 'refresh token', 'code', 'client id', 'verifier', 'state', 'the door\'s word'].filter((k) => !kinds.has(k))], [[], []], `no token, code, verifier, client id, state or word in any of ${all.length} lines and answers (${hidden.size} looked for)`);
    assert(!all.some((l) => /code_challenge|response_type=|redirect_uri|error_description|The user said no|no such token/.test(l)), 'no sign-in address, and nothing of the service\'s own words', all.find((l) => /code_challenge|response_type=|redirect_uri|error_description|The user said no|no such token/.test(l)));
    assert(['signed in', 'signed out (', 'answered with access_denied', 'nobody answered'].every((w) => logged.some((l) => l.includes(w))), 'and it does say what happened: signed in, signed out, refused, nobody came');
  }
} catch (err) {
  console.log(`  ✗ the suite stopped: ${err.stack}`);
  failures++;
} finally {
  rmSync(FIX, { recursive: true, force: true });
}
console.log(failures ? `\naddon-signin: ${failures} failed` : '\naddon-signin: all passed');
process.exit(failures ? 1 : 0);
