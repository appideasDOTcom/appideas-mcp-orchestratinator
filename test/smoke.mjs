// End-to-end smoke test: spawns the server, connects two clients (free + pro)
// with header-bound identities, and exercises auth, contracts, messages, tasks,
// and the stale-claim self-heal.
//
// Every server started here passes ORCH_AUTH_TOKEN explicitly, so the test says
// which auth mode it means instead of inheriting whatever is in your .env
// (which the server now loads for bare runs).
//   npm run smoke
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { createHash } from 'node:crypto';
import { existsSync, rmSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { VERSIONED, versionIn } from '../scripts/set-version.mjs';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const PORT = Number(process.env.SMOKE_PORT ?? 8899);
const DB_PATH = `./data/smoke-${process.pid}.db`;
const BASE = `http://localhost:${PORT}/mcp`;
const CHANNEL = 'smoke-pair';
const KEY = 'smoke-shared-secret';
const AUTH_HEADER = 'X-Orchestratinator-Key';

let failures = 0;
const assert = (cond, msg) => {
  console.log(`  ${cond ? '✓' : '✗'} ${msg}`);
  if (!cond) failures++;
};
const parse = (res) => JSON.parse(res.content[0].text);
const call = (client, name, args = {}) => client.callTool({ name, arguments: args }).then(parse);

function startServer(port, dbPath, extraEnv = {}) {
  return spawn('node', ['src/server.js'], {
    env: {
      ...process.env,
      PORT: String(port),
      DB_PATH: dbPath,
      ...extraEnv,
    },
    stdio: 'inherit',
  });
}
async function waitHealthy(port) {
  for (let i = 0; i < 50; i++) {
    try { if ((await fetch(`http://localhost:${port}/health`)).ok) return true; } catch { /* retry */ }
    await sleep(100);
  }
  return false;
}
async function makeClient(agent, base, key = KEY) {
  const headers = { 'X-Channel': CHANNEL, 'X-Agent': agent };
  if (key) headers[AUTH_HEADER] = key;
  const transport = new StreamableHTTPClientTransport(new URL(base), { requestInit: { headers } });
  const client = new Client({ name: `smoke-${agent}`, version: '0.0.0' });
  await client.connect(transport);
  return { client, transport };
}
/**
 * Hand-rolled connect: the handshake and nothing else — no notification stream,
 * no DELETE — i.e. what a client that opens a throwaway session per turn leaves
 * behind on the server.
 *
 * The closing `notifications/initialized` is part of it because a real client
 * sends one, and the server now treats it as the moment a session becomes
 * supersedable. A fixture that skipped it used to stand in for a churning client
 * and no longer can: it would model a client stuck mid-handshake, which is the
 * one thing supersede must leave alone.
 */
async function rawInitialize(port, agent) {
  const sid = await rawInitializeOnly(port, agent);
  await rawNotifyInitialized(port, sid);
  return sid;
}
/** The first half only: a connection that has not finished shaking hands yet. */
async function rawInitializeOnly(port, agent) {
  const res = await fetch(`http://localhost:${port}/mcp`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      'X-Channel': CHANNEL,
      'X-Agent': agent,
      [AUTH_HEADER]: KEY,
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'smoke-raw', version: '0.0.0' } },
    }),
  });
  await res.text(); // drain so the response stream doesn't stay open
  return res.headers.get('mcp-session-id');
}
/** The second half of the handshake, on its own so a test can withhold it. */
function rawNotifyInitialized(port, sessionId) {
  return fetch(`http://localhost:${port}/mcp`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      'mcp-session-id': sessionId,
      [AUTH_HEADER]: KEY,
    },
    body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
  }).then(async (r) => { await r.text(); return r.status; });
}
const rmDb = (p) => { for (const ext of ['', '-wal', '-shm']) { try { rmSync(p + ext); } catch { /* ignore */ } } };

const server = startServer(PORT, DB_PATH, { ORCH_AUTH_TOKEN: KEY, ORCH_AUTH_MODE: 'enforce' });

