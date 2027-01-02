#!/usr/bin/env node
/**
 * A scratch board for the mobile app to be developed against (task #371,
 * contract board.mobile): this tree's real server and real host, on private
 * ports, with the suites' stand-in Claude Code behind every desk, so nothing
 * here costs a token, touches the operator's board, or opens anything on
 * this computer's screen. Run it through board.sh, which puts a Node that can
 * load better-sqlite3 first on PATH.
 *
 *   board.sh up [--port 8961]   start (or restart) and seed; prints what to use
 *   board.sh status             what runs, and the floor in one line a desk
 *   board.sh asks               raise the permission and the question again
 *   board.sh say <floor> <agent> <words>   a message as the keyboard sends it
 *   board.sh autopilot          auto-nudge, one of every state (contract board.autopilot):
 *                               designer on and never sent, ops on and sent twice,
 *                               frontend paused stale, backend paused runaway,
 *                               writer paused away. `autopilot off` clears them.
 *   board.sh guest              another operator's computer (0.17.5, board.mobile v15):
 *                               Gail, a guest, whose host runs gail-api (asking a Bash
 *                               permission the phone cannot answer: answerable false,
 *                               answer_by Gail on Gail's PC) and gail-docs (asking a
 *                               question anyone answers). Not in `up`, so check.sh's
 *                               board is unchanged. `guest asks` raises both again;
 *                               `guest answer` has Gail answer her question, so the
 *                               phone reads desk.answered {by: "Gail"} for a minute.
 *   board.sh guest --as-owner   the same, but the guest carries the owner's own name
 *                               ("Scratch Owner", as on another computer of his): to the
 *                               phone gail-api's permission reads answer_by.you: true.
 *                               Kept for `guest asks` and `guest answer` until the next
 *                               `guest` without it.
 *   board.sh down               stop everything (the fixture stays)
 *   board.sh reset              down, delete the fixture, up
 *   board.sh up|reset --in-repo  the browse root inside one git repository, no folder a
 *                               repository of its own (a phone's Add agent below a git root)
 *
 * What is on it after `up`:
 *   building (default):  floor web-team    frontend (working, a 10-minute turn: stop it)
 *                                       backend  (asking: a Bash permission)
 *                                       designer (idle)
 *                        meeting room: frontend, backend and designer, standing (made
 *                                      as a phone makes one, hold: true), with one
 *                                      room message to all three and one to backend
 *                        a second meeting: backend-2, a second session of backend
 *                                      made for it (second: true), with one message
 *   building "Side":     floor docs-team   writer   (asking: a two-question form)
 *                                       ops      (idle)
 *   folders not yet desks, for Add:     mobile-app, data-pipeline, and a nested
 *                                       clients/acme-portal (one level of browse)
 *
 * The stand-in answers by a message's words (test/host.mjs has the list):
 *   PERMIT <tool>  asks a permission     ASK         asks a two-question form
 *   SLOW <ms>      works that long (stop ends it)     anything else  "ECHO:<words>"
 *
 * Two ways in, both as the board's relayed owner (contract board.relay):
 *   - the hop on <port+1>: plain HTTP, it signs every request for you
 *     (relay-hop.mjs, the page checks' stand-in for the desktop app's hop);
 *   - the board on <port> directly, signing each request yourself with the
 *     secret printed by `up` (the recipe is printed too).
 *
 * The stand-in Claude Code is read out of test/host.mjs at every `up`, so it
 * is the suites' own and never drifts from what they were measured against.
 */
import { spawn, execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync, rmSync, chmodSync, openSync, realpathSync } from 'node:fs';
import { randomBytes, createHmac } from 'node:crypto';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mail, mcpCall } from './mcp.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, '../../..');
// Its real path: the host names folders by theirs (/private/var/… on a Mac,
// where TMPDIR says /var/…), and a take must name the folder as listed.
const FIX = join(realpathSync(process.env.MOBILE_SCRATCH_DIR ? dirname(process.env.MOBILE_SCRATCH_DIR) : tmpdir()), process.env.MOBILE_SCRATCH_DIR ? process.env.MOBILE_SCRATCH_DIR.split('/').pop() : 'orch-mobile-scratch');
const STATE = join(FIX, 'state.json');
const HOST_ID = 'scratch-mac';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const [cmd = 'status', ...rest] = process.argv.slice(2);
const flag = (name, fallback) => { const i = rest.indexOf(`--${name}`); return i >= 0 && rest[i + 1] ? rest[i + 1] : fallback; };