try {
  if (!(await waitHealthy(PORT))) throw new Error('server did not become healthy');
  console.log('server healthy\n');

  console.log('auth (enforce)');
  // The whole point of the shared secret: a client that doesn't hold it can't
  // open a session, so it never reaches a tool. Both the missing and the wrong
  // key must fail — a truncated/pasted-wrong token is the likelier mistake.
  for (const [label, headers] of [
    ['no key at all', {}],
    ['a wrong key', { [AUTH_HEADER]: `${KEY}-nope` }],
    ['a bearer token that does not match', { authorization: 'Bearer definitely-not-it' }],
  ]) {
    const res = await fetch(BASE, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'X-Channel': CHANNEL, 'X-Agent': 'intruder', ...headers },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'intruder', version: '0.0.0' } } }),
    });
    await res.text();
    assert(res.status === 503, `initialize with ${label} is rejected, 503 (not 401: see mcpGuard)`);
  }
  // ...and the rejection happens before a session exists, so a locked-out client
  // can't show up on the board.
  const beforeAuthState = await (await fetch(`http://localhost:${PORT}/api/state`)).json();
  assert(!beforeAuthState.sessions.some((s) => s.agent === 'intruder'), 'a rejected client leaves no session behind');
  // The healthcheck runs inside the container and holds no key, so it stays open.
  assert((await fetch(`http://localhost:${PORT}/health`)).ok, '/health stays reachable without a key');
  // Authorization: Bearer is accepted as an alternative to the custom header.
  // Probing with a sessionless non-initialize call keeps this from leaving an
  // extra session and agent row behind to skew the counts asserted further down:
  // 400 means the guard passed it through and the MCP layer answered.
  const bearer = await fetch(BASE, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${KEY}` },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
  });
  await bearer.text();
  assert(bearer.status === 400, 'Authorization: Bearer <token> is accepted too (reaches MCP, which wants a session)');

  const { client: free, transport: freeT } = await makeClient('free', BASE);
  const { client: pro, transport: proT } = await makeClient('pro', BASE);

  console.log('identity / presence');
  const who = await call(free, 'whoami');
  assert(who.channel === CHANNEL && who.agent === 'free', 'free identity bound from header');

  console.log('contracts');
  const set1 = await call(free, 'set_contract', { key: 'filters.sync_payload', value: { args: ['post_id', 'payload'], since: '1.0' } });
  assert(set1.version === 1, 'first contract write is version 1');
  const got = await call(pro, 'get_contract', { key: 'filters.sync_payload' });
  assert(got.entry?.value?.since === '1.0', 'pro reads contract written by free');
  const set2 = await call(free, 'set_contract', { key: 'filters.sync_payload', value: { args: ['post_id', 'payload', 'ctx'], since: '1.1' } });
  assert(set2.version === 2, 'rewrite bumps version to 2');

  console.log('messages');
  await call(free, 'send_message', { to: 'pro', body: { kind: 'heads-up', text: 'signature is now 3 args' } });
  await call(free, 'send_message', { body: 'broadcast: contract v2 landed' });
  const poll1 = await call(pro, 'poll_messages', {});
  assert(poll1.count === 2, 'pro receives direct message + broadcast');
  const poll2 = await call(pro, 'poll_messages', { since: poll1.cursor });
  assert(poll2.count === 0, 'cursor prevents re-reading messages');
  assert(poll2.since_ahead === undefined, 'and a cursor of this instance\'s own is not called another\'s');
  // A cursor remembered from another instance: its ids are a different
  // sequence, and one above this instance's newest was never issued here.
  await call(free, 'send_message', { to: 'pro', body: 'one more, after the cursor' });
  const foreign = await call(pro, 'poll_messages', { since: 900000 });
  assert(foreign.since_ahead?.asked === 900000 && foreign.since_ahead.read_from === poll1.cursor, 'a since above the newest id here is said to be another instance\'s, and names where it read from instead');
  assert(foreign.count === 1 && foreign.messages[0].body === 'one more, after the cursor', 'the poll reads from this instance\'s own record of the agent, so what was waiting arrives');
  assert(foreign.cursor === foreign.messages[0].id, 'and hands back a cursor of this instance\'s');
  const onward = await call(pro, 'poll_messages', { since: foreign.cursor });
  assert(onward.count === 0 && onward.since_ahead === undefined, 'which then reads as any other');
  const stillFar = await call(pro, 'poll_messages', { since: 900000 });
  assert(stillFar.count === 0 && stillFar.cursor === foreign.cursor, 'the far number is never written down as what the agent has read');
  const selfPoll = await call(free, 'poll_messages', {});
  assert(selfPoll.count === 0, 'sender does not receive its own messages');

  console.log('tasks');
  const opened = await call(free, 'open_task', { title: 'update consumers to 3-arg filter', assignee: 'pro' });
  const tid = opened.id;
  const openList = await call(pro, 'list_tasks', { status: 'open' });
  assert(openList.tasks.some((t) => t.id === tid), 'pro sees the open task');
  const claimed = await call(pro, 'claim_task', { id: tid });
  assert(claimed.claimed === true, 'pro claims the task');
  const mine = await call(pro, 'list_tasks', { mine: true });
  assert(mine.tasks.some((t) => t.id === tid && t.status === 'claimed'), 'task shows as claimed by pro');
  const done = await call(pro, 'complete_task', { id: tid, note: 'done in PR #42' });
  assert(done.completed === true, 'pro completes the task');

  console.log('dashboard');
  await call(pro, 'set_status', { status: 'waiting', detail: 'e2e public tier, ~8m', ttl_seconds: 600 });
  const state = await (await fetch(`http://localhost:${PORT}/api/state`)).json();
  const chan = state.channels.find((c) => c.channel === CHANNEL);
  assert(!!chan, 'dashboard state lists the channel');
  assert(state.sessions.length === 2, 'both live MCP sessions are reported as connected');
  assert(chan.agents.every((a) => a.presence === 'connected'), 'free + pro show as connected');
  const proAgent = chan.agents.find((a) => a.agent === 'pro');
  assert(proAgent?.state.source === 'reported', 'self-reported status wins for pro');
  assert(proAgent?.state.label === 'waiting', 'reported state is the enum, not a guess');
  assert(proAgent?.state.detail === 'e2e public tier, ~8m', 'the human-readable detail survives to the dashboard');
  // The age display free asked for is only honest if the timestamp is exposed.
  assert(!!proAgent?.reported_at && !!proAgent?.reported_expires_at, 'reported status carries its timestamp and expiry');
  assert(Date.parse(proAgent.reported_expires_at) > Date.parse(proAgent.reported_at), 'expiry is after the report');

  // The tone must come from the declared state, not from keywords in prose —
  // "reviewing the design" is work, and the old regex called it waiting.
  await call(free, 'set_status', { status: 'working', detail: 'reviewing pending blocked design' });
  const toned = await (await fetch(`http://localhost:${PORT}/api/state`)).json();
  const freeToned = toned.channels.find((c) => c.channel === CHANNEL).agents.find((a) => a.agent === 'free');
  assert(freeToned?.state.tone === 'busy', 'tone follows the declared state, not words in the detail');
  assert(chan.tasks.done === 1 && chan.contracts === 1, 'channel task/contract counts');

  // `blocked` must be distinguishable from `waiting` — one needs a human, the
  // other resolves on its own, and a single "waiting" tone hides the difference.
  await call(pro, 'set_status', { status: 'blocked', detail: 'needs a decision on AISS_Otp' });
  const blockedState = await (await fetch(`http://localhost:${PORT}/api/state`)).json();
  const proBlocked = blockedState.channels.find((c) => c.channel === CHANNEL).agents.find((a) => a.agent === 'pro');
  assert(proBlocked.state.tone === 'blocked', 'blocked gets its own tone, distinct from waiting');

  // A free-form status has to be refused: accepting it silently would put the
  // tone back on keyword-guessing, which is the thing the enum replaced.
  const loose = await pro.callTool({ name: 'set_status', arguments: { status: 'waiting on e2e' } })
    .then((r) => ({ rejected: r?.isError === true }), () => ({ rejected: true }));
  assert(loose.rejected, 'a free-form status is refused rather than silently guessed at');

  const feed = await (await fetch(`http://localhost:${PORT}/api/activity?limit=50`)).json();
  const kinds = feed.rows.map((r) => r.kind);
  assert(kinds.includes('message') && kinds.includes('task.opened') && kinds.includes('contract.set'),
    'activity feed spans messages, tasks and contracts');
  assert(kinds.includes('task.done'), 'task completion appears in the feed');
  const times = feed.rows.map((r) => Date.parse(r.ts));
  assert(times.every((t, i) => i === 0 || times[i - 1] >= t), 'feed is ordered newest-first');
  assert(feed.rows.every((r) => r.channel === CHANNEL), 'feed rows carry their channel');
  const scoped = await (await fetch(`http://localhost:${PORT}/api/activity?channel=nope`)).json();
  assert(scoped.count === 0, 'channel filter scopes the feed');

  const page = await fetch(`http://localhost:${PORT}/`);
  const html = await page.text();
  assert(page.ok && html.includes('<title>orchestratinator</title>'), 'dashboard html is served at /');

  console.log('session lifecycle');
  const bogus = await fetch(`http://localhost:${PORT}/mcp`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-session-id': 'no-such-session', [AUTH_HEADER]: KEY },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
  });
  assert(bogus.status === 404, 'an unknown session id gets 404 (the spec cue to re-initialize)');

  // Model the client that opens a fresh session per turn and never tears the old
  // one down (no held-open SSE stream, no DELETE). Sessions like these must not
  // pile up: the newer one retires the older one for the same identity.
  const ghost1 = await rawInitialize(PORT, 'ghost');
  const ghost2 = await rawInitialize(PORT, 'ghost');
  assert(!!ghost1 && !!ghost2 && ghost1 !== ghost2, 'two throwaway sessions really are distinct');

  console.log('\none version, everywhere');
  {
    // The number in the dashboard header is the server's, and the server reads
    // it out of package.json rather than carrying a copy — so that half cannot
    // drift. What could, and did, is the other two: the plugin was bumped on
    // its own whenever a hook changed and the host was never bumped at all, so
    // three parts of one product claimed 0.9.0, 0.6.0 and 0.1.0 while the page
    // confidently reported the first of them as "the version".
    //
    // There is no way to make them read each other — Claude Code parses the
    // plugin manifest off disk, so its number has to be a literal — so this is
    // the enforcement: `npm run set-version` writes all three, and a bump that
    // misses one fails here instead of shipping.
    const want = versionIn('package.json');
    for (const file of VERSIONED) {
      assert(versionIn(file) === want, `${file} is ${want} (${versionIn(file)})`);
    }
    // The lock carries the number twice, and versionIn reads its top only
    // (QA, the milestone audit's re-measure). set-version writes both.
    const { readFileSync: readLock } = await import('node:fs');
    const lockOwn = JSON.parse(readLock('package-lock.json', 'utf8')).packages?.['']?.version;
    assert(lockOwn === want, `and package-lock.json's packages[""] is ${want} too (${lockOwn})`);
    const h = await (await fetch(`http://localhost:${PORT}/health`)).json();
    const st = await (await fetch(`http://localhost:${PORT}/api/state`)).json();
    assert(h.version === want, `and /health reports it (${h.version})`);
    assert(st.server?.version === want,
           `as does /api/state, which is the number the dashboard header prints (${st.server?.version})`);
    // And the host<->board protocol number beside it (desktop #288): one in
    // each package, read off the build by the board and by the host, and
    // the board refuses a host whose number is not its own — so the two
    // files in one tree must agree, or every host from this tree is refused.
    const proto = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8')).protocol;
    assert(Number.isInteger(proto('package.json')) && proto('package.json') >= 1, `package.json carries a protocol number (${proto('package.json')})`);
    assert(proto('host/package.json') === proto('package.json'), `host/package.json carries the same one (${proto('host/package.json')})`);
    assert(h.protocol === proto('package.json'), `and /health reports it (${h.protocol})`);
    assert(st.server?.protocol === proto('package.json'), `as does /api/state (${st.server?.protocol})`);
    // An add-on's manifest is checked by one file carried twice, since the
    // host is packed without src/ and has no dependencies. The two are held
    // byte for byte here: a rule changed in one alone, and the host would
    // hand a desk a connector the board had refused (or refuse one it took).
    const validator = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url));
    assert(validator('src/addon-manifest.js').equals(validator('host/addon-manifest.js')), 'host/addon-manifest.js is src/addon-manifest.js, byte for byte');
    // The reader of an archive from the public list (host/addon-tar.js) is
    // the list's own tools/tar.mjs, byte for byte: what its check passes
    // and what a host unpacks are then one rule. That file is in another
    // repository, so it is held twice: by its sum, here and everywhere,
    // which goes red when the host's copy is changed alone; and against
    // the file itself where the repository is beside this one (or
    // ORCH_ADDONS_REPO names it), which goes red when theirs has moved.
    // To move it: copy tools/tar.mjs over host/addon-tar.js, then this sum.
    const TAR_SUM = 'e985b5f4adc7ef37b7d8c1f3a2115b6c62d04124807a7e39a23cc2f57525b99e';
    // Line ends are taken out first: a Windows checkout writes CRLF, and
    // the sum is of the file as the repository keeps it.
    const lf = (buf) => Buffer.from(buf.toString('latin1').replace(/\r\n/g, '\n'), 'latin1');
    const tar = lf(validator('host/addon-tar.js'));
    assert(createHash('sha256').update(tar).digest('hex') === TAR_SUM, 'host/addon-tar.js is the add-ons repository\'s tools/tar.mjs as it was copied (its sha256)');
    const listRepo = process.env.ORCH_ADDONS_REPO || fileURLToPath(new URL('../../orchestratinator-add-ons', import.meta.url));
    if (existsSync(join(listRepo, 'tools', 'tar.mjs'))) {
      assert(lf(readFileSync(join(listRepo, 'tools', 'tar.mjs'))).equals(tar), 'and is that repository\'s file as it stands now, byte for byte');
    }
    // What stands before a connector's file goes the other way: written
    // here, copied there, so a connector is tried as it will be run.
    if (existsSync(join(listRepo, 'tools', 'addon-guard.mjs'))) {
      assert(lf(readFileSync(join(listRepo, 'tools', 'addon-guard.mjs'))).equals(lf(validator('host/addon-guard.js'))), 'its tools/addon-guard.mjs is host/addon-guard.js, byte for byte');
    }
    // What a phone compares (board.mobile): a positive integer, the one floor.js exports.
    const { MOBILE_API } = await import('../src/floor.js');
    assert(Number.isInteger(h.mobile_api) && h.mobile_api >= 1 && h.mobile_api === MOBILE_API, `and /health says the board.mobile version (${h.mobile_api})`);
  }

  {
    // CLAUDE.md is sent with every request of every session here, and grew to
    // 518 KB (about 190,000 tokens) with nobody deciding that it should. So its
    // size is held, and so is every note being named where it will be found.
    const { notesProblems, lostLines } = await import('../scripts/notes-check.mjs');
    const here = notesProblems(fileURLToPath(new URL('..', import.meta.url)));
    assert(here.length === 0, `CLAUDE.md is small and names every note (${here.join('; ') || 'nothing to look at'})`);
    const { mkdtempSync, mkdirSync, writeFileSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const p = mkdtempSync(`${tmpdir()}/notes-check-`);
    mkdirSync(`${p}/docs/agents/rounds`, { recursive: true });
    writeFileSync(`${p}/docs/agents/a.md`, '# a\n\n## Moved\n\nsee [x](../../host/x.js)\n');
    writeFileSync(`${p}/CLAUDE.md`, 'kept\nread `a.md`\n');
    assert(notesProblems(p).length === 0, 'a small file that names its note passes');
    assert(notesProblems(p, 10).some((x) => /over 10/.test(x)), 'one over the limit is said, with both numbers');
    writeFileSync(`${p}/docs/agents/b.md`, '# b\n');
    assert(notesProblems(p).some((x) => /b\.md is not named/.test(x)), 'so is a note nothing names');
    writeFileSync(`${p}/CLAUDE.md`, 'kept\nread `a.md`, `b.md`, `rounds/1.0.md`\n');
    assert(notesProblems(p).join() === 'CLAUDE.md names rounds/1.0.md, which is not there', 'and a name with no note behind it');
    assert(lostLines(p, 'kept\n\n## Moved\n\nsee [x](host/x.js)\n').length === 0, 'the proof finds every old line, a moved link included');
    assert(lostLines(p, 'kept\nkept\ngone\n').join() === '2: kept,3: gone', 'and names a line that was dropped, a repeated one too');
    rmSync(p, { recursive: true, force: true });
  }

  {
    // The release gate's package check (scripts/check-lock.mjs): installed
    // means the lock's exact version, not any version its range allows.
    // `npm ls --all` passed 1.4.0 against a locked 1.2.3 under ^1.2.0 (QA,
    // the milestone audit's re-measure, L2). A fabricated project in tmpdir.
    const { mkdtempSync, mkdirSync, writeFileSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const { execFileSync } = await import('node:child_process');
    const p = mkdtempSync(`${tmpdir()}/check-lock-`);
    const pkg = (path, version) => { mkdirSync(`${p}/${path}`, { recursive: true }); writeFileSync(`${p}/${path}/package.json`, JSON.stringify({ name: path.split('node_modules/').pop(), version })); };
    writeFileSync(`${p}/package-lock.json`, JSON.stringify({ lockfileVersion: 3, packages: {
      '': { name: 'fab', version: '0.0.0', dependencies: { lib: '^1.2.0' } },
      'node_modules/lib': { version: '1.2.3' },
      'node_modules/lib/node_modules/inner': { version: '2.0.0' },
      'node_modules/other-platform': { version: '1.0.0', optional: true },
    } }));
    pkg('node_modules/lib', '1.2.3');
    pkg('node_modules/lib/node_modules/inner', '2.0.0');
    const check = () => { try { return { rc: 0, out: execFileSync('node', ['scripts/check-lock.mjs', p]).toString() }; } catch (err) { return { rc: err.status, out: String(err.stdout) }; } };
    const same = check();
    assert(same.rc === 0 && /2 of 2 installed packages are the lock's versions/.test(same.out), `the lock check passes the lock's own versions, an absent optional package left alone (${same.out.trim()})`);
    pkg('node_modules/lib', '1.4.0');
    const inRange = check();
    assert(inRange.rc === 1 && /node_modules\/lib: 1\.4\.0 installed, the lock has 1\.2\.3/.test(inRange.out), `and refuses a version inside the range that is not the lock's, naming it (${inRange.out.trim().split('\n').pop()})`);
    pkg('node_modules/lib', '1.2.3');
    rmSync(`${p}/node_modules/lib/node_modules/inner`, { recursive: true });
    const missing = check();
    assert(missing.rc === 1 && /inner: not installed \(the lock has 2\.0\.0\)/.test(missing.out), 'and a nested package the lock names that is not installed');
    rmSync(p, { recursive: true, force: true });
    const tree = (() => { try { return { rc: 0, out: execFileSync('node', ['scripts/check-lock.mjs']).toString() }; } catch (err) { return { rc: err.status, out: String(err.stdout) }; } })();
    assert(tree.rc === 0, `this tree's node_modules is its lock's (${tree.out.trim().split('\n')[0]})`);
    // What runs is exact, and is the lock's (0.14.6, desktop-dev's reading of
    // QA's 0.14.5 OK): the desktop app installs this package as a dependency,
    // npm ignores a dependency's lock, and a caret range let the app's board
    // resolve MCP SDK 1.32.2 where every chain here ran 1.29.0. Exact versions
    // equal to the lock make the app ship what was tested; the image is
    // unchanged (it installs the lock with npm ci).
    const pkgJson = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
    const lockJson = JSON.parse(readFileSync(new URL('../package-lock.json', import.meta.url), 'utf8'));
    const loose = Object.entries(pkgJson.dependencies ?? {}).filter(([k, v]) => v !== lockJson.packages?.[`node_modules/${k}`]?.version);
    assert(Object.keys(pkgJson.dependencies ?? {}).length > 0 && !loose.length, `every runtime dependency is an exact version, the lock's own (${loose.map(([k, v]) => `${k} ${v}`).join(', ') || 'all exact'})`);
    assert(JSON.stringify(lockJson.packages?.['']?.dependencies) === JSON.stringify(pkgJson.dependencies), 'and the lock records the same, so npm ci takes it as in step');
  }

  const health = await (await fetch(`http://localhost:${PORT}/health`)).json();
  assert(health.session_stats.superseded >= 1, 'the abandoned session is superseded, not leaked');
  assert(health.sessions === 3, `only the live sessions remain (${health.sessions}: free, pro, ghost)`);

  const retired = await fetch(`http://localhost:${PORT}/mcp`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-session-id': ghost1, [AUTH_HEADER]: KEY },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
  });
  assert(retired.status === 404, 'the superseded session answers 404 so the client re-initializes');

  // ...and re-initializing is allowed to still be carrying the dead id. This is
  // the case that broke: Claude Code keeps the last session id across
  // `claude --resume`, so a conversation handed back from the floor to the
  // editor arrives with an id whose window has just closed. Refusing the
  // handshake over a leftover header left the agent with no tools at all, on
  // the board it had been working on a moment earlier. The body says
  // `initialize`, which is a request for a new session however stale the header.
  const reinit = await fetch(`http://localhost:${PORT}/mcp`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json', accept: 'application/json, text/event-stream',
      'mcp-session-id': ghost1, 'X-Channel': CHANNEL, 'X-Agent': 'ghost', [AUTH_HEADER]: KEY,
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'resumed', version: '0.0.0' } } }),
  });
  await reinit.text();
  const ghost3 = reinit.headers.get('mcp-session-id');
  assert(reinit.status === 200, 'an initialize carrying a dead session id is honoured rather than refused');
  assert(!!ghost3 && ghost3 !== ghost1 && ghost3 !== ghost2, 'and it is answered with a new session, not the dead one');

  // The 404 above is still the right answer for a request that carries no
  // handshake — that is the cue the client acts on, and losing it would leave a
  // stale client with nothing to react to.
  const stillGone = await fetch(`http://localhost:${PORT}/mcp`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-session-id': ghost1, [AUTH_HEADER]: KEY },
    body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }),
  });
  assert(stillGone.status === 404, 'while a non-initialize call on a dead id still gets its 404');

  // The connection a client kills by opening its second one.
  //
  // Claude Code opens more than one MCP connection at startup, and both carry
  // the same channel/agent headers. Superseding used to skip a session only
  // while `inflight > 0`, and a session between its initialize response and its
  // `notifications/initialized` has none — so whichever connection lost the race
  // was closed by its sibling, and the client took a 404 on the notification and
  // came up with no tools. It presented as "the handoff lost the tools", and it
  // did, about half the time.
  const twinA = await rawInitializeOnly(PORT, 'twins');
  const twinB = await rawInitializeOnly(PORT, 'twins');
  assert(!!twinA && !!twinB && twinA !== twinB, 'two connections opened at once really are distinct');
  assert(await rawNotifyInitialized(PORT, twinA) === 202,
    'the first connection can still finish its handshake after the second arrives');
  assert(await rawNotifyInitialized(PORT, twinB) === 202, 'and so can the second');
  // Once both have finished, the older one is a candidate again — the leak
  // protection is deferred, not dropped.
  const twinC = await rawInitialize(PORT, 'twins');
  const oldTwin = await fetch(`http://localhost:${PORT}/mcp`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-session-id': twinA, [AUTH_HEADER]: KEY },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
  });
  assert(!!twinC && oldTwin.status === 404, 'a handshake that did complete is superseded by the next one');

  const after = await (await fetch(`http://localhost:${PORT}/api/state`)).json();
  const agents = after.channels.find((c) => c.channel === CHANNEL).agents;
  const ghostAfter = agents.find((a) => a.agent === 'ghost');
  assert(ghostAfter.presence === 'connected' && ghostAfter.sessions === 1, 'the churning agent reads as connected, once');
  // The safety property: a client holding an open notification stream is really
  // there, so a reconnect must never yank it.
  assert(agents.find((a) => a.agent === 'pro').sessions === 1, 'a streaming session is left alone');

  // What the 0.19.11 dependency move must leave as it was (MCP SDK 1.32, zod 4).
  console.log('the MCP transport after the dependency move (0.19.11)');
  // zod 4 makes a bare z.any() a required key, so `body` and `value` are
  // optional: a call that names the field something else is answered by the
  // board's own sentence, not by a validation error.
  const misnamed = await free.callTool({ name: 'send_message', arguments: { to: 'pro', content: 'in the wrong field' } });
  const said = (() => { try { return parse(misnamed); } catch { return null; } })();
  assert(!misnamed.isError && said?.sent === false && /goes in "body"/.test(said?.error ?? ''), 'send_message with no body is answered in the board\'s own words, not as a validation error');
  const noValue = await free.callTool({ name: 'set_contract', arguments: { key: 'smoke.no_value' } });
  assert(!noValue.isError && (() => { try { return parse(noValue).set === true; } catch { return false; } })(), 'and set_contract with no value is taken, as before');
  // A batch over 100 messages is refused by the transport; one under it is answered.
  const batchSid = await rawInitialize(PORT, 'batcher');
  const batch = (n) => fetch(`http://localhost:${PORT}/mcp`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-session-id': batchSid, [AUTH_HEADER]: KEY },
    body: JSON.stringify(Array.from({ length: n }, (_, i) => ({ jsonrpc: '2.0', id: i + 1, method: 'ping' }))),
  }).then(async (r) => [r.status, await r.text()]);
  const [smallStatus] = await batch(3);
  const [bigStatus, bigBody] = await batch(101);
  assert(smallStatus === 200 && bigStatus === 400 && /Batch must not exceed 100/.test(bigBody), 'a batch of 101 messages is refused with 400 and the limit in words; a small batch is answered');
  // A held stream is silent while its agent is idle: the SDK's default since
  // 1.30 is a ": keepalive" frame every 15 s, and a guest's stream is
  // relayed by the service, so the transport is made with keepAliveMs 0.
  {
    const quietSid = await rawInitialize(PORT, 'quiet');
    const held = new AbortController();
    const stream = await fetch(`http://localhost:${PORT}/mcp`, { headers: { accept: 'text/event-stream', 'mcp-session-id': quietSid, [AUTH_HEADER]: KEY }, signal: held.signal });
    let got = '';
    const reading = (async () => { try { const dec = new TextDecoder(); for await (const chunk of stream.body) got += dec.decode(chunk, { stream: true }); } catch { /* ended by this row */ } })();
    await sleep(17_000);
    held.abort();
    await reading;
    assert(stream.status === 200 && got === '', `an idle agent's held stream carries nothing for 17 s: no keep-alive frame (got ${JSON.stringify(got.slice(0, 40))})`);
  }

  await freeT.close();
  await proT.close();
} catch (err) {
  console.error('smoke error:', err);
  failures++;
} finally {
  server.kill('SIGKILL');
  rmDb(DB_PATH);
}

// --- self-heal: stale claims and stale statuses ------------------------------
// Run against a second server with both TTLs at 0, so anything written is
// already expired and the fallback paths are the ones under test.
{
  const PORT2 = PORT + 1;
  const DB2 = `./data/smoke-heal-${process.pid}.db`;
  const BASE2 = `http://localhost:${PORT2}/mcp`;
  // No token here, which is also the coverage for "auth off": an empty value set
  // explicitly beats whatever .env holds, so this server accepts keyless clients.
  const server2 = startServer(PORT2, DB2, { CLAIM_TTL_MINUTES: '0', STATUS_TTL_SECONDS: '0', ORCH_AUTH_TOKEN: '' });
  try {
    console.log('\nself-heal (stale claims)');
    if (!(await waitHealthy(PORT2))) throw new Error('heal server did not become healthy');
    const { client: free2, transport: free2T } = await makeClient('free', BASE2, null);
    const { client: pro2, transport: pro2T } = await makeClient('pro', BASE2, null);
    const who2 = await call(free2, 'whoami');
    assert(who2.agent === 'free', 'a keyless client works when no token is configured');

    const t = await call(free2, 'open_task', { title: 'abandoned task', assignee: 'pro' });
    await call(pro2, 'claim_task', { id: t.id });
    // Inspection query does NOT heal:
    const claimedView = await call(pro2, 'list_tasks', { status: 'claimed' });
    assert(claimedView.tasks.some((x) => x.id === t.id), 'status=claimed inspection does not mutate');
    // Actionable open-poll DOES heal:
    const openView = await call(pro2, 'list_tasks', { status: 'open' });
    assert(openView.tasks.some((x) => x.id === t.id), 'stale claim auto-reopened on open-poll');
    assert((openView.reopened_stale_claims ?? 0) >= 1, 'reopened_stale_claims reported');

    // The property that matters for status: an expired one is treated as absent
    // and the board falls back to inference. A crashed agent must not be able to
    // strand "waiting" on the dashboard forever — that is a confident wrong
    // answer, which is worse than admitting we don't know.
    console.log('\nself-heal (stale status)');
    const written = await call(free2, 'set_status', { status: 'waiting', detail: 'run that never finished' });
    assert(written.set === true, 'the status was accepted and stored');
    const heal = await (await fetch(`http://localhost:${PORT2}/api/state`)).json();
    const freeHealed = heal.channels.find((c) => c.channel === CHANNEL).agents.find((a) => a.agent === 'free');
    assert(freeHealed.reported_status === 'waiting', 'the stored status is still on record');
    assert(freeHealed.reported_expired === true, 'and is reported as expired');
    assert(freeHealed.state.source === 'derived', 'an expired status falls back to a derived state');
    assert(freeHealed.state.label !== 'waiting', 'the stale label is not what the human is shown');

    await free2T.close();
    await pro2T.close();
  } catch (err) {
    console.error('self-heal smoke error:', err);
    failures++;
  } finally {
    server2.kill('SIGKILL');
    rmDb(DB2);
  }
}