const readState = () => { try { return JSON.parse(readFileSync(STATE, 'utf8')); } catch { return null; } };
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };

function stopAll(st) {
  if (!st) return;
  for (const pid of [st.pids?.guest, st.pids?.hop, st.pids?.host, st.pids?.server].filter(Boolean)) {
    try { process.kill(pid, 'SIGTERM'); } catch { /* gone */ }
  }
}

async function waitGone(st) {
  for (let i = 0; i < 100; i++) {
    if (![st?.pids?.hop, st?.pids?.host, st?.pids?.server].filter(Boolean).some(alive)) break;
    await sleep(100);
  }
  // The host ends its desks' Claude Codes on its stop; any that outlived it
  // are this fixture's stand-ins, found by their script path.
  try {
    const ps = execFileSync('ps', ['-Ao', 'pid=,command='], { encoding: 'utf8' });
    for (const line of ps.split('\n')) {
      const [pid, ...c] = line.trim().split(/\s+/);
      if (c.join(' ').includes(join(FIX, 'claude.cjs'))) { try { process.kill(Number(pid), 'SIGKILL'); } catch { /* gone */ } }
    }
  } catch { /* no ps */ }
}

function portFree(port) {
  try { execFileSync('curl', ['-s', '-m', '1', `http://127.0.0.1:${port}/`], { stdio: 'ignore' }); return false; } catch (e) { return e.status === 7; }
}

function writeFixture() {
  const home = join(FIX, 'home');
  mkdirSync(join(home, '.claude', 'sessions'), { recursive: true });
  if (!existsSync(join(home, '.claude.json'))) writeFileSync(join(home, '.claude.json'), '{}\n');
  // Claude Code's settings, with a mode, as a real operator's has: a desk
  // otherwise runs in auto (Desk.modeFor), and the stand-in asks whatever
  // the mode is, so this only keeps the picture honest.
  writeFileSync(join(home, '.claude', 'settings.json'), JSON.stringify({ permissions: { defaultMode: 'acceptEdits' } }, null, 2));
  const root = join(FIX, 'repos');
  // `--in-repo` (0.18.5): the browse root is inside one git repository and
  // no listed folder is a repository of its own, so every folder a phone
  // adds is a folder below a git root (localScopeKey in host/identity.js).
  const inRepo = process.argv.includes('--in-repo');
  rmSync(join(root, '.git'), { recursive: true, force: true });
  if (inRepo) { mkdirSync(join(root, '.git'), { recursive: true }); writeFileSync(join(root, '.git', 'HEAD'), 'ref: refs/heads/main\n'); }
  for (const name of ['web-app', 'api-server', 'design-system', 'docs-site', 'infra', 'mobile-app', 'data-pipeline', 'clients/acme-portal']) {
    rmSync(join(root, name, '.git'), { recursive: true, force: true });
    mkdirSync(join(root, name), { recursive: true });
    if (inRepo) continue;
    mkdirSync(join(root, name, '.git'), { recursive: true });
    writeFileSync(join(root, name, '.git', 'HEAD'), 'ref: refs/heads/main\n');
  }
  // The stand-in, exactly as test/host.mjs writes it, with FIX this fixture.
  const src = readFileSync(join(REPO, 'test', 'host.mjs'), 'utf8');
  const a = src.indexOf('const STAND_IN_SRC = String.raw`');
  const b = src.indexOf('\n`;\n', a);
  if (a < 0 || b < 0) throw new Error('test/host.mjs no longer holds STAND_IN_SRC where this script looks for it');
  const body = src.slice(a + 'const STAND_IN_SRC = String.raw`'.length, b + 1);
  // eslint-disable-next-line no-new-func
  const standIn = new Function('FIX', `return String.raw\`${body}\`;`)(FIX);
  writeFileSync(join(FIX, 'claude.cjs'), standIn);
  writeFileSync(join(FIX, 'claude'), `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(join(FIX, 'claude.cjs'))} "$@"\n`);
  chmodSync(join(FIX, 'claude'), 0o755);
  writeFileSync(join(FIX, 'editor'), `#!/bin/sh\necho "$@" >> ${JSON.stringify(join(FIX, 'editor.log'))}\n`);
  chmodSync(join(FIX, 'editor'), 0o755);
  return { home, root };
}

function start(script, args, env, log) {
  const out = openSync(join(FIX, log), 'a');
  // The host's and server's own ORCH_ settings only: nothing inherited from
  // the shell this runs in (CLAUDE.md, Tests: a suite's hosts once took the
  // app's key from an agent's environment).
  const base = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('ORCH_')));
  // The add-ons list is the one kept: off, or what the caller gave, never the public one.
  base.ORCH_ADDONS_LIST = process.env.ORCH_ADDONS_LIST || 'off';
  const p = spawn(process.execPath, [script, ...args], { cwd: REPO, env: { ...base, ...env }, stdio: ['ignore', out, out], detached: true });
  p.unref();
  return p.pid;
}

async function waitFor(fn, ms, what) {
  const until = Date.now() + ms;
  for (;;) {
    try { const v = await fn(); if (v) return v; } catch { /* not yet */ }
    if (Date.now() > until) throw new Error(`timed out waiting for ${what}`);
    await sleep(200);
  }
}

function client(st) {
  const base = `http://127.0.0.1:${st.port}`;
  const H = { 'content-type': 'application/json' };
  return {
    get: (p) => fetch(base + p, { headers: H }).then((r) => r.json()),
    post: (p, body) => fetch(base + p, { method: 'POST', headers: H, body: JSON.stringify(body) }).then(async (r) => ({ status: r.status, ...(await r.json()) })),
  };
}

async function seed(st) {
  const c = client(st);
  await waitFor(async () => (await c.get('/api/floor/folders')).hosts.find((h) => h.host_id === HOST_ID && h.at), 20000, 'the host to list its folders');
  const side = await c.post('/api/admin/building/create', { name: 'Side' });
  const sideId = side.building?.id ?? side.id ?? null;
  const take = async (folder, channel, agent, persona) => {
    const path = join(st.root, folder);
    const r = await c.post('/api/floor/desk', { host_id: HOST_ID, path, channel, agent, persona });
    if (!r.ok) throw new Error(`take ${channel}/${agent}: ${r.status} ${r.error}`);
    await waitFor(async () => (await c.get(`/api/floor/take?host_id=${HOST_ID}&channel=${channel}&agent=${agent}`)).take?.state === 'seated', 20000, `${agent} to be seated`);
  };
  await take('web-app', 'web-team', 'frontend', 'Fran');
  await take('api-server', 'web-team', 'backend', 'Ben');
  await take('design-system', 'web-team', 'designer', 'Dee');
  await take('docs-site', 'docs-team', 'writer', 'Wren');
  await take('infra', 'docs-team', 'ops', 'Otto');
  if (sideId) await c.post('/api/admin/floor/building', { channel: 'docs-team', building: sideId });
  await say(st, 'web-team', 'frontend', 'hello from the scratch board');
  await say(st, 'docs-team', 'ops', 'hello from the scratch board');
  // A meeting room, made as a phone makes one: no room window, held. After
  // the hellos are turns, so the room's part of each desk starts after them.
  await waitFor(async () => (await c.get('/api/floor/turns?channel=docs-team&agent=ops&limit=5')).rows.some((t) => /ECHO:hello/.test(t.text)), 15000, 'the hellos to be answered');
  await sleep(1000);
  // A meeting room, made as a phone makes one: no room window, held.
  const m = await c.post('/api/floor/meeting', { channel: 'web-team', agents: ['frontend', 'backend', 'designer'], hold: true });
  if (!m.ok) throw new Error(`meeting: ${m.status} ${m.error}`);
  st.meeting = m.room.id;
  writeFileSync(STATE, JSON.stringify(st, null, 2));
  await sleep(1500);
  const all = await c.post('/api/floor/meeting/send', { id: st.meeting, text: 'Good morning, team: what is everyone on?' });
  if (!all.ok) throw new Error(`meeting send: ${all.status} ${all.error}`);
  await sleep(1500);
  await say(st, 'web-team', 'frontend', 'SLOW 600000');
  await raise(st);
  // One agent in two meetings: backend is in the first, so the second gets
  // a second session of it (task 385), which its host seats.
  const m2 = await c.post('/api/floor/meeting', { channel: 'web-team', agents: ['backend'], hold: true, second: true });
  if (!m2.ok) throw new Error(`second meeting: ${m2.status} ${m2.error}`);
  st.meeting2 = m2.room.id;
  st.second = m2.second?.[0]?.agent ?? null;
  writeFileSync(STATE, JSON.stringify(st, null, 2));
  await waitFor(async () => (await c.get('/api/floor')).meetings.find((m) => m.id === st.meeting2)?.members?.[0]?.starting === false, 20000, 'the second session to be seated');
  await sleep(1500);
  const hi = await c.post('/api/floor/meeting/send', { id: st.meeting2, text: 'A second meeting: are you there?' });
  if (!hi.ok) throw new Error(`second meeting send: ${hi.status} ${JSON.stringify(hi.send?.results)}`);
  // Seeded means both prompts stand, so the first look a developer takes
  // already has something to answer.
  await waitFor(async () => {
    const f = await c.get('/api/floor');
    return f.channels.flatMap((ch) => ch.desks).filter((d) => d.permission).length >= 2;
  }, 15000, 'the permission and the question to stand');
}