// --- auth rollout: warn mode -------------------------------------------------
// The mode that makes turning auth on safe. A key is configured, but a client
// that doesn't send one is logged and let through, so the window between
// restarting the server and updating every agent's .mcp.json can't cut anyone
// off mid-task. This is the property that would quietly rot if it went untested.
{
  const PORT3 = PORT + 2;
  const DB3 = `./data/smoke-warn-${process.pid}.db`;
  const BASE3 = `http://localhost:${PORT3}/mcp`;
  const server3 = startServer(PORT3, DB3, { ORCH_AUTH_TOKEN: KEY, ORCH_AUTH_MODE: 'warn' });
  try {
    console.log('\nauth (warn — rollout mode)');
    if (!(await waitHealthy(PORT3))) throw new Error('warn server did not become healthy');

    const { client: old, transport: oldT } = await makeClient('not-yet-updated', BASE3, null);
    const whoOld = await call(old, 'whoami');
    assert(whoOld.agent === 'not-yet-updated', 'a client with no key still works in warn mode');

    const { client: updated, transport: updatedT } = await makeClient('updated', BASE3);
    const whoNew = await call(updated, 'whoami');
    assert(whoNew.agent === 'updated', 'a client with the key works in warn mode too');

    await oldT.close();
    await updatedT.close();
  } catch (err) {
    console.error('warn-mode smoke error:', err);
    failures++;
  } finally {
    server3.kill('SIGKILL');
    rmDb(DB3);
  }
}

console.log(`\n${failures === 0 ? 'PASS ✅' : 'FAIL ❌'} — ${failures} failure(s)`);
process.exit(failures ? 1 : 0);