async function say(st, channel, agent, text) {
  const r = await client(st).post('/api/floor/chat', { channel, agent, text });
  if (!r.ok) throw new Error(`say to ${channel}/${agent}: ${r.status} ${r.error}`);
  return r;
}

async function raise(st) {
  // Through the room when there is one, so the room's record has it too.
  const r = st.meeting ? await client(st).post('/api/floor/meeting/send', { id: st.meeting, text: 'PERMIT Bash', to: ['backend'] }) : null;
  if (!r?.ok) await say(st, 'web-team', 'backend', 'PERMIT Bash');
  await say(st, 'docs-team', 'writer', 'ASK');
}

function signRecipe(st) {
  const raw = Buffer.from(JSON.stringify({ v: 1, op: 'op_owner', name: 'Scratch Owner', role: 'owner', origin: 'https://app.orchestratinator.com', iat: Date.now() }), 'utf8').toString('base64url');
  const sig = createHmac('sha256', st.secret).update(raw, 'utf8').digest('hex');
  return [
    'Signing a request yourself (board.relay v1 identity; good for 5 minutes from iat):',
    `  payload  = {"v":1,"op":"op_owner","name":"Scratch Owner","role":"owner","origin":"https://app.orchestratinator.com","iat":<Date.now()>}`,
    '  X-Orch-Relay     = base64url(utf8(JSON.stringify(payload)))',
    `  X-Orch-Relay-Sig = hex(HMAC-SHA256(key = utf8(secret), data = X-Orch-Relay))`,
    '  X-Orchestratinator-Key = the board key   (and send no Origin header, or exactly the payload\'s origin)',
    'One signed now, for a quick try:',
    `  curl -s http://127.0.0.1:${st.port}/api/floor -H 'x-orchestratinator-key: ${st.key}' -H 'x-orch-relay: ${raw}' -H 'x-orch-relay-sig: ${sig}' | head -c 300`,
  ].join('\n');
}

async function up() {
  const old = readState();
  if (old) { stopAll(old); await waitGone(old); }
  const port = Number(flag('port', old?.port ?? 8961));
  for (const p of [port, port + 1]) if (!portFree(p)) throw new Error(`port ${p} is taken; pass --port`);
  mkdirSync(FIX, { recursive: true });
  const { home, root } = writeFixture();
  const st = {
    port, hop: port + 1, root, home,
    key: old?.key ?? randomBytes(16).toString('hex'),
    secret: old?.secret ?? randomBytes(32).toString('hex'),
    pids: {},
  };
  // A fresh database every up: the seed is what a developer resets to.
  for (const f of ['board.db', 'board.db-wal', 'board.db-shm']) rmSync(join(FIX, f), { force: true });
  rmSync(join(home, '.claude', 'sessions'), { recursive: true, force: true });
  // And the host's seat records: a board stopped before its host had let a
  // seat go (a `down` that took the board first) left one in seats.json, and
  // the next up's host found it again as a plain desk beside the seed's own
  // second session, which then came up as backend-3 (mobile-dev, 2026-12-07).
  rmSync(join(FIX, 'seats'), { recursive: true, force: true });
  mkdirSync(join(home, '.claude', 'sessions'), { recursive: true });
  writeFileSync(join(home, '.claude.json'), '{}\n');
  st.pids.server = start('src/server.js', [], {
    PORT: String(port), HOST: '127.0.0.1', DB_PATH: join(FIX, 'board.db'),
    ORCH_AUTH_TOKEN: st.key, ORCH_AUTH_MODE: 'enforce', ORCH_RELAY_SECRET: st.secret,
    ORCH_UPLOAD_DIR: join(FIX, 'uploads-board'),
    // A meeting reopened counts as over after 1 s here, not a minute, so
    // check.sh sees what was said meanwhile left out.
    ORCH_MEET_GAP_MIN_MS: '1000',
  }, 'server.log');
  writeFileSync(STATE, JSON.stringify(st, null, 2));
  await waitFor(async () => (await fetch(`http://127.0.0.1:${port}/health`)).ok, 15000, 'the board');
  st.pids.host = start('host/index.js', [], {
    HOME: home, ORCH_URL: `http://127.0.0.1:${port}`, ORCH_AUTH_TOKEN: st.key,
    ORCH_HOST_ROOTS: root, ORCH_HOST_ID: HOST_ID, ORCH_HOST_NAME: 'Scratch Mac',
    ORCH_HOST_CLAUDE: join(FIX, 'claude'), ORCH_HOST_CONFIG: join(FIX, 'no-host.json'),
    ORCH_HOST_UPLOADS: join(FIX, 'uploads'), ORCH_DESK_PIDS_DIR: join(FIX, 'pids'),
    // Nothing on this computer's screen: no folder dialog (the host says it
    // has none, which is the remote case: the phone browses the host's list),
    // no editor, no terminal, no canary probe, no tmux.
    ORCH_FOLDER_DIALOG: 'parent', ORCH_EDITOR_OPEN: join(FIX, 'editor'), ORCH_TERMINAL: 'none',
    ORCH_CANARY: 'off', ORCH_TMUX: join(FIX, 'no-tmux'), ORCH_HOST_WATCH_MS: '300',
  }, 'host.log');
  st.pids.hop = start(join(HERE, '..', 'verify-ui-change', 'relay-hop.mjs'), [String(st.hop), `http://127.0.0.1:${port}`, st.key, st.secret, 'Scratch Owner'], {}, 'hop.log');
  writeFileSync(STATE, JSON.stringify(st, null, 2));
  await seed(st);
  console.log(`scratch board up — fixture ${FIX}`);
  console.log(`  board  http://127.0.0.1:${port}   (sign requests yourself)`);
  console.log(`  hop    http://127.0.0.1:${st.hop}   (signs for you, as the relayed owner "Scratch Owner")`);
  console.log(`  key    ${st.key}`);
  console.log(`  secret ${st.secret}`);
  console.log(`  logs   ${join(FIX, 'server.log')}, host.log, hop.log`);
  console.log('');
  console.log(signRecipe(st));
  await status(st);
}

async function status(st = readState()) {
  if (!st) { console.log('no scratch board here (board.sh up)'); return; }
  const run = Object.entries(st.pids).map(([k, p]) => `${k} ${alive(p) ? 'up' : 'DOWN'}`).join(', ');
  console.log(`\n${run} — board :${st.port}, hop :${st.hop}`);
  let f;
  try { f = await client(st).get('/api/floor'); } catch { console.log('  the board does not answer'); return; }
  for (const ch of f.channels) {
    for (const d of ch.desks) {
      const asking = d.permission ? ` — asking: ${d.permission.questions?.length ? 'a question form' : d.permission.summary ?? 'a prompt'}` : '';
      const where = f.buildings.find((b) => b.id === ch.building)?.name ?? f.buildings.find((b) => b.default)?.name;
      console.log(`  [${where}] ${ch.channel}/${d.agent}  ${d.hosted?.state ?? (d.live ? 'live' : 'not drawn')}${asking}${d.meeting ? `  (in meeting ${d.meeting})` : ''}`);
    }
  }
  for (const m of f.meetings ?? []) console.log(`  meeting ${m.id} on ${m.channel}: ${m.members.map((x) => `${x.persona}${x.of ? ` · ${x.n}` : ''}`).join(', ')}${m.standing ? ' (standing)' : ''}${m.shown ? ' (a window shows it)' : ''}${m.asking.length ? ` — asking: ${m.asking.join(', ')}` : ''}`);
}

const st = readState();
if (cmd === 'up') await up();
else if (cmd === 'status') await status();
else if (cmd === 'down') { stopAll(st); await waitGone(st); console.log('down'); }
else if (cmd === 'reset') { stopAll(st); await waitGone(st); rmSync(FIX, { recursive: true, force: true }); await up(); }
else if (cmd === 'guest') {
  const g = join(HERE, 'guest-host.mjs');
  const sub = rest.find((x) => x === 'asks' || x === 'answer');
  if (sub) {
    execFileSync(process.execPath, [g, String(st.port), st.key, st.secret, sub, st.guestName ?? 'Gail'], { stdio: 'inherit' });
  } else {
    // The owner's own name (the hop signs as it, up's relay-hop line): a
    // guest who is the owner on another computer.
    st.guestName = rest.includes('--as-owner') ? 'Scratch Owner' : 'Gail';
    if (st.pids.guest && alive(st.pids.guest)) { try { process.kill(st.pids.guest, 'SIGTERM'); } catch { /* gone */ } }
    st.pids.guest = start(g, [String(st.port), st.key, st.secret, 'run', st.guestName], {}, 'guest.log');
    writeFileSync(STATE, JSON.stringify(st, null, 2));
    await waitFor(async () => (await client(st).get('/api/floor')).channels.find((c) => c.channel === 'web-team')?.desks.filter((d) => /^gail-/.test(d.agent) && d.permission && d.permission.answer_by?.name !== (st.guestName === 'Gail' ? 'Scratch Owner' : 'Gail')).length === 2, 15000, `${st.guestName}\u2019s two asks to stand`);
  }
  await sleep(500);
  // Read through the hop, as the phone (the relayed owner) reads it: `you`
  // compares the viewer's relayed name, which a request straight to the
  // board does not carry.
  const f = await fetch(`http://127.0.0.1:${st.hop}/api/floor`).then((r) => r.json());
  console.log(`  as the relayed owner reads it, through the hop on ${st.hop}:`);
  for (const d of f.channels.find((c) => c.channel === 'web-team')?.desks.filter((x) => /^gail-/.test(x.agent)) ?? []) {
    console.log(`  web-team/${d.agent} (mine: ${d.mine}): ${d.permission ? `asking ${d.permission.questions?.length ? 'a question' : d.permission.summary}, answerable ${d.permission.answerable}${d.permission.answer_by ? `, answer_by ${JSON.stringify(d.permission.answer_by)}` : ''}` : 'asking nothing'}${d.answered ? `; answered ${JSON.stringify(d.answered)}` : ''}`);
  }
}
else if (cmd === 'asks') { await raise(st); await sleep(1500); await status(st); }
else if (cmd === 'say') { const [channel, agent, ...words] = rest; console.log(JSON.stringify(await say(st, channel, agent, words.join(' ')))); }
// An agent that needs a nudge (board.mobile, "nudges"): one unread board
// message for it. `read` is the agent reading its mail, which ends that.
else if (cmd === 'mail') { const [channel, agent] = rest; console.log(JSON.stringify(await mail(st, channel, agent))); }
else if (cmd === 'read') { const [channel, agent] = rest; console.log(JSON.stringify({ read: (await mcpCall(st, channel, agent, 'poll_messages', {})).count })); }
// Auto-nudge, one of every state a phone draws (board.autopilot). On and
// off go through the route, as a phone's do; a pause and "sent twice" are
// written to the board's own table, because a real pause takes three
// unread nudges or fifty, and the payload is what is being read.
else if (cmd === 'autopilot') {
  const post = (body) => fetch(`http://127.0.0.1:${st.hop}/api/floor/autopilot`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then((r) => r.json());
  // The away pause needs the board's away setting (0.17.5: Never by default,
  // and a board set to Never resumes an away-paused agent within 5 s).
  const setAway = (h) => fetch(`http://127.0.0.1:${st.hop}/api/admin/autopilot`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ away_hours: h }) });
  await setAway(rest[0] === 'off' ? 0 : 8);
  await post({ channel: 'web-team', on: false }); await post({ channel: 'docs-team', on: false });
  if (rest[0] !== 'off') {
    await post({ channel: 'web-team', on: true, agents: ['designer', 'frontend', 'backend'] });
    await post({ channel: 'docs-team', on: true, agents: ['ops', 'writer'], period: 900 });
    const { createRequire } = await import('node:module');
    const db = new (createRequire(`${REPO}/package.json`)('better-sqlite3'))(join(FIX, 'board.db'));
    const pause = db.prepare(`UPDATE desk_autopilot SET paused_at = datetime('now'), paused_code = ?, paused_count = ? WHERE channel = ? AND agent = ?`);
    pause.run('stale', 3, 'web-team', 'frontend'); pause.run('runaway', 50, 'web-team', 'backend'); pause.run('away', 8, 'docs-team', 'writer');
    db.prepare(`UPDATE desk_autopilot SET last_ms = ?, sent = 2 WHERE channel = 'docs-team' AND agent = 'ops'`).run(Date.now() - 4 * 60_000);
    db.close();
  }
  const f = await fetch(`http://127.0.0.1:${st.hop}/api/floor`).then((r) => r.json());
  for (const c of f.channels) for (const d of c.desks) console.log(`  ${c.channel}/${d.agent}: ${JSON.stringify(d.autopilot)}`);
}
else { console.error(`unknown: ${cmd}`); process.exit(2); }
