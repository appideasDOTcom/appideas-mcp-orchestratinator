// End-to-end test for hosting: a real host process against a real server,
// and a stand-in Claude Code the host runs for each desk, spoken to as JSON
// over stdin and stdout (host/agent.js, host/desk.js; costmo's ruling,
// 2026-11-22, replacing the tmux window layer).
//
// Claude Code itself is not launched: ORCH_HOST_CLAUDE points at a stand-in
// that speaks stream-JSON the way 2.1.330 was measured to (test/agent.mjs has
// the protocol alone), and also writes what real Claude Code writes on disk
// that the host reads: its roster entry under ~/.claude/sessions while it
// runs, and its transcript. HOME is pointed at the fixture, so every file the
// host reads is one this test or its stand-in wrote. Everything else is the
// real thing: desk discovery from .mcp.json and local scope, the long poll
// for work, the process per desk, the transcript tail, and the board's own
// routes, which is where every row below reads its answer.
//   npm run test:host
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import http from 'node:http';
import net from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import { mkdirSync, rmSync, writeFileSync, appendFileSync, readFileSync, existsSync, chmodSync, utimesSync, readdirSync, realpathSync, symlinkSync, statSync, copyFileSync, linkSync, openSync, closeSync, renameSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { tmpdir, userInfo } from 'node:os';
import { pathToFileURL } from 'node:url';
import { dialogCommand, hasDialog, startFor, readAnswer, pickIsStale, parentPort, readParentAnswer, askParent, dialogBackend, onPath, openFolderDialog } from '../host/dialog.js';
import { ATTACHED_HEADER, withAttachments, heldNoteText, retentionDays, sweepUploads, fetchUpload, sendFile, grantOldUploads } from '../host/uploads.js';
import { handedFileFor, handedFiles } from '../host/desk.js';

// No host a suite starts may see the machine's tmux (2026-11-23): a host lists
// the panes of session `orch` at its start (W.endLegacyWindows), and a mutant
// that dropped its folder check ended the operator's own agents' windows on
// the real server. Every host spawned here inherits this; a row that wants a
// tmux passes its own stand-in.
process.env.ORCH_TMUX = '/nonexistent/orch-suite-has-no-tmux';
// Nor runs the protocol probe on a real Claude Code (task 351): a row that
// wants it names a stand-in (ORCH_CANARY_STANDIN) and turns it on.
process.env.ORCH_CANARY = 'off';

const PORT = Number(process.env.HOST_TEST_PORT ?? 8896);
const DB_PATH = `./data/host-${process.pid}.db`;
const HOST = `http://localhost:${PORT}`;
const KEY = 'host-shared-secret';
const CH = 'host-test';
const FIX = resolve(`./data/host-fixture-${process.pid}`);
// The fixture sits inside this repository's checkout: every host started
// here stops its walk for a repository at the fixture, as the stand-in's
// does (localScopeKey in host/identity.js).
process.env.ORCH_HOST_SCOPE_CEILING = FIX;
const HOME = `${FIX}/home`;
const WATCH_SETTLE_MS = 2000;
const SESSION_ID = '11111111-2222-3333-4444-555555555555';
const REPO = `${FIX}/repo-a`;
// What the stand-in was sent on its stdin, one JSON line a record, logged as
// it handles each one: a message's words, a control request, an answer.
const STDIN_LOG = `${FIX}/stdin.log`;
const SESSIONS_DIR = `${HOME}/.claude/sessions`;

let failures = 0;
const assert = (cond, msg) => {
  console.log(`  ${cond ? '✓' : '✗'} ${msg}`);
  if (!cond) failures++;
};
const eq = (actual, expected, msg) => {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  console.log(`  ${ok ? '✓' : '✗'} ${msg}${ok ? '' : `  (got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)})`}`);
  if (!ok) failures++;
};
const rmDb = (p) => { for (const ext of ['', '-wal', '-shm']) { try { rmSync(p + ext); } catch { /* ignore */ } } };

const json = (path, body, method = body === undefined ? 'GET' : 'POST') =>
  fetch(`${HOST}${path}`, {
    method,
    headers: { 'content-type': 'application/json', 'x-orchestratinator-key': KEY },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const floor = () => json('/api/floor').then((r) => r.json());
const deskOf = (f, agent) => f.channels.find((c) => c.channel === CH)?.desks.find((d) => d.agent === agent);
const turns = (agent) => json(`/api/floor/turns?channel=${CH}&agent=${agent}`).then((r) => r.json());
const chat = (agent, text) => json('/api/floor/chat', { channel: CH, agent, text });

/** Every record the stand-ins were sent, in order. */
const stdinRecords = () => (existsSync(STDIN_LOG) ? readFileSync(STDIN_LOG, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
/** The words of every message the stand-ins were sent: what used to be "typed into the window". */
const received = () => stdinRecords().filter((r) => r.type === 'user').map((r) => r.text).join('\n');
const clean = (s) => s;
/** The answers the stand-ins were given to what they asked (can_use_tool), and the control requests they were sent. */
const answersSent = () => stdinRecords().filter((r) => r.type === 'control_response');
const controlsSent = () => stdinRecords().filter((r) => r.type === 'control_request');

async function until(fn, ms = 8000) {
  const stop = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > stop) return null;
    await sleep(120);
  }
}
async function waitHealthy() {
  for (let i = 0; i < 60; i++) {
    try { if ((await fetch(`${HOST}/health`)).ok) return true; } catch { /* retry */ }
    await sleep(100);
  }
  return false;
}

/** The transcript Claude Code writes, where the host will look for it. */
const slugOf = (dir) => dir.replace(/[^A-Za-z0-9]/g, '-');
const slug = () => slugOf(REPO);
const transcriptOf = (dir, id) => `${HOME}/.claude/projects/${slugOf(dir)}/${id}.jsonl`;
const transcript = () => transcriptOf(REPO, SESSION_ID);
const appendTurn = (obj) => appendFileSync(transcript(), `${JSON.stringify(obj)}\n`);

/** The live Claude Codes in a folder, from the roster files the stand-ins write. */
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const procsIn = (dir) => {
  let names = [];
  try { names = readdirSync(SESSIONS_DIR); } catch { return []; }
  return names.map((n) => { try { return JSON.parse(readFileSync(`${SESSIONS_DIR}/${n}`, 'utf8')); } catch { return null; } })
    .filter((s) => s && s.cwd === dir && s.name === 'stand-in' && alive(s.pid));
};
const pidIn = (dir) => procsIn(dir)[0]?.pid ?? null;
/** A roster entry for a process that is not a stand-in: an editor, a terminal, another instance's Claude Code. */
const rosterEntry = (pid, cwd, sessionId, name = 'someone else', more = {}) =>
  writeFileSync(`${SESSIONS_DIR}/${pid}.json`, JSON.stringify({ pid, cwd, sessionId, kind: 'interactive', startedAt: Date.now(), name, ...more }));
const dropRosterEntry = (pid) => rmSync(`${SESSIONS_DIR}/${pid}.json`, { force: true });
const argvLog = () => (existsSync(`${FIX}/argv.log`) ? readFileSync(`${FIX}/argv.log`, 'utf8') : '');
// One line per Claude Code started (the stand-in logs nothing else), so none at all reads as [].
const launches = (from) => argvLog().slice(from).split('\n').slice(0, -1);
// A row that EXPECTS a launch waits for it to be recorded: the host can say a
// desk started before the stand-in has appended its line to argv.log, and a
// read at once saw [] under load (QA, msg 4146: one helper, not a wait per
// row). Rows that prove NO launch read at once, as before.
const launchedSince = async (from, n = 1, ms = 8000) => (await until(() => { const l = launches(from); return l.length >= n ? l : null; }, ms)) ?? launches(from);
/** The next conversation a stand-in starts on a fresh conversation (or a /clear) gets this id, once. */
const nextFreshId = (id) => writeFileSync(`${FIX}/fresh-id.flag`, id);

function fixture() {
  mkdirSync(`${REPO}/src`, { recursive: true });
  mkdirSync(`${HOME}/.claude/projects/${slug()}`, { recursive: true });
  writeFileSync(transcript(), '');
  // Under a name of its own, as a hand-written .mcp.json may be: a bare /mcp
  // from the floor reconnects the server by the name the window knows it by.
  writeFileSync(`${REPO}/.mcp.json`, JSON.stringify({
    mcpServers: {
      'team-board': {
        type: 'http', url: `${HOST}/mcp`,
        headers: { 'X-Channel': CH, 'X-Agent': 'free', 'X-Orchestratinator-Key': KEY },
      },
    },
  }, null, 2));

  // A repo on a *different* board, to prove this host leaves it alone.
  const other = `${FIX}/repo-elsewhere`;
  mkdirSync(other, { recursive: true });
  writeFileSync(`${other}/.mcp.json`, JSON.stringify({
    mcpServers: {
      orchestratinator: {
        type: 'http', url: 'http://localhost:9/mcp',
        headers: { 'X-Channel': CH, 'X-Agent': 'pro', 'X-Orchestratinator-Key': KEY },
      },
    },
  }, null, 2));

  // Local scope: desks bound with `claude mcp add -s local`, which lives in
  // ~/.claude.json rather than in the repo — HOME is the fixture, so this is
  // the file the host reads. Three cases: a desk bound only there; a directory
  // bound both ways, where local must win because it is what Claude Code
  // connects with (measured 2026-09-09); and a local binding to another board,
  // skipped exactly as a .mcp.json one is.
  const localScope = (agent, url = `${HOST}/mcp`) => ({
    mcpServers: { orchestratinator: { type: 'http', url, headers: { 'X-Channel': CH, 'X-Agent': agent, 'X-Orchestratinator-Key': KEY } } },
  });
  for (const d of ['repo-local', 'repo-both', 'repo-localelse']) mkdirSync(`${FIX}/${d}`, { recursive: true });
  writeFileSync(`${FIX}/repo-both/.mcp.json`, JSON.stringify({
    mcpServers: {
      orchestratinator: {
        type: 'http', url: `${HOST}/mcp`,
        headers: { 'X-Channel': CH, 'X-Agent': 'both-project', 'X-Orchestratinator-Key': KEY },
      },
    },
  }, null, 2));
  writeFileSync(`${HOME}/.claude.json`, JSON.stringify({
    projects: {
      [`${FIX}/repo-local`]: { ...localScope('local-a'), hasTrustDialogAccepted: true },
      [`${FIX}/repo-both`]: localScope('both-local'),
      [`${FIX}/repo-localelse`]: localScope('local-else', 'http://localhost:9/mcp'),
    },
  }, null, 2));

  // Folders that are not desks, for the list the host offers: a git checkout
  // nobody has bound, and a folder Claude Code has opened before — its project
  // directory holds one transcript, dated to a moment that cannot be "now", so
  // the time the board serves back is provably the one read off the file.
  mkdirSync(`${FIX}/plain-git/.git`, { recursive: true });
  writeFileSync(`${FIX}/plain-git/.git/HEAD`, 'ref: refs/heads/main\n');
  mkdirSync(`${FIX}/opened`, { recursive: true });
  const openedProject = `${HOME}/.claude/projects/${`${FIX}/opened`.replace(/[^A-Za-z0-9]/g, '-')}`;
  mkdirSync(openedProject, { recursive: true });
  writeFileSync(`${openedProject}/one.jsonl`, '');
  utimesSync(`${openedProject}/one.jsonl`, new Date('2024-01-02T03:04:05Z'), new Date('2024-01-02T03:04:05Z'));
  mkdirSync(SESSIONS_DIR, { recursive: true });

  // The stand-in: a Claude Code that speaks stream-JSON, and the CLI's
  // subcommands the host also runs (agents, --version, mcp, auth).
  //
  // Its body is a .cjs because the fixture sits inside this repo and this
  // package is "type": "module". It is started through an absolute
  // interpreter, because the host starts it through the person's shell
  // (`<shell> -c 'exec "$0" "$@"' claude …`, host/agent.js), and `exec`
  // keeps the pid: the pid the host holds is this program's own.
  writeFileSync(`${FIX}/claude`,
    `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(`${FIX}/claude.cjs`)} "$@"\n`);
  chmodSync(`${FIX}/claude`, 0o755);
  writeFileSync(`${FIX}/claude.cjs`, STAND_IN_SRC);
  // The stand-in for a person at the operating system's folder dialog — a
  // dialog cannot be clicked from a test. The host runs it in place of the
  // real one (ORCH_FOLDER_DIALOG), with the start folder as its argument, and
  // reads the same JSON off its stdout. What it answers is a file, so each
  // case says what "the person" does next: choose a folder, close the dialog,
  // take their time, or have the dialog die. It logs where it was opened, and
  // its pid, so a test can see that a dialog left open really was ended.
  writeFileSync(`${FIX}/dialog`,
    `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(`${FIX}/dialog.cjs`)} "$@"\n`);
  chmodSync(`${FIX}/dialog`, 0o755);
  writeFileSync(`${FIX}/dialog-answer.json`, '{"cancel":true}');
  writeFileSync(`${FIX}/dialog.cjs`, [
    `const fs = require('fs');`,
    `fs.appendFileSync(${JSON.stringify(`${FIX}/dialog.log`)}, JSON.stringify({ start: process.argv[2], pid: process.pid }) + '\\n');`,
    `let a = {}; try { a = JSON.parse(fs.readFileSync(${JSON.stringify(`${FIX}/dialog-answer.json`)}, 'utf8')); } catch {}`,
    `setTimeout(() => {`,
    `  if (a.fail) { process.stderr.write(a.fail + '\\n'); process.exit(a.code || 1); }`,
    `  process.stdout.write(JSON.stringify(a.cancel ? { cancelled: true } : { path: a.path }) + '\\n');`,
    `}, a.delay || 0);`,
  ].join('\n'));
  // The stand-in for the editor a handback opens (ORCH_EDITOR_OPEN): it
  // writes down the URL it was asked to open, and opens nothing.
  writeFileSync(`${FIX}/editor`, `#!/bin/sh\necho "$@" >> ${JSON.stringify(`${FIX}/editor.log`)}\n`);
  chmodSync(`${FIX}/editor`, 0o755);
}

/*
 * The stand-in Claude Code. Its protocol is test/agent.mjs's (measured on
 * 2.1.330, docs/stream-json-spike.md): no `init` until the first message and
 * one at each turn's start; a message echoed with its uuid and `isReplay` the
 * moment it is taken; a message sent mid-turn taken into that turn and
 * answered in its one result; `can_use_tool` for a permission or a question;
 * `conversation_reset` for /clear; an answer to each control request.
 *
 * What it writes on disk, because the host reads it: its roster entry,
 * ~/.claude/sessions/<pid>.json, from start to exit (the host's fast roster
 * path), and its transcript, user and assistant records where
 * host/claude.js transcriptPath() looks, so the relay has something to relay.
 *
 * What it does on purpose, by a message's words:
 *   PERMIT <tool>  asks permission for <tool> (with a rule it would allow
 *                  again) and says what it was told
 *   ASK            asks a two-question form and says the answers it got
 *   PAIR           asks two permissions at once, its own and a subagent's
 *   BGSUB          a background subagent asks, and the turn ends before it is answered
 *   DIALOG         asks something the floor has no way to answer
 *   SLOW <ms>      a turn that long, which runs a tool first (so the board
 *                  sees it working); a stop ends it
 *   QUIET <ms>     a turn that long with no tool, which the board cannot see
 *   HOLD <ms> …    taken (echoed) only after that long: a message that takes
 *                  time to go in
 *   DIE            taken, and then the process ends with code 3
 *   /compact, /clear  as Claude Code does them
 *   anything else  "ECHO:<words>"
 *
 * And by flag files, read when it starts, because a file reaches it whatever
 * environment the host gives it (the host gives its Claude Codes a person's
 * environment, with nothing of its own ORCH_ settings: host/claude.js
 * windowEnv):
 *   fresh-id.flag    the id of the next new conversation, used once
 *   start-delay.flag ms before it reads anything: a slow start
 *   signed-out.flag  signed out, as 2.1.329 is: every message is answered
 *                    "Not logged in", for as long as this process runs
 *   version.flag     what --version says
 *   lose-next.flag   read at each message: the next message is never taken
 *                    (no receipt, no echo) and the process ends with code 3;
 *                    the flag goes with it. lose-all.flag: every message
 */
const STAND_IN_SRC = String.raw`const fs = require('fs');
const path = require('path');
const os = require('os');
const { randomUUID } = require('crypto');
const FIX = ${JSON.stringify(FIX)};
const argv = process.argv.slice(2);
const flag = (name) => { try { return fs.readFileSync(path.join(FIX, name), 'utf8').trim(); } catch { return null; } };
const CLAUDE_HOME = path.join(os.homedir(), '.claude');
const SESSIONS = path.join(CLAUDE_HOME, 'sessions');

if (argv[0] === 'agents') {
  const rows = [];
  try { for (const n of fs.readdirSync(SESSIONS)) { try { rows.push(JSON.parse(fs.readFileSync(path.join(SESSIONS, n), 'utf8'))); } catch {} } } catch {}
  process.stdout.write(JSON.stringify(rows));
  process.exit(0);
}
// claude stop <job>, as the daemon's CLI does it for a background session:
// the job's process ends and its session file goes. Job "stuck-1" is refused.
if (argv[0] === 'stop') {
  if (argv[1] === 'stuck-1') { process.stderr.write('could not stop stuck-1\n'); process.exit(1); }
  try {
    for (const n of fs.readdirSync(SESSIONS)) {
      let d; try { d = JSON.parse(fs.readFileSync(path.join(SESSIONS, n), 'utf8')); } catch { continue; }
      if (d.jobId !== argv[1]) continue;
      try { process.kill(d.pid, 'SIGTERM'); } catch {}
      fs.rmSync(path.join(SESSIONS, n), { force: true });
    }
  } catch {}
  process.stdout.write('Stopped ' + argv[1] + '\n');
  process.exit(0);
}
// The host reads the version at every heartbeat (host/version.js); a file says which, so a row can move it.
if (argv[0] === '--version') { process.stdout.write((flag('version.flag') || '2.1.330') + ' (Claude Code)\n'); process.exit(0); }
// claude mcp add/remove -s local, as the real CLI behaves (measured
// 2026-09-08/09): a read-modify-write of $HOME/.claude.json under
// projects[cwd].mcpServers, "already exists" on a duplicate add, "No MCP
// server named" on a missing remove, and "File modified:" on success.
if (argv[0] === 'mcp') {
  const CFG = path.join(process.env.CLAUDE_CONFIG_DIR || os.homedir(), '.claude.json');
  let j = {}; try { j = JSON.parse(fs.readFileSync(CFG, 'utf8')); } catch {}
  const a = argv.slice(1); const sub = a[0];
  const scopeAt = a.indexOf('-s'); if (scopeAt >= 0 && a[scopeAt + 1] !== 'local') { process.stderr.write('stand-in: only local scope\n'); process.exit(2); }
  const rest = a.slice(1).filter((x, i, arr) => x !== '-s' && arr[i - 1] !== '-s');
  // Filed under the folder's git repository root when it is in one, as the
  // real CLI does (measured on 2.1.337, costmo's sd-card-modeler take): a
  // walk up for .git, stopping at the fixture (which itself sits inside
  // this repo's own checkout).
  // Both spellings of the fixture: a copy of this repo under $TMPDIR is
  // reached through /var, a link to /private/var, and a cwd is the resolved one.
  const FIXR = (() => { try { return fs.realpathSync(FIX); } catch { return FIX; } })();
  const scopeKey = (start) => { for (let at = start; (at.startsWith(FIX) || at.startsWith(FIXR)) && at !== FIX && at !== FIXR; at = path.dirname(at)) if (fs.existsSync(path.join(at, '.git'))) return at; return start; };
  j.projects = j.projects || {}; const dir = scopeKey(process.cwd()); j.projects[dir] = j.projects[dir] || {}; const p = j.projects[dir]; p.mcpServers = p.mcpServers || {};
  const done = () => { fs.writeFileSync(CFG, JSON.stringify(j, null, 2)); process.stdout.write('File modified: ' + CFG + ' [project: ' + dir + ']\n'); process.exit(0); };
  if (sub === 'add') {
    const t = rest.indexOf('--transport'); const transport = t >= 0 ? rest[t + 1] : 'stdio';
    const positional = rest.filter((x, i, arr) => !x.startsWith('-') && arr[i - 1] !== '--transport' && arr[i - 1] !== '-H');
    const [name, url] = positional; const headers = {};
    rest.forEach((x, i) => { if (x === '-H') { const [k, ...v] = rest[i + 1].split(':'); headers[k.trim()] = v.join(':').trim(); } });
    if (p.mcpServers[name]) { process.stderr.write('MCP server ' + name + ' already exists in local config\n'); process.exit(1); }
    // mcp-lose-once.flag: this add says it wrote the entry and the entry is
    // not there, once, as when another Claude Code rewrites ~/.claude.json
    // from an older copy right after the add (costmo, 2026-12-05).
    const LOSE = path.join(FIX, 'mcp-lose-once.flag');
    if (fs.existsSync(LOSE)) { fs.unlinkSync(LOSE); process.stdout.write('File modified: ' + CFG + ' [project: ' + dir + ']\n'); process.exit(0); }
    // mcp-fail-add.flag: every add fails while it is there, having written
    // nothing; with 'late' in it, after writing its entry, as one killed at
    // its limit may have.
    const FAIL = flag('mcp-fail-add.flag');
    if (FAIL) { if (FAIL === 'late') { p.mcpServers[name] = { type: transport, url, headers }; fs.writeFileSync(CFG, JSON.stringify(j, null, 2)); } process.stderr.write('stand-in: this add fails\n'); process.exit(1); }
    p.mcpServers[name] = { type: transport, url, headers }; done();
  }
  if (sub === 'remove') {
    const name = rest[0];
    if (!p.mcpServers[name]) { process.stderr.write('No MCP server named "' + name + '" in local scope\n'); process.exit(1); }
    delete p.mcpServers[name]; done();
  }
  process.stderr.write('stand-in: unknown mcp subcommand\n'); process.exit(2);
}
// claude auth status --json and claude auth login, as 2.1.329 answers them
// (host/auth.js): signed out while signed-out.flag exists; a login takes
// signin-delay.flag ms (300 by default) and signs in, or fails with
// signin-fail.flag's words on stderr. Each call is logged with the USER it
// was given, because without one Claude Code reads a signed-in Mac as signed
// out. TEST_ZSHENV_SIGNIN stands for a credential only a shell's startup
// file gives (F1 of the 0.14.5 review): set, it is signed in whatever the
// flag says, the way an exported API key is.
if (argv[0] === 'auth') {
  const OUT = path.join(FIX, 'signed-out.flag');
  fs.appendFileSync(path.join(FIX, 'auth.log'), argv.slice(1).join(' ') + ' USER=' + (process.env.USER || '') + '\n');
  if (argv[1] === 'status') { const out = fs.existsSync(OUT) && !process.env.TEST_ZSHENV_SIGNIN; process.stdout.write(JSON.stringify({ loggedIn: !out, authMethod: out ? 'none' : 'claude.ai' }) + '\n'); process.exit(out ? 1 : 0); }
  if (argv[1] !== 'login') process.exit(2);
  // Which process the sign-in is, for the rows that read whether it is still open.
  fs.writeFileSync(path.join(FIX, 'login.pid'), String(process.pid));
  const fail = flag('signin-fail.flag') || '';
  const delay = Number(flag('signin-delay.flag')) || 300;
  setTimeout(() => { if (fail) { process.stderr.write('Opening browser to sign in…\n' + fail + '\n'); process.exit(1); } fs.rmSync(OUT, { force: true }); process.exit(0); }, delay);
  return;
}

// The desk's Claude Code.
fs.appendFileSync(path.join(FIX, 'argv.log'), argv.join(' ') + '\n');
// What it was started with, for the rows about the environment a desk's
// Claude Code gets: the variable a placeholder key names, and any of the
// host's own ORCH_ settings (none should arrive).
// And the desk its binding names as it starts, read where Claude Code reads
// it (its --mcp-config file, else the folder's local-scope entry, else its
// .mcp.json), for the rename rows: a process started after a rename connects
// as the new names.
const boundAs = (() => {
  const read = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
  const pick = (servers) => { const s = Object.values(servers || {}).find((x) => x && x.headers); if (!s) return null; const h = Object.fromEntries(Object.entries(s.headers).map(([k, v]) => [k.toLowerCase(), v])); return { channel: h['x-channel'] ?? null, agent: h['x-agent'] ?? null }; };
  const cfg = argv.indexOf('--mcp-config');
  if (cfg >= 0) return pick(read(argv[cfg + 1])?.mcpServers);
  // Local scope as Claude Code reads it: under the folder's repository root
  // when it is in one (as mcp add files it, below), so a folder a
  // repository has appeared above finds nothing there (0.18.5).
  const FIXR = (() => { try { return fs.realpathSync(FIX); } catch { return FIX; } })();
  const key = ((start) => { for (let at = start; (at.startsWith(FIX) || at.startsWith(FIXR)) && at !== FIX && at !== FIXR; at = path.dirname(at)) if (fs.existsSync(path.join(at, '.git'))) return at; return start; })(process.cwd());
  return pick(read(path.join(process.env.CLAUDE_CONFIG_DIR || os.homedir(), '.claude.json'))?.projects?.[key]?.mcpServers) || pick(read(path.join(process.cwd(), '.mcp.json'))?.mcpServers);
})();
fs.appendFileSync(path.join(FIX, 'env.log'), JSON.stringify({ cwd: process.cwd(), key: process.env.ORCH_TEST_PANE_KEY ?? null, orch: Object.keys(process.env).filter((k) => k.startsWith('ORCH_') && k !== 'ORCH_TEST_PANE_KEY'), bound: boundAs }) + '\n');
const newId = () => { const f = path.join(FIX, 'fresh-id.flag'); let id = null; try { id = fs.readFileSync(f, 'utf8').trim(); fs.rmSync(f, { force: true }); } catch {} return id || randomUUID(); };
const at = argv.indexOf('--resume');
let session = at >= 0 ? argv[at + 1] : newId();
const signedOut = fs.existsSync(path.join(FIX, 'signed-out.flag')) && !process.env.TEST_ZSHENV_SIGNIN;
const startDelay = Number(flag('start-delay.flag')) || 0;
// A Claude Code that cannot start: it ends with code 1 at once, every time
// (the crash-loop rows, 0.17.6).
if (fs.existsSync(path.join(FIX, 'die-at-start.flag'))) { process.stderr.write('stand-in: cannot start\n'); process.exit(1); }
const applied =(() => { const f = flag('settings-applied.flag'); try { if (f) return JSON.parse(f); } catch {} return { model: 'claude-opus-5-5', effort: 'medium' }; })();
const ROSTER = path.join(SESSIONS, process.pid + '.json');
const announce = () => { fs.mkdirSync(SESSIONS, { recursive: true }); fs.writeFileSync(ROSTER, JSON.stringify({ pid: process.pid, sessionId: session, cwd: process.cwd(), kind: 'interactive', entrypoint: 'sdk-cli', startedAt: Date.now(), name: 'stand-in' })); };
announce();
process.on('exit', () => { try { fs.rmSync(ROSTER, { force: true }); } catch {} });
for (const sig of ['SIGTERM', 'SIGHUP', 'SIGINT']) process.on(sig, () => process.exit(0));

const transcriptFile = () => { const dir = path.join(CLAUDE_HOME, 'projects', process.cwd().replace(/[^A-Za-z0-9]/g, '-')); fs.mkdirSync(dir, { recursive: true }); return path.join(dir, session + '.jsonl'); };
let n = 0;
const record = (o) => fs.appendFileSync(transcriptFile(), JSON.stringify({ uuid: 'st-' + process.pid + '-' + (++n), timestamp: new Date().toISOString(), sessionId: session, ...o }) + '\n');
const said = (text) => record({ type: 'user', message: { role: 'user', content: text } });
const reply = (text, extra = {}) => record({ type: 'assistant', ...extra, message: { role: 'assistant', content: [{ type: 'text', text }] } });

// one-write.flag: what it says in one go is written in one go, so the host
// reads a short turn's end together with the message's own echo.
let held = '';
const out = (o) => {
  const line = JSON.stringify(o) + '\n';
  if (!held && !fs.existsSync(path.join(FIX, 'one-write.flag'))) { process.stdout.write(line); return; }
  if (!held) setImmediate(() => { const all = held; held = ''; process.stdout.write(all); });
  held += line;
};
// The mode it runs in, as 2.1.331 does: the flag's, else default. With
// no-auto.flag, auto is not available to it, and asked for auto it runs
// default and says so in a status record at once (measured with auto
// disabled); set_permission_mode changes it and says so the same way.
const modeAt = argv.indexOf('--permission-mode');
let mode = modeAt >= 0 ? argv[modeAt + 1] : 'default';
if (mode === 'auto' && fs.existsSync(path.join(FIX, 'no-auto.flag'))) { mode = 'default'; setTimeout(() => out({ type: 'system', subtype: 'status', status: null, permissionMode: 'default', session_id: session }), 50); }
const init = () => out({ type: 'system', subtype: 'init', session_id: session, model: 'claude-haiku-5-5', permissionMode: mode, claude_code_version: '2.1.330' });
const logIn = (o) => fs.appendFileSync(path.join(FIX, 'stdin.log'), JSON.stringify(o) + '\n');
let inTurn = false;
let pending = 0;
let closing = false;
let busy = null;
let queued = [];
let asks = 0;
const waits = new Map();
const done = () => { if (closing && pending === 0) process.exit(0); };
// \`completed\` for each message of the turn comes after its result, and
// \`cancelled\` after a failed one's (2.1.330, measured 2026-11-22: result at
// 1162 ms, completed at 1164; a signed-out turn's result, then cancelled).
const taken = [];
const result = (text, ok = true, subtype = 'success') => { inTurn = false; out({ type: 'result', subtype, is_error: !ok, result: text, session_id: session }); for (const u of taken.splice(0)) out({ type: 'command_lifecycle', command_uuid: u, state: ok ? 'completed' : 'cancelled' }); };
const ask = (request) => new Promise((res) => { const id = 'cu-' + (++asks); waits.set(id, res); out({ type: 'control_request', request_id: id, request }); });
const flushQueued = () => { for (const t of queued) said(t); queued = []; };
const ready = new Promise((r) => setTimeout(r, startDelay));

require('readline').createInterface({ input: process.stdin }).on('line', async (line) => {
  await ready;
  let r; try { r = JSON.parse(line); } catch { return; }
  if (r.type === 'control_response') {
    logIn({ type: 'control_response', request_id: r.response.request_id, response: r.response.response });
    const w = waits.get(r.response.request_id); if (w) { waits.delete(r.response.request_id); w(r.response.response || {}); }
    return;
  }
  if (r.type === 'control_request') {
    const q = r.request || {};
    logIn({ type: 'control_request', ...q });
    const answer = (response) => out({ type: 'control_response', response: { subtype: 'success', request_id: r.request_id, response } });
    if (q.subtype === 'interrupt') {
      answer({ still_queued: [] });
      // While an ask stands, as 2.1.330 does (QA, msg 4100): the ask is
      // withdrawn by control_cancel_request naming it, and the turn ends.
      for (const [id, res] of [...waits]) { waits.delete(id); out({ type: 'control_cancel_request', request_id: id }); res({ cancelled: true }); }
      if (busy) { clearTimeout(busy.timer); const b = busy; busy = null; b.stop(); }
      return;
    }
    if (q.subtype === 'set_model') { applied.model = 'claude-' + q.model + '-5-5'; answer({ model: applied.model }); return; }
    if (q.subtype === 'apply_flag_settings') { if (q.settings?.effortLevel) applied.effort = q.settings.effortLevel; answer({}); return; }
    // What it runs with, resolved, before any message (2.1.331, measured
    // 2026-11-24): get_settings' \`applied\`. settings-applied.flag replaces
    // it (JSON; {} is an older Claude Code that names neither).
    if (q.subtype === 'get_settings') { answer({ effective: {}, sources: [], applied }); return; }
    if (q.subtype === 'set_permission_mode') { mode = q.mode; answer({ mode }); out({ type: 'system', subtype: 'status', status: null, permissionMode: mode, session_id: session }); return; }
    if (q.subtype === 'side_question') { answer({ response: 'ASIDE:' + q.question, synthetic: false }); return; }
    // A title for the conversation (OR-219), as 2.1.358 answers it and
    // writes it down with persist. title.flag: answered (else {}, a Claude
    // Code that names none); title-refuse.flag: refused in words.
    if (q.subtype === 'generate_session_title' && fs.existsSync(path.join(FIX, 'title-refuse.flag'))) { out({ type: 'control_response', response: { subtype: 'error', request_id: r.request_id, error: 'Unsupported control request subtype: generate_session_title' } }); return; }
    if (q.subtype === 'generate_session_title' && fs.existsSync(path.join(FIX, 'title.flag'))) {
      const title = 'Named: ' + String(q.description).slice(0, 40);
      if (q.persist) fs.appendFileSync(transcriptFile(), JSON.stringify({ type: 'ai-title', aiTitle: title, sessionId: session }) + '\n');
      answer({ title });
      return;
    }
    answer({});
    return;
  }
  if (r.type !== 'user') return;
  // The board's notes in front of a message come as blocks of their own, the
  // words last (OR-222, userLine in host/agent.js): the words are what is
  // answered, and the record keeps the blocks, as Claude Code's does.
  const blocks = Array.isArray(r.message.content) ? r.message.content.filter((b) => b && b.type === 'text') : [];
  const text = typeof r.message.content === 'string' ? r.message.content : blocks.length ? blocks[blocks.length - 1].text : '';
  const whole = blocks.length > 1 ? blocks : text;
  logIn({ type: 'user', text, ...(blocks.length > 1 ? { before: blocks.slice(0, -1).map((b) => b.text) } : {}) });
  // Ended before it took the message (0.19.3): what a Claude Code that was
  // already on its way out does to a message written into it.
  if (fs.existsSync(path.join(FIX, 'lose-all.flag'))) process.exit(3);
  if (fs.existsSync(path.join(FIX, 'lose-next.flag'))) { fs.rmSync(path.join(FIX, 'lose-next.flag'), { force: true }); process.exit(3); }
  const hold = /^HOLD (\d+)/.exec(text);
  if (hold) await new Promise((res) => setTimeout(res, Number(hold[1])));
  // The receipt, as 2.1.330 gives it (after HOLD's delay, which is how a
  // message "taken late" is staged).
  out({ type: 'command_lifecycle', command_uuid: r.uuid, state: 'queued' });
  taken.push(r.uuid);
  // Taken into a turn already running, as 2.1.330 does: echoed when taken,
  // answered in that turn's one result, and in the conversation by its end.
  if (inTurn) { out({ type: 'user', uuid: r.uuid, isReplay: true, message: { role: 'user', content: text } }); queued.push(whole); return; }
  inTurn = true;
  pending++;
  init();
  out({ type: 'user', uuid: r.uuid, isReplay: true, message: { role: 'user', content: text } });
  const finish = (words, ok = true, subtype = 'success') => { flushQueued(); if (words) reply(words); result(words, ok, subtype); };
  // A command is one line, a name Claude Code has, then a space or the end.
  // Anything else that begins with "/" is the person's words: a path, or a
  // name it does not know (real 2.1.358, OR-227: "/Users/x/y.txt …", "/tmp
  // is a folder…", "/etc/hosts" and "/nosuchcommandxyz hello" each filed a
  // user turn and were answered). This took every "/word" for a command, so
  // a message that began with a path filed no turn.
  const named = /^\/([A-Za-z][\w:-]*)(?:\s|$)/.exec(text.includes('\n') ? '' : text);
  const slash = named && ['clear', 'compact', 'context', 'cost', 'exit', 'help', 'login', 'logout', 'mcp', 'resume', 'review', 'status', 'usage'].includes(named[1].toLowerCase()) ? named : null;
  if (!slash) said(whole);
  if (signedOut) {
    reply('Not logged in · Please run /login', { isApiErrorMessage: true });
    result('Not logged in · Please run /login', false, 'error_during_execution');
  } else if (text === 'DIE') {
    process.exit(3);
  } else if (text === 'BYE') {
    // Ends with code 0 mid-turn, an end on purpose (a real -p desk gives 0
    // only when the host closes its input; /exit does not end one).
    process.exit(0);
  } else if (text.startsWith('PERMIT ')) {
    const tool = text.slice(7);
    const a = await ask({ subtype: 'can_use_tool', tool_name: tool, display_name: tool, input: { command: 'ls' }, description: 'List files', permission_suggestions: [{ type: 'addRules', rules: [{ toolName: tool, ruleContent: 'ls' }], behavior: 'allow', destination: 'localSettings' }] });
    if (a.cancelled) result('', false, 'error_during_execution');
    else finish(a.behavior === 'allow' ? 'ALLOWED:' + JSON.stringify(a.updatedInput) + (a.updatedPermissions ? ':ALWAYS' : '') : 'DENIED:' + a.message);
  } else if (text === 'PAIR') {
    // Two asks at once, the conversation's own and a subagent's (2.1.330:
    // a subagent's can_use_tool carries agent_id, and its meta file names it).
    const sub = path.join(transcriptFile().replace(/\.jsonl$/, ''), 'subagents');
    fs.mkdirSync(sub, { recursive: true });
    fs.writeFileSync(path.join(sub, 'agent-sub1.meta.json'), JSON.stringify({ agentType: 'general-purpose', description: 'Build incidents capture' }));
    const [p1, p2] = await Promise.all([
      ask({ subtype: 'can_use_tool', tool_name: 'Bash', display_name: 'Bash', input: { command: 'touch parent' }, description: 'Parent touch', permission_suggestions: [], tool_use_id: 'tu-p' }),
      ask({ subtype: 'can_use_tool', tool_name: 'Bash', display_name: 'Bash', input: { command: 'touch sub' }, description: 'Subagent touch', permission_suggestions: [], tool_use_id: 'tu-s', agent_id: 'sub1' }),
    ]);
    finish('PAIR:' + p1.behavior + ',' + p2.behavior);
  } else if (text === 'BGSUB') {
    // A background subagent asking after its parent's turn has ended
    // (QA, a real 2.1.330 at patch E): its ask is still waited on.
    const sub = path.join(transcriptFile().replace(/\.jsonl$/, ''), 'subagents');
    fs.mkdirSync(sub, { recursive: true });
    fs.writeFileSync(path.join(sub, 'agent-sub2.meta.json'), JSON.stringify({ agentType: 'general-purpose', description: 'Background capture' }));
    const waiting = ask({ subtype: 'can_use_tool', tool_name: 'Bash', display_name: 'Bash', input: { command: 'touch bg' }, description: 'Background touch', permission_suggestions: [], tool_use_id: 'tu-bg', agent_id: 'sub2' });
    finish('BG-STARTED');
    const a = await waiting;
    reply('BGSUB:' + a.behavior);
  } else if (text === 'CANCELASK') {
    // Claude Code withdrawing what it asked (control_cancel_request, as
    // 2.1.330 sends it on an interrupt while an ask stands; QA, msg 4100).
    const pend = ask({ subtype: 'can_use_tool', tool_name: 'Bash', display_name: 'Bash', input: { command: 'touch x' }, description: 'Touch a file', permission_suggestions: [] });
    await new Promise((res) => setTimeout(res, 1500));
    for (const [id, res] of [...waits]) { waits.delete(id); out({ type: 'control_cancel_request', request_id: id }); res({ cancelled: true }); }
    await pend;
    result('', false, 'error_during_execution');
  } else if (text === 'ASK') {
    const input = { questions: [{ question: 'Pick a colour', header: 'Colour', multiSelect: false, options: [{ label: 'Red' }, { label: 'Blue' }] }, { question: 'Pick a day', header: 'Day', multiSelect: false, options: [{ label: 'Monday' }, { label: 'Friday' }] }] };
    const a = await ask({ subtype: 'can_use_tool', tool_name: 'AskUserQuestion', display_name: 'AskUserQuestion', input });
    finish(a.behavior === 'allow' ? 'ANSWERS:' + JSON.stringify(a.updatedInput.answers) : 'DENIED:' + a.message);
  } else if (text === 'DIALOG') {
    const a = await ask({ subtype: 'request_user_dialog', title: 'Try the new renderer?', options: ['Yes', 'Not now'] });
    finish('DIALOG:' + a.behavior);
  } else if (/^(SLOW|QUIET) \d+$/.test(text)) {
    const [word, ms] = text.split(' ');
    if (word === 'SLOW') record({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: 'tu-' + n, name: 'Bash', input: { command: 'sleep ' + Math.round(Number(ms) / 1000) } }] } });
    const stopped = await new Promise((res) => { busy = { timer: setTimeout(() => { busy = null; res(false); }, Number(ms)), stop: () => res(true) }; });
    if (stopped) finish('INTERRUPTED', false, 'error_during_execution');
    else finish(word + '-DONE');
  } else if (slash && slash[1] === 'compact') {
    out({ type: 'system', subtype: 'status', status: 'compacting' });
    await new Promise((res) => setTimeout(res, 300));
    record({ type: 'system', subtype: 'compact_boundary', content: 'Conversation compacted', level: 'info', compactMetadata: { trigger: 'manual', preTokens: 5000, postTokens: 900, durationMs: 300 } });
    out({ type: 'system', subtype: 'status', status: null, compact_result: 'success' });
    out({ type: 'system', subtype: 'compact_boundary' });
    result('');
  } else if (slash && slash[1] === 'clear') {
    // As 2.1.330 does it: the reset names a conversation id that is not
    // the session's (and nothing is written under it); the init after it
    // names the session.
    out({ type: 'conversation_reset', new_conversation_id: randomUUID(), trigger: 'clear' });
    session = newId();
    announce();
    init();
    result('');
  } else {
    out({ type: 'assistant', message: { content: [{ type: 'text', text: 'ECHO:' + text }] } });
    finish('ECHO:' + text);
  }
  pending--;
  done();
});
// Input closed is a stop (host/agent.js stop()): a turn running finishes and
// the process leaves; one waiting on an answer that can no longer come leaves at once.
process.stdin.on('end', () => { closing = true; if (waits.size) process.exit(0); done(); });
`;

/* A Claude Code for the protocol probe alone (host/canary.js): it answers
 * every check the way 2.1.330 was measured to, without waiting on a model.
 * `__MODE__` is "take" (a message written while a permission stands is taken
 * once it is answered, as Claude Code does) or "never" (left queued for ever:
 * the held-message row's red). Mid-turn messages are taken at once either way. */
const PROBE_STANDIN_SRC = String.raw`const { randomUUID } = require('crypto');
const MODE = '__MODE__';
const argv = process.argv.slice(2);
if (argv[0] === '--version') { process.stdout.write('2.1.399-probe (Claude Code)\n'); process.exit(0); }
if (argv[0] === 'auth') { process.stdout.write(JSON.stringify({ loggedIn: true, authMethod: 'claude.ai' }) + '\n'); process.exit(0); }
if (argv[0] !== '-p') process.exit(0);
const at = argv.indexOf('--resume');
let session = at >= 0 ? argv[at + 1] : randomUUID();
const out = (o) => process.stdout.write(JSON.stringify(o) + '\n');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let inTurn = false;
let asking = 0;
let asks = 0;
const waits = new Map();
let held = [];
let folded = [];
let interrupted = null;
const lc = (uuid, state) => out({ type: 'command_lifecycle', command_uuid: uuid, state });
const ask = (request) => new Promise((res) => { const id = 'cu-' + (++asks); asking++; waits.set(id, res); out({ type: 'control_request', request_id: id, request }); });
const result = (text, ok = true, subtype = 'success') => { inTurn = false; out({ type: 'result', subtype, is_error: !ok, result: text, session_id: session }); };
const turn = async (text) => {
  if (/^Reply with exactly: /.test(text)) return result(text.slice(20).trim());
  if (/500-word story/.test(text)) { await sleep(2600); return result('A harbour story. '.repeat(30)); }
  if (/1500-word story/.test(text)) {
    const stopped = await new Promise((r) => { interrupted = () => r(true); setTimeout(() => r(false), 60000); });
    interrupted = null;
    return stopped ? result('The keeper climbed', false, 'error_during_execution') : result('A long story. '.repeat(200));
  }
  if (/touch probe-made\.txt/.test(text)) {
    const a = await ask({ subtype: 'can_use_tool', tool_name: 'Bash', display_name: 'Bash', input: { command: 'touch probe-made.txt && sleep 5 && echo PROBE-BASH' }, description: 'Touch a file', permission_suggestions: [{ type: 'addRules', rules: [{ toolName: 'Bash', ruleContent: 'touch:*' }], behavior: 'allow', destination: 'localSettings' }] });
    if (a.behavior !== 'allow') return result('Denied.');
    await sleep(6000);
    return result('PROBE-BASH' + (folded.some((t) => /PROBE-MID/.test(t)) ? ' PROBE-MID' : ''));
  }
  if (/touch probe-denied\.txt/.test(text)) {
    const a = await ask({ subtype: 'can_use_tool', tool_name: 'Bash', display_name: 'Bash', input: { command: 'touch probe-denied.txt' }, description: 'Touch a file', permission_suggestions: [] });
    return result(a.behavior === 'allow' ? 'ran' : 'The command was declined.');
  }
  if (/AskUserQuestion/.test(text)) {
    const input = { questions: [{ question: 'Pick a colour', header: 'Colour', multiSelect: false, options: [{ label: 'Red' }, { label: 'Blue' }] }, { question: 'Pick a day', header: 'Day', multiSelect: false, options: [{ label: 'Monday' }, { label: 'Friday' }] }] };
    const a = await ask({ subtype: 'can_use_tool', tool_name: 'AskUserQuestion', display_name: 'AskUserQuestion', input });
    return result(Object.values(a.updatedInput?.answers ?? {}).join(', '));
  }
  if (text === '/cost') return result('Total cost: $0.00');
  if (text === '/compact') {
    out({ type: 'system', subtype: 'status', status: 'compacting' });
    await sleep(200);
    out({ type: 'system', subtype: 'status', status: null, compact_result: 'success' });
    out({ type: 'system', subtype: 'compact_boundary' });
    return result('');
  }
  if (text === '/clear') {
    out({ type: 'conversation_reset', new_conversation_id: randomUUID(), trigger: 'clear' });
    session = randomUUID();
    out({ type: 'system', subtype: 'init', session_id: session, model: 'claude-haiku-5-5', permissionMode: 'default', claude_code_version: '2.1.399-probe' });
    return result('');
  }
  return result('OK');
};
require('readline').createInterface({ input: process.stdin }).on('line', (line) => {
  let r; try { r = JSON.parse(line); } catch { return; }
  if (r.type === 'control_response') {
    const id = r.response?.request_id;
    const w = waits.get(id);
    if (!w) return;
    waits.delete(id);
    asking--;
    // The answer: what was held is taken now, unless this one never takes it.
    if (!asking && MODE === 'take') for (const h of held.splice(0)) { lc(h.uuid, 'started'); out({ type: 'user', uuid: h.uuid, isReplay: true, message: { role: 'user', content: h.text } }); folded.push(h.text); }
    w(r.response.response || {});
    return;
  }
  if (r.type === 'control_request') {
    const q = r.request || {};
    const ok = (response) => out({ type: 'control_response', response: { subtype: 'success', request_id: r.request_id, response } });
    if (q.subtype === 'interrupt') { ok({}); if (interrupted) interrupted(); return; }
    if (q.subtype === 'side_question') { ok({ response: 'PROBE-BTW' }); return; }
    if (q.subtype === 'generate_session_title') { ok({ title: 'Probe title' }); return; }
    if (q.subtype === 'mcp_reconnect' && q.serverName !== 'probe') { out({ type: 'control_response', response: { subtype: 'error', request_id: r.request_id, error: 'Server not found: ' + q.serverName } }); return; }
    ok({});
    return;
  }
  if (r.type !== 'user') return;
  const text = typeof r.message.content === 'string' ? r.message.content : JSON.stringify(r.message.content);
  lc(r.uuid, 'queued');
  if (asking) { held.push({ uuid: r.uuid, text }); return; }
  if (inTurn) { lc(r.uuid, 'started'); out({ type: 'user', uuid: r.uuid, isReplay: true, message: { role: 'user', content: text } }); folded.push(text); return; }
  inTurn = true;
  folded = [];
  lc(r.uuid, 'started');
  out({ type: 'system', subtype: 'init', session_id: session, model: 'claude-haiku-5-5', permissionMode: 'default', claude_code_version: '2.1.399-probe' });
  out({ type: 'user', uuid: r.uuid, isReplay: true, message: { role: 'user', content: text } });
  turn(text);
});
process.stdin.on('end', () => process.exit(0));
`;

function startHost(id = 'host-test-1', extraEnv = {}, { ipc = false } = {}) {
  // `ipc` starts the host the way the desktop app does, with a message port
  // to the process that started it (Node's channel here, Electron's
  // parentPort there — host/dialog.js reads both). What the host says over
  // it is kept in `said`, and `h.send()` answers it.
  const h = spawn('node', ['host/index.js'], {
    env: {
      ...process.env,
      HOME,
      ORCH_URL: HOST, ORCH_AUTH_TOKEN: KEY, ORCH_HOST_ROOTS: FIX,
      ORCH_HOST_ID: id, ORCH_HOST_NAME: 'Test Mac',
      ORCH_HOST_CLAUDE: `${FIX}/claude`,
      ORCH_HOST_WATCH_MS: '300', ORCH_HOST_CONFIG: '/nonexistent/host.json',
      // Which conversations were handed to VS Code or a terminal (0.19.3),
      // kept across a restart of the host.
      ORCH_HANDED_FILE: `${FIX}/handed.json`,
      // What each conversation is called, kept by the host (OR-219).
      ORCH_HOST_TITLES: `${FIX}/titles.json`,
      // A message's attachments are written here (host/uploads.js), not
      // beside a host.json that does not exist.
      ORCH_HOST_UPLOADS: `${FIX}/uploads`,
      // And a desk with a binding of its own (a folder inside a git
      // repository, bindOwn) is kept here, as test:seats keeps its seats.
      ORCH_HOST_SEATS: `${FIX}/seats`,
      // Every bind holds 700 ms after its rescan: more than a watch tick, so
      // a move's desk is always watched before bind() goes on. The move
      // section's "no session row for the conversation it left" reads the
      // race every run (CLAUDE.md, Tests, the seventh sighting).
      ORCH_HOST_BIND_GAP_MS: '700',
      // And every reopen 500 ms between the old Claude Code and the new, so
      // a watch tick always lands there ("a stray session … not adopted").
      ORCH_HOST_REOPEN_GAP_MS: '500',
      // The folder dialog is the stand-in above, and one left open is closed
      // after four seconds rather than ten minutes — longer than the three
      // the slowest "person" below takes to choose.
      ORCH_FOLDER_DIALOG: `${FIX}/dialog`, ORCH_PICK_TIMEOUT_MS: '4000',
      // A conversation read whole goes up three turns to a page, so a short
      // fixture still crosses a page boundary.
      ORCH_READ_PAGE_TURNS: '3',
      // Nothing on the operator's screen: a handback runs this in place of
      // `open -a "Visual Studio Code"` (host/claude.js openInEditor), and
      // "Open in Claude" is asked for a terminal this host has no script
      // for, so it says so rather than open Terminal or iTerm.
      ORCH_EDITOR_OPEN: `${FIX}/editor`, ORCH_TERMINAL: 'none-in-tests',
      // A desk's Claude Code that has not left 2 s after its input closed is
      // ended (host/agent.js), not 5 s: the stand-in leaves at once.
      ORCH_STOP_GRACE_MS: '2000',
      // The desk-pid record (task 340) goes beside host.json, which here does
      // not exist; the fixture HOME's is where the rows read it.
      ORCH_DESK_PIDS_DIR: `${HOME}/.orchestratinator`,
      // And a desk's names before a rename (Host.renamed, 0.19.8), one file a host.
      ORCH_HOST_RENAMED: `${FIX}/renamed-${id}.json`,
      ...extraEnv,
    },
    stdio: ['ignore', 'pipe', 'pipe', ...(ipc ? ['ipc'] : [])],
  });
  h.log = '';
  h.said = [];
  if (ipc) h.on('message', (m) => h.said.push(m));
  // Kept outside the process too: the last section deliberately kills the host,
  // and everything it said would go with it just when a failure needs reading.
  h.stdout.on('data', (d) => { h.log += d; hostLog += d; });
  h.stderr.on('data', (d) => { h.log += d; hostLog += d; });
  return h;
}

/* This run's stand-in claudes, by this run's fixture path, so a run beside
 * it (QA's clone, a mutant copy) is neither counted nor killed by it. A desk's
 * Claude Code is the host's child now, and a host killed outright leaves it
 * to end on its own when its input closes: a run leaves none (task 263). */
const STAND_IN = `${FIX}/claude.cjs`;
const standIns = () => {
  let out = '';
  try { out = execFileSync('ps', ['-Ao', 'pid=,command='], { encoding: 'utf8' }); } catch { return []; }
  return out.split('\n').map((l) => l.trim().split(/\s+/)).filter(([, exe, script, first]) => /(^|\/)node$/.test(exe ?? '') && script === STAND_IN && first === '-p').map(([pid]) => Number(pid));
};
const sweep = () => { for (const p of standIns()) { try { process.kill(p, 'SIGKILL'); } catch { /* gone */ } } };
const childrenOf = (ppid) => {
  try { return execFileSync('ps', ['-Ao', 'pid=,ppid='], { encoding: 'utf8' }).split('\n').map((l) => l.trim().split(/\s+/).map(Number)).filter(([, pp]) => pp === ppid).map(([p]) => p); } catch { return []; }
};

let server = null;
let host = null;
let hostLog = '';

// An interrupted run cleans up after itself too: Ctrl-C, or a kill of the
// suite, lands here instead of leaving its server, its hosts and its
// stand-ins running (task 263). The finally below does not run on a signal.
for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    for (const p of childrenOf(process.pid)) { try { process.kill(p, 'SIGKILL'); } catch { /* gone */ } }
    sweep();
    rmDb(DB_PATH);
    rmSync(FIX, { recursive: true, force: true });
    console.log(`\nhost: interrupted by ${sig}; its server, hosts and stand-ins are gone`);
    process.exit(130);
  });
}

/** Wait for a desk's floor state: who holds it, and on which conversation. */
const heldBy = (agent, held, sid = undefined, ms = 20000, ch = CH) => until(async () => {
  const d = (await floor()).channels.find((c) => c.channel === ch)?.desks.find((x) => x.agent === agent);
  return d?.hosted?.held === held && (sid === undefined || d.hosted.session_id === sid) ? d : null;
}, ms);
/** End a desk's Claude Code from outside the host, as a person quitting it would: SIGTERM, a clean exit. */
// Waits on the things themselves (QA, msg 4130): a Claude Code just (re)started
// may not be in ps yet, so the processes are waited for before the signal,
// and their going before the held-by-nobody wait.
const signalled = (procs) => { for (const s of procs) { try { process.kill(s.pid, 'SIGTERM'); } catch { /* gone */ } } };
const quitByHand = async (dir = REPO, agent = 'free', ch = CH, end = signalled) => {
  const procs = await until(() => { const p = procsIn(dir); return p.length ? p : null; }, 8000) ?? [];
  await end(procs);
  await until(() => (procs.every((s) => { try { process.kill(s.pid, 0); return false; } catch { return true; } }) ? true : null), 8000);
  return heldBy(agent, null, undefined, 8000, ch);
};
const turnRows = async (agent = 'free', ch = CH) => (await json(`/api/floor/turns?channel=${ch}&agent=${agent}&limit=500`).then((r) => r.json())).rows ?? [];
const newRows = async (before, agent = 'free', ch = CH) => (await turnRows(agent, ch)).filter((r) => r.id > before);
const lastId = async (agent = 'free', ch = CH) => Math.max(0, ...(await turnRows(agent, ch)).map((r) => r.id));
/** Put free back on its first conversation with its Claude Code running, for the sections that read SESSION_ID's transcript. */
/** A host of its own with two desks, each with a conversation, for the reads held in 0.20.5's rows. */
const hungDesks = async (name, env) => {
  const [a, b] = [`${name}-1`, `${name}-2`];
  const root = `${FIX}/${name}-root`;
  for (const agent of [a, b]) {
    mkdirSync(`${root}/${agent}`, { recursive: true });
    writeFileSync(`${root}/${agent}/.mcp.json`, JSON.stringify({ mcpServers: { orchestratinator: { type: 'http', url: `${env.ORCH_URL ?? HOST}/mcp`, headers: { 'X-Channel': CH, 'X-Agent': agent, 'X-Orchestratinator-Key': KEY } } } }));
  }
  const h = startHost(`host-test-${name}`, { ORCH_HOST_ROOTS: root, ...env });
  const rows = async (agent) => (await turns(agent)).rows ?? [];
  const files = {};
  for (const agent of [a, b]) {
    assert(await until(async () => (deskOf(await floor(), agent)?.hosted?.live ? true : null), 20000), `the fixture: ${agent} is live`);
    await chat(agent, 'first words');
    assert(await until(async () => ((await rows(agent)).some((r) => r.role === 'assistant') ? true : null), 30000), `the fixture: ${agent} has a conversation`);
    const sid = await until(async () => deskOf(await floor(), agent)?.hosted?.session_id ?? null, 10000);
    const dir = `${root}/${agent}`;
    files[agent] = [dir, realpathSync(dir)].map((d) => transcriptOf(d, sid)).find((f) => existsSync(f));
  }
  return {
    h, a, b,
    say: (agent, text) => appendFileSync(files[agent], `${JSON.stringify({ type: 'assistant', uuid: `${name}-${text}`, timestamp: new Date().toISOString(), message: { role: 'assistant', content: [{ type: 'text', text }] } })}\n`),
    /** The same of a subagent of its, in the file of its own. */
    sub: (agent, text, id = 'q1') => {
      const dir = `${files[agent].replace(/\.jsonl$/, '')}/subagents`;
      mkdirSync(dir, { recursive: true });
      writeFileSync(`${dir}/agent-${id}.meta.json`, JSON.stringify({ agentType: 'Explore', description: 'A helper' }));
      appendFileSync(`${dir}/agent-${id}.jsonl`, `${JSON.stringify({ type: 'assistant', uuid: `${name}-${text}`, isSidechain: true, agentId: id, timestamp: new Date().toISOString(), message: { role: 'assistant', content: [{ type: 'text', text }] } })}\n`);
    },
    filed: async (agent, text) => (await rows(agent)).filter((r) => r.text === text).length,
    replies: async (agent) => (await rows(agent)).filter((r) => r.role === 'assistant').length,
    /** How long the stop took, or null when the host had to be killed. */
    stop: async () => {
      const at = Date.now();
      const gone = new Promise((res) => h.once('exit', () => res(true)));
      h.kill('SIGTERM');
      if (await Promise.race([gone, sleep(25000)]) === true) return Date.now() - at;
      h.kill('SIGKILL');
      return null;
    },
  };
};
const backHome = async () => {
  const d = deskOf(await floor(), 'free');
  if (!(d?.hosted?.session_id === SESSION_ID && d.hosted.held === 'floor')) {
    await json('/api/floor/reopen', { channel: CH, agent: 'free', session_id: SESSION_ID });
  }
  return heldBy('free', 'floor', SESSION_ID, 20000);
};

try {
  rmDb(DB_PATH);
  fixture();
  // A function, because one row restarts the board on the same database,
  // as a deploy does (the milestone audit's finding 1).
  const startServer = () => spawn('node', ['src/server.js'], {
    // A floor desk whose tools dropped is asked about after 1.5 s here (20 s
    // on a real board), and not again within the run: the stand-in never
    // connects, so a retry would ask for it again mid-suite.
    env: { ...process.env, PORT: String(PORT), DB_PATH, ORCH_AUTH_TOKEN: KEY, ORCH_AUTH_MODE: 'enforce', ORCH_UPLOAD_DIR: `${FIX}/staged`,
      ORCH_RECONNECT_AFTER_MS: '1500', ORCH_RECONNECT_RETRY_MS: '3600000' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  server = startServer();
  if (!(await waitHealthy())) throw new Error('server never became healthy');

  console.log('host');

  host = startHost();
  const seen = await until(async () => (deskOf(await floor(), 'free')?.hosted ? await floor() : null));
  assert(!!seen, 'the host finds the repo and registers it as a desk');
  const d0 = deskOf(seen ?? (await floor()), 'free');
  eq(d0?.hosted?.host, 'Test Mac', 'and the floor names the machine it is on');
  assert(!deskOf(await floor(), 'pro'), 'a repo whose .mcp.json names another board is left alone');

  console.log('\n  local scope');
  assert(!!(await until(async () => (deskOf(await floor(), 'local-a')?.hosted ? true : null))),
    'a desk bound in Claude Code\'s local scope (~/.claude.json, no .mcp.json in the repo) is found and hosted');
  assert(/host-test\/local-a .*repo-local .*\(local scope\)/.test(host.log), 'and the host says which scope it read it from');
  assert(!!deskOf(await floor(), 'both-local')?.hosted, 'a directory bound both ways is hosted as its local-scope desk — the one Claude Code connects with');
  assert(!deskOf(await floor(), 'both-project'), 'and not as the .mcp.json one');
  assert(!deskOf(await floor(), 'local-else'), 'a local-scope binding to another board is left alone');
  assert(/skipping host-test\/local-else/.test(host.log), 'and named as skipped, like a .mcp.json one');

  console.log('\n  the folders the host offers');
  const offered = await (await json('/api/floor/folders')).json();
  const mineF = offered.hosts.find((h) => h.host_id === 'host-test-1');
  assert(!!mineF?.live && (mineF?.folders?.length ?? 0) > 0, 'the host reports what sits under its roots, and the board serves it back');
  eq(mineF?.roots, [FIX], 'under the roots it was given');
  const byName = Object.fromEntries((mineF?.folders ?? []).map((f) => [f.name, f]));
  eq(byName['repo-a']?.bound, { channel: CH, agent: 'free', scope: 'project', board: HOST }, 'a desk shows its binding, its scope and its board');
  eq(byName['repo-local']?.bound?.scope, 'local', 'a local-scope desk says so');
  eq(byName['repo-both']?.has_mcp_json, true, 'and a directory that also has a .mcp.json entry says that too — the import case');
  eq(byName['repo-elsewhere']?.other_board, 'http://localhost:9', 'a folder bound to another board says which');
  eq(byName['repo-a']?.other_board ?? null, null, 'and one bound here does not');
  eq(byName['plain-git']?.bound ?? null, null, 'a git checkout that is not a desk is offered, unbound');
  eq(byName['opened']?.last_active, '2024-01-02T03:04:05.000Z', 'a folder Claude Code has opened carries the time of its newest transcript');
  eq(byName['opened']?.sessions, 1, 'and how many sessions it has had');
  eq(byName['repo-local']?.trusted, true, 'whether Claude Code trusts the folder yet comes from the same file');
  assert(!byName['src'], 'a plain subdirectory that is none of these is not offered');
  const order = (mineF?.folders ?? []).map((f) => f.name);
  assert(order.indexOf('repo-a') < order.indexOf('opened') && order.indexOf('opened') < order.indexOf('plain-git'),
    `newest activity first, never-opened last — ${order.join(', ')}`);

  eq(deskOf(await floor(), 'free')?.hosted?.session_id?.startsWith('host:'), true,
    'with no window open yet, the desk has no conversation — it does not invent one');

  console.log('\na message from the floor');
  nextFreshId(SESSION_ID);
  const argvAtFirst = argvLog().length;
  const sent = await chat('free', 'ship it');
  eq(sent.status, 200, 'the floor accepts a message for a desk with nothing running yet');
  assert(!!(await heldBy('free', 'floor', SESSION_ID)), 'the host starts the desk\'s Claude Code, and the floor holds the desk, on the conversation Claude Code named at the message');
  eq(await launchedSince(argvAtFirst), ['-p --input-format stream-json --output-format stream-json --verbose --permission-prompt-tool stdio --replay-user-messages --permission-mode auto'],
    'one Claude Code, started as the programmatic interface: stream-JSON both ways, permissions over stdin, every message echoed, nothing to resume, and in auto mode: nobody chose another (costmo, 2026-11-23)');
  assert(await until(async () => ((await turnRows()).some((r) => r.role === 'assistant' && r.text === 'ECHO:ship it') ? true : null), 10000),
    'the message is delivered and its reply reaches the floor, read from the transcript Claude Code writes');
  assert((await turnRows()).some((r) => r.role === 'user' && r.text === 'ship it'), 'both sides of it');
  eq(JSON.parse(readFileSync(`${FIX}/env.log`, 'utf8').trim().split('\n')[0]).orch, [], 'and the desk\'s Claude Code is given nothing of the host\'s own ORCH_ settings');

  const multi = await chat('free', 'first line\nsecond line');
  eq(multi.status, 200, 'a multi-line message is accepted');
  assert(await until(() => (stdinRecords().some((r) => r.type === 'user' && r.text === 'first line\nsecond line') ? true : null)), 'and arrives whole, as one message: nothing is typed, so nothing can be split or wrapped');

  console.log('\n  a message while the desk is working');
  eq((await chat('free', 'QUIET 4000')).status, 200, 'a turn that takes a while is started');
  await until(() => (stdinRecords().some((r) => r.text === 'QUIET 4000') ? true : null));
  await sleep(300);
  eq((await chat('free', 'and meanwhile this')).status, 200, 'a message sent while it works is taken by the board');
  const queuedNote = await until(async () => deskOf(await floor(), 'free')?.delivery ?? null, 8000);
  eq([queuedNote?.state, queuedNote?.text], ['queued', 'and meanwhile this'], 'and the desk says it is queued: Claude Code took it into the running turn');
  assert(await until(async () => (deskOf(await floor(), 'free')?.delivery ? null : true), 10000), 'the note goes when the message becomes a turn, at the turn\'s end');
  assert((await turnRows()).some((r) => r.role === 'user' && r.text === 'and meanwhile this'), 'and the message is in the conversation');

  console.log('\n  what Claude Code asks: a permission');
  const permOf = async () => deskOf(await floor(), 'free')?.permission ?? null;
  const askPermission = async (tool = 'Bash') => {
    await chat('free', `PERMIT ${tool}`);
    return until(async () => { const p = await permOf(); return p?.options?.length ? p : null; }, 10000);
  };
  const answerFor = (rid) => until(() => answersSent().find((a) => a.request_id === rid) ?? null, 8000);
  const replyAfter = async (mark, re) => until(async () => (await newRows(mark)).find((r) => r.role === 'assistant' && re.test(r.text ?? '')) ?? null, 10000);
  let mark = await lastId();
  let p = await askPermission();
  assert(!!p, 'a permission Claude Code asks for is on the desk, with nothing read off a screen');
  eq(p?.options?.map((o) => o.text), ['Yes', "Yes, and don't ask again for Bash(ls)", 'No'], 'with three rows: yes, yes for good under the rule Claude Code offered, and no');
  eq(p?.summary, 'Bash: ls', 'and what it is for');
  // Held, not refused (F17, costmo 2026-11-23: with prompts several a
  // second, a refused message never reached the desk).
  const heldWhileAsking = await chat('free', 'held behind the permission');
  eq(heldWhileAsking.status, 200, 'a message to a desk that is asking is taken by the board');
  assert(await until(() => (host.log.includes('held behind the permission') || readFileSync(STDIN_LOG, 'utf8').includes('held behind the permission') ? true : null), 10000), 'and written to its Claude Code, held behind the prompt');
  eq((await json('/api/floor/permission', { channel: CH, agent: 'free', request_id: p?.request_id, decision: 'allow' })).status, 200, 'Approve is taken');
  eq((await answerFor(p?.request_id))?.response, { behavior: 'allow', updatedInput: { command: 'ls' } }, 'and reaches Claude Code as an allow, with the input it asked to run with');
  assert(!!(await replyAfter(mark, /^ALLOWED:\{"command":"ls"\}$/)), 'which Claude Code reads as allowed, and says so on the floor');
  assert(!!(await until(async () => (await newRows(mark)).find((r) => r.role === 'user' && r.text === 'held behind the permission') ?? null, 10000)), 'and the message held behind it is in the conversation');
  assert(await until(async () => ((await permOf()) ? null : true), 5000), 'and the desk asks nothing any more');

  mark = await lastId();
  p = await askPermission();
  eq((await json('/api/floor/permission', { channel: CH, agent: 'free', request_id: p?.request_id, decision: '2' })).status, 200, 'the second row is taken by its number');
  eq((await answerFor(p?.request_id))?.response?.updatedPermissions, [{ type: 'addRules', rules: [{ toolName: 'Bash', ruleContent: 'ls' }], behavior: 'allow', destination: 'localSettings' }],
    'and allows it for good, with the rule Claude Code suggested');
  assert(!!(await replyAfter(mark, /:ALWAYS$/)), 'which Claude Code reads as that');

  mark = await lastId();
  p = await askPermission('Write');
  eq((await json('/api/floor/permission', { channel: CH, agent: 'free', request_id: p?.request_id, decision: 'deny', reason: 'not that file' })).status, 200, 'Deny with a reason is taken');
  eq((await answerFor(p?.request_id))?.response, { behavior: 'deny', message: 'not that file' }, 'and reaches Claude Code as a refusal carrying the operator\'s words');
  assert(!!(await replyAfter(mark, /^DENIED:not that file$/)), 'which Claude Code reads');

  mark = await lastId();
  p = await askPermission();
  const controlsBeforeCancel = controlsSent().length;
  eq((await json('/api/floor/permission', { channel: CH, agent: 'free', request_id: p?.request_id, decision: 'cancel' })).status, 200, 'Cancel is taken');
  eq((await answerFor(p?.request_id))?.response, { behavior: 'deny', message: 'The operator cancelled this.' }, 'and is a refusal');
  assert(await until(() => (controlsSent().slice(controlsBeforeCancel).some((c) => c.subtype === 'interrupt') ? true : null), 8000), 'followed by a stop of the turn, as Escape was');

  // Two asks at once, the conversation's own and a subagent's (task 352 A):
  // both stand, one shown and one counted, the parent's never replaced, and
  // the subagent's named by the description its caller gave it.
  mark = await lastId();
  await chat('free', 'PAIR');
  const pair1 = await until(async () => { const q = await permOf(); return q?.more === 1 ? q : null; }, 10000);
  eq([pair1?.message, pair1?.more, pair1?.via ?? null], ['Parent touch', 1, null], 'two asks at once: the first is shown, the other counted behind it');
  eq((await json('/api/floor/permission', { channel: CH, agent: 'free', request_id: pair1?.request_id, decision: 'allow' })).status, 200, 'the first is answered');
  const pair2 = await until(async () => { const q = await permOf(); return q && q.request_id !== pair1?.request_id ? q : null; }, 10000);
  eq([pair2?.message, pair2?.more, pair2?.via], ['Subagent touch', 0, 'Build incidents capture'], "and the subagent's comes forward, named as the subagent's");
  eq((await json('/api/floor/permission', { channel: CH, agent: 'free', request_id: pair2?.request_id, decision: 'allow' })).status, 200, 'and is answered in its turn');
  assert(!!(await replyAfter(mark, /^PAIR:allow,allow$/)), 'and Claude Code had both answers');

  // A background subagent's ask, standing after its parent's turn has ended:
  // it stays on the floor, the desk takes no message while it does, and the
  // answer reaches the subagent (QA at patch E: the host dropped it at the
  // turn's result, and the subagent waited for ever on nothing anyone saw).
  mark = await lastId();
  await chat('free', 'BGSUB');
  assert(!!(await replyAfter(mark, /^BG-STARTED$/)), "the fixture: the parent's turn has ended");
  await sleep(1500);
  const bgAsk = await permOf();
  eq([bgAsk?.message, bgAsk?.via], ['Background touch', 'Background capture'], "the subagent's ask is still on the floor after its parent's turn ended, named as the subagent's");
  const subHeld = await chat('free', 'while the subagent asks');
  eq(subHeld.status, 200, 'and a message sent while it stands is taken, for the host to hold');
  eq((await json('/api/floor/permission', { channel: CH, agent: 'free', request_id: bgAsk?.request_id, decision: 'allow' })).status, 200, 'it is answered from the floor');
  assert(!!(await replyAfter(mark, /^BGSUB:allow$/)), 'and the answer reaches the subagent, which goes on');
  assert(await until(async () => ((await permOf()) ? null : true), 5000), 'and the desk asks nothing any more');

  // Claude Code withdrawing an ask (control_cancel_request; QA measured it
  // on 2.1.330 for an interrupt while a permission stood, msg 4100). The
  // floor's own stop sign is refused while a desk asks (Cancel answers the
  // ask first), but any withdrawal must take the prompt off the floor and
  // let the desk take messages again: read as nothing, the dead ask refused
  // every message "waiting on an answer".
  await chat('free', 'CANCELASK');
  assert(!!(await until(async () => (await permOf()) ?? null, 10000)), 'the fixture: Claude Code asks');
  assert(await until(async () => ((await permOf()) ? null : true), 10000), 'and when it withdraws the ask, the prompt leaves the floor');
  mark = await lastId();
  eq((await chat('free', 'after a withdrawn ask')).status, 200, 'and a message to the desk is taken');
  assert(!!(await replyAfter(mark, /^ECHO:after a withdrawn ask$/)), 'and answered, not refused as waiting on an answer');

  // A board restart (every deploy) while Claude Code is still asking
  // (milestone audit 2026-11-17, finding 1). The board keeps open prompts in
  // memory only. The host's work poll fails at the restart, it registers
  // again at once, and every registration says again what each desk's
  // Claude Code is still asking (standingAsks).
  p = await askPermission();
  const rid = p?.request_id;
  const restarted = server;
  await new Promise((done) => { restarted.once('exit', done); restarted.kill('SIGTERM'); });
  server = startServer();
  assert(await waitHealthy(), 'the board restarts on the same database');
  const backAgain = await until(async () => { const q = await permOf(); return q?.request_id === rid ? q : null; }, 30000);
  assert(!!backAgain, 'and the permission Claude Code is still asking for is back on the floor, said again by the host, with no hook to say it');
  mark = await lastId();
  eq((await json('/api/floor/permission', { channel: CH, agent: 'free', request_id: rid, decision: 'allow' })).status, 200, 'and it can be answered from there');
  assert(!!(await replyAfter(mark, /^ALLOWED:/)), 'and the answer reaches Claude Code');

  console.log('\n  what Claude Code asks: a question');
  mark = await lastId();
  await chat('free', 'ASK');
  const form = await until(async () => { const q = await permOf(); return q?.questions?.length ? q : null; }, 10000);
  eq(form?.questions?.map((q) => q.tab_title), ['Colour', 'Day'], 'a question is a form on the desk, built from what Claude Code asked');
  const n = (q, label) => form?.questions?.[q]?.options?.find((o) => o.text === label)?.n;
  eq((await json('/api/floor/answer', { channel: CH, agent: 'free', request_id: form?.request_id, answers: [{ choose: [n(0, 'Blue')] }, { choose: [n(1, 'Friday')] }] })).status, 200, 'the operator\'s answers are taken');
  eq((await answerFor(form?.request_id))?.response, { behavior: 'allow', updatedInput: { ...{ questions: [{ question: 'Pick a colour', header: 'Colour', multiSelect: false, options: [{ label: 'Red' }, { label: 'Blue' }] }, { question: 'Pick a day', header: 'Day', multiSelect: false, options: [{ label: 'Monday' }, { label: 'Friday' }] }] }, answers: { 'Pick a colour': 'Blue', 'Pick a day': 'Friday' } } },
    'and reach Claude Code as the tool\'s own answers, question by question');
  assert(!!(await replyAfter(mark, /^ANSWERS:\{"Pick a colour":"Blue","Pick a day":"Friday"\}$/)), 'which it reads');

  // Something Claude Code asks that the floor has no way to answer (a
  // dialog it would have drawn): declined, so the turn is not held, and said.
  mark = await lastId();
  await chat('free', 'DIALOG');
  assert(!!(await replyAfter(mark, /^DIALOG:deny$/)), 'a request the floor cannot answer is declined, never left hanging');
  assert((await newRows(mark)).some((r) => r.tool_name === 'host' && /asked something the floor cannot answer yet \(request_user_dialog\)/.test(r.text ?? '')), 'and the desk says what it was');

  /* Commands: the ones Claude Code takes as a control request go as one,
   * and the desk says what was asked and what came back, as one line
   * labeled host (host/desk.js commandPlan). /compact and /clear are
   * messages, as typed in a window. */
  console.log('\n  commands');
  const hostLine = async (since, re) => until(async () => (await newRows(since)).find((r) => r.tool_name === 'host' && re.test(r.text ?? '')) ?? null, 10000);
  const controlOf = (subtype, from) => until(() => controlsSent().slice(from).find((c) => c.subtype === subtype) ?? null, 8000);
  let cmark = controlsSent().length;
  mark = await lastId();
  eq((await chat('free', '/model sonnet')).status, 200, '/model is taken');
  eq((await controlOf('set_model', cmark))?.model, 'sonnet', 'and goes as Claude Code\'s set_model request');
  assert(!!(await hostLine(mark, /^\/model sonnet — Set model to claude-sonnet-5-5\b/)), 'the desk says what was asked, in the model Claude Code named');
  assert(await until(async () => (deskOf(await floor(), 'free')?.session?.model === 'claude-sonnet-5-5' ? true : null), 5000), 'and the session\'s model is that one');
  eq(JSON.parse(readFileSync(`${HOME}/.claude/settings.json`, 'utf8')).model, 'sonnet', 'and saved as the default for new sessions, in Claude Code\'s own settings (here the fixture\'s)');
  cmark = controlsSent().length;
  mark = await lastId();
  eq((await chat('free', '/effort high')).status, 200, '/effort is taken');
  eq((await controlOf('apply_flag_settings', cmark))?.settings, { effortLevel: 'high' }, 'and goes as a settings change');
  assert(!!(await hostLine(mark, /^\/effort high — Set effort level to high\b/)), 'said on the desk');
  assert(await until(async () => (deskOf(await floor(), 'free')?.session?.effort === 'high' ? true : null), 5000), 'and the session\'s effort is that');
  cmark = controlsSent().length;
  mark = await lastId();
  eq((await chat('free', '/btw what is 6*7?')).status, 200, '/btw is taken');
  eq((await controlOf('side_question', cmark))?.question, 'what is 6*7?', 'and goes as a side question');
  const aside = await until(async () => (await newRows(mark)).find((r) => r.via === '/btw') ?? null, 10000);
  eq([aside?.role, aside?.text], ['assistant', 'ASIDE:what is 6*7?'], 'its answer is the agent\'s, labeled by the command');
  assert(!!(await hostLine(mark, /^\/btw what is 6\*7\? — answered$/)), 'and the desk says it was answered');
  // A bare /mcp reconnects the desk's tools, by the name its binding gives
  // the board's server (here `team-board`, from the repo's .mcp.json).
  cmark = controlsSent().length;
  mark = await lastId();
  eq((await chat('free', '/mcp')).status, 200, 'a bare /mcp is taken');
  eq((await controlOf('mcp_reconnect', cmark))?.serverName, 'team-board', 'and reconnects the desk\'s own server, by the name its binding gives it');
  assert(!!(await hostLine(mark, /^\/mcp — Reconnected to team-board$/)), 'said on the desk');
  // Words that begin with a path are the person's words (OR-227; read on a
  // real 2.1.358 with slash-path-probe.sh): the turn is on the floor and the
  // agent answers it. The stand-in took every "/word" for a command.
  for (const words of ['/Users/x/y.txt is empty, what wrote it?', '/nosuchcommandxyz hello']) {
    mark = await lastId();
    eq((await chat('free', words)).status, 200, `"${words.split(' ')[0]} …" is taken`);
    const got = await until(async () => { const rs = await newRows(mark); return rs.some((r) => r.role === 'assistant' && r.text === `ECHO:${words}`) ? rs : null; }, 10000);
    eq([(got ?? []).filter((r) => r.role === 'user').map((r) => r.text), (got ?? []).some((r) => r.role === 'assistant')], [[words], true], 'it is on the floor as the person\'s message, once, and the agent answered it');
  }
  mark = await lastId();
  eq((await chat('free', '/compact')).status, 200, '/compact is taken');
  assert(await until(async () => ((await newRows(mark)).some((r) => r.role === 'context' && r.tool_name === 'compact') ? true : null), 10000), 'it compacts, and the boundary Claude Code writes is a line on the desk');
  assert(await until(async () => (deskOf(await floor(), 'free')?.delivery?.said === 'Compacted' ? true : null), 5000), 'and the desk says it compacted');
  const CLEARED = '33333333-cccc-3333-4444-555555555555';
  nextFreshId(CLEARED);
  eq((await chat('free', '/clear')).status, 200, '/clear is taken');
  assert(!!(await heldBy('free', 'floor', CLEARED, 10000)), 'and the desk moves to the new conversation Claude Code names');
  {
    // With the model and effort the process runs (the /model and /effort
    // above), asked again once the new conversation is named.
    const s = await until(async () => { const x = deskOf(await floor(), 'free')?.session; return x?.session_id === CLEARED && x.model && x.effort ? x : null; }, 10000);
    eq([s?.model, s?.effort], ['claude-sonnet-5-5', 'high'], 'and the new conversation has the model and effort its Claude Code runs with, before its first reply');
  }
  // A compaction from the floor marks the desk working on the board, and
  // the end of the process's turn ends it, with no hook: the stand-in has no
  // plugin, as a machine whose plugin does not report has none.
  assert(await until(async () => (deskOf(await floor(), 'free')?.working ? null : true), 10000), 'the desk is idle again once its turn ends, said by the host from the process (no hook)');
  const backOn = await json('/api/floor/reopen', { channel: CH, agent: 'free', session_id: SESSION_ID });
  eq([backOn.status, backOn.status === 200 ? null : (await backOn.json()).error], [200, null], 'the fixture: back on the first conversation for what follows');
  assert(!!(await heldBy('free', 'floor', SESSION_ID)), 'the fixture: on it');

  // OR-219: a conversation begun on the floor had no title but its first
  // words, and 95 of costmo's 100 History rows had not even those. The host
  // asks Claude for one, once the first real words have an answer.
  console.log('\n  what a conversation is called (OR-219)');
  {
    const titleAsks = (from) => controlsSent().slice(from).filter((c) => c.subtype === 'generate_session_title');
    const keptTitles = () => { try { return JSON.parse(readFileSync(`${FIX}/titles.json`, 'utf8')).sessions ?? {}; } catch { return {}; } };
    const listed = (id) => JSON.parse(execFileSync(process.execPath, ['host/history.js'], {
      input: JSON.stringify({ op: 'recent', desks: [{ channel: CH, agent: 'free', cwd: REPO }], titles: `${FIX}/titles.json` }),
      env: { ...process.env, HOME, ORCH_HOST_CLAUDE: `${FIX}/claude` }, encoding: 'utf8',
    })).rows.find((r) => r.id === id) ?? null;
    const fresh = async (id) => { nextFreshId(id); await chat('free', '/clear'); return heldBy('free', 'floor', id, 10000); };
    const said = async (words) => { const m = await lastId(); await chat('free', words); return until(async () => (await newRows(m)).find((r) => r.role === 'assistant' && r.text === `ECHO:${words}`) ?? null, 10000); };
    writeFileSync(`${FIX}/title.flag`, '');
    const T1 = '44444444-aaaa-4444-4444-555555555555';
    assert(!!(await fresh(T1)), 'the fixture: a new conversation');
    let tmark = controlsSent().length;
    assert(!!(await said('continue')), 'the fixture: a bare "continue" is answered');
    await sleep(1500);
    eq(titleAsks(tmark).length, 0, 'a bare "continue" is not what a conversation is about: no title is asked for');
    assert(!!(await said('Plan the title rows')), 'the fixture: the first real words are answered');
    const asked = await until(() => titleAsks(tmark)[0] ?? null, 8000);
    eq([asked?.description, asked?.persist], ['Plan the title rows', true], 'once the first real words are answered, Claude is asked for a title from them, to be written into the conversation');
    assert(await until(() => (keptTitles()[T1]?.ai === 'Named: Plan the title rows' ? true : null), 8000), 'and the host keeps what it answered');
    eq([listed(T1)?.title, listed(T1)?.title_source], ['Named: Plan the title rows', 'ai'], 'History and the desk\'s list call the conversation that');
    assert(!!(await said('A second message, about something else')), 'the fixture: more real words');
    await sleep(1500);
    eq(titleAsks(tmark).length, 1, 'asked once for a conversation, whatever is said in it afterwards');

    // OR-222: a room's notice rides in front of the desk's next message, as
    // a block of its own. What the person sees of their message is their
    // words alone (site-designer's rule, board message 21996): on the floor,
    // in the title, in History's list and in a search's snippet.
    {
      const T3 = '6a6a6a6a-aaaa-4444-4444-555555555555';
      const noteRoom = (await (await json('/api/floor/meeting', { channel: CH, agents: ['free'], hold: true })).json()).room?.id;
      assert(!!noteRoom && !!(await fresh(T3)), 'the fixture: the desk in a meeting room, on a new conversation');
      tmark = controlsSent().length;
      const m3 = await lastId();
      const RW = 'Rideword plans under a room note';
      assert(!!(await said(RW)), 'the fixture: words sent to it, answered');
      const sent = stdinRecords().filter((x) => x.type === 'user' && x.text === RW).at(-1);
      eq([sent?.before?.length, /^<meeting-room>You are now in a meeting room/.test(sent?.before?.[0] ?? '')], [1, true], 'the host sends the room\'s notice in front of the words, as a block of its own');
      const after3 = await newRows(m3);
      eq([after3.filter((r) => r.role === 'user').map((r) => r.text), after3.filter((r) => /<meeting-room>/.test(r.text ?? '')).length], [[RW], 0],
        'the person\'s turn on the floor is their words alone, and no row served to a person holds the notice');
      const { default: Database } = await import('better-sqlite3');
      const db3 = new Database(DB_PATH, { readonly: true });
      const filed = db3.prepare(`SELECT role, tool_name FROM turns WHERE channel = ? AND agent = 'free' AND id > ? AND text LIKE '<meeting-room>%'`).all(CH, m3);
      db3.close();
      eq(filed.map((r) => `${r.role}/${r.tool_name}`), ['context/meeting-room'], 'the notice is filed once, as the agents-only line it always was');
      const asked3 = await until(() => titleAsks(tmark)[0] ?? null, 8000);
      eq(asked3?.description, RW, 'the title is asked from the words alone');
      assert(await until(() => (keptTitles()[T3]?.ai === `Named: ${RW}` ? true : null), 8000), 'the fixture: and kept');
      eq(listed(T3)?.title, `Named: ${RW}`, 'History calls the conversation by them');
      const found = JSON.parse(execFileSync(process.execPath, ['host/history.js'], {
        input: JSON.stringify({ op: 'search', query: 'rideword', desks: [{ channel: CH, agent: 'free', cwd: REPO }], titles: `${FIX}/titles.json` }),
        env: { ...process.env, HOME, ORCH_HOST_CLAUDE: `${FIX}/claude` }, encoding: 'utf8',
      })).rows.find((r) => r.id === T3);
      eq((found?.snippets ?? []).filter((sn) => sn.role === 'user').map((sn) => sn.text), [RW], 'and a search\'s snippet of the person\'s message is the words, with nothing of the notice');
      await json('/api/floor/meeting/end', { id: noteRoom, final: true });
      const m4 = await lastId();
      assert(!!(await said('Back on the floor now')), 'the fixture: the next message, after End meeting');
      eq([stdinRecords().filter((x) => x.type === 'user' && x.text === 'Back on the floor now').at(-1)?.before?.map((t) => /back on the floor/.test(t)), (await newRows(m4)).filter((r) => r.role === 'user').map((r) => r.text)], [[true], ['Back on the floor now']],
        'the way back rides the next message the same way');
      eq(titleAsks(tmark).length, 1, 'the fixture: no second title');
    }

    // Words left unanswered (the person pressed stop) are their own
    // conversation's: the next one was named after them, by /clear and by New
    // session, and the name written into it (core-windows, 2026-12-30).
    {
      const stopped = async (words) => {
        await chat('free', words);
        assert(await until(async () => (deskOf(await floor(), 'free')?.working ? true : null), 10000), 'the fixture: first words, being answered');
        await sleep(800);
        await json('/api/floor/interrupt', { channel: CH, agent: 'free' });
        assert(await until(async () => (deskOf(await floor(), 'free')?.working ? null : true), 10000), 'the fixture: the person presses stop');
      };
      const askedFrom = async () => (await until(() => titleAsks(tmark)[0] ?? null, 8000))?.description;
      const TA = '7b7b7b7b-aaaa-4444-4444-555555555555', TB = '7c7c7c7c-aaaa-4444-4444-555555555555';
      assert(!!(await fresh(TA)), 'the fixture: a new conversation');
      tmark = controlsSent().length;
      await stopped('SLOW 20000');
      assert(!!(await fresh(TB)) && !!(await said('Quite another subject')), 'the fixture: /clear, and words in the new conversation, answered');
      eq(await askedFrom(), 'Quite another subject', 'after a stop and /clear, a conversation is named from its own words, not from the one before it');
      assert(await until(() => (listed(TB)?.title === 'Named: Quite another subject' ? true : null), 8000), 'and History calls it that');
      const TC = '7d7d7d7d-aaaa-4444-4444-555555555555', TD = '7e7e7e7e-aaaa-4444-4444-555555555555';
      assert(!!(await fresh(TC)), 'the fixture: a new conversation');
      tmark = controlsSent().length;
      await stopped('SLOW 21000');
      nextFreshId(TD);
      await json('/api/floor/desks/new', { channel: CH, agents: ['free'] });
      assert(!!(await heldBy('free', 'floor', TD, 15000)) && !!(await said('A third subject')), 'the fixture: New session, and words in it, answered');
      eq(await askedFrom(), 'A third subject', 'and the same after New session');
      const TE = '7f7f7f7f-aaaa-4444-4444-555555555555';
      assert(!!(await fresh(TE)), 'the fixture: a new conversation');
      tmark = controlsSent().length;
      await stopped('SLOW 22000');
      assert(!!(await said('Go on with it differently')), 'the fixture: more words in the same one, answered');
      eq(await askedFrom(), 'SLOW 22000', 'in the same conversation the first words are still what names it');
      // The turn's end read together with the message's echo: the words were
      // kept only after it, and the title waited for the next answer.
      const TF = '7a7a7a7a-aaaa-4444-4444-555555555555';
      assert(!!(await fresh(TF)), 'the fixture: a new conversation');
      tmark = controlsSent().length;
      writeFileSync(`${FIX}/one-write.flag`, '');
      assert(!!(await said('Answered in one go')), 'the fixture: words answered in one write');
      eq(await askedFrom(), 'Answered in one go', 'an answer that comes with the message\'s own echo still names the conversation');
      rmSync(`${FIX}/one-write.flag`, { force: true });
    }

    // A conversation the person named: the name can sit anywhere in the file.
    const T2 = '55555555-aaaa-4444-4444-555555555555';
    assert(!!(await fresh(T2)), 'the fixture: another new conversation');
    assert(!!(await said('continue')), 'the fixture: begun, with no real words yet');
    const pad = (n) => JSON.stringify({ type: 'user', uuid: `pad-${n}`, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'pad', content: 'p'.repeat(n) }] } });
    appendFileSync(transcriptOf(REPO, T2), `${pad(100_000)}\n${JSON.stringify({ type: 'custom-title', customTitle: 'Named by hand', sessionId: T2 })}\n${pad(400_000)}\n`);
    tmark = controlsSent().length;
    assert(!!(await said('Real words in a named conversation')), 'the fixture: real words in it');
    await sleep(1500);
    eq([titleAsks(tmark).length, listed(T2)?.title, listed(T2)?.title_source], [0, 'Named by hand', 'custom'], 'a conversation the person named is not asked about, and keeps its name: found past what the list\'s two reads cover');

    // A Claude Code that refuses the request (an older one): nothing is said.
    const T3 = '66666666-aaaa-4444-4444-555555555555';
    writeFileSync(`${FIX}/title-refuse.flag`, '');
    assert(!!(await fresh(T3)), 'the fixture: a third new conversation');
    tmark = controlsSent().length;
    const before = await lastId();
    assert(!!(await said('Words a title is refused for')), 'the fixture: real words, answered');
    assert(!!(await until(() => titleAsks(tmark)[0] ?? null, 8000)), 'the fixture: the title was asked for, and refused');
    assert(!!(await said('And a second message')), 'the fixture: the desk goes on');
    await sleep(1500);
    const after = (await newRows(before)).filter((r) => r.role === 'error' || (r.tool_name === 'host' && /title|unsupported/i.test(r.text ?? '')));
    const desk = deskOf(await floor(), 'free');
    eq([after.map((r) => r.text), desk?.error ?? null, titleAsks(tmark).length, listed(T3)?.title, listed(T3)?.title_source], [[], null, 1, 'Words a title is refused for', 'prompt'],
      'a refusal shows nothing on the desk, is not asked again, and leaves the conversation called by its first real words');
    rmSync(`${FIX}/title.flag`, { force: true });
    rmSync(`${FIX}/title-refuse.flag`, { force: true });
    const home = await json('/api/floor/reopen', { channel: CH, agent: 'free', session_id: SESSION_ID });
    eq(home.status, 200, 'the fixture: back on the first conversation for what follows');
    assert(!!(await heldBy('free', 'floor', SESSION_ID)), 'the fixture: on it');
  }

  // And by itself: a desk whose agent had a session on this board, and has
  // none now (as after the desktop app restarts its board), is reconnected
  // by its host when the board asks. The stand-in never connects, so the
  // suite connects as the desk and then drops the session, which is what a
  // board restart does to it.
  console.log('\n  a reconnect the board asks for');
  const mh = { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'X-Channel': CH, 'X-Agent': 'free', 'x-orchestratinator-key': KEY };
  const init = await fetch(`${HOST}/mcp`, { method: 'POST', headers: mh, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'host-test', version: '0' } } }) });
  await init.text();
  cmark = controlsSent().length;
  mark = await lastId();
  await fetch(`${HOST}/mcp`, { method: 'DELETE', headers: { ...mh, 'mcp-session-id': init.headers.get('mcp-session-id') } }).then((x) => x.text());
  eq((await until(() => controlsSent().slice(cmark).find((c) => c.subtype === 'mcp_reconnect') ?? null, 45000))?.serverName, 'team-board',
    'with nothing typed by anybody, the desk\'s Claude Code is asked to reconnect its own server');
  assert(!!(await hostLine(mark, /^the desk's tools had lost the board, so the host reconnected them to team-board$/)), 'and the desk says why the host did it');

  // A stop: SLOW runs a tool first, so the board sees the desk working and
  // lights its stop sign; the stop is Claude Code's own interrupt request.
  console.log('\n  a stop');
  mark = await lastId();
  await chat('free', 'SLOW 20000');
  assert(await until(async () => (deskOf(await floor(), 'free')?.stop?.ok ? true : null), 10000), 'a desk running a tool can be stopped');
  const busyReopen = await json('/api/floor/reopen', { channel: CH, agent: 'free', session_id: SESSION_ID });
  eq([busyReopen.status, (await busyReopen.json()).code], [409, 'working'], 'and the board refuses to reopen it mid-turn');
  cmark = controlsSent().length;
  eq((await json('/api/floor/interrupt', { channel: CH, agent: 'free' })).status, 200, 'the stop is taken');
  assert(!!(await controlOf('interrupt', cmark)), 'and goes as Claude Code\'s interrupt request');
  assert(!!(await replyAfter(mark, /^INTERRUPTED$/)), 'and the turn ends, interrupted, long before its twenty seconds');
  assert(await until(async () => (deskOf(await floor(), 'free')?.working ? null : true), 5000), 'the desk is no longer working');

  // A turn that runs no tool: the board still sees it, because the host says
  // each turn's start and end from the process itself (no hook needed), so
  // the reopen is refused before it reaches the host. The host's own refusal
  // stays for a reopen that crosses the turn's start (test:seats has it).
  mark = await lastId();
  await chat('free', 'QUIET 3000');
  await until(() => (stdinRecords().some((r) => r.text === 'QUIET 3000' && r.type === 'user') ? true : null));
  assert(await until(async () => (deskOf(await floor(), 'free')?.working ? true : null), 5000), 'a turn that runs no tool reads as working on the board, said by the host from the process');
  const quietReopen = await json('/api/floor/reopen', { channel: CH, agent: 'free', session_id: null });
  eq([quietReopen.status, (await quietReopen.json()).code], [409, 'working'], 'so a reopen during it is refused by the board');
  assert(!!(await replyAfter(mark, /^QUIET-DONE$/)), 'the turn it would have cut off finishes');
  eq(deskOf(await floor(), 'free')?.hosted?.session_id, SESSION_ID, 'on the conversation it was on');

  /* Issue #31: a file attached on the floor. The board stages it, the host
   * fetches it to its own disk, outside every repo, and puts its path in the
   * message. What Claude Code is sent is read off the stand-in's stdin log;
   * what is on the disk is read off the disk. */
  console.log('\n  a message with files attached');
  const stage = (bytes, name, type = 'application/octet-stream') =>
    fetch(`${HOST}/api/floor/upload?name=${encodeURIComponent(name)}&type=${encodeURIComponent(type)}`, { method: 'POST', headers: { 'content-type': type }, body: bytes })
      .then((r) => r.json());
  const shotBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 9, 8, 7, 6]);
  const shotUp = await stage(shotBytes, 'shot one.png', 'image/png');
  const logUp = await stage(Buffer.from('line 1\nline 2\n'), 'build.log', 'text/plain');
  const withFiles = await json('/api/floor/chat', { channel: CH, agent: 'free', text: 'what broke here?', files: [shotUp.id, logUp.id] });
  eq(withFiles.status, 200, 'a message with two files is accepted');
  const shotPath = `${FIX}/uploads/${shotUp.id}/shot one.png`;
  const logPath = `${FIX}/uploads/${logUp.id}/build.log`;
  const typed = await until(() => stdinRecords().find((r) => r.type === 'user' && r.text.includes(logPath))?.text ?? null, 15000);
  eq(typed, `what broke here?\n\n${ATTACHED_HEADER}\n- ${shotPath}\n- ${logPath}`,
    'Claude Code is sent one message: the words, then the list, one path a line, in the order attached');
  eq([existsSync(shotPath) && [...readFileSync(shotPath)], existsSync(logPath) && readFileSync(logPath, 'utf8')], [[...shotBytes], 'line 1\nline 2\n'],
    'and each file is on the host\'s disk under its own name, byte for byte');
  assert(!shotPath.startsWith(REPO) && !existsSync(`${REPO}/shot one.png`), 'outside the desk\'s folder: nothing lands in the repo');
  const before31 = stdinRecords().length;
  const alone = await json('/api/floor/chat', { channel: CH, agent: 'free', files: [shotUp.id] });
  eq(alone.status, 200, 'files alone are a message');
  const aloneSent = await until(() => stdinRecords().slice(before31).find((r) => r.type === 'user' && r.text.includes(shotPath))?.text ?? null, 15000);
  eq(aloneSent, `${ATTACHED_HEADER}\n- ${shotPath}`, 'and it is the list alone, opening on its header');
  // A file the host cannot write: its folder is taken by a plain file, so
  // the fetch fails before a byte is written. Nothing of the message is sent.
  const blocked = await stage(Buffer.from('x'), 'blocked.txt', 'text/plain');
  writeFileSync(`${FIX}/uploads/${blocked.id}`, 'in the way');
  const before31b = stdinRecords().length;
  const failing = await json('/api/floor/chat', { channel: CH, agent: 'free', text: 'about the blocked one', files: [blocked.id] });
  eq(failing.status, 200, 'the board takes a message whose file the host will fail to write');
  const failRows = await until(async () => {
    const rows = (await turns('free')).rows ?? [];
    return rows.some((r) => r.role === 'error' && /blocked\.txt.*; nothing was typed$/.test(r.text ?? '')) ? rows : null;
  }, 15000);
  const failText = failRows?.filter((r) => r.role === 'error').at(-1)?.text ?? '';
  assert(!!failRows, `the desk is told why, then that nothing was sent, in an error turn — ${failText}`);
  // Not "not sent — …": a meeting room puts "not delivered — " before a
  // desk's error, and the two read as one stutter (QA, PR #58 Info 6).
  assert(!/^not (sent|delivered)\b/.test(failText), 'in words that read whole under a meeting room\'s own "not delivered — "');
  // An absence has nothing to wait on, and after a fixed 500 ms words that
  // went in later passed (QA's audit of 2026-11-17, finding 8). The host
  // takes a desk's work in order, so a message is sent behind the blocked
  // one and the log is read once Claude Code has that one and has answered.
  const afterBlocked = await lastId();
  await chat('free', 'after the blocked one');
  const behindBlocked = await until(() => (stdinRecords().slice(before31b).some((r) => r.type === 'user' && r.text === 'after the blocked one') ? true : null), 15000);
  assert(!!behindBlocked && !!(await replyAfter(afterBlocked, /^ECHO:after the blocked one$/)), 'the fixture: a message sent behind it reaches Claude Code and is answered');
  assert(!stdinRecords().slice(before31b).some((r) => (r.text ?? '').includes('about the blocked one')), 'and none of its words reach Claude Code');
  console.log('\nreading the conversation back');
  // What Claude Code writes is what the floor shows — including a turn nobody
  // on the floor typed, which is the case that used to need a whole driver.
  appendTurn({ type: 'user', uuid: 'u-1', timestamp: new Date().toISOString(), message: { content: 'typed in the terminal' } });
  appendTurn({ type: 'assistant', uuid: 'a-1', message: { content: [{ type: 'text', text: 'answered in the terminal' }] } });
  const got = await until(async () => {
    const rows = (await turns('free')).rows ?? [];
    return rows.some((r) => r.text === 'answered in the terminal') ? rows : null;
  });
  assert(!!got, 'a turn typed in the window appears on the floor with no hook reporting it');
  assert((got ?? []).some((r) => r.text === 'typed in the terminal'), 'both sides of it');

  appendTurn({ type: 'assistant', uuid: 'a-2', message: { content: [{ type: 'tool_use', name: 'Bash', input: { command: 'npm test' } }] } });
  const tool = await until(async () => ((await turns('free')).rows ?? []).find((r) => r.role === 'tool' && r.text === 'Bash: npm test'));
  eq(tool?.text, 'Bash: npm test', 'a tool call becomes its one-line row');

  // What the agent thought before the call is a row too, under its own role —
  // the operator read one in the window and found nothing on the floor.
  appendTurn({ type: 'assistant', uuid: 'a-2t', message: { content: [{ type: 'thinking', thinking: 'run the suite before touching anything else', signature: 's' }] } });
  const thought = await until(async () => ((await turns('free')).rows ?? []).find((r) => r.role === 'thinking'));
  eq(thought?.text, 'run the suite before touching anything else', "the agent's thinking reaches the floor as its own kind of row");
  eq(deskOf(await floor(), 'free')?.last_message?.text, 'run the suite before touching anything else', 'and the thought bubble picks it up');

  /* What a compaction leaves behind, what a long paste is wrapped in, and the
   * record an API error is written as — each used to be filed as somebody
   * speaking (issues #10 and #15, measured 2.1.300). */
  appendTurn({ type: 'user', uuid: 'cs-1', isCompactSummary: true, isVisibleInTranscriptOnly: true, timestamp: new Date().toISOString(), message: { role: 'user', content: 'This session is being continued from a previous conversation that ran out of context. Summary: …' } });
  appendTurn({ type: 'system', subtype: 'compact_boundary', uuid: 'cb-1', timestamp: new Date().toISOString(), content: 'Conversation compacted', level: 'info', compactMetadata: { trigger: 'auto', preTokens: 71299, postTokens: 12473, durationMs: 16124 } });
  appendTurn({ type: 'user', uuid: 'pc-1', timestamp: new Date().toISOString(), message: { role: 'user', content: '<pasted_content id="4a60">\nfour lines of mine\nthat the window wrapped\n</pasted_content id="4a60">' } });
  appendTurn({ type: 'assistant', uuid: 'ae-1', isApiErrorMessage: true, timestamp: new Date().toISOString(), message: { role: 'assistant', model: '<synthetic>', content: [{ type: 'text', text: 'Autocompact is thrashing: the context refilled to the limit' }] } });
  appendTurn({ type: 'assistant', uuid: 'am-1', timestamp: new Date().toISOString(), message: { role: 'assistant', model: 'claude-test-9', content: [{ type: 'text', text: 'and the model that said this is new' }] } });
  const filed = await until(async () => {
    const rows = (await turns('free')).rows ?? [];
    return rows.some((r) => r.text === 'and the model that said this is new') ? rows : null;
  });
  const summaryRow = (filed ?? []).find((r) => (r.text ?? '').startsWith('This session is being continued'));
  eq([summaryRow?.role, summaryRow?.tool_name], ['context', 'compact-summary'], 'the compaction summary is a system record labeled as one, not "you:"');
  eq((filed ?? []).find((r) => r.tool_name === 'compact' && (r.text ?? '').includes('(auto)'))?.text, 'Conversation compacted (auto): 71,299 → 12,473 tokens in 16.1 s', 'the boundary is a line in the compaction\'s own terms');
  eq((filed ?? []).find((r) => r.text === 'four lines of mine\nthat the window wrapped')?.role, 'user', 'a wrapped paste is the operator\'s words with the wrapper gone');
  assert(!(filed ?? []).some((r) => (r.text ?? '').includes('<pasted_content')), 'and the tags are nowhere');
  const apiErr = (filed ?? []).find((r) => r.text === 'Autocompact is thrashing: the context refilled to the limit');
  eq(apiErr?.role, 'error', 'the record an API error is written as is an error turn, not the agent speaking');
  // A usage limit's record says when it resets, and the desk's relay hands
  // that to the board with the error (0.20.0, Autopilot waits for it).
  const resetS = Math.floor(Date.now() / 1000) + 3 * 3600;
  appendTurn({ type: 'assistant', uuid: 'ae-2', isApiErrorMessage: true, error: 'rate_limit', apiError: 'usage_limit_reached', timestamp: new Date().toISOString(), message: { role: 'assistant', model: '<synthetic>', content: [{ type: 'text', text: 'You\'ve hit your 5-hour limit · resets 7:10pm (America/Los_Angeles)' }] }, quotaLimits: { status: 'rejected', resetsAt: resetS, rateLimitType: 'five_hour' } });
  const limited = await until(async () => { const se = deskOf(await floor(), 'free')?.session; return se?.limit_resets_at ? se : null; });
  eq([limited?.awaiting_kind, limited?.awaiting_code, limited?.limit_resets_at], ['error', 'api_error', new Date(resetS * 1000).toISOString()], 'a usage limit read off the transcript stands as the desk\'s error with when it resets');
  appendTurn({ type: 'assistant', uuid: 'am-2', timestamp: new Date(Date.now() + 5).toISOString(), message: { role: 'assistant', model: 'claude-test-9', content: [{ type: 'text', text: 'carrying on after the limit' }] } });
  assert(await until(async () => { const se = deskOf(await floor(), 'free')?.session; return se && !se.awaiting_kind && !se.limit_resets_at; }), 'and the agent\'s next words end both');
  eq(deskOf(await floor(), 'free')?.session?.model, 'claude-test-9', 'and the model that wrote the latest reply is the session\'s model on the floor');

  appendTurn({ type: 'assistant', uuid: 'a-3', isSidechain: true, message: { content: [{ type: 'text', text: 'subagent chatter' }] } });
  // An absence has nothing to wait on, and after a fixed 600 ms a line filed
  // later passed (QA's audit of 2026-11-17, finding 8). The transcript is
  // read in order, so the agent says something after the chatter and the
  // floor is read once that is filed: the host is past the chatter by then.
  appendTurn({ type: 'assistant', uuid: 'a-3b', timestamp: new Date().toISOString(), message: { content: [{ type: 'text', text: 'said after the subagent chatter' }] } });
  const pastChatter = await until(async () => {
    const rows = (await turns('free')).rows ?? [];
    return rows.some((r) => r.text === 'said after the subagent chatter') ? rows : null;
  });
  assert(!!pastChatter, 'the fixture: what the agent says after it is filed');
  assert(!(pastChatter ?? (await turns('free')).rows ?? []).some((r) => r.text === 'subagent chatter'),
    "a subagent's own conversation stays inside the tool call that owns it");

  /* A subagent's own file, though, is read — labeled. Claude Code writes each
   * Agent call's conversation to <session dir>/subagents/agent-<id>.jsonl, and
   * before this the floor showed the Agent line and then nothing until the
   * report, while the editor showed every step in between (2026-09-03). */
  const subDir = `${HOME}/.claude/projects/${slug()}/${SESSION_ID}/subagents`;
  mkdirSync(subDir, { recursive: true });
  writeFileSync(`${subDir}/agent-sub1.meta.json`, JSON.stringify({ agentType: 'claude-code-guide', description: 'Docs lookup', toolUseId: 'toolu_x', spawnDepth: 1 }));
  writeFileSync(`${subDir}/agent-sub1.jsonl`, [
    JSON.stringify({ type: 'user', uuid: 'su-1', isSidechain: true, agentId: 'sub1', timestamp: new Date().toISOString(), message: { content: 'find the docs' } }),
    JSON.stringify({ type: 'assistant', uuid: 'sa-1', isSidechain: true, agentId: 'sub1', timestamp: new Date().toISOString(), message: { content: [{ type: 'text', text: "I'll search the official docs" }] } }),
    JSON.stringify({ type: 'assistant', uuid: 'sa-2', isSidechain: true, agentId: 'sub1', timestamp: new Date().toISOString(), message: { content: [{ type: 'tool_use', name: 'WebFetch', input: { url: 'https://docs.example.test/hooks' } }] } }),
    '',
  ].join('\n'));
  const viaRows = await until(async () => {
    const rows = (await turns('free')).rows ?? [];
    return rows.some((r) => r.text === "I'll search the official docs") ? rows : null;
  });
  assert(!!viaRows, "a subagent's words appear on the floor, read from its own file");
  eq(viaRows?.find((r) => r.text === "I'll search the official docs")?.via, 'Docs lookup', 'labeled with the description the caller gave it');
  eq(viaRows?.find((r) => r.text === 'WebFetch: https://docs.example.test/hooks')?.via, 'Docs lookup', 'and so is each of its tool calls');
  assert(!(viaRows ?? []).some((r) => r.text === 'find the docs'), 'its brief is not filed as anyone speaking');

  /* Merged by the clock, not by which file was read first — and not by string
   * order either. The session's own transcript is read before the subagents'
   * each tick, so a subagent line stamped earlier than a main-thread line
   * written in the same tick must still land first.
   *
   * The two stamps deliberately differ in *precision*, which is the whole of
   * what separates a clock comparison from `localeCompare`. The first version
   * of this case put them five seconds apart at the same precision, where
   * string order and clock order agree — so it pinned the sort's existence
   * (M7 red) while saying nothing about the guard, and restoring
   * `localeCompare` left it green (QA, PR #3 re-review, 2026-09-03). Here the
   * subagent's second-precision `…:00Z` sorts *after* the main thread's
   * `…:00.500Z` as a string, because `.` is below `Z`, and before it by the
   * clock. Only a real time comparison gets this right.
   */
  const base = new Date();
  base.setMilliseconds(0);
  const subAt = base.toISOString().replace(/\.\d{3}Z$/, 'Z');    // second precision, earlier
  const mainAt = new Date(base.getTime() + 500).toISOString();    // millisecond precision, later
  appendTurn({ type: 'assistant', uuid: 'a-order-main', timestamp: mainAt, message: { content: [{ type: 'text', text: 'ORDER-MAIN said later' }] } });
  appendFileSync(`${subDir}/agent-sub1.jsonl`, `${JSON.stringify({ type: 'assistant', uuid: 'sa-order', isSidechain: true, agentId: 'sub1', timestamp: subAt, message: { content: [{ type: 'text', text: 'ORDER-SUB thought earlier' }] } })}\n`);
  const ordered = await until(async () => {
    const rows = (await turns('free')).rows ?? [];
    return rows.some((r) => r.text === 'ORDER-MAIN said later') && rows.some((r) => r.text === 'ORDER-SUB thought earlier') ? rows : null;
  });
  const idOf = (text) => ordered?.find((r) => r.text === text)?.id ?? -1;
  assert(idOf('ORDER-SUB thought earlier') < idOf('ORDER-MAIN said later'),
    'a subagent line stamped earlier is filed first even though its stamp sorts later as a string — merged by the clock, not by file order or string order');

  /* And its hand-back is not the person speaking (2026-12-29, desktop-dev's
   * walk on 2.1.358: "YOU <agent-message from=…> [Subagent hand-back] …" in
   * the person's own bubble). Claude Code queues the report for the caller
   * with isMeta on the attachment; the report is the subagent's row above. */
  appendTurn({ type: 'attachment', uuid: 'hb-1', isSidechain: false, isMeta: true, timestamp: new Date().toISOString(),
    attachment: { type: 'queued_command', isMeta: true, commandMode: 'prompt', prompt: '<agent-message from="sub1">\n[Subagent hand-back] The text below is the final report of a subagent this session delegated to. The report follows:\n  HANDBACK-REPORT done.\n</agent-message>',
      origin: { kind: 'peer', from: 'sub1', senderTaskId: 'sub1', handback: true, handbackReportText: 'HANDBACK-REPORT done.' } } });
  appendFileSync(`${subDir}/agent-sub1.jsonl`, `${JSON.stringify({ type: 'assistant', uuid: 'sa-back', isSidechain: true, agentId: 'sub1', timestamp: new Date().toISOString(), message: { content: [{ type: 'tool_use', id: 'toolu_hb', name: 'SubagentHandback', input: { message: 'HANDBACK-REPORT done.' } }] } })}\n`);
  appendTurn({ type: 'assistant', uuid: 'hb-2', timestamp: new Date().toISOString(), message: { content: [{ type: 'text', text: 'HANDBACK-AFTER read the report' }] } });
  const afterBack = await until(async () => {
    const rows = (await turns('free')).rows ?? [];
    return rows.some((r) => r.text === 'HANDBACK-AFTER read the report') && rows.some((r) => String(r.text ?? r.tool_name ?? '').includes('Handback') || r.text === 'HANDBACK-REPORT done.') ? rows : null;
  });
  assert(!!afterBack, 'the caller carries on after a subagent hands back');
  eq((afterBack ?? []).filter((r) => String(r.text ?? '').includes('HANDBACK-REPORT')).map((r) => `${r.role}:${r.via}:${r.text}`), ['assistant:Docs lookup:HANDBACK-REPORT done.'],
    "a subagent's report is on the floor once, as the subagent's own words: no row of the person's, and no tool row in its place");
  assert(!(afterBack ?? []).some((r) => /SubagentHandback/.test(`${r.text ?? ''}${r.tool_name ?? ''}`)), 'and the call that carried it is not a row beside it');

  /* 0.19.8 P4: a pick the host refuses (another app holds the picked
   * conversation) puts the desk back where it was, its subagents' places
   * too. Kept to the conversation and its offset, the subagents' files were
   * read again from the start, and their old turns filed a second time. */
  {
    const PICKED = 'pppppppp-4444-4444-4444-444444444444';
    writeFileSync(transcriptOf(REPO, PICKED), `${JSON.stringify({ type: 'user', uuid: 'p-u1', timestamp: '2026-09-09T07:00:00Z', message: { content: 'held elsewhere' } })}\n`);
    const holder = spawn('sleep', ['120'], { stdio: 'ignore' });
    // Listed in another folder: the start refuses by the conversation's id
    // wherever its holder runs, and a holder in the desk's own folder is one
    // the stopped desk rightly follows (watch), which is not what is measured.
    rosterEntry(holder.pid, `${FIX}/elsewhere`, PICKED, 'an editor');
    const at = await lastId();
    eq((await json('/api/floor/reopen', { channel: CH, agent: 'free', session_id: PICKED })).status, 200, 'the fixture: a pick of a conversation another app holds reaches the host');
    const refusedPick = await until(async () => (await newRows(at)).find((r) => r.role === 'error') ?? null, 20000);
    assert(!!refusedPick, 'the fixture: the host refuses it on the desk', refusedPick?.text);
    holder.kill();
    dropRosterEntry(holder.pid);
    // The pick had ended the desk's Claude Code; the next message resumes
    // its own conversation from where the desk was put back to.
    eq((await chat('free', 'after the refused pick')).status, 200, 'the fixture: a message for the desk is taken');
    assert(!!(await heldBy('free', 'floor', SESSION_ID, 20000)), 'the fixture: which resumes its own conversation, held by the floor');
    appendFileSync(`${subDir}/agent-sub1.jsonl`, `${JSON.stringify({ type: 'assistant', uuid: 'sa-after', isSidechain: true, agentId: 'sub1', timestamp: new Date().toISOString(), message: { content: [{ type: 'text', text: 'SUB-AFTER-REFUSAL' }] } })}\n`);
    const after = await until(async () => {
      const rows = (await turns('free')).rows ?? [];
      return rows.some((r) => r.text === 'SUB-AFTER-REFUSAL') ? rows : null;
    }, 20000);
    eq([after?.filter((r) => r.text === "I'll search the official docs").length, after?.filter((r) => r.text === 'SUB-AFTER-REFUSAL').length], [1, 1],
      'after a refused pick a subagent\'s new line is filed once and its old ones are not filed again');
  }

  console.log('\nwhen the desk\'s Claude Code ends');
  // Ended from outside, as a person quitting it would. The desk remembers its
  // conversation, and the next message from the floor resumes it rather than
  // starting a new one: the history on screen stays, and the reply lands in it.
  assert(!!(await quitByHand()), 'a desk whose Claude Code was quit is held by nobody');
  let argvAt = argvLog().length;
  eq((await chat('free', 'still there?')).status, 200, 'and the floor still takes a message for it');
  assert(!!(await heldBy('free', 'floor', SESSION_ID)), 'which starts its Claude Code again');
  // The launch is waited for, not read at once: "held by the floor" can be
  // reported before the stand-in has written its line (QA, msg 4113).
  const resumedArgv = await until(() => { const l = launches(argvAt); return l.length ? l : null; }, 8000) ?? [];
  eq(resumedArgv.map((l) => l.split(' ').slice(-2).join(' ')), [`--resume ${SESSION_ID}`], 'resuming the same conversation rather than starting a new one');
  assert(await until(async () => ((await turnRows()).some((r) => r.text === 'ECHO:still there?') ? true : null), 10000), 'and the message is delivered there');

  // Ended on its own, mid-turn: said on the desk, and the next message starts it again.
  mark = await lastId();
  eq((await chat('free', 'DIE')).status, 200, 'a message the desk\'s Claude Code takes and then dies on');
  const exited = await until(async () => (await newRows(mark)).find((r) => /Claude Code ended/.test(r.text ?? '')) ?? null, 10000);
  assert(/^the desk's Claude Code ended \(code 3\).*The next message starts it again\.$/.test(exited?.text ?? ''), `is said on the desk, with how it ended — ${exited?.text}`);
  // Not an error (costmo, 2026-12-01): a quiet line, and no state to clear.
  eq([exited?.role, exited?.tool_name, exited?.code], ['context', 'host', 'agent_exited'], 'as a quiet line labelled host with the code agent_exited, not an error turn');
  {
    const fx = await json('/api/floor').then((r) => r.json());
    const dx = fx.channels.flatMap((c) => c.desks).find((d) => d.agent === 'free');
    eq([dx?.session?.awaiting_kind ?? null, fx.queue.some((q) => q.agent === 'free')], [null, false], 'and the desk is not in an error state, nor in the needs-you queue');
  }
  assert(!!(await heldBy('free', null, undefined, 5000)), 'and the floor no longer holds the desk');
  argvAt = argvLog().length;
  mark = await lastId();
  eq((await chat('free', 'after the end')).status, 200, 'the next message is taken');
  assert(await until(async () => ((await newRows(mark)).some((r) => r.text === 'ECHO:after the end') ? true : null), 10000), 'and starts it again, on the same conversation, and is answered');
  // Counted here, before the crash-loop rows below start it four more times
  // (read at the end of them, it read 4: the rows' own starts).
  eq((await launchedSince(argvAt)).length, 1, 'one Claude Code started for it');

  // 0.19.3 (QA's 0.18.6 review): a message that meets its Claude Code on its
  // way out. It was running when the message came, so the message went into
  // it and was lost with it, and the floor said "not delivered" for a desk
  // the next message would have started.
  {
    writeFileSync(join(FIX, 'lose-next.flag'), '1');
    argvAt = argvLog().length;
    mark = await lastId();
    eq((await chat('free', 'lost then found')).status, 200, 'a message that its Claude Code ends before taking is taken by the floor');
    assert(await until(async () => ((await newRows(mark)).some((r) => r.text === 'ECHO:lost then found') ? true : null), 15000), 'and answered: the host started it again on the same conversation and sent the message once more (0.19.3)');
    const rows = await newRows(mark);
    eq([rows.filter((r) => /not delivered/.test(r.text ?? '')).length, rows.filter((r) => r.text === 'ECHO:lost then found').length], [0, 1], 'with no "not delivered", and answered once');
    const relaunched = await launchedSince(argvAt);
    eq(relaunched.map((l) => l.split(' ').slice(-2).join(' ')), [`--resume ${SESSION_ID}`], 'one Claude Code started for it, resuming the same conversation');
    eq(received().split('\n').filter((t) => t === 'lost then found').length, 2, 'the words went to the one that ended and to the new one: the first never took them');
  }
  // And only once: a Claude Code that ends on every message is said as before.
  {
    writeFileSync(join(FIX, 'lose-all.flag'), '1');
    argvAt = argvLog().length;
    mark = await lastId();
    await chat('free', 'lost for good');
    const failed = await until(async () => (await newRows(mark)).find((r) => /not delivered/.test(r.text ?? '')) ?? null, 15000);
    assert(!!failed, `a message lost twice is said as not delivered — ${failed?.text}`);
    eq((await launchedSince(argvAt)).length, 1, 'after one start again, never more (0.19.3)');
    rmSync(join(FIX, 'lose-all.flag'), { force: true });
    // A turn that finishes ends the quick-end count, so the crash-loop rows
    // below start from nothing.
    mark = await lastId();
    await chat('free', 'after the losses');
    assert(await until(async () => ((await newRows(mark)).some((r) => r.text === 'ECHO:after the losses') ? true : null), 15000), 'and the next message, with nothing lost, is answered');
  }

  // Code 0 on every system. Windows has no SIGTERM: a process ended from
  // outside gives code 1 there, and the quit was itself the first quick end.
  // Its row is waited for: filed late, the L4 rows read it as their own BYE.
  const endsClean = async () => {
    const at = await lastId();
    await chat('free', 'BYE');
    await until(async () => ((await newRows(at)).some((r) => r.text === 'BYE') ? true : null), 10000);
  };
  // A Claude Code that ends within seconds of every start (QA's 0.17.1 owed
  // item, 0.17.6): the first end is the quiet line; the second in a row
  // stands as an error, because the next message does not start it again.
  {
    await quitByHand(REPO, 'free', CH, endsClean);
    writeFileSync(join(FIX, 'die-at-start.flag'), '1');
    mark = await lastId();
    argvAt = argvLog().length;
    await chat('free', 'first try');
    const first = await until(async () => (await newRows(mark)).find((r) => /Claude Code ended/.test(r.text ?? '')) ?? null, 10000);
    eq([first?.role, first?.code], ['context', 'agent_exited'], 'a first quick end is the quiet line');
    mark = await lastId();
    await chat('free', 'second try');
    const loop = await until(async () => (await newRows(mark)).find((r) => r.code === 'agent_crashloop') ?? null, 10000);
    await sleep(1500);
    eq([(await launchedSince(argvAt)).length, (await newRows(mark)).filter((r) => r.code === 'agent_crashloop').length], [2, 1],
      'each message started it once, and the loop is said once: a Claude Code the message itself started is not started again for it (0.19.3)');
    assert(/ended within seconds of starting, 2 times in a row \(code 1\): stand-in: cannot start/.test(loop?.text ?? ''), `the second in a row says so, with Claude Code's last words — ${loop?.text}`);
    const fx = await json('/api/floor').then((r) => r.json());
    const dx = fx.channels.flatMap((c) => c.desks).find((d) => d.agent === 'free');
    eq([loop?.role, dx?.session?.awaiting_kind ?? null, dx?.session?.awaiting_code ?? null], ['error', 'error', 'agent_crashloop'], 'and it stands on the desk as an error with its code');
    rmSync(join(FIX, 'die-at-start.flag'), { force: true });
    mark = await lastId();
    await chat('free', 'after the loop');
    assert(await until(async () => ((await newRows(mark)).some((r) => r.text === 'ECHO:after the loop') ? true : null), 10000), 'once Claude Code starts again, the next message is answered');
    const fy = await json('/api/floor').then((r) => r.json());
    eq(fy.channels.flatMap((c) => c.desks).find((d) => d.agent === 'free')?.session?.awaiting_kind ?? null, null, 'and the turn starting ends the error');
    mark = await lastId();
    for (const p of procsIn(REPO)) process.kill(p.pid, 'SIGKILL');
    const later = await until(async () => (await newRows(mark)).find((r) => r.code === 'agent_exited' || r.code === 'agent_crashloop') ?? null, 10000);
    eq([later?.role, later?.code], ['context', 'agent_exited'], 'a finished turn ends the count: a quick end right after it is a first one again');
    await chat('free', 'and once more');
    assert(await until(async () => ((await newRows(mark)).some((r) => r.text === 'ECHO:and once more') ? true : null), 10000), 'and the next message is answered after it');
  }
  // QA's L4 on #79: an end on purpose (a /exit, code 0) between two quick
  // ends is not a crash, so the two are not "in a row".
  {
    await quitByHand(REPO, 'free', CH, endsClean);
    writeFileSync(join(FIX, 'die-at-start.flag'), '1');
    mark = await lastId();
    await chat('free', 'a quick end');
    const first = await until(async () => (await newRows(mark)).find((r) => r.code === 'agent_exited') ?? null, 10000);
    rmSync(join(FIX, 'die-at-start.flag'), { force: true });
    await chat('free', 'BYE');
    const bye = await until(async () => ((await newRows(mark)).some((r) => r.text === 'BYE') ? true : null), 10000);
    await heldBy('free', null, undefined, 8000);
    writeFileSync(join(FIX, 'die-at-start.flag'), '1');
    mark = await lastId();
    await chat('free', 'another quick end');
    const next = await until(async () => (await newRows(mark)).find((r) => r.code === 'agent_exited' || r.code === 'agent_crashloop') ?? null, 10000);
    rmSync(join(FIX, 'die-at-start.flag'), { force: true });
    assert(!!first && !!bye, 'the fixture: a quick end, then a start that ends on purpose (code 0, as /exit)');
    eq([next?.role, next?.code], ['context', 'agent_exited'], 'a quick end after an end on purpose is a first one again, a quiet line, never agent_crashloop (L4)');
    mark = await lastId();
    await chat('free', 'after the bye');
    assert(await until(async () => ((await newRows(mark)).some((r) => r.text === 'ECHO:after the bye') ? true : null), 10000), 'and the next message is answered');
  }

  // Held by a background session (Claude Code's daemon kept it running after
  // its tab closed): there is nobody to close it, so the host stops it with
  // claude stop and takes the conversation, saying so; never "close it there".
  console.log('\n  a conversation running as a background session');
  const bgSession = (job) => {
    const p = spawn('sleep', ['300'], { detached: true, stdio: 'ignore' });
    p.unref();
    writeFileSync(`${HOME}/.claude/sessions/${p.pid}.json`, JSON.stringify({ pid: p.pid, sessionId: SESSION_ID, cwd: REPO, kind: 'bg', jobId: job, entrypoint: 'cli', startedAt: Date.now() }));
    return p.pid;
  };
  const bgAlive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
  assert(!!(await quitByHand()), 'the fixture: the desk\'s own Claude Code quit');
  let bgPid = bgSession('stuck-1');
  mark = await lastId();
  eq((await chat('free', 'over to the floor')).status, 200, 'a message for a desk whose conversation a background session holds is taken');
  const bgRefused = await until(async () => (await newRows(mark)).find((r) => r.role === 'error') ?? null, 15000);
  assert(/^That conversation is running as a background Claude Code session \(stuck-1, pid \d+\), and `claude stop stuck-1` did not stop it: could not stop stuck-1\.$/.test(bgRefused?.text ?? ''),
    `when claude stop fails, the desk says so in its words and nothing is started — ${bgRefused?.text}`);
  try { process.kill(bgPid, 'SIGTERM'); } catch { /* gone */ }
  rmSync(`${HOME}/.claude/sessions/${bgPid}.json`, { force: true });
  bgPid = bgSession('bgjob-1');
  argvAt = argvLog().length;
  mark = await lastId();
  eq((await chat('free', 'over to the floor')).status, 200, 'and when it can be stopped');
  assert(!!(await hostLine(mark, /^its conversation was running as a background Claude Code session \(bgjob-1\), so the host stopped that with claude stop and resumed it here$/)), 'the host stops it and says so on the desk');
  assert(await until(() => (!bgAlive(bgPid) ? true : null), 5000), 'the background session is gone');
  eq((await launchedSince(argvAt)).map((l) => l.split(' ').slice(-2).join(' ')), [`--resume ${SESSION_ID}`], 'and the desk resumes that conversation');
  assert(await until(async () => ((await newRows(mark)).some((r) => r.text === 'ECHO:over to the floor') ? true : null), 10000), 'where the message is answered');

  console.log('\nhanding the conversation to another app');
  // To the editor: the desk's Claude Code ends first, then the editor is
  // asked to open the conversation (the reverse would leave two live copies).
  mark = await lastId();
  eq((await json('/api/floor/handback', { channel: CH, agent: 'free' })).status, 200, 'handing back to the editor is taken');
  const editorUrl = await until(() => (existsSync(`${FIX}/editor.log`) ? readFileSync(`${FIX}/editor.log`, 'utf8').trim() : null), 10000);
  eq(editorUrl, `vscode://anthropic.claude-code/open?session=${SESSION_ID}`, 'the editor is asked to open that conversation, by its id');
  assert(!!(await heldBy('free', null, undefined, 5000)) && !pidIn(REPO), 'after the desk\'s own Claude Code has ended: one app holds a conversation at a time');

  // Open in Claude: the same handoff, to a terminal. This host is asked for
  // a terminal it has no script for, so it says so; the desk's Claude Code
  // was still ended first.
  eq((await json('/api/floor/open', { channel: CH, agent: 'free' })).status, 200, 'the fixture: the desk is opened on the floor again');
  assert(!!(await heldBy('free', 'floor', SESSION_ID)), 'the fixture: held by the floor');
  mark = await lastId();
  eq((await json('/api/floor/claude', { channel: CH, agent: 'free' })).status, 200, 'Open in Claude is taken');
  const noTerminal = await until(async () => (await newRows(mark)).find((r) => r.role === 'error') ?? null, 10000);
  assert(/^ORCH_TERMINAL is set to "none-in-tests", which this host has no script for\./.test(noTerminal?.text ?? '') && noTerminal.text.includes(`--resume ${SESSION_ID}`),
    `a terminal that cannot be opened is said on the desk, with the command to run — ${noTerminal?.text}`);
  assert(!!(await heldBy('free', null, undefined, 5000)) && !pidIn(REPO), 'and the desk\'s Claude Code had been ended for the handoff');

  // Held by another app: a Claude Code the host does not run, on the desk's
  // conversation. The floor says so and takes nothing it cannot deliver.
  const editor = spawn('sleep', ['120'], { stdio: 'ignore' });
  rosterEntry(editor.pid, REPO, SESSION_ID, 'an editor');
  assert(!!(await heldBy('free', 'editor', undefined, 8000)), 'a conversation open in another app is held by the editor on the floor');
  const toEditor = await chat('free', 'hello?');
  eq([toEditor.status, (await toEditor.json()).code], [409, 'held_by_editor'], 'a message is refused, in words, before it is queued');
  eq((await json('/api/floor/open', { channel: CH, agent: 'free' })).status, 409, 'and so is opening it on the floor: that would be two copies of one conversation');
  editor.kill();
  dropRosterEntry(editor.pid);
  assert(!!(await heldBy('free', null, undefined, 8000)), 'the editor gone, nothing holds it');

  // 0.18.6, costmo's ruling: Open in VS Code only when VS Code's Claude Code
  // can open the conversation. One that began on the floor (`claude -p`
  // writes "entrypoint":"sdk-cli") is hidden by the extension, and its link
  // starts a blank chat, so the desk is never ended for one. The stand-in
  // writes no entrypoint, so every row above read "unknown" and went ahead.
  console.log('\nOpen in VS Code on a conversation that began on the floor (0.18.6)');
  {
    eq((await json('/api/floor/open', { channel: CH, agent: 'free' })).status, 200, 'the fixture: the desk is opened on the floor again');
    assert(!!(await heldBy('free', 'floor', SESSION_ID)), 'the fixture: held by the floor');
    appendFileSync(transcript(), `${JSON.stringify({ type: 'x-test', parentUuid: null, entrypoint: 'sdk-cli' })}\n`);
    const said = await until(async () => (deskOf(await floor(), 'free')?.hosted?.editor_opens === false ? true : null), 10000);
    assert(!!said, 'the host reads the conversation\'s first entrypoint and the desk says VS Code cannot open it (editor_opens false)');
    const r = await json('/api/floor/handback', { channel: CH, agent: 'free' });
    eq([r.status, (await r.json()).code], [409, 'editor_cannot_open'], 'Open in VS Code is refused by the board, in words');
    assert(!!(await heldBy('free', 'floor', SESSION_ID, 3000)) && !!pidIn(REPO), 'and the desk\'s Claude Code is still running');
    // A press that raced the host's word: the work reaches the host anyway,
    // and the host refuses it before it stops anything.
    const { default: Database } = await import('better-sqlite3');
    const db = new Database(DB_PATH);
    const mark = await lastId();
    const editorRuns = existsSync(`${FIX}/editor.log`) ? readFileSync(`${FIX}/editor.log`, 'utf8') : '';
    try { db.prepare(`INSERT INTO host_outbox (host_id, channel, agent, kind, payload) VALUES ('host-test-1', ?, 'free', 'handback', '{}')`).run(CH); } finally { db.close(); }
    const refusedHere = await until(async () => (await newRows(mark)).find((x) => x.role === 'error') ?? null, 35000);
    eq(refusedHere?.text ?? null, (await import('../host/claude.js')).EDITOR_CANNOT_OPEN, 'the host refuses it too, in the same words');
    assert(!!(await heldBy('free', 'floor', SESSION_ID, 3000)) && !!pidIn(REPO) && (existsSync(`${FIX}/editor.log`) ? readFileSync(`${FIX}/editor.log`, 'utf8') : '') === editorRuns, 'and ends nothing and opens no editor: the desk is still the floor\'s');
  }
  console.log('\na desk that appears after the host started');
  // Desks used to be discovered once, at boot. Binding a repo to this board
  // afterwards — the most ordinary thing a person does — left the floor saying
  // "No host on this board is running that repo" until the service was
  // restarted, while the hooks were already relaying the conversation. The
  // host now looks again before each heartbeat and whenever the board asks,
  // and the board asks the moment a session starts in a repo no host runs.
  const late = `${FIX}/repo-late`;
  mkdirSync(late, { recursive: true });
  writeFileSync(`${late}/.mcp.json`, JSON.stringify({
    mcpServers: {
      orchestratinator: {
        type: 'http', url: `${HOST}/mcp`,
        headers: { 'X-Channel': CH, 'X-Agent': 'late', 'X-Orchestratinator-Key': KEY },
      },
    },
  }, null, 2));
  eq(deskOf(await floor(), 'late')?.hosted ?? null, null, 'a repo bound to this board after the host started is not hosted yet');
  await json('/api/ingest', { channel: CH, agent: 'late', session_id: 'late-1', hook_event_name: 'SessionStart', cwd: late });
  assert(await until(async () => (deskOf(await floor(), 'late')?.hosted?.live === true ? true : null), 10000),
    'a session starting there is enough: the board asks, the host looks, finds the desk and registers it — nothing restarted');
  assert(/found desk .*\/late/.test(host.log), 'and the host says so in its log');
  rmSync(`${late}/.mcp.json`);
  eq((await json('/api/floor/rescan', {})).status, 200, 'the board can also ask outright');
  assert(await until(async () => (deskOf(await floor(), 'late')?.hosted?.state === 'offline' ? true : null), 10000),
    'and a binding that has been removed takes its desk offline on the next look, rather than reading as hosted for ever');
  assert(/dropped desk .*late/.test(host.log), 'which the host also says');

  // 0.18.6, costmo's ruling "Fix it in 0.18.6": New team starts each desk's
  // Claude Code on a conversation nobody has spoken in, and a conversation
  // he then began in VS Code in the desk's folder reached only History
  // (look186, 2.1.346). A desk whose own conversation is still empty steps
  // aside for one begun in its folder after it; one that has been spoken to
  // does not. After "a desk that appears after the host started": its forced
  // rescans hold the board's own ask back for RESCAN_MIN_MS (15 s), and that
  // section's first row waits 10 s for one.
  console.log('\na desk nobody has spoken to steps aside for VS Code (0.18.6)');
  {
    const aside = `${FIX}/repo-aside`;
    mkdirSync(aside, { recursive: true });
    writeFileSync(`${aside}/.mcp.json`, JSON.stringify({ mcpServers: { orchestratinator: { type: 'http', url: `${HOST}/mcp`, headers: { 'X-Channel': CH, 'X-Agent': 'aside', 'X-Orchestratinator-Key': KEY } } } }, null, 2));
    eq((await json('/api/floor/rescan', {})).status, 200, 'the fixture: a new folder is found');
    assert(await until(async () => (deskOf(await floor(), 'aside')?.hosted?.live === true ? true : null), 10000), 'the fixture: and hosted');
    eq((await json('/api/floor/open', { channel: CH, agent: 'aside' })).status, 200, 'the fixture: the floor starts its Claude Code, as New team does');
    const own = await until(() => pidIn(aside), 10000);
    assert(!!own && !!(await heldBy('aside', 'floor', undefined, 10000)), 'the fixture: held by the floor, on a conversation nobody has spoken in');
    const mark = await lastId('aside');
    const said = (dir, id, uuid, content, at = Date.now()) => {
      mkdirSync(join(transcriptOf(dir, id), '..'), { recursive: true });
      appendFileSync(transcriptOf(dir, id), `${JSON.stringify({ type: 'user', uuid, timestamp: new Date(at).toISOString(), sessionId: id, message: { role: 'user', content } })}\n`);
    };
    // Open in the folder before the desk's own Claude Code was started, and
    // spoken in after: the desk was opened on the floor beside it.
    const before = spawn('sleep', ['120'], { stdio: 'ignore' });
    await sleep(50);
    rosterEntry(before.pid, aside, 'before-aside-1', 'VS Code', { startedAt: Date.now() - 600_000 });
    said(aside, 'before-aside-1', 'bb-1', 'hello from before');
    await sleep(3000);
    assert(!!(await heldBy('aside', 'floor', undefined, 3000)) && pidIn(aside) === own, 'a conversation in an editor opened before the desk was started takes nothing: still the floor\'s');
    before.kill();
    dropRosterEntry(before.pid);
    // Opened and not spoken in (QA's F7 on #94): VS Code's Claude panel with
    // nothing on disk, and, newer, a terminal back on an hour-old
    // conversation that nobody has said anything more in.
    const vsc = spawn('sleep', ['120'], { stdio: 'ignore' });
    await sleep(50);
    rosterEntry(vsc.pid, aside, 'vsc-aside-1', 'VS Code');
    const quiet = spawn('sleep', ['120'], { stdio: 'ignore' });
    await sleep(50);
    said(aside, 'quiet-aside-1', 'qa-1', 'an hour ago', Date.now() - 3_600_000);
    rosterEntry(quiet.pid, aside, 'quiet-aside-1', 'a terminal');
    await sleep(4000);
    assert(!!(await heldBy('aside', 'floor', undefined, 3000)) && pidIn(aside) === own, 'a Claude Code merely opened in its folder, with nothing said in it, takes nothing: still the floor\'s, the same process');
    said(aside, 'vsc-aside-1', 'va-1', 'hello from VS Code');
    assert(!!(await heldBy('aside', 'editor', 'vsc-aside-1', 15000)), 'the first word said in VS Code: the desk is held by the editor, on that conversation and not on the newer one nobody spoke in');
    eq(pidIn(aside), null, 'and the desk\'s own idle Claude Code was ended');
    const first = await until(async () => (await newRows(mark, 'aside')).find((r) => r.role === 'user' && /hello from VS Code/.test(r.text)) ?? null, 10000);
    assert(!!first, 'and what was said in VS Code reaches the floor from its first word');
    assert(/stepped aside for the conversation begun in its folder/.test(host.log), 'and the host says so in its log');
    eq((await newRows(mark, 'aside')).filter((r) => /an hour ago/.test(r.text)).length, 0, 'and nothing of the other one is on the desk');
    vsc.kill();
    quiet.kill();
    dropRosterEntry(vsc.pid);
    dropRosterEntry(quiet.pid);
    rmSync(`${aside}/.mcp.json`);
    await json('/api/floor/rescan', {});
    // And such a desk still takes its first message from the floor.
    const asideToo = `${FIX}/repo-aside-too`;
    mkdirSync(asideToo, { recursive: true });
    writeFileSync(`${asideToo}/.mcp.json`, JSON.stringify({ mcpServers: { orchestratinator: { type: 'http', url: `${HOST}/mcp`, headers: { 'X-Channel': CH, 'X-Agent': 'aside-too', 'X-Orchestratinator-Key': KEY } } } }, null, 2));
    eq((await json('/api/floor/rescan', {})).status, 200, 'the fixture: a second new folder is found');
    assert(await until(async () => (deskOf(await floor(), 'aside-too')?.hosted?.live === true ? true : null), 10000), 'the fixture: and hosted');
    eq((await json('/api/floor/open', { channel: CH, agent: 'aside-too' })).status, 200, 'the fixture: the floor starts its Claude Code');
    const ownToo = await until(() => pidIn(asideToo), 10000);
    assert(!!ownToo && !!(await heldBy('aside-too', 'floor', undefined, 10000)), 'the fixture: held by the floor');
    const panel = spawn('sleep', ['120'], { stdio: 'ignore' });
    await sleep(50);
    rosterEntry(panel.pid, asideToo, 'vsc-too-1', 'VS Code');
    // And a script's `claude -p`, which does speak (QA's F8 on #94).
    const script = spawn('sleep', ['120'], { stdio: 'ignore' });
    await sleep(50);
    rosterEntry(script.pid, asideToo, 'script-too-1', 'a script', { entrypoint: 'sdk-cli' });
    said(asideToo, 'script-too-1', 'st-1', 'write a commit message');
    await sleep(3000);
    const markToo = await lastId('aside-too');
    eq((await chat('aside-too', 'good morning from the floor')).status, 200, 'with a Claude panel open and unused in its folder, and a script\'s `claude -p` at work there, the board takes a message for the desk');
    assert(!!(await until(async () => (await newRows(markToo, 'aside-too')).find((r) => r.role === 'assistant') ?? null, 15000)) && pidIn(asideToo) === ownToo,
      'and the desk\'s own Claude Code answers it');
    eq((await newRows(0, 'aside-too')).filter((r) => /write a commit message/.test(r.text)).length, 0, 'on its own conversation: nothing of the script\'s is on the desk');
    panel.kill();
    dropRosterEntry(panel.pid);
    script.kill();
    dropRosterEntry(script.pid);
    rmSync(`${asideToo}/.mcp.json`);
    await json('/api/floor/rescan', {});
    // Claude Code writes each API request into the conversation's file
    // (2.1.346: over 200 KB by a first reply), so its size says nothing about
    // its age. A real one, first met after its first reply, had its first
    // words lost (step-aside-probe.sh, 2026-12-12).
    const request = (id) => appendFileSync(transcriptOf(asideBig, id), `${JSON.stringify({ type: 'api-request-blob', content: 'x'.repeat(200_000) })}\n`);
    const asideBig = `${FIX}/repo-aside-big`;
    mkdirSync(asideBig, { recursive: true });
    writeFileSync(`${asideBig}/.mcp.json`, JSON.stringify({ mcpServers: { orchestratinator: { type: 'http', url: `${HOST}/mcp`, headers: { 'X-Channel': CH, 'X-Agent': 'aside-big', 'X-Orchestratinator-Key': KEY } } } }, null, 2));
    eq((await json('/api/floor/rescan', {})).status, 200, 'the fixture: a third new folder is found');
    assert(await until(async () => (deskOf(await floor(), 'aside-big')?.hosted?.live === true ? true : null), 10000), 'the fixture: and hosted');
    eq((await json('/api/floor/open', { channel: CH, agent: 'aside-big' })).status, 200, 'the fixture: the floor starts its Claude Code');
    assert(!!(await until(() => pidIn(asideBig), 10000)) && !!(await heldBy('aside-big', 'floor', undefined, 10000)), 'the fixture: held by the floor');
    const bigMark = await lastId('aside-big');
    const big = spawn('sleep', ['120'], { stdio: 'ignore' });
    await sleep(50);
    const bigStart = Date.now();
    said(asideBig, 'vsc-big-1', 'vb-1', 'the very first words');
    request('vsc-big-1');
    writeFileSync(`${SESSIONS_DIR}/${big.pid}.json`, JSON.stringify({ pid: big.pid, cwd: asideBig, sessionId: 'vsc-big-1', kind: 'interactive', startedAt: bigStart, name: 'VS Code' }));
    const bigHeard = (re) => until(async () => (await newRows(bigMark, 'aside-big')).find((r) => r.role === 'user' && re.test(r.text)) ?? null, 15000);
    assert(!!(await bigHeard(/the very first words/)), 'a conversation first met with 200 KB already in its file is still followed from its first word');
    big.kill();
    dropRosterEntry(big.pid);
    const unspoken = async () => {
      await until(async () => (deskOf(await floor(), 'aside-big')?.hosted?.held ? null : true), 10000);
      const anew = await (await json('/api/floor/desks/new', { channel: CH, agents: ['aside-big'] })).json();
      eq(anew.results?.map((r) => r.ok), [true], 'the fixture: a new session, nobody speaking in it');
      assert(!!(await until(() => pidIn(asideBig), 15000)), 'the fixture: its Claude Code runs');
    };
    // The same for one resumed: what is said after it was resumed arrives,
    // and nothing it held before does. A small file, so that no tail of it
    // could leave the old words out by chance, with a usage limit and a
    // subagent in it (QA's F9 on #94).
    await unspoken();
    const back = spawn('sleep', ['120'], { stdio: 'ignore' });
    await sleep(50);
    const weekAgo = new Date(Date.now() - 7 * 86_400_000).toISOString();
    said(asideBig, 'term-big-1', 'tb-1', 'said last week', weekAgo);
    const lastWeek = (uuid, text, more = {}) => `${JSON.stringify({ type: 'assistant', uuid, timestamp: weekAgo, sessionId: 'term-big-1', ...more, message: { role: 'assistant', content: [{ type: 'text', text }] } })}\n`;
    appendFileSync(transcriptOf(asideBig, 'term-big-1'), lastWeek('tb-e', 'You\'ve hit your usage limit last week', { isApiErrorMessage: true }));
    const subs = join(transcriptOf(asideBig, 'term-big-1').replace(/\.jsonl$/, ''), 'subagents');
    mkdirSync(subs, { recursive: true });
    writeFileSync(join(subs, 'agent-tb.meta.json'), JSON.stringify({ agentType: 'general-purpose', description: 'An old helper' }));
    writeFileSync(join(subs, 'agent-tb.jsonl'), lastWeek('tb-s', 'a helper last week', { isSidechain: true }));
    rosterEntry(back.pid, asideBig, 'term-big-1', 'a terminal');
    await sleep(2500);
    assert(!!(await heldBy('aside-big', 'floor', undefined, 3000)), 'an old conversation resumed in a terminal and left alone takes nothing');
    said(asideBig, 'term-big-1', 'tb-2', 'and now something new');
    assert(!!(await bigHeard(/and now something new/)), 'the next thing said in it does, and reaches the floor');
    eq((await newRows(bigMark, 'aside-big')).filter((r) => /last week/.test(r.text)).map((r) => r.text), [], 'and none of its past is filed: not its words, its old usage limit or its subagent\'s');
    eq(deskOf(await floor(), 'aside-big')?.session?.awaiting_kind ?? null, null, 'nor does the desk stand on that old limit');
    back.kill();
    dropRosterEntry(back.pid);
    // And one the floor already shows is not shown twice.
    await unspoken();
    const again = spawn('sleep', ['120'], { stdio: 'ignore' });
    await sleep(50);
    rosterEntry(again.pid, asideBig, 'vsc-big-1', 'VS Code');
    await sleep(2500);
    said(asideBig, 'vsc-big-1', 'vb-2', 'back in the first one');
    assert(!!(await bigHeard(/back in the first one/)), 'a conversation the floor already shows, taken up again in VS Code: what is said in it reaches the floor');
    eq((await newRows(bigMark, 'aside-big')).filter((r) => /the very first words/.test(r.text)).length, 1, 'and what was on the floor already is there once');
    again.kill();
    dropRosterEntry(again.pid);
    rmSync(`${asideBig}/.mcp.json`);
    await json('/api/floor/rescan', {});
    // A desk that has been spoken to keeps its conversation.
    eq((await json('/api/floor/open', { channel: CH, agent: 'free' })).status, 200, 'the fixture: the spoken-to desk is the floor\'s');
    const ownFree = await until(() => pidIn(REPO), 10000);
    const other = spawn('sleep', ['120'], { stdio: 'ignore' });
    await sleep(50);
    rosterEntry(other.pid, REPO, 'vsc-free-1', 'VS Code');
    said(REPO, 'vsc-free-1', 'vf-1', 'hello from another VS Code');
    await sleep(4000);
    assert(!!(await heldBy('free', 'floor', SESSION_ID, 3000)) && pidIn(REPO) === ownFree, 'a desk that has been spoken to does not step aside: still the floor\'s, on its own conversation');
    other.kill();
    dropRosterEntry(other.pid);

    // QA's F11 on #94, from desktop-windows' walk: VS Code opens the desk's
    // folder, puts an old Claude tab of it back, and only then opens the
    // conversation handed over. The panel showed the old one from then on,
    // and Open on the floor resumed it.
    console.log('\na conversation handed to VS Code or a terminal stays the desk\'s (0.18.6)');
    const hand = `${FIX}/repo-hand`;
    mkdirSync(hand, { recursive: true });
    writeFileSync(`${hand}/.mcp.json`, JSON.stringify({ mcpServers: { orchestratinator: { type: 'http', url: `${HOST}/mcp`, headers: { 'X-Channel': CH, 'X-Agent': 'hand', 'X-Orchestratinator-Key': KEY } } } }, null, 2));
    eq((await json('/api/floor/rescan', {})).status, 200, 'the fixture: a new folder is found');
    assert(await until(async () => (deskOf(await floor(), 'hand')?.hosted?.live === true ? true : null), 10000), 'the fixture: and hosted');
    nextFreshId('hand-1');
    const handMark = await lastId('hand');
    await chat('hand', 'the one to hand over');
    assert(!!(await until(async () => (await newRows(handMark, 'hand')).find((r) => r.role === 'assistant') ?? null, 15000)) && !!(await heldBy('hand', 'floor', 'hand-1')), 'the fixture: a desk that has been spoken to, on a conversation of its own');
    said(hand, 'old-tab-1', 'ot-1', 'from an old tab', Date.now() - 86_400_000);
    const open = (id, name = 'VS Code') => {
      const p = spawn('sleep', ['300'], { stdio: 'ignore' });
      rosterEntry(p.pid, hand, id, name);
      return () => { p.kill(); dropRosterEntry(p.pid); };
    };
    const onIt = async () => [deskOf(await floor(), 'hand')?.hosted?.held ?? null, deskOf(await floor(), 'hand')?.hosted?.session_id];
    const give = async (how) => {
      eq((await json(`/api/floor/${how}`, { channel: CH, agent: 'hand' })).status, 200, `the fixture: ${how === 'claude' ? 'Open in Claude' : 'Open in VS Code'} is taken`);
      assert(await until(() => (pidIn(hand) ? null : true), 10000), 'the fixture: the desk\'s Claude Code has ended for it');
    };
    const toFloor = async (what) => {
      const at = argvLog().length;
      assert(await until(async () => ((await onIt())[0] === null ? true : null), 10000), 'the fixture: nothing holds the desk');
      eq((await json('/api/floor/open', { channel: CH, agent: 'hand' })).status, 200, 'the fixture: The floor is pressed');
      assert(!!(await heldBy('hand', 'floor', 'hand-1', 15000)) && /--resume hand-1$/.test((await launchedSince(at)).at(-1) ?? ''), what);
    };

    await give('handback');
    let closeOld = open('old-tab-1');
    await sleep(2000);
    eq(await onIt(), [null, 'hand-1'], 'Open in VS Code, and an old tab of the folder comes back first: the desk stays on the conversation it handed over');
    let closeIts = open('hand-1');
    assert(!!(await heldBy('hand', 'editor', 'hand-1', 10000)), 'which then opens there, and the editor holds the desk on it');
    closeIts();
    await sleep(2000);
    eq(await onIt(), [null, 'hand-1'], 'closed again with the old tab still open, the desk is still on it');
    await toFloor('and The floor brings that conversation back, not the old tab\'s');

    // 0.19.3 (QA's 0.18.6 review): the handoff was kept in memory, so a host
    // restarted after the press forgot it, and the old tab took the desk.
    {
      const handedNow = () => { try { return JSON.parse(readFileSync(`${FIX}/handed.json`, 'utf8'))[`${CH}|hand`]?.id ?? null; } catch { return null; } };
      await give('handback');
      // Waited for: the stand-in writes argv.log before its roster entry, and
      // in that gap the file is not written yet (core-windows, 2026-12-29:
      // staged at 1.5 s, the entry came 0.6 s after the first look).
      await until(() => handedNow() === 'hand-1', 5000);
      eq(handedNow(), 'hand-1', 'Open in VS Code: which conversation was handed over is kept on disk (0.19.3)');
      host.kill('SIGTERM');
      await new Promise((r) => host.once('exit', r));
      host = startHost();
      assert(await until(async () => (deskOf(await floor(), 'hand')?.hosted?.live ? true : null), 15000), 'the fixture: the host is restarted, the old tab still open in the folder');
      await sleep(2500);
      eq(await onIt(), [null, 'hand-1'], 'a restarted host still knows the handoff: the old tab does not take the desk (0.19.3)');
      await toFloor('and The floor brings the conversation handed over back');
      eq(handedNow(), null, 'and once the floor has it again, the handoff is gone from the disk');
    }

    // The row QA found missing in 0.18.6's review: a Claude begun in the
    // folder and spoken in before the press is not "a person writing in
    // another" after it, so it must not take the desk handed over. The guard
    // is the date in Desk.spokenIn; without it test:host stayed green.
    {
      const pre = spawn('sleep', ['300'], { stdio: 'ignore' });
      rosterEntry(pre.pid, hand, 'pre-press-1', 'VS Code');
      await sleep(300);
      said(hand, 'pre-press-1', 'pp-1', 'spoken just before the press');
      await sleep(1200);
      await give('handback');
      await sleep(2500);
      eq(await onIt(), [null, 'hand-1'], 'a Claude begun and spoken in just before Open in VS Code does not take the desk handed over (0.18.6\'s missing row, 0.19.3)');
      pre.kill();
      dropRosterEntry(pre.pid);
      await toFloor('and The floor brings the conversation handed over back');
    }
    // 0.19.11 (the backlog's "a Claude used before the handoff press"):
    // the same through Open in Claude, a terminal's Claude Code begun and
    // spoken in before the press.
    {
      const pre = spawn('sleep', ['300'], { stdio: 'ignore' });
      rosterEntry(pre.pid, hand, 'pre-press-2', 'a terminal');
      await sleep(300);
      said(hand, 'pre-press-2', 'pp-2', 'spoken just before Open in Claude');
      await sleep(1200);
      await give('claude');
      await sleep(2500);
      eq(await onIt(), [null, 'hand-1'], 'a Claude begun and spoken in just before Open in Claude does not take the desk handed over either');
      pre.kill();
      dropRosterEntry(pre.pid);
      await toFloor('and The floor brings the conversation handed over back');
    }

    // The old tab is open already when the button is pressed, and the
    // conversation never opens: VS Code's own question was canceled.
    await give('handback');
    await sleep(2000);
    eq(await onIt(), [null, 'hand-1'], 'the old tab open before the press takes nothing either');
    await toFloor('and a conversation that never opened in VS Code is brought back by The floor');

    await give('claude');
    await sleep(2000);
    eq(await onIt(), [null, 'hand-1'], 'Open in Claude: the same, with the old tab open in the folder');
    closeIts = open('hand-1', 'a terminal');
    assert(!!(await heldBy('hand', 'editor', 'hand-1', 10000)), 'and the terminal holds the desk on the conversation handed over');
    // Its own window moves on (/clear, /resume): followed at once, as ever.
    closeIts();
    assert(await until(async () => ((await onIt())[0] === null ? true : null), 10000), 'the fixture: closed there');
    const term = spawn('sleep', ['300'], { stdio: 'ignore' });
    rosterEntry(term.pid, hand, 'hand-1', 'a terminal');
    assert(!!(await heldBy('hand', 'editor', 'hand-1', 10000)), 'the fixture: in a terminal again');
    rosterEntry(term.pid, hand, 'hand-2', 'a terminal');
    assert(!!(await heldBy('hand', 'editor', 'hand-2', 10000)), 'a /clear in that terminal takes the desk with it');
    rosterEntry(term.pid, hand, 'hand-1', 'a terminal');
    assert(!!(await heldBy('hand', 'editor', 'hand-1', 10000)), 'and back');
    term.kill();
    dropRosterEntry(term.pid);

    // Closed, and a person writes in the other one: that takes the desk, so
    // it is never stuck. Its Claude still writing does not.
    await sleep(1500);
    appendFileSync(transcriptOf(hand, 'old-tab-1'), `${JSON.stringify({ type: 'assistant', uuid: 'ot-2', timestamp: new Date().toISOString(), sessionId: 'old-tab-1', message: { role: 'assistant', content: [{ type: 'text', text: 'still at work' }] } })}\n`);
    await sleep(1500);
    eq(await onIt(), [null, 'hand-1'], 'the old tab\'s Claude still writing does not take the desk');
    said(hand, 'old-tab-1', 'ot-3', 'now over here');
    assert(!!(await heldBy('hand', 'editor', 'old-tab-1', 10000)), 'a person writing there does, with the conversation handed over closed');
    assert(!!(await until(async () => (await newRows(handMark, 'hand')).find((r) => /now over here/.test(r.text)) ?? null, 10000)), 'and what they wrote reaches the floor');
    eq((await newRows(handMark, 'hand')).filter((r) => /from an old tab/.test(r.text)).length, 0, 'with none of that tab\'s past');
    closeOld();
    // Handed over before anybody has spoken to the desk (QA).
    assert(await until(async () => ((await onIt())[0] === null ? true : null), 10000), 'the fixture: the old tab closed');
    const freshAt = argvLog().length;
    const blank = await (await json('/api/floor/desks/new', { channel: CH, agents: ['hand'] })).json();
    eq([blank.results?.map((r) => r.ok), (await launchedSince(freshAt)).length], [[true], 1], 'the fixture: a new session, nobody speaking in it');
    const empty = await until(async () => { const [held, sid] = await onIt(); return held === 'floor' && sid !== 'old-tab-1' ? sid : null; }, 10000);
    assert(!!empty, 'the fixture: held by the floor, on a conversation of its own');
    await give('handback');
    closeOld = open('old-tab-1');
    await sleep(2000);
    eq(await onIt(), [null, empty], 'a desk nobody has spoken to, handed over with the old tab coming back: it does not go to the old tab');
    const emptyAt = argvLog().length;
    eq((await json('/api/floor/open', { channel: CH, agent: 'hand' })).status, 200, 'the fixture: The floor is pressed');
    const emptyRun = await launchedSince(emptyAt);
    assert(!!(await heldBy('hand', 'floor', undefined, 10000)) && emptyRun.length === 1 && !/--resume/.test(emptyRun[0]) && (await onIt())[1] !== 'old-tab-1', 'and The floor starts it on a new conversation, not the old tab\'s');
    closeOld();
    rmSync(`${hand}/.mcp.json`);
    await json('/api/floor/rescan', {});
  }
  // A desk whose .mcp.json key is `${ORCH_TEST_PANE_KEY}`, which nothing
  // here sets (QA, PR #52 finding 1; costmo's ruling B). The desk's Claude
  // Code is given that one variable, set to the key the host signs in with,
  // so it sends the board's key rather than the placeholder; and nothing
  // else of the host's ORCH_ settings (0.14.4, host.windows_inherit).
  const paneDir = `${FIX}/repo-pane`;
  mkdirSync(paneDir, { recursive: true });
  writeFileSync(`${paneDir}/.mcp.json`, JSON.stringify({
    mcpServers: { orchestratinator: { type: 'http', url: `${HOST}/mcp`, headers: { 'X-Channel': CH, 'X-Agent': 'pane', 'X-Orchestratinator-Key': '${ORCH_TEST_PANE_KEY}' } } },
  }, null, 2));
  eq((await json('/api/floor/rescan', {})).status, 200, 'a desk whose key is a placeholder nothing here sets is found');
  assert(await until(async () => (deskOf(await floor(), 'pane')?.hosted?.live === true ? true : null), 10000), 'and hosted');
  eq((await json('/api/floor/open', { channel: CH, agent: 'pane' })).status, 200, 'the floor opens it');
  const paneEnvLine = await until(() => {
    const log = existsSync(`${FIX}/env.log`) ? readFileSync(`${FIX}/env.log`, 'utf8') : '';
    return log.split('\n').filter(Boolean).map((l) => JSON.parse(l)).find((l) => /[\\/]repo-pane$/.test(l.cwd)) ?? null;
  }, 20000);
  eq(paneEnvLine?.key ?? null, KEY, "the desk's Claude Code has the variable, set to the host's key");
  eq(paneEnvLine?.orch ?? 'unread', [], 'and nothing else of the host\'s ORCH_ settings');
  rmSync(`${paneDir}/.mcp.json`);
  await json('/api/floor/rescan', {});
  assert(await until(() => (/dropped desk .*\/pane /.test(host.log) && !pidIn(paneDir) ? true : null), 10000),
    'a desk whose binding is gone is dropped, and its Claude Code ends with it');

  // 0.19.9, three faults left from 0.18.6's review, each on a folder of its own so host-section.sh
  // runs the section alone.
  console.log('\n  handoffs: the window stepped aside for closes, a slow VS Code, nothing to hand over (0.19.9)');
  {
    const settleDesk = async (agent) => {
      const dir = `${FIX}/repo-${agent}`;
      mkdirSync(dir, { recursive: true });
      writeFileSync(`${dir}/.mcp.json`, JSON.stringify({ mcpServers: { orchestratinator: { type: 'http', url: `${HOST}/mcp`, headers: { 'X-Channel': CH, 'X-Agent': agent, 'X-Orchestratinator-Key': KEY } } } }, null, 2));
      eq((await json('/api/floor/rescan', {})).status, 200, `the fixture: ${agent}'s folder is found`);
      assert(await until(async () => (deskOf(await floor(), agent)?.hosted?.live === true ? true : null), 10000), `the fixture: and hosted`);
      return dir;
    };
    const saidIn = (dir, id, uuid, content, at = Date.now()) => {
      mkdirSync(join(transcriptOf(dir, id), '..'), { recursive: true });
      appendFileSync(transcriptOf(dir, id), `${JSON.stringify({ type: 'user', uuid, timestamp: new Date(at).toISOString(), sessionId: id, message: { role: 'user', content } })}\n`);
    };
    const hostedOf = async (agent) => deskOf(await floor(), agent)?.hosted ?? {};
    const outside = (dir, id, name) => {
      const p = spawn('sleep', ['300'], { stdio: 'ignore' });
      rosterEntry(p.pid, dir, id, name);
      return () => { p.kill(); dropRosterEntry(p.pid); };
    };
    const editorLog = () => (existsSync(`${FIX}/editor.log`) ? readFileSync(`${FIX}/editor.log`, 'utf8') : '');

    // P1: a desk that stepped aside for a conversation begun in VS Code, with
    // a terminal left open on an old conversation in the same folder. When
    // VS Code's closes, the desk stays on the conversation it stepped aside
    // for, as one handed over does (F11): it moved to the silent terminal's.
    const asideDir = await settleDesk('settle-aside');
    eq((await json('/api/floor/open', { channel: CH, agent: 'settle-aside' })).status, 200, 'the fixture: the floor starts its Claude Code, as New team does');
    assert(!!(await until(() => pidIn(asideDir), 10000)) && !!(await heldBy('settle-aside', 'floor', undefined, 10000)), 'the fixture: held by the floor, nobody having spoken to it');
    saidIn(asideDir, 'quiet-settle-1', 'qs-1', 'an hour ago', Date.now() - 3_600_000);
    const closeQuiet = outside(asideDir, 'quiet-settle-1', 'a terminal');
    await sleep(50);
    const closeVsc = outside(asideDir, 'vsc-settle-1', 'VS Code');
    await sleep(2500);
    saidIn(asideDir, 'vsc-settle-1', 'vs-1', 'hello from VS Code');
    assert(!!(await heldBy('settle-aside', 'editor', 'vsc-settle-1', 15000)), 'the fixture: the desk stepped aside for the conversation begun in VS Code');
    closeVsc();
    await sleep(3500);
    const afterClose = await hostedOf('settle-aside');
    eq([afterClose.held ?? null, afterClose.session_id], [null, 'vsc-settle-1'], 'VS Code closed with a silent terminal still open in the folder: the desk stays on the conversation it stepped aside for, not the terminal\'s (P1)');
    closeQuiet();

    // P3: Open in VS Code waits between the folder and the link (3 s on a
    // Mac), and every other desk's messages on the host waited behind it.
    // The editor's stand-in is made slow for these rows.
    const slowDir = await settleDesk('settle-slow');
    await settleDesk('settle-other');
    nextFreshId('slow-settle-1');
    let mark = await lastId('settle-slow');
    eq((await chat('settle-slow', 'the one to hand over')).status, 200, 'the fixture: a message to the desk to be handed over');
    assert(!!(await until(async () => (await newRows(mark, 'settle-slow')).find((r) => r.role === 'assistant') ?? null, 15000)), 'the fixture: answered, so it has a conversation on disk');
    nextFreshId('other-settle-1');
    mark = await lastId('settle-other');
    eq((await chat('settle-other', 'good morning')).status, 200, 'the fixture: a message to another desk on the same host');
    assert(!!(await until(async () => (await newRows(mark, 'settle-other')).find((r) => r.role === 'assistant') ?? null, 15000)), 'the fixture: answered');
    const editorWas = readFileSync(`${FIX}/editor`, 'utf8');
    writeFileSync(`${FIX}/editor`, `#!/bin/sh\nsleep 6\necho "$@" >> ${JSON.stringify(`${FIX}/editor.log`)}\n`);
    try {
      const logAt = editorLog().length;
      eq((await json('/api/floor/handback', { channel: CH, agent: 'settle-slow' })).status, 200, 'the fixture: Open in VS Code is pressed');
      assert(await until(() => (pidIn(slowDir) ? null : true), 10000), 'the fixture: the desk\'s Claude Code has ended for it');
      mark = await lastId('settle-other');
      eq((await chat('settle-other', 'while VS Code opens')).status, 200, 'the fixture: a message to the other desk meanwhile');
      const reply = await until(async () => (await newRows(mark, 'settle-other')).find((r) => r.role === 'assistant') ?? null, 15000);
      assert(!!reply && editorLog().length === logAt, 'a message to another desk on the host is answered while Open in VS Code is still on its way, not after it (P3)');
      eq((await hostedOf('settle-slow')).handed_empty ?? null, false, 'a desk that has been spoken to, handed over, is not said to have had nothing to hand over');
      eq((await chat('settle-slow', 'straight back')).status, 200, 'the fixture: a message to the desk handed over, at once');
      const back = await until(() => pidIn(slowDir), 15000);
      assert(!!back && editorLog().length > logAt, 'and its Claude Code starts again only once VS Code has been handed the conversation: never the two on it at once (P3)');
    } finally {
      writeFileSync(`${FIX}/editor`, editorWas);
    }

    // F5: Open in VS Code on a desk nobody has spoken to. There is nothing on
    // disk for VS Code to open, so no editor ever holds it, and the page's
    // "Open in…" spun for its whole 90 s with Sessions hidden.
    const blankDir = await settleDesk('settle-blank');
    eq((await json('/api/floor/open', { channel: CH, agent: 'settle-blank' })).status, 200, 'the fixture: the floor starts its Claude Code');
    assert(!!(await until(() => pidIn(blankDir), 10000)) && !!(await heldBy('settle-blank', 'floor', undefined, 10000)), 'the fixture: held by the floor, nobody having spoken to it');
    eq((await hostedOf('settle-blank')).handed_empty ?? null, false, 'the fixture: not said while its Claude Code runs');
    eq((await json('/api/floor/handback', { channel: CH, agent: 'settle-blank' })).status, 200, 'the fixture: Open in VS Code is pressed');
    const said = await until(async () => ((await hostedOf('settle-blank')).handed_empty === true ? true : null), 10000);
    assert(!!said && (await hostedOf('settle-blank')).held === null && !pidIn(blankDir), 'handed over with nothing on disk: once its Claude Code has ended the desk says so (handed_empty), which the page settles Open in VS Code on (F5)');
    eq((await json('/api/floor/open', { channel: CH, agent: 'settle-blank' })).status, 200, 'the fixture: The floor is pressed');
    assert(!!(await until(async () => { const h = await hostedOf('settle-blank'); return h.held === 'floor' && h.handed_empty === false ? true : null; }, 10000)), 'and it is gone once the desk\'s own Claude Code runs again');
    for (const a of ['settle-aside', 'settle-slow', 'settle-other', 'settle-blank']) rmSync(`${FIX}/repo-${a}/.mcp.json`);
    await json('/api/floor/rescan', {});
  }

  /* ── taking a desk from the floor ──────────────────────────────────────────
   * The first door that needs no terminal. The route refuses what the board
   * can see is wrong; the host binds with `claude mcp add -s local` (the
   * stand-in above), with its own key, and starts the desk's Claude Code.
   * Import takes a .mcp.json desk into local scope and removes the file's
   * entry, keeping other servers. Leave is the reverse. */
  console.log('\ntaking a desk from the floor');
  const take = (body) => json('/api/floor/desk', body);
  const localCfg = () => JSON.parse(readFileSync(`${HOME}/.claude.json`, 'utf8'));
  eq((await take({ host_id: 'host-test-1', path: `${FIX}/plain-git`, channel: CH, agent: 'bad name!' })).status, 400, 'an agent name with a space in it is refused');
  eq((await take({ host_id: 'host-test-1', path: '/nope', channel: CH, agent: 'newbie' })).status, 409, 'a folder the host did not offer is refused');
  eq((await take({ host_id: 'host-test-1', path: `${FIX}/repo-elsewhere`, channel: CH, agent: 'newbie' })).status, 409, 'a folder bound to another instance is refused when the take does not name that instance');
  // Under another name a bound folder is a move now (2026-12-07, the rename
  // rows under "the folder picker and moving a desk"); New desk here still
  // seats only the folder's own agent.
  eq((await take({ host_id: 'host-test-1', path: `${FIX}/repo-a`, channel: CH, agent: 'somebody-else', seat: true })).status, 400, 'New desk here under another name than the folder\'s is refused');
  const argvBefore = argvLog().length;
  const took = await take({ host_id: 'host-test-1', path: `${FIX}/plain-git`, channel: CH, agent: 'newbie', persona: 'Newbie Nine' });
  eq(took.status, 200, 'an unbound git checkout can be taken as a desk');
  eq((await took.json()).mode, 'take', 'as a fresh binding');
  eq(deskOf(await floor(), 'newbie')?.persona, 'Newbie Nine', 'the seat is drawn at once, wearing the name it was given');
  assert(await until(async () => (deskOf(await floor(), 'newbie')?.hosted?.live === true ? true : null), 20000),
    'and within seconds the host has bound it and registered the desk');
  eq(deskOf(await floor(), 'newbie')?.hosted?.scope, 'local', 'in local scope');
  const entry = localCfg().projects?.[`${FIX}/plain-git`]?.mcpServers?.orchestratinator;
  eq(entry?.headers, { 'X-Channel': CH, 'X-Agent': 'newbie', 'X-Orchestratinator-Key': KEY },
    'written by `claude mcp add -s local`, with the key the host holds — the board never sent one');
  eq(entry?.url, `${HOST}/mcp`, 'pointing at this board');
  assert(/newbie: bound .*plain-git in local scope/.test(host.log), 'and the host log says so');
  // The board's own tools ask nothing there (task 352 B): one rule in the
  // folder's local settings, measured on 2.1.330 to let whoami and
  // list_tasks through with no can_use_tool.
  const localSettings = (dir) => { try { return JSON.parse(readFileSync(`${dir}/.claude/settings.local.json`, 'utf8')); } catch { return null; } };
  eq(localSettings(`${FIX}/plain-git`)?.permissions?.allow, ['mcp__orchestratinator'], "and the board's own tools are allowed in that folder, in its local settings");
  assert(!!(await heldBy('newbie', 'floor', undefined, 15000)), 'and its Claude Code is started there, held by the floor');
  const newbieArgv = await until(() => { const l = launches(argvBefore); return l.length ? l : null; }, 8000) ?? [];
  // The conversation it was given at its start, named off its roster file
  // before any message (Desk.learnNewId). Never spoken in, so never written.
  const newbieFirst = await until(async () => deskOf(await floor(), 'newbie')?.hosted?.session_id ?? null, 8000);
  assert(newbieArgv.length === 1 && !newbieArgv[0].includes('--resume'), `a fresh conversation, with nothing to resume — ${JSON.stringify(newbieArgv)}`);
  const offeredNow = await (await json('/api/floor/folders')).json();
  eq(offeredNow.hosts.find((h) => h.host_id === 'host-test-1')?.folders.find((f) => f.name === 'plain-git')?.bound?.agent, 'newbie',
    'and the folder list now shows it bound');

  // Import: a .mcp.json desk, with another server beside ours, into local
  // scope. Its Claude Code is running, and is not touched.
  eq((await json('/api/floor/open', { channel: CH, agent: 'free' })).status, 200, 'the fixture: free\'s Claude Code is running');
  assert(!!(await heldBy('free', 'floor', SESSION_ID)), 'the fixture: held by the floor');
  // Waited for: "held by the floor" can pass before the stand-in's process
  // is visible in ps, and a null here compared against the live pid later
  // read as the conversation moving (QA, msg 4130).
  const freePidBefore = await until(() => pidIn(REPO), 8000);
  assert(!!freePidBefore, 'the fixture: the desk\'s Claude Code is visible before the reopen');
  // The person's own settings in that folder: kept as they are, the rule added beside them.
  mkdirSync(`${REPO}/.claude`, { recursive: true });
  writeFileSync(`${REPO}/.claude/settings.local.json`, JSON.stringify({ permissions: { allow: ['Bash(npm test)'] }, model: 'sonnet' }, null, 2));
  writeFileSync(`${REPO}/.mcp.json`, JSON.stringify({
    mcpServers: {
      orchestratinator: { type: 'http', url: `${HOST}/mcp`, headers: { 'X-Channel': CH, 'X-Agent': 'free', 'X-Orchestratinator-Key': KEY } },
      github: { type: 'http', url: 'http://127.0.0.1:9/mcp' },
    },
  }, null, 2));
  const imported = await take({ host_id: 'host-test-1', path: REPO, channel: CH, agent: 'free', open: false });
  eq(imported.status, 200, 'a desk bound in its .mcp.json can be brought onto the floor');
  eq((await imported.json()).mode, 'import', 'as an import');
  assert(await until(async () => (deskOf(await floor(), 'free')?.hosted?.scope === 'local' ? true : null), 20000), 'after which it is a local-scope desk');
  eq(Object.keys(JSON.parse(readFileSync(`${REPO}/.mcp.json`, 'utf8')).mcpServers), ['github'], 'its .mcp.json lost the orchestratinator entry and kept the other server');
  eq(localCfg().projects?.[REPO]?.mcpServers?.orchestratinator?.headers?.['X-Agent'], 'free', 'and ~/.claude.json gained it');
  eq(localSettings(REPO), { permissions: { allow: ['Bash(npm test)', 'mcp__orchestratinator'] }, model: 'sonnet' }, "an import allows the board's tools too, beside the person's own settings, which stay");
  eq([deskOf(await floor(), 'free')?.hosted?.session_id, pidIn(REPO)], [SESSION_ID, freePidBefore], 'the conversation it was on is the one it is still on, in the same Claude Code');
  eq((await take({ host_id: 'host-test-1', path: `${FIX}/opened`, channel: CH, agent: 'newbie' })).status, 409, 'a name already seated at another folder is refused');

  // Leave: the reverse, all the way back to an unbound folder.
  const left = await json('/api/floor/desk/leave', { channel: CH, agent: 'newbie' });
  eq(left.status, 200, 'a desk can be left from the floor');
  assert(await until(async () => (deskOf(await floor(), 'newbie')?.hosted?.state === 'offline' ? true : null), 20000), 'and the desk goes offline once the host has unbound it');
  eq(localCfg().projects?.[`${FIX}/plain-git`]?.mcpServers?.orchestratinator ?? null, null, 'its local-scope entry is gone');
  eq(existsSync(`${FIX}/plain-git/.claude/settings.local.json`), false, "and the rule with it: the file the host made for it, holding nothing else, is gone");
  assert(/dropped desk host-test\/newbie/.test(host.log), 'the host dropped the desk');
  eq(pidIn(`${FIX}/plain-git`), null, 'and ended its Claude Code');
  assert(!!deskOf(await floor(), 'newbie'), 'the seat stays on the floor — whether the agent is gone is the board\'s question');
  {
    // Taken again after a Leave, never spoken in (mobile-dev's Android walk
    // on mob3, 2026-11-29, a real 2.1.331): the first take's conversation
    // was named at its start and never written, and the second take handed
    // that id straight to --resume, which a real Claude Code ends on its
    // first line ("No conversation found with session ID"), so the desk came
    // up in Error. bind()'s open path now goes through resumable() like
    // every other resume: no transcript, nothing to resume, a new one.
    assert(!!newbieFirst, `the fixture: the first take named a conversation (${newbieFirst})`);
    assert(!existsSync(transcriptOf(`${FIX}/plain-git`, newbieFirst ?? 'none')), 'the fixture: and it was never written, nobody having spoken in it');
    const before = argvLog().length;
    eq((await take({ host_id: 'host-test-1', path: `${FIX}/plain-git`, channel: CH, agent: 'newbie' })).status, 200, 'the same folder can be taken again under the same name');
    assert(!!(await heldBy('newbie', 'floor', undefined, 15000)), 'and its Claude Code is started again, held by the floor');
    const again = await until(() => { const l = launches(before); return l.length ? l : null; }, 8000) ?? [];
    assert(again.length === 1 && !again[0].includes('--resume'),
      `on a new conversation, not --resume of the one that was never written — ${JSON.stringify(again)}`);
    assert(await until(async () => (deskOf(await floor(), 'newbie')?.hosted?.session_id && deskOf(await floor(), 'newbie').hosted.session_id !== newbieFirst ? true : null), 8000),
      'and the desk follows that new conversation');
    eq((await json('/api/floor/desk/leave', { channel: CH, agent: 'newbie' })).status, 200, 'the fixture: left again, as the rows below expect');
    assert(await until(async () => (deskOf(await floor(), 'newbie')?.hosted?.state === 'offline' ? true : null), 20000), 'the fixture: offline again');
  }
  {
    // Leave takes away only what the host wrote: a rule the person had
    // already is theirs (host/mcp.js, allowBoardTools).
    const M = await import('../host/mcp.js');
    const own = `${FIX}/own-rule`;
    const rec = `${FIX}/board-tools-unit.json`;
    mkdirSync(`${own}/.claude`, { recursive: true });
    writeFileSync(`${own}/.claude/settings.local.json`, '{\n    "permissions": { "allow": ["mcp__orchestratinator"] }\n}\n');
    eq([M.allowBoardTools(own, rec).added, M.unallowBoardTools(own, rec).removed, localSettings(own)?.permissions?.allow], [false, false, ['mcp__orchestratinator']],
      "a rule the person wrote is neither added again nor taken away by a Leave");
    writeFileSync(`${own}/.claude/settings.local.json`, '{ not json');
    eq([M.allowBoardTools(own, rec).ok, readFileSync(`${own}/.claude/settings.local.json`, 'utf8')], [false, '{ not json'], 'a settings file that is not JSON is left as it is');
  }
  {
    // The host's own write to ~/.claude.json (editLocalEntry, a desk inside
    // a repository made above it, 0.18.5) keeps the file's mode and writes
    // through a symlink (QA, #91 M-2: a 600 file became 644, and a link was
    // replaced by a regular file with its target left behind).
    const M = await import('../host/mcp.js');
    const { statSync: st, lstatSync: lst, symlinkSync: ln } = await import('node:fs');
    const dir = `${FIX}/cfg-write/desk`;
    mkdirSync(dir, { recursive: true });
    const body = (agent) => JSON.stringify({ projects: { [dir]: { mcpServers: { orchestratinator: { type: 'http', url: 'http://x/mcp', headers: { 'X-Channel': 'c', 'X-Agent': agent } } } } } }, null, 2);
    const cfg = `${FIX}/cfg-write/claude.json`;
    writeFileSync(cfg, body('before'));
    chmodSync(cfg, 0o600);
    const to = { url: 'http://x/mcp', channel: 'c', agent: 'after' };
    eq(M.editLocalEntry(dir, 'orchestratinator', to, cfg).ok, true, 'the fixture: the entry is rewritten');
    eq((st(cfg).mode & 0o777).toString(8), '600', 'a 600 ~/.claude.json stays 600 after the host rewrites an entry in it');
    // A mode the umask would strip (group write, under 022) is kept too: the
    // temporary file is chmod-ed, not only created with the mode.
    chmodSync(cfg, 0o664);
    eq(M.editLocalEntry(dir, 'orchestratinator', { ...to, agent: 'again' }, cfg).ok, true, 'the fixture: the entry is rewritten again');
    eq((st(cfg).mode & 0o777).toString(8), '664', 'a 664 file stays 664, a mode the umask alone would have cut to 644');
    // A write refused leaves nothing beside the file (0.19.12): on Windows
    // any process holding ~/.claude.json open refuses the rename (EPERM),
    // and `.claude.json.<pid>` stayed, one for each host that tried. A
    // folder where the file should be refuses the rename everywhere.
    const held = `${FIX}/cfg-write/held.json`;
    mkdirSync(`${held}/inside`, { recursive: true });
    let refused = null;
    try { M.writeJson(held, { a: 1 }); } catch (err) { refused = err.code ?? err.message; }
    eq([!!refused, existsSync(`${held}.${process.pid}`)], [true, false], 'a write whose rename is refused throws, and leaves no temporary file beside the file');
    // Another program's write between the host's read and its rename is
    // kept (0.19.12; 2 of 245 were lost under two hosts in 0.19.11's race
    // rig): the file is read again before the rename, and an edit whose
    // file changed reads it again and is applied once more.
    {
      const seam = M.writeSeam ?? {};
      const tmpOf = (f) => `${f}.${process.pid}`;
      const theirs = (n) => { const j = JSON.parse(readFileSync(cfg, 'utf8')); j[`theirs${n}`] = true; writeFileSync(cfg, JSON.stringify(j, null, 2)); };
      let calls = 0;
      try {
        seam.beforeRename = () => { if (++calls === 1) theirs(1); };
        const r = M.editLocalEntry(dir, 'orchestratinator', { ...to, agent: 'raced' }, cfg);
        const j = JSON.parse(readFileSync(cfg, 'utf8'));
        eq([r.ok, calls, j.theirs1 ?? null, j.projects[dir].mcpServers.orchestratinator.headers['X-Agent'], existsSync(tmpOf(cfg))], [true, 2, true, 'raced', false],
          'another program\'s write between the host\'s read and its rename is kept, and the host\'s edit is applied over it on one more try, with no temporary file left');
        calls = 0;
        seam.beforeRename = () => theirs(++calls);
        const r2 = M.editLocalEntry(dir, 'orchestratinator', { ...to, agent: 'never' }, cfg);
        const j2 = JSON.parse(readFileSync(cfg, 'utf8'));
        eq([r2.ok, /ECHANGED/.test(r2.error ?? ''), calls, j2.theirs2 ?? null, j2.projects[dir].mcpServers.orchestratinator.headers['X-Agent'], existsSync(tmpOf(cfg))], [false, true, 2, true, 'raced', false],
          'a file that changes under every try is tried twice, keeps the other program\'s write, leaves no temporary file, and the edit is said as not written');
        const raced = `${FIX}/cfg-write/raced`;
        const sfile = `${raced}/.claude/settings.local.json`;
        mkdirSync(`${raced}/.claude`, { recursive: true });
        writeFileSync(sfile, '{\n  "model": "sonnet"\n}\n');
        calls = 0;
        seam.beforeRename = (t) => { if (t.endsWith('settings.local.json') && ++calls === 1) writeFileSync(sfile, '{\n  "model": "opus"\n}\n'); };
        const a = M.allowBoardTools(raced, `${FIX}/cfg-write/board-tools-raced.json`);
        const s = JSON.parse(readFileSync(sfile, 'utf8'));
        eq([a.ok, a.added, calls, s.model, s.permissions?.allow ?? null, existsSync(tmpOf(sfile))], [true, true, 2, 'opus', ['mcp__orchestratinator'], false],
          'the board\'s tools rule the same: the person\'s write to settings.local.json in that instant is kept, and the rule is added beside it');
      } finally {
        seam.beforeRename = null;
      }
    }
    const real = `${FIX}/cfg-write/real.json`;
    const link = `${FIX}/cfg-write/linked.json`;
    writeFileSync(real, body('before'));
    chmodSync(real, 0o600);
    ln(real, link);
    eq(M.editLocalEntry(dir, 'orchestratinator', to, link).ok, true, 'the fixture: the entry is rewritten through a link');
    eq([lst(link).isSymbolicLink(), JSON.parse(readFileSync(real, 'utf8')).projects[dir].mcpServers.orchestratinator.headers['X-Agent'], (st(real).mode & 0o777).toString(8)], [true, 'after', '600'],
      'a symlinked ~/.claude.json is still a link after the write, and its target holds the new entry with its mode kept');
    // 0.19.8 P17: a settings file that is a link to nothing yet, in a dotfiles
    // folder that is there. The floor adding its permission writes through
    // it, and the link stays a link.
    const { readlinkSync: rl } = await import('node:fs');
    const prec = `${FIX}/cfg-write/record.json`;
    const ddesk = `${FIX}/cfg-write/dangling-desk`;
    mkdirSync(`${ddesk}/.claude`, { recursive: true });
    mkdirSync(`${FIX}/cfg-write/kept-elsewhere`, { recursive: true });
    const gone = `${FIX}/cfg-write/kept-elsewhere/settings.local.json`;
    const dlink = `${ddesk}/.claude/settings.local.json`;
    ln(gone, dlink);
    eq(M.allowBoardTools(ddesk, prec).ok, true, 'the fixture: the permission is added through a link to a file not made yet');
    eq([lst(dlink).isSymbolicLink(), existsSync(gone) && JSON.parse(readFileSync(gone, 'utf8')).permissions.allow.includes('mcp__orchestratinator')], [true, true],
      'a settings file that is a link to nothing stays a link, and the permission is written where it points');
    // Leave takes away the file the host made through the link, and keeps the
    // person's link as it was found.
    eq(M.unallowBoardTools(ddesk, prec).removed, true, 'the fixture: Leave takes the permission away');
    let kept = null; try { kept = rl(dlink); } catch { /* the link is gone */ }
    eq([existsSync(gone), kept], [false, gone],
      'Leave removes the settings file the host made through a link, and the link stays, pointing where it did');
    // A link to a file of another name is not followed: it is replaced by a
    // plain file in the desk's folder, and its target is never made.
    const odesk = `${FIX}/cfg-write/other-name-desk`;
    mkdirSync(`${odesk}/.claude`, { recursive: true });
    mkdirSync(`${FIX}/cfg-write/home`, { recursive: true });
    const profile = `${FIX}/cfg-write/home/.bash_profile`;
    ln(profile, `${odesk}/.claude/settings.local.json`);
    eq(M.allowBoardTools(odesk, prec).ok, true, 'the fixture: the permission is added beside a link to another name');
    eq([existsSync(profile), lst(`${odesk}/.claude/settings.local.json`).isSymbolicLink(), JSON.parse(readFileSync(`${odesk}/.claude/settings.local.json`, 'utf8')).permissions.allow], [false, false, ['mcp__orchestratinator']],
      'a link to nothing that is not named settings.local.json is replaced by a plain file, and nothing is made where it pointed');
    // A link to a settings.local.json whose folder is missing makes no folder.
    const mdesk = `${FIX}/cfg-write/missing-folder-desk`;
    mkdirSync(`${mdesk}/.claude`, { recursive: true });
    ln(`${FIX}/cfg-write/not-yet/made/settings.local.json`, `${mdesk}/.claude/settings.local.json`);
    eq(M.allowBoardTools(mdesk, prec).ok, true, 'the fixture: the permission is added beside a link into a missing folder');
    eq([existsSync(`${FIX}/cfg-write/not-yet`), lst(`${mdesk}/.claude/settings.local.json`).isSymbolicLink()], [false, false],
      'a link to a settings.local.json in a folder that is not there makes no folder, and is replaced by a plain file');
  }

  /* ── the session picker and the reopen primitive ────────────────────────────
   * A desk's folder holds many conversations; the picker lists them and a
   * pick ends the desk's Claude Code and starts it again with --resume. A
   * picked conversation the board has never seen is joined at its tail, a
   * known one at its end, and a new one starts with nothing to resume. */
  console.log('\nthe session picker and reopening');
  const SESSION_B = 'bbbbbbbb-2222-3333-4444-555555555555';
  const transcriptB = transcriptOf(REPO, SESSION_B);
  writeFileSync(transcriptB, [
    JSON.stringify({ type: 'user', uuid: 'b-u1', timestamp: '2026-09-09T08:00:00Z', message: { content: 'the other conversation begins' } }),
    JSON.stringify({ type: 'assistant', uuid: 'b-a1', timestamp: '2026-09-09T08:00:05Z', message: { content: [{ type: 'text', text: 'B-TAIL-SEEN' }] } }),
    '',
  ].join('\n'));
  const sessionsGet = () => json(`/api/floor/sessions?channel=${CH}&agent=free`).then((r) => r.json());
  const askList = await json('/api/floor/sessions', { channel: CH, agent: 'free' });
  eq(askList.status, 200, 'the floor can ask a desk\'s host to list its conversations');
  eq((await askList.json()).asked, true, 'and the host is asked');
  const listed = await until(async () => { const g = await sessionsGet(); return g.at ? g : null; }, 15000);
  assert(!!listed, 'the host answers with a list, stamped with its time');
  const rowsById = Object.fromEntries((listed?.rows ?? []).map((r) => [r.id, r]));
  eq(rowsById[SESSION_ID]?.live, true, 'the conversation the desk\'s Claude Code is on is marked live');
  eq(rowsById[SESSION_ID]?.held, 'floor', 'and held by the floor');
  eq(listed?.current, SESSION_ID, 'and the board says it is the desk\'s current one');
  eq([rowsById[SESSION_B]?.title, rowsById[SESSION_B]?.known], ['the other conversation begins', false],
    'the other conversation is titled by its first prompt and the board has never heard it');
  eq((await (await json('/api/floor/sessions', { channel: CH, agent: 'free' })).json()).asked, false,
    'asked again at once, the board serves the list it has rather than walking the folder again');

  const pidBeforeB = pidIn(REPO);
  const argvAtReopen = argvLog().length;
  const reopened = await json('/api/floor/reopen', { channel: CH, agent: 'free', session_id: SESSION_B });
  eq(reopened.status, 200, 'a pick is accepted');
  eq((await reopened.json()).known, false, 'and the board says it has never seen that conversation');
  // A stray Claude Code in the same folder meanwhile, on another
  // conversation: the desk's own process is running, so nothing adopts it.
  rosterEntry(process.pid, REPO, 'stray-session', 'stray');
  const seenIds = new Set();
  for (let i = 0; i < 16; i++) { seenIds.add(deskOf(await floor(), 'free')?.hosted?.session_id ?? null); await sleep(150); }
  assert(!seenIds.has('stray-session'), `a stray session in the folder is not adopted — saw ${[...seenIds].join(', ')}`);
  assert(!!(await heldBy('free', 'floor', SESSION_B, 25000)), 'and the desk lands on the conversation that was picked');
  eq((await launchedSince(argvAtReopen)).map((l) => l.split(' ').slice(-2).join(' ')), [`--resume ${SESSION_B}`], 'its Claude Code started again with --resume of that id');
  assert(pidIn(REPO) && pidIn(REPO) !== pidBeforeB, 'a new process, the old one gone');
  dropRosterEntry(process.pid);
  assert(await until(async () => (((await turns('free')).rows ?? []).some((r) => (r.text ?? '').includes('B-TAIL-SEEN')) ? true : null), 8000),
    'a conversation the board had never seen is joined at its tail, so its recent past reaches the floor');
  appendFileSync(transcriptB, `${JSON.stringify({ type: 'assistant', uuid: 'b-a2', timestamp: new Date().toISOString(), message: { content: [{ type: 'text', text: 'B-LIVE-TURN' }] } })}\n`);
  assert(await until(async () => (((await turns('free')).rows ?? []).some((r) => (r.text ?? '').includes('B-LIVE-TURN')) ? true : null), 8000),
    'and what it says next reaches the floor');
  appendTurn({ type: 'assistant', uuid: 'a-old', timestamp: new Date().toISOString(), message: { content: [{ type: 'text', text: 'A-AFTER-LEAVING' }] } });
  // An absence has nothing to wait on, and a fixed sleep says nothing about
  // whether the host has looked since (QA's audit of 2026-11-17, finding 8).
  // So the conversation the desk is on says something after that, and the
  // floor is read once it is filed: the desk's watch has read since the
  // old conversation was written to.
  appendFileSync(transcriptB, `${JSON.stringify({ type: 'assistant', uuid: 'b-a3', timestamp: new Date().toISOString(), message: { content: [{ type: 'text', text: 'B-SAID-AFTER-A-WAS-WRITTEN' }] } })}\n`);
  assert(await until(async () => (((await turns('free')).rows ?? []).some((r) => (r.text ?? '').includes('B-SAID-AFTER-A-WAS-WRITTEN')) ? true : null), 8000),
    'the fixture: what the conversation it is on says after that reaches the floor');
  assert(!((await turns('free')).rows ?? []).some((r) => (r.text ?? '').includes('A-AFTER-LEAVING')), 'while the conversation it left is no longer followed');
  eq((await until(async () => { const g = await sessionsGet(); return g.rows?.some((r) => r.id === SESSION_B && r.known) ? g : null; }, 4000)) !== null, true,
    'the list now says the board knows that conversation');

  // Known now: reopening it again joins at the end, replaying nothing.
  const bTailCount = () => turns('free').then((t) => (t.rows ?? []).filter((r) => (r.text ?? '').includes('B-TAIL-SEEN')).length);
  const tailBefore = await bTailCount();
  await sleep(6000);   // past the listing throttle, so the reopen's own list is fresh — and past nothing else
  const pidAfterB = pidIn(REPO);
  // The conversation was left in auto mode in a terminal (Shift+Tab writes
  // this record at each turn). Started without the flag, Claude Code runs it
  // in default and asks about every tool (costmo, 2026-11-23, 0.15.0).
  appendFileSync(transcriptB, JSON.stringify({ type: 'permission-mode', permissionMode: 'auto', sessionId: SESSION_B }) + '\n');
  const argvAtSecond = argvLog().length;
  const secondPick = await json('/api/floor/reopen', { channel: CH, agent: 'free', session_id: SESSION_B });
  eq((await secondPick.json()).known, true, 'a second pick of the same conversation is one the board knows');
  assert(await until(async () => (pidIn(REPO) && pidIn(REPO) !== pidAfterB && deskOf(await floor(), 'free')?.hosted?.held === 'floor' ? true : null), 25000),
    'and the desk\'s Claude Code is started again on it');
  await sleep(WATCH_SETTLE_MS);
  eq(await bTailCount(), tailBefore, 'with nothing replayed');
  assert(launches(argvAtSecond).some((l) => l.includes(`--resume ${SESSION_B}`) && l.includes('--permission-mode auto')),
    `and in the permission mode the conversation was left in — ${JSON.stringify(launches(argvAtSecond))}`);

  // `exact`, as a meeting reopened from a phone asks (0.19.2): that
  // conversation or none. Every other reopen of one that is gone opens the
  // folder's newest instead (resumable()).
  {
    const { default: Database } = await import('better-sqlite3');
    const exactly = (sessionId) => {
      const db = new Database(DB_PATH);
      try { db.prepare(`INSERT INTO host_outbox (host_id, channel, agent, kind, payload) VALUES ('host-test-1', ?, 'free', 'reopen', ?)`).run(CH, JSON.stringify({ session_id: sessionId, exact: true, known: true })); } finally { db.close(); }
    };
    const GONE = '99999999-2222-3333-4444-555555555555';   // in no folder
    const [pidThere, argvThere] = [pidIn(REPO), argvLog().length];
    exactly(GONE);
    const refused = await until(async () => (await turnRows()).find((r) => r.code === 'conversation_gone') ?? null, 35000);
    eq(refused?.text, 'not reopened — its conversation is gone from its folder', 'asked for exactly a conversation that is gone, the host says so');
    await sleep(WATCH_SETTLE_MS);
    eq([pidIn(REPO), launches(argvThere), deskOf(await floor(), 'free')?.hosted?.session_id], [pidThere, [], SESSION_B], 'and the desk is left on the one it has: its Claude Code not ended, nothing else opened');
    exactly(SESSION_B);
    assert(await until(() => (launches(argvThere).some((l) => l.includes(`--resume ${SESSION_B}`)) ? true : null), 35000), 'one that is there is opened, asked for exactly');
    assert(!!(await heldBy('free', 'floor', SESSION_B)), 'and the desk is on it');
    await sleep(WATCH_SETTLE_MS);
  }

  // A new conversation: nothing to resume, and the desk follows the id
  // Claude Code names at the first message.
  const SESSION_NEW = '44444444-dddd-3333-4444-555555555555';
  nextFreshId(SESSION_NEW);
  // What it will run with, distinct from every other row's, so only its own
  // get_settings answer can put it on the floor.
  writeFileSync(`${FIX}/settings-applied.flag`, JSON.stringify({ model: 'claude-fable-5-2', effort: 'xhigh' }));
  const argvAtNew = argvLog().length;
  eq((await json('/api/floor/reopen', { channel: CH, agent: 'free', session_id: null })).status, 200, 'start new is accepted');
  assert(await until(() => (launches(argvAtNew).length === 1 ? true : null), 10000), 'and a Claude Code is started');
  assert(!launches(argvAtNew)[0].includes('--resume'), `with nothing to resume — ${JSON.stringify(launches(argvAtNew))}`);
  assert(launches(argvAtNew)[0].includes('--permission-mode auto'), `in auto mode: a new conversation has no mode of its own chosen (costmo, 2026-11-23) — ${JSON.stringify(launches(argvAtNew))}`);
  // Named before anybody types: Claude Code says init only at the first
  // message, and the floor's New session waited for an id for ever (costmo,
  // 2026-11-23). The host reads it from the process's roster file.
  assert(!!(await heldBy('free', 'floor', SESSION_NEW, 10000)), 'and the desk is on the new conversation before any message');
  // Its model and effort too: the selects read "model…" and "effort…" on a
  // new session while chat ran on his defaults (costmo, 2026-11-24). The
  // host asks Claude Code's get_settings (Desk.noteSettings).
  {
    const s = await until(async () => { const x = deskOf(await floor(), 'free')?.session; return x?.session_id === SESSION_NEW && x.model && x.effort ? x : null; }, 10000);
    eq([s?.model, s?.effort], ['claude-fable-5-2', 'xhigh'], 'and its model and effort are on the floor before any message, as Claude Code\'s get_settings answered them');
    assert(readFileSync(STDIN_LOG, 'utf8').includes('"subtype":"get_settings"'), 'asked of Claude Code as its get_settings request');
  }
  rmSync(`${FIX}/settings-applied.flag`, { force: true });
  eq((await chat('free', 'hello, new conversation')).status, 200, 'a message to it is taken');
  assert(!!(await heldBy('free', 'floor', SESSION_NEW)), 'and the desk follows the conversation Claude Code names');

  // A person's own choice is theirs: a defaultMode in the folder's settings
  // is left to Claude Code, which applies it (costmo, 2026-11-23: only the
  // operator's explicit choice produces prompts).
  assert(await until(async () => ((await turnRows()).some((r) => r.role === 'assistant' && r.text === 'ECHO:hello, new conversation') ? true : null), 10000), 'the fixture: its turn is over');
  await until(async () => (deskOf(await floor(), 'free')?.state === 'working' ? null : true), 5000);
  mkdirSync(`${REPO}/.claude`, { recursive: true });
  writeFileSync(`${REPO}/.claude/settings.json`, JSON.stringify({ permissions: { defaultMode: 'default' } }));
  const argvAtChosen = argvLog().length;
  eq((await json('/api/floor/reopen', { channel: CH, agent: 'free', session_id: null })).status, 200, 'with defaultMode default in the folder\'s settings, a new conversation');
  assert(await until(() => (launches(argvAtChosen).length === 1 ? true : null), 10000), 'is started');
  assert(!launches(argvAtChosen)[0].includes('--permission-mode'), `with no mode on the command line: the person's setting is Claude Code's to apply — ${JSON.stringify(launches(argvAtChosen))}`);
  rmSync(`${REPO}/.claude/settings.json`, { force: true });
  await sleep(1500);   // past the start, so the next reopen finds it idle

  // Auto not available to this Claude Code: asked for auto, it runs default
  // without a word but a status record. The host switches it to acceptEdits
  // and says so on the desk, never leaving it asking about every tool.
  writeFileSync(`${FIX}/no-auto.flag`, '1');
  const noAutoMark = await lastId();
  const stdinAtNoAuto = existsSync(STDIN_LOG) ? readFileSync(STDIN_LOG, 'utf8').length : 0;
  eq((await json('/api/floor/reopen', { channel: CH, agent: 'free', session_id: null })).status, 200, 'with auto not available, a new conversation');
  assert(await until(() => (readFileSync(STDIN_LOG, 'utf8').slice(stdinAtNoAuto).includes('"subtype":"set_permission_mode","mode":"acceptEdits"') ? true : null), 10000),
    'is switched to acceptEdits by the host, as soon as Claude Code says it fell back to default');
  assert(!!(await until(async () => (await newRows(noAutoMark)).find((r) => r.role === 'context' && /auto mode is not available.*acceptEdits/.test(r.text ?? '')) ?? null, 10000)),
    'and the desk says so, in a line from the host');
  rmSync(`${FIX}/no-auto.flag`, { force: true });
  /* ── the folder picker, and moving a desk to another floor ────────────────
   * The host lists one folder at a time, the way a file picker shows it, and
   * a bound folder taken onto another floor under its own name is moved:
   * rebound, and its window closed and reopened on the same conversation. */
  console.log('\nthe folder picker and moving a desk');
  const CH2 = 'host-test-2';
  const browsed = (path) => json(`/api/floor/browse?host_id=host-test-1${path ? `&path=${encodeURIComponent(path)}` : ''}`).then((r) => r.json());
  eq((await json('/api/floor/browse', { host_id: 'host-test-1', path: FIX })).status, 200, 'the floor can ask the host to list a folder');
  const rootList = await until(async () => { const g = await browsed(FIX); return g.at ? g : null; }, 15000);
  assert(!!rootList, 'and the host answers');
  eq(rootList?.path, FIX, 'with the folder it was asked for');
  const inRoot = Object.fromEntries((rootList?.entries ?? []).map((f) => [f.name, f]));
  eq(inRoot['repo-a']?.bound?.agent, 'free', 'a folder that is a desk says which');
  eq(inRoot['repo-elsewhere']?.other_board, 'http://localhost:9', 'one bound to another board says so');
  eq([inRoot['plain-git']?.bound ?? null, inRoot['plain-git']?.git], [null, true], 'an unbound checkout is plain, and known to be a checkout');
  assert(!inRoot['.claude'] && !inRoot['home'] === false, 'dotfolders are not listed');
  eq((await json('/api/floor/browse', { host_id: 'host-test-1', path: `${FIX}/repo-a` })).status, 200, 'and to open a folder inside it');
  const inner = await until(async () => { const g = await browsed(`${FIX}/repo-a`); return g.at ? g : null; }, 15000);
  eq([inner?.parent, inner?.self?.bound?.channel, (inner?.entries ?? []).map((f) => f.name)], [FIX, CH, ['src']], 'which says where it is, what it is bound as, and what is inside');
  mkdirSync(`${HOME}/papers`, { recursive: true });
  await json('/api/floor/browse', { host_id: 'host-test-1', path: HOME });
  const outside = await until(async () => { const g = await browsed(HOME); return g.at ? g : null; }, 15000);
  rmSync(`${HOME}/papers`, { recursive: true, force: true });
  assert(!outside?.error && (outside?.entries ?? []).some((f) => f.name === 'papers') && outside?.parent === FIX, 'a folder outside the roots lists like any other — the roots are where the host looks on its own, not a fence');
  await json('/api/floor/browse', { host_id: 'host-test-1', path: `${FIX}/no-such-folder` });
  const nowhere = await until(async () => { const g = await browsed(`${FIX}/no-such-folder`); return g.at ? g : null; }, 15000);
  assert(/no such folder/.test(nowhere?.error ?? ''), `a folder that does not exist says so — ${nowhere?.error}`);
  // The recent list is the host's last report, and a folder on it can be gone
  // by the time it is clicked. The open is let fail, and this is the sentence
  // the dialog then shows — so it has to say which path, not only that one failed.
  assert((nowhere?.error ?? '').includes(`${FIX}/no-such-folder`), 'and says which path, in the host\'s own words — what a stale recent folder shows');
  await json('/api/floor/browse', { host_id: 'host-test-1' });
  const home = await until(async () => { const g = await browsed(); return g.at && g.path === HOME ? g : null; }, 15000);
  eq(home?.path, HOME, 'and with no path named, the picker starts at the home folder');

  // A folder outside the roots, taken from the picker: bound, and the folder
  // becomes one of the host's roots so its rescan finds the desk.
  const OUT = resolve(`./data/host-outside-${process.pid}`);
  mkdirSync(OUT, { recursive: true });
  await json('/api/floor/browse', { host_id: 'host-test-1', path: resolve('./data') });
  assert(await until(async () => { const g = await browsed(resolve('./data')); return g.at && (g.entries ?? []).some((f) => f.path === OUT) ? true : null; }, 15000), 'the picker shows a folder outside the roots');
  const tookOut = await take({ host_id: 'host-test-1', path: OUT, channel: CH, agent: 'outsider', open: false });
  eq([tookOut.status, (await tookOut.json()).mode], [200, 'take'], 'and it can be taken');
  assert(await until(async () => (deskOf(await floor(), 'outsider')?.hosted?.live ? true : null), 20000), 'the host binds it and the desk registers — the roots were no fence');
  assert(/added .*host-outside-.* to this host's roots for this run/.test(host.log), 'the host added the folder to its roots, and said that ORCH_HOST_ROOTS is where to keep it');
  await json('/api/floor/desk/leave', { channel: CH, agent: 'outsider' });
  await until(async () => (deskOf(await floor(), 'outsider')?.hosted?.state === 'offline' ? true : null), 20000);
  rmSync(OUT, { recursive: true, force: true });

  // A new folder on a new floor, taken twice (costmo, 2026-12-05). First the
  // entry is gone from ~/.claude.json a moment after `claude mcp add` wrote
  // it (another Claude Code rewrote the file): the host finds it missing,
  // writes it again, and the desk registers. Then a leftover entry of this
  // board's, from a take that did not land, is replaced rather than refused
  // with "already exists".
  {
    const NEW = resolve(`./data/host-newfloor-${process.pid}`);
    mkdirSync(NEW, { recursive: true });
    await json('/api/floor/browse', { host_id: 'host-test-1', path: resolve('./data') });
    await until(async () => { const g = await browsed(resolve('./data')); return g.at && (g.entries ?? []).some((f) => f.path === NEW) ? true : null; }, 15000);
    writeFileSync(`${FIX}/mcp-lose-once.flag`, '1');
    const tookNew = await take({ host_id: 'host-test-1', path: NEW, channel: 'host-test-newfloor', agent: 'fresh-one', open: false });
    eq(tookNew.status, 200, 'a new folder on a new floor: taken');
    const onNew = async (agent) => (await floor()).channels.find((c) => c.channel === 'host-test-newfloor')?.desks.find((d) => d.agent === agent);
    assert(await until(async () => ((await onNew('fresh-one'))?.hosted?.live ? true : null), 20000), 'its entry lost from ~/.claude.json right after the add, the host writes it again and the desk registers');
    assert(/fresh-one: the local-scope entry in .*host-newfloor-.* was gone a moment after it was written .*wrote it again/.test(host.log), 'and the host says it wrote the entry again, and why');
    await json('/api/floor/desk/leave', { channel: 'host-test-newfloor', agent: 'fresh-one' });
    await until(async () => ((await onNew('fresh-one'))?.hosted?.state === 'offline' ? true : null), 20000);
    // The leftover: this board's entry for a second new folder, outside the
    // roots (so no desk shows for it), under another agent's name, as the
    // first take left the folder on his machine.
    const NEW2 = resolve(`./data/host-newfloor2-${process.pid}`);
    mkdirSync(NEW2, { recursive: true });
    await json('/api/floor/browse', { host_id: 'host-test-1', path: resolve('./data') });
    await until(async () => { const g = await browsed(resolve('./data')); return g.at && (g.entries ?? []).some((f) => f.path === NEW2) ? true : null; }, 15000);
    const cfg = localCfg();
    cfg.projects[NEW2] = { mcpServers: { orchestratinator: { type: 'http', url: `${HOST}/mcp`, headers: { 'X-Channel': 'host-test-newfloor', 'X-Agent': 'never-landed', 'X-Orchestratinator-Key': KEY } } } };
    writeFileSync(`${HOME}/.claude.json`, JSON.stringify(cfg, null, 2));
    await sleep(1500);
    assert(!(await onNew('never-landed'))?.hosted?.live, 'the fixture: the leftover entry is no desk here (outside the roots)');
    const tookAgain = await take({ host_id: 'host-test-1', path: NEW2, channel: 'host-test-newfloor', agent: 'second-try', open: false });
    eq(tookAgain.status, 200, 'taken again under another name');
    assert(await until(async () => ((await onNew('second-try'))?.hosted?.live ? true : null), 20000), 'a leftover entry of this board\'s is replaced, and the desk registers');
    assert(!/second-try: could not bind .*already exists/.test(host.log), 'never refused with "already exists in local config"');
    eq(localCfg().projects?.[NEW2]?.mcpServers?.orchestratinator?.headers?.['X-Agent'], 'second-try', 'and ~/.claude.json names the new agent');
    await json('/api/floor/desk/leave', { channel: 'host-test-newfloor', agent: 'second-try' });
    await until(async () => ((await onNew('second-try'))?.hosted?.state === 'offline' ? true : null), 20000);
    rmSync(NEW, { recursive: true, force: true });
    rmSync(NEW2, { recursive: true, force: true });
  }

  // A bound folder taken under another agent on the same floor (costmo,
  // 2026-12-07, by dialog: "Becomes new agent"): a move from the desk it
  // was. The new desk registers, the old one leaves the floor, and the
  // folder's local-scope entry names the new agent.
  {
    const REN = resolve(`./data/host-rename-${process.pid}`);
    mkdirSync(REN, { recursive: true });
    const RCH = 'host-test-rename';
    const onRen = async (agent) => (await floor()).channels.find((c) => c.channel === RCH)?.desks.find((d) => d.agent === agent);
    const shownAs = async (agent) => {
      await json('/api/floor/browse', { host_id: 'host-test-1', path: resolve('./data') });
      return until(async () => { const g = await browsed(resolve('./data')); return g.at && (g.entries ?? []).some((f) => f.path === REN && (f.bound?.agent ?? null) === agent) ? true : null; }, 15000);
    };
    await shownAs(null);
    eq((await take({ host_id: 'host-test-1', path: REN, channel: RCH, agent: 'rename-before', open: false })).status, 200, 'the fixture: a folder taken as one agent');
    assert(await until(async () => ((await onRen('rename-before'))?.hosted?.live ? true : null), 20000), 'the fixture: and its desk registers');
    assert(await shownAs('rename-before'), 'the fixture: the picker shows it bound as that agent');
    const renamed = await take({ host_id: 'host-test-1', path: REN, channel: RCH, agent: 'rename-after', open: false });
    eq([renamed.status, (await renamed.json()).mode], [200, 'move'], 'taken again under another agent on the same floor, it is a move');
    assert(await until(async () => ((await onRen('rename-after'))?.hosted?.live ? true : null), 20000), 'the desk registers under the new agent');
    assert(await until(async () => (!(await onRen('rename-before')) ? true : null), 20000), 'and the old desk leaves the floor (unseated and retired, as a move leaves the desk it was)');
    eq(localCfg().projects?.[REN]?.mcpServers?.orchestratinator?.headers?.['X-Agent'], 'rename-after', 'the folder\'s local-scope entry names the new agent');
    eq(localCfg().projects?.[REN]?.mcpServers?.orchestratinator?.headers?.['X-Channel'], RCH, 'on the same floor');
    await json('/api/floor/desk/leave', { channel: RCH, agent: 'rename-after' });
    await until(async () => ((await onRen('rename-after'))?.hosted?.state === 'offline' ? true : null), 20000);
    rmSync(REN, { recursive: true, force: true });
  }
  // A move or an import whose `claude mcp add` fails (0.19.12): the old
  // binding was taken away first and nothing put it back, so the folder was
  // bound to nothing, the desk went at the next look, and the refusal said
  // only that the new one could not be written. And an entry added by hand
  // under another server name, which a move left beside the new one: it came
  // first, so the folder was still read as the desk it had been.
  {
    const BCH = 'host-test-back';
    const onBack = async (agent) => (await floor()).channels.find((c) => c.channel === BCH)?.desks.find((d) => d.agent === agent) ?? null;
    const named = async (dir) => {
      const since = new Date().toISOString();
      await json('/api/floor/browse', { host_id: 'host-test-1', path: dir });
      return until(async () => { const g = await browsed(dir); return g.at && g.at >= since ? g : null; }, 15000);
    };
    const told = (agent) => json(`/api/floor/take?host_id=host-test-1&channel=${BCH}&agent=${agent}`).then((r) => r.json()).then((b) => b.take);
    const servers = (dir) => localCfg().projects?.[dir]?.mcpServers ?? {};
    const setServers = (dir, s) => { const c = localCfg(); c.projects[dir].mcpServers = s; writeFileSync(`${HOME}/.claude.json`, JSON.stringify(c, null, 2)); };
    const failing = (how) => (how ? writeFileSync(`${FIX}/mcp-fail-add.flag`, how) : rmSync(`${FIX}/mcp-fail-add.flag`, { force: true }));
    const moveTo = async (dir, agent) => { await named(dir); const r = await take({ host_id: 'host-test-1', path: dir, channel: BCH, agent, open: false }); return [r.status, (await r.json()).mode]; };
    const refusedAs = (agent) => until(async () => { const k = await told(agent); return k?.state === 'refused' ? k : null; }, 20000);
    const BK = realpathSync(FIX) + '/moved-back';
    mkdirSync(BK, { recursive: true });
    eq(await moveTo(BK, 'back-one'), [200, 'take'], 'the fixture: a folder taken as one agent');
    assert(await until(async () => ((await onBack('back-one'))?.hosted?.live ? true : null), 20000), 'the fixture: and its desk registers');
    // Something of the person's own in the entry, and a server beside it.
    const was = { orchestratinator: { ...servers(BK).orchestratinator, headers: { ...servers(BK).orchestratinator.headers, 'X-Mine': 'kept' } }, github: { type: 'http', url: 'http://127.0.0.1:9/mcp' } };
    setServers(BK, was);
    failing('1');
    eq(await moveTo(BK, 'back-two'), [200, 'move'], 'the fixture: moved to another agent while `claude mcp add` fails');
    const no = await refusedAs('back-two');
    eq([servers(BK).orchestratinator, servers(BK).github], [was.orchestratinator, was.github], 'a move whose add fails puts the old entry back whole, and touches nothing beside it');
    assert(/not moved to host-test-back: could not bind .*moved-back: .*this add fails, so the old binding was put back$/.test(no?.error ?? ''), `and says both: what failed, and that the old binding was put back — ${no?.error}`);
    // Named by hand under another server name, with an add that fails after
    // it wrote: the hand-named entry is as it was, and the add's is gone.
    setServers(BK, { board: was.orchestratinator });
    failing('late');
    eq(await moveTo(BK, 'back-three'), [200, 'move'], 'the fixture: the same with the entry under another server name, and an add that fails after writing');
    await refusedAs('back-three');
    eq(servers(BK), { board: was.orchestratinator }, 'an entry under another server name is left as it was by a move that fails, and what the failed add wrote is taken away');
    failing(null);
    assert((await onBack('back-one'))?.hosted?.live, 'and the desk is still there under its old name');
    eq(await moveTo(BK, 'back-four'), [200, 'move'], 'the fixture: moved again, with nothing failing');
    assert(await until(async () => ((await onBack('back-four'))?.hosted?.live && !(await onBack('back-one')) ? true : null), 20000),
      `a desk whose entry has another server name moves: the new desk registers and the old one leaves the floor — ${(await told('back-four'))?.error ?? 'no refusal'}`);
    eq(Object.entries(servers(BK)).map(([n, s]) => `${n}:${s.headers['X-Agent']}`), ['orchestratinator:back-four'], 'and the folder holds the one entry, the new one');
    await json('/api/floor/desk/leave', { channel: BCH, agent: 'back-four' });
    await until(async () => ((await onBack('back-four'))?.hosted?.state === 'offline' ? true : null), 20000);
    // An import: the entry taken out is the .mcp.json's.
    const BI = realpathSync(FIX) + '/import-back';
    mkdirSync(BI, { recursive: true });
    const file = `{\n   "mcpServers": {\n      "orchestratinator": { "type": "http", "url": "${HOST}/mcp", "headers": { "X-Channel": "${BCH}", "X-Agent": "back-file", "X-Orchestratinator-Key": "${KEY}" } },\n      "github": { "type": "http", "url": "http://127.0.0.1:9/mcp" }\n   }\n}`;
    writeFileSync(`${BI}/.mcp.json`, file);
    failing('late');
    eq(await moveTo(BI, 'back-file'), [200, 'import'], 'the fixture: a folder bound in its .mcp.json, imported while the add fails after writing');
    const noImport = await refusedAs('back-file');
    eq([readFileSync(`${BI}/.mcp.json`, 'utf8') === file, servers(BI)], [true, {}], 'an import whose add fails puts the .mcp.json back byte for byte, and leaves nothing in local scope');
    assert(/so the old binding was put back$/.test(noImport?.error ?? ''), `and says so — ${noImport?.error}`);
    failing(null);
    rmSync(BI, { recursive: true, force: true });
    rmSync(BK, { recursive: true, force: true });
  }
  {
    // One folder named two ways (0.19.11, "/var and /private/var count as
    // two folders"): a take may name a folder through a link, as a path
    // under $TMPDIR on a Mac is /var/… for /private/var/…. The host lists
    // and binds it at its real path; the board compared the desk's folder
    // with the path as typed, so the same desk taken again the way it was
    // first taken was refused as sitting at another folder, its own. A
    // second spelling under another name is a move, as for one spelling.
    const TCH = 'host-test-twin';
    const REAL = realpathSync(FIX) + '/twin-real';
    mkdirSync(REAL, { recursive: true });
    const LINK = `${FIX}/twin-link`;
    symlinkSync(REAL, LINK);
    const onTwin = async (agent) => (await floor()).channels.find((c) => c.channel === TCH)?.desks.find((d) => d.agent === agent) ?? null;
    const shownAt = async (dir) => {
      const since = new Date().toISOString();
      await json('/api/floor/browse', { host_id: 'host-test-1', path: dir });
      return until(async () => { const g = await browsed(dir); return g.at && g.at >= since ? g : null; }, 15000);
    };
    const takeAt = async (agent, path) => { const r = await take({ host_id: 'host-test-1', path, channel: TCH, agent, open: false }); const b = await r.json().catch(() => ({})); return [r.status, b.mode ?? b.code ?? null]; };
    const shown = await shownAt(LINK);
    eq(shown?.path, REAL, 'the fixture: a folder asked for through a link is listed at its real path');
    eq(await takeAt('twin-a', LINK), [200, 'take'], 'the fixture: taken through the link');
    assert(await until(async () => ((await onTwin('twin-a'))?.hosted?.live ? true : null), 20000), 'the fixture: and its desk registers');
    await shownAt(LINK);
    eq(await takeAt('twin-a', LINK), [200, 'import'], 'the same desk taken again the way it was first taken is taken, not refused as sitting at another folder');
    await shownAt(LINK);
    eq(await takeAt('twin-b', LINK), [200, 'move'], 'and under another name, through either spelling, it is a move: one folder, one desk');
    assert(await until(async () => ((await onTwin('twin-b'))?.hosted?.live && !(await onTwin('twin-a')) ? true : null), 20000), 'so the floor has one desk there');
    await json('/api/floor/desk/leave', { channel: TCH, agent: 'twin-b' });
    await until(async () => ((await onTwin('twin-b'))?.hosted?.state === 'offline' ? true : null), 20000);
    rmSync(LINK, { force: true });
    rmSync(REAL, { recursive: true, force: true });
  }

  /* ── releasing a folder from another instance ───────────────────────────────
   * A folder bound to another instance, taken here because the take names
   * the instance it is leaving (costmo, 2026-11-08; host/mcp.js has the
   * ruling). Each folder is shown by a browse first, which is how a caller
   * with no roots reaches one. What is asserted is the disk: which entries
   * went and which stayed, in both scopes, and that a refusal changed
   * nothing. "The other instance's" Claude Code in a folder is a roster
   * entry for a process this host did not start. */
  console.log('\nreleasing a folder from another instance');
  {
    const CHR = 'host-test-rel';
    const ELSE = 'http://localhost:9';
    const onRel = (f, agent) => f.channels.find((c) => c.channel === CHR)?.desks.find((d) => d.agent === agent);
    const takeOf = (agent) => json(`/api/floor/take?host_id=host-test-1&channel=${CHR}&agent=${agent}`).then((r) => r.json()).then((b) => b.take);
    const settled = (agent) => until(async () => { const t = await takeOf(agent); return t && t.state !== 'asked' ? t : null; }, 30000);
    const show = async (dir) => {
      await json('/api/floor/browse', { host_id: 'host-test-1', path: dir });
      return until(async () => { const g = await browsed(dir); return g.at && g.path === dir ? g : null; }, 15000);
    };
    const elsewhere = (agent, extra = {}) => JSON.stringify({
      mcpServers: { orchestratinator: { type: 'http', url: `${ELSE}/mcp`, headers: { 'X-Channel': CH, 'X-Agent': agent, 'X-Orchestratinator-Key': 'the-other-key' } }, ...extra },
    }, null, 2);

    // In its .mcp.json, beside another server and a third instance's entry.
    const relA = `${FIX}/rel-project`;
    mkdirSync(relA, { recursive: true });
    writeFileSync(`${relA}/.mcp.json`, elsewhere('rel-a', {
      github: { type: 'http', url: 'http://127.0.0.1:9/mcp' },
      third: { type: 'http', url: 'http://localhost:7/mcp', headers: { 'X-Channel': 'z', 'X-Agent': 'rel-a' } },
    }));
    const SESSION_REL = 'cccccccc-9999-3333-4444-555555555555';
    const relProject = `${HOME}/.claude/projects/${slugOf(relA)}`;
    mkdirSync(relProject, { recursive: true });
    writeFileSync(`${relProject}/${SESSION_REL}.jsonl`, [
      JSON.stringify({ type: 'user', uuid: 'r-u1', timestamp: '2026-11-08T08:00:00Z', message: { content: 'what it was doing on the other instance' } }),
      JSON.stringify({ type: 'assistant', uuid: 'r-a1', timestamp: '2026-11-08T08:00:05Z', message: { content: [{ type: 'text', text: 'REL-TAIL-SEEN' }] } }),
      '',
    ].join('\n'));
    const shownA = await show(relA);
    eq([shownA?.self?.other_board, shownA?.self?.bound?.agent], [ELSE, 'rel-a'], 'the host shows the folder as bound to the other instance, and as whom');
    eq((await (await json('/api/floor/folders')).json()).hosts.find((h) => h.host_id === 'host-test-1')?.release, true, 'and says it can release one');
    const unasked = await take({ host_id: 'host-test-1', path: relA, channel: CHR, agent: 'rel-a', open: false });
    eq([unasked.status, (await unasked.json()).other_board], [409, ELSE], 'unasked it is refused, with the address to confirm');
    const argvAtRel = argvLog().length;
    const relTook = await take({ host_id: 'host-test-1', path: relA, channel: CHR, agent: 'rel-a', open: false, from_board: ELSE });
    eq([relTook.status, (await relTook.json()).mode], [200, 'release'], 'named, it is taken as a release');
    eq((await settled('rel-a'))?.state, 'seated', 'and the host seats it');
    eq(Object.keys(JSON.parse(readFileSync(`${relA}/.mcp.json`, 'utf8')).mcpServers), ['github', 'third'],
      'its .mcp.json lost the entry for the instance it left, and kept the other server and the third instance\'s entry');
    const relEntry = localCfg().projects?.[relA]?.mcpServers?.orchestratinator;
    eq([relEntry?.url, relEntry?.headers], [`${HOST}/mcp`, { 'X-Channel': CHR, 'X-Agent': 'rel-a', 'X-Orchestratinator-Key': KEY }],
      'and it is bound to this instance in local scope, with this host\'s key, not the one it carried');
    assert(await until(async () => (onRel(await floor(), 'rel-a')?.hosted?.live ? true : null), 20000), 'the desk is on this instance\'s floor, hosted');
    eq(onRel(await floor(), 'rel-a')?.hosted?.session_id, SESSION_REL, 'on the conversation somebody last spoke in there — the host had never watched the folder, and read it off the disk');
    const relLog = host.log.slice(host.log.lastIndexOf('rel-a: binding'));
    assert(/releasing it from http:\/\/localhost:9/.test(relLog), 'the host log says what it released it from');
    assert(/removed orchestratinator from .*rel-project\/\.mcp\.json \(kept github, third\)/.test(relLog) && /left third in .*rel-project\/\.mcp\.json alone — it points at http:\/\/localhost:7/.test(relLog),
      'what it took out of the file, and what it left there and why');
    eq(argvLog().length, argvAtRel, 'asked to open nothing, it started no Claude Code');

    // A binding that changed between the click and the bind: the board's
    // reading is the browse, and the disk no longer says it.
    const relB = `${FIX}/rel-changed`;
    mkdirSync(relB, { recursive: true });
    writeFileSync(`${relB}/.mcp.json`, elsewhere('rel-b'));
    await show(relB);
    const moved = JSON.stringify({ mcpServers: { orchestratinator: { type: 'http', url: 'http://localhost:7/mcp', headers: { 'X-Channel': CH, 'X-Agent': 'rel-b' } } } }, null, 2);
    writeFileSync(`${relB}/.mcp.json`, moved);
    eq((await take({ host_id: 'host-test-1', path: relB, channel: CHR, agent: 'rel-b', open: false, from_board: ELSE })).status, 200, 'the board accepts a release of what it was last shown');
    const changed = await settled('rel-b');
    eq(changed?.state, 'refused', 'and the host, reading the disk, refuses it');
    assert(/^not released: .*rel-changed is bound to http:\/\/localhost:7 now, not to http:\/\/localhost:9 as it was when you asked/.test(changed?.error ?? ''), `saying what the folder is bound to now — ${changed?.error}`);
    eq(readFileSync(`${relB}/.mcp.json`, 'utf8'), moved, 'the file is as it was');
    eq(localCfg().projects?.[relB]?.mcpServers ?? null, null, 'and nothing was bound');

    // In local scope under a name of somebody's own, with the other
    // instance's Claude Code running in the folder. Seated here on a new
    // conversation, as a move between floors is: that one's conversation is
    // never resumed beside it. Its own host lets it go when it reads the
    // folder's new binding (below, this host as the one being left).
    const relC = `${FIX}/rel-local`;
    mkdirSync(relC, { recursive: true });
    {
      const cfg = localCfg();
      cfg.projects[relC] = { mcpServers: { oldboard: { type: 'http', url: `${ELSE}/mcp`, headers: { 'X-Channel': CH, 'X-Agent': 'rel-c', 'X-Orchestratinator-Key': 'the-other-key' } } } };
      writeFileSync(`${HOME}/.claude.json`, JSON.stringify(cfg, null, 2));
    }
    const SESSION_OTHER = 'ffffffff-9999-3333-4444-555555555555';
    const otherOne = spawn('sleep', ['120'], { stdio: 'ignore' });
    rosterEntry(otherOne.pid, relC, SESSION_OTHER, 'the other instance\'s');
    eq((await show(relC))?.self?.bound?.scope, 'local', 'the folder is shown, bound elsewhere in local scope');
    const argvAtRelC = argvLog().length;
    eq((await take({ host_id: 'host-test-1', path: relC, channel: CHR, agent: 'rel-c', from_board: ELSE })).status, 200, 'a release of a folder with another instance\'s Claude Code in it is accepted');
    eq((await settled('rel-c'))?.state, 'seated', 'it is seated');
    eq(Object.keys(localCfg().projects?.[relC]?.mcpServers ?? {}), ['orchestratinator'], 'the entry it carried under another name is gone from local scope, and this instance\'s is there');
    eq(localCfg().projects?.[relC]?.mcpServers?.orchestratinator?.url, `${HOST}/mcp`, 'pointing here');
    assert(/removed the local-scope entry "oldboard" in .*rel-local, which pointed at http:\/\/localhost:9/.test(host.log), 'the host says which entry it removed, by its name');
    assert(!!(await until(async () => (onRel(await floor(), 'rel-c')?.hosted?.held === 'floor' ? true : null), 20000)), 'its own Claude Code is started there');
    const relArgv = await until(() => { const l = launches(argvAtRelC); return l.length ? l : null; }, 8000) ?? [];
    assert(relArgv.length === 1 && !relArgv[0].includes('--resume'), `on a new conversation, never the other instance's — ${JSON.stringify(relArgv)}`);
    otherOne.kill();
    dropRosterEntry(otherOne.pid);
    await sleep(WATCH_SETTLE_MS);

    // And the other side of a release: this host as the one being left.
    // Another instance's host rebinds the folder, and this one learns of it
    // at its next rescan, a heartbeat (60 s here) later, unless it looks.
    // Measured with two real hosts before it looked (task 292): the
    // instance that was left received the new conversation for 40 s. It
    // looks at two moments, and each is staged as that other host would
    // leave things: the local-scope entry pointing elsewhere.
    const rebindAway = (dir) => {
      const cfg = localCfg();
      cfg.projects[dir].mcpServers.orchestratinator.url = `${ELSE}/mcp`;
      writeFileSync(`${HOME}/.claude.json`, JSON.stringify(cfg, null, 2));
    };
    const relTurns = (agent) => json(`/api/floor/turns?channel=${CHR}&agent=${agent}`).then((r) => r.json()).then((b) => b.rows ?? []);
    // Work arriving for the desk: nothing is started or sent in a folder
    // that answers to another instance now.
    rebindAway(relA);
    const argvAtGone = argvLog().length;
    await json('/api/floor/chat', { channel: CHR, agent: 'rel-a', text: 'are you still here' });
    const goneTurn = await until(async () => (await relTurns('rel-a')).find((t) => t.role === 'error' && /^not done: /.test(t.text ?? '')) ?? null, 15000);
    assert(/^not done: .*rel-project is bound to http:\/\/localhost:9 now, not host-test-rel\/rel-a on this instance/.test(goneTurn?.text ?? ''), `a message for a desk whose folder has been released elsewhere is refused on the desk, in what the disk says — ${goneTurn?.text}`);
    assert(await until(async () => (onRel(await floor(), 'rel-a')?.hosted?.state === 'offline' ? true : null), 10000), 'and the desk is let go at once, not at the next heartbeat');
    eq(argvLog().length, argvAtGone, 'no Claude Code was started in that folder');
    // A Claude Code coming up in the folder: the one the other host starts.
    // Found by its folder like any other, and must not be followed. The
    // folder is rebound in the same moment it comes up, and not before: the
    // heartbeat's rescan drops a desk whose folder is bound elsewhere too, and
    // given time it does it first (seen as a race in this case, 2026-11-18/19).
    const SESSION_THEIRS = 'dddddddd-9999-3333-4444-555555555555';
    assert(!!(await quitByHand(relC, 'rel-c', CHR)), 'the fixture: this host\'s Claude Code for the desk has ended');
    const relLogFrom = host.log.length;
    rebindAway(relC);
    rosterEntry(process.pid, relC, SESSION_THEIRS, 'theirs');
    const relSeen = await until(() => (/rel-c: .*rel-local is bound to http:\/\/localhost:9 now \(a window came up in its folder\) — letting the desk go/.test(host.log) ? true : null), 10000);
    assert(relSeen, 'a Claude Code that comes up in a folder released elsewhere is not this desk\'s: the host reads the binding and lets the desk go');
    if (!relSeen) {
      const said = host.log.slice(relLogFrom);
      if (/dropped desk host-test-rel\/rel-c .*\(heartbeat\)/.test(said)) console.log('    the heartbeat\'s rescan dropped rel-c before the watch looked: a race in this case, not a fault in the watch');
      console.log(`    the host's log from the staging on:\n${said.split('\n').map((l) => `      ${l}`).join('\n')}`);
    }
    assert(await until(async () => (onRel(await floor(), 'rel-c')?.hosted?.state === 'offline' ? true : null), 10000), 'the desk goes offline here within the watch, not the heartbeat');
    {
      const { default: Database } = await import('better-sqlite3');
      const db = new Database(DB_PATH, { readonly: true });
      const theirs = db.prepare(`SELECT COUNT(*) AS n FROM agent_sessions WHERE session_id = ?`).get(SESSION_THEIRS).n + db.prepare(`SELECT COUNT(*) AS n FROM turns WHERE session_id = ?`).get(SESSION_THEIRS).n;
      db.close();
      eq(theirs, 0, 'and nothing of the other instance\'s conversation reached this one');
    }

    // Put away: both desks left, the roster as it was.
    dropRosterEntry(process.pid);
    for (const agent of ['rel-a', 'rel-c']) {
      await json('/api/floor/desk/leave', { channel: CHR, agent });
      await until(async () => (onRel(await floor(), agent)?.hosted?.state === 'offline' ? true : null), 20000);
    }
    for (const d of [relA, relB, relC]) rmSync(d, { recursive: true, force: true });
    rmSync(relProject, { recursive: true, force: true });
    await json('/api/floor/rescan', {});
    await sleep(WATCH_SETTLE_MS);
  }

  // Move: free's folder onto another floor, under its own name. Its Claude
  // Code runs on the conversation it is on, and keeps the headers it started
  // with, so the move ends it, and the new floor gets a NEW conversation
  // (#24 Decided 2, costmo 2026-11-03: "A new session should be started
  // instead"). The one it was on stays in its folder.
  const argvBeforeMoveReopen = argvLog().length;
  eq((await json('/api/floor/reopen', { channel: CH, agent: 'free', session_id: SESSION_ID })).status, 200, 'the fixture: free is put back on its first conversation');
  assert(!!(await heldBy('free', 'floor', SESSION_ID)), 'the desk to move is on a known conversation, held by the floor');
  // The reopen's own launch, waited for before the move's count starts:
  // "held by the floor" can already be true from before it, and its line
  // landing after the baseline read as the move resuming (QA, msg 4113).
  await until(() => (launches(argvBeforeMoveReopen).some((l) => l.includes(`--resume ${SESSION_ID}`)) ? true : null), 8000);
  await sleep(WATCH_SETTLE_MS);
  const SESSION_MOVED = 'eeeeeeee-2222-3333-4444-555555555555';
  const pidBeforeMove = pidIn(REPO);
  const argvAtMove = argvLog().length;
  nextFreshId(SESSION_MOVED);
  const movedOut = await take({ host_id: 'host-test-1', path: REPO, channel: CH2, agent: 'free' });
  eq([movedOut.status, (await movedOut.json()).mode], [200, 'move'], 'taking it onto another floor under its own name is a move');
  eq((await take({ host_id: 'host-test-1', path: REPO, channel: CH2, agent: 'renamed', seat: true })).status, 400, 'and New desk here under another name is refused — it is the folder\'s own agent\'s');
  const onNewFloor = (f) => f.channels.find((c) => c.channel === CH2)?.desks.find((d) => d.agent === 'free');
  assert(await until(async () => (onNewFloor(await floor())?.hosted?.live ? true : null), 30000), 'the desk appears on the new floor, hosted');
  assert(/free: bound .*repo-a in local scope/.test(host.log) && /moving it from host-test\/free/.test(host.log), 'the host rebound the folder and said where from');
  assert(await until(async () => (onNewFloor(await floor())?.hosted?.held === 'floor' && pidIn(REPO) && pidIn(REPO) !== pidBeforeMove ? true : null), 30000),
    'one move seats it there with a Claude Code of its own, the old one ended — no second Take a desk (#24 Decided 1)');
  const moveArgv = await launchedSince(argvAtMove);
  assert(moveArgv.length === 1 && !moveArgv[0].includes('--resume'), `on a new conversation: started with nothing to resume (#24 Decided 2) — ${JSON.stringify(moveArgv)}`);
  eq((await json('/api/floor/chat', { channel: CH2, agent: 'free', text: 'hello from the new floor' })).status, 200, 'a message on the new floor is taken');
  assert(!!(await heldBy('free', 'floor', SESSION_MOVED, 15000, CH2)), 'and the desk follows the conversation Claude Code names');
  // Nothing pins the conversation it left to the new floor: a `bound` naming
  // it is filed as that conversation's session on the new desk, and the row
  // stays — the floor would then hold a conversation that never ran there.
  {
    const { default: Database } = await import('better-sqlite3');
    const db = new Database(DB_PATH, { readonly: true });
    const onNew = db.prepare(`SELECT session_id FROM agent_sessions WHERE channel = ? AND agent = ?`).all(CH2, 'free').map((r) => r.session_id);
    // A red reads the rows itself: by the time anybody looks they are gone
    // with the run's database (CLAUDE.md, Tests, the six sightings).
    const read = !onNew.includes(SESSION_ID) ? null : {
      row: db.prepare(`SELECT channel, agent, started_at, updated_at, ended_at, transcript FROM agent_sessions WHERE session_id = ?`).get(SESSION_ID),
      clock: db.prepare(`SELECT datetime('now') AS t`).get().t,
      turns: db.prepare(`SELECT id, channel, agent, role, tool_name, created_at, substr(text, 1, 60) AS text FROM turns WHERE session_id = ? ORDER BY id DESC LIMIT 8`).all(SESSION_ID),
    };
    db.close();
    assert(!read, `the new floor holds no session row for the conversation it left — ${JSON.stringify(onNew)}`);
    if (read) {
      const say = (l) => console.log(`      · ${l}`);
      say(`the row, read at ${read.clock} by the board's clock: ${JSON.stringify(read.row)}`);
      say(`the newest turns filed under that id (${read.turns.length}, newest first):`);
      for (const t of read.turns) say(`  ${JSON.stringify(t)}`);
      say('the host log from the move on:');
      for (const l of host.log.slice(host.log.lastIndexOf('moving it from host-test/free')).split('\n').filter(Boolean).slice(0, 40)) say(`  ${l.slice(0, 200)}`);
    }
  }
  const turnsOnNew = await json(`/api/floor/turns?channel=${CH2}&agent=free`).then((r) => r.json());
  eq((turnsOnNew.rows ?? []).filter((r) => r.role === 'error').map((r) => r.text), [], 'its chat on the new floor does not open on a refusal (#24 Decided 2)');
  await json('/api/floor/sessions', { channel: CH2, agent: 'free' });
  const leftBehind = await until(async () => { const g = await json(`/api/floor/sessions?channel=${CH2}&agent=free`).then((r) => r.json()); return g.at && (g.rows ?? []).some((r) => r.id === SESSION_ID) ? g : null; }, 15000);
  assert(!!leftBehind, 'the conversation it was on stays in its folder — the session picker on the new floor lists it (#24 Decided 2)');
  eq(deskOf(await floor(), 'free') ?? null, null, 'and its seat has left the old floor');
  eq(localCfg().projects?.[REPO]?.mcpServers?.orchestratinator?.headers?.['X-Channel'], CH2, 'the binding on disk names the new floor');

  // And back: a move again, on a new conversation again.
  const argvAtBack = argvLog().length;
  const back = await take({ host_id: 'host-test-1', path: REPO, channel: CH, agent: 'free' });
  eq((await back.json()).mode, 'move', 'moving it back is a move too');
  assert(!!(await heldBy('free', 'floor', undefined, 30000)), 'and it is home, held by the floor');
  const backArgv = await until(() => { const l = launches(argvAtBack); return l.length ? l : null; }, 8000) ?? [];
  assert(backArgv.length === 1 && !backArgv[0].includes('--resume'), `started with nothing to resume, like the move out — ${JSON.stringify(backArgv)}`);
  await sleep(WATCH_SETTLE_MS);

  // A move whose Claude Code is not running opens on the agent's last
  // conversation, as it always has (#24 Decided 3, costmo 2026-11-03: "Last
  // conversation"): there is no running one to end, and nothing to diverge.
  eq((await json('/api/floor/reopen', { channel: CH, agent: 'free', session_id: SESSION_ID })).status, 200, 'the fixture: home on its first conversation');
  assert(!!(await heldBy('free', 'floor', SESSION_ID)), 'the fixture: on it');
  assert(!!(await quitByHand()), 'with its Claude Code quit by hand, the desk is held by nobody');
  const argvAtClosed = argvLog().length;
  eq((await (await take({ host_id: 'host-test-1', path: REPO, channel: CH2, agent: 'free' })).json()).mode, 'move', 'moving a desk whose Claude Code is not running is a move');
  assert(!!(await heldBy('free', 'floor', SESSION_ID, 30000, CH2)), 'it opens on the new floor, on its last conversation (#24 Decided 3)');
  const closedArgv = await until(() => { const l = launches(argvAtClosed); return l.length ? l : null; }, 8000) ?? [];
  assert(closedArgv.length === 1 && closedArgv[0].includes(`--resume ${SESSION_ID}`), `resumed by its id, not started fresh — ${JSON.stringify(closedArgv)}`);

  // A conversation open in another app: a Claude Code the host does not run,
  // on the desk's conversation. A move never resumes that conversation beside
  // it (two processes on one transcript diverge without a word): the new
  // floor gets a new one, and the editor's chat follows the binding on its own.
  assert(!!(await quitByHand(REPO, 'free', CH2)), 'its Claude Code quit by hand again');
  const editor2 = spawn('sleep', ['120'], { stdio: 'ignore' });
  rosterEntry(editor2.pid, REPO, SESSION_ID, 'an editor');
  assert(!!(await heldBy('free', 'editor', undefined, 8000, CH2)), 'and the conversation is open in an editor');
  const argvAtEditor = argvLog().length;
  const editorMove = await take({ host_id: 'host-test-1', path: REPO, channel: CH, agent: 'free' });
  eq([editorMove.status, (await editorMove.json()).mode], [200, 'move'], 'a desk an editor holds can be moved');
  assert(await until(() => (launches(argvAtEditor).length ? true : null), 20000), 'and the desk gets a Claude Code on the floor it moved to');
  assert(launches(argvAtEditor).every((l) => !l.includes(`--resume ${SESSION_ID}`)), `never a second copy of the editor's conversation — ${JSON.stringify(launches(argvAtEditor))}`);
  editor2.kill();
  dropRosterEntry(editor2.pid);

  // A Claude Code in the middle of a turn is not moved (#24 Don't break),
  // even one running no tool: the board reads the turn from the host.
  // The board names the picked conversation as soon as it is asked, with the
  // old Claude Code still running, so "held, on it" is true before the
  // change. A message in that half second was refused: the editor closed just
  // above was still in the host's last look ("open in another app"), nobody
  // read the refusal, and some sixty rows cascaded (0.16.3's gate, and four
  // runs of five on 2026-12-13). So the new process is waited for.
  const argvAtHome = argvLog().length;
  eq((await json('/api/floor/reopen', { channel: CH, agent: 'free', session_id: SESSION_ID })).status, 200, 'the fixture: home on its first conversation');
  assert(await until(() => (launches(argvAtHome).some((l) => l.includes(`--resume ${SESSION_ID}`)) ? true : null), 20000), 'the fixture: its Claude Code started on it');
  assert(!!(await heldBy('free', 'floor', SESSION_ID)), 'the fixture: on it');
  await sleep(WATCH_SETTLE_MS);
  const quietSeen = () => stdinRecords().filter((r) => r.text === 'QUIET 4000').length;
  const quietDone = async () => (await turnRows()).filter((r) => r.text === 'QUIET-DONE').length;
  const [quiet0, quietDone0] = [quietSeen(), await quietDone()];
  const quietSent = await chat('free', 'QUIET 4000');
  assert(quietSent.status === 200, `the fixture: the turn's message is taken${quietSent.status === 200 ? '' : ` — ${JSON.stringify(await quietSent.json())}`}`);
  await until(() => (quietSeen() > quiet0 ? true : null));
  await sleep(300);
  const errorIds = async (ch) => new Set(((await json(`/api/floor/turns?channel=${ch}&agent=free`).then((r) => r.json())).rows ?? []).filter((r) => r.role === 'error').map((r) => r.id));
  const [errorsHereBefore, errorsThereBefore] = [await errorIds(CH), await errorIds(CH2)];
  const workingPid = pidIn(REPO);
  assert(await until(async () => (deskOf(await floor(), 'free')?.working ? true : null), 5000), 'the fixture: the board reads the turn');
  eq((await take({ host_id: 'host-test-1', path: REPO, channel: CH2, agent: 'free' })).status, 409, 'the board refuses the move mid-turn');
  eq([...(await errorIds(CH2))].filter((id) => !errorsThereBefore.has(id)), [], 'and nothing is said for a desk on the floor it did not reach');
  eq(pidIn(REPO), workingPid, 'and the working Claude Code is left exactly as it was');
  eq(localCfg().projects?.[REPO]?.mcpServers?.orchestratinator?.headers?.['X-Channel'], CH, 'and the binding is not touched');
  assert(await until(async () => ((await quietDone()) > quietDone0 ? true : null), 10000), 'the fixture: its turn ends');
  await sleep(WATCH_SETTLE_MS);
  console.log('\nreading a conversation whole');
  const SESSION_C = 'cccccccc-2222-3333-4444-555555555555';
  const cPath = `${HOME}/.claude/projects/${slug()}/${SESSION_C}.jsonl`;
  const rec = (o) => JSON.stringify(o);
  writeFileSync(cPath, [
    rec({ type: 'user', uuid: 'c1', timestamp: '2026-09-08T09:00:00Z', message: { content: [{ type: 'text', text: '<ide_opened_file>z.js</ide_opened_file>' }, { type: 'text', text: 'C-FIRST-WORDS' }] } }),
    rec({ type: 'assistant', uuid: 'c2', timestamp: '2026-09-08T09:00:02Z', message: { content: [{ type: 'thinking', thinking: 'C-A-THOUGHT' }, { type: 'text', text: 'C-REPLY-ONE' }, { type: 'tool_use', name: 'Bash', input: { command: 'ls C-DIR' } }] } }),
    rec({ type: 'user', uuid: 'c3', timestamp: '2026-09-08T09:00:10Z', message: { content: 'C-SECOND-WORDS' } }),
    rec({ type: 'assistant', uuid: 'c4', timestamp: '2026-09-08T09:00:20Z', message: { content: [{ type: 'text', text: 'C-LAST-WORD' }] } }),
    '',
  ].join('\n'));
  mkdirSync(`${cPath.slice(0, -'.jsonl'.length)}/subagents`, { recursive: true });
  writeFileSync(`${cPath.slice(0, -'.jsonl'.length)}/subagents/agent-s1.jsonl`,
    `${rec({ type: 'assistant', uuid: 'cs1', isSidechain: true, timestamp: '2026-09-08T09:00:05Z', message: { content: [{ type: 'text', text: 'C-SUBAGENT-SEARCHING' }] } })}\n`);
  writeFileSync(`${cPath.slice(0, -'.jsonl'.length)}/subagents/agent-s1.meta.json`, JSON.stringify({ description: 'Find the C thing', agentType: 'Explore' }));
  const readGetC = (id = SESSION_C, extra = '') => json(`/api/floor/read?channel=${CH}&agent=free&session=${id}${extra}`).then((r) => r.json());
  // Its Claude Code running and between turns, so History below has an open
  // conversation of the desk's own to say a word about.
  const wakeForRead = await lastId();
  await chat('free', 'awake for the reading');
  assert(await until(async () => ((await newRows(wakeForRead)).some((r) => r.text === 'ECHO:awake for the reading') && deskOf(await floor(), 'free')?.working === false ? true : null), 15000), 'the fixture: the desk\'s Claude Code is running, its turn over');
  const deskBeforeRead = deskOf(await floor(), 'free')?.hosted;
  const pidBeforeRead = pidIn(REPO);
  const argvBeforeRead = argvLog().length;
  const askedRead = await json('/api/floor/read', { channel: CH, agent: 'free', session_id: SESSION_C });
  eq(askedRead.status, 200, 'the floor can ask a desk\'s host to read one of its conversations whole');
  const whole = await until(async () => { const g = await readGetC(); return g.done ? g : null; }, 15000);
  assert(!!whole && !whole.error, `and the host answers with all of it — ${whole?.error ?? `${whole?.total} turns`}`);
  eq((whole?.rows ?? []).map((r) => `${r.role}|${r.text}|${r.via ?? ''}`), [
    'context|<ide_opened_file>z.js</ide_opened_file>|', 'user|C-FIRST-WORDS|', 'thinking|C-A-THOUGHT|', 'assistant|C-REPLY-ONE|', 'tool|Bash: ls C-DIR|',
    'assistant|C-SUBAGENT-SEARCHING|Find the C thing', 'user|C-SECOND-WORDS|', 'assistant|C-LAST-WORD|',
  ], 'from its first word to its last, in the order things were said: the injected context, a thought, a tool call, and the subagent\'s words under its description, between the turns either side of it');
  eq([whole?.rows?.[1]?.created_at, whole?.rows?.at(-1)?.created_at], ['2026-09-08T09:00:00Z', '2026-09-08T09:00:20Z'], 'each dated when it was said');
  assert(new RegExp(`free: read ${SESSION_C} whole for the floor — 8 turns`).test(host.log), 'the host log says what it read');
  eq((await readGetC(SESSION_C, '&from=3&limit=2')).rows.map((r) => r.text), ['C-REPLY-ONE', 'Bash: ls C-DIR'], 'eight turns at three to a page arrived as one conversation, and can be read back in pages');
  const deskAfterRead = deskOf(await floor(), 'free')?.hosted;
  eq([deskAfterRead?.session_id, deskAfterRead?.held, pidIn(REPO), argvLog().length], [deskBeforeRead?.session_id, deskBeforeRead?.held, pidBeforeRead, argvBeforeRead],
    'and nothing moved: the desk is on the conversation it was on, in the window it was in, and no window was opened or closed — reading is not resuming');
  await sleep(WATCH_SETTLE_MS);
  const afterRead = (await json(`/api/floor/turns?channel=${CH}&agent=free&limit=500`).then((r) => r.json())).rows ?? [];
  // By what was read, not by a count: the desk's own turns from the section
  // before can still be arriving (the relay's lag under load), and a count
  // read them as the read's (QA's runs and this one, 80 → 128 with none of C).
  const fromC = afterRead.filter((r) => r.session_id === SESSION_C || /C-(FIRST-WORDS|REPLY-ONE|SECOND-WORDS|LAST-WORD|SUBAGENT-SEARCHING|A-THOUGHT)/.test(r.text ?? ''));
  eq(fromC.map((r) => r.text), [], 'nor did any of it become the desk\'s own turns');
  await json('/api/floor/read', { channel: CH, agent: 'free', session_id: 'no-such-conversation' });
  const missing = await until(async () => { const g = await readGetC('no-such-conversation'); return g.done ? g : null; }, 15000);
  assert(/no conversation no-such-conversation in .*repo-a/.test(missing?.error ?? ''), `a conversation that is not in the desk's folder is said as that, naming the folder — ${missing?.error}`);

  /* ── history across every desk (issue #8, Remaining 2 and 3) ───────────────
   * The recent list and the search are both read off the transcripts in the
   * desks' folders by the real host — the search in a process of its own —
   * and come back as events. The fixture conversation above has a word only
   * the person said, one only the agent said, one only in a tool call, one
   * only in a thought and one only in a subagent's transcript, so each
   * choice of what a search covers has a hit that proves it. */
  {
    console.log('\nhistory across every desk');
    const hGet = (path) => json(`/api/floor/history/${path}`).then((r) => r.json());
    const search = async (query, deep = false) => {
      const asked = await (await json('/api/floor/history/search', { query, deep })).json();
      return until(async () => { const g = await hGet(`search?id=${asked.id}`); return g.done ? g : null; }, 20000);
    };
    // Another app's Claude Code on C meanwhile, for the word History says of
    // an open conversation.
    const DESKS = deskBeforeRead?.session_id;
    const heldAs = (rows, id) => { const r = rows?.find((x) => x.id === id); return r ? [r.live, r.held] : null; };
    rosterEntry(process.pid, REPO, SESSION_C, 'c-in-an-editor');
    const askedRecent = await (await json('/api/floor/history/recent', {})).json();
    eq(askedRecent.asked, ['Test Mac'], 'the floor asks the host for its recent conversations');
    const rec = await until(async () => { const g = await hGet('recent'); return g.hosts.find((h) => h.host_id === 'host-test-1')?.at ? g : null; }, 15000);
    const recC = rec?.rows.find((r) => r.id === SESSION_C);
    eq([recC?.channel, recC?.agent, recC?.title, recC?.started_at, recC?.last_at, recC?.host], [CH, 'free', 'C-FIRST-WORDS', '2026-09-08T09:00:00Z', '2026-09-08T09:00:20Z', 'Test Mac'],
      'and the host answers with every desk\'s conversations, each naming its desk, with the title and times its own transcript gives');
    const order = (rec?.rows ?? []).map((r) => Date.parse(r.last_at ?? r.modified_at));
    assert(order.length >= 3 && order.every((t, i) => i === 0 || order[i - 1] >= t), `most recently spoken in first — ${rec?.rows.map((r) => r.id.slice(0, 8)).join(', ')}`);
    eq(new Set((rec?.rows ?? []).map((r) => `${r.channel}/${r.agent}/${r.id}`)).size, rec?.rows.length, 'each conversation once, under the one desk its folder is');

    eq([heldAs(rec?.rows, DESKS), heldAs(rec?.rows, SESSION_C)], [[true, 'floor'], [true, 'editor']],
      'the conversation the desk is on is the floor\'s in the recent list, and one another app has open is the editor\'s (0.19.12)');

    let got = await search('c-last-word');
    eq([heldAs(got?.rows, SESSION_C), heldAs((await search('awake for the reading'))?.rows, DESKS)], [[true, 'editor'], [true, 'floor']], 'and in a search the same');
    dropRosterEntry(process.pid);
    eq([got?.rows.map((r) => `${r.id}:${r.channel}/${r.agent}:${r.hits}`), got?.rows[0]?.snippets.map((sn) => `${sn.role}|${sn.text}`)], [[`${SESSION_C}:${CH}/free:1`], ['assistant|C-LAST-WORD']],
      'a search finds what the agent said, whatever the case it is typed in, and quotes it');
    const hostLine = got?.hosts.find((h) => h.host_id === 'host-test-1');
    assert(hostLine?.at && hostLine.files >= 3 && Number.isInteger(hostLine.ms) && !hostLine.error, `saying which host answered, over how many transcripts, in how long — ${hostLine?.files} files, ${hostLine?.ms} ms`);
    assert(/search: "c-last-word" — 1 conversation in \d+ files/.test(host.log), 'the host log says what was searched for and what it found');
    got = await search('C-SECOND-WORDS');
    eq(got?.rows.map((r) => `${r.id}:${r.snippets[0]?.role}`), [`${SESSION_C}:user`], 'and what the person said');
    eq([(await search('ls C-DIR'))?.rows.length, (await search('C-A-THOUGHT'))?.rows.length, (await search('C-SUBAGENT-SEARCHING'))?.rows.length], [0, 0, 0],
      'a word that is only in a tool call, only in a thought, or only in a subagent\'s transcript is not found by a plain search — that is the stated half');
    got = await search('ls C-DIR', true);
    eq(got?.rows.map((r) => `${r.id}:${r.snippets[0]?.role}:${r.snippets[0]?.text}`), [`${SESSION_C}:tool:Bash ls C-DIR`], 'with tool calls and thinking included it is: the tool call, by its name and what it was given');
    eq((await search('C-A-THOUGHT', true))?.rows.map((r) => r.snippets[0]?.role), ['thinking'], 'the thought');
    got = await search('c-subagent-searching', true);
    eq(got?.rows.map((r) => `${r.snippets[0]?.role}|${r.snippets[0]?.via}`), ['assistant|Find the C thing'], 'and the subagent\'s words, under its description');
    {
      // 0.19.8 F2: a match longer than the preview's 160 characters.
      const { snippetOf } = await import('../host/history.js');
      const long = 'x'.repeat(300) + 'MATCH-' + 'y'.repeat(200) + 'z'.repeat(300);
      const sn = snippetOf(long, 300, 206);
      assert(sn.startsWith('…MATCH-'), 'a History match longer than its preview starts the preview, not cut out of it', sn.slice(0, 40));
      // Whole, or the page finds no match in it to mark (0.19.12).
      eq(sn, `…MATCH-${'y'.repeat(200)}…`, 'and is in it whole, with nothing beside it');
      const short = snippetOf('a'.repeat(300) + 'hit' + 'b'.repeat(300), 300, 3);
      assert(short.includes('hit') && short.indexOf('hit') > 60, 'and one that fits is still centred', short);
    }
    eq((await search('zz-no-such-words-anywhere'))?.rows, [], 'a search that finds nothing answers with nothing, and is still an answer');
    // The module itself, run the way the host runs it — its own process, asked
    // on stdin — with one folder named twice, as a board's table of every desk
    // a folder has ever been would name it.
    const twice = JSON.parse(execFileSync(process.execPath, ['host/history.js'], {
      input: JSON.stringify({ query: 'c-last-word', deep: false, desks: [{ channel: CH, agent: 'free', cwd: REPO }, { channel: 'another-floor', agent: 'same-folder', cwd: REPO }] }),
      env: { ...process.env, HOME, ORCH_HOST_CLAUDE: `${FIX}/claude` },
      encoding: 'utf8',
    }));
    eq([twice.rows.map((r) => `${r.channel}/${r.agent}`), twice.files], [[`${CH}/free`], rec?.rows.filter((r) => r.agent === 'free').length],
      'a folder named twice is read once and its conversations listed once, under the first desk to name it — not every file twice and every result twice over');
    // Past its limit a list is cut, and it is cut after it is put in order:
    // the fixture's conversation C is the newest *file* and the one spoken in
    // longest ago, so a list cut in file order would keep exactly the wrong one.
    const ask = (body) => JSON.parse(execFileSync(process.execPath, ['host/history.js'], {
      input: JSON.stringify({ desks: [{ channel: CH, agent: 'free', cwd: REPO }], ...body }),
      env: { ...process.env, HOME, ORCH_HOST_CLAUDE: `${FIX}/claude` }, encoding: 'utf8',
    }));
    const newestSpoken = rec?.rows.filter((r) => r.agent === 'free')[0]?.id;
    assert(newestSpoken && newestSpoken !== SESSION_C, `the conversation spoken in most recently is not the newest file — ${newestSpoken?.slice(0, 8)}`);
    eq(ask({ op: 'recent', max: 1 }).rows.map((r) => r.id), [newestSpoken], 'a recent list cut to its limit keeps the conversations spoken in most recently, not the files written most recently');
    // "on" is in what the person said in C ("C-SECOND-WORDS") and in a
    // conversation spoken in since ("the other conversation begins").
    const both = ask({ query: 'on' }).rows.map((r) => r.id);
    assert(both.includes(SESSION_C) && both.length >= 2 && both[0] !== SESSION_C, `a search that finds C and a conversation spoken in since lists the later one first — ${both.map((id) => id.slice(0, 8)).join(', ')}`);
    eq(ask({ query: 'on', max: 1 }).rows.map((r) => r.id), [both[0]], 'and cut to its limit it keeps that one, not the newest file');
    // One transcript too long to be a string (1.5 GB measured) is left out of
    // a search and the rest are answered (0.19.12). The read is stood in for,
    // by a module loaded first: a file that size has no place in a suite.
    const tooLong = `${FIX}/too-long.mjs`;
    writeFileSync(tooLong, `import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
// The bytes of that file, told by where they were read into: a string of them is what cannot be made.
// Only readTranscript makes one of the whole file; its first and last lines are read as ever.
const { openSync, readSync } = fs; const fds = new Set(); const theirs = new WeakSet();
fs.openSync = (p, ...a) => { const fd = openSync(p, ...a); if (String(p).endsWith(process.env.TOO_LONG)) fds.add(fd); else fds.delete(fd); return fd; };
fs.readSync = (fd, buf, ...a) => { const n = readSync(fd, buf, ...a); if (fds.has(fd)) theirs.add(buf); return n; };
const text = Buffer.prototype.toString;
Buffer.prototype.toString = function (...a) {
  if (theirs.has(this) && new Error().stack.includes('readTranscript')) throw Object.assign(new Error('Cannot create a string longer than 0x1fffffe8 characters'), { code: 'ERR_STRING_TOO_LONG' });
  return text.apply(this, a);
};
syncBuiltinESMExports();
`);
    const without = (name, body) => {
      const r = spawnSync(process.execPath, ['--import', pathToFileURL(tooLong).href, 'host/history.js'], {
        input: JSON.stringify({ desks: [{ channel: CH, agent: 'free', cwd: REPO }], ...body }),
        env: { ...process.env, HOME, ORCH_HOST_CLAUDE: `${FIX}/claude`, TOO_LONG: name }, encoding: 'utf8',
      });
      try { return JSON.parse(r.stdout); } catch { return { error: r.stderr.trim().split('\n').pop() }; }
    };
    const all = ask({ query: 'on' });
    const rest = without(`${SESSION_B}.jsonl`, { query: 'on' });
    eq([rest.error ?? null, rest.rows?.map((r) => r.id), rest.files], [null, all.rows.map((r) => r.id).filter((id) => id !== SESSION_B), all.files - 1],
      'a transcript too long to read is left out of a search and out of its count, and every other conversation is still answered');
    assert(all.rows.some((r) => r.id === SESSION_B) && rest.rows?.length >= 1, 'the fixture: it had a match, and so has another');
    const subLess = without('agent-s1.jsonl', { query: 'c-', deep: true });
    eq([subLess.error ?? null, subLess.rows?.find((r) => r.id === SESSION_C)?.hits], [null, ask({ query: 'c-', deep: true }).rows.find((r) => r.id === SESSION_C).hits - 1],
      'and a subagent\'s too long to read costs its own words only');
    const deskAfterSearch = deskOf(await floor(), 'free')?.hosted;
    eq([deskAfterSearch?.session_id, pidIn(REPO)], [deskBeforeRead?.session_id, pidBeforeRead], 'none of which moved the desk or its window');
  }
  /* ── the host's own folder dialog (issue #4, items 1 and 2) ────────────────
   * The picker is one function in the host with each operating system's own
   * dialog behind it (host/dialog.js). What is real here: the work item, the
   * child process, the three things the host says while a person chooses, the
   * listing a chosen folder arrives as, and the take that follows. What is
   * stood in for is the person — see the fixture's dialog. That the real
   * macOS dialog takes the front from this host's LaunchAgent is not
   * something a suite can see: it was measured on a real desktop, and the
   * measurement is in host/dialog.js. */
  // Asked for together, behind a message the host is on: the second ends the first.
  // Words of its own: the same ones asked again within seconds are answered from the search the board holds.
  const twoSearches = async () => {
    await chat('free', 'HOLD 1000 the line');
    const ids = [];
    for (const query of ['a search soon replaced', 'c-second-words']) ids.push((await (await json('/api/floor/history/search', { query, deep: false })).json()).id);
    const read = (id) => until(async () => { const g = await json(`/api/floor/history/search?id=${id}`).then((r) => r.json()); return g.done ? g : null; }, 20000);
    const [a, b] = await Promise.all(ids.map(read));
    return [a ? `done with ${a.rows.length ? 'rows' : 'nothing'}, ${a.hosts.find((h) => h.host_id === 'host-test-1')?.error}` : 'never answered', b ? `${b.query}: ${b.rows.length}` : 'never answered'];
  };
  console.log('\nthe host\'s own folder dialog');
  const dialogLog = () => (existsSync(`${FIX}/dialog.log`) ? readFileSync(`${FIX}/dialog.log`, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
  const person = (a) => writeFileSync(`${FIX}/dialog-answer.json`, JSON.stringify(a));
  const pickGet = () => json('/api/floor/pick?host_id=host-test-1').then((r) => r.json());
  const pickAsk = (start) => json('/api/floor/pick', { host_id: 'host-test-1', ...(start ? { start } : {}) });
  const pickAt = async () => (await pickGet()).at ?? null;
  const settled = (after) => until(async () => { const g = await pickGet(); return g.at && g.at !== after && g.state !== 'open' ? g : null; }, 15000);
  eq((await (await json('/api/floor/folders')).json()).hosts.find((h) => h.host_id === 'host-test-1')?.dialog, true,
    'the host says it can show a folder dialog, so the page offers the button rather than its own list');

  // Chosen: a folder two levels down that nothing has listed — not a
  // checkout, never opened, so absent from the flat list, and never browsed.
  const PICKED = `${FIX}/picked-deep/inner`;
  mkdirSync(PICKED, { recursive: true });
  person({ path: PICKED });
  let pickBefore = await pickAt();
  eq((await pickAsk(`${FIX}/repo-a`)).status, 200, 'the floor can ask the host to open its folder dialog');
  let pickGot = await settled(pickBefore);
  eq([pickGot?.state, pickGot?.path, pickGot?.parent], ['chosen', PICKED, `${FIX}/picked-deep`], 'and the host answers with the folder chosen in it, and the folder that one sits in');
  eq(dialogLog().at(-1)?.start, `${FIX}/repo-a`, 'the dialog opened where it was asked to: the folder the last choice was made in');
  const pickedListing = await browsed(PICKED);
  eq([pickedListing.path, pickedListing.self?.name, pickedListing.self?.bound ?? null, pickedListing.self?.git], [PICKED, 'inner', null, false],
    'the chosen folder arrives with the host\'s own record of it — the same listing the page\'s list produces, which is what says whether it is already a desk');
  assert(/opened the folder dialog at .*repo-a/.test(host.log) && /the folder dialog chose .*picked-deep\/inner/.test(host.log), 'and the host log says what it opened and what was chosen');
  const tookPicked = await take({ host_id: 'host-test-1', path: PICKED, channel: CH, agent: 'picked', open: false });
  eq([tookPicked.status, (await tookPicked.json()).mode], [200, 'take'], 'so it can be taken, though no list ever showed it — the host named it, by listing it');
  eq((await take({ host_id: 'host-test-1', path: `${FIX}/picked-deep/never-named`, channel: CH, agent: 'ghost' })).status, 409, 'while a path the host has not named is still refused, dialog or no dialog');
  assert(await until(async () => (deskOf(await floor(), 'picked')?.hosted?.live ? true : null), 20000), 'the host binds it and the desk registers');
  await json('/api/floor/desk/leave', { channel: CH, agent: 'picked' });

  {
    // A folder inside another agent's git repository (costmo's
    // sd-card-modeler, 2026-12-07, on his released app: three takes refused
    // with "MCP server orchestratinator already exists in local config", a
    // desk counted and never drawn). Claude Code files a folder's local
    // scope under its repository's root (the stand-in does too, as measured
    // on 2.1.337), so the folder gets a binding of its own: the host's seat
    // record and a --mcp-config file. The root's agent is left as it was.
    console.log('\na folder inside a git repository');
    // Its real spelling: Claude Code (and the stand-in) files local scope
    // under the resolved path, and a copy of this repo under $TMPDIR is
    // reached through /var, a link to /private/var. Written under the other
    // spelling, the root's entry was never there for the stand-in, and the
    // rows below passed whatever the host did (QA's ownLocal mutant
    // survived in such a copy).
    mkdirSync(`${FIX}/models/.git`, { recursive: true });
    const MONO = realpathSync(`${FIX}/models`);
    const SUB = `${MONO}/SD MicroSD and Adaptor - 2939459`;
    mkdirSync(SUB, { recursive: true });
    const rootEntry = { type: 'http', url: `${HOST}/mcp`, headers: { 'X-Channel': CH, 'X-Agent': 'models-root', 'X-Orchestratinator-Key': KEY } };
    { const c = localCfg(); c.projects[MONO] = { mcpServers: { orchestratinator: rootEntry } }; writeFileSync(`${HOME}/.claude.json`, JSON.stringify(c, null, 2)); }
    const pickedIn = async (dir) => { person({ path: dir }); const was = await pickAt(); await pickAsk(FIX); return settled(was); };
    eq((await pickedIn(SUB))?.path, SUB, 'the fixture: chosen in the folder dialog');
    const before = argvLog().length;
    const took = await take({ host_id: 'host-test-1', path: SUB, channel: CH, agent: 'sd-card' });
    eq(took.status, 200, 'the fixture: a folder inside another agent\'s repository is taken');
    assert(await until(async () => (deskOf(await floor(), 'sd-card')?.hosted?.live === true ? true : null), 20000),
      `it comes up as a desk of its own, live — ${host.log.split('\n').filter((l) => /sd-card/.test(l)).slice(-3).join(' | ')}`);
    eq(deskOf(await floor(), 'sd-card')?.hosted?.scope, 'seat', 'bound by a binding of its own, not by local scope');
    assert(!/sd-card: could not bind/.test(host.log), 'never refused with "already exists in local config"');
    eq(localCfg().projects?.[MONO]?.mcpServers?.orchestratinator, rootEntry, 'the repository\'s own agent keeps its binding exactly as it was');
    eq(localCfg().projects?.[SUB] ?? null, null, 'and nothing is written under the folder in local scope');
    assert(!!(await heldBy('sd-card', 'floor', undefined, 15000)), 'its Claude Code is started, held by the floor');
    const argv = ((await until(() => { const l = launches(before); return l.length ? l : null; }, 8000) ?? []).at(-1) ?? '').split(' ');
    const cfgFile = argv[argv.indexOf('--mcp-config') + 1];
    const named = argv.includes('--mcp-config') ? JSON.parse(readFileSync(cfgFile, 'utf8')).mcpServers?.orchestratinator?.headers : null;
    eq([named?.['X-Channel'], named?.['X-Agent']], [CH, 'sd-card'], 'started in that folder with --mcp-config naming its own names, which outrank the root\'s');
    eq(pidIn(SUB) != null, true, 'in the folder that was chosen, not the repository\'s root');
    // D2 (0.19.9, measured by desktop-mac-mini on real Claude Code 2.1.349):
    // taken again, such a desk opened a new conversation every time, and what
    // was said in it was gone. It opens its own last one now.
    const sdMark = await lastId('sd-card');
    eq((await chat('sd-card', 'remember this')).status, 200, 'the fixture: a word to it');
    assert(await until(async () => ((await newRows(sdMark, 'sd-card')).some((r) => r.text === 'ECHO:remember this') ? true : null), 15000), 'the fixture: answered');
    const sdSession = await until(async () => { const id = deskOf(await floor(), 'sd-card')?.hosted?.session_id; return id && !id.startsWith('host:') ? id : null; }, 10000);
    assert(!!sdSession, `the fixture: its conversation is known (${sdSession})`);
    eq((await json('/api/floor/desk/leave', { channel: CH, agent: 'sd-card' })).status, 200, 'it can be left');
    assert(await until(async () => (deskOf(await floor(), 'sd-card')?.hosted?.live !== true && pidIn(SUB) == null ? true : null), 20000), 'and its desk is no longer run, its Claude Code ended');
    {
      const againAt = argvLog().length;
      eq((await take({ host_id: 'host-test-1', path: SUB, channel: CH, agent: 'sd-card' })).status, 200, 'the fixture: taken again');
      const back = ((await until(() => { const l = launches(againAt); return l.length ? l : null; }, 15000) ?? []).at(-1) ?? '').split(' ');
      eq(back[back.indexOf('--resume') + 1] ?? null, sdSession, 'taken again, it opens its own last conversation there (D2), not a new one');
      eq((await json('/api/floor/desk/leave', { channel: CH, agent: 'sd-card' })).status, 200, 'the fixture: left again');
      assert(await until(async () => (deskOf(await floor(), 'sd-card')?.hosted?.live !== true && pidIn(SUB) == null ? true : null), 20000), 'the fixture: its Claude Code ended again');
    }
    eq(localCfg().projects?.[MONO]?.mcpServers?.orchestratinator, rootEntry, 'leaving it leaves the repository\'s agent alone');

    // The same with nobody at the root: the add lands under the root, where
    // the desk would run in the wrong folder and every folder of the
    // repository would answer to its name. It is taken back out.
    const BARE = `${FIX}/models-bare`;
    const INNER = `${BARE}/inner part`;
    mkdirSync(`${BARE}/.git`, { recursive: true });
    mkdirSync(INNER, { recursive: true });
    eq((await pickedIn(INNER))?.path, INNER, 'the fixture: chosen in the folder dialog');
    eq((await take({ host_id: 'host-test-1', path: INNER, channel: CH, agent: 'inner-part' })).status, 200, 'the fixture: a folder inside a repository nobody is bound to');
    assert(await until(async () => (deskOf(await floor(), 'inner-part')?.hosted?.live === true ? true : null), 20000), 'it comes up as a desk of its own too');
    eq(deskOf(await floor(), 'inner-part')?.hosted?.scope, 'seat', 'with a binding of its own');
    eq(localCfg().projects?.[BARE]?.mcpServers?.orchestratinator ?? null, null, 'and the binding Claude Code filed under the repository\'s root is taken back out');
    eq((await json('/api/floor/desk/leave', { channel: CH, agent: 'inner-part' })).status, 200, 'the fixture: left');

    // On Windows Claude Code files that root as `C:/Users/…/models`, and
    // the folder taken is `C:\Users\…\models\inner`: a plain
    // `startsWith(key + sep)` never matched, so the add written under the
    // root was neither found nor taken back out, and the take was refused
    // (desktop-windows, 0.19.11 R2-5a). keyAbove() folds both as atFolder()
    // does, on Windows alone. A child process, because the platform is read
    // when the module loads; Windows-shaped strings, so it runs anywhere.
    {
      const above = (platform, pairs) => JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', `
        import { keyAbove } from ${JSON.stringify(new URL('../host/identity.js', import.meta.url).href)};
        process.stdout.write(JSON.stringify(JSON.parse(process.argv.at(-1)).map(([d, k]) => keyAbove(d, k))));
      `, JSON.stringify(pairs)], { env: { ...process.env, ORCH_HOST_PLATFORM: platform } }).toString());
      const win = [
        ['C:\\Users\\v\\work\\R\\sub', 'C:/Users/v/work/R'],
        ['c:\\users\\v\\Work\\R\\sub\\deep', 'C:/Users/v/work/R'],
        ['C:\\Users\\v\\work\\Rx\\sub', 'C:/Users/v/work/R'],
        ['C:\\Users\\v\\work\\R', 'C:/Users/v/work/R'],
      ];
      eq(above('win32', win), ['C:\\Users\\v\\work\\R', 'c:\\users\\v\\Work\\R', null, null],
        'on Windows a folder inside a repository is found under Claude Code\'s own spelling of the root, in either case, and returned in the folder\'s; a sibling and the root itself are not above it');
      // Off Windows alone: the exact compare joins with the running system's separator.
      if (process.platform !== 'win32') {
        eq(above('linux', [['/w/R/sub', '/w/R'], ['/w/r/sub', '/w/R'], ['/w/Rx/sub', '/w/R']]), ['/w/R', null, null],
          'elsewhere it is compared exactly: case matters, and a sibling is not above it');
      }
    }

    // A rebind of a folder inside that repository (an import here: its own
    // .mcp.json names this board) clears the folder's old local-scope entry
    // only when one is filed under the folder itself. `claude mcp remove`
    // run there removes what is filed under the repository's root, which is
    // another agent's binding (QA's #82 review: ownLocal, the heart of task
    // 476, held by no row).
    const IMP = `${MONO}/imported part`;
    mkdirSync(IMP, { recursive: true });
    writeFileSync(`${IMP}/.mcp.json`, JSON.stringify({ mcpServers: { orchestratinator: { type: 'http', url: `${HOST}/mcp`, headers: { 'X-Channel': CH, 'X-Agent': 'imp-part', 'X-Orchestratinator-Key': KEY } } } }, null, 2));
    eq((await pickedIn(IMP))?.path, IMP, 'the fixture: chosen in the folder dialog');
    const imp = await take({ host_id: 'host-test-1', path: IMP, channel: CH, agent: 'imp-part', open: false });
    eq([imp.status, (await imp.json()).mode], [200, 'import'], 'the fixture: a folder inside another agent\'s repository, bound in its .mcp.json, is imported');
    assert(await until(async () => (deskOf(await floor(), 'imp-part')?.hosted?.live === true ? true : null), 20000),
      `it comes up as a desk of its own — ${host.log.split('\n').filter((l) => /imp-part/.test(l)).slice(-3).join(' | ')}`);
    // Its .mcp.json makes it a live desk before the bind has run, and the
    // bind is where a remove would take the root's entry: read after it.
    assert(await until(() => (/imp-part: (bound |not |could not)/.test(host.log) ? true : null), 20000),
      `the fixture: the bind has finished — ${host.log.split('\n').filter((l) => /imp-part/.test(l)).slice(-3).join(' | ')}`);
    eq(localCfg().projects?.[MONO]?.mcpServers?.orchestratinator, rootEntry, 'the import leaves the repository\'s own agent\'s binding exactly as it was');
    eq((await json('/api/floor/desk/leave', { channel: CH, agent: 'imp-part' })).status, 200, 'the fixture: left');

    // A folder bound in local scope, and a repository made above it later
    // (costmo's appideas-marketing, 2026-12-10: `git init` at the team's
    // folder, six desks already bound). Claude Code then looks for the
    // binding under the repository's root, finds none, and the desk's
    // Claude Code had no board tools for a day. The host starts such a desk
    // with a binding file of its own, written from its entry (0.18.5).
    mkdirSync(`${FIX}/later-repo/desk one`, { recursive: true });
    const LATER = realpathSync(`${FIX}/later-repo/desk one`);
    eq((await pickedIn(LATER))?.path, LATER, 'the fixture: a plain folder, chosen in the folder dialog');
    eq((await take({ host_id: 'host-test-1', path: LATER, channel: CH, agent: 'later-repo', open: false })).status, 200, 'the fixture: taken while no repository is above it');
    assert(await until(async () => (deskOf(await floor(), 'later-repo')?.hosted?.live === true ? true : null), 20000), 'the fixture: it comes up live');
    eq(deskOf(await floor(), 'later-repo')?.hosted?.scope, 'local', 'the fixture: bound in local scope, under its own folder');
    const laterEntry = localCfg().projects?.[LATER]?.mcpServers?.orchestratinator;
    mkdirSync(`${FIX}/later-repo/.git`, { recursive: true });
    const envAt = existsSync(`${FIX}/env.log`) ? readFileSync(`${FIX}/env.log`, 'utf8').length : 0;
    const launchedAt = argvLog().length;
    eq((await chat('later-repo', 'hello after git init')).status, 200, 'a repository is made above it, and a message is sent');
    const startedAs = await until(() => { const l = existsSync(`${FIX}/env.log`) ? readFileSync(`${FIX}/env.log`, 'utf8').slice(envAt).split('\n').filter(Boolean).map((x) => JSON.parse(x)).filter((e) => e.cwd === LATER) : []; return l.length ? l : null; }, 15000);
    eq(startedAs?.at(-1)?.bound, { channel: CH, agent: 'later-repo' }, 'its Claude Code starts bound as the desk, though Claude Code finds no entry under the repository\'s root');
    const laterArgv = (launches(launchedAt).at(-1) ?? '').split(' ');
    eq(laterArgv.includes('--mcp-config'), true, 'by a binding file of its own');
    eq(localCfg().projects?.[LATER]?.mcpServers?.orchestratinator, laterEntry, 'and its local-scope entry is left as it was, which is how the host still finds it by its folder');
    eq(deskOf(await floor(), 'later-repo')?.hosted?.scope, 'local', 'still the folder\'s own desk, not a seat');
    const laterFile = laterArgv[laterArgv.indexOf('--mcp-config') + 1];
    // Everything else that writes its binding, with the repository still
    // there: `claude mcp` run in the folder reaches the root's entry, never
    // the folder's, so each edits the folder's entry where it is (0.18.5).
    const LROOT = realpathSync(`${FIX}/later-repo`);
    const rootCfg = () => localCfg().projects?.[LROOT]?.mcpServers ?? {};
    // A rename, through the board's own route.
    eq((await json('/api/admin/rename/agent', { channel: CH, agent: 'later-repo', to: 'later-two' })).status, 200, 'the fixture: renamed on the board');
    eq(await until(() => (localCfg().projects?.[LATER]?.mcpServers?.orchestratinator?.headers?.['X-Agent'] === 'later-two' ? true : null), 15000), true,
      'a rename rewrites the entry filed under the folder itself');
    eq(rootCfg(), {}, 'and writes nothing under the repository\'s root');
    eq(JSON.parse(readFileSync(laterFile, 'utf8')).mcpServers?.orchestratinator?.headers?.['X-Agent'], 'later-two', 'and the binding file its Claude Code was started with names the new agent too');
    // A take of the same folder again, as the operator would to mend it.
    const retake = await take({ host_id: 'host-test-1', path: LATER, channel: CH, agent: 'later-two', open: false });
    eq(retake.status, 200, 'the fixture: the folder taken again');
    assert(await until(() => (/later-two: bound .*later-repo\/desk one in local scope/.test(host.log) ? true : null), 15000), 'the take binds it again in local scope', host.log.split('\n').filter((l) => /later-two/.test(l)).slice(-4).join(' | '));
    eq([localCfg().projects?.[LATER]?.mcpServers?.orchestratinator?.headers?.['X-Agent'], rootCfg()], ['later-two', {}],
      'its entry is rewritten under the folder, and nothing is written under the root');
    eq(deskOf(await floor(), 'later-two')?.hosted?.scope, 'local', 'and it is still the folder\'s own desk, not a seat');
    // The same with that entry under a server name of the person's own
    // (0.19.12): it is not left beside, and the desk is not made a seat.
    { const c = localCfg(); const s = c.projects[LATER].mcpServers; s.board = s.orchestratinator; delete s.orchestratinator; writeFileSync(`${HOME}/.claude.json`, JSON.stringify(c, null, 2)); }
    const handAt = host.log.length;
    eq((await take({ host_id: 'host-test-1', path: LATER, channel: CH, agent: 'later-two', open: false })).status, 200, 'the fixture: its entry named by hand, and the folder taken again');
    assert(await until(() => (/later-two: (bound|not |could not)/.test(host.log.slice(handAt)) ? true : null), 15000), 'the fixture: the bind has finished');
    eq([Object.entries(localCfg().projects?.[LATER]?.mcpServers ?? {}).map(([n, s]) => `${n}:${s.headers['X-Agent']}`), rootCfg(), deskOf(await floor(), 'later-two')?.hosted?.scope], [['orchestratinator:later-two'], {}, 'local'],
      'an entry under another server name is replaced where it is, under the folder, and the desk is still the folder\'s own');
    // Leave, with another agent's binding at the repository's root, which
    // the CLI's remove would have taken.
    const rootAgent = { type: 'http', url: 'http://127.0.0.1:1/mcp', headers: { 'X-Channel': 'elsewhere', 'X-Agent': 'root-agent' } };
    { const c = localCfg(); c.projects[LROOT] = { mcpServers: { orchestratinator: rootAgent } }; writeFileSync(`${HOME}/.claude.json`, JSON.stringify(c, null, 2)); }
    eq((await json('/api/floor/desk/leave', { channel: CH, agent: 'later-two' })).status, 200, 'the fixture: left from the floor');
    eq(await until(() => (localCfg().projects?.[LATER]?.mcpServers?.orchestratinator ? null : true), 15000), true, 'Leave removes the entry filed under the folder itself');
    eq(rootCfg().orchestratinator, rootAgent, 'and leaves the repository root\'s entry, another desk\'s, exactly as it was');
    eq(existsSync(laterFile), false, 'and its binding file is gone');
    // 0.19.11: the repository taken away again while the desk stays. Its
    // binding file of its own had stayed until Leave (QA, the 0.18.5 review,
    // Info); the desk's next start removes it and runs on the folder's entry.
    mkdirSync(`${FIX}/gone-repo/desk two`, { recursive: true });
    const GONE = realpathSync(`${FIX}/gone-repo/desk two`);
    eq((await pickedIn(GONE))?.path, GONE, 'the fixture: a plain folder, chosen in the folder dialog');
    eq((await take({ host_id: 'host-test-1', path: GONE, channel: CH, agent: 'gone-repo', open: false })).status, 200, 'the fixture: taken while no repository is above it');
    assert(await until(async () => (deskOf(await floor(), 'gone-repo')?.hosted?.live === true ? true : null), 20000), 'the fixture: it comes up live');
    mkdirSync(`${FIX}/gone-repo/.git`, { recursive: true });
    let goneAt = argvLog().length;
    eq((await chat('gone-repo', 'hello in a repository')).status, 200, 'the fixture: a repository made above it, and a message');
    const inRepoArgv = (await until(() => launches(goneAt).find((l) => l.includes('--mcp-config')) ?? null, 15000) ?? '').split(' ');
    const goneFile = inRepoArgv[inRepoArgv.indexOf('--mcp-config') + 1];
    eq([inRepoArgv.includes('--mcp-config'), !!goneFile && existsSync(goneFile)], [true, true], 'the fixture: started with a binding file of its own');
    assert(await until(async () => (deskOf(await floor(), 'gone-repo')?.hosted?.state !== 'working' ? true : null), 15000), 'the fixture: its turn has ended');
    rmSync(`${FIX}/gone-repo/.git`, { recursive: true, force: true });
    // 0.19.12 (QA, PR #105 H2): a `.git` that cannot be read is not one that
    // has gone. A link to itself is the error that leaves the folder itself
    // usable (ELOOP); a permission or a missing volume is read below.
    if (process.platform !== 'win32') {
      symlinkSync('.git', `${FIX}/gone-repo/.git`);
      goneAt = argvLog().length;
      const saidAt = host.log.length;
      eq((await json('/api/floor/reopen', { channel: CH, agent: 'gone-repo', session_id: null })).status, 200, 'the fixture: its .git cannot be read, and a new session is started');
      const unreadArgv = await until(() => launches(goneAt).at(-1) ?? null, 15000);
      const said = host.log.slice(saidAt);
      eq([unreadArgv?.includes(goneFile), existsSync(goneFile), /is no longer inside a repository/.test(said), /gone-repo\/\.git \(ELOOP\) could not be read, so whether .* is still inside a repository is not known; kept its binding file/.test(said)], [true, true, false, true],
        'a repository that could not be read keeps the binding file, the desk starts with it, and the log says what could not be read');
      assert(await until(async () => (deskOf(await floor(), 'gone-repo')?.hosted?.state !== 'working' ? true : null), 15000), 'the fixture: it is not in a turn');
      rmSync(`${FIX}/gone-repo/.git`, { force: true });
    }
    {
      const { scopeUnread } = await import('../host/identity.js');
      const readings = [scopeUnread(GONE), scopeUnread(`${GONE}/not-there`)];
      eq(readings, [null, `${GONE}/not-there (ENOENT)`], 'a way up that was read is no reason to keep the file, and a folder that is not there is');
      if (process.platform !== 'win32' && process.getuid?.() !== 0) {
        chmodSync(`${FIX}/gone-repo`, 0o000);
        const shut = scopeUnread(GONE);
        chmodSync(`${FIX}/gone-repo`, 0o755);
        eq(/\(EACCES\)$/.test(shut ?? ''), true, 'and so is one above it this account may not read');
      }
    }
    goneAt = argvLog().length;
    eq((await json('/api/floor/reopen', { channel: CH, agent: 'gone-repo', session_id: null })).status, 200, 'the fixture: the repository is gone, and a new session is started');
    const plainArgv = await until(() => launches(goneAt).at(-1) ?? null, 15000);
    eq([!!plainArgv, plainArgv?.includes('--mcp-config'), existsSync(goneFile)], [true, false, false],
      'its next start removes the binding file of its own and runs on the folder\'s entry');
    eq((await json('/api/floor/desk/leave', { channel: CH, agent: 'gone-repo' })).status, 200, 'the fixture: left');
    { const c = localCfg(); delete c.projects[GONE]; writeFileSync(`${HOME}/.claude.json`, JSON.stringify(c, null, 2)); }
    rmSync(`${FIX}/gone-repo`, { recursive: true, force: true });
    { const c = localCfg(); delete c.projects[LROOT]; delete c.projects[LATER]; writeFileSync(`${HOME}/.claude.json`, JSON.stringify(c, null, 2)); }
    rmSync(`${FIX}/later-repo`, { recursive: true, force: true });
    { const c = localCfg(); delete c.projects[MONO]; writeFileSync(`${HOME}/.claude.json`, JSON.stringify(c, null, 2)); }
  }
  await until(async () => (deskOf(await floor(), 'picked')?.hosted?.state === 'offline' ? true : null), 20000);

  // While a person is choosing: the host says the dialog is open, a second
  // ask does not stack a second dialog, and the work loop is not held.
  person({ path: PICKED, delay: 3000 });
  pickBefore = await pickAt();
  const callsBefore = dialogLog().length;
  await pickAsk(`${FIX}/repo-a`);
  const opened = await until(async () => { const g = await pickGet(); return g.at && g.at !== pickBefore && g.state === 'open' ? g : null; }, 8000);
  eq([opened?.state, opened?.start], ['open', `${FIX}/repo-a`], 'while the dialog is up the host says so, and where — from here the page waits for the person, not for a clock');
  await pickAsk(`${FIX}/repo-a`);
  await json('/api/floor/browse', { host_id: 'host-test-1', path: FIX });
  const whileOpen = await until(async () => { const g = await browsed(FIX); return g.at && g.at > opened.at ? g : null; }, 2000);
  eq([!!whileOpen, (await pickGet()).state], [true, 'open'],
    'the host goes on doing other work while the dialog is still open — a person choosing does not hold up the loop that delivers messages');
  pickGot = await settled(pickBefore);
  eq(pickGot?.state, 'chosen', 'and the choice arrives when it is made');
  eq(dialogLog().length, callsBefore + 1, 'a second ask while a dialog is open did not put a second one on the screen');

  // Item 2: where it opens. A remembered folder that is gone lands on the
  // nearest folder above it that still exists; with nothing remembered, home.
  person({ cancel: true });
  pickBefore = await pickAt();
  await pickAsk(`${FIX}/repo-a/gone-since/and-deeper`);
  pickGot = await settled(pickBefore);
  eq([pickGot?.state, pickGot?.path ?? null], ['cancelled', null], 'a dialog closed without a choice is said as that, with no folder');
  eq(dialogLog().at(-1)?.start, `${FIX}/repo-a`, 'a remembered folder that no longer exists opens the nearest one above it that does');
  pickBefore = await pickAt();
  await pickAsk();
  await settled(pickBefore);
  eq(dialogLog().at(-1)?.start, HOME, 'and with nothing remembered the dialog opens at home');

  // The dialog failing, and the dialog left open.
  person({ fail: 'stand-in: the display is asleep', code: 3 });
  pickBefore = await pickAt();
  await pickAsk();
  pickGot = await settled(pickBefore);
  eq(pickGot?.state, 'failed', 'a dialog that dies is said as failed');
  assert(/exit code 3/.test(pickGot?.error ?? '') && /the display is asleep/.test(pickGot?.error ?? ''), `quoting how it ended and what it said, not a guess at why — ${pickGot?.error}`);
  person({ path: PICKED, delay: 60000 });
  pickBefore = await pickAt();
  await pickAsk();
  pickGot = await settled(pickBefore);
  eq([pickGot?.state, pickGot?.why], ['cancelled', 'left open for 4s'], 'a dialog nobody touches is closed by the host, and it says that is what happened');
  const leftPid = dialogLog().at(-1)?.pid;
  let leftAlive = true;
  try { process.kill(leftPid, 0); } catch { leftAlive = false; }
  assert(leftPid > 0 && !leftAlive, 'by ending its process — which is how a dialog is closed, since the window goes with it');
  person({ cancel: true });

  // The function itself, away from a host: which command, where it starts,
  // and what its answer means.
  const mac = dialogCommand(`/tmp/it's "here"`, { platform: 'darwin', env: {} });
  eq([mac?.cmd, mac?.args.slice(0, 3)], ['osascript', ['-l', 'JavaScript', '-e']], 'on macOS the dialog is osascript running an open panel itself');
  assert(/NSOpenPanel/.test(mac.args[3]) && /NSApplicationActivationPolicyAccessory/.test(mac.args[3]) && /activateIgnoringOtherApps\(true\)/.test(mac.args[3]),
    'with the two lines measured to bring it to the front: the activation policy, and the activate call');
  eq(mac.args[4], `/tmp/it's "here"`, 'the start folder is handed over as an argument');
  assert(!mac.args[3].includes('here'), 'never written into the script — a path with a quote in it is a path, not source');
  eq(dialogCommand('/x', { platform: 'linux', env: {} }), null, 'Linux with no display to put a dialog on has none');
  eq([hasDialog({ platform: 'darwin', env: {} }), hasDialog({ platform: 'win32', env: {} }), hasDialog({ platform: 'linux', env: {} })], [true, true, false], 'which is what the host tells the board, so such a host gets the page\'s list');
  // Linux (issue #4): zenity, the one backend watched taking focus there
  // (the header), found on PATH and only with a display to draw on.
  const zbin = `${FIX}/zenity-bin`;
  const zbin2 = `${FIX}/zenity-bin-2`;
  const zplain = `${FIX}/zenity-plain`;
  for (const d of [zbin, zbin2, zplain]) mkdirSync(d, { recursive: true });
  writeFileSync(`${zbin}/zenity`, `#!/bin/sh\nprintf '%s\\n' "$@" > "$(dirname "$0")/args"\nprintf '%s\\n' '/home/me/Über Ünïcode '\n`);
  chmodSync(`${zbin}/zenity`, 0o755);
  writeFileSync(`${zbin2}/zenity`, '#!/bin/sh\nexit 1\n');
  chmodSync(`${zbin2}/zenity`, 0o755);
  writeFileSync(`${zplain}/zenity`, '#!/bin/sh\nexit 0\n');
  chmodSync(`${zplain}/zenity`, 0o644);
  const lin = dialogCommand(`/tmp/it's "here"`, { platform: 'linux', env: { WAYLAND_DISPLAY: 'wayland-0', PATH: `data/host-fixture-${process.pid}/zenity-bin-2:${zplain}:${zbin}:${zbin2}` } });
  eq(lin, { cmd: `${zbin}/zenity`, args: ['--file-selection', '--directory', '--title=Choose the folder your agent lives in', `--filename=/tmp/it's "here"/`], answer: 'line' },
    'on Linux the dialog is the first runnable zenity in PATH\'s absolute folders (a relative one is passed over though it has one, as is a file that cannot run), choosing a folder, opened inside the start folder, which is an argument and never source');
  eq(dialogCommand('/tmp/a/', { platform: 'linux', env: { DISPLAY: ':0', PATH: zbin } })?.args[3], '--filename=/tmp/a/', 'a start that already ends in a slash is given one slash');
  eq([dialogCommand('/x', { platform: 'linux', env: { PATH: zbin } }), dialogCommand('/x', { platform: 'linux', env: { DISPLAY: ':0', PATH: zplain } }), dialogCommand('/x', { platform: 'linux', env: { DISPLAY: ':0' } })], [null, null, null],
    'with zenity and no display, or a display and no zenity that runs, there is no dialog');
  eq([hasDialog({ platform: 'linux', env: { DISPLAY: ':0', PATH: zbin } }), hasDialog({ platform: 'linux', env: { WAYLAND_DISPLAY: 'wayland-0', PATH: zbin } }), hasDialog({ platform: 'linux', env: { DISPLAY: ':0', PATH: zplain } })], [true, true, false],
    'so the board is told a Linux host has a dialog when it has zenity and a display, X or Wayland');
  eq([dialogBackend({ platform: 'linux', env: { DISPLAY: ':0', PATH: zbin } }), dialogBackend({ platform: 'linux', env: { PATH: zbin } })], ['zenity', null], 'and that backend is named zenity');
  eq(dialogCommand('/x', { platform: 'linux', env: { DISPLAY: ':0' }, which: (n) => (n === 'zenity' ? '/opt/z/zenity' : null) })?.cmd, '/opt/z/zenity', 'what runs is the path found');
  eq([onPath('zenity', { PATH: `${zplain}:${zbin}` }), onPath('zenity', { PATH: zplain }), onPath('zenity', {})], [`${zbin}/zenity`, null, null], 'onPath skips a file that cannot run, and finds nothing with no PATH');
  eq(readAnswer({ code: 0, signal: null, stdout: '/home/me/Über Ünïcode \n', stderr: 'Gtk-WARNING: a11y bus\n' }, 'line'), { ok: true, path: '/home/me/Über Ünïcode ' },
    'zenity\'s answer is the path on a line: only the newline comes off, so a name ending in a space is kept, and its warnings on stderr are not a failure');
  eq(readAnswer({ code: 1, signal: null, stdout: '', stderr: '' }, 'line'), { ok: true, cancelled: true }, 'closed, it exits 1 having said nothing');
  // zenity's exit 1 is a close or a dialog it could not draw; what it wrote
  // tells them apart (core-pi's reading of zenity 4.1.90, QA's 0.19.11 round).
  {
    const noise = '(zenity:4211): Gtk-WARNING **: 05:40:11.120: Unable to acquire session bus: a11y\nGtk-Message: 05:40:12.004: GtkDialog mapped without a transient parent. This is discouraged.\n';
    const gtk4 = '(zenity:4302): Gtk-WARNING **: 05:41:02.511: Failed to open display\n';
    const gtk3 = 'Unable to init server: Could not connect: Connection refused\n\n(zenity:977): Gtk-WARNING **: 05:41:40.002: cannot open display: :9\n';
    eq(readAnswer({ code: 1, signal: null, stdout: '', stderr: gtk4 }, 'line'), { ok: false, error: 'the folder dialog ended with exit code 1: (zenity:4302): Gtk-WARNING **: 05:41:02.511: Failed to open display' }, 'a zenity that could not open the display (GTK4\'s words) is a failed pick, quoted, not a closed dialog');
    eq(readAnswer({ code: 1, signal: null, stdout: '', stderr: gtk3 }, 'line'), { ok: false, error: 'the folder dialog ended with exit code 1: (zenity:977): Gtk-WARNING **: 05:41:40.002: cannot open display: :9' }, 'and so is GTK3\'s "cannot open display"');
    eq(readAnswer({ code: 1, signal: null, stdout: '', stderr: gtk4.toUpperCase() }, 'line').ok, false, 'in any case of letters');
    eq(readAnswer({ code: 1, signal: null, stdout: '', stderr: noise }, 'line'), { ok: true, cancelled: true }, 'a real Cancel, which writes its a11y warning and "mapped without a transient parent", is still closed');
    eq(readAnswer({ code: 0, signal: null, stdout: '/home/me/desks/D\n', stderr: noise }, 'line'), { ok: true, path: '/home/me/desks/D' }, 'and a chosen folder with the same two lines written is the folder');
  }
  eq([readAnswer({ code: 0, signal: null, stdout: 'not/absolute\n', stderr: '' }, 'line').ok, readAnswer({ code: 0, signal: null, stdout: '{"path":"/a/b"}\n', stderr: '' }, 'line').ok, readAnswer({ code: 1, signal: null, stdout: '/a/b\n', stderr: '' }, 'line').ok, readAnswer({ code: 0, signal: null, stdout: '/a\n/b\n', stderr: '' }, 'line').ok, readAnswer({ code: 0, signal: null, stdout: '{"cancelled":true}', stderr: '' }, 'line').ok, readAnswer({ code: 1, signal: null, stdout: '', stderr: '' }).ok],
    [false, false, false, false, false, false], 'and nothing else is read as an answer: a relative path, JSON, a path from a failed run, two lines, nor exit 1 from a JSON backend');
  eq(readAnswer({ code: 255, signal: null, stdout: '', stderr: 'cannot open display\n' }, 'line').error, 'the folder dialog ended with exit code 255: cannot open display', 'a failure is quoted as any other backend\'s is');
  {
    const picked = openFolderDialog(`${FIX}/repo-a`, { platform: 'linux', env: { DISPLAY: ':0', PATH: zbin }, timeoutMs: 20_000 });
    eq(await picked.done, { ok: true, path: '/home/me/Über Ünïcode ' }, 'run as the host runs it, zenity\'s line comes back as the chosen folder, accents and trailing space whole');
    eq(readFileSync(`${zbin}/args`, 'utf8').split('\n').slice(0, 4), ['--file-selection', '--directory', '--title=Choose the folder your agent lives in', `--filename=${FIX}/repo-a/`], 'having been handed the start folder');
    const closed = openFolderDialog('/x', { platform: 'linux', env: { DISPLAY: ':0', PATH: zbin2 }, timeoutMs: 20_000 });
    eq(await closed.done, { ok: true, cancelled: true }, 'and its exit 1 comes back as closed');
    // Closed by the host itself, as stop() closes one: the process ends on
    // SIGTERM, which is the host's doing and not a failure (the timeout's
    // words for the command backend, askParent's for its close).
    writeFileSync(`${FIX}/dialog-open`, '#!/bin/sh\nexec sleep 30\n');
    chmodSync(`${FIX}/dialog-open`, 0o755);
    const shut = openFolderDialog('/x', { env: { ORCH_FOLDER_DIALOG: `${FIX}/dialog-open` }, timeoutMs: 20_000 });
    await sleep(100);
    shut.close();
    eq(await shut.done, { ok: true, cancelled: true, why: 'closed by the host' }, 'a dialog the host closes itself comes back closed without a choice, not as a failure');
  }
  // Windows (issue #28): Windows PowerShell running dialog-win.ps1 with -File,
  // the start folder an argument of its own, as the macOS one is.
  const win = dialogCommand(`C:\\Users\\me\\it's "here"`, { platform: 'win32', env: { SystemRoot: 'C:\\Windows' } });
  eq(win?.cmd.replace(/\\/g, '/'), 'C:/Windows/System32/WindowsPowerShell/v1.0/powershell.exe', 'on Windows the dialog is Windows PowerShell, which every Windows has');
  eq(win?.args.slice(0, 6), ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-STA', '-File'], 'run with -File (arguments arrive whole) and -STA (the dialog is COM)');
  assert(/dialog-win\.ps1$/.test(win?.args[6] ?? ''), 'the script beside dialog.js');
  eq(win?.args.slice(7, 9), [`C:\\Users\\me\\it's "here"`, 'Choose the folder your agent lives in'], 'the start folder handed over as an argument, then the title');
  eq([dialogBackend({ platform: 'win32', env: {} })], ['win32'], 'and the backend is named for it');
  // readAnswer judges a path by the machine it runs on, as the dialog answers
  // in that machine's paths, so the row uses one absolute here: a drive path
  // on Windows, where it was first run, and a POSIX one on the Mac.
  const winAnswer = process.platform === 'win32' ? 'C:\\Users\\me\\café ünïcode' : '/Users/me/café ünïcode';
  eq(readAnswer({ code: 0, signal: null, stdout: `${JSON.stringify({ path: winAnswer })}\r\n`, stderr: '' }), { ok: true, path: winAnswer },
    'an answer whose line ends in \\r\\n, as Windows writes it, is read whole, its accents included');
  eq(readAnswer({ code: 2, signal: null, stdout: '', stderr: 'Exception calling "Show"\r\n' }).error, 'the folder dialog ended with exit code 2: Exception calling "Show"', 'and a failure is quoted from its last line, without the \\r');
  eq(dialogCommand('/x', { platform: 'linux', env: { ORCH_FOLDER_DIALOG: '/bin/stand-in' } }), { cmd: '/bin/stand-in', args: ['/x'] }, 'the suite\'s stand-in takes the place of any of them');
  eq([startFor(REPO, '/home'), startFor(`${REPO}/gone/deeper`, '/home'), startFor(`${REPO}/.mcp.json`, '/home'), startFor('relative/path', '/home'), startFor(undefined, '/home'), startFor('/no-such-top-level-folder-here', '/home')],
    [REPO, REPO, REPO, '/home', '/home', '/'],
    'a start that exists is used; one that is gone, or is a file, is the nearest folder above it; no start at all is home');
  eq(readAnswer({ code: 0, signal: null, stdout: '{"path":"/a/b"}\n', stderr: '' }), { ok: true, path: '/a/b' }, 'the dialog\'s answer is a path');
  eq(readAnswer({ code: 0, signal: null, stdout: '{"cancelled":true}\n', stderr: '' }), { ok: true, cancelled: true }, 'or that it was closed');
  eq([readAnswer({ code: 0, signal: null, stdout: '{"path":"not/absolute"}', stderr: '' }).ok, readAnswer({ code: 0, signal: null, stdout: 'hello', stderr: '' }).ok, readAnswer({ code: 1, signal: null, stdout: '{"path":"/a/b"}', stderr: '' }).ok], [false, false, false],
    'and anything else — a path that is not one, words that are not an answer, an answer from a process that failed — is a failure');
  eq(readAnswer({ code: null, signal: 'SIGKILL', stdout: '', stderr: 'line one\nexecution error: no screen\n' }).error, 'the folder dialog ended on SIGKILL: execution error: no screen', 'said with how it ended and its last line');
  eq([pickIsStale({ waited_ms: 7000 }, 6000), pickIsStale({ waited_ms: 1000 }, 6000), pickIsStale({}, 6000), pickIsStale({ waited_ms: null }, 6000)], [true, false, false, false],
    'a request the board held for longer than the page waits is stale; a fresh one, and one from a board that does not say, are not');
  eq([[1000, 5500], [1000, 4000], [null, 6500], [null, 5500], [7000, -9000]].map(([waited_ms, here]) => pickIsStale({ waited_ms, held_since: 50_000 - here }, 6000, 50_000)), [true, false, true, false, true],
    'the wait on this computer, behind the rest of its batch, counts with the board\'s, and alone from a board that does not say; a clock put back takes nothing off');

  /* ── the dialog the parent process shows (desktop #290) ─────────────────────
   * Under the desktop app the host is a child of the app, the person is
   * clicking inside the app, and the app's own dialog is the one in front
   * (measured in the app; the header of host/dialog.js has the table). So
   * with ORCH_FOLDER_DIALOG=parent the host asks the process that started
   * it over the port it was started with, and the answer comes back on it.
   * Here the suite is the app: a Node IPC channel, which host/dialog.js
   * reads the way it reads Electron's parentPort. */
  console.log('\n  the dialog the parent process shows (ORCH_FOLDER_DIALOG=parent)');
  const fakePort = () => {
    const fns = new Set();
    return { posted: [], post(m) { this.posted.push(m); }, on(fn) { fns.add(fn); return () => fns.delete(fn); }, say(m) { for (const fn of [...fns]) fn(m); } };
  };
  eq([dialogBackend({ env: { ORCH_FOLDER_DIALOG: 'parent' } }), dialogBackend({ env: { ORCH_FOLDER_DIALOG: '/bin/x' } }), dialogBackend({ platform: 'darwin', env: {} }), dialogBackend({ platform: 'linux', env: {} })],
    ['parent', 'program', 'darwin', null], 'the backend is named by ORCH_FOLDER_DIALOG and the platform (Linux by zenity and a display, above)');
  eq(dialogCommand('/x', { env: { ORCH_FOLDER_DIALOG: 'parent' }, port: null }), null, 'told to ask a parent it was not started with, the host has no dialog');
  eq(dialogCommand('/x', { env: { ORCH_FOLDER_DIALOG: 'parent' }, port: fakePort() }), { parent: true }, 'with one, the dialog is the parent\'s');
  eq([hasDialog({ env: { ORCH_FOLDER_DIALOG: 'parent' }, port: null }), hasDialog({ platform: 'linux', env: { ORCH_FOLDER_DIALOG: 'parent' }, port: fakePort() })], [false, true], 'which is what the board is told, platform or no platform');
  eq(parentPort({ parent: undefined, send: null }), null, 'no parentPort and no IPC channel: no parent');
  const ipcPort = parentPort({ parent: undefined, send: (m) => m, proc: { on() {}, off() {} } });
  eq(ipcPort?.kind, 'ipc', 'Node\'s channel (process.send) is a parent');
  const heardEl = [];
  const el = { posted: [], started: 0, handlers: new Set(), postMessage(m) { this.posted.push(m); }, on(ev, fn) { this.handlers.add(fn); }, off(ev, fn) { this.handlers.delete(fn); }, start() { this.started++; } };
  const elPort = parentPort({ parent: el, send: (m) => m });
  eq(elPort?.kind, 'electron', 'and Electron\'s parentPort is, and outranks the channel');
  const off = elPort.on((m) => heardEl.push(m));
  for (const fn of el.handlers) fn({ data: { type: 'x' } });
  eq([heardEl, el.started], [[{ type: 'x' }], 1], 'a message from Electron arrives as an event with .data, and the port is started');
  off();
  eq(el.handlers.size, 0, 'and listening can be stopped');
  eq(readParentAnswer({ type: 'folder-dialog', id: '1', path: '/a/b' }), { ok: true, path: '/a/b' }, 'the parent\'s answer is a path');
  eq(readParentAnswer({ cancelled: true }), { ok: true, cancelled: true }, 'or that the person closed it');
  eq(readParentAnswer({ error: 'no screen' }), { ok: false, error: "the app's folder dialog failed: no screen" }, 'or that it failed, in the app\'s words');
  assert(/not an answer: \{"path":"rel"\}/.test(readParentAnswer({ path: 'rel' }).error), 'and anything else is quoted back, never guessed at');
  {
    const port = fakePort();
    const ask = askParent(port, '/start', { timeoutMs: 60_000 });
    const open = port.posted[0];
    eq([open?.type, open?.state, open?.start, typeof open?.id, open?.message], ['folder-dialog', 'open', '/start', 'string', 'Choose the folder your agent lives in'], 'the ask is one message with an id, the start folder and the message to draw');
    port.say({ type: 'folder-dialog', id: 'someone-else', path: '/wrong' });
    port.say({ type: 'other', id: open.id, path: '/wrong' });
    let settledEarly = false;
    ask.done.then(() => { settledEarly = true; });
    await sleep(20);
    eq(settledEarly, false, 'an answer to another id, or of another type, is not this dialog\'s');
    port.say({ type: 'folder-dialog', id: open.id, path: '/chosen' });
    eq(await ask.done, { ok: true, path: '/chosen' }, 'the answer with its id is');
    const ask2 = askParent(port, '/start', { timeoutMs: 60_000 });
    ask2.close();
    eq([await ask2.done, port.posted.at(-1)?.state, port.posted.at(-1)?.id], [{ ok: true, cancelled: true, why: 'closed by the host' }, 'close', port.posted.at(-2).id], 'closing it tells the parent to take its dialog down');
    const ask3 = askParent(port, '/start', { timeoutMs: 50 });
    eq(await ask3.done, { ok: true, cancelled: true, why: 'left open for 0s' }, 'and one nobody answers is closed by the host, as the command backend\'s is');
    eq(port.posted.at(-1)?.state, 'close', 'with the same word to the parent');
  }

  // The real host, started the way the app starts it, with this suite answering.
  host.kill('SIGTERM');
  await new Promise((r) => host.once('exit', r));
  // ORCH_SEARCH_IN=worker: the app's host runs in Electron's utility process,
  // where the search cannot be a process of its own (execPath is the app, and
  // its RunAsNode fuse is off), so there it is a worker thread. The seam puts
  // this host, the one started the app's way, on that path under plain Node.
  host = startHost('host-test-1', { ORCH_FOLDER_DIALOG: 'parent', ORCH_SEARCH_IN: 'worker' }, { ipc: true });
  assert(await until(async () => (deskOf(await floor(), 'free')?.hosted?.live ? true : null), 15000), 'a host started with a message port is up');
  {
    const hGet = (path) => json(`/api/floor/history/${path}`).then((r) => r.json());
    const search = async (query, deep = false) => {
      const asked = await (await json('/api/floor/history/search', { query, deep })).json();
      return until(async () => { const g = await hGet(`search?id=${asked.id}`); return g.done ? g : null; }, 20000);
    };
    const wGot = await search('c-last-word');
    eq([wGot?.rows.map((r) => `${r.id}:${r.channel}/${r.agent}:${r.hits}`), wGot?.rows[0]?.snippets.map((sn) => `${sn.role}|${sn.text}`), wGot?.hosts.find((h) => h.host_id === 'host-test-1')?.error ?? null],
      [[`${SESSION_C}:${CH}/free:1`], ['assistant|C-LAST-WORD'], null],
      'the app\'s host searches in a worker thread, with the same answer the process gives');
    assert(/search: "c-last-word" — 1 conversation in \d+ files, \d+ ms, in a worker/.test(host.log), 'and its log says the worker answered');
    eq((await search('c-subagent-searching', true))?.rows.map((r) => `${r.snippets[0]?.role}|${r.snippets[0]?.via}`), ['assistant|Find the C thing'], 'a search with tool calls and thinking goes the same way');
    eq((await search('zz-no-such-words-anywhere'))?.rows, [], 'and one that finds nothing still answers');
    // Its Claude Code running and between turns: only then does a message
    // hold the line, and the two searches reach the host together.
    const awake = await lastId();
    await chat('free', 'awake for the searches');
    assert(await until(async () => ((await newRows(awake)).some((r) => r.text === 'ECHO:awake for the searches') && deskOf(await floor(), 'free')?.working === false ? true : null), 15000), 'the fixture: the desk\'s Claude Code is running, its turn over');
    {
      const onDesk = deskOf(await floor(), 'free')?.hosted?.session_id;
      const mine = (await search('awake for the searches'))?.rows.find((r) => r.id === onDesk);
      eq([mine?.live, mine?.held], [true, 'floor'], 'the conversation the desk is on is the floor\'s in a worker\'s search too (0.19.12)');
    }
    eq(await twoSearches(), ['done with nothing, a newer search replaced this one', 'c-second-words: 1'], 'and one replaced by a newer search is answered as that, as the process\'s is');
    // A worker's process.argv[1] is history.js too, so the file's own "run as
    // a script" branch also ran in it, read an empty stdin and wrote a JSON
    // error to the host's stderr beside every answer (measured on Node 24).
    assert(!/Unexpected end of JSON input/.test(host.log), 'and the worker runs only the worker half of history.js: nothing of the script half reaches the host\'s log');
  }
  eq((await (await json('/api/floor/folders')).json()).hosts.find((h) => h.host_id === 'host-test-1')?.dialog, true, 'and says it has a dialog: the parent\'s');
  const PICKED2 = `${FIX}/picked-by-app/inner`;
  mkdirSync(PICKED2, { recursive: true });
  pickBefore = await pickAt();
  eq((await pickAsk(`${FIX}/repo-a`)).status, 200, 'the floor asks for the dialog as before');
  // Each ask is read as the open message *after* the ones already heard,
  // never "the last one": the next open can arrive after the until that
  // looks for it, and the last one is then the previous ask's.
  const opens = () => host.said.filter((m) => m.type === 'folder-dialog' && m.state === 'open');
  const nextOpen = (after) => until(() => (opens().length > after ? opens()[after] : null), 8000);
  const askedApp = await nextOpen(0);
  eq([askedApp?.start, askedApp?.message], [`${FIX}/repo-a`, 'Choose the folder your agent lives in'], 'the host asks the parent, with where to open and what to say');
  eq((await pickGet()).state, 'open', 'and tells the board the dialog is open');
  host.send({ type: 'folder-dialog', id: askedApp.id, path: PICKED2 });
  pickGot = await settled(pickBefore);
  eq([pickGot?.state, pickGot?.path], ['chosen', PICKED2], 'the parent\'s answer is the choice, listed and said as the command backend\'s is');
  assert(/the folder dialog chose .*picked-by-app\/inner/.test(host.log), 'and logged as chosen');
  const tookApp = await take({ host_id: 'host-test-1', path: PICKED2, channel: CH, agent: 'picked-app', open: false });
  eq([tookApp.status, (await tookApp.json()).mode], [200, 'take'], 'so it can be taken: the host named it by listing it');
  await json('/api/floor/desk/leave', { channel: CH, agent: 'picked-app' });
  await until(async () => (deskOf(await floor(), 'picked-app')?.hosted?.state === 'offline' ? true : null), 20000);
  pickBefore = await pickAt();
  await pickAsk(`${FIX}/repo-a`);
  const askedAgain = await nextOpen(1);
  assert(askedAgain && askedAgain.id !== askedApp.id, 'a second ask has an id of its own');
  host.send({ type: 'folder-dialog', id: askedApp.id, path: PICKED2 });
  await sleep(300);
  eq((await pickGet()).state, 'open', 'a late answer to the first dialog is not taken for this one');
  host.send({ type: 'folder-dialog', id: askedAgain.id, cancelled: true });
  pickGot = await settled(pickBefore);
  eq([pickGot?.state, pickGot?.path ?? null], ['cancelled', null], 'the parent saying the person closed it is a cancel');
  pickBefore = await pickAt();
  await pickAsk();
  const askedHome = await nextOpen(2);
  eq(askedHome?.start, HOME, 'with nothing remembered it asks to open at home');
  host.send({ type: 'folder-dialog', id: askedHome.id, error: 'the display is asleep' });
  pickGot = await settled(pickBefore);
  eq([pickGot?.state, pickGot?.error], ['failed', "the app's folder dialog failed: the display is asleep"], 'the parent\'s failure is said in its words');
  pickBefore = await pickAt();
  await pickAsk();
  const askedLeft = await nextOpen(3);
  pickGot = await settled(pickBefore);
  eq([pickGot?.state, pickGot?.why], ['cancelled', 'left open for 4s'], 'a dialog nobody answers is closed by the host after ORCH_PICK_TIMEOUT_MS');
  eq(host.said.some((m) => m.type === 'folder-dialog' && m.state === 'close' && m.id === askedLeft.id), true, 'and the parent is told to take it down');

  /* ── the protocol, and who runs the host (desktop #288, #289) ───────────────
   * A host whose number is not the board's is refused at registration, in
   * words that say what to do, and the words reach the log, the parent and
   * /api/floor. The host keeps trying, so a board rebuilt beside a running
   * host says it for the seconds until the host restarts, and the app shows
   * it until one side is updated. */
  console.log('\n  a host refused for its protocol, and one the app runs');
  host.kill('SIGTERM');
  await new Promise((r) => host.once('exit', r));
  host = startHost('host-test-1', { ORCH_HOST_PROTOCOL: '0', ORCH_HOST_SUPERVISOR: 'app', ORCH_FOLDER_DIALOG: 'parent' }, { ipc: true });
  const toldParent = await until(() => host.said.find((m) => m.type === 'registration' && m.state === 'refused') ?? null, 10000);
  assert(toldParent, 'the host tells its parent the registration was refused');
  assert(/^The host "Test Mac" is behind this board: it sends no protocol version|^The host "Test Mac" is behind this board: it speaks protocol 0/.test(toldParent?.why ?? ''), `in the board's words ("${toldParent?.why}")`);
  assert(/Update the Orchestratinator app, which carries the host\.$/.test(toldParent?.why ?? ''), 'which, for an app-run host, send the person to the app');
  eq([toldParent?.what, toldParent?.host?.protocol, typeof toldParent?.board?.protocol], ['protocol', 0, 'number'], 'with both numbers');
  assert(/registration refused: The host "Test Mac" is behind this board/.test(host.log), 'and the log says the same');
  assert(await until(() => (/registration refused \(protocol 0 here, \d+ at the board\); retrying in/.test(host.log) ? true : null), 8000), 'and keeps trying on the run loop\'s backoff, one short line a try');
  eq((host.log.match(/registration refused: The host/g) ?? []).length, 1, 'the words once, not once a try');
  const refusedRow = (await floor()).hosts.find((h) => h.host_id === 'host-test-1');
  eq([refusedRow?.live, refusedRow?.refused], [false, toldParent?.why], '/api/floor shows the host refused, not live, with the words');
  assert(/protocol 0 · clone .* run by the desktop app, which updates it/.test(host.log), 'the startup line names the protocol and who runs the host');
  host.kill('SIGTERM');
  await new Promise((r) => host.once('exit', r));
  host = startHost('host-test-1');
  assert(await until(async () => (deskOf(await floor(), 'free')?.hosted?.live ? true : null), 15000), 'a host speaking the board\'s protocol is back');
  eq((await floor()).hosts.find((h) => h.host_id === 'host-test-1')?.refused, null, 'and the refusal is gone from its row');

  // 0.17.7, QA's item on #79: every registration reset each desk to idle, and
  // only a turn's start said working again, so a turn whose newest row was not
  // a tool read idle from the host's next heartbeat, or a board restart, to
  // its end (measured on a real 2.1.332: 69 of 75 reads idle in a 38 s turn
  // with no tool, at a 10 s heartbeat). The host says each desk's turn again
  // at every registration (`turn_state`), in its events' order.
  console.log('\n  a turn\'s state across registrations and a board restart (0.17.7)');
  host.kill('SIGTERM');
  await new Promise((r) => host.once('exit', r));
  host = startHost('host-test-1', { ORCH_HOST_HEARTBEAT_MS: '700' });
  assert(await until(async () => (deskOf(await floor(), 'free')?.hosted?.live ? true : null), 15000), 'the fixture: the host is back, registering every 0.7 s');
  const workingFor = async (ms) => { const out = []; const end = Date.now() + ms; while (Date.now() < end) { out.push(!!deskOf(await floor(), 'free')?.working); await sleep(120); } return out; };
  await until(async () => (deskOf(await floor(), 'free')?.working === false ? true : null), 15000);
  const idleReads = await workingFor(2500);
  eq(idleReads.filter(Boolean).length, 0, `an idle desk stays idle across its host's registrations (${idleReads.length} reads; inverse b)`);
  let tMark = await lastId();
  // 15 s, so that it is still running when the board is back: the start, the
  // reads and the restart took more than the 7 it had at load 110 to 150,
  // and the row below then read the idle after its end (0.19.3, three runs).
  await chat('free', 'QUIET 15000');
  const askedAt = Date.now();
  assert(await until(async () => (deskOf(await floor(), 'free')?.working ? true : null), 5000), 'the fixture: a turn with no tool starts, and the desk reads working');
  const quietReads = await workingFor(2500);
  eq(quietReads.filter((w) => !w).length, 0, `and reads working through its host's registrations, its newest row not a tool (${quietReads.length} reads)`);
  const wasServer = server;
  await new Promise((done) => { wasServer.once('exit', done); wasServer.kill('SIGTERM'); });
  server = startServer();
  assert(await waitHealthy(), 'the fixture: the board restarts mid-turn, on the same database');
  const backAt = Date.now() - askedAt;
  const backReads = await workingFor(1500);
  eq(backReads.filter((w) => !w).length, 0, `and after the restart it still reads working, to the turn's end (${backReads.length} reads, ${(backAt / 1000).toFixed(1)} to ${((Date.now() - askedAt) / 1000).toFixed(1)} s into a 15 s turn)`);
  assert(!!(await until(async () => (await turnRows()).find((r) => r.id > tMark && r.text === 'QUIET-DONE') ?? null, 15000)), 'the fixture: the turn finishes');
  assert(await until(async () => (deskOf(await floor(), 'free')?.working === false ? true : null), 5000), 'and the desk reads idle at its end');
  const doneReads = await workingFor(2000);
  eq(doneReads.filter(Boolean).length, 0, 'and stays idle across the registrations after: a working said before the end never comes back');
  // Inverse a: turns that end at any point of the heartbeat, one of them
  // between the host saying it again and the board's next read.
  for (const ms of [250, 430, 610, 790]) {
    tMark = await lastId();
    await chat('free', `QUIET ${ms}`);
    await until(async () => (await turnRows()).find((r) => r.id > tMark && r.text === 'QUIET-DONE') ?? null, 10000);
  }
  await sleep(400);
  const shortReads = await workingFor(2000);
  eq(shortReads.filter(Boolean).length, 0, 'four short turns ending at any point of the host\'s heartbeat leave the desk idle (inverse a)');
  // A Claude Code that ends mid-turn: its working must not stand, now that a
  // registration no longer resets it. The host says idle at the exit, and
  // says the turn again at its next registration.
  tMark = await lastId();
  await chat('free', 'QUIET 9000');
  assert(await until(async () => (deskOf(await floor(), 'free')?.working ? true : null), 5000), 'the fixture: another turn with no tool, working');
  // Its process, from Claude Code's roster as the stand-in writes it (the
  // floor's payload names no pid): the entry in the desk's folder that runs.
  const procEntry = readdirSync(SESSIONS_DIR).map((f) => { try { return JSON.parse(readFileSync(`${SESSIONS_DIR}/${f}`, 'utf8')); } catch { return null; } })
    .filter((e) => e?.cwd === REPO && e.kind !== 'bg' && (() => { try { process.kill(e.pid, 0); return true; } catch { return false; } })())
    .sort((a, b) => (b.startedAt ?? 0) - (a.startedAt ?? 0))[0] ?? null;
  const procPid = procEntry?.pid ?? 0;
  assert(procPid > 0, 'the fixture: the desk names its Claude Code\'s pid', String(procPid));
  // SIGTERM, as an app quit or a restart ends it: a real one exits 143 and
  // the host says nothing of an end on purpose (onPurpose), so no error
  // turn's idle covers it. SIGKILL would: agent_exited sets idle by itself.
  // Only a pid that was read: signalling 0 is this suite's whole process
  // group, npm and a mutant runner's lane with it. That was the SIGTERM "about
  // six minutes into test:host" of 2026-12-12 whose sender was never found.
  if (procPid > 0) { try { process.kill(procPid, 'SIGTERM'); } catch { /* gone */ } }
  assert(await until(async () => (deskOf(await floor(), 'free')?.working === false ? true : null), 3000), 'a desk whose Claude Code is ended mid-turn reads idle within seconds, not working for good');
  // 0.19.8 P7: the same conversation then open in a terminal of the
  // person's own, mid-turn by its hook. The host runs nothing there and
  // knows nothing of that turn, so its registrations (every 0.7 s here)
  // say no idle over it; until 0.19.8 each one put it back to idle.
  {
    const sid = procEntry?.sessionId ?? SESSION_ID;
    const term = spawn('sleep', ['60'], { stdio: 'ignore' });
    rosterEntry(term.pid, REPO, sid, 'a terminal');
    assert(!!(await heldBy('free', 'editor', undefined, 8000)), 'the fixture: the conversation is open in a terminal');
    await json('/api/ingest', { channel: CH, agent: 'free', session_id: sid, hook_event_name: 'UserPromptSubmit', cwd: REPO, prompt: 'from the terminal' });
    assert(await until(async () => (deskOf(await floor(), 'free')?.working ? true : null), 5000), 'the fixture: the terminal\'s turn reads working');
    const termReads = await workingFor(2500);
    eq(termReads.filter((w) => !w).length, 0, `a terminal's turn still reads working across the host's registrations (${termReads.length} reads)`);
    await json('/api/ingest', { channel: CH, agent: 'free', session_id: sid, hook_event_name: 'Stop', cwd: REPO });
    term.kill();
    dropRosterEntry(term.pid);
    assert(!!(await heldBy('free', null, undefined, 8000)), 'the fixture: the terminal gone, nothing holds it');
  }
  host.kill('SIGTERM');
  await new Promise((r) => host.once('exit', r));
  host = startHost('host-test-1');
  assert(await until(async () => (deskOf(await floor(), 'free')?.hosted?.live ? true : null), 15000), 'the fixture: the host with its usual heartbeat is back');
  host.kill('SIGTERM');
  await new Promise((r) => host.once('exit', r));
  host = startHost('host-test-1', { ORCH_FOLDER_DIALOG: 'parent' });
  assert(await until(() => (/ORCH_FOLDER_DIALOG=parent, but nothing started this process with a message port/.test(host.log) ? true : null), 8000),
    'a host told to ask a parent it was not started with says so at startup');
  assert(await until(async () => (deskOf(await floor(), 'free')?.hosted?.live ? true : null), 15000), 'and runs');
  eq((await (await json('/api/floor/folders')).json()).hosts.find((h) => h.host_id === 'host-test-1')?.dialog, false, 'with no dialog, so the page draws its own list for it');

  // The host's half of takeHostWork's guarantee (milestone audit
  // 2026-11-17, finding 4): it says what it finished, and a host told to
  // stop finishes the item in hand and hands back what it never started, so
  // nothing it took is left unfinished and unsaid. Read off the board's own
  // table: what the host reported is the fact, not what the page shows.
  // `HOLD <ms>` is a message the stand-in takes only after that long, so the
  // host is still on one when the next are queued.
  console.log('\n  work in hand when the host stops');
  {
    const { default: Database } = await import('better-sqlite3');
    const rows = (sql, ...a) => { const db = new Database(DB_PATH, { readonly: true }); try { return db.prepare(sql).all(...a); } finally { db.close(); } };
    const mark = rows(`SELECT COALESCE(MAX(id), 0) AS m FROM host_outbox`)[0].m;
    eq((await chat('free', 'reported finished')).status, 200, 'a message is sent');
    assert(await until(() => (received().includes('reported finished') ? true : null), 20000), 'and delivered');
    assert(await until(() => (rows(`SELECT done_at FROM host_outbox WHERE id > ? AND kind = 'chat'`, mark)[0]?.done_at ? true : null), 15000),
      'and the host reports it finished, on its next poll');
    const mark2 = rows(`SELECT COALESCE(MAX(id), 0) AS m FROM host_outbox`)[0].m;
    // The host takes the first alone and the rest in one poll once that is
    // done, and the stop waits until at least two are taken and unfinished.
    // With fewer, the later ones were never taken at all, and "back in line"
    // said nothing about the release (the first cut of this row: its mutant,
    // the release emptied, stayed green).
    for (const t of ['HOLD 1500 in line one', 'HOLD 1500 in line two', 'HOLD 1500 in line three', 'HOLD 1500 in line four']) await chat('free', t);
    const held = await until(() => (rows(`SELECT id FROM host_outbox WHERE id > ? AND taken_at IS NOT NULL AND done_at IS NULL`, mark2).length >= 2 ? true : null), 30000);
    assert(held, 'the fixture: the host is holding more than the one it is delivering when it is told to stop');
    const exited = new Promise((done) => host.once('exit', done));
    host.kill('SIGTERM');
    await Promise.race([exited, sleep(25000)]);
    const after = rows(`SELECT id, taken_at, done_at FROM host_outbox WHERE id > ?`, mark2);
    eq(after.filter((r) => r.taken_at && !r.done_at).length, 0, `a host stopped with messages in its line leaves none taken and unfinished: each is done or handed back (${after.filter((r) => r.done_at).length} done, ${after.filter((r) => !r.taken_at).length} back in line)`);
    assert(after.filter((r) => !r.taken_at).length >= 1, 'and what it held and never started was handed back, not only never taken');
    // The host stopping ends its desks' Claude Codes: they are its children.
    assert(await until(() => (standIns().length === 0 ? true : null), 8000), `and a host that stops leaves none of its desks' Claude Codes running${standIns().length ? ` (pids ${standIns().join(', ')})` : ''}`);
    // Back in line is for the next run of this host; none comes in this
    // suite, so they are taken out of the line rather than left to be sent
    // by a host a later section starts.
    const db = new Database(DB_PATH);
    try { db.prepare(`DELETE FROM host_outbox WHERE id > ? AND taken_at IS NULL`).run(mark2); } finally { db.close(); }
    host = startHost();
    assert(await until(async () => (deskOf(await floor(), 'free')?.hosted?.live ? true : null), 20000), 'and a new run of the host is up again for what follows');
    await sleep(WATCH_SETTLE_MS);
    // Two things asked for while the host is busy are handed over together,
    // and wait for each other here, not on the board (0.19.12). The folder
    // dialog behind a slow item: the page gave up at 8 s, and the dialog
    // opened in front of nobody, because only the board's half of the wait
    // was counted.
    const busy = async (ms) => {
      const from = rows(`SELECT COALESCE(MAX(id), 0) AS m FROM host_outbox`)[0].m;
      await chat('free', `HOLD ${ms} the line`);
      return until(() => (rows(`SELECT taken_at FROM host_outbox WHERE id > ? AND kind = 'chat'`, from)[0]?.taken_at ? true : null), 15000);
    };
    // This run has a folder dialog. Its desk's Claude Code is started first: only a running one holds the line.
    const awake = await lastId();
    await chat('free', 'awake for the dialog');
    assert(await until(async () => ((await newRows(awake)).some((r) => r.text === 'ECHO:awake for the dialog') && deskOf(await floor(), 'free')?.working === false ? true : null), 20000), 'the fixture: the desk\'s Claude Code is running, its turn over');
    const dialogsBefore = dialogLog().length;
    const pickSaid = await pickAt();
    const logAt = host.log.length;
    assert(await busy(1000), 'the fixture: the host is on a message');
    await chat('free', 'HOLD 6500 in front of the dialog');
    eq((await pickAsk()).status, 200, 'the fixture: the folder dialog is asked for behind a message that takes 6.5 s');
    assert(await until(() => (/not opening the folder dialog — it was asked for ([7-9]|\d\d)s ago/.test(host.log.slice(logAt)) ? true : null), 30000), 'a folder dialog that waited on this computer behind slow work is not opened, and the log says how long it waited in all');
    eq([dialogLog().length, await pickAt()], [dialogsBefore, pickSaid], 'no dialog opened, and nothing was said to the board as if one had');
    // Two searches at once, from two windows: the one replaced is answered
    // too, so its page does not wait three minutes for nothing.
    eq(await twoSearches(), ['done with nothing, a newer search replaced this one', 'c-second-words: 1'], 'a search replaced by a newer one is answered as that, and the newer one is answered as itself');
  }

  /* ── a new team, made in one go (Team templates, 0.17.11) ─────────────────
   * POST /api/floor/team: the board makes the floor under the typed title,
   * and the host makes <home>/orchestratinator/<team>/<agent>/ for each
   * agent, writes each new folder's CLAUDE.md and binds each agent through
   * bind(), Take a desk's own path. A folder already there is never reused. */
  console.log('\n  a new team, made in one go');
  {
    const deskOn = (f, ch, a) => f.channels.find((c) => c.channel === ch)?.desks.find((d) => d.agent === a);
    const quiet = await json('/api/floor/team', { title: 'Quiet Room' });
    eq(quiet.status, 200, 'an empty team is made with a name alone, and no host');
    eq((await quiet.json()).channel, 'quiet-room', 'its floor id is made from the name');
    const qf = (await floor()).channels.find((c) => c.channel === 'quiet-room');
    eq([qf?.title ?? null, qf?.desks.length ?? null], ['Quiet Room', 0], 'and the floor is on the board at once, titled as typed, with nobody on it');
    const regs = await (await json('/api/floor/folders')).json();
    const me = regs.hosts.find((h) => h.host_id === 'host-test-1');
    eq([me?.teams, me?.home], [true, HOME], 'the host says it makes teams, and where its home is');
    // 0.17.13, item 5: the host says its Documents (on Windows the one
    // Explorer shows, which may be OneDrive's), and Take a desk's host list
    // serves it for the wizard's Folders line. Off Windows it is <home>/Documents.
    eq(me?.documents, join(HOME, 'Documents'), 'and where its Documents folder is, for the team folder');
    // A folder from an earlier team of the same name: the new team's folder
    // takes -2 rather than writing into it.
    mkdirSync(`${HOME}/Documents/orchestratinator/garden-planner`, { recursive: true });
    const before = argvLog().length;
    const made = await json('/api/floor/team', {
      title: 'Garden Planner', host_id: 'host-test-1', template: 'test',
      agents: [{ name: 'Planner', description: 'Plans the beds' }, { name: 'Priya', agent: 'Seed buyer' }],
    });
    eq(made.status, 200, 'a team of two is accepted');
    const madeBody = await made.json();
    eq([madeBody.channel, madeBody.agents.map((a) => a.agent)], ['garden-planner', ['planner', 'seed-buyer']], 'ids made from what was typed: the team name, a name, a typed role');
    const up = await until(async () => {
      const f = await floor();
      return ['planner', 'seed-buyer'].every((a) => deskOn(f, 'garden-planner', a)?.hosted?.live) ? f : null;
    }, 30000);
    assert(!!up, 'both agents are seated and their host runs them');
    const base = `${HOME}/Documents/orchestratinator/garden-planner-2`;
    eq([existsSync(`${base}/planner`), existsSync(`${base}/seed-buyer`)], [true, true], 'each in a new folder of its own, inside a team folder that was not there before (-2 beside the old one)');
    eq(existsSync(`${HOME}/Documents/orchestratinator/garden-planner/planner`), false, 'and nothing was made in the folder that was already there');
    eq(deskOn(up, 'garden-planner', 'seed-buyer')?.persona, 'Priya', 'the name typed is the name the desk wears');
    const brief = readFileSync(`${base}/planner/CLAUDE.md`, 'utf8');
    assert(brief.includes('You are **Planner**, one of the agents on the **Garden Planner** team') && brief.includes('`planner`'), 'each new folder has a CLAUDE.md saying who the agent is, on which team, under which id');
    assert(brief.includes('Plans the beds') && brief.includes('- **Priya** (`seed-buyer`)'), 'with its job, and its teammates by name and id');
    assert(!readFileSync(`${base}/seed-buyer/CLAUDE.md`, 'utf8').includes('## Your job'), 'an agent with no description has no "Your job" section');
    eq(localCfg().projects?.[`${base}/seed-buyer`]?.mcpServers?.orchestratinator?.headers?.['X-Agent'], 'seed-buyer', 'each folder is bound in local scope as its agent, as a take binds it');
    // Waited for: a desk reads live once it is bound and registered, a
    // moment before its stand-in writes its own line to argv.log (red once
    // at load 9 on that gap, with both launches in the host's log).
    eq(!!(await until(async () => launches(before).filter((a) => !a.includes('--resume')).length >= 2, 10000)), true, 'and each agent\'s Claude Code is started, on a new conversation');
    const takes = await Promise.all(['planner', 'seed-buyer'].map((a) => json(`/api/floor/take?host_id=host-test-1&channel=garden-planner&agent=${a}`).then((r) => r.json())));
    eq(takes.map((t) => t.take?.state), ['seated', 'seated'], 'the board reads each agent as a take that was seated');
    const twice = await json('/api/floor/team', { title: 'Garden Planner' });
    const twiceBody = await twice.json();
    eq([twiceBody.channel, twiceBody.title], ['garden-planner-2', 'Garden Planner 2'], 'a second team of the same name takes -2, and its title says so');
    eq((await json('/api/floor/team', { title: 'Dupes', host_id: 'host-test-1', agents: [{ name: 'QA' }, { name: 'qa' }] })).status, 400, 'two agents of one id on a team is refused');
    eq((await json('/api/floor/team', { title: '!!!' })).status, 400, 'a name with no letter or digit in it is refused');
    {
      // A team in another script, through the real host (QA's 0.17.13 I3b:
      // only test:floor's stand-in made one). The ids are the fallbacks, the
      // typed words are the title and the name, a second team of that title
      // is numbered against it, and the agent is seated in a folder named by
      // the floor id.
      const ru = await json('/api/floor/team', { title: 'Команда', host_id: 'host-test-1', agents: [{ name: 'Аналитик' }] });
      eq(ru.status, 200, 'a team named in Cyrillic, with a Cyrillic agent, is accepted');
      const ruBody = await ru.json();
      assert(/^team(-\d+)?$/.test(ruBody.channel ?? '') && /^agent(-\d+)?$/.test(ruBody.agents?.[0]?.agent ?? ''), `the ids are the fallbacks — ${JSON.stringify([ruBody.channel, ruBody.agents])}`);
      const ruUp = await until(async () => { const f = await floor(); return deskOn(f, ruBody.channel, ruBody.agents[0].agent)?.hosted?.live ? f : null; }, 30000);
      eq([!!ruUp, deskOn(ruUp, ruBody.channel, ruBody.agents?.[0]?.agent)?.persona, ruUp?.channels.find((c) => c.channel === ruBody.channel)?.title], [true, 'Аналитик', 'Команда'],
        'its agent is seated and run by the host, wearing the typed name, on a floor titled as typed');
      const ruDir = Object.entries(localCfg().projects ?? {}).find(([, v]) => v?.mcpServers?.orchestratinator?.headers?.['X-Channel'] === ruBody.channel)?.[0] ?? '';
      assert(ruDir.startsWith(`${HOME}/Documents/orchestratinator/${ruBody.channel}`) && ruDir.endsWith(`/${ruBody.agents[0].agent}`) && readFileSync(`${ruDir}/CLAUDE.md`, 'utf8').includes('**Аналитик**'),
        `in a folder named by the floor and agent ids, bound there, with its brief naming it as typed — ${ruDir}`);
      const ru2 = await (await json('/api/floor/team', { title: 'Команда' })).json();
      eq(ru2.title, 'Команда 2', 'a second team of that title is numbered against it');
    }
    // An agent's folder that is there already in the team folder chosen
    // (0.17.13, QA's #82 inversion H2: nothing read it red). The agent takes
    // -2 beside it, and what was there is left exactly as it was.
    const seedBase = `${HOME}/teams/seed-room`;
    mkdirSync(`${seedBase}/planner`, { recursive: true });
    writeFileSync(`${seedBase}/planner/CLAUDE.md`, 'somebody else\'s planner\n');
    const seed = await json('/api/floor/team', { title: 'Seed Room', host_id: 'host-test-1', base: seedBase, agents: [{ name: 'Planner' }] });
    eq(seed.status, 200, 'the fixture: a team of one asked for in a folder of the person\'s choosing');
    const seedUp = await until(async () => (deskOn(await floor(), 'seed-room', 'planner')?.hosted?.live ? true : null), 30000);
    assert(!!seedUp, 'the fixture: its agent is seated');
    eq([existsSync(`${seedBase}/planner-2/CLAUDE.md`), localCfg().projects?.[`${seedBase}/planner-2`]?.mcpServers?.orchestratinator?.headers?.['X-Agent']], [true, 'planner'],
      'an agent whose folder is there already in the team folder gets planner-2 beside it, and is bound there');
    eq(readFileSync(`${seedBase}/planner/CLAUDE.md`, 'utf8'), 'somebody else\'s planner\n', 'and the folder that was there is left exactly as it was');
    // P16 (0.19.9): Try again when only some of a team started. One agent's
    // folder can't be made (a dangling link where it goes: EEXIST), the other
    // starts; with the link gone, `again` starts the one refused on the same
    // floor, in the team's folder, read from the started agent's (no `base`
    // sent), and leaves the one that started alone.
    {
      const tryBase = `${HOME}/teams/try-room`;
      mkdirSync(tryBase, { recursive: true });
      let links = true;
      try { symlinkSync(`${HOME}/teams/nowhere`, `${tryBase}/scout`); } catch (err) { if (process.platform !== 'win32' || err.code !== 'EPERM') throw err; links = false; }
      if (!links) console.log('  - P16 skipped: no symlinks on this Windows (Developer Mode off)');
      else {
        const roster = [{ name: 'Lead', description: 'Leads' }, { name: 'Scout' }];
        // A stand-in writes its line to argv.log a moment after its desk reads
        // live (the Garden Planner row's gap), so the rows above can still be
        // writing theirs: the log is let go quiet before each mark below.
        const quiet = async () => { let n = -1; for (let i = 0; i < 40 && argvLog().length !== n; i++) { n = argvLog().length; await sleep(500); } };
        await quiet();
        const before15 = argvLog().length;
        const first = await (await json('/api/floor/team', { title: 'Try Room', host_id: 'host-test-1', base: tryBase, agents: roster })).json();
        const takeOf = (a) => json(`/api/floor/take?host_id=host-test-1&channel=${first.channel}&agent=${a}`).then((r) => r.json()).then((t) => t.take?.state ?? null);
        const settled = await until(async () => { const t = await Promise.all(['lead', 'scout'].map(takeOf)); return t.every((x) => x === 'seated' || x === 'refused') ? t : null; }, 30000);
        eq(settled, ['seated', 'refused'], 'P16: the fixture: one agent started, the other refused (its folder could not be made)');
        // Lead's own line, or it lands after before16 and counts as Try
        // again's (red 4 of 4 at load 6 to 7, seed-room's and lead's lines
        // each about a second behind the take reading seated).
        await launchedSince(before15, 1, 10000);
        await quiet();
        rmSync(`${tryBase}/scout`, { force: true });
        const before16 = argvLog().length;
        const again = await json('/api/floor/team', { title: 'Try Room', host_id: 'host-test-1', agents: roster.map((a, i) => ({ ...a, agent: first.agents[i].agent })), again: { channel: first.channel, agents: ['scout', 'lead'] } });
        const againBody = await again.json();
        eq([again.status, againBody.channel, againBody.agents.map((a) => a.agent)], [200, first.channel, ['scout']], 'P16: Try again is taken on the same floor, for the one that did not start only');
        eq(await until(async () => ((await takeOf('scout')) === 'seated' ? 'seated' : null), 30000), 'seated', 'P16: and it is seated');
        eq(localCfg().projects?.[`${tryBase}/scout`]?.mcpServers?.orchestratinator?.headers?.['X-Agent'], 'scout', 'P16: in the team\'s folder, read from the agent that started, bound there');
        assert(existsSync(`${tryBase}/scout/CLAUDE.md`) && readFileSync(`${tryBase}/scout/CLAUDE.md`, 'utf8').includes('- **Lead** (`lead`)'), 'P16: its CLAUDE.md names the whole team');
        eq((await (await json('/api/floor/team', { title: 'Try Room', host_id: 'host-test-1', agents: roster, again: { channel: 'not-a-floor', agents: ['scout'] } })).json()).code, 'no_floor', 'P16: a floor that is not there is refused');
        await sleep(1500);
        const fresh16 = launches(before16).filter((a) => !a.includes('--resume'));
        eq(fresh16.length, 1, `P16: one Claude Code started, the refused agent's; the one that started is left alone${fresh16.length === 1 ? '' : ` — ${JSON.stringify(fresh16)}`}`);
        eq((await floor()).channels.filter((c) => c.title === 'Try Room').length, 1, 'P16: and no second floor is made');
        for (const a of ['lead', 'scout']) eq((await json('/api/floor/desk/leave', { channel: first.channel, agent: a })).status, 200, `P16: the fixture: ${a} left`);
        assert(await until(async () => { const f = await floor(); return ['lead', 'scout'].every((a) => deskOn(f, first.channel, a)?.hosted?.state === 'offline') ? true : null; }, 20000), 'P16: the fixture: offline again');
      }
    }
    // Left as the rows after this expect them: those desks left, their
    // processes ended.
    for (const a of ['planner', 'seed-buyer']) eq((await json('/api/floor/desk/leave', { channel: 'garden-planner', agent: a })).status, 200, `the fixture: ${a} left`);
    eq((await json('/api/floor/desk/leave', { channel: 'seed-room', agent: 'planner' })).status, 200, 'the fixture: seed-room\'s planner left');
    assert(await until(async () => { const f = await floor(); return ['planner', 'seed-buyer'].every((a) => deskOn(f, 'garden-planner', a)?.hosted?.state === 'offline') && deskOn(f, 'seed-room', 'planner')?.hosted?.state === 'offline' ? true : null; }, 20000), 'the fixture: all offline again');
  }

  /* ── the Documents folder, read in the background (QA's #84 F1 re-measure) ─
   * On Windows the read is a PowerShell start, seconds when cold, so the host
   * registers without waiting on it and registers again when it answers
   * with another folder; a team waits for it; and a read that fails is
   * <home>/Documents, never an unhandled rejection that ends the host. The
   * answer is played by ORCH_DOCUMENTS_STANDIN (host/index.js), one host
   * run each, because each run reads it once. */
  console.log('\n  the Documents folder, read in the background');
  {
    const deskOn = (f, ch, a) => f.channels.find((c) => c.channel === ch)?.desks.find((d) => d.agent === a);
    const docsOf = async () => (await (await json('/api/floor/folders')).json()).hosts.find((h) => h.host_id === 'host-test-1')?.documents ?? null;
    const standin = `${FIX}/documents-standin.json`;
    const restart = async (env = {}) => {
      const exited = new Promise((done) => host.once('exit', done));
      host.kill('SIGTERM');
      await Promise.race([exited, sleep(25000)]);
      host = startHost('host-test-1', env);
      return host;
    };
    const leaveTeam = async (channel, agent) => {
      eq((await json('/api/floor/desk/leave', { channel, agent })).status, 200, `the fixture: ${channel}'s ${agent} left`);
      assert(await until(async () => (deskOn(await floor(), channel, agent)?.hosted?.state === 'offline' ? true : null), 20000), `the fixture: ${channel}'s ${agent} offline again`);
    };

    // An answer that differs: one more registration, not the next heartbeat
    // (a minute). No work is sent in this run, because a bind registers too.
    const oneDrive = `${HOME}/OneDrive/Documents`;
    mkdirSync(oneDrive, { recursive: true });
    writeFileSync(standin, JSON.stringify({ dir: oneDrive, after_ms: 3000 }));
    eq(await docsOf(), join(HOME, 'Documents'), 'the fixture: the board has the last run\'s <home>/Documents');
    const t0 = Date.now();
    const h1 = await restart({ ORCH_DOCUMENTS_STANDIN: standin });
    const moved = await until(async () => ((await docsOf()) === oneDrive ? true : null), 20000);
    assert(!!moved && Date.now() - t0 < 30000, `a Documents read that answers another folder is registered at once, not at the next heartbeat (${Date.now() - t0} ms)`);
    assert(!/could not be read/.test(h1.log), 'and an answer is not a failure');

    // A team started before the read answers waits for it, and its folder is
    // under the answer, not under the <home>/Documents said meanwhile.
    const late = `${HOME}/Late/Documents`;
    mkdirSync(late, { recursive: true });
    writeFileSync(standin, JSON.stringify({ dir: late, after_ms: 6000 }));
    await restart({ ORCH_DOCUMENTS_STANDIN: standin });
    const asked = await json('/api/floor/team', { title: 'Docs Wait', host_id: 'host-test-1', agents: [{ name: 'Scribe' }] });
    eq(asked.status, 200, 'the fixture: a team of one asked for as the host starts, its Documents read still out');
    assert(!!(await until(async () => (deskOn(await floor(), 'docs-wait', 'scribe')?.hosted?.live ? true : null), 40000)), 'the fixture: its agent is seated');
    eq([existsSync(`${late}/orchestratinator/docs-wait/scribe`), existsSync(`${HOME}/Documents/orchestratinator/docs-wait`)], [true, false],
      'a team started before the Documents read answers waits for it: its folder is under the folder read, never under <home>/Documents');
    await leaveTeam('docs-wait', 'scribe');

    // A read that fails: the host stays up, says it once, and a team goes
    // under <home>/Documents.
    writeFileSync(standin, JSON.stringify({ reject: 'the stand-in read failed' }));
    const h3 = await restart({ ORCH_DOCUMENTS_STANDIN: standin });
    await sleep(3000);
    eq(h3.exitCode, null, 'a Documents read that fails does not end the host (no unhandled rejection)');
    assert(/the Documents folder could not be read \(the stand-in read failed\)/.test(h3.log), 'and the host says it, in the failure\'s own words');
    const fb = await json('/api/floor/team', { title: 'Docs Fallback', host_id: 'host-test-1', agents: [{ name: 'Scribe' }] });
    eq(fb.status, 200, 'the fixture: a team asked for after the failed read');
    assert(!!(await until(async () => (deskOn(await floor(), 'docs-fallback', 'scribe')?.hosted?.live ? true : null), 40000)), 'the fixture: its agent is seated');
    eq(existsSync(`${HOME}/Documents/orchestratinator/docs-fallback/scribe`), true, 'and a team then goes under <home>/Documents');
    eq((h3.log.match(/the Documents folder could not be read/g) ?? []).length, 1, 'said once, not at every registration or team');
    await leaveTeam('docs-fallback', 'scribe');

    // Back to a plain host for what follows.
    await restart();
    assert(await until(async () => (deskOf(await floor(), 'free')?.hosted?.live ? true : null), 20000), 'the fixture: a plain run of the host is up again for what follows');
    await sleep(WATCH_SETTLE_MS);
  }

  // A host killed outright says nothing at the end, so what it finished has
  // to have been said already (QA, the re-measure's L1). It used to ride the
  // next poll, after the whole batch, and every message of a batch the host
  // had delivered before it was killed was said lost on its desk: "send it
  // again" about words Claude Code had. The fixture makes the batch: one
  // message is taken alone, and three more are queued while it goes in, so
  // the next poll takes them together.
  console.log('\n  work finished in the middle of a batch, and then the host is killed');
  {
    const { default: Database } = await import('better-sqlite3');
    const rows = (sql, ...a) => { const db = new Database(DB_PATH, { readonly: true }); try { return db.prepare(sql).all(...a); } finally { db.close(); } };
    const mark = rows(`SELECT COALESCE(MAX(id), 0) AS m FROM host_outbox`)[0].m;
    const byText = () => Object.fromEntries(rows(`SELECT payload, taken_at, done_at FROM host_outbox WHERE id > ? AND kind = 'chat'`, mark)
      .map((r) => [JSON.parse(r.payload).text, r]));
    await chat('free', 'HOLD 1500 batch one');
    assert(await until(() => (byText()['HOLD 1500 batch one']?.taken_at ? true : null), 15000), 'the fixture: the first message is taken alone');
    for (const t of ['HOLD 1000 batch two', 'HOLD 1500 batch three', 'HOLD 1500 batch four']) await chat('free', t);
    assert(await until(() => (received().includes('batch two') ? true : null), 30000), 'the fixture: the first of the batch of three is sent');
    const saidAt = await until(() => (byText()['HOLD 1000 batch two']?.done_at ? { fourSent: received().includes('batch four') } : null), 15000);
    assert(saidAt && !saidAt.fourSent, `a message finished in the middle of a batch is said done before the batch ends${!saidAt ? ' (never said)' : saidAt.fourSent ? ' (said only once "batch four" was sent)' : ''}`);
    const open = Object.entries(byText()).filter(([, r]) => r.taken_at && !r.done_at).map(([t]) => t);
    // What the next run reads to end a leftover (task 340): the record of
    // this run's desk processes, kept at each start and exit.
    let rec = [];
    try { rec = JSON.parse(readFileSync(`${HOME}/.orchestratinator/desk-pids-host-test-1.json`, 'utf8')); } catch { /* none */ }
    const runningNow = standIns();
    assert(runningNow.length >= 1 && runningNow.every((pid) => rec.some((r) => r.pid === pid)), `the host keeps a record of its desks' running processes (${runningNow.join(', ')} running; ${rec.map((r) => r.pid).join(', ') || 'none'} recorded)`);
    host.kill('SIGKILL');
    assert(open.length >= 1, `the fixture: the host is killed with work of the batch still unfinished (${open.join(', ') || 'none'})`);
    // Its desks' Claude Codes outlive it until their input closes and the
    // turn in hand ends; the next run must not meet one still on the
    // conversation.
    assert(await until(() => (standIns().length === 0 ? true : null), 10000), 'the fixture: a killed host\'s Claude Codes end on their own, their input closed');
    const errorsBefore = new Set(((await turns('free')).rows ?? []).filter((r) => r.role === 'error').map((r) => r.id));
    host = startHost();
    const lost = await until(async () => {
      const said = ((await turns('free')).rows ?? []).filter((r) => r.role === 'error' && !errorsBefore.has(r.id)).map((r) => r.text ?? '');
      return said.length >= open.length ? said : null;
    }, 20000);
    assert(lost && open.every((t) => lost.some((s) => s.includes(`"${t}"`))), `the next run says what the killed one left unfinished, with its words (${open.join(', ')}) — ${(lost ?? []).join(' | ')}`);
    assert(lost && !lost.some((s) => s.includes('"HOLD 1000 batch two"')), 'and not the message it had finished and said');
    assert(await until(async () => (deskOf(await floor(), 'free')?.hosted?.live ? true : null), 20000), 'and the new run is up for what follows');
    await sleep(WATCH_SETTLE_MS);
  }

  /* ── a desk renamed on the board (0.18.4) ───────────────────────────────────
   * The operator renames a floor or an agent on the board (2026-12-10), and
   * the board sends each host a `rename` for every desk it runs that the
   * rename touches. The host follows quietly: its desk's Claude Code is not
   * stopped, everything it says from then on carries the new names, and the
   * binding on disk is written again so the next process starts as them.
   *
   * The board this suite runs has no rename of its own (that half is built
   * beside this one), so the work is put in its outbox directly, and what
   * the host says back is read where it is sent: a host of its own for this
   * section, pointed at a proxy that keeps every registration and event on
   * the way to the board. Its desks are bound to the proxy's address, which
   * is that host's board; the suite's own host reads them as another
   * board's and leaves them alone. */
  console.log('\n  a desk renamed on the board (0.18.4)');
  {
    const { default: Database } = await import('better-sqlite3');
    const work = (hostId, channel, agent, kind, payload) => {
      const db = new Database(DB_PATH);
      try { return Number(db.prepare(`INSERT INTO host_outbox (host_id, channel, agent, kind, payload) VALUES (?, ?, ?, ?, ?)`).run(hostId, channel, agent, kind, JSON.stringify(payload)).lastInsertRowid); } finally { db.close(); }
    };
    const said = [];
    const proxy = http.createServer((req, res) => {
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        const body = Buffer.concat(chunks);
        let parsed = null;
        try { parsed = body.length ? JSON.parse(body) : null; } catch { parsed = null; }
        if (req.url.startsWith('/api/host/events')) for (const ev of parsed?.events ?? []) said.push({ kind: 'event', ev });
        if (req.url.startsWith('/api/host/register')) said.push({ kind: 'register', body: parsed });
        const up = http.request({ host: 'localhost', port: PORT, path: req.url, method: req.method, headers: { ...req.headers, host: `localhost:${PORT}` } }, (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
        up.on('error', () => { try { res.writeHead(502); res.end('{}'); } catch { /* gone */ } });
        // A host that exits mid-poll leaves its long poll to the board standing
        // here unless it is ended with it, and the board then hands that poll
        // the next work: the stopped host took the message meant for the one
        // after it, and "work under the new names after a restart" went red
        // on its own (core-mac-mini, 18412).
        res.on('close', () => { if (!res.writableEnded) up.destroy(); });
        up.end(body);
      });
    });
    await new Promise((r) => proxy.listen(0, '127.0.0.1', r));
    const PROXY = `http://127.0.0.1:${proxy.address().port}`;
    const CH2 = `${CH}-renamed`;
    const RN = `${FIX}/rn`;
    const LOCAL_DIR = `${RN}/rn-local-dir`;
    const PROJ_DIR = `${RN}/rn-proj-dir`;
    const WATCH_DIR = `${RN}/rn-watch-dir`;
    // A desk whose binding cannot be rewritten (its .mcp.json made read-only
    // just before its rename): QA's #90 F2.
    const FAIL_DIR = `${RN}/rn-fail-dir`;
    mkdirSync(FAIL_DIR, { recursive: true });
    // A folder taken under a renamed desk's old name (0.19.9, R2).
    const TAKER = `${RN}/rn-taker`;
    mkdirSync(TAKER, { recursive: true });
    mkdirSync(LOCAL_DIR, { recursive: true });
    mkdirSync(PROJ_DIR, { recursive: true });
    mkdirSync(WATCH_DIR, { recursive: true });
    // Written by hand, as a person may: a server name of its own and the key
    // as a placeholder. A rename keeps both (the board's key never lands on
    // disk where a placeholder stood, and `/mcp reconnect <name>` still names it).
    const LOCAL_KEY = `\${RN_KEY:-${KEY}}`;
    const claudeJson = () => JSON.parse(readFileSync(`${HOME}/.claude.json`, 'utf8'));
    {
      const j = claudeJson();
      j.projects[LOCAL_DIR] = { mcpServers: { 'my-board': { type: 'http', url: `${PROXY}/mcp`, headers: { 'X-Channel': CH, 'X-Agent': 'rn-local', 'X-Orchestratinator-Key': LOCAL_KEY } } }, hasTrustDialogAccepted: true };
      j.projects[WATCH_DIR] = { mcpServers: { orchestratinator: { type: 'http', url: `${PROXY}/mcp`, headers: { 'X-Channel': CH, 'X-Agent': 'rn-watch', 'X-Orchestratinator-Key': KEY } } }, hasTrustDialogAccepted: true };
      writeFileSync(`${HOME}/.claude.json`, JSON.stringify(j, null, 2));
    }
    // Written by a person: four spaces, another server beside it, a header
    // spelled in lower case and an object on one line. A JSON.stringify of
    // it would not give these bytes back, so "in place" is seen.
    const projText = `{\n    "mcpServers": {\n        "notes": { "command": "notes-server", "args": ["--quiet"] },\n        "floor": {\n            "type": "http",\n            "url": "${PROXY}/mcp",\n            "headers": { "x-channel": "${CH}", "X-Agent": "rn-proj", "X-Orchestratinator-Key": "${KEY}" }\n        }\n    }\n}\n`;
    writeFileSync(`${PROJ_DIR}/.mcp.json`, projText);
    writeFileSync(`${FAIL_DIR}/.mcp.json`, JSON.stringify({ mcpServers: { orchestratinator: { type: 'http', url: `${PROXY}/mcp`, headers: { 'X-Channel': CH, 'X-Agent': 'rn-fail', 'X-Orchestratinator-Key': KEY } } } }, null, 2));

    // The helper on its own first: what it changes in a file, and what not.
    const M = await import('../host/mcp.js');
    const scratch = `${FIX}/rn-unit`;
    mkdirSync(scratch, { recursive: true });
    writeFileSync(`${scratch}/.mcp.json`, projText);
    const proxyOrigin = PROXY;
    eq(M.renameProjectEntry(scratch, { origin: proxyOrigin, from: { channel: CH, agent: 'rn-proj' }, to: { channel: CH, agent: 'rn-proj-2' } }), { ok: true, renamed: ['floor'], inPlace: true },
      'renameProjectEntry names the entry it renamed, and says it was rewritten in place');
    eq(readFileSync(`${scratch}/.mcp.json`, 'utf8'), projText.replace('"X-Agent": "rn-proj"', '"X-Agent": "rn-proj-2"'),
      'and the file is byte for byte what it was but for the one value');
    eq(M.renameProjectEntry(scratch, { origin: 'http://localhost:9', from: { channel: CH, agent: 'rn-proj-2' }, to: { channel: CH, agent: 'x' } }).renamed, [],
      'an entry for another board is not this board\'s to rename');
    const twoBoards = { mcpServers: { a: { type: 'http', url: `${PROXY}/mcp`, headers: { 'X-Channel': CH, 'X-Agent': 'same' } }, b: { type: 'http', url: 'http://localhost:9/mcp', headers: { 'X-Channel': CH, 'X-Agent': 'same' } } } };
    writeFileSync(`${scratch}/.mcp.json`, JSON.stringify(twoBoards));
    const both = M.renameProjectEntry(scratch, { origin: proxyOrigin, from: { channel: CH, agent: 'same' }, to: { channel: CH, agent: 'moved' } });
    const after = JSON.parse(readFileSync(`${scratch}/.mcp.json`, 'utf8'));
    eq([both.inPlace, after.mcpServers.a.headers['X-Agent'], after.mcpServers.b.headers['X-Agent']], [false, 'moved', 'same'],
      'the same names under another board\'s entry stay as they are, the file written out whole when the text cannot be changed in place');
    writeFileSync(`${scratch}/.mcp.json`, '{ not json');
    eq([M.renameProjectEntry(scratch, { origin: proxyOrigin, from: { channel: CH, agent: 'x' }, to: { channel: CH, agent: 'y' } }).ok, readFileSync(`${scratch}/.mcp.json`, 'utf8')], [false, '{ not json'],
      'a .mcp.json that is not JSON is refused and left as it is');
    rmSync(scratch, { recursive: true, force: true });

    // Every rename holds 1.5 s between the new names in memory and the
    // binding on disk (the seam in rename()), so the watch row below lands
    // a tick there every run.
    const rh = startHost('rename-host', { ORCH_URL: PROXY, ORCH_HOST_ROOTS: RN, ORCH_HOST_NAME: 'Rename Mac', ORCH_HOST_RENAME_GAP_MS: '1500' });
    try {
      const hostedAt = (agent, ch = CH) => until(async () => { const d = (await floor()).channels.find((c) => c.channel === ch)?.desks.find((x) => x.agent === agent); return d?.hosted?.live ? d : null; }, 20000);
      assert(!!(await hostedAt('rn-local')) && !!(await hostedAt('rn-proj')) && !!(await hostedAt('rn-watch')), 'the fixture: the renaming host has its desks, bound in local scope and by .mcp.json');
      assert(said.some((s) => s.kind === 'register' && s.body?.renames === true), 'a host says at registration that it follows a rename (renames: true)');
      const eventAfter = (mark, fn) => until(() => said.slice(mark).find((s) => s.kind === 'event' && fn(s.ev))?.ev ?? null, 20000);
      const echoed = (agent, text, ch = CH) => until(async () => ((await turnRows(agent, ch)).some((r) => r.text === text) ? true : null), 20000);

      // An idle desk, bound in local scope, its agent renamed.
      const r0 = await chat('rn-local', 'first words');
      eq(r0.status, 200, 'the fixture: a message to the desk starts its Claude Code');
      assert(await echoed('rn-local', 'ECHO:first words'), 'the fixture: and it answers');
      const pid = await until(() => pidIn(LOCAL_DIR));
      const argvMark = argvLog().length;
      let mark = said.length;
      work('rename-host', CH, 'rn-local', 'rename', { to: { channel: CH, agent: 'rn-local-2' } });
      const renamed = await eventAfter(mark, (ev) => ev.type === 'renamed' && ev.agent === 'rn-local-2');
      eq(renamed, { type: 'renamed', channel: CH, agent: 'rn-local-2', from: { channel: CH, agent: 'rn-local' } }, 'an idle desk renamed: the host says `renamed`, with the names it had');
      const entries = claudeJson().projects[LOCAL_DIR]?.mcpServers ?? {};
      eq(Object.fromEntries(Object.entries(entries).map(([n, s]) => [n, [s.url, s.headers['X-Channel'], s.headers['X-Agent'], s.headers['X-Orchestratinator-Key']]])),
        { 'my-board': [`${PROXY}/mcp`, CH, 'rn-local-2', LOCAL_KEY] }, 'its local-scope entry names the new agent, under the same server name, address and key (a placeholder kept as written), and the old one is gone');
      eq([pidIn(LOCAL_DIR), alive(pid), launches(argvMark)], [pid, true, []], 'and its Claude Code is the same process, still running: nothing was stopped or started');
      const at = said.findIndex((s) => s.kind === 'event' && s.ev === renamed);
      const reg = said.slice(mark, at).filter((s) => s.kind === 'register').pop()?.body;
      const regNames = (reg?.desks ?? []).map((d) => d.agent);
      eq([regNames.includes('rn-local-2'), regNames.includes('rn-local')], [true, false], 'the registration before it lists the desk by its new names, and not by the old');
      eq((reg?.desks ?? []).find((d) => d.agent === 'rn-local-2')?.window, `proc:${pid}`, 'with the same process holding it');
      assert(!!(await until(async () => (deskOf(await floor(), 'rn-local-2')?.hosted?.held === 'floor' ? true : null), 10000)), 'and the board shows the new names held by the floor');

      // Work still addressed to the old names after the rename (queued before it).
      mark = said.length;
      work('rename-host', CH, 'rn-local', 'chat', { text: 'to the name it had' });
      assert(await until(() => (received().includes('to the name it had') ? true : null), 15000), 'a message queued under the old names reaches the renamed desk');
      assert(await echoed('rn-local-2', 'ECHO:to the name it had'), 'and its reply is relayed under the new names');
      eq([pidIn(LOCAL_DIR), launches(argvMark)], [pid, []], 'by the same process');
      assert(!said.slice(mark).some((s) => s.kind === 'event' && s.ev.agent === 'rn-local'), 'and nothing the host said since names the old agent');

      // A desk in the middle of a turn, bound by .mcp.json, its floor renamed.
      // Long enough to outlast the start, the read below and the rename: a
      // turn that ended before the rename would file its reply under the
      // old names, and the row after it would read that as a fault.
      const r1 = await chat('rn-proj', 'SLOW 15000');
      eq(r1.status, 200, 'the fixture: a long turn on the .mcp.json desk');
      assert(!!(await until(async () => (deskOf(await floor(), 'rn-proj')?.working ? true : null), 10000)), 'the fixture: the board reads it working');
      const busyPid = await until(() => pidIn(PROJ_DIR));
      const argvBusy = argvLog().length;
      mark = said.length;
      work('rename-host', CH, 'rn-proj', 'rename', { to: { channel: CH2, agent: 'rn-proj' } });
      const moved = await eventAfter(mark, (ev) => ev.type === 'renamed' && ev.channel === CH2);
      eq(moved, { type: 'renamed', channel: CH2, agent: 'rn-proj', from: { channel: CH, agent: 'rn-proj' } }, 'a desk mid-turn renamed onto a renamed floor: `renamed`');
      eq(readFileSync(`${PROJ_DIR}/.mcp.json`, 'utf8'), projText.replace(`"x-channel": "${CH}"`, `"x-channel": "${CH2}"`), 'its .mcp.json is rewritten in place, the one value changed and every other byte as it was');
      eq([pidIn(PROJ_DIR), alive(busyPid), launches(argvBusy)], [busyPid, true, []], 'and its Claude Code was not stopped mid-turn');
      assert(await echoed('rn-proj', 'SLOW-DONE', CH2), 'the turn it was in ends, and its reply is relayed under the new names');
      const stopLine = [...await turnRows('rn-proj', CH2), ...await turnRows('rn-proj', CH)].some((r) => /stopped in the middle of a turn/.test(r.text ?? ''));
      eq(stopLine, false, 'with no word of a turn cut off');

      // A desk this host does not have.
      mark = said.length;
      work('rename-host', CH, 'rn-nobody', 'rename', { to: { channel: CH, agent: 'rn-nobody-2' } });
      const refused = await eventAfter(mark, (ev) => ev.type === 'error' && ev.code === 'rename_failed');
      eq(refused && { channel: refused.channel, agent: refused.agent, renaming: refused.renaming }, { channel: CH, agent: 'rn-nobody-2', renaming: { from: { channel: CH, agent: 'rn-nobody' }, to: { channel: CH, agent: 'rn-nobody-2' } } },
        'a rename for a desk the host does not have is said as rename_failed, on the new names, with both');
      assert(/no desk host-test\/rn-nobody/.test(refused?.message ?? ''), `in words that say what was seen — ${refused?.message}`);

      // A rename whose binding cannot be rewritten (QA, #90 F2). The board
      // has already moved every record to the new names and sends the desk's
      // work under them, so the host must still deliver it: before the fix
      // it was dropped as "work for a desk this host doesn't have", and every
      // message to the desk read as sent and never arrived.
      assert(!!(await hostedAt('rn-fail')), 'the fixture: a desk bound by a .mcp.json');
      chmodSync(`${FAIL_DIR}/.mcp.json`, 0o444);
      mark = said.length;
      work('rename-host', CH, 'rn-fail', 'rename', { to: { channel: CH, agent: 'rn-fail-2' } });
      const failed = await eventAfter(mark, (ev) => ev.type === 'error' && ev.code === 'rename_failed' && ev.agent === 'rn-fail-2');
      assert(/could not be written/.test(failed?.message ?? ''), `the fixture: a rewrite that fails is said as rename_failed — ${failed?.message}`);
      work('rename-host', CH, 'rn-fail-2', 'chat', { text: 'to the new name after a failed rename' });
      assert(await until(() => (received().includes('to the new name after a failed rename') ? true : null), 15000), 'after a failed rename, work under the new names (the board\'s, from now on) is delivered to the desk');
      assert(!/work for a desk this host doesn't have[^\n]*rn-fail-2/.test(rh.log), 'and is never dropped as a desk this host does not have');
      chmodSync(`${FAIL_DIR}/.mcp.json`, 0o644);

      // A desk running nothing, and a Claude Code coming up in its folder
      // while the rename is between memory and disk: the watch reads the
      // folder's binding then (letGoIfReleased), which still names the old
      // agent. That is the host's own rewrite in progress, not a release.
      const outsider = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
      try {
        const logMark = rh.log.length;
        mark = said.length;
        work('rename-host', CH, 'rn-watch', 'rename', { to: { channel: CH, agent: 'rn-watch-2' } });
        assert(!!(await until(() => (/renaming to host-test\/rn-watch-2/.test(rh.log.slice(logMark)) ? true : null), 15000)), 'the fixture: the rename of a desk running nothing has begun');
        rosterEntry(outsider.pid, WATCH_DIR, 'rn-watch-outside');
        const done = await eventAfter(mark, (ev) => ev.type === 'renamed' && ev.agent === 'rn-watch-2');
        assert(!!done, 'the fixture: a Claude Code came up in its folder during the rename, and the rename finished');
        const lines = rh.log.slice(logMark);
        eq([/letting the desk go/.test(lines), /dropped desk/.test(lines)], [false, false],
          'a Claude Code coming up in a desk\'s folder mid-rename does not read as the folder released, and the desk is not let go');
        assert(!!(await hostedAt('rn-watch-2')), 'the desk stands under its new names');
        eq(said.slice(mark).filter((s) => s.kind === 'register').pop()?.body?.desks?.some((d) => d.agent === 'rn-watch'), false, 'and the host does not register it again under the old');
      } finally {
        try { outsider.kill('SIGKILL'); } catch { /* gone */ }
        rmSync(`${SESSIONS_DIR}/${outsider.pid}.json`, { force: true });
      }

      // Its next start: the process ends, and the next message starts one as the new names.
      assert(!!(await quitByHand(LOCAL_DIR, 'rn-local-2')), 'the fixture: the renamed desk\'s Claude Code is ended by hand');
      const envMark = readFileSync(`${FIX}/env.log`, 'utf8').length;
      const r2 = await chat('rn-local-2', 'after its restart');
      eq(r2.status, 200, 'a message to the new names starts it again');
      assert(await echoed('rn-local-2', 'ECHO:after its restart'), 'and it answers');
      // By resolve(): the stand-in writes process.cwd(), C:\… on Windows, and a
      // desk is taken by the path the host showed, so these rows read nothing
      // and the take was unknown_folder there (core-windows, 0.20).
      const startedAs = readFileSync(`${FIX}/env.log`, 'utf8').slice(envMark).split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((e) => resolve(e.cwd) === resolve(LOCAL_DIR));
      eq(startedAs.map((e) => e.bound), [{ channel: CH, agent: 'rn-local-2' }], 'started on the binding that names the new agent');
      assert(!!(await quitByHand(PROJ_DIR, 'rn-proj', CH2)), 'the fixture: the .mcp.json desk\'s Claude Code is ended too');
      const envMark2 = readFileSync(`${FIX}/env.log`, 'utf8').length;
      eq((await json('/api/floor/chat', { channel: CH2, agent: 'rn-proj', text: 'on the new floor' })).status, 200, 'a message to the renamed floor starts it again');
      assert(await echoed('rn-proj', 'ECHO:on the new floor', CH2), 'and it answers there');
      eq(readFileSync(`${FIX}/env.log`, 'utf8').slice(envMark2).split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((e) => resolve(e.cwd) === resolve(PROJ_DIR)).map((e) => e.bound), [{ channel: CH2, agent: 'rn-proj' }],
        'on the binding that names the new floor');

      // The two halves together (0.18.4): the board's own route, as the
      // board view's ✓ sends it, through this real host. Above, the work
      // was put in the outbox by hand; here the board moves its records,
      // asks the host, tells the running desk, and hears it is done.
      const pidNow = await until(() => pidIn(LOCAL_DIR));
      const argvEnd = argvLog().length;
      mark = said.length;
      const rr = await json('/api/admin/rename/agent', { channel: CH, agent: 'rn-local-2', to: 'rn-local-3' });
      const rb = await rr.json();
      eq([rr.status, rb.agent, rb.renaming], [200, 'rn-local-3', true], 'the board\'s route renames a desk this host runs, and says a host is still to rewrite its binding');
      eq(((await (await json('/api/state')).json()).renaming ?? []).filter((x) => x.agent === 'rn-local-3').length, 1, 'the board view reads "Renaming…" meanwhile');
      const viaBoard = await eventAfter(mark, (ev) => ev.type === 'renamed' && ev.agent === 'rn-local-3');
      eq(viaBoard?.from, { channel: CH, agent: 'rn-local-2' }, 'the host rewrote it and said `renamed`');
      eq(Object.values(claudeJson().projects[LOCAL_DIR]?.mcpServers ?? {}).map((e) => e.headers['X-Agent']), ['rn-local-3'], 'its local-scope entry names rn-local-3');
      assert(!!(await until(async () => (((await (await json('/api/state')).json()).renaming ?? []).some((x) => x.agent === 'rn-local-3') ? null : true), 10000)), 'and "Renaming…" is gone from the board view once the board has heard it');
      assert(!!(await until(() => (/<board-rename>You are now rn-local-3 \(was rn-local-2\)/.test(received()) ? true : null), 15000)), 'the running desk was told in one quiet line');
      const d3 = deskOf(await floor(), 'rn-local-3');
      eq([d3?.hosted?.live, d3?.hosted?.held, !!deskOf(await floor(), 'rn-local-2')], [true, 'floor', false], 'the floor shows rn-local-3, live and held by the floor, and rn-local-2 is gone');
      eq([pidIn(LOCAL_DIR), alive(pidNow), launches(argvEnd)], [pidNow, true, []], 'by the same Claude Code, nothing stopped or started');
      eq((await chat('rn-local-2', 'by the old name')).status, 200, 'a message to the old name is taken (the alias)');
      assert(await echoed('rn-local-3', 'ECHO:by the old name'), 'and answered under the new');

      // The old name taken by another desk (0.19.9, R2). rn-local-3's Claude
      // Code still speaks to the board as rn-local-2, the headers it started
      // with, and once the take drops the alias those are the new desk's:
      // the board asks this host to reconnect rn-local-3's tools first, so
      // Claude Code reads the binding the rename rewrote (Desk.renew).
      const ctlMark = controlsSent().length;
      const takeMark = rh.log.length;
      const tk = await json('/api/floor/desk', { host_id: 'rename-host', path: resolve(TAKER), channel: CH, agent: 'rn-local-2' });
      eq(tk.status, 200, 'the fixture: a desk taken under rn-local-2, the renamed desk\'s old name');
      const renewed = await until(() => controlsSent().slice(ctlMark).find((c) => c.subtype === 'mcp_reconnect' || c.subtype === 'mcp_set_servers') ?? null, 20000);
      eq(renewed && [renewed.subtype, renewed.serverName], ['mcp_reconnect', 'my-board'], 'the renamed desk\'s Claude Code is asked to reconnect its own server by the name its binding gives it, which reads the binding that names rn-local-3');
      assert(!!(await hostedAt('rn-local-2')), 'the fixture: the new rn-local-2 is bound');
      const takeLines = rh.log.slice(takeMark);
      const renewAt = takeLines.search(/rn-local-3: its tools reconnected as/);
      const bindAt = takeLines.search(new RegExp(`${CH}/rn-local-2: binding `));
      assert(renewAt >= 0 && bindAt > renewAt, 'before the host binds the new rn-local-2');
      eq([pidIn(LOCAL_DIR), alive(pidNow), received().includes('tools had lost the board')], [pidNow, true, false], 'the same Claude Code, nothing stopped, and nothing said on the desk');
      const ctlAgain = controlsSent().length;
      work('rename-host', CH, 'rn-local-3', 'reconnect', { names: true });
      work('rename-host', CH, 'rn-local-3', 'chat', { text: 'after a second renew' });
      assert(await until(() => (received().includes('after a second renew') ? true : null), 20000), 'the fixture: the host has done the work queued behind a second reconnect');
      eq(controlsSent().slice(ctlAgain).filter((c) => /^mcp_/.test(c.subtype)).length, 0, 'asked again, a desk already speaking as its names is left alone');

      // The failed rename above, across a restart of the host (0.19.8, QA's
      // #90 F2b): the board sends rn-fail's work under rn-fail-2 for good,
      // and a host that kept the old names in memory only dropped it after
      // a restart, as work for a desk it does not have.
      eq(JSON.parse(readFileSync(`${FIX}/renamed-rename-host.json`, 'utf8'))[`${CH}|rn-fail-2`], `${CH}|rn-fail`, 'the names before a failed rename are kept on disk beside the host\'s config');
      const ended = new Promise((done) => rh.once('exit', done));
      rh.kill('SIGTERM');
      await Promise.race([ended, sleep(20000)]);
      const regMark = said.length;
      const rh2 = startHost('rename-host', { ORCH_URL: PROXY, ORCH_HOST_ROOTS: RN, ORCH_HOST_NAME: 'Rename Mac' });
      try {
        assert(!!(await until(() => (said.slice(regMark).some((x) => x.kind === 'register' && (x.body?.desks ?? []).some((d) => d.agent === 'rn-fail')) ? true : null), 30000)), 'the fixture: the host started again, and registers rn-fail under the names on disk');
        work('rename-host', CH, 'rn-fail-2', 'chat', { text: 'to the new name after a restart' });
        assert(await until(() => (received().includes('to the new name after a restart') ? true : null), 15000), 'work under the new names after a restart still reaches the desk whose rename failed');
        assert(!/work for a desk this host doesn't have[^\n]*rn-fail-2/.test(rh2.log), 'and is not dropped as a desk this host does not have');
      } finally {
        const gone2 = new Promise((done) => rh2.once('exit', done));
        try { rh2.kill('SIGTERM'); } catch { /* gone */ }
        await Promise.race([gone2, sleep(20000)]);
        try { rh2.kill('SIGKILL'); } catch { /* gone */ }
      }
    } finally {
      if (rh.exitCode == null && rh.signalCode == null) {
        const gone = new Promise((done) => rh.once('exit', done));
        try { rh.kill('SIGTERM'); } catch { /* gone */ }
        await Promise.race([gone, sleep(20000)]);
        try { rh.kill('SIGKILL'); } catch { /* gone */ }
      }
      proxy.closeAllConnections();
      proxy.close();
      try { const j = claudeJson(); delete j.projects[LOCAL_DIR]; delete j.projects[TAKER]; writeFileSync(`${HOME}/.claude.json`, JSON.stringify(j, null, 2)); } catch { /* the next section reads its own */ }
      rmSync(RN, { recursive: true, force: true });
    }
  }

  console.log('\nwhen the host is gone');
  // Written just before the stop, inside one watch tick: the stop's last read
  // of the transcripts relays it (pc-developer, msg 4125: a reply finished
  // 234 ms before a stop never reached the floor).
  const lastWords = `LAST-WORDS-BEFORE-THE-STOP-${Date.now()}`;
  appendTurn({ type: 'assistant', uuid: `last-${Date.now()}`, timestamp: new Date().toISOString(), message: { role: 'assistant', content: [{ type: 'text', text: lastWords }] } });
  host.kill('SIGTERM');
  assert(await until(async () => (((await turns('free')).rows ?? []).some((r) => r.text === lastWords) ? true : null), 15000), 'what was written just before the host stopped still reaches the floor');
  await until(async () => (deskOf(await floor(), 'free')?.hosted?.live === false ? true : null));
  const refused = await chat('free', 'anyone there?');
  eq(refused.status, 409, 'a message with no host to take it is refused rather than swallowed');
  eq((await refused.json()).code, 'host_offline', 'with the reason');
  host = null;

  /* ── a desk an earlier run left running (task 340) ──────────────────────────
   * A host that dies without its stop leaves each desk's Claude Code to finish
   * the turn it is in, with nobody listening (desktop-dev measured 38 s on a
   * 41 s tool call), and the next run found its conversation held by a process
   * it did not know. The next run of the same host ends it first, by the
   * record above, and only while `ps` still shows that pid as a Claude Code on
   * the stream-JSON path: a pid since given to something else is left alone. */
  console.log('\n  a desk\'s Claude Code an earlier run left running');
  {
    const id = 'host-test-leftover';
    const file = `${HOME}/.orchestratinator/desk-pids-${id}.json`;
    const spin = 'setInterval(() => {}, 1000)';
    const left = spawn(process.execPath, ['-e', spin, '--', '-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--permission-prompt-tool', 'stdio', '--replay-user-messages'], { stdio: 'ignore' });
    const other = spawn(process.execPath, ['-e', spin, '--', 'not-a-desk'], { stdio: 'ignore' });
    // The VS Code extension's Claude Code, as read off a running one: stream-JSON both ways too, but =stdio and no -p.
    const editor = spawn(process.execPath, ['-e', spin, '--', '--output-format', 'stream-json', '--verbose', '--input-format', 'stream-json', '--permission-prompt-tool=stdio', '--replay-user-messages'], { stdio: 'ignore' });
    let leftGone = false;
    left.on('exit', () => { leftGone = true; });
    rosterEntry(left.pid, '/somewhere', 'sess-left', 'stand-in', { entrypoint: 'sdk-cli' }); left.on('exit', () => dropRosterEntry(left.pid));   // as a desk writes it: on Windows the host looks only there
    await sleep(300);
    mkdirSync(`${HOME}/.orchestratinator`, { recursive: true });
    writeFileSync(file, JSON.stringify([{ pid: left.pid, cwd: '/somewhere', session: 'sess-left' }, { pid: other.pid, cwd: '/elsewhere', session: null }, { pid: editor.pid, cwd: '/editor', session: 'sess-editor' }]));
    mkdirSync(`${FIX}/no-desks`, { recursive: true });
    const h = startHost(id, { ORCH_HOST_ROOTS: `${FIX}/no-desks` });
    const said = await until(() => (/ended a desk's Claude Code an earlier run of this host left running \(pid (\d+)/.exec(h.log)?.[1] ?? null), 15000);
    eq(said, String(left.pid), 'the next run of the host ends the desk process its last run left, and says so');
    assert(await until(() => (leftGone ? true : null), 8000), 'and that process is gone');
    let otherAlive = true;
    try { process.kill(other.pid, 0); } catch { otherAlive = false; }
    assert(otherAlive && !h.log.includes(`pid ${other.pid}`), 'a recorded pid that is no Claude Code on the stream-JSON path is left alone');
    let editorAlive = true;
    try { process.kill(editor.pid, 0); } catch { editorAlive = false; }
    assert(editorAlive && !h.log.includes(`pid ${editor.pid}`), 'and so is the VS Code extension\'s Claude Code, which speaks stream-JSON too (=stdio, no -p)');
    let after = null;
    try { after = JSON.parse(readFileSync(file, 'utf8')); } catch { /* unreadable */ }
    assert(Array.isArray(after) && after.length === 0, `and the record is cleared (${JSON.stringify(after)})`);
    h.kill('SIGTERM');
    try { other.kill('SIGKILL'); } catch { /* gone */ }
    try { left.kill('SIGKILL'); } catch { /* gone */ }
    try { editor.kill('SIGKILL'); } catch { /* gone */ }
    await sleep(300);
  }

  // Here, after History, and not beside the other takes: this section runs a
  // host of its own, which the board still counts as answering for a minute
  // after it stops, and History's first row counts the hosts that answer.
  console.log('\n  one folder under two spellings (Windows)');
  {
    const take = (body) => json('/api/floor/desk', body);
    // One folder under two spellings in Claude Code's settings file (0.19.12,
    // read on costmo's PC in 0.19.11: `C:/…` and `c:/…`, the second written
    // by VS Code's Claude Code). `claude mcp` reaches the one spelled as the
    // folder is, and a re-take, a rename and Leave left the other naming the
    // old binding: the folder was found again as the desk it had been. A host
    // of its own under ORCH_HOST_PLATFORM=win32, where both spellings are one
    // folder; the other spelling also holds an entry for another board,
    // which each of the three leaves as it is.
    const SP = `${FIX}/spell`;
    const SPC = `${FIX}/spell-cfg`;
    const SCH = 'host-test-spell';
    const dir = `${SP}/desk`;
    for (const d of [SP, SPC]) rmSync(d, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true }); mkdirSync(SPC, { recursive: true });
    const file = `${SPC}/.claude.json`;
    const other = dir.replace(/\\/g, '/').toUpperCase();
    const server = (url, agent, key) => ({ type: 'http', url, headers: { 'X-Channel': SCH, 'X-Agent': agent, 'X-Orchestratinator-Key': key } });
    const THEIRS = server('http://127.0.0.1:9922/mcp', 'spell-x', 'their-key');
    writeFileSync(file, JSON.stringify({ projects: {
      [dir]: { mcpServers: { orchestratinator: server(`${HOST}/mcp`, 'spell-a', KEY) } },
      [other]: { mcpServers: { orchestratinator: server(`${HOST}/mcp`, 'spell-a', KEY), elsewhere: THEIRS } },
    } }, null, 2));
    // By name: an entry put back is written after the ones left beside it.
    const at = (k) => Object.fromEntries(Object.entries(JSON.parse(readFileSync(file, 'utf8')).projects?.[k]?.mcpServers ?? {}).sort(([a], [b]) => (a < b ? -1 : 1)).map(([n, s]) => [n, `${s.url} ${s.headers['X-Channel']}/${s.headers['X-Agent']} ${s.headers['X-Orchestratinator-Key']}`]));
    const as = (agent) => `${HOST}/mcp ${SCH}/${agent} ${KEY}`;
    const theirs = `http://127.0.0.1:9922/mcp ${SCH}/spell-x their-key`;
    const onSp = async (agent) => (await floor()).channels.find((c) => c.channel === SCH)?.desks.find((d) => d.agent === agent) ?? null;
    // This host's claude: the suite's stand-in, except while spell-claude.flag
    // is there. Then `mcp add` fails, and `mcp remove` is Claude Code 2.1.355's
    // on Windows (measured on the PC, 0.19.12): run in C:\…, it removes the
    // entry under every spelling of the folder holding the same one, and only
    // its own when they differ.
    const FLAG = `${FIX}/spell-claude.flag`;
    writeFileSync(`${FIX}/spell-claude.cjs`, `const fs = require('fs'), path = require('path'), os = require('os');
const a = process.argv.slice(2);
if (fs.existsSync(${JSON.stringify(FLAG)}) && a[0] === 'mcp' && a[1] === 'add') { process.stderr.write('the row refuses mcp add\\n'); process.exit(1); }
if (fs.existsSync(${JSON.stringify(FLAG)}) && a[0] === 'mcp' && a[1] === 'remove') {
  const CFG = path.join(process.env.CLAUDE_CONFIG_DIR || os.homedir(), '.claude.json');
  const j = JSON.parse(fs.readFileSync(CFG, 'utf8')); const name = a[a.length - 1];
  const fold = (k) => k.replace(/\\\\/g, '/').toLowerCase();
  const keys = Object.keys(j.projects || {}).filter((k) => fold(k) === fold(process.cwd()));
  const own = keys.find((k) => k === process.cwd()) ?? keys.find((k) => j.projects[k].mcpServers && j.projects[k].mcpServers[name]);
  const was = own && j.projects[own].mcpServers && JSON.stringify(j.projects[own].mcpServers[name]);
  if (!was) { process.stderr.write('No MCP server named "' + name + '" in local scope\\n'); process.exit(1); }
  for (const k of keys) if (JSON.stringify((j.projects[k].mcpServers || {})[name]) === was) delete j.projects[k].mcpServers[name];
  fs.writeFileSync(CFG, JSON.stringify(j, null, 2)); process.stdout.write('Removed MCP server ' + name + ' from local config\\n'); process.exit(0);
}
process.argv = [process.argv[0], ${JSON.stringify(`${FIX}/claude.cjs`)}, ...a];
require(${JSON.stringify(`${FIX}/claude.cjs`)});
`);
    writeFileSync(`${FIX}/spell-claude`, `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(`${FIX}/spell-claude.cjs`)} "$@"\n`);
    chmodSync(`${FIX}/spell-claude`, 0o755);
    const sh = startHost('host-spell', { ORCH_HOST_PLATFORM: 'win32', ORCH_HOST_ROOTS: SP, CLAUDE_CONFIG_DIR: SPC, ORCH_HOST_SEATS: `${FIX}/spell-seats`, ORCH_HANDED_FILE: `${FIX}/spell-handed.json`, ORCH_DESK_PIDS_DIR: `${FIX}/spell-pids`, ORCH_HOST_HEARTBEAT_MS: '700', ORCH_HOST_CLAUDE: `${FIX}/spell-claude` });
    try {
      assert(await until(async () => ((await onSp('spell-a'))?.hosted?.live ? true : null), 20000), 'the fixture: a folder bound under two spellings is one desk on a Windows host', sh.log.slice(-600));
      // A move whose `claude mcp add` fails puts the old binding back under
      // every spelling that held it. With Claude Code's remove clearing both,
      // it came back under the first spelling only (0.19.12, on the PC).
      writeFileSync(FLAG, '');
      const mark = sh.log.length;
      try {
        eq((await take({ host_id: 'host-spell', path: resolve(dir), channel: SCH, agent: 'spell-b', open: false })).status, 200, 'the fixture: taken again under another agent, with `claude mcp add` refusing');
        const back = await until(() => (/so the old binding was put back/.test(sh.log.slice(mark)) ? true : null), 15000);
        eq([!!back, at(dir), at(other)], [true, { orchestratinator: as('spell-a') }, { elsewhere: theirs, orchestratinator: as('spell-a') }],
          'Windows: a move whose new binding cannot be written puts the old one back under both spellings that held it, Claude Code\'s remove having cleared both, and the other board\'s entry stays');
      } finally {
        rmSync(FLAG, { force: true });
      }
      assert(await until(async () => ((await onSp('spell-a'))?.hosted?.live ? true : null), 20000), 'the fixture: and the folder is the desk it was');
      const moved = await take({ host_id: 'host-spell', path: resolve(dir), channel: SCH, agent: 'spell-b', open: false });
      eq([moved.status, (await moved.json()).mode], [200, 'move'], 'the fixture: taken again under another agent');
      assert(await until(async () => ((await onSp('spell-b'))?.hosted?.live ? true : null), 20000), 'the fixture: the desk registers under the new agent');
      eq([at(dir), at(other)], [{ orchestratinator: as('spell-b') }, { elsewhere: theirs, orchestratinator: as('spell-b') }], 'Windows: a re-take writes the new binding under both spellings of the folder, and the entry there for another board is left as it is');
      // Renamed while Claude Code's settings file is held, so this host's
      // write of the other spelling is refused (0.19.12 W3b, on the PC: any
      // program holding ~/.claude.json open refuses writeJson's rename with
      // EPERM, while Claude Code's own writes go through). On Windows an open
      // handle is that hold; elsewhere a folder that takes no new file
      // refuses the same write (EACCES), and the stand-in's in-place writes
      // go through as Claude Code's do.
      const hold = process.platform === 'win32' ? openSync(file, 'r') : (chmodSync(SPC, 0o555), null);
      const free = () => (hold === null ? chmodSync(SPC, 0o755) : closeSync(hold));
      let held;
      const markR = sh.log.length;
      try {
        eq((await json('/api/admin/rename/agent', { channel: SCH, agent: 'spell-b', to: 'spell-c' })).status, 200, 'the fixture: renamed on the board');
        held = await until(() => (/made again at each look/.test(sh.log.slice(markR)) ? true : null), 15000);
        // The spelling the CLI reaches is renamed through the hold; `other` is
        // never that one (on Windows `dir` with its forward slashes is not
        // either, and is left to the kept edit too).
        eq([!!held, at(other).orchestratinator], [true, as('spell-b')], 'the fixture: renamed while the settings file is held, the other spelling\'s write refused and kept for later', sh.log.slice(markR).slice(-600));
        await sleep(2000);
      } finally { free(); }
      // The file first, then the line: the host logs after it writes, and the
      // line comes here through a pipe, so both are waited for (OR-260).
      const saidSo = () => /the folder's other spelling, renamed from .*made now that the file can be written/.test(sh.log.slice(markR));
      const afterHold = await until(() => (at(other).orchestratinator === as('spell-c') && saidSo() ? true : null), 15000);
      assert(!!afterHold, 'a rename whose other spelling a held settings file refused is made at the next look once the file is free, and said so', sh.log.slice(markR).slice(-600));
      const renamed = await until(() => (at(dir).orchestratinator === as('spell-c') && at(other).orchestratinator === as('spell-c') ? true : null), 15000);
      eq([!!renamed, at(dir), at(other)], [true, { orchestratinator: as('spell-c') }, { elsewhere: theirs, orchestratinator: as('spell-c') }], 'Windows: a rename rewrites both spellings, and leaves the other board\'s entry');
      // A second session of this board seated in the folder under its other
      // spelling, as a seat another program recorded may be (`C:/…` beside
      // `C:\…`, measured on the PC in 0.19.12, W4). The take above allowed
      // the board's tools in the folder, with this host's record of it.
      const rules = () => { try { return JSON.parse(readFileSync(`${dir}/.claude/settings.local.json`, 'utf8'))?.permissions?.allow ?? []; } catch { return '(no file)'; } };
      const recorded = () => { try { return Object.keys(JSON.parse(readFileSync(`${FIX}/spell-pids/board-tools-allowed.json`, 'utf8'))); } catch { return []; } };
      const seatThere = existsSync(other);
      eq(rules(), ['mcp__orchestratinator'], 'the fixture: the take allowed the board\'s tools in the folder');
      if (seatThere) {
        mkdirSync(`${FIX}/spell-seats`, { recursive: true });
        writeFileSync(`${FIX}/spell-seats/seats.json`, JSON.stringify({ seats: [{ channel: SCH, agent: 'spell-s', cwd: other, board: new URL(HOST).origin }] }, null, 2) + '\n');
        assert(await until(async () => ((await onSp('spell-s'))?.hosted ? true : null), 20000), 'the fixture: a second session recorded under the folder\'s other spelling is a desk', sh.log.slice(-600));
      } else console.log(`    (no seat rows: ${other} is not there on this disk, which tells case apart)`);
      eq((await json('/api/floor/desk/leave', { channel: SCH, agent: 'spell-c' })).status, 200, 'the fixture: left');
      assert(await until(async () => ((await onSp('spell-c'))?.hosted?.state === 'offline' ? true : null), 20000), 'Windows: Leave takes the desk off the floor');
      await sleep(2000);
      eq([at(dir), at(other), (await onSp('spell-c'))?.hosted?.state ?? null], [{}, { elsewhere: theirs }, 'offline'], 'Windows: Leave removes this board\'s entry under both spellings, so the folder is not found again as the desk at the next looks, and the other board\'s entry stays');
      if (seatThere) {
        eq(rules(), ['mcp__orchestratinator'], 'Windows: Leave of the folder\'s desk keeps the board\'s tools rule for a second session seated there under the folder\'s other spelling');
        const seatLeaves = async (agent) => {
          const mark = sh.log.length;
          eq((await json('/api/floor/desk/leave', { channel: SCH, agent })).status, 200, `the fixture: ${agent} left`);
          assert(await until(() => (new RegExp(`${agent}: removed its seat`).test(sh.log.slice(mark)) ? true : null), 15000), `the fixture: ${agent}'s seat is gone`, sh.log.slice(mark));
          await sleep(500);
        };
        // The other board's entry under the other spelling is a desk of that
        // board's in this folder: the rule it runs on stays.
        await seatLeaves('spell-s');
        eq([rules(), recorded().length], [['mcp__orchestratinator'], 1], 'the last second session to leave keeps the board\'s tools rule while another board\'s desk is bound in the folder');
        // That desk gone too (its board's Leave), and another second session
        // seated and leaving: nothing in the folder runs on the rule now.
        const p = JSON.parse(readFileSync(file, 'utf8')); delete p.projects[other].mcpServers.elsewhere; writeFileSync(file, JSON.stringify(p, null, 2));
        // The rule and its record as the take wrote them, put back by hand,
        // so that this row reads the seat's Leave alone, whatever the
        // folder's desk's Leave did above; the record under the folder's
        // other spelling, as a take of it picked as `C:/…` writes it.
        mkdirSync(`${dir}/.claude`, { recursive: true });
        writeFileSync(`${dir}/.claude/settings.local.json`, JSON.stringify({ permissions: { allow: ['mcp__orchestratinator'] } }, null, 2) + '\n');
        writeFileSync(`${FIX}/spell-pids/board-tools-allowed.json`, JSON.stringify({ [other]: { rule: 'mcp__orchestratinator', created: true } }, null, 2) + '\n');
        writeFileSync(`${FIX}/spell-seats/seats.json`, JSON.stringify({ seats: [{ channel: SCH, agent: 'spell-t', cwd: other, board: new URL(HOST).origin }] }, null, 2) + '\n');
        assert(await until(async () => ((await onSp('spell-t'))?.hosted ? true : null), 20000), 'the fixture: another second session, under the other spelling', sh.log.slice(-600));
        await seatLeaves('spell-t');
        eq([rules(), recorded()], ['(no file)', []], 'the last second session to leave a folder that binds no desk takes the board\'s tools rule with it, and the record of it, the file the host made going too');
      }
    } finally {
      await new Promise((done) => { if (sh.exitCode !== null || sh.signalCode !== null) return done(); sh.once('exit', done); sh.kill('SIGTERM'); });
      for (const d of [SP, SPC, `${FIX}/spell-seats`, `${FIX}/spell-pids`]) rmSync(d, { recursive: true, force: true });
      rmSync(`${FIX}/spell-handed.json`, { force: true });
    }
  }
  /* ── two hosts of one id, each with a config file of its own (0.19.12) ──────
   * The app gives each joined board's host its own config file and one id
   * per operator, so a computer joined to two boards of one operator had two
   * hosts on one record: the second to start ended the first one's running
   * desks as "left by an earlier run" (the PC, at every app start). */
  console.log('\n  two hosts of one id never take each other\'s desks for their own leftovers (0.19.12)');
  // On Windows too, where the two hosts are the desktop app's (0.19.12, the
  // PC): the paths are joined as Node joins them there, and a record's
  // folder is spelled as the host itself writes it (resolve).
  {
    const { deskPidsFile, sharedDeskPidsFile } = await import('../host/claude.js');
    const dir = `${HOME}/.orchestratinator`;
    eq(deskPidsFile('op~pc', '/p/host.json'), join('/p', 'desk-pids-op_pc.json'), 'a host on host.json keeps the record it always had');
    eq(deskPidsFile('op~pc', '/p/guest-hosts/board-a.json'), join('/p/guest-hosts', 'desk-pids-op_pc.board-a.json'), 'a host with a config file of its own has a record of its own');
    eq(sharedDeskPidsFile('op~pc', '/p/guest-hosts/board-a.json'), join('/p/guest-hosts', 'desk-pids-op_pc.json'), 'and knows the one it shared before');
    eq(sharedDeskPidsFile('op~pc', '/p/host.json'), null, 'which a host on host.json never had');
    const id = 'host-test-two';
    const spin = 'setInterval(() => {}, 1000)';
    const desk = () => spawn(process.execPath, ['-e', spin, '--', '-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--permission-prompt-tool', 'stdio', '--replay-user-messages'], { stdio: 'ignore' });
    // Each stand-in desk in Claude Code's roster too, as a desk's Claude Code
    // writes itself there: on Windows, which has no ps, that is how a host
    // tells a desk's process from another program's (W.leftoverDesks).
    const listed = [];
    const inRoster = (p, cwd, sessionId) => { mkdirSync(`${HOME}/.claude/sessions`, { recursive: true }); const f = `${HOME}/.claude/sessions/${p.pid}.json`; writeFileSync(f, JSON.stringify({ pid: p.pid, sessionId, cwd, kind: 'interactive', entrypoint: 'sdk-cli', startedAt: Date.now() })); listed.push(f); };
    const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
    const up = (h) => until(() => (/ → \S+ · \d+ desks?\n/.test(h.log) ? true : null), 15000);
    const down = async (h) => { const gone = new Promise((res) => h.once('exit', res)); h.kill('SIGTERM'); await gone; };
    mkdirSync(dir, { recursive: true });
    mkdirSync(`${FIX}/two-none`, { recursive: true });
    const cfg = (name) => ({ ORCH_HOST_ROOTS: `${FIX}/two-none`, ORCH_HOST_CONFIG: `${FIX}/two/${name}.json` });
    // The other host is running: its desk is in its own record.
    const theirs = desk();
    inRoster(theirs, '/somewhere', 'sess-a');
    await sleep(300);
    const fileA = `${dir}/desk-pids-${id}.board-a.json`;
    const rowA = JSON.stringify([{ pid: theirs.pid, cwd: '/somewhere', session: 'sess-a', channel: 'x', agent: 'a' }]);
    writeFileSync(fileA, rowA);
    let h = startHost(id, cfg('board-b'));
    assert(await up(h), 'the fixture: the second host is up', h.log.slice(-300));
    await sleep(1500);
    assert(alive(theirs.pid) && !h.log.includes(`pid ${theirs.pid}`), 'the second host to start leaves the first one\'s running desk alone, and says nothing of it', h.log.slice(-400));
    eq(readFileSync(fileA, 'utf8'), rowA, 'and the first one\'s record is as it wrote it');
    assert(existsSync(`${dir}/desk-pids-${id}.board-b.json`), 'the second keeps a record of its own');
    await down(h);
    // The update: the record both shared until now, at a host's first start with none of its own.
    const shared = `${dir}/desk-pids-${id}.json`;
    writeFileSync(shared, JSON.stringify([{ pid: theirs.pid, cwd: '/somewhere', session: 'sess-a', channel: 'x', agent: 'a' }]));
    h = startHost(id, cfg('board-c'));
    assert(await up(h), 'the fixture: a host with no record of its own yet is up');
    await sleep(1500);
    assert(alive(theirs.pid) && !/ended a desk's Claude Code/.test(h.log), 'a desk in the shared record that is no desk of this host is left running', h.log.slice(-400));
    assert(existsSync(shared), 'and the shared record stays while a desk in it runs');
    await down(h);
    h = startHost(id, cfg('board-c'));
    assert(await up(h), 'the fixture: the same host again');
    await sleep(800);
    assert(alive(theirs.pid) && existsSync(shared), 'at its later starts too');
    await down(h);
    theirs.kill('SIGKILL');
    await sleep(300);
    h = startHost(id, cfg('board-c'));
    assert(await until(() => (existsSync(shared) ? null : true), 10000), 'the shared record goes once no desk in it is running');
    await down(h);
    // And this host's own desk in the shared record is taken up, as its own record's would be.
    const root = `${FIX}/two-root`;
    mkdirSync(`${root}/twodesk`, { recursive: true });
    writeFileSync(`${root}/twodesk/.mcp.json`, JSON.stringify({ mcpServers: { orchestratinator: { type: 'http', url: `${HOST}/mcp`, headers: { 'X-Channel': CH, 'X-Agent': 'twodesk', 'X-Orchestratinator-Key': KEY } } } }));
    const ours = desk();
    inRoster(ours, resolve(`${root}/twodesk`), 'sess-two');
    await sleep(300);
    writeFileSync(shared, JSON.stringify([{ pid: ours.pid, cwd: resolve(`${root}/twodesk`), session: 'sess-two', channel: CH, agent: 'twodesk' }]));
    h = startHost(id, { ORCH_HOST_ROOTS: root, ORCH_HOST_CONFIG: `${FIX}/two/board-d.json` });
    assert(await until(() => (h.log.includes(`its Claude Code (pid ${ours.pid}) was left running by an earlier run of this host`) ? true : null), 15000), 'a desk of this host in the shared record is taken up and let finish', h.log.slice(-400));
    assert(alive(ours.pid), 'and not ended');
    ours.kill('SIGKILL');
    await down(h);
    for (const f of [fileA, shared, ...listed]) rmSync(f, { force: true });
    await sleep(300);
  }

  /* ── one second session's names on two boards (0.19.12, QA's L1 on PR #106) ──
   * The seats' record is one file for every host beside it, so a computer
   * joined to two boards with `qa-2` of one team on both has two rows of one
   * tag. Handed both, discover() gives the name to the first row alone, and
   * the other board's host never found its own: it registered without it at
   * its start (main) and let go of it at its next look (rescan). */
  console.log('\n  a second session of one name on two boards is each board\'s own (0.19.12)');
  {
    const S = await import('../host/seats.js');
    const box = `${FIX}/one-name`;
    const names = { channel: 'one-name', agent: 'qa-2' };
    const boards = [];
    for (const k of ['a', 'b']) {
      mkdirSync(`${box}/folder-${k}`, { recursive: true });
      const said = [];
      const srv = http.createServer((req, res) => {
        let body = '';
        req.on('data', (d) => { body += d; });
        req.on('end', () => {
          const route = req.url.split('?')[0];
          if (route === '/api/host/register') said.push(JSON.parse(body).desks.filter((d) => d.channel === names.channel).map((d) => `${d.agent} ${d.cwd}`));
          const reply = route === '/api/host/register' ? { ok: true, desks: [] } : route === '/api/host/work' ? { work: [] } : { ok: true };
          setTimeout(() => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(reply)); }, route === '/api/host/work' ? 150 : 0);
        });
      });
      await new Promise((r) => srv.listen(0, '127.0.0.1', r));
      boards.push({ k, srv, said, url: `http://127.0.0.1:${srv.address().port}`, cwd: realpathSync.native(`${box}/folder-${k}`) });
    }
    mkdirSync(`${box}/none`, { recursive: true });
    const was = process.env.ORCH_HOST_SEATS;
    process.env.ORCH_HOST_SEATS = `${box}/seats`;
    try { for (const b of boards) S.addSeat({ ...names, cwd: b.cwd, board: b.url }); } finally { if (was === undefined) delete process.env.ORCH_HOST_SEATS; else process.env.ORCH_HOST_SEATS = was; }
    const hosts = boards.map((b) => startHost('host-test-one-name', { ORCH_URL: b.url, ORCH_HOST_ROOTS: `${box}/none`, ORCH_HOST_CONFIG: `${box}/guest-hosts/board-${b.k}.json`, ORCH_HOST_SEATS: `${box}/seats`, ORCH_DESK_PIDS_DIR: `${box}/pids`, ORCH_HOST_HEARTBEAT_MS: '500' }));
    try {
      assert(await until(() => (boards.every((b) => b.said.length >= 4) ? true : null), 40000), 'the fixture: each board has heard four registrations of its host', hosts.map((h) => h.log.slice(-400)).join('\n'));
      const own = (b) => [`qa-2 ${b.cwd}`];
      eq(hosts.map((h) => / · (\d+) desks?\n/.exec(h.log)?.[1]), ['1', '1'], 'each host starts with its own board\'s second session as its desk, though the names are on record for both boards');
      eq(boards.map((b) => b.said.slice(0, 4)), boards.map((b) => [own(b), own(b), own(b), own(b)]), 'and at every look registers that one, at its own folder, and never the other board\'s');
      eq(hosts.map((h) => /dropped desk/.test(h.log)), [false, false], 'neither lets go of it');
    } finally {
      await Promise.all(hosts.map((h) => new Promise((done) => { if (h.exitCode !== null || h.signalCode !== null) return done(); h.once('exit', done); h.kill('SIGTERM'); })));
      for (const b of boards) { b.srv.closeAllConnections?.(); b.srv.close(); }
      rmSync(box, { recursive: true, force: true });
    }
  }

  /* ── a desk's Claude Code a killed host left, on one of its desks (0.19.7) ───
   * A host killed in a turn (an update's quit, a crash) leaves its desk's
   * Claude Code to finish that turn with its input closed. Until 0.19.7 the
   * next run ended it mid-turn (task 340), so the turn's answer never came
   * and a message queued behind it stood "queued" for good; and the next run
   * joined the conversation at its end, so what was written while no host
   * ran never reached the floor (desktop-dev on 0.19.6; core on a real
   * 2.1.348 through the host, host-kill-probe). costmo: "Let it finish". */
  console.log('\n  a desk\'s Claude Code a killed host left is let finish (0.19.7)');
  {
    const id = 'host-test-lefty';
    const root = `${FIX}/lefty-root`;
    mkdirSync(`${root}/lefty`, { recursive: true });
    writeFileSync(`${root}/lefty/.mcp.json`, JSON.stringify({ mcpServers: { orchestratinator: { type: 'http', url: `${HOST}/mcp`, headers: { 'X-Channel': CH, 'X-Agent': 'lefty', 'X-Orchestratinator-Key': KEY } } } }));
    const rowsOf = async () => ((await turns('lefty')).rows ?? []).sort((a, b) => a.id - b.id);
    const texts = async () => (await rowsOf()).map((r) => `${r.role}:${r.text ?? ''}`);
    const lefties = () => standIns().filter((pid) => { try { return readFileSync(`${HOME}/.claude/sessions/${pid}.json`, 'utf8').includes('lefty-root'); } catch { return false; } });
    let h = startHost(id, { ORCH_HOST_ROOTS: root });
    assert(await until(async () => (deskOf(await floor(), 'lefty')?.hosted?.live ? true : null), 20000), 'the fixture: the desk is live');
    await chat('lefty', 'first words');
    assert(await until(async () => ((await texts()).includes('assistant:ECHO:first words') ? true : null), 20000), 'the fixture: the desk has a conversation');
    // A long turn, a message queued behind it, and the host killed.
    await chat('lefty', 'SLOW 5000');
    assert(await until(async () => ((await rowsOf()).some((r) => r.role === 'tool') ? true : null), 15000), 'the fixture: the long turn is running');
    await chat('lefty', 'queued behind the turn');
    assert(await until(async () => (deskOf(await floor(), 'lefty')?.delivery?.state === 'queued' ? true : null), 10000), 'the fixture: the message behind it is queued');
    const [leftPid] = lefties();
    let gone = new Promise((res) => h.once('exit', res));
    h.kill('SIGKILL');
    await gone;
    h = startHost(id, { ORCH_HOST_ROOTS: root });
    assert(await until(() => (h.log.includes(`its Claude Code (pid ${leftPid}) was left running by an earlier run of this host`) ? true : null), 15000), 'the next run takes up the Claude Code the killed one left, and says so in its log', h.log.slice(-500));
    assert(!/ended a desk's Claude Code an earlier run/.test(h.log), 'and does not end it');
    const during = await until(async () => { const d = deskOf(await floor(), 'lefty'); return d?.hosted?.live && d.working ? d : null; }, 10000);
    assert(!!during && during.hosted.held === 'floor', 'the desk reads working while it finishes, held by the floor and not by "an editor"', JSON.stringify(during?.hosted));
    await chat('lefty', 'after the restart');
    assert(await until(async () => ((await texts()).includes('assistant:SLOW-DONE') ? true : null), 20000), 'the long turn\'s answer reaches the floor');
    const after = await until(async () => { const t = await texts(); return t.includes('assistant:ECHO:after the restart') ? t : null; }, 20000);
    assert(!!after, 'a message sent while it finished is delivered once it has gone', JSON.stringify((await texts()).slice(-6)));
    const at = (x) => after.indexOf(x);
    assert(at('user:queued behind the turn') >= 0 && at('user:queued behind the turn') < at('user:after the restart') && at('assistant:SLOW-DONE') < at('user:after the restart'), 'in order: the queued message is in the conversation, and the turn ends, before the later one', JSON.stringify(after.slice(-6)));
    assert(await until(async () => (deskOf(await floor(), 'lefty')?.delivery?.state === 'queued' ? null : true), 10000), 'and no "queued" note is left standing', JSON.stringify(deskOf(await floor(), 'lefty')?.delivery));
    // What was written while no host was running at all: the host killed
    // in a turn, its Claude Code finished and gone, then the next run.
    const m = (await rowsOf()).at(-1)?.id ?? 0;
    await chat('lefty', 'SLOW 1500');
    assert(await until(async () => ((await rowsOf()).some((r) => r.id > m && r.role === 'tool') ? true : null), 15000), 'the fixture: another long turn is running');
    gone = new Promise((res) => h.once('exit', res));
    h.kill('SIGKILL');
    await gone;
    assert(await until(() => (lefties().length === 0 ? true : null), 15000), 'the fixture: its Claude Code finishes and leaves with no host running');
    h = startHost(id, { ORCH_HOST_ROOTS: root });
    const caught = await until(async () => ((await rowsOf()).filter((r) => r.id > m && r.role === 'assistant' && r.text === 'SLOW-DONE').length || null), 20000);
    eq(caught, 1, 'what it wrote while no host ran reaches the floor at the next run, once');
    // One that will not finish: ended after ORCH_LEFTOVER_MS, and the message behind it goes.
    await chat('lefty', 'SLOW 60000');
    assert(await until(async () => (deskOf(await floor(), 'lefty')?.working ? true : null), 15000), 'the fixture: a turn that will not end soon');
    const [stuckPid] = lefties();
    gone = new Promise((res) => h.once('exit', res));
    h.kill('SIGKILL');
    await gone;
    h = startHost(id, { ORCH_HOST_ROOTS: root, ORCH_LEFTOVER_MS: '1500' });
    await chat('lefty', 'behind the stuck one');
    assert(await until(() => (h.log.includes(`(pid ${stuckPid}) was still running after`) ? true : null), 15000), 'one still running at ORCH_LEFTOVER_MS is ended, and the log says so', h.log.slice(-400));
    assert(await until(async () => ((await texts()).includes('assistant:ECHO:behind the stuck one') ? true : null), 20000), 'and the message behind it is delivered');
    // The stop sign ends one at once.
    await chat('lefty', 'SLOW 60000');
    assert(await until(async () => (deskOf(await floor(), 'lefty')?.working ? true : null), 15000), 'the fixture: another turn that will not end soon');
    const [stopPid] = lefties();
    gone = new Promise((res) => h.once('exit', res));
    h.kill('SIGKILL');
    await gone;
    h = startHost(id, { ORCH_HOST_ROOTS: root });
    assert(await until(async () => { const d = deskOf(await floor(), 'lefty'); return d?.hosted?.live && d.working && d.stop?.ok ? true : null; }, 15000), 'its stop sign is live while it runs', JSON.stringify(deskOf(await floor(), 'lefty')?.stop));
    await json('/api/floor/interrupt', { channel: CH, agent: 'lefty' });
    assert(await until(() => (lefties().includes(stopPid) ? null : true), 10000), 'pressed, it ends that Claude Code');
    assert(await until(async () => (deskOf(await floor(), 'lefty')?.working ? null : true), 10000), 'and the desk is idle');
    gone = new Promise((res) => h.once('exit', res));
    h.kill('SIGTERM');
    await gone;
  }

  /* ── an earlier version's tmux windows (0.14.x → 0.15.0, task 341 C1) ────────
   * Up to 0.14.x each desk's Claude Code ran in a window of the host's tmux
   * session `orch`, and those windows outlive the host. Measured on a real
   * upgrade: the 0.15 host found every desk's conversation held by one, the
   * desk read "held by an editor", and Open on the floor said "Quit it there
   * first" about a window nobody could see. The new host ends the windows in
   * its desks' folders at its start, and says so on the desk. Here tmux is a
   * stand-in that lists panes and records what it is asked to kill. */
  console.log('\n  an earlier version\'s tmux windows');
  {
    const root = `${FIX}/legacy-root`;
    const deskDir = `${root}/old1`;
    const busyDir = `${root}/old2`;
    const otherDir = `${root}/not-a-desk`;
    for (const d of [deskDir, busyDir, otherDir]) mkdirSync(d, { recursive: true });
    const bindAs = (dir, agent) => writeFileSync(`${dir}/.mcp.json`, JSON.stringify({ mcpServers: { orchestratinator: { type: 'http', url: `${HOST}/mcp`, headers: { 'X-Channel': CH, 'X-Agent': agent, 'X-Orchestratinator-Key': KEY } } } }));
    bindAs(deskDir, 'legacy-1');
    bindAs(busyDir, 'legacy-2');
    const spin = 'setInterval(() => {}, 1000)';
    const winA = spawn(process.execPath, ['-e', spin], { cwd: deskDir, stdio: 'ignore' });
    const winC = spawn(process.execPath, ['-e', spin], { cwd: busyDir, stdio: 'ignore' });
    const winB = spawn(process.execPath, ['-e', spin], { cwd: otherDir, stdio: 'ignore' });
    let aGone = false;
    let cGone = false;
    winA.on('exit', () => { aGone = true; });
    winC.on('exit', () => { cGone = true; });
    await sleep(300);
    // Claude Code's roster entries for the two desk windows, as 2.1.330 writes
    // them: the pane in `tmux`, the turn in `status`.
    const sessDir = `${HOME}/.claude/sessions`;
    mkdirSync(sessDir, { recursive: true });
    const rosterAs = (child, dir, sessionId, tmux, status) => writeFileSync(`${sessDir}/${child.pid}.json`, JSON.stringify({ pid: child.pid, sessionId, cwd: dir, kind: 'interactive', entrypoint: 'cli', tmux, status, startedAt: Date.now() }));
    rosterAs(winA, deskDir, 'legacy-sess-1', 'orch:@1.%1', 'idle');
    rosterAs(winC, busyDir, 'legacy-sess-2', 'orch:@3.%3', 'busy');
    const panes = `${FIX}/legacy-panes.txt`;
    const killed = `${FIX}/legacy-killed.txt`;
    writeFileSync(panes, [`@1|legacy-1|${winA.pid}|${deskDir}`, `@3|legacy-2|${winC.pid}|${busyDir}`, `@2|notadesk|${winB.pid}|${otherDir}`].join('\n') + '\n');
    writeFileSync(killed, '');
    writeFileSync(`${FIX}/fake-tmux.cjs`, `
const fs = require('fs');
const [cmd, ...rest] = process.argv.slice(2);
if (cmd === 'list-panes') { process.stdout.write(fs.readFileSync(${JSON.stringify(panes)}, 'utf8')); process.exit(0); }
if (cmd === 'kill-window') {
  const win = rest[rest.indexOf('-t') + 1];
  fs.appendFileSync(${JSON.stringify(killed)}, win + '\\n');
  const line = fs.readFileSync(${JSON.stringify(panes)}, 'utf8').split('\\n').find((l) => l.startsWith(win + '|'));
  if (line) { try { process.kill(Number(line.split('|')[2]), 'SIGHUP'); } catch {} }
  process.exit(0);
}
process.exit(1);
`);
    writeFileSync(`${FIX}/fake-tmux`, `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(`${FIX}/fake-tmux.cjs`)} "$@"\n`);
    chmodSync(`${FIX}/fake-tmux`, 0o755);
    // A heartbeat every 1.5 s, so a registration after the watch has looked is
    // read below, not only the first one (which says nothing of holders yet).
    const h = startHost('host-test-legacy', { ORCH_HOST_ROOTS: root, ORCH_TMUX: `${FIX}/fake-tmux`, ORCH_HOST_HEARTBEAT_MS: '1500' });
    const said = await until(() => (/ended the tmux window an earlier version ran this desk's Claude Code in \(window legacy-1, pid (\d+)\)/.exec(h.log)?.[1] ?? null), 15000);
    eq(said, String(winA.pid), 'the host ends the window an earlier version ran a desk in, at its start, and says so');
    assert(await until(() => (aGone ? true : null), 8000), 'and that window\'s process is gone');
    let bAlive = true;
    try { process.kill(winB.pid, 0); } catch { bAlive = false; }
    eq([readFileSync(killed, 'utf8').trim(), bAlive], ['@1', true], 'a window of that session in a folder that is no desk of this host\'s is left alone, and so, for now, is one mid-turn');
    const onDesk = await until(async () => (((await turns('legacy-1')).rows ?? []).find((r) => r.tool_name === 'host' && /ended the tmux window an earlier version ran/.test(r.text ?? '')) ?? null), 15000);
    assert(!!onDesk, 'and the desk says it on the floor, a line labeled host');
    // The one mid-turn: the floor's own, finishing a turn, never "held by an
    // editor" with "quit it there first".
    // Waited for the watch's report, not only the desk going live: the first
    // registration seats the desk before any watch tick has said who holds it.
    const busyHeld = await until(async () => { const d = deskOf(await floor(), 'legacy-2'); return d?.hosted?.live && d.hosted.held ? d.hosted : null; }, 15000);
    eq([busyHeld?.held, busyHeld?.outside_pid ?? null, cGone], ['floor', null, false], 'a window mid-turn is left to finish it, and the desk reads as the floor\'s, not an editor\'s');
    // And still so after heartbeats that came after the watch's look: the
    // registration carries `outside_pid`, which the board's wake reads as
    // "somebody else holds it" (QA's mutant reporting the window as an
    // outside holder survived the first read alone).
    await sleep(4000);
    const busyLater = deskOf(await floor(), 'legacy-2')?.hosted;
    eq([busyLater?.held, busyLater?.outside_pid ?? null, busyLater?.window_open ?? null, cGone], ['floor', null, true, false], 'heartbeats later, the window mid-turn is still the floor\'s own, open, with no outside holder');
    rosterAs(winC, busyDir, 'legacy-sess-2', 'orch:@3.%3', 'idle');
    assert(await until(() => (cGone ? true : null), 10000), 'and once its turn ends, it is ended too');
    eq(readFileSync(killed, 'utf8').trim().split('\n'), ['@1', '@3'], 'its own window, and nothing else');
    h.kill('SIGTERM');
    for (const c of [winA, winB, winC]) { try { c.kill('SIGKILL'); } catch { /* gone */ } }
    for (const c of [winA, winC]) rmSync(`${sessDir}/${c.pid}.json`, { force: true });
    await sleep(300);
  }

  /* ── a terminal's Claude Code the roster does not list yet (task 348 F6) ─────
   * pc-developer, measured on Windows: Open in Claude on a folder taken under
   * 0.15 stops at Claude Code's trust question in the terminal (the desk's
   * own `-p` never asked it), and until it is answered that Claude Code
   * writes no roster entry. The floor read the desk as held by nobody and
   * started a second process on the conversation. The process table has the
   * terminal's `claude --resume <id>` from its first moment. */
  console.log('\n  a terminal\'s Claude Code the roster does not list yet');
  {
    const root = `${FIX}/handoff-root`;
    mkdirSync(`${root}/h1`, { recursive: true });
    writeFileSync(`${root}/h1/.mcp.json`, JSON.stringify({ mcpServers: { orchestratinator: { type: 'http', url: `${HOST}/mcp`, headers: { 'X-Channel': CH, 'X-Agent': 'handoff-1', 'X-Orchestratinator-Key': KEY } } } }));
    const h = startHost('host-test-handoff', { ORCH_HOST_ROOTS: root });
    assert(await until(async () => (deskOf(await floor(), 'handoff-1')?.hosted?.live ? true : null), 20000), 'the fixture: the desk is live');
    const hm = Math.max(0, ...(((await turns('handoff-1')).rows ?? []).map((r) => r.id)));
    await chat('handoff-1', 'first words');
    assert(await until(async () => ((((await turns('handoff-1')).rows ?? []).some((r) => r.id > hm && r.role === 'assistant')) ? true : null), 20000), 'the fixture: the desk has a conversation');
    const sid = await until(async () => deskOf(await floor(), 'handoff-1')?.hosted?.session_id ?? null, 10000);
    // Open in Claude: the desk's Claude Code ends; the terminal here is none.
    await json('/api/floor/claude', { channel: CH, agent: 'handoff-1' });
    assert(await until(async () => (deskOf(await floor(), 'handoff-1')?.hosted?.held ? null : true), 15000), 'the fixture: the desk\'s own Claude Code has ended');
    mkdirSync(`${FIX}/term`, { recursive: true });
    writeFileSync(`${FIX}/term/claude`, 'setInterval(() => {}, 1000);\n');
    const term = spawn(process.execPath, [`${FIX}/term/claude`, '--resume', sid], { stdio: 'ignore' });
    const held = await until(async () => { const d = deskOf(await floor(), 'handoff-1'); return d?.hosted?.held === 'editor' ? d.hosted : null; }, 15000);
    assert(!!held, 'a Claude Code resuming the conversation that the roster does not list yet holds the desk', JSON.stringify(deskOf(await floor(), 'handoff-1')?.hosted));
    const refused = await chat('handoff-1', 'second words');
    eq(refused.status, 409, 'and a message is refused, not given to a second process on the conversation');
    term.kill('SIGKILL');
    assert(await until(async () => (deskOf(await floor(), 'handoff-1')?.hosted?.held === 'editor' ? null : true), 15000), 'once it has gone, the desk is free again');
    eq(argvLog().split('\n').slice(0, -1).filter((l) => l.includes(`--resume ${sid}`)).length, 0, 'and nothing was ever started beside it');
    // A host stopped while its desk is in a turn (task 348 F4): the stop
    // ends the turn, and that is said on the desk, where it used to show the
    // message with no reply and no word about why.
    const sm = Math.max(0, ...(((await turns('handoff-1')).rows ?? []).map((r) => r.id)));
    await chat('handoff-1', 'SLOW 30000');
    assert(await until(async () => (deskOf(await floor(), 'handoff-1')?.working ? true : null), 15000), 'the fixture: the desk is in a turn');
    const gone = new Promise((res) => h.once('exit', res));
    h.kill('SIGTERM');
    await gone;
    const cut = await until(async () => (((await turns('handoff-1')).rows ?? []).find((r) => r.id > sm && r.tool_name === 'host' && /stopped in the middle of a turn/.test(r.text ?? '')) ?? null), 10000);
    assert(!!cut, 'a turn the host\'s stop cut off is said on the desk');
  }

  /* ── a process listing that will not stop (0.19.2) ──────────────────────────
   * Before a conversation is resumed the host asks `ps` whether a terminal
   * is already resuming it. Seen once on a busy Mac (2026-12-13): a reopen
   * stood 45 s and more with no Claude Code started and nothing in the log,
   * and every message behind it waited. execFile's limit only asks the
   * program to stop; this `ps` does not, for 40 s. */
  console.log('\n  a process listing that will not stop holds no desk');
  {
    const root = `${FIX}/stuck-root`; const bin = `${FIX}/stuck-bin`;
    mkdirSync(`${root}/s1`, { recursive: true }); mkdirSync(bin, { recursive: true });
    writeFileSync(`${root}/s1/.mcp.json`, JSON.stringify({ mcpServers: { orchestratinator: { type: 'http', url: `${HOST}/mcp`, headers: { 'X-Channel': CH, 'X-Agent': 'stuck-1', 'X-Orchestratinator-Key': KEY } } } }));
    writeFileSync(`${bin}/ps`, `#!/bin/sh\n[ -f "${bin}/stuck" ] || exec /bin/ps "$@"\ntrap '' TERM\nn=0; while [ $n -lt 40 ]; do /bin/sleep 1; n=$((n+1)); done\n`, { mode: 0o755 });
    const h = startHost('host-test-stuck', { ORCH_HOST_ROOTS: root, PATH: `${bin}:${process.env.PATH}`, ORCH_SLOW_ITEM_MS: '2000' });
    assert(await until(async () => (deskOf(await floor(), 'stuck-1')?.hosted?.live ? true : null), 20000), 'the fixture: the desk is live');
    await chat('stuck-1', 'first words');
    assert(await until(async () => ((((await turns('stuck-1')).rows ?? []).some((r) => r.role === 'assistant')) ? true : null), 20000), 'the fixture: the desk has a conversation');
    await json('/api/floor/claude', { channel: CH, agent: 'stuck-1' });
    assert(await until(async () => (deskOf(await floor(), 'stuck-1')?.hosted?.held ? null : true), 15000), 'the fixture: its Claude Code has ended');
    const m = Math.max(0, ...(((await turns('stuck-1')).rows ?? []).map((r) => r.id)));
    writeFileSync(`${bin}/stuck`, '');
    const t = Date.now();
    await chat('stuck-1', 'second words');
    const back = await until(async () => ((((await turns('stuck-1')).rows ?? []).some((r) => r.id > m && r.role === 'assistant')) ? true : null), 25000);
    assert(!!back, `a message to it is answered while that \`ps\` still runs (${Date.now() - t} ms)`, h.log.slice(-600));
    assert(/ps had not ended \d+ ms after it was stopped at its 5000 ms limit; going on without it/.test(h.log), 'the log says which program would not stop');
    assert(/still on chat for \S+\/stuck-1 after 2s; the work behind it waits/.test(h.log), 'and that the work behind it waited');
    rmSync(`${bin}/stuck`, { force: true });
    const gone = new Promise((res) => h.once('exit', res));
    h.kill('SIGTERM');
    await gone;
  }

  /* ── a stop while the transcripts are being read (0.19.2) ────────────────────
   * The stop reads every transcript once more, and the loop's own read may be
   * under way: both started from the same place, and a subagent's line was on
   * the board twice (this suite at a load of 250, 2026-12-13). The gap holds
   * each read open, so the stop always lands inside one. */
  console.log('\n  a host stopped while it reads a conversation');
  {
    const root = `${FIX}/once-root`; const dir = `${root}/o1`;
    mkdirSync(dir, { recursive: true });
    writeFileSync(`${dir}/.mcp.json`, JSON.stringify({ mcpServers: { orchestratinator: { type: 'http', url: `${HOST}/mcp`, headers: { 'X-Channel': CH, 'X-Agent': 'once-1', 'X-Orchestratinator-Key': KEY } } } }));
    const h = startHost('host-test-once', { ORCH_HOST_ROOTS: root, ORCH_HOST_READ_GAP_MS: '2500' });
    assert(await until(async () => (deskOf(await floor(), 'once-1')?.hosted?.live ? true : null), 20000), 'the fixture: the desk is live');
    const rows = async () => (await turns('once-1')).rows ?? [];
    await chat('once-1', 'first words');
    assert(await until(async () => ((await rows()).some((r) => r.role === 'assistant') ? true : null), 30000), 'the fixture: the desk has a conversation');
    const sid = await until(async () => deskOf(await floor(), 'once-1')?.hosted?.session_id ?? null, 10000);
    const file = [dir, realpathSync(dir)].map((d) => transcriptOf(d, sid)).find((f) => existsSync(f));
    await sleep(3000);
    appendFileSync(file, `${JSON.stringify({ type: 'assistant', uuid: `once-${Date.now()}`, timestamp: new Date().toISOString(), message: { role: 'assistant', content: [{ type: 'text', text: 'SAID-ONCE' }] } })}\n`);
    await sleep(1200);   // a tick (300 ms) has read it and is held in the gap
    const gone = new Promise((res) => h.once('exit', res));
    h.kill('SIGTERM');
    await gone;
    eq((await rows()).filter((r) => r.text === 'SAID-ONCE').length, 1, 'what was written just before the stop is filed, and once');
  }

  /* ── the start after a quit (OR-196) ─────────────────────────────────────────
   * What only the stop's own last read picked up was on the floor, and its
   * place was not kept, so the next start read it again. */
  console.log('\n  what was said just before a quit, at the next start');
  {
    const q = await hungDesks('quit', {});
    q.say(q.a, 'QUIT-EARLIER');
    q.sub(q.a, 'QUIT-SUB-EARLIER');
    assert(await until(async () => ((await q.filed(q.a, 'QUIT-EARLIER')) + (await q.filed(q.a, 'QUIT-SUB-EARLIER')) === 2 ? true : null), 8000), 'the fixture: a line of the agent\'s and one of its subagent\'s are filed');
    await sleep(1500);   // and their places kept
    q.say(q.a, 'QUIT-LAST');
    q.sub(q.a, 'QUIT-SUB-LAST');
    await q.stop();
    const said = async () => [await q.filed(q.a, 'QUIT-EARLIER'), await q.filed(q.a, 'QUIT-SUB-EARLIER'), await q.filed(q.a, 'QUIT-LAST'), await q.filed(q.a, 'QUIT-SUB-LAST')];
    eq(await said(), [1, 1, 1, 1], 'the last words are filed by the stop, once');
    const again = startHost('host-test-quit', { ORCH_HOST_ROOTS: `${FIX}/quit-root` });
    assert(await until(async () => (/quit-1/.test(again.log) && deskOf(await floor(), q.a)?.hosted?.live ? true : null), 20000), 'the fixture: the host is started again');
    await sleep(1500);
    q.say(q.a, 'QUIT-NEXT');
    assert(await until(async () => ((await q.filed(q.a, 'QUIT-NEXT')) ? true : null), 8000), 'the fixture: what is said after it is filed');
    eq([...await said(), await q.filed(q.a, 'QUIT-NEXT')], [1, 1, 1, 1, 1], 'and after the next start each is still there once');
    const gone = new Promise((res) => again.once('exit', res));
    again.kill('SIGTERM');
    await gone;
  }

  /* ── the start after a kill (OR-223) ─────────────────────────────────────────
   * A host killed outright has no last read. A desk's own words were read from
   * its kept place at the next start; its subagents' files were joined at
   * their end, so what they had said since was never on the floor. */
  console.log('\n  what a subagent said just before the host was killed, at the next start');
  {
    const k = await hungDesks('killed', {});
    k.say(k.a, 'KILL-EARLIER');
    k.sub(k.a, 'KILL-SUB-EARLIER');
    assert(await until(async () => ((await k.filed(k.a, 'KILL-EARLIER')) + (await k.filed(k.a, 'KILL-SUB-EARLIER')) === 2 ? true : null), 8000), 'the fixture: a line of the agent\'s and one of its subagent\'s are filed');
    await sleep(1500);   // and their places kept
    const dead = new Promise((res) => k.h.once('exit', res));
    k.h.kill('SIGKILL');
    await dead;
    k.say(k.a, 'KILL-LAST');
    k.sub(k.a, 'KILL-SUB-LAST');
    k.sub(k.a, 'KILL-NEW-SUB', 'q2');
    const words = ['KILL-EARLIER', 'KILL-SUB-EARLIER', 'KILL-LAST', 'KILL-SUB-LAST', 'KILL-NEW-SUB'];
    const said = () => Promise.all(words.map((w) => k.filed(k.a, w)));
    eq(await said(), [1, 1, 0, 0, 0], 'the fixture: what was written with no host running is not on the floor');
    const again = startHost('host-test-killed', { ORCH_HOST_ROOTS: `${FIX}/killed-root` });
    assert(await until(async () => ((await k.filed(k.a, 'KILL-LAST')) ? true : null), 30000), 'the fixture: the host is started again, and reads the agent\'s last words');
    k.sub(k.a, 'KILL-SUB-NEXT');
    assert(await until(async () => ((await k.filed(k.a, 'KILL-SUB-NEXT')) ? true : null), 8000), 'the fixture: what the subagent says after it is filed');
    eq(await said(), [1, 1, 1, 1, 1], 'the subagent\'s last words are on the floor, once, and those of one begun meanwhile');
    const gone = new Promise((res) => again.once('exit', res));
    again.kill('SIGTERM');
    await gone;
  }

  /* ── a room's note on a message that never arrived (OR-222) ──────────────────
   * The board writes the note down as said when it queues the message. One the
   * agent never took gives it back, so the words sent again carry it. */
  console.log('\n  a room\'s note rides again when its message never arrived');
  {
    // Its Claude Code, which does not start while the file is there.
    const broken = `${FIX}/rides-broken`;
    writeFileSync(`${FIX}/claude-rides`, `#!/bin/sh\n[ -f '${broken}' ] && exit 1\nexec '${FIX}/claude' "$@"\n`, { mode: 0o755 });
    const q = await hungDesks('rides', { ORCH_HOST_CLAUDE: `${FIX}/claude-rides` });
    const given = (text) => stdinRecords().filter((r) => r.type === 'user' && r.text === text).map((r) => (r.before ?? []).map((t) => (/You are now in a meeting room/.test(t) ? 'enter' : /back on the floor/.test(t) ? 'leave' : t)).join('+') || 'none');
    const refused = (words) => until(async () => (((await turns(q.b)).rows ?? []).some((r) => r.role === 'error' && words.test(r.text ?? '')) ? true : null), 15000);
    const room = (await (await json('/api/floor/meeting', { channel: CH, agents: [q.a, q.b], hold: true })).json()).room?.id;
    await chat(q.b, 'in the room');
    assert(await until(() => (given('in the room').length ? true : null), 15000), 'the fixture: a message to a desk in a room arrives');
    eq(given('in the room'), ['enter'], 'the fixture: told of the room by it');
    await json('/api/floor/meeting/end', { id: room, final: true });
    writeFileSync(broken, '');
    await quitByHand(`${FIX}/rides-root/${q.b}`, q.b);
    await chat(q.b, 'said to one that will not start');
    assert(await refused(/^not delivered/), 'the fixture: a message to a desk whose Claude Code will not start is said as not delivered');
    rmSync(broken);
    await chat(q.b, 'said again');
    assert(await until(() => (given('said again').length ? true : null), 15000), 'the fixture: the words sent again arrive');
    eq(given('said again'), ['leave'], 'with the note the lost message carried');
    const next = (await (await json('/api/floor/meeting', { channel: CH, agents: [q.a, q.b], hold: true })).json()).room?.id;
    const up = await fetch(`${HOST}/api/floor/upload?name=gone.txt&type=text%2Fplain`, { method: 'POST', headers: { 'content-type': 'text/plain' }, body: 'X' }).then((r) => r.json());
    writeFileSync(`${FIX}/uploads/${up.id}`, 'in the way');   // its folder: the host cannot write the file
    const sent = stdinRecords().length;
    await json('/api/floor/chat', { channel: CH, agent: q.b, text: 'with a file', files: [up.id] });
    assert(await refused(/gone\.txt.*; nothing was typed$/), 'the fixture: a message whose file does not arrive is refused');
    await sleep(1000);
    eq(stdinRecords().slice(sent).filter((r) => r.type === 'user').length, 0, 'and its note does not go alone, a turn the agent would answer');
    await chat(q.b, 'without the file');
    assert(await until(() => (given('without the file').length ? true : null), 15000), 'the fixture: the next message arrives');
    eq(given('without the file'), ['enter'], 'the next message carries it');
    await json('/api/floor/meeting/end', { id: next, final: true });
    await q.stop();
  }

  /* ── a read that never comes back (0.20.5) ───────────────────────────────────
   * costmo's Mac, 2026-12-28: one round of reading never ended, every later
   * round waited behind it, and nothing any desk there wrote reached the
   * floor until he quit the app. Two sections: one desk's read held (the
   * suites' seam, a gap for the desk a file names), and then what is likely
   * to have held his, Node's four file workers all taken. */
  console.log('\n  a read that never comes back holds its own desk only');
  {
    const h1 = await hungDesks('hung', { ORCH_LOOK_WAIT_MS: '400', ORCH_LOOK_STUCK_MS: '4000', ORCH_HOST_READ_GAP_MS: '9000', ORCH_HOST_READ_GAP_FOR: `${FIX}/gap-for` });
    const { h, a, b, say, filed } = h1;
    const words = new RegExp(`${a}: reading its transcript has not come back after \\d+ s; reading it again`);
    writeFileSync(`${FIX}/gap-for`, a);
    say(a, 'HUNG-OWN');
    await sleep(1500);   // a round (300 ms) has read it and is held
    say(b, 'HUNG-OTHER');
    assert(await until(async () => ((await filed(b, 'HUNG-OTHER')) === 1 ? true : null), 2500), "another desk's turn reaches the floor while one desk's read is held", h.log.slice(-600));
    eq(await filed(a, 'HUNG-OWN'), 0, "the fixture: the held desk's own turn is behind its read");
    rmSync(`${FIX}/gap-for`);
    assert(await until(() => (words.test(h.log) ? true : null), 6000), 'the log names the desk and what was being read', h.log.slice(-600));
    assert(await until(async () => ((await filed(a, 'HUNG-OWN')) === 1 ? true : null), 2500), "the held desk's turn reaches the floor by a read begun again, before the first comes back", h.log.slice(-600));
    await sleep(6000);   // the first read's nine seconds are over
    say(a, 'HUNG-AFTER');
    assert(await until(async () => ((await filed(a, 'HUNG-AFTER')) === 1 ? true : null), 8000), 'the fixture: the desk goes on after it');
    eq([await filed(a, 'HUNG-OWN'), await filed(a, 'HUNG-AFTER')], [1, 1], 'a dropped read that comes back after all files nothing a second time');
    await h1.stop();
  }

  /* The same of a subagent's file (OR-145, from QA's review of 0.20.5): how
   * far each is read is moved with the desk's own place, once the read is
   * over. Moved as each file is read, a read that was dropped and comes back
   * takes a subagent's line past every later read and files nothing itself.
   * In seconds from the agent's line: read 1 is held to 8 and dropped at 1,
   * read 2 to 10 and dropped at 2, read 3 from 2 is waited for (two dropped
   * reads stand, and the log says so at 3), so the first read to reach the
   * subagent's line, written then, is read 1 coming back at 8. Read 4 begins
   * once it is back. */
  console.log('\n  a dropped read that comes back moves no subagent\'s place');
  {
    const h5 = await hungDesks('subs', { ORCH_LOOK_WAIT_MS: '400', ORCH_LOOK_STUCK_MS: '1000', ORCH_HOST_READ_GAP_MS: '8000', ORCH_HOST_READ_GAP_FOR: `${FIX}/gap-for-subs` });
    const { h, a, say, sub, filed } = h5;
    const again = () => (h.log.match(new RegExp(`${a}: reading its transcript has not come back after \\d+ s; reading it again`, 'g')) ?? []).length;
    sub(a, 'SUBS-BEFORE');
    assert(await until(async () => ((await filed(a, 'SUBS-BEFORE')) === 1 ? true : null), 8000), 'the fixture: a subagent\'s line is filed, and its file has a place', h.log.slice(-600));
    writeFileSync(`${FIX}/gap-for-subs`, a);
    say(a, 'SUBS-OWN');
    const waited = await until(() => (new RegExp(`${a}: reading its transcript has not come back after \\d+ s; 2 other reads have not come back either, so this one is waited for`).test(h.log) ? true : null), 6000);
    eq([!!waited, again(), await filed(a, 'SUBS-OWN')], [true, 2, 0], 'the fixture: two reads of the desk are dropped, a third is waited for, and none has filed its line', h.log.slice(-900));
    rmSync(`${FIX}/gap-for-subs`);
    sub(a, 'SUBS-DURING');
    assert(await until(async () => ((await filed(a, 'SUBS-OWN')) === 1 ? true : null), 10000), 'the fixture: the desk\'s line is filed once the first read is back', h.log.slice(-900));
    await sleep(5000);   // reads 2 and 3 are back too
    eq([await filed(a, 'SUBS-BEFORE'), await filed(a, 'SUBS-OWN'), await filed(a, 'SUBS-DURING')], [1, 1, 1],
      'what a subagent wrote while the reads were held is on the floor, once: a dropped read that comes back moves no subagent\'s place', h.log.slice(-900));
    await h5.stop();
  }

  console.log('\n  with every file worker of the host held, the floor still hears its desks');
  {
    // Loaded into the host alone (its Claude Codes get no NODE_OPTIONS), it
    // takes all four workers for good once a file says so.
    writeFileSync(`${FIX}/hold-workers.mjs`, `
import { existsSync } from 'node:fs';
import { pbkdf2 } from 'node:crypto';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
if (/host[\\\\/]index\\.js$/.test(process.argv[1] ?? '')) {
  delete process.env.NODE_OPTIONS;
  const flag = ${JSON.stringify(`${FIX}/hold-now`)};
  const t = setInterval(() => {
    if (!existsSync(flag)) return;
    clearInterval(t);
    if (process.platform === 'win32') { for (let i = 0; i < 4; i++) pbkdf2('a', 'b', 2e9, 64, 'sha512', () => {}); return; }
    const pipe = flag + '.' + process.pid;
    execFileSync('mkfifo', [pipe]);
    for (let i = 0; i < 4; i++) fs.open(pipe, 'r', () => {});
  }, 50);
  t.unref();
}
`);
    // The board by its number, as the desktop app gives it to its host, and
    // beside it a host given the name (OR-197): a name is looked up by a file
    // worker, for each new connection. That one's board listens on 127.0.0.1
    // alone, where `localhost` may be ::1 first.
    // What it is asked for is noted: a file, a send_file's refusal and an
    // update's /health went by the name after OR-197 (OR-229).
    const open = new Set();
    const asked = [];
    const door = net.createServer((c) => { c.on('data', (d) => { const m = /^(?:GET|POST) (\/[^ ?]*)/.exec(d.toString('latin1', 0, 200)); if (m) asked.push(m[1]); }); const to = net.connect(PORT, '127.0.0.1'); open.add(c); c.on('close', () => open.delete(c)); c.pipe(to).pipe(c); for (const s of [c, to]) s.on('error', () => { c.destroy(); to.destroy(); }); });
    await new Promise((ok) => door.listen(0, '127.0.0.1', ok));
    const held = { NODE_OPTIONS: `--import ${pathToFileURL(`${FIX}/hold-workers.mjs`).href}`, ORCH_HOST_HEARTBEAT_MS: '1500' };
    // The update is of a clone of its own, already on the commit, and ends at a docker that is not there: nothing is built and no host restarts.
    const clone = `${FIX}/named-clone`;
    mkdirSync(clone, { recursive: true });
    const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: clone, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    git('init', '-q'); git('symbolic-ref', 'HEAD', 'refs/heads/main'); git('commit', '-q', '--allow-empty', '-m', 'one');
    const commit = git('rev-parse', 'HEAD');
    const updates = { ORCH_HOST_SUPERVISED: '1', ORCH_HOST_CLONE: clone, ORCH_UPDATE_FETCH_URL: clone, ORCH_HOST_DOCKER: '/nonexistent/docker' };
    const [h2, named] = await Promise.all([hungDesks('held4', { ORCH_URL: HOST.replace('localhost', '127.0.0.1'), ...held }), hungDesks('named', { ORCH_URL: `http://localhost:${door.address().port}`, ...held, ...updates })]);
    const { h, a, b, say, filed } = h2;
    writeFileSync(`${FIX}/hold-now`, '');
    await sleep(1000);
    // Its open connections would carry it for a while, so they end here.
    const cutAt = Date.now();
    for (const c of open) c.destroy();
    say(a, 'HELD-ONE');
    say(b, 'HELD-TWO');
    assert(await until(async () => ((await filed(a, 'HELD-ONE')) === 1 && (await filed(b, 'HELD-TWO')) === 1 ? true : null), 8000), "every desk's turn reaches the floor", h.log.slice(-600));
    const before = await h2.replies(b);
    await chat(b, 'words while the workers are held');
    assert(await until(async () => ((await h2.replies(b)) > before ? true : null), 20000), 'and a message from the floor is answered there', h.log.slice(-600));
    assert(await until(() => (/Node's file workers have not answered in 10000 ms/.test(h.log) ? true : null), 20000), 'the log says the workers are held, so the time it began is known', h.log.slice(-600));
    await sleep(4000);   // two more heartbeats have asked, and had their ten seconds
    eq((h.log.match(/file workers have not answered/g) ?? []).length, 1, 'once, not at every heartbeat');
    say(b, 'HELD-LAST');
    const took = await h2.stop();
    assert(took !== null, `the host still stops (${took} ms)`, h.log.slice(-600));
    eq(await filed(b, 'HELD-LAST'), 1, 'and what was written just before the stop is filed');
    const { default: Database } = await import('better-sqlite3');
    const queue = new Database(DB_PATH);
    const work = queue.prepare("INSERT INTO host_outbox (host_id, channel, agent, kind, payload) VALUES ('host-test-named', ?, ?, ?, ?)");
    work.run('*', '*', 'update', JSON.stringify({ run_id: 0, commit, branch: 'main', repo: 'none/none' }));
    work.run(CH, named.b, 'send_file', JSON.stringify({ transfer: 'none', path: '/not/in/its/folder' }));
    queue.close();
    const up = await fetch(`${HOST}/api/floor/upload?name=held.txt&type=text%2Fplain`, { method: 'POST', headers: { 'content-type': 'text/plain' }, body: 'HELD' }).then((r) => r.json());
    eq((await json('/api/floor/chat', { channel: CH, agent: named.a, text: 'a file while they are held', files: [up.id] })).status, 200, 'the fixture: a desk of the host given localhost is sent a file');
    const at = `${FIX}/uploads/${up.id}/held.txt`;
    assert(!!(await until(() => stdinRecords().find((r) => r.type === 'user' && (r.text ?? '').includes(at)) ?? null, 15000)) && readFileSync(at, 'utf8') === 'HELD', 'the file arrives, its workers held', named.h.log.slice(-600));
    assert(await until(() => (asked.includes('/api/host/file/fail') ? true : null), 10000), 'a send_file it refuses is answered to the board', named.h.log.slice(-600));
    assert(await until(() => (/update \w{7}: server failed/.test(named.h.log) ? true : null), 15000), 'the fixture: its update got to the board\'s own step, and ended there', named.h.log.slice(-600));
    assert(asked.includes('/health'), 'and an update reads the board\'s /health', named.h.log.slice(-600));
    await sleep(Math.max(0, 15000 - (Date.now() - cutAt)));
    const board = new Database(DB_PATH, { readonly: true });
    const heard = board.prepare("SELECT CAST(strftime('%s', 'now') AS INTEGER) - CAST(strftime('%s', last_seen) AS INTEGER) AS s FROM hosts WHERE host_id = 'host-test-named'").get()?.s;
    board.close();
    assert(heard <= 5, `a host whose board is given as localhost is still heard with its workers held, its open connections gone (last ${heard} s ago)`, named.h.log.slice(-600));
    const tookNamed = await named.stop();
    assert(tookNamed !== null && tookNamed < 10000, `and it stops in its usual time (${tookNamed} ms)`, named.h.log.slice(-600));
    door.close();
    // Held since the last heartbeat, so only the stop itself can find it out: a process whose workers are held does not leave by itself.
    rmSync(`${FIX}/hold-now`);
    const h3 = await hungDesks('held5', { ORCH_URL: HOST.replace('localhost', '127.0.0.1'), NODE_OPTIONS: `--import ${pathToFileURL(`${FIX}/hold-workers.mjs`).href}`, ORCH_HOST_HEARTBEAT_MS: '600000' });
    writeFileSync(`${FIX}/hold-now`, '');
    await sleep(1000);
    assert(!/file workers have not answered/.test(h3.h.log), 'the fixture: no heartbeat has asked since they were held');
    h3.say(h3.b, 'HELD-SINCE');
    const left = await h3.stop();
    eq([left !== null, await h3.filed(h3.b, 'HELD-SINCE')], [true, 1], `a host stopped before a heartbeat has found them held stops too, its last words filed (${left} ms)`);
  }

  /* ── a prompt of the floor's and one of a tab's, in every order (0.20.5) ────
   * Two rounds of readers each found one more order in which a prompt stood on
   * a desk for good, or went while it was still asked, so the orders are a
   * table, each on a desk of its own under a real host. `floor` is an ask of
   * the desk's own Claude Code; a tab is a Claude Code of a person's in the
   * folder, whose hooks the plugin posts. Read after each step: which prompt
   * stands on the desk, and the desk's state. Down here, with the shared host
   * gone: the board counts this one as answering for a minute after it stops,
   * and a search waits for every host that answers. */
  console.log('\n  a prompt of the floor\'s and one of a tab\'s, in every order (0.20.5)');
  {
    const root = `${FIX}/orders-root`;
    const desk = (agent) => {
      const dir = `${root}/${agent}`;
      const o = { agent, dir, said: [], rid: null, sid: null };
      const hook = (id, event, extra = {}) => json('/api/ingest', { channel: CH, agent, session_id: id, hook_event_name: event, cwd: dir, ...extra });
      o.read = async (ms = 1800) => {
        await sleep(ms);
        const d = deskOf(await floor(), agent);
        const p = d?.permission ?? null;
        // `on`: working or awaiting, which a hook's PreToolUse turns one into the other of (0.20.2).
        o.said.push(`${!p ? 'none' : p.request_id === o.rid ? 'floor' : p.request_id.split(':')[0]} ${d?.hosted?.state === 'idle' ? 'idle' : 'on'}`);
      };
      o.words = async (text) => { const mark = await lastId(agent); const r = await chat(agent, text); return { status: r.status, body: await r.json(), reply: (re, ms = 15000) => until(async () => (await newRows(mark, agent)).find((x) => x.role === 'assistant' && re.test(x.text ?? ''))?.text ?? null, ms) }; };
      o.asks = async (text = 'PERMIT Bash') => { await chat(agent, text); o.rid = (await until(async () => deskOf(await floor(), agent)?.permission ?? null, 15000))?.request_id ?? null; };
      // `hears`: the conversation its hooks name, when it is not the one the roster has (a /resume typed inside).
      o.tab = async (id, hears = id) => {
        const p = spawn('sleep', ['300'], { stdio: 'ignore' });
        await sleep(20);
        rosterEntry(p.pid, realpathSync(dir), id, 'a tab');
        const gone = () => { p.kill('SIGKILL'); dropRosterEntry(p.pid); };
        tabs.push(gone);
        await hook(hears, 'SessionStart', { source: 'startup' });
        return {
          asks: async () => { await hook(hears, 'UserPromptSubmit'); await hook(hears, 'PermissionRequest', { tool_name: 'Bash', tool_input: { command: 'ls' } }); },
          works: async () => { await hook(hears, 'UserPromptSubmit'); await hook(hears, 'PreToolUse', { tool_name: 'Bash', tool_input: { command: 'ls' } }); },
          ends: async () => { await hook(hears, 'SessionEnd', { reason: 'other' }); gone(); },
          killed: gone,
        };
      };
      o.held = (by, id) => heldBy(agent, by, id, 10000);
      o.quit = () => quitByHand(dir, agent);
      return o;
    };
    const tabs = [];
    // Each: its name, whether the desk's own Claude Code runs, what happens, and what is read.
    const FLOOR = [
      ['a tab asks and ends while the floor asks', async (o) => { await o.asks(); const t = await o.tab('t-1'); await t.asks(); await o.read(); await t.ends(); await o.read(); }, ['floor on', 'floor on']],
      ['a tab asks and is killed while the floor asks', async (o) => { await o.asks(); const t = await o.tab('t-1'); await t.asks(); t.killed(); await o.read(); }, ['floor on']],
      ['a tab on the floor\'s own conversation ends while the floor asks', async (o) => { await o.asks(); const t = await o.tab(o.sid); await sleep(700); await t.ends(); await o.read(); }, ['floor on']],
      ['a tab ends while a subagent of the floor\'s asks, its turn over', async (o) => { await o.asks('BGSUB'); const t = await o.tab('t-1'); await t.ends(); await o.read(); }, ['floor on']],
      ['a tab ends while the floor works', async (o) => { await chat(o.agent, 'QUIET 12000'); await until(async () => (deskOf(await floor(), o.agent)?.hosted?.state === 'working' ? true : null), 8000); const t = await o.tab('t-1'); await t.ends(); await o.read(); }, ['none on']],
      ['the floor\'s own is killed while it asks', async (o) => { await o.asks(); await o.quit(); await o.read(); }, ['none idle']],
    ];
    const TAB = [
      ['a tab asks and ends', async (o) => { const t = await o.tab('t-1'); await o.held('editor', 't-1'); await t.asks(); await o.read(); await t.ends(); await o.read(); }, ['t-1 on', 'none idle']],
      ['a tab asks and is killed', async (o) => { const t = await o.tab('t-1'); await o.held('editor', 't-1'); await t.asks(); t.killed(); await o.read(); }, ['none idle']],
      ['one that went to another conversation inside asks and is killed', async (o) => { const t = await o.tab('t-1', 't-1b'); await o.held('editor', 't-1'); await t.asks(); await o.read(); t.killed(); await o.read(); }, ['t-1b on', 'none idle']],
      ['a second tab asks and is killed, then the first is', async (o) => { const a = await o.tab('t-1'); await o.held('editor', 't-1'); const b = await o.tab('t-2'); await b.asks(); await o.read(); b.killed(); await sleep(700); a.killed(); await o.read(); }, ['t-2 on', 'none idle']],
      ['a second tab asks, the first ends, then the second is killed', async (o) => { const a = await o.tab('t-1'); await o.held('editor', 't-1'); const b = await o.tab('t-2'); await b.asks(); await a.ends(); await o.held('editor', 't-2'); await o.read(); b.killed(); await o.read(); }, ['t-2 on', 'none idle']],
      ['a tab asks and a second one ends', async (o) => { const a = await o.tab('t-1'); await o.held('editor', 't-1'); await a.asks(); const b = await o.tab('t-2'); await b.ends(); await o.read(); }, ['t-1 on']],
      ['a tab asks and is killed, and the floor takes the conversation back', async (o) => { const t = await o.tab('t-1'); await o.held('editor', 't-1'); await t.asks(); const no = await o.words('while it asks'); o.said.push(no.body.code); t.killed(); await o.held(null); o.said.push(await (await o.words('and back')).reply(/^ECHO:and back/)); await o.read(); }, ['held_by_editor', 'ECHO:and back', 'none idle']],
    ];
    const AWAY = [
      ['a tab asks and is killed while the host is not running', async (o) => { o.t = await o.tab('t-1'); await o.held('editor', 't-1'); await o.t.asks(); }, (o) => o.t.killed(), ['none idle']],
      ['and one on another conversation inside', async (o) => { o.t = await o.tab('t-1', 't-1b'); await o.held('editor', 't-1'); await o.t.asks(); }, (o) => o.t.killed(), ['none idle']],
      ['a tab asks and is there all along', async (o) => { o.t = await o.tab('t-1'); await o.held('editor', 't-1'); await o.t.asks(); }, () => {}, ['t-1 on']],
      ['the floor asks as the host is killed', async (o) => { await o.words('its own'); await o.asks(); }, () => {}, ['none idle']],
      ['a tab opens, asks and is killed, all while the host is not running', async () => {}, async (o) => { const t = await o.tab('t-1'); await t.asks(); t.killed(); }, ['none idle']],
    ];
    const all = [...FLOOR, ...TAB, ...AWAY].map((c, i) => ({ c, o: desk(`order-${i + 1}`) }));
    for (const { o } of all) { mkdirSync(o.dir, { recursive: true }); writeFileSync(`${o.dir}/.mcp.json`, JSON.stringify({ mcpServers: { orchestratinator: { type: 'http', url: `${HOST}/mcp`, headers: { 'X-Channel': CH, 'X-Agent': o.agent, 'X-Orchestratinator-Key': KEY } } } })); }
    let h = startHost('host-test-orders', { ORCH_HOST_ROOTS: root });
    const live = () => until(async () => { const f = await floor(); return all.every(({ o }) => deskOf(f, o.agent)?.hosted?.live) ? true : null; }, 30000);
    assert(await live(), 'the fixture: a desk for each order');
    const run = (list, fn) => Promise.all(list.map((x) => fn(x).catch((e) => { x.o.said.push(`stopped: ${e.message}`); })));
    // Every desk has had a turn from the floor, so each has a conversation of its own.
    await run(all, async ({ o }) => { await (await o.words('first words')).reply(/^ECHO:first words/); o.sid = deskOf(await floor(), o.agent)?.hosted?.session_id; });
    assert(all.every(({ o }) => o.sid && !o.sid.startsWith('host:')), 'the fixture: each with a conversation of its own');
    const [floors, others] = [all.slice(0, FLOOR.length), all.slice(FLOOR.length)];
    await run(others, ({ o }) => o.quit());
    await run([...floors, ...others.slice(0, TAB.length)], ({ c, o }) => c[1](o));
    const away = others.slice(TAB.length);
    await run(away, ({ c, o }) => c[1](o));
    h.kill('SIGKILL');
    await new Promise((r) => h.once('exit', r));
    await run(away, async ({ c, o }) => c[2](o));
    h = startHost('host-test-orders', { ORCH_HOST_ROOTS: root });
    assert(await until(() => (/registered|desks?/.test(h.log) ? true : null), 15000), 'the fixture: the host is back');
    await sleep(4000);
    await run(away, ({ o }) => o.read(0));
    for (const { c, o } of all) eq(o.said, c.at(-1), c[0]);
    h.kill('SIGTERM');
    await new Promise((r) => h.once('exit', r));
    for (const gone of tabs) gone();
  }

  /* ── the protocol probe on a Claude Code version not checked (task 351) ──────
   * costmo, 2026-11-23: a new Claude Code is checked with the protocol probe
   * before desks are affected, and any difference is on the floor. The probe
   * here is a stand-in module (ORCH_CANARY_STANDIN) whose answer is a file,
   * counting its runs; the real one is host/canary.js. */
  console.log('\n  the protocol probe on a Claude Code version not checked');
  {
    // The node its own MCP server runs on (host/canary.js probeNode): under
    // the desktop app never process.execPath, Electron's helper with its
    // run-as-node fuse off, which read on costmo's scratch app as a 31-of-32
    // difference ("Connection closed" for the reconnect).
    const { probeNode } = await import('../host/canary.js');
    const app = { versions: { electron: '45.2.3' }, execPath: '/Applications/X.app/Contents/Frameworks/X Helper', home: '/h' };
    eq([
      probeNode({ env: {}, versions: {}, execPath: '/usr/local/bin/node' }),
      probeNode({ env: {}, ...app, exists: (p) => p === '/h/.orchestratinator/bin/node' }),
      probeNode({ env: {}, ...app, exists: () => false }),
      probeNode({ env: { ORCH_CANARY_NODE: '/opt/node' }, ...app, exists: () => true }),
    ], ['/usr/local/bin/node', '/h/.orchestratinator/bin/node', 'node', '/opt/node'],
    "the probe's server runs on this host's node, but under the desktop app on the node the app carries, else a node on PATH, never Electron's helper");
    // On Windows the link the app keeps is node.exe, which a lookup of
    // bin\node never finds (existsSync adds no extension): the probe then
    // ran its server on a node from PATH, and with none there read 31 of 32
    // (core-windows, 0.19.11). The paths are built by join, so the row runs
    // on any platform.
    const carried = (name) => join('/h', '.orchestratinator', 'bin', name);
    const onDisk = (p) => p === carried('node.exe');
    eq([
      probeNode({ env: {}, ...app, platform: 'win32', exists: onDisk }),
      probeNode({ env: {}, ...app, platform: 'darwin', exists: onDisk }),
    ], [carried('node.exe'), 'node'],
    'on Windows the carried node is found as node.exe; elsewhere that name is not the link');
  }
  {
    const root = `${FIX}/canary-root`;
    mkdirSync(`${root}/c1`, { recursive: true });
    writeFileSync(`${root}/c1/.mcp.json`, JSON.stringify({ mcpServers: { orchestratinator: { type: 'http', url: `${HOST}/mcp`, headers: { 'X-Channel': CH, 'X-Agent': 'canary-1', 'X-Orchestratinator-Key': KEY } } } }));
    const mode = `${FIX}/canary-mode.txt`;
    const runs = `${FIX}/canary-runs.txt`;
    writeFileSync(`${FIX}/canary-standin.mjs`, `
import { readFileSync, appendFileSync } from 'node:fs';
export async function probeClaude({ again = false } = {}) {
  appendFileSync(${JSON.stringify(runs)}, again ? 'again\\n' : 'run\\n');
  let m = readFileSync(${JSON.stringify(mode)}, 'utf8').trim();
  if (m === 'flaky') m = again ? 'ok' : 'differ';
  if (m === 'unkept') throw Object.assign(new Error("the probe's folder could not be made ready (EPERM)"), { unkept: true });
  if (m === 'slow') await new Promise((r) => setTimeout(r, 4000));
  const first = { ok: m !== 'signedout', what: 'the turn ends in one result, with the reply', saw: m === 'signedout' ? 'Not logged in · Please run /login' : '' };
  const rows = [first, { ok: true, what: 'an init names the session', saw: '' }, { ok: m !== 'differ', what: 'command_lifecycle records are sent (the host\\'s receipt)', saw: m === 'differ' ? 'none seen' : '' }];
  return { rows, version: 'x', fails: rows.filter((r) => !r.ok).length, total: rows.length };
}
`);
    // This host's Claude Code answers --version from a flag of its own, so a
    // version changed here is never read by the suite's other host.
    const cver = `${FIX}/canary-version.flag`;
    writeFileSync(`${FIX}/canary-claude`, `#!/bin/sh\nif [ "$1" = "--version" ] && [ -s ${JSON.stringify(cver)} ]; then echo "$(cat ${JSON.stringify(cver)}) (Claude Code)"; exit 0; fi\nexec ${JSON.stringify(`${FIX}/claude`)} "$@"\n`, { mode: 0o755 });
    const canaryEnv = { ORCH_HOST_ROOTS: root, ORCH_HOST_CLAUDE: `${FIX}/canary-claude`, ORCH_CANARY: 'on', ORCH_CANARY_STANDIN: `${FIX}/canary-standin.mjs`, ORCH_CANARY_FILE: `${FIX}/canary-state.json` };
    // A probe that differed is run once more (Host.probeAgain): the stand-in
    // writes that run as 'again', so runCount is the first runs alone.
    const runCount = () => (existsSync(runs) ? readFileSync(runs, 'utf8').split('\n').filter((l) => l === 'run').length : 0);
    const againCount = () => (existsSync(runs) ? readFileSync(runs, 'utf8').split('\n').filter((l) => l === 'again').length : 0);
    const hostCanary = async () => (await floor()).hosts?.find((h) => h.host_id === 'host-test-canary')?.canary ?? null;
    writeFileSync(mode, 'differ');
    let h = startHost('host-test-canary', canaryEnv);
    const c1 = await until(hostCanary, 20000);
    eq([/^\d+\.\d+\.\d+/.test(c1?.version ?? ''), c1?.ok, c1?.differed?.map((r) => r.what)], [true, false, ["command_lifecycle records are sent (the host's receipt)"]],
      'a version not checked is probed, and the row that differed is on the floor, in the probe\'s words, with the version');
    const said = await until(async () => (((await turns('canary-1')).rows ?? []).find((r) => r.tool_name === 'host' && /answered 1 of the floor's 3 protocol checks differently/.test(r.text ?? '')) ?? null), 10000);
    assert(!!said, 'and said on the desk');
    eq(againCount(), 1, 'after the probe was run once more and the check differed again');
    h.kill('SIGTERM');
    await new Promise((res) => h.once('exit', res));
    // Started again on the same version, with a heartbeat every 1.5 s, so
    // each heartbeat is a chance to probe it again. Then a new version on
    // the same host: once that one's result is on the floor, the heartbeats
    // on the old version have been and gone, and the count says what they did
    // (QA's inversion Q2 at patch C: the old row read the count before the
    // second host had looked at all).
    h = startHost('host-test-canary', { ...canaryEnv, ORCH_HOST_HEARTBEAT_MS: '1500' });
    assert(await until(async () => ((await hostCanary())?.version === c1?.version ? true : null), 20000), 'a host started again still says what the probe found, from its own record');
    await sleep(4000);
    writeFileSync(cver, '2.1.330-canary');
    const c3 = await until(async () => { const c = await hostCanary(); return c?.version === '2.1.330-canary' ? c : null; }, 20000);
    assert(!!c3, 'a new version on a running host is probed at its next heartbeat', JSON.stringify(c3));
    eq(runCount(), 2, 'and each version is probed once: the same version twice is one run, a new one is the second');
    rmSync(cver, { force: true });
    h.kill('SIGTERM');
    await new Promise((res) => h.once('exit', res));
    // A probe that could not run: its first message did not come back.
    rmSync(`${FIX}/canary-state.json`, { force: true });
    writeFileSync(mode, 'signedout');
    h = startHost('host-test-canary', canaryEnv);
    const c2 = await until(async () => { const c = await hostCanary(); return c?.error ? c : null; }, 20000);
    assert(!!c2 && /could not|did not come back/.test(c2.error) && /Not logged in/.test(c2.error), 'a probe that could not run says why, not that Claude Code is different', c2?.error);
    h.kill('SIGTERM');
    await new Promise((res) => h.once('exit', res));
    h = startHost('host-test-canary', canaryEnv);
    assert(await until(async () => ((await hostCanary())?.error ? true : null), 20000), 'the fixture: the host is back with that record');
    eq(runCount(), 3, 'and it is not run again for that version: it does not loop');
    h.kill('SIGTERM');
    await new Promise((res) => h.once('exit', res));
    // A kept result names the probe that made it (0.17.6, QA's 0.17.3
    // carry-over): kept by the version alone, a changed probe never ran
    // again, and a kept false alarm stood until the next Claude Code.
    const { probeRev, keptCanary, PROBE_REV } = await import('../host/canary.js');
    eq([/^[0-9a-f]{12}$/.test(PROBE_REV), probeRev('a') === probeRev('a'), probeRev('a') === probeRev('b')], [true, true, false], 'the probe is named by a hash of its own checks: the same probe the same name, a changed one another');
    // What a result depends on beside the checks is in the name too: a fix to
    // the Node the probe runs under, or to its folder, is a new probe, so a
    // result an older build kept with the fault is not kept (0.19.11: probeNode
    // was fixed, the name was probeClaude's alone, and the false "1 of 32"
    // stood after the update).
    {
      const C = await import('../host/canary.js');
      const named = (parts) => probeRev(parts.map(String).join('\n'));
      eq([PROBE_REV === named([C.probeClaude, C.probeNode, C.freshFolder]), PROBE_REV === named([C.probeClaude]), PROBE_REV === named([C.probeClaude, C.freshFolder]), PROBE_REV === named([C.probeClaude, C.probeNode])],
        [true, false, false, false], 'the probe is named by its checks, the Node it runs under and its folder: a change to any of them is a new probe');
    }
    const kept = { '2.1.332': { version: '2.1.332', probe: 'aaa', ok: false } };
    eq([keptCanary(kept, '2.1.332', 'aaa')?.ok, keptCanary(kept, '2.1.332', 'bbb'), keptCanary({ '2.1.332': { version: '2.1.332', ok: false } }, '2.1.332', 'aaa'), keptCanary(kept, '2.1.333', 'aaa')],
      [false, null, null, null], 'a kept result is this probe\'s answer about this version only: another probe\'s, one kept before results named theirs, or another version\'s is run again');
    const stateFile = `${FIX}/canary-state.json`;
    const keptRev = () => { try { return Object.values(JSON.parse(readFileSync(stateFile, 'utf8')))[0]?.probe ?? null; } catch { return null; } };
    const standinRev = () => probeRev(readFileSync(`${FIX}/canary-standin.mjs`, 'utf8'));
    eq(keptRev(), standinRev(), 'the fixture: the kept result names the stand-in probe that made it');
    // An older file: the same record with no probe named.
    const old = JSON.parse(readFileSync(stateFile, 'utf8'));
    for (const v of Object.keys(old)) delete old[v].probe;
    writeFileSync(stateFile, JSON.stringify(old));
    writeFileSync(mode, 'differ');
    h = startHost('host-test-canary', canaryEnv);
    assert(await until(async () => (keptRev() === standinRev() ? true : null), 20000), 'a result kept before results named their probe is run again, and kept with its probe');
    eq([runCount(), (await until(async () => { const c = await hostCanary(); return c?.differed?.length ? c : null; }, 10000))?.ok], [4, false], 'once, and what it found now is on the floor in place of the old record\'s');
    h.kill('SIGTERM');
    await new Promise((res) => h.once('exit', res));
    // The probe changed (one line added to the stand-in): run again on the same version.
    const before = keptRev();
    writeFileSync(`${FIX}/canary-standin.mjs`, `${readFileSync(`${FIX}/canary-standin.mjs`, 'utf8')}// a check added\n`);
    h = startHost('host-test-canary', canaryEnv);
    assert(await until(async () => (keptRev() === standinRev() && keptRev() !== before ? true : null), 20000), 'a changed probe runs again on a version the old one had checked');
    eq(runCount(), 5, 'once');
    h.kill('SIGTERM');
    await new Promise((res) => h.once('exit', res));
    h = startHost('host-test-canary', canaryEnv);
    assert(await until(async () => ((await hostCanary())?.differed?.length ? true : null), 20000), 'the fixture: the host is back with that record');
    await sleep(1500);
    eq(runCount(), 5, 'and the same probe on the same version is not run again');
    h.kill('SIGTERM');
    await new Promise((res) => h.once('exit', res));
    // 0.19.8 P19: a probe whose folder was not ready (a quit's Claude Code
    // still holding it on Windows) says nothing about Claude Code. Not kept,
    // not tried again by that host, and run at the next start.
    rmSync(stateFile, { force: true });
    writeFileSync(mode, 'unkept');
    h = startHost('host-test-canary', { ...canaryEnv, ORCH_HOST_HEARTBEAT_MS: '1500' });
    assert(await until(() => (runCount() === 6 ? true : null), 20000), 'the fixture: the probe ran and its folder was not ready');
    await sleep(4000);
    eq([runCount(), existsSync(stateFile) ? Object.keys(JSON.parse(readFileSync(stateFile, 'utf8'))).length : 0, (await hostCanary())?.error ?? null], [6, 0, null],
      'a probe whose folder was not ready is not kept, not on the floor as "could not be checked", and not run again at each heartbeat');
    h.kill('SIGTERM');
    await new Promise((res) => h.once('exit', res));
    writeFileSync(mode, 'differ');
    h = startHost('host-test-canary', canaryEnv);
    assert(await until(async () => ((await hostCanary())?.differed?.length ? true : null), 20000), 'and the next start runs it and keeps what it found');
    eq(runCount(), 7, 'once');
    h.kill('SIGTERM');
    await sleep(300);
    if (h.exitCode === null && h.signalCode === null) await new Promise((res) => h.once('exit', res));
    // 0.19.11: a check that differs once and not again (a very busy
    // computer, backlog 2026-12-13) is not said: kept as passing.
    {
      const flakyFile = `${FIX}/canary-state-flaky.json`;
      writeFileSync(mode, 'flaky');
      const againBefore = againCount(), runsBefore = runCount();
      const saidLines = async () => ((await turns('canary-1')).rows ?? []).filter((r) => r.tool_name === 'host' && /answered|could not be checked/.test(r.text ?? '')).length;
      const saidBefore = await saidLines();
      h = startHost('host-test-canary', { ...canaryEnv, ORCH_CANARY_FILE: flakyFile });
      const cf = await until(async () => { const c = await hostCanary(); return c?.ok === true ? c : null; }, 20000);
      await sleep(1500);
      eq([cf?.ok, cf?.differed ?? null, runCount() - runsBefore, againCount() - againBefore], [true, [], 1, 1], 'a check that differs once and passes when the probe is run again is kept as passing');
      eq((await saidLines()) - saidBefore, 0, 'and nothing is said on the desk');
      h.kill('SIGTERM');
      await new Promise((res) => h.once('exit', res));
      writeFileSync(mode, 'differ');
    }
    // The folder itself (C.freshFolder), with rm and mkdir standing in.
    const { freshFolder } = await import('../host/canary.js');
    const busy = (n, code = 'EPERM') => { let calls = 0; return { rm: () => { calls++; if (calls <= n) throw Object.assign(new Error(`${code}: operation not permitted, rmdir 'work'`), { code }); }, mkdir: () => {}, calls: () => calls }; };
    const twice = busy(2);
    const ok = await freshFolder('w', { ...twice, budgetMs: 3000, stepMs: 20 }).then(() => true, (e) => e.message);
    eq([ok, twice.calls()], [true, 3], 'a folder held for a moment is tried again until it is free');
    const held = busy(1e9);
    const e1 = await freshFolder('w', { ...held, budgetMs: 200, stepMs: 20 }).then(() => null, (e) => e);
    eq([e1?.unkept, /could not be made ready \(EPERM/.test(e1?.message ?? '')], [true, true], 'one still held after the wait is an error the host does not keep, naming what was seen');
    const other = busy(1e9, 'EROFS');
    const e2 = await freshFolder('w', { ...other, budgetMs: 3000, stepMs: 20 }).then(() => null, (e) => e);
    eq([e2?.unkept, other.calls()], [true, 1], 'and any other error is not waited on');
    if (process.platform === 'win32') {
      // Measured on Windows 11: a folder that is a live process's working
      // directory cannot be removed (EPERM) until the process ends.
      const wdir = `${FIX}/canary-held/work`;
      mkdirSync(wdir, { recursive: true });
      const holder = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 800)'], { cwd: wdir, stdio: 'ignore', windowsHide: true });
      await sleep(300);
      const real = await freshFolder(wdir, { budgetMs: 5000 }).then(() => existsSync(wdir), (e) => e.message);
      holder.kill();
      eq(real, true, 'on Windows, a folder a dying process still has as its working directory is ready once it has gone');
    }
    // 0.19.11: hosts that share a probe folder (the app's guest hosts all
    // keep theirs in guest-hosts/) probe one at a time. A second probe's
    // freshFolder emptied the first's working folder under its Claude Code
    // (C.takeProbeLock). The second host here has no desks, so nothing but
    // the probe is shared.
    writeFileSync(mode, 'slow');
    writeFileSync(cver, '2.1.331-two');
    const rootB = `${FIX}/canary-root-b`;
    mkdirSync(rootB, { recursive: true });
    const canaryOf = async (id) => (await floor()).hosts?.find((x) => x.host_id === id)?.canary ?? null;
    const twoBefore = runCount();
    h = startHost('host-test-canary', { ...canaryEnv, ORCH_HOST_HEARTBEAT_MS: '1500' });
    assert(await until(() => (runCount() === twoBefore + 1 ? true : null), 20000), 'the fixture: the first host is probing');
    const hB = startHost('host-test-canary-b', { ...canaryEnv, ORCH_HOST_ROOTS: rootB, ORCH_HOST_HEARTBEAT_MS: '1500' });
    const twoSeen = await until(async () => {
      const [a, b] = [await canaryOf('host-test-canary'), await canaryOf('host-test-canary-b')];
      return a?.version === '2.1.331-two' && b?.version === '2.1.331-two' ? [a, b] : null;
    }, 25000);
    await sleep(3000);
    eq([runCount() - twoBefore, twoSeen?.[0]?.at === twoSeen?.[1]?.at, existsSync(`${FIX}/canary-state.json.lock`)], [1, true, false],
      'a second host on the same probe folder does not probe while the first does, and reads the first one\'s result');
    // The held-back host says what the other found as its own probe would
    // have: its board row alone comes with its heartbeat either way.
    assert(/Claude Code 2\.1\.331-two checked with the floor's protocol probe/.test(hB.log), 'and says it, as its own probe would have', hB.log.slice(-600));
    // 0.19.11 (costmo): a version that speaks what the floor reads is said
    // in the log, not on the desks' chat (the differed one above is).
    eq([/checked with the floor's protocol probe: it speaks what the floor reads/.test(h.log), ((await turns('canary-1')).rows ?? []).filter((r) => r.tool_name === 'host' && /speaks what the floor reads/.test(r.text ?? '')).length], [true, 0],
      'a probe that found nothing different is said in the host\'s log and not on the desk');
    hB.kill('SIGTERM');
    h.kill('SIGTERM');
    await Promise.all([hB, h].map((p) => new Promise((res) => (p.exitCode !== null ? res() : p.once('exit', res)))));
    const { takeProbeLock, releaseProbeLock, LOCK_STALE_MS } = await import('../host/canary.js');
    const lockAt = `${FIX}/canary-units.lock`;
    rmSync(lockAt, { force: true });
    const t0 = Date.now();
    const lockA = takeProbeLock(lockAt, { pid: 101, now: t0, alive: () => true });
    const lockB = takeProbeLock(lockAt, { pid: 202, now: t0 + 1000, alive: () => true });
    const afterDeath = takeProbeLock(lockAt, { pid: 202, now: t0 + 2000, alive: (p) => p !== 101 });
    releaseProbeLock(lockAt, { pid: 101 });
    const keptByOther = existsSync(lockAt);
    const lockStale = takeProbeLock(lockAt, { pid: 303, now: t0 + LOCK_STALE_MS + 5000, alive: () => true });
    releaseProbeLock(lockAt, { pid: 303 });
    eq([lockA.ok, lockB.ok, lockB.by, afterDeath.ok, keptByOther, lockStale.ok, existsSync(lockAt)], [true, false, 101, true, true, true, false],
      'a probe lock is held while its process lives, taken over once it has gone or gone stale, and released only by its own process');
    writeFileSync(lockAt, '');
    const halfWritten = takeProbeLock(lockAt, { pid: 404, alive: () => true });
    rmSync(lockAt, { force: true });
    eq(halfWritten.ok, false, 'and one made but not yet written is held');
    // 0.19.12 (QA, PR #105 H3): two hosts at one dead lock. `alive` is asked
    // between a host's reading of the lock and its taking it, so the second
    // host's whole take is run there, and again with the second one stopped
    // halfway through its own.
    const dead = JSON.stringify({ pid: 101, at: t0 });
    writeFileSync(lockAt, dead);
    let first = null;
    const second = takeProbeLock(lockAt, { pid: 303, now: t0 + 1000, alive: (p) => { if (p === 101 && !first) first = takeProbeLock(lockAt, { pid: 202, now: t0 + 1000, alive: (q) => q !== 101 }); return p !== 101; } });
    eq([first?.ok, second.ok, second.by, JSON.parse(readFileSync(lockAt, 'utf8')).pid, existsSync(`${lockAt}.taking`)], [true, false, 202, 202, false],
      'of two hosts that both read one dead lock, one takes it over and the other is told whose it is');
    writeFileSync(lockAt, dead);
    writeFileSync(`${lockAt}.taking`, JSON.stringify({ pid: 202, at: t0 }));
    const during = takeProbeLock(lockAt, { pid: 303, now: t0 + 1000, alive: (p) => p !== 101 });
    eq([during.ok, readFileSync(lockAt, 'utf8') === dead, existsSync(`${lockAt}.taking`)], [false, true, true], 'one being taken over by another host is left to it');
    utimesSync(`${lockAt}.taking`, new Date(Date.now() - 60_000), new Date(Date.now() - 60_000));
    const later = [1, 2].map(() => takeProbeLock(lockAt, { pid: 303, now: t0 + 1000, alive: (p) => p !== 101 }).ok);
    eq([later.at(-1), JSON.parse(readFileSync(lockAt, 'utf8')).pid, existsSync(`${lockAt}.taking`)], [true, 303, false], 'and a take-over its host was killed in does not hold the lock for good');
    rmSync(lockAt, { force: true });
  }

  /* ── the protocol probe's held-message row, red (0.17.6, QA's 0.17.3
   * carry-over): host/canary.js waits TAKEN_TIMEOUT_MS after the answer for
   * a message written while a permission stood, and a Claude Code that never
   * takes it is the row read red. That path had only been read from the code.
   * PROBE_STANDIN_SRC is a Claude Code that answers every one of the probe's
   * checks as 2.1.330 was measured to, quickly, and in "never" mode leaves the
   * held message queued for ever. The real probeClaude runs against it twice,
   * the host's receipt limit at 3 s (ORCH_TAKEN_TIMEOUT_MS): in "take" mode
   * from a process of its own, the control (every row green, so a red below
   * is the held row and not the stand-in); in "never" mode by a host's own
   * canary check, so the row is read the way the floor's banner reads it. */
  console.log('\n  the protocol probe\'s held-message row, when the message is never taken');
  {
    const pdir = `${FIX}/probe-rig`;
    mkdirSync(`${pdir}/host`, { recursive: true });
    mkdirSync(`${pdir}/empty`, { recursive: true });
    for (const mode of ['take', 'never']) {
      writeFileSync(`${pdir}/claude-${mode}.cjs`, PROBE_STANDIN_SRC.replace('__MODE__', mode));
      writeFileSync(`${pdir}/claude-${mode}`, `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(`${pdir}/claude-${mode}.cjs`)} "$@"\n`);
      chmodSync(`${pdir}/claude-${mode}`, 0o755);
    }
    writeFileSync(`${pdir}/control.mjs`, `
import { probeClaude } from ${JSON.stringify(resolve('host/canary.js'))};
const r = await probeClaude({ claude: process.argv[2], model: 'haiku', dir: process.argv[3] });
process.stdout.write(JSON.stringify(r));
`);
    const control = new Promise((res) => {
      const c = spawn(process.execPath, [`${pdir}/control.mjs`, `${pdir}/claude-take`, `${pdir}/ctl`], { env: { ...process.env, HOME, ORCH_TAKEN_TIMEOUT_MS: '3000' }, stdio: ['ignore', 'pipe', 'pipe'] });
      let o = '';
      let e = '';
      c.stdout.on('data', (d) => { o += d; });
      c.stderr.on('data', (d) => { e += d; });
      c.on('exit', () => { try { res(JSON.parse(o)); } catch { res({ error: e.slice(-400) || o.slice(-400) }); } });
    });
    const h = startHost('host-test-probe', {
      ORCH_HOST_ROOTS: `${pdir}/empty`, ORCH_HOST_CLAUDE: `${pdir}/claude-never`, ORCH_CANARY: 'on',
      ORCH_CANARY_FILE: `${pdir}/canary-state.json`, ORCH_HOST_CONFIG: `${pdir}/host/host.json`, ORCH_TAKEN_TIMEOUT_MS: '3000',
    });
    try {
      const ctl = await control;
      eq([ctl.total > 20, ctl.fails, (ctl.rows ?? []).filter((x) => !x.ok).map((x) => x.what)], [true, 0, []],
        `the fixture: the stand-in answers every check of the real probe as built when it takes the held message (${ctl.total ?? 0} rows${ctl.error ? `; ${ctl.error}` : ''})`);
      const c = await until(async () => (await floor()).hosts?.find((x) => x.host_id === 'host-test-probe')?.canary ?? null, 90000);
      const held = /a message held by a permission is taken once the permission is answered/;
      eq([c?.ok, (c?.differed ?? []).map((x) => held.test(x.what))], [false, [true]],
        'a Claude Code that never takes a message held by a permission reads red on that row alone, and the host reports it as a check that differed', JSON.stringify(c));
      const waited = Number(/\((\d+) ms after it was written\)/.exec(c?.differed?.[0]?.what ?? '')?.[1]);
      assert(waited >= 6000 + 3000 && waited < 6000 + 3000 + 2500, `after waiting the host's own receipt limit past the answer, and no longer (${waited} ms after it was written: 6 s held, then 3 s)`);
      const said = /answered 1 of the floor's \d+ protocol checks differently/.test(h.log);
      assert(said, 'and the host says it in the floor\'s words');
    } finally {
      h.kill('SIGTERM');
      await new Promise((res) => h.once('exit', res));
    }
  }

  /* ── Claude Code missing from where the host looks (task 341 C2h) ───────────
   * Measured with a real host and ORCH_HOST_CLAUDE pointing nowhere: the shell
   * said "no such file or directory" (exit 127), and the desk said "The next
   * message starts it again", which it never would. Said as what it is.
   * Under each shell a Mac has: zsh's `exec` of a missing path exits 127,
   * bash 3.2's and /bin/sh's 126 (0.19.10 K4), and the row ran only under
   * the SHELL of whoever ran the suite, so it went red under bash alone. */
  console.log('\n  Claude Code missing from where the host looks');
  for (const [n, shell] of [[1, '/bin/zsh'], [2, '/bin/bash']]) {
    const root = `${FIX}/missing-root-${n}`;
    const agent = `missing-${n}`;
    mkdirSync(`${root}/m${n}`, { recursive: true });
    writeFileSync(`${root}/m${n}/.mcp.json`, JSON.stringify({ mcpServers: { orchestratinator: { type: 'http', url: `${HOST}/mcp`, headers: { 'X-Channel': CH, 'X-Agent': agent, 'X-Orchestratinator-Key': KEY } } } }));
    const h = startHost(`host-test-missing-${n}`, { ORCH_HOST_ROOTS: root, ORCH_HOST_CLAUDE: `${FIX}/no-such-claude`, SHELL: shell });
    assert(await until(async () => (deskOf(await floor(), agent)?.hosted?.live ? true : null), 20000), `the fixture: the desk is live on its host (${shell})`);
    eq((await chat(agent, 'anyone there?')).status, 200, `the fixture: the message is taken by the board (${shell})`);
    const said = await until(async () => (((await turns(agent)).rows ?? []).find((r) => r.role === 'error' && /Claude Code/.test(r.text ?? '')) ?? null), 20000);
    assert(!!said && /could not be started on this machine/.test(said.text) && /is not installed, or not where the host looks for it/.test(said.text) && !/its folder/.test(said.text) && !/next message starts it again/.test(said.text), `a Claude Code that is not there is said as that, never as "the next message starts it again" (${shell})`, said?.text);
    h.kill('SIGTERM');
    await sleep(300);
  }

  /* ── The desk's folder gone, Claude Code where it always was (OR-241) ─────
   * desktop-dev moved a desk's folder away in the packaged app and sent a
   * message: "could not be started on this machine: spawn /bin/zsh ENOENT.
   * Claude Code (`claude`) is not installed…". Node reports a start in a
   * folder that is not there as ENOENT naming the program. Said as what was
   * seen: the folder, and that it is not there. */
  console.log('\n  a desk whose folder has gone');
  {
    const root = `${FIX}/gone-root`;
    mkdirSync(`${root}/g1`, { recursive: true });
    const was = realpathSync(`${root}/g1`);
    // Bound in local scope, as the app binds: the binding is in Claude Code's
    // own settings file, so it does not go with the folder. (Bound by a
    // .mcp.json in the folder, the host finds the binding gone first and lets
    // the desk go, which was never the fault.)
    const cfgFile = `${HOME}/.claude.json`;
    const cfg = (() => { try { return JSON.parse(readFileSync(cfgFile, 'utf8')); } catch { return {}; } })();
    cfg.projects = { ...(cfg.projects ?? {}), [was]: { mcpServers: { orchestratinator: { type: 'http', url: `${HOST}/mcp`, headers: { 'X-Channel': CH, 'X-Agent': 'gone-1', 'X-Orchestratinator-Key': KEY } } }, hasTrustDialogAccepted: true } };
    writeFileSync(cfgFile, JSON.stringify(cfg, null, 2));
    const h = startHost('host-test-gone', { ORCH_HOST_ROOTS: root });
    assert(await until(async () => (deskOf(await floor(), 'gone-1')?.hosted?.live ? true : null), 20000), 'the fixture: the desk is live on its host');
    renameSync(`${root}/g1`, `${root}/moved-away`);
    eq((await chat('gone-1', 'anyone there?')).status, 200, 'the fixture: the message is taken by the board');
    const said = await until(async () => (((await turns('gone-1')).rows ?? []).find((r) => r.role === 'error') ?? null), 20000);
    eq([said?.text, said?.code], [`the desk's Claude Code could not be started: its folder, ${was}, is not there`, 'agent_missing'],
      'a start in a folder that is not there says the folder and that it is not there: one sentence, and nothing about Claude Code being installed');
    assert(!/not installed|reinstall|installer|next message/.test(said?.text ?? ''), 'no cause guessed and no remedy handed over', said?.text);
    h.kill('SIGTERM');
    await sleep(300);
    { const c = JSON.parse(readFileSync(cfgFile, 'utf8')); delete c.projects[was]; writeFileSync(cfgFile, JSON.stringify(c, null, 2)); }
  }

  /* ── send_file reads only what its desk may send (0.19.8, G5)
   * Three faults QA left on PR #67, all open to an agent on this computer
   * only: a refused path said whether it existed, any desk could send on any
   * attachment on the host, and the path checked was not the path read. */
  console.log('\n  an agent sends only its own folder\'s files and the attachments it was sent');
  {
    // In this process, against a board of a few lines that keeps what it is sent.
    const box = realpathSync(FIX) + '/send-unit';
    const mine = `${box}/mine`, away = `${box}/away`, ups = `${box}/ups`;
    for (const d of [`${mine}/sub`, away, ups]) mkdirSync(d, { recursive: true });
    writeFileSync(`${mine}/ok.txt`, 'MINE');
    writeFileSync(`${mine}/swapped.txt`, 'CHECKED');
    writeFileSync(`${away}/there.txt`, 'NOT YOURS');
    // A link to a file needs a privilege on Windows that a person's account
    // has only with Developer Mode on (EPERM otherwise, core-windows' PC):
    // those rows run where links can be made, and junctions, which need none,
    // are below for Windows.
    let fileLinks = true;
    try { symlinkSync(`${away}/there.txt`, `${mine}/to-there`); } catch (err) { if (process.platform !== 'win32' || err.code !== 'EPERM') throw err; fileLinks = false; }
    if (fileLinks) {
      symlinkSync(`${away}/not-there.txt`, `${mine}/to-nothing`);
      symlinkSync('../../away/not-there.txt', `${mine}/sub/up-to-nothing`);
      symlinkSync(`${mine}/ok.txt`, `${mine}/to-mine`);
      symlinkSync('../gone.txt', `${mine}/sub/to-gone`);
      symlinkSync(`${mine}/ring-b`, `${mine}/ring-a`);
      symlinkSync(`${mine}/ring-a`, `${mine}/ring-b`);
    }
    const took = [];
    const board = http.createServer(async (req, res) => {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      if (req.url.startsWith('/api/host/upload')) { res.writeHead(200, { 'content-length': '8' }); res.end('ATTACHED'); return; }
      if (req.url.startsWith('/api/host/file?')) took.push(Buffer.concat(chunks).toString());
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{}');
    });
    await new Promise((r) => board.listen(0, '127.0.0.1', r));
    const url = `http://127.0.0.1:${board.address().port}`;
    const was = process.env.ORCH_HOST_UPLOADS;
    process.env.ORCH_HOST_UPLOADS = ups;
    const send = (path, desk = {}) => sendFile({ url, token: KEY, hostId: 'h', transfer: 't', path, cwd: mine, ...desk });
    // The refusal with the path taken out of it, so two can be set side by side.
    const why = async (path, desk) => (await send(path, desk)).error?.replace(path, '<path>') ?? 'SENT';
    const OUT = `<path> is outside your folder (${mine}), so it was not sent; send_file sends a file from your folder or from your attachments`;
    try {
      if (fileLinks) eq([(await send('ok.txt')).ok, (await send('to-mine')).name, took.splice(0)], [true, 'to-mine', ['MINE', 'MINE']], 'a file in the desk\'s folder is sent, and so is a link to one, under the link\'s name');
      else eq([(await send('ok.txt')).ok, took.splice(0)], [true, ['MINE']], 'a file in the desk\'s folder is sent');
      {
        // A board known by two addresses (OR-229), the first with nobody at it, then one that takes the connection and drops it.
        const { askBoard } = await import('../host/identity.js');
        const gone = net.createServer(), rude = net.createServer((c) => c.once('data', () => c.destroy()));
        for (const s of [gone, rude]) await new Promise((r) => s.listen(0, '127.0.0.1', r));
        const [nobody, drops] = [gone, rude].map((s) => `http://127.0.0.1:${s.address().port}`);
        await new Promise((r) => gone.close(r));
        const by = (bases) => send('ok.txt', { ask: (to, init) => askBoard(bases, to, init) });
        const bases = [nobody, url];
        eq([(await by(bases)).ok, took.splice(0), bases], [true, ['MINE'], [url, nobody]], 'a file goes whole to the board\'s next address when nobody is at the first, and that one is asked first from then on');
        eq([!!(await by([drops, url])).error, took.splice(0)], [true, []], 'one the first address may have taken is not sent again');
        rude.close();
      }
      eq([await why(`${away}/there.txt`), await why(`${away}/not-there.txt`)], [OUT, OUT], 'a path outside is refused in the same words whether or not a file is there');
      eq([await why('../away/there.txt'), await why('../away/not-there.txt')], [OUT, OUT], 'and so is one climbing out of the folder');
      if (fileLinks) {
        eq([await why('to-there'), await why('to-nothing'), await why('sub/up-to-nothing')], [OUT, OUT, OUT], 'and a link in the folder pointing out of it, at a file or at nothing');
        eq(await why('ring-a'), OUT, 'a ring of links is refused, not followed for ever');
        eq([await why('gone.txt'), await why('sub/to-gone')], ['<path> does not exist on this computer', '<path> does not exist on this computer'], 'a file missing from the desk\'s own folder is still said to be missing, through a link too');
      } else eq(await why('gone.txt'), '<path> does not exist on this computer', 'a file missing from the desk\'s own folder is still said to be missing');
      {
        // 0.19.9 N6: `~` is home, with no shell between the agent and here.
        // Home is this box for these rows (HOME on POSIX, USERPROFILE on
        // Windows, which is what homedir() reads), so mine is ~/mine.
        const keep = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE };
        process.env.HOME = box; process.env.USERPROFILE = box;
        try {
          eq([(await send('~/mine/ok.txt')).ok, took.splice(0)], [true, ['MINE']], 'a path from ~ to a file in the desk\'s folder is sent');
          eq([await why('~/away/there.txt'), await why('~')], [OUT, OUT], 'and one from ~ out of the folder is refused in the same words, ~ alone too');
          eq(await why('~nobody/ok.txt'), '<path> does not exist on this computer', 'a name that starts with ~ is a name in the folder');
        } finally { for (const [k, v] of Object.entries(keep)) if (v === undefined) delete process.env[k]; else process.env[k] = v; }
      }
      // The check and the read are one file: the path is pointed elsewhere
      // the moment the host has checked it, before a byte is read.
      if (fileLinks) {
        const sending = send('swapped.txt');
        rmSync(`${mine}/swapped.txt`);
        symlinkSync(`${away}/there.txt`, `${mine}/swapped.txt`);
        eq([(await sending).ok, took.splice(0)], [true, ['CHECKED']], 'a path pointed somewhere else after the check sends the file that was checked, not the one it points at now');
      }

      // An attachment is its own desk's to send on, and nobody else's.
      const bob = { cwd: `${box}/bob` };
      mkdirSync(bob.cwd, { recursive: true });
      const A = 'attachaaaa1111';
      const at = await fetchUpload({ url, token: KEY, hostId: 'h', file: { id: A, name: 'shot.png' }, desk: { cwd: mine } });
      eq([(await send(at)).ok, took.splice(0)], [true, ['ATTACHED']], 'an attachment is sent on by the desk it was fetched for');
      const bobOut = OUT.replace(mine, bob.cwd);
      eq([await why(at, bob), await why(`${ups}/${A}/nothing.png`, bob), await why(`${ups}/nosuchid9999/x.png`, bob)], [bobOut, bobOut, bobOut], 'another desk on this computer is refused it, in words that do not say whether it is there');
      eq(await why(at, { seat: 'c/mine-2' }), OUT, 'and so is a second session in the same folder');
      eq(await why(at, { cwd: box }), OUT.replace(mine, box), 'and so is a desk whose folder has the uploads folder inside it');
      eq(await why(`${ups}/${A}/.desks.json`), OUT, 'the record of whose it is is nobody\'s to send');
      if (process.platform === 'win32') {
        // 0.19.8, G5 on Windows (core-windows): a path names a file in more
        // ways there. A junction needs no privilege, a file has an 8.3 name
        // beside its own, and a path's case is the person's.
        symlinkSync(away, `${mine}/j-out`, 'junction');
        eq([await why('j-out/there.txt'), await why('j-out/not-there.txt')], [OUT, OUT], 'Windows: a junction in the folder pointing out of it is out, at a file or at nothing');
        const short = (p) => execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `(New-Object -ComObject Scripting.FileSystemObject).GetFile('${p.replace(/'/g, "''")}').ShortPath`], { encoding: 'utf8', windowsHide: true }).trim();
        const record8 = short(join(ups, A, '.desks.json')).split('\\').pop();
        if (record8 !== '.desks.json') eq(await why(join(ups, A, record8)), OUT, `Windows: nor is the record by its 8.3 name (${record8})`);
        eq([(await send(at.toUpperCase())).ok, took.splice(0)], [true, ['ATTACHED']], 'Windows: an attachment named in another case is still this desk\'s');
        eq([(await send(short(join(mine, 'ok.txt')))).ok, took.splice(0)], [true, ['MINE']], 'Windows: and a file of the folder by its 8.3 path is the folder\'s');
      }
      // Sent to the second desk as well: already here, so it is not fetched
      // again, and it is that desk's too. And two asking at once.
      await fetchUpload({ url, token: KEY, hostId: 'h', file: { id: A, name: 'shot.png' }, desk: bob });
      eq([(await send(at)).ok, (await send(at, bob)).ok], [true, true], 'sent to the other desk too, it is both desks\' to send on');
      const B = 'attachbbbb2222';
      const [b1] = await Promise.all([{ cwd: mine }, bob, { cwd: mine, seat: 'c/mine-2' }].map((desk) => fetchUpload({ url, token: KEY, hostId: 'h', file: { id: B, name: 'all.png' }, desk })));
      eq([(await send(b1)).ok, (await send(b1, bob)).ok, (await send(b1, { seat: 'c/mine-2' })).ok], [true, true, true], 'one file fetched once for three desks at the same moment is all three\'s');
      const C = 'attachcccc3333';
      mkdirSync(`${ups}/${C}`, { recursive: true });
      writeFileSync(`${ups}/${C}/old.png`, 'OLD');
      eq(await why(`${ups}/${C}/old.png`), OUT, 'an attachment with no record, from before there was one, is nobody\'s');
      const t = (Date.now() - 8 * 86400_000) / 1000;
      utimesSync(`${ups}/${A}`, t, t);
      eq([sweepUploads({ dir: ups, days: 7 }), existsSync(`${ups}/${A}`)], [1, false], 'and the record goes with the attachment when it is swept');

      // 0.19.8, task 609 (costmo, "Keep old files sendable"): an uploads
      // folder as 0.19.7 left it, its shape read from a real one on costmo's
      // Mac (513 folders, each a 24-character id holding one file, and
      // Finder's .DS_Store beside them), the folders days old.
      const old = `${box}/ups-old`;
      const ids = ['0028150c783b8a4a1cb4a42a', '00633c0bde0a2eccff871e3e', '02e46a991e5580bf56f5aaba'];
      const names = ['reedminder-whats-new-1.5.0.md', 'Screenshot 2026-12-12 at 4.18.07 AM.png', 'notes.txt'];
      mkdirSync(old, { recursive: true });
      writeFileSync(`${old}/.DS_Store`, 'FINDER');
      const then = Math.floor((Date.now() - 3 * 86400_000) / 1000);
      ids.forEach((id, i) => { mkdirSync(`${old}/${id}`); writeFileSync(`${old}/${id}/${names[i]}`, `OLD${i}`); utimesSync(`${old}/${id}`, then, then); });
      const oldAt = (i) => `${old}/${ids[i]}/${names[i]}`;
      process.env.ORCH_HOST_UPLOADS = old;
      took.splice(0);
      eq(await why(oldAt(0)), OUT, 'the fixture: before the grant, an attachment from 0.19.7 is refused');
      eq([grantOldUploads(old), readFileSync(`${old}/.DS_Store`, 'utf8')], [3, 'FINDER'], 'at the first start with records, each attachment from before is granted, and nothing else there is touched');
      eq([await why(oldAt(0)), await why(oldAt(1), bob), took.splice(0)], ['SENT', 'SENT', ['OLD0', 'OLD1']], 'an attachment from before 0.19.8 is sent on by a desk of this host, the one it went to or another, as before');
      eq(await why(oldAt(2), { seat: 'c/mine-2' }), OUT, 'a second session may not send one on');
      eq(await why(`${old}/${ids[0]}/.desks.json`), OUT, 'the record the grant wrote is nobody\'s to send');
      eq(ids.map((id) => Math.round(statSync(`${old}/${id}`).mtimeMs / 1000)), ids.map(() => then), 'the grant keeps each folder\'s time, so the sweep takes it on the day it would have');
      mkdirSync(`${old}/attachdddd4444`);
      writeFileSync(`${old}/attachdddd4444/late.png`, 'LATE');
      eq([grantOldUploads(old), await why(`${old}/attachdddd4444/late.png`)], [0, OUT], 'a second start grants nothing: an attachment with no record from then on (one whose record could not be written) stays refused');
      const late = await fetchUpload({ url, token: KEY, hostId: 'h', file: { id: 'attacheeee5555', name: 'new.png' }, desk: { cwd: mine } });
      eq([await why(late), await why(late, bob), took.splice(0)], ['SENT', bobOut, ['ATTACHED']], 'one fetched after the grant is its own desk\'s only');
      eq([sweepUploads({ dir: old, days: 2 }), ids.some((id) => existsSync(`${old}/${id}`))], [3, false], 'and the granted ones go on their day');
      const fresh = `${box}/ups-fresh`;
      eq([grantOldUploads(fresh), existsSync(`${fresh}/.desks-recorded`)], [0, true], 'a fresh install has nothing to grant, and is marked all the same');
      process.env.ORCH_HOST_UPLOADS = fresh;
      mkdirSync(`${fresh}/attachffff6666`);
      writeFileSync(`${fresh}/attachffff6666/x.png`, 'X');
      eq(await why(`${fresh}/attachffff6666/x.png`), OUT, 'so an attachment with no record there later is refused');
    } finally {
      if (was === undefined) delete process.env.ORCH_HOST_UPLOADS; else process.env.ORCH_HOST_UPLOADS = was;
      board.close();
    }

    // The host's own wiring: who it says each attachment was for, read
    // through the real board, two desks and a second session in one folder.
    const root = `${FIX}/send-root`;
    const seats = `${FIX}/send-seats`;
    for (const d of [`${root}/sf-a`, `${root}/sf-b`, seats]) mkdirSync(d, { recursive: true });
    for (const a of ['sf-a', 'sf-b']) writeFileSync(`${root}/${a}/.mcp.json`, JSON.stringify({ mcpServers: { orchestratinator: { type: 'http', url: `${HOST}/mcp`, headers: { 'X-Channel': CH, 'X-Agent': a, 'X-Orchestratinator-Key': KEY } } } }));
    writeFileSync(`${seats}/seats.json`, JSON.stringify({ seats: [{ channel: CH, agent: 'sf-a-2', cwd: `${root}/sf-a`, board: HOST }] }));
    const h = startHost('host-test-send', { ORCH_HOST_ROOTS: root, ORCH_HOST_SEATS: seats });
    const sessions = [];
    const tool = async (agent, args) => {
      const mh = { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'x-channel': CH, 'x-agent': agent, 'x-orchestratinator-key': KEY };
      const init = await fetch(`${HOST}/mcp`, { method: 'POST', headers: mh, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'host-test', version: '0' } } }) });
      await init.text();
      mh['mcp-session-id'] = init.headers.get('mcp-session-id');
      sessions.push(mh);
      const t = await (await fetch(`${HOST}/mcp`, { method: 'POST', headers: mh, body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'send_file', arguments: args } }) })).text();
      const line = t.split('\n').find((l) => l.startsWith('data:'));
      return JSON.parse(JSON.parse(line ? line.slice(5) : t).result?.content?.[0]?.text ?? 'null');
    };
    try {
      for (const a of ['sf-a', 'sf-b', 'sf-a-2']) assert(await until(async () => (deskOf(await floor(), a)?.hosted?.live ? true : null), 20000), `the fixture: ${a} is live on a host of its own`);
      eq(existsSync(`${FIX}/uploads/.desks-recorded`), true, 'a host grants the attachments from before 0.19.8 at its start, and marks its uploads folder');
      const given = async (agent, name) => {
        const up = await fetch(`${HOST}/api/floor/upload?name=${name}&type=text%2Fplain`, { method: 'POST', headers: { 'content-type': 'text/plain' }, body: name }).then((r) => r.json());
        const path = `${FIX}/uploads/${up.id}/${name}`;
        eq((await json('/api/floor/chat', { channel: CH, agent, text: `for ${agent}`, files: [up.id] })).status, 200, `the fixture: ${agent} is sent a file`);
        assert(!!(await until(() => stdinRecords().find((r) => r.type === 'user' && (r.text ?? '').includes(path)) ?? null, 30000)), 'the fixture: and it arrives');
        return path;
      };
      const forA = await given('sf-a', 'for-a.txt');
      const forSeat = await given('sf-a-2', 'for-seat.txt');
      const r1 = await tool('sf-b', { to: 'sf-a', path: forA });
      assert(r1?.sent === false && /is outside your folder/.test(r1.error ?? ''), `through the board, one desk is refused the attachment another was sent — ${r1?.error}`);
      const r2 = await tool('sf-a-2', { to: 'sf-b', path: forA });
      assert(r2?.sent === false && /is outside your folder/.test(r2.error ?? ''), `and so is a second session in that desk's folder — ${r2?.error}`);
      const r3 = await tool('sf-a', { to: 'sf-b', path: forA });
      eq([r3?.sent, r3?.name], [true, 'for-a.txt'], 'the desk it was sent to sends it on');
      const r4 = await tool('sf-a-2', { to: 'sf-b', path: forSeat });
      eq([r4?.sent, r4?.name], [true, 'for-seat.txt'], 'and the second session its own');
      // The name a file is saved under is the board's (safeName), and a host
      // writes what it is given: test:floor has the rule alone, this is the
      // other end of it, the name on a host's disk (OR-145).
      const dev = await fetch(`${HOST}/api/floor/upload?name=${encodeURIComponent('con .csv')}&type=text%2Fcsv`, { method: 'POST', headers: { 'content-type': 'text/csv' }, body: 'a,b\n' }).then((r) => r.json());
      eq((await json('/api/floor/chat', { channel: CH, agent: 'sf-b', text: 'a sheet', files: [dev.id] })).status, 200, 'the fixture: a desk is sent a file named "con .csv"');
      const devTyped = await until(() => stdinRecords().find((r) => r.type === 'user' && (r.text ?? '').includes(`/uploads/${dev.id}/`))?.text ?? null, 30000);
      eq([dev.name, devTyped?.split('\n').at(-1), existsSync(`${FIX}/uploads/${dev.id}`) && readdirSync(`${FIX}/uploads/${dev.id}`).filter((n) => !n.startsWith('.'))], ['con_ .csv', `- ${FIX}/uploads/${dev.id}/con_ .csv`, ['con_ .csv']],
        'a file named "con .csv" is staged, written to the host\'s disk and named to Claude Code as "con_ .csv": a space before the extension does not hide a name Windows keeps for a device');
    } finally {
      h.kill('SIGTERM');
      await new Promise((res) => h.once('exit', res));
      for (const mh of sessions) await fetch(`${HOST}/mcp`, { method: 'DELETE', headers: mh }).then((x) => x.text()).catch(() => {});
    }
  }

  /* ── an attachment that takes longer than the board's live window (0.17.6)
   * CLAUDE.md, "A file attached to a message", Info 8: the fetch holds the
   * host's line, and with it the work poll and the heartbeat, so on a slow
   * link the board read the host offline until the file was in. The host now
   * says it is still here while a fetch runs (keptLive, every
   * ORCH_HOST_KEEP_LIVE_MS), and the fetch's limit is a stall, not a total.
   * The board's window is never under 30 s, so the rows read what decides
   * it: the longest the board went without hearing from the host while the
   * file dripped in, against the keep-live interval, and the host's
   * last_seen moving on the board meanwhile. The host reaches the board
   * through a proxy here that drips the file over DRIP_MS. */
  console.log('\n  an attachment that takes longer to arrive than the board waits to hear from a host');
  {
    const DRIP_MS = 4800;
    const KEEP_MS = 600;
    const root = `${FIX}/drip-root`;
    mkdirSync(`${root}/d1`, { recursive: true });
    const contacts = [];
    const drip = { start: 0, end: 0, seen: [] };
    const hostSeen = async () => Date.parse((await floor()).hosts?.find((h) => h.host_id === 'host-test-drip')?.last_seen ?? '') || 0;
    const proxy = http.createServer(async (req, res) => {
      try {
        const chunks = [];
        for await (const c of req) chunks.push(c);
        const u = new URL(req.url, HOST);
        contacts.push({ at: Date.now(), path: u.pathname });
        const r = await fetch(`${HOST}${req.url}`, {
          method: req.method,
          headers: { 'content-type': req.headers['content-type'] ?? 'application/json', 'x-orchestratinator-key': req.headers['x-orchestratinator-key'] ?? '' },
          body: req.method === 'GET' ? undefined : Buffer.concat(chunks),
        });
        const buf = Buffer.from(await r.arrayBuffer());
        if (u.pathname === '/api/host/upload' && r.ok) {
          res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': String(buf.length) });
          const n = 16;
          const per = Math.ceil(buf.length / n);
          // The host has the whole file at the last write (its length is
          // declared), so what the board says is read just before it.
          drip.start = Date.now();
          for (let i = 0; i < n; i++) {
            if (i === 1 || i === n - 1) drip.seen.push(await hostSeen());
            if (i === n - 1) drip.end = Date.now();
            res.write(buf.subarray(i * per, (i + 1) * per));
            if (i < n - 1) await sleep(DRIP_MS / n);
          }
          res.end();
          return;
        }
        res.writeHead(r.status, { 'content-type': r.headers.get('content-type') ?? 'application/json' });
        res.end(buf);
      } catch (err) {
        if (!res.headersSent) res.writeHead(502);
        res.end(String(err.message));
      }
    });
    await new Promise((r) => proxy.listen(0, '127.0.0.1', r));
    const PURL = `http://127.0.0.1:${proxy.address().port}`;
    writeFileSync(`${root}/d1/.mcp.json`, JSON.stringify({ mcpServers: { orchestratinator: { type: 'http', url: `${PURL}/mcp`, headers: { 'X-Channel': CH, 'X-Agent': 'drip-1', 'X-Orchestratinator-Key': KEY } } } }));
    // A stall limit of 2 s, under the drip's 4.8 s: a total would cut it off.
    const h = startHost('host-test-drip', { ORCH_URL: PURL, ORCH_HOST_ROOTS: root, ORCH_HOST_KEEP_LIVE_MS: String(KEEP_MS), ORCH_UPLOAD_FETCH_MS: '2000' });
    try {
      assert(await until(async () => (deskOf(await floor(), 'drip-1')?.hosted?.live ? true : null), 20000), 'the fixture: the desk is live on a host that reaches the board through the proxy');
      const bytes = Buffer.alloc(64 * 1024, 7);
      const up = await fetch(`${HOST}/api/floor/upload?name=slow.bin&type=application%2Foctet-stream`, { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: bytes }).then((r) => r.json());
      eq((await json('/api/floor/chat', { channel: CH, agent: 'drip-1', text: 'the slow one', files: [up.id] })).status, 200, 'the fixture: the board takes a message with a file');
      const slowPath = `${FIX}/uploads/${up.id}/slow.bin`;
      const sent = await until(() => stdinRecords().find((r) => r.type === 'user' && (r.text ?? '').includes(slowPath))?.text ?? null, 30000);
      eq(sent, `the slow one\n\n${ATTACHED_HEADER}\n- ${slowPath}`, `a file that takes ${DRIP_MS / 1000} s to arrive, every chunk inside the 2 s stall limit, is delivered: the limit is a stall, not a total`);
      eq(existsSync(slowPath) && readFileSync(slowPath).equals(bytes), true, 'and it is on the host\'s disk whole');
      await until(() => drip.end, 5000);
      const during = [drip.start, ...contacts.filter((c) => c.at > drip.start && c.at < drip.end).map((c) => c.at), drip.end];
      const gap = Math.max(...during.slice(1).map((t, i) => t - during[i]));
      assert(drip.end > drip.start && gap < 2.5 * KEEP_MS, `while the file came in (${drip.end - drip.start} ms), the board never went longer than ${2.5 * KEEP_MS} ms without hearing from the host (longest ${gap} ms; keep-live every ${KEEP_MS} ms)`);
      const moved = (drip.seen[1] ?? 0) - (drip.seen[0] ?? 0);
      assert(moved >= 2000, `and the board's record of when it last heard from the host moved on during the fetch, by ${moved} ms: the host stays live past the window, however long the file takes`);
    } finally {
      h.kill('SIGTERM');
      await new Promise((res) => h.once('exit', res));
      proxy.close();
    }
  }

  /* ── a file that will not come holds its own desk and no other (0.19.4)
   * On 2026-12-16 one screenshot's fetch hung, and for over four minutes every
   * message to every desk on that Mac waited behind it, until the app was
   * restarted (docs/agents/attachments.md). The proxy here holds the file
   * back until it is told to let go, or for good. */
  console.log('\n  a file that will not come');
  {
    const root = `${FIX}/held-root`;
    for (const d of ['h1', 'h2']) mkdirSync(`${root}/${d}`, { recursive: true });
    let letGo = null;
    let asked = 0;
    const proxy = http.createServer(async (req, res) => {
      try {
        const chunks = [];
        for await (const c of req) chunks.push(c);
        const u = new URL(req.url, HOST);
        if (u.pathname === '/api/host/upload') { asked++; await new Promise((r) => { letGo = r; res.once('close', r); }); if (res.destroyed) return; }
        const r = await fetch(`${HOST}${req.url}`, {
          method: req.method,
          headers: { 'content-type': req.headers['content-type'] ?? 'application/json', 'x-orchestratinator-key': req.headers['x-orchestratinator-key'] ?? '' },
          body: req.method === 'GET' ? undefined : Buffer.concat(chunks),
        });
        const buf = Buffer.from(await r.arrayBuffer());
        res.writeHead(r.status, { 'content-type': r.headers.get('content-type') ?? 'application/json', 'content-length': String(buf.length) });
        res.end(buf);
      } catch (err) {
        if (!res.headersSent) res.writeHead(502);
        res.end(String(err.message));
      }
    });
    await new Promise((r) => proxy.listen(0, '127.0.0.1', r));
    const PURL = `http://127.0.0.1:${proxy.address().port}`;
    for (const d of ['h1', 'h2']) writeFileSync(`${root}/${d}/.mcp.json`, JSON.stringify({ mcpServers: { orchestratinator: { type: 'http', url: `${PURL}/mcp`, headers: { 'X-Channel': CH, 'X-Agent': `held-${d.slice(1)}`, 'X-Orchestratinator-Key': KEY } } } }));
    const env = { ORCH_URL: PURL, ORCH_HOST_ROOTS: root, ORCH_FILES_LINE_MS: '300' };
    const live = (a) => until(async () => (deskOf(await floor(), a)?.hosted?.live ? true : null), 20000);
    const heard = (from, words) => stdinRecords().slice(from).filter((r) => r.type === 'user' && words.some((w) => (r.text ?? '').includes(w))).map((r) => words.find((w) => r.text.includes(w)));
    const upload = (name) => fetch(`${HOST}/api/floor/upload?name=${name}&type=image%2Fpng`, { method: 'POST', headers: { 'content-type': 'image/png' }, body: Buffer.from(name) }).then((r) => r.json());
    const withFile = (text, id) => json('/api/floor/chat', { channel: CH, agent: 'held-1', text, files: [id] });
    let h = startHost('host-test-held', { ...env, ORCH_UPLOAD_FETCH_MS: '60000' });
    try {
      assert(await live('held-1') && await live('held-2'), 'the fixture: two desks live on a host whose file will not come');
      let from = stdinRecords().length;
      const words = ['held: look at this', 'held: and after it', 'held: the other desk'];
      eq((await withFile(words[0], (await upload('held.png')).id)).status, 200, 'the fixture: the board takes a message with a file');
      assert(await until(() => asked === 1 || null, 10000), 'the fixture: the host is fetching it');
      // 0.19.5: the page's clock said "not recorded — send again" at 30 s
      // over this message, which the host had (12444).
      const note = async () => deskOf(await floor(), 'held-1')?.delivery ?? null;
      const held = await until(async () => ((await note())?.waits === 'file' ? note() : null), 5000);
      eq([held?.state, held?.waits, held?.held, held?.text], ['queued', 'file', false, words[0]], 'a message whose file is slow in coming is said to the board as waiting for its file, in its own words, and `held` stays false: a phone in a store reads any `held` as held behind a prompt (0.19.5)');
      await chat('held-1', words[1]);
      await chat('held-2', words[2]);
      assert(await until(() => heard(from, words).includes(words[2]) || null, 15000), 'a message for another desk is delivered while the file is still not in');
      await sleep(700);
      eq(heard(from, words), [words[2]], 'the desk whose file it is has neither its message nor the one typed after it');
      letGo();
      await until(() => heard(from, words).length >= 3 || null, 15000);
      eq(heard(from, words), [words[2], words[0], words[1]], 'and once the file is in, both are delivered, in the order they were typed');
      assert(await until(async () => ((await note()) === null ? true : null), 15000), `and the note goes once the message is in the conversation (0.19.5) — ${JSON.stringify(await note())}`);

      // Files with no words (QA, 0.19.5 review 13209): the note's text is the
      // first file's `<id>/<name>`, which the delivering turn's attachment
      // path contains, so that turn takes it down as words do.
      const alone = await upload('alone.png');
      eq((await json('/api/floor/chat', { channel: CH, agent: 'held-1', text: '', files: [alone.id] })).status, 200, 'the fixture: the board takes a file with no words');
      assert(await until(() => asked === 2 || null, 10000), 'the fixture: the host is fetching it');
      const heldAlone = await until(async () => ((await note())?.waits === 'file' ? note() : null), 5000);
      eq([heldAlone?.state, heldAlone?.waits, heldAlone?.held, heldAlone?.text], ['queued', 'file', false, `${alone.id}/alone.png`], 'a file sent with no words is said as waiting too, named by its id and name (0.19.5)');
      letGo();
      assert(await until(() => stdinRecords().slice(from).some((r) => r.type === 'user' && (r.text ?? '').includes('alone.png')) || null, 15000), 'once it is in, it is delivered as the file\'s path');
      assert(await until(async () => ((await note()) === null ? true : null), 15000), `and its note goes with the turn that delivers it — ${JSON.stringify(await note())}`);

      // Stopped while a file is still not in: nothing of it was typed, so it goes back in line.
      from = stdinRecords().length;
      const again = ['held: over a restart', 'held: and behind that'];
      await withFile(again[0], (await upload('held2.png')).id);
      assert(await until(() => asked === 3 || null, 10000), 'the fixture: a second file is being fetched');
      await chat('held-1', again[1]);
      await sleep(2500);
      h.kill('SIGTERM');
      await new Promise((res) => h.once('exit', res));
      eq(heard(from, again), [], 'a host stopped with a file still not in typed nothing of it');
      h = startHost('host-test-held', { ...env, ORCH_UPLOAD_FETCH_MS: '1500' });
      assert(await until(() => asked === 4 || null, 20000), 'the next run asks for the file again');
      letGo();
      await until(() => heard(from, again).length >= 2 || null, 15000);
      await sleep(500);
      eq(heard(from, again), again, 'and delivers both, once each and in order');

      // For good: its own words say so, and the desk goes on.
      from = stdinRecords().length;
      const never = ['held: this one never comes', 'held: the desk goes on'];
      await withFile(never[0], (await upload('never.png')).id);
      await chat('held-1', never[1]);
      const said = await until(async () => (((await turns('held-1')).rows ?? []).find((r) => r.role === 'error' && /never\.png/.test(r.text ?? '')) ?? null), 15000);
      assert(/nothing was typed$/.test(said?.text ?? ''), `a file that never comes is said on its desk, naming it — ${said?.text}`);
      eq(await note(), null, 'and no note says it is still held for its file (0.19.5)');
      await until(() => heard(from, never).length || null, 15000);
      eq(heard(from, never), [never[1]], 'and the desk\'s next message is delivered without it');
    } finally {
      h.kill('SIGTERM');
      await new Promise((res) => (h.exitCode === null && h.signalCode === null ? h.once('exit', res) : res()));
      proxy.close();
    }
    // The hang itself. With Node's four file workers all held, a write stream
    // never opened and never failed, and the fetch outlived its own limit.
    if (process.platform !== 'win32') {
      const dir = `${FIX}/workers`;
      mkdirSync(dir, { recursive: true });
      const script = `
        import http from 'node:http'; import fs from 'node:fs'; import { execFileSync } from 'node:child_process';
        const { fetchUpload } = await import(${JSON.stringify(new URL('../host/uploads.js', import.meta.url).href)});
        const srv = http.createServer((q, r) => { r.writeHead(200, { 'content-length': 5 }); r.end('hello'); });
        await new Promise((r) => srv.listen(0, '127.0.0.1', r));
        execFileSync('mkfifo', ['${dir}/pipe']);
        for (let i = 0; i < 4; i++) fs.open('${dir}/pipe', 'r', () => {});
        const went = fetchUpload({ url: 'http://127.0.0.1:' + srv.address().port, token: 'k', hostId: 'h', file: { id: '${'a'.repeat(24)}', name: 'shot.png' }, dir: '${dir}' })
          .then((p) => 'in: ' + fs.readFileSync(p, 'utf8'), (e) => 'failed: ' + e.message);
        fs.writeSync(1, await Promise.race([went, new Promise((r) => setTimeout(() => r('still waiting after its limit'), 6000))]));
        process.kill(process.pid, 'SIGKILL');`;
      const out = await new Promise((res) => {
        const c = spawn('node', ['--input-type=module', '-e', script], { env: { ...process.env, ORCH_UPLOAD_FETCH_MS: '2000' }, stdio: ['ignore', 'pipe', 'ignore'] });
        let t = '';
        c.stdout.on('data', (d) => { t += d; });
        c.once('close', () => res(t));
      });
      eq(out, 'in: hello', 'with every file worker of the host held by something else, a file still arrives');
    }
  }

  /* ── the floor keeps hearing while a message is being delivered ─────────────
   * Relaying the conversation and delivering a message used to share one
   * loop, so handling a chat stopped the relay. Delivering a message to a
   * desk with nothing running starts its Claude Code and waits for it to take
   * the message; the stand-in here takes six seconds to read anything. For
   * that whole stretch the floor still has to hear the desk. */
  console.log('\n  hearing the desk while a message is still going in');
  writeFileSync(`${FIX}/start-delay.flag`, '6000');
  host = startHost('host-test-1');
  assert(await until(async () => (deskOf(await floor(), 'free')?.hosted?.live ? true : null), 15000),
    'a host is back and the desk is live again');
  // A host just started joins the desk's transcript where it stands, at its
  // first watch tick (follow(id, 'end')), and a turn written before that
  // tick is behind it for good. So a turn is written first and waited for,
  // and the relay is known to be reading before anything is timed against it.
  const primer = `RELAY-JOINED-${Date.now()}`;
  appendTurn({ type: 'assistant', uuid: `primer-${Date.now()}`, timestamp: new Date().toISOString(), message: { role: 'assistant', content: [{ type: 'text', text: primer }] } });
  let joined = await until(async () => (((await turns('free')).rows ?? []).some((r) => (r.text ?? '').includes(primer)) ? true : null), 3000);
  for (let i = 0; !joined && i < 5; i++) {
    // Written before the join, so never relayed: another, until one is.
    const again = `${primer}-${i}`;
    appendTurn({ type: 'assistant', uuid: `primer-${i}-${Date.now()}`, timestamp: new Date().toISOString(), message: { role: 'assistant', content: [{ type: 'text', text: again }] } });
    joined = await until(async () => (((await turns('free')).rows ?? []).some((r) => (r.text ?? '').includes(again)) ? true : null), 3000);
  }
  assert(joined, 'the fixture: the restarted host is reading the desk\'s transcript before the timed part starts');

  // By id, not by count: the turns route serves a limited window, and once
  // the desk's turns pass it, a count stays the same whatever arrives.
  const turnsBefore = Math.max(0, ...(((await turns('free')).rows ?? []).map((r) => r.id)));
  const marker = `SPOKEN-WHILE-BUSY-${Date.now()}`;
  const queued = await chat('free', 'this one takes a while to go in');
  eq(queued.status, 200, 'the floor accepts the message');
  await until(() => (procsIn(REPO).length ? true : null), 5000);
  appendTurn({ type: 'assistant', uuid: `busy-${Date.now()}`, timestamp: new Date().toISOString(), message: { role: 'assistant', content: [{ type: 'text', text: marker }] } });
  const heard = await until(async () => {
    const rows = (await turns('free')).rows ?? [];
    return rows.some((r) => (r.text ?? '').includes(marker)) ? rows : null;
  }, 4000);
  assert(!!heard, 'a turn written while the message is still going in reaches the floor anyway');
  assert(!received().includes('takes a while to go in'), 'and it got there before the message it was queued behind — the relay is not waiting on the delivery');
  assert((heard ?? []).some((r) => r.id > turnsBefore && (r.text ?? '').includes(marker)), 'the floor gained a turn rather than replaying the transcript');
  // And the subagent file already on disk was joined at its end, not replayed.
  // Named directly: QA's M6 (offsets read from 0) turned this suite red only
  // three sections later (PR #3 review, 2026-09-03).
  const everything = (await json(`/api/floor/turns?channel=${CH}&agent=free&limit=500`).then((r) => r.json())).rows ?? [];
  eq(everything.filter((r) => r.text === 'WebFetch: https://docs.example.test/hooks').length, 1,
    'a subagent file already on disk is not replayed when the host restarts');
  assert(await until(() => (received().includes('takes a while to go in') ? true : null), 20000),
    'and the message itself still lands once Claude Code is ready');
  rmSync(`${FIX}/start-delay.flag`, { force: true });

  /* ── a new Claude Code, and a folder dialog asked for too late ─────────────
   * The stand-in answers --version from version.flag, and the host restarted
   * here reads a version it has not seen at its first heartbeat (host/version.js:
   * report only, never a gate). Started with a folder-dialog TTL nothing can
   * meet, so every request for the dialog reaches this host "too late". */
  console.log('\n  a new Claude Code on the machine');
  host.kill('SIGTERM');
  await until(async () => (deskOf(await floor(), 'free')?.hosted?.live === false ? true : null), 8000);
  {
    const V = await import('../host/version.js');
    eq([V.versionOf('2.1.330 (Claude Code)\n'), V.versionOf('claude v2.2.0-beta.1'), V.versionOf('command not found')], ['2.1.330', '2.2.0-beta.1', null],
      'the version is read out of what `claude --version` prints, and nothing out of anything else');
    eq([V.versionChange(null, '2.1.330'), V.versionChange('2.1.330', '2.1.330'), V.versionChange('2.1.330', null), V.versionChange('2.1.330', '2.1.331')],
      [null, null, null, { from: '2.1.330', to: '2.1.331' }], 'a change is two readings that differ: a first reading, the same one, or none is not one');
    const vf = `${FIX}/version-state.json`;
    V.keepVersion('a', '2.1.330', vf); V.keepVersion('b', '2.1.329', vf);
    eq([V.lastVersion('a', vf), V.lastVersion('b', vf), V.lastVersion('c', vf)], ['2.1.330', '2.1.329', null], 'each host keeps its own reading');
  }
  assert(existsSync(`${HOME}/.orchestratinator/claude-version.json`), 'the fixture: the host has been keeping its reading in its own folder');
  writeFileSync(`${FIX}/version.flag`, '2.1.331');
  const versionMark = await lastId();
  host = startHost('host-test-1', { ORCH_PICK_TTL_MS: '-1' });
  assert(await until(async () => (deskOf(await floor(), 'free')?.hosted?.live ? true : null), 15000), 'the fixture: the host is back, and the desk live');
  // 0.19.11 (costmo): in the host's log, and not on the desks' chat.
  assert(await until(() => (/Claude Code is now 2\.1\.331 on this machine \(it was 2\.1\.330\)/.test(host.log) ? true : null), 8000),
    'a new Claude Code is said in the host\'s log, with the one before it');
  await sleep(1500);
  eq((await newRows(versionMark)).filter((r) => r.tool_name === 'host' && /is now 2\.1\.331/.test(r.text ?? '')).map((r) => r.text), [],
    'and not on the desk');
  // Left at 2.1.331 for the rest of the run: taken away, the next host would
  // read a change back, which the sections after this one do not expect.

  // A request for the folder dialog that reaches the host after the page has
  // given up must not open one: a dialog appearing in front of somebody who
  // stopped waiting is a surprise, and nothing would read its answer.
  const staleCalls = dialogLog().length;
  const staleAt = await pickAt();
  eq((await pickAsk()).status, 200, 'a request for the folder dialog is queued for a host that will get it too late');
  assert(await until(() => (/not opening the folder dialog — it was asked for/.test(host.log) ? true : null), 8000), 'the host says it is not opening one, and why');
  eq([dialogLog().length, await pickAt()], [staleCalls, staleAt], 'and no dialog opened, and nothing was said to the board as if one had');

  /* ── Claude Code signed out on this machine ─────────────────────────────────
   * costmo, 2026-11-19: a desk on a machine where Claude Code is signed out
   * says so, and its Sign in has the host run Claude Code's own sign-in
   * (host/auth.js). The stand-in answers `auth status` and `auth login` from
   * files, and one started signed out answers every message "Not logged in"
   * for as long as it runs, as 2.1.329 does. */
  console.log('\n  Claude Code signed out on this machine');
  host.kill('SIGTERM');
  await until(async () => (deskOf(await floor(), 'free')?.hosted?.live === false ? true : null), 8000);
  host = null;
  writeFileSync(`${FIX}/signed-out.flag`, '');
  rmSync(`${FIX}/auth.log`, { force: true });
  const soAuthLog = () => (existsSync(`${FIX}/auth.log`) ? readFileSync(`${FIX}/auth.log`, 'utf8') : '');
  // Started with USER and LOGNAME empty, as a parent other than launchd may
  // start it: Claude Code finds its sign-in by user, so the host fills them.
  host = startHost('host-test-1', { USER: '', LOGNAME: '' });
  const so = await until(async () => { const d = deskOf(await floor(), 'free'); return d?.hosted?.live && d?.signin ? d : null; }, 15000);
  assert(!!so, 'a host on a machine where Claude Code is signed out says so at registration, and its desk carries Sign in');
  eq([so?.signin?.ok, so?.signin?.host], [true, 'Test Mac'], 'which can be pressed, and names the machine');
  eq(so?.nudge?.code, 'signed_out', 'the bell does not ring a desk that cannot answer');
  eq((await floor()).hosts.find((h) => h.host_id === 'host-test-1')?.signed_out, true, 'and the host is listed signed out');
  assert(new RegExp(`^status --json USER=${userInfo().username}$`, 'm').test(soAuthLog()),
    `Claude Code is asked with USER filled in, which this host was started without — ${JSON.stringify(soAuthLog())}`);
  const soRefused = await chat('free', 'are you there?');
  const soBody = await soRefused.json();
  eq([soRefused.status, soBody.code], [409, 'signed_out'], 'a message is refused before it is queued');
  assert(/signed out on Test Mac.*Sign in/.test(soBody.error ?? ''), `in words that name the machine and the remedy on the desk — ${soBody.error}`);
  assert(!received().includes('are you there?'), 'and nothing is sent to Claude Code');

  // The desk's Claude Code, started on its conversation while signed out.
  const soArgvAt = argvLog().length;
  eq((await json('/api/floor/open', { channel: CH, agent: 'free' })).status, 200, 'the fixture: the desk\'s Claude Code is started on its conversation');
  assert(!!(await heldBy('free', 'floor', SESSION_ID)), 'the fixture: it is running');
  const soDeskTurns = async () => (await turns('free')).rows ?? [];
  const soHostLines = async () => (await soDeskTurns()).filter((r) => r.tool_name === 'host').map((r) => r.text);

  // A sign-in that does not finish: said on the desk, still signed out.
  writeFileSync(`${FIX}/signin-fail.flag`, "Couldn't save your login.");
  const soFailPress = await json('/api/floor/signin', { channel: CH, agent: 'free' });
  eq(soFailPress.status, 200, 'Sign in is taken');
  const soFailRows = await until(async () => { const rows = await soDeskTurns(); return rows.some((r) => r.role === 'error' && /not signed in/.test(r.text ?? '')) ? rows : null; }, 10000);
  assert((soFailRows ?? []).some((r) => r.tool_name === 'host' && /sign-in is open in the browser on Test Mac/.test(r.text ?? '')), 'the desk says the sign-in is open in the browser, and on which machine');
  assert((soFailRows ?? []).some((r) => r.role === 'error' && r.text === "not signed in: it ended with code 1: Couldn't save your login."),
    `one that fails says so in Claude Code's own last words — ${JSON.stringify((soFailRows ?? []).filter((r) => r.role === 'error').map((r) => r.text))}`);
  assert(/^login USER=\S+$/m.test(soAuthLog()), 'it ran Claude Code\'s own sign-in, with USER');
  eq(deskOf(await floor(), 'free')?.signin?.ok, true, 'and the desk still offers Sign in');
  rmSync(`${FIX}/signin-fail.flag`, { force: true });

  // One that does, pressed twice while it is open.
  writeFileSync(`${FIX}/signin-delay.flag`, '1500');
  const soLogins = () => (soAuthLog().match(/^login /gm) ?? []).length;
  const soLoginsBefore = soLogins();
  eq((await json('/api/floor/signin', { channel: CH, agent: 'free' })).status, 200, 'Sign in again');
  await until(() => (soLogins() > soLoginsBefore ? true : null), 5000);
  eq((await json('/api/floor/signin', { channel: CH, agent: 'free' })).status, 200, 'and once more while the first is open');
  // What ends the sign-in is the host's own line: each running Claude Code
  // started again on its conversation, then the registration.
  await until(async () => ((await soHostLines()).some((t) => /started its Claude Code again on the same conversation/.test(t ?? '')) ? true : null), 30000);
  const soSignedIn = await until(async () => { const d = deskOf(await floor(), 'free'); return d?.hosted?.live && !d.signin ? d : null; }, 10000);
  assert(!!soSignedIn, 'once Claude Code is signed in again the desk stops offering Sign in');
  eq(soLogins() - soLoginsBefore, 1, 'a press while a sign-in is open opens no second one');
  const soLines = await soHostLines();
  assert(soLines.some((t) => /already open in the browser on Test Mac/.test(t ?? '')), `and says the first is still open — ${JSON.stringify(soLines.slice(-6))}`);
  assert(soLines.includes('signed in to Claude Code on Test Mac'), 'the desk says it is signed in');
  await until(() => (launches(soArgvAt).filter((l) => l.endsWith(`--resume ${SESSION_ID}`)).length >= 2 ? true : null), 8000);
  eq(launches(soArgvAt).filter((l) => l.endsWith(`--resume ${SESSION_ID}`)).length, 2,
    `the desk's Claude Code, started signed out, was started again on its own conversation, so it reads the new sign-in — ${JSON.stringify(launches(soArgvAt))}`);
  assert(soLines.some((t) => t === 'started its Claude Code again on the same conversation, so it reads the new sign-in'), 'and the desk says why');
  assert(soSignedIn?.nudge?.ok === true, 'the bell rings again');
  eq((await floor()).hosts.find((h) => h.host_id === 'host-test-1')?.signed_out, false, 'the host is listed signed in');
  let soMark = await lastId();
  eq((await chat('free', 'back again')).status, 200, 'a message is taken');
  assert(await until(async () => ((await newRows(soMark)).some((r) => r.text === 'ECHO:back again') ? true : null), 15000), 'and answered: the Claude Code started after the sign-in reads it');
  rmSync(`${FIX}/signin-delay.flag`, { force: true });

  // A Claude Code that records "Not logged in" is believed at once, not at
  // the next heartbeat, even while `auth status` says signed in (a credential
  // that is there and no longer taken); a reply from any desk ends it.
  appendTurn({ type: 'assistant', uuid: `nli-${Date.now()}`, timestamp: new Date().toISOString(), isApiErrorMessage: true,
    message: { role: 'assistant', model: '<synthetic>', content: [{ type: 'text', text: 'Not logged in · Please run /login' }] } });
  const soSaidOut = await until(async () => (deskOf(await floor(), 'free')?.signin ? true : null), 8000);
  assert(!!soSaidOut, 'a Claude Code that records "Not logged in" puts Sign in on the desk within seconds');
  appendTurn({ type: 'assistant', uuid: `reply-${Date.now()}`, timestamp: new Date().toISOString(),
    message: { role: 'assistant', content: [{ type: 'text', text: 'Hello again.' }] } });
  assert(await until(async () => (deskOf(await floor(), 'free')?.signin ? null : true), 8000), 'and a reply takes it away');
  rmSync(`${FIX}/signed-out.flag`, { force: true });

  // F5 (0.14.5 review, measured on a rig): a conversation that ended on
  // "Not logged in", resumed on a machine that is signed in, replays its last
  // turns to the floor, and the replayed error muted every desk on the host
  // until a desk replied, which nothing on the floor could make it do. A
  // turn written before the desk joined is history and mutes nothing; one
  // written now still does (the row above it).
  console.log('\n  an old "Not logged in" in a resumed conversation');
  {
    const OLD_ID = '22222222-3333-4444-5555-666666666666';
    const t0 = Date.now() - 120000;
    writeFileSync(transcriptOf(REPO, OLD_ID), [
      { type: 'user', uuid: 'o1', timestamp: new Date(t0).toISOString(), message: { role: 'user', content: 'an old question' } },
      { type: 'assistant', uuid: 'o2', timestamp: new Date(t0 + 1000).toISOString(), message: { role: 'assistant', content: [{ type: 'text', text: 'an old answer' }] } },
      { type: 'assistant', uuid: 'o3', timestamp: new Date(t0 + 2000).toISOString(), isApiErrorMessage: true, message: { role: 'assistant', model: '<synthetic>', content: [{ type: 'text', text: 'Not logged in · Please run /login' }] } },
    ].map((r) => JSON.stringify(r)).join('\n') + '\n');
    eq((await json('/api/floor/reopen', { channel: CH, agent: 'free', session_id: OLD_ID })).status, 200, 'the fixture: the desk is reopened on a conversation that ended signed out two minutes ago');
    assert(await until(async () => (((await turns('free')).rows ?? []).some((r) => r.session_id === OLD_ID && r.role === 'error' && /Not logged in/.test(r.text ?? '')) ? true : null), 15000),
      'the fixture: its last turns are replayed to the floor, the old error the last of them');
    await sleep(2500);
    const f5 = await floor();
    eq([f5.hosts.find((h) => h.host_id === 'host-test-1')?.signed_out, !!deskOf(f5, 'free')?.signin, deskOf(f5, 'free')?.nudge?.ok], [false, false, true],
      'history mutes nothing: the host is not listed signed out, the desk offers no Sign in, the bell rings');
    // QA, 0.17.6 M2: and the replayed error does not stand on the desk
    // either (Bring back on a conversation that ended on an API error went
    // red on Needs you at once). The host marks it `replay`.
    eq([deskOf(f5, 'free')?.session?.awaiting_kind ?? null, f5.queue.some((q) => q.agent === 'free' && q.code), (f5.needs ?? []).some((n) => n.agent === 'free' && n.type === 'error')], [null, false, false],
      'nor does the replayed error stand on the desk: no error state, no queue entry, no Needs you row');
    assert(!!(await backHome()), 'the fixture: back on the conversation the sections below expect');
  }

  // 0.19.5 (costmo's desk, 2026-12-16): Claude Code was signed in another way
  // 15 s after Sign in was pressed, and the floor's own sign-in waited on the
  // browser for the rest of 15 minutes, then said "not signed in" on the
  // desk. Its caller ends it now, and that is not a failure.
  console.log('\n  a sign-in its caller ends');
  {
    const A = await import('../host/auth.js');
    writeFileSync(`${FIX}/signed-out.flag`, '');
    writeFileSync(`${FIX}/signin-delay.flag`, '60000');
    const stop = new AbortController();
    const t0 = Date.now();
    // Always the stand-in: in this process the default is the real claude, whose login opens a browser.
    const going = A.signIn({ signal: stop.signal, claude: `${FIX}/claude` });
    await sleep(800);
    stop.abort();
    const r = await Promise.race([going, sleep(5000).then(() => 'still waiting')]);
    eq(r, { ok: false, ended: true }, 'a sign-in ended by its caller says `ended`, with no error words, and ends at once');
    assert(Date.now() - t0 < 5000, `and the sign-in it started is gone: it did not wait out its ${60} s (${Date.now() - t0} ms)`);
    eq(await A.signIn({ timeoutMs: 400, claude: `${FIX}/claude` }), { ok: false, error: 'nobody finished it in the browser within 0 minutes' }, 'one nobody ended still times out in its own words');
    rmSync(`${FIX}/signin-delay.flag`, { force: true });
    rmSync(`${FIX}/signed-out.flag`, { force: true });
  }

  console.log('\n  the host reads the sign-in a desk\'s Claude Code would have');
  {
    const A = await import('../host/auth.js');
    const W = await import('../host/claude.js');
    const zd = `${FIX}/zdotdir`;
    mkdirSync(zd, { recursive: true });
    writeFileSync(`${zd}/.zshenv`, 'export TEST_ZSHENV_SIGNIN=1\n');
    writeFileSync(`${FIX}/signed-out.flag`, '');
    const base = { ...process.env };
    delete base.TEST_ZSHENV_SIGNIN;
    const withKey = { ...base, ZDOTDIR: zd };          // the key is in .zshenv
    const noKey = { ...base, ZDOTDIR: `${FIX}/zdotdir-none` };   // nowhere
    // What a desk's Claude Code reads: it is started through the person's
    // shell, `<shell> -c 'exec "$0" "$@"' claude …` (host/agent.js).
    const deskReads = (env) => {
      let out = '';
      try { out = execFileSync('/bin/zsh', ['-c', 'exec "$0" "$@"', `${FIX}/claude`, 'auth', 'status', '--json'], { env, encoding: 'utf8' }); }
      catch (e) { out = String(e.stdout ?? ''); }
      return A.readSignedIn(out);
    };
    eq([deskReads(withKey), deskReads(noKey)], [true, false], 'the fixture: a desk\'s Claude Code reads signed in with the key in .zshenv, and signed out with no key anywhere');
    eq(typeof A.signedIn, 'function', 'the fixture: the host has a sign-in reading');
    eq([await A.signedIn({ claude: `${FIX}/claude`, shell: '/bin/zsh', env: withKey }), await A.signedIn({ claude: `${FIX}/claude`, shell: '/bin/zsh', env: noKey })],
      [deskReads(withKey), deskReads(noKey)], 'the host reads what a desk reads: signed in for a key in .zshenv, signed out for none');
    eq(await A.signedIn({ claude: `${FIX}/claude`, shell: null, env: withKey }), false,
      'the control: asked with no shell around it, the same machine reads signed out');
    eq(A.statusCommand?.({ claude: '/x/claude', shell: null }), { cmd: '/x/claude', args: ['auth', 'status', '--json'], opts: { windowsHide: true } }, 'with no shell (Windows), the command runs as it is');
    eq(A.statusCommand?.({ claude: "/it's/claude", shell: '/bin/zsh' }), { cmd: '/bin/zsh', args: ['-c', `exec '/it'\\''s/claude' 'auth' 'status' '--json'`] }, 'with one, it is one line for that shell, quoted');
    eq([A.readSignedIn('Welcome back!\n{\n  "loggedIn": true\n}\n'), A.readSignedIn('welcome {to} my shell\n{\n  "loggedIn": true\n}\n'), A.readSignedIn('{"loggedIn": false}'), A.readSignedIn('no json here'), A.readSignedIn('')], [true, true, false, null, null],
      'a profile that prints a line of its own does not hide the answer');
    // A `claude` that never answers and ignores SIGTERM (QA, 0.14.5 review
    // 3800: the limit did not bound the wait): the reading comes back as
    // "could not say", at the limit, not when the child lets go.
    writeFileSync(`${FIX}/claude-hang`, '#!/bin/sh\ntrap "" TERM\nsleep 30 &\nsleep 30\n');
    chmodSync(`${FIX}/claude-hang`, 0o755);
    const hangAt = Date.now();
    const hung = await A.signedIn({ claude: `${FIX}/claude-hang`, shell: '/bin/zsh', env: noKey, timeoutMs: 300 });
    const hangMs = Date.now() - hangAt;
    eq(hung, null, 'a Claude Code that never answers is "could not say"');
    assert(hangMs < 2000, `within its limit, not when its children let go of the pipe (${hangMs} ms for a 300 ms limit)`);
    // QA's two edges (0.14.5 review 3819): a profile line with a brace of its
    // own, and a profile that leaves a process holding the pipe.
    const zb = `${FIX}/zdotdir-brace`; mkdirSync(zb, { recursive: true });
    writeFileSync(`${zb}/.zshenv`, 'echo "welcome {to} my shell"\nexport TEST_ZSHENV_SIGNIN=1\n');
    const zg = `${FIX}/zdotdir-bg`; mkdirSync(zg, { recursive: true });
    writeFileSync(`${zg}/.zshenv`, 'sleep 12 &\nexport TEST_ZSHENV_SIGNIN=1\n');
    eq(await A.signedIn({ claude: `${FIX}/claude`, shell: '/bin/zsh', env: { ...base, ZDOTDIR: zb } }), true, 'a profile whose own line holds a brace does not hide the answer');
    const bgAt = Date.now();
    const bgRead = await A.signedIn({ claude: `${FIX}/claude`, shell: '/bin/zsh', env: { ...base, ZDOTDIR: zg } });
    const bgMs = Date.now() - bgAt;
    eq(bgRead, true, 'a profile that leaves a process behind still reads');
    assert(bgMs < 2000, `when Claude Code is done, not when that process lets go of the pipe (${bgMs} ms against a 5 s limit)`);
    const real = (p) => ['/bin/zsh', '/bin/bash', '/bin/sh'].includes(p);
    eq([W.shellFor({ told: '/bin/bash', env: { SHELL: '/bin/zsh' }, account: () => '/bin/sh', exists: real }),
      W.shellFor({ told: '', env: { SHELL: '/bin/zsh' }, account: () => '/bin/sh', exists: real }),
      W.shellFor({ told: '', env: {}, account: () => '/bin/bash', exists: real }),
      W.shellFor({ told: 'zsh', env: { SHELL: '/opt/gone/fish' }, account: () => { throw new Error('no passwd'); }, exists: real })],
      ['/bin/bash', '/bin/zsh', '/bin/bash', '/bin/sh'], 'the shell is the one named, else SHELL, else the account\'s, else /bin/sh; a relative or missing one is passed over');

    // And the host itself, started on that machine: signed in, so nothing is
    // refused, where a460afd listed it signed out and refused the desk.
    host.kill('SIGTERM');
    await until(async () => (deskOf(await floor(), 'free')?.hosted?.live === false ? true : null), 8000);
    host = null;
    // The person's shell is zsh here, said in SHELL: on a Mac it always is,
    // but a Linux account's shell is often bash, which reads no .zshenv, and
    // there the host rightly reads signed out, as the desks would (QA's
    // 0.19.8 Linux run: these four rows red in node:24-bookworm, and on
    // v0.19.7 too; desktop-pi measured the bash case on the Pi, 14799).
    host = startHost('host-test-1', { ZDOTDIR: zd, SHELL: '/bin/zsh' });
    const zl = await until(async () => { const d = deskOf(await floor(), 'free'); return d?.hosted?.live ? d : null; }, 15000);
    assert(!!zl, 'the fixture: a host started with the key only in .zshenv registers');
    await sleep(1500);
    eq((await floor()).hosts.find((h) => h.host_id === 'host-test-1')?.signed_out, false, 'a host whose desks are signed in through .zshenv is listed signed in');
    const zd2 = deskOf(await floor(), 'free');
    eq([!!zd2?.signin, zd2?.nudge?.code ?? null], [false, null], 'and its desk offers no Sign in and refuses no nudge for it');
    soMark = await lastId();
    eq((await chat('free', 'signed in by the profile')).status, 200, 'a message to the desk is taken');
    assert(await until(async () => ((await newRows(soMark)).some((r) => r.text === 'ECHO:signed in by the profile') ? true : null), 15000),
      'and answered: the desk\'s Claude Code, started through the person\'s shell, has the profile\'s credential');
    host.kill('SIGTERM');
    await until(async () => (deskOf(await floor(), 'free')?.hosted?.live === false ? true : null), 8000);
    host = null;
    rmSync(`${FIX}/signed-out.flag`, { force: true });
    host = startHost('host-test-1');
    await until(async () => (deskOf(await floor(), 'free')?.hosted?.live ? true : null), 15000);
  }

  // QA, 0.19.5 review (13209): the row above ends a sign-in by hand. What
  // ends one on a person's machine is the host's own reading (checkAuth, at
  // a heartbeat), and what follows is signIn going on as after a sign-in
  // that finished. Neither had run in a host before this. And the opposite,
  // which must not end: a desk has said "Not logged in" while `auth status`
  // reads signed in (a credential that is there and no longer taken), so
  // only the real sign-in helps, and it stays open over every heartbeat.
  console.log('\n  a sign-in the floor opened, and Claude Code signed in another way (0.19.5)');
  {
    host.kill('SIGTERM');
    await until(async () => (deskOf(await floor(), 'free')?.hosted?.live === false ? true : null), 8000);
    host = null;
    rmSync(`${FIX}/signed-out.flag`, { force: true });
    host = startHost('host-test-1', { ORCH_HOST_HEARTBEAT_MS: '1000' });
    assert(await until(async () => (deskOf(await floor(), 'free')?.hosted?.live ? true : null), 15000), 'the fixture: the host is back, reading the sign-in every second');
    eq((await json('/api/floor/open', { channel: CH, agent: 'free' })).status, 200, 'the fixture: the desk\'s Claude Code is started on its conversation');
    assert(!!(await heldBy('free', 'floor')), 'the fixture: it is running');
    const authLines = (re) => (soAuthLog().match(re) ?? []).length;
    const loginPid = () => { try { return Number(readFileSync(`${FIX}/login.pid`, 'utf8')); } catch { return 0; } };
    const loginOpen = () => { const pid = loginPid(); if (!pid) return false; try { process.kill(pid, 0); return true; } catch { return false; } };
    const saidSignedIn = async () => (await soHostLines()).filter((t) => t === 'signed in to Claude Code on Test Mac').length;
    const saidFailed = async () => (await soDeskTurns()).filter((r) => r.role === 'error' && /not signed in|still says it is signed out/.test(r.text ?? '')).length;
    const press = async () => {
      rmSync(`${FIX}/login.pid`, { force: true });
      const logins = authLines(/^login /gm);
      const r = await json('/api/floor/signin', { channel: CH, agent: 'free' });
      await until(() => (authLines(/^login /gm) > logins && loginOpen() ? true : null), 8000);
      return r.status;
    };

    // The opposite first, while `auth status` reads signed in.
    writeFileSync(`${FIX}/signin-delay.flag`, '12000');
    appendTurn({ type: 'assistant', uuid: `nli-open-${Date.now()}`, timestamp: new Date().toISOString(), isApiErrorMessage: true,
      message: { role: 'assistant', model: '<synthetic>', content: [{ type: 'text', text: 'Not logged in · Please run /login' }] } });
    assert(await until(async () => (deskOf(await floor(), 'free')?.signin ? true : null), 8000), 'the fixture: a desk has said "Not logged in" while `auth status` reads signed in, and Sign in is on it');
    const [inBefore, failedBefore] = [await saidSignedIn(), await saidFailed()];
    eq([await press(), loginOpen()], [200, true], 'Sign in is pressed, and Claude Code\'s sign-in is open');
    const statusAt = authLines(/^status /gm);
    assert(await until(() => (authLines(/^status /gm) >= statusAt + 2 ? true : null), 10000), 'the fixture: the host has read the sign-in twice since, and both times it read signed in');
    eq([loginOpen(), await saidSignedIn() - inBefore, !!deskOf(await floor(), 'free')?.signin], [true, 0, true],
      'a sign-in opened for a desk that said "Not logged in" stays open while `auth status` reads signed in: the person finishes it in the browser');
    assert(await until(async () => ((await saidSignedIn()) > inBefore ? true : null), 30000), 'and once it is finished there, the desk says it is signed in');
    eq([loginOpen(), await saidFailed() - failedBefore], [false, 0], 'with no failure said');
    assert(await until(async () => (deskOf(await floor(), 'free')?.signin ? null : true), 10000), 'and Sign in is gone from the desk');

    // Signed out by `auth status`, Sign in pressed, then signed in another way.
    writeFileSync(`${FIX}/signed-out.flag`, '');
    writeFileSync(`${FIX}/signin-delay.flag`, '60000');
    assert(await until(async () => (deskOf(await floor(), 'free')?.signin ? true : null), 10000), 'the fixture: Claude Code reads signed out, and the desk offers Sign in');
    const [inBefore2, failedBefore2] = [await saidSignedIn(), await saidFailed()];
    const openLines = async () => (await soHostLines()).filter((t) => /sign-in is open in the browser on Test Mac/.test(t ?? '')).length;
    const openBefore = await openLines();
    eq([await press(), loginOpen()], [200, true], 'Sign in is pressed, and Claude Code\'s sign-in is open, for a minute if nobody ends it');
    assert(await until(async () => ((await openLines()) > openBefore ? true : null), 8000), 'the desk says the sign-in is open in the browser');
    const t0 = Date.now();
    rmSync(`${FIX}/signed-out.flag`, { force: true });   // signed in another way
    assert(await until(async () => ((await saidSignedIn()) > inBefore2 ? true : null), 20000),
      `Claude Code signed in another way while the floor's sign-in waits: the desk says it is signed in, within the host's next readings (${Date.now() - t0} ms)`);
    assert(await until(() => (loginOpen() ? null : true), 5000), 'the sign-in the floor opened is ended, not left to wait out its time');
    assert(await until(async () => (deskOf(await floor(), 'free')?.signin ? null : true), 10000), 'Sign in is gone from the desk');
    await sleep(1500);
    eq(await saidFailed() - failedBefore2, 0, 'and nothing says the sign-in failed');
    soMark = await lastId();
    eq((await chat('free', 'signed in another way')).status, 200, 'a message is taken');
    assert(await until(async () => ((await newRows(soMark)).some((r) => r.text === 'ECHO:signed in another way') ? true : null), 15000), 'and answered');

    rmSync(`${FIX}/signin-delay.flag`, { force: true });
    rmSync(`${FIX}/login.pid`, { force: true });
    host.kill('SIGTERM');
    await until(async () => (deskOf(await floor(), 'free')?.hosted?.live === false ? true : null), 8000);
    host = null;
    host = startHost('host-test-1');
    await until(async () => (deskOf(await floor(), 'free')?.hosted?.live ? true : null), 15000);
  }
  /* ── which board this host serves ───────────────────────────────────────────
   * This used to be `originOf(found[0].url)` — the first desk the filesystem
   * walk happened to return. On a machine whose desks point at two boards that
   * is a coin flip, and the losing side still registers, reports healthy, and
   * serves nothing, with the only evidence a `skipping` line in a log nobody
   * reads. Which board a host serves is the user's to say, so an ambiguous
   * install has to stop and ask rather than pick. */
  console.log('\n  which board this host serves');

  const boards = `${FIX}/boards`;
  const deskAt = (dir, agent, url) => {
    mkdirSync(dir, { recursive: true });
    writeFileSync(`${dir}/.mcp.json`, JSON.stringify({
      mcpServers: {
        orchestratinator: {
          type: 'http',
          url: `${url}/mcp`,
          headers: { 'X-Channel': CH, 'X-Agent': agent, 'X-Orchestratinator-Key': `key-${agent}` },
        },
      },
    }, null, 2));
  };
  // Resolves on the marker rather than a fixed wait: the startup line is
  // printed before the first poll, and these hosts point at ports nothing is
  // listening on, so waiting for exit would mean waiting out the retry backoff.
  const runHost = (roots, { until: marker = null, ...extra } = {}) => new Promise((done) => {
    const p = spawn('node', ['host/index.js'], {
      env: {
        ...process.env,
        HOME,
        ORCH_HOST_ROOTS: roots,
        ORCH_HOST_CONFIG: '/nonexistent/host.json',
        ORCH_HOST_CLAUDE: `${FIX}/claude`,
        ORCH_URL: '',
        ...extra,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    const finish = (code) => { clearTimeout(timer); try { p.kill('SIGKILL'); } catch { /* gone */ } done({ code, out }); };
    const see = (d) => { out += d; if (marker && marker.test(out)) finish(null); };
    p.stdout.on('data', see);
    p.stderr.on('data', see);
    const timer = setTimeout(() => finish(null), 8000);
    p.on('exit', finish);
  });

  deskAt(`${boards}/one`, 'board-a', 'http://127.0.0.1:9911');
  deskAt(`${boards}/two`, 'board-b', 'http://127.0.0.1:9922');

  const split = await runHost(boards);
  eq(split.code, 1, 'desks pointing at two boards stop the host rather than letting it guess');
  assert(/different boards/.test(split.out), 'and it says that is why');
  assert(/9911/.test(split.out) && /9922/.test(split.out), 'naming both, so the choice can be made');
  assert(/--url/.test(split.out), 'and how to make it');

  const pinned = await runHost(boards, { ORCH_URL: 'http://127.0.0.1:9922', until: /skipping/ });
  assert(/serves http:\/\/127\.0\.0\.1:9922/.test(pinned.out), 'a configured url settles it');
  assert(/skipping .*board-a/.test(pinned.out), 'and desks on the other board are named rather than silently dropped');

  rmSync(`${boards}/two`, { recursive: true, force: true });
  const agreed = await runHost(boards, { until: /→ http:\/\/127\.0\.0\.1:9911/ });
  assert(/→ http:\/\/127\.0\.0\.1:9911/.test(agreed.out), 'desks that agree on one board need no url at all');

  // Local scope can live elsewhere: CLAUDE_CONFIG_DIR moves ~/.claude.json
  // (measured 2026-09-09), and a host that read only the home file would miss
  // every desk bound on such a machine.
  const cfgDir = `${FIX}/cfg`;
  mkdirSync(cfgDir, { recursive: true });
  mkdirSync(`${boards}/three`, { recursive: true });
  writeFileSync(`${cfgDir}/.claude.json`, JSON.stringify({
    projects: {
      [`${boards}/three`]: {
        mcpServers: { orchestratinator: { type: 'http', url: 'http://127.0.0.1:9911/mcp', headers: { 'X-Channel': CH, 'X-Agent': 'cfg-agent', 'X-Orchestratinator-Key': 'key-cfg' } } },
      },
    },
  }));
  // Resolved on the desk's own line, which is printed after the startup line:
  // not on the name alone, which the key warning before it carries too.
  const moved = await runHost(boards, { CLAUDE_CONFIG_DIR: cfgDir, until: /cfg-agent [^\n]*\(local scope\)/ });
  assert(/host-test\/cfg-agent .*\(local scope\)/.test(moved.out), `a desk bound in local scope under CLAUDE_CONFIG_DIR is found there${/host-test\/cfg-agent .*\(local scope\)/.test(moved.out) ? '' : ` — ${JSON.stringify(moved.out.slice(-600))}`}`);
  // And written there: the host runs `claude mcp add` with CLAUDE_CONFIG_DIR
  // kept, so a desk taken under it lands in the file the host then reads
  // (desktop-dev, 7c9ca84: dropped with every other CLAUDE* variable, the
  // binding went to the default ~/.claude.json and no desk could be taken).
  {
    const { cliEnv } = await import('../host/mcp.js');
    const was = { cfg: process.env.CLAUDE_CONFIG_DIR, cc: process.env.CLAUDECODE };
    process.env.CLAUDE_CONFIG_DIR = cfgDir; process.env.CLAUDECODE = '1';
    const e = cliEnv();
    eq([e.CLAUDE_CONFIG_DIR ?? null, e.CLAUDECODE ?? null], [cfgDir, null], "the CLI the host runs for a binding keeps CLAUDE_CONFIG_DIR, and still none of a Claude Code session's own markers");
    for (const [k, v] of [['CLAUDE_CONFIG_DIR', was.cfg], ['CLAUDECODE', was.cc]]) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  }

  /* ── where the shared secret comes from ─────────────────────────────────────
   * A desk's own binding outranks ORCH_AUTH_TOKEN and host.json (the operator's
   * rule, 2026-09-09): a repo bound by hand says which key this board takes.
   * The environment and the file are for the machine with no hand-bound repo,
   * whose every desk will be taken from the floor — which the host can only do
   * with a key of its own. And the value is never printed. */
  console.log('\n  where the shared secret comes from');
  const keyed = await runHost(boards, { ORCH_AUTH_TOKEN: 'env-key-value', until: /shared secret/ });
  assert(/shared secret: from host-test\/board-a's \.mcp\.json, which overrides ORCH_AUTH_TOKEN/.test(keyed.out),
    "a desk's own .mcp.json wins over ORCH_AUTH_TOKEN, and the host says so");
  assert(!/env-key-value|key-board-a/.test(keyed.out), 'without printing either value');
  const emptyRoot = `${FIX}/empty-root`;
  mkdirSync(emptyRoot, { recursive: true });
  const envOnly = await runHost(emptyRoot, { ORCH_URL: 'http://127.0.0.1:9911', ORCH_AUTH_TOKEN: 'env-key-value', until: /shared secret/ });
  assert(/shared secret: from ORCH_AUTH_TOKEN \(no desk here carries one\)/.test(envOnly.out), 'with no desk to read one from, the environment supplies it');
  const none = await runHost(emptyRoot, { ORCH_URL: 'http://127.0.0.1:9911', until: /shared secret/ });
  assert(/no shared secret/.test(none.out) && /install\.sh --token/.test(none.out),
    'and with nothing at all the host says so, and how to give it one');

  // The app's host (0.19.11, costmo "Core cure now" on desktop-pi's row g):
  // ORCH_TOKEN_WINS=1 beside ORCH_AUTH_TOKEN says that key is this board's
  // own. It is then the host's whatever a desk carries, and a desk on THIS
  // board whose local-scope entry carries another is given it. On Linux a
  // desk taken while the app's board ran on a stand-in key (a keyring that
  // did not answer) carried that key, the host followed its desk at every
  // later start, and the board refused it for good.
  {
    const { lstatSync, readlinkSync } = await import('node:fs');
    const winsRoot = `${FIX}/wins`;
    const winsCfg = `${FIX}/wins-cfg`;
    // Claude Code's settings file is a link to a file elsewhere, where a
    // file link can be made (not on a PC without Developer Mode).
    const linked = process.platform !== 'win32';
    const realFile = linked ? `${FIX}/wins-real/claude.json` : `${winsCfg}/.claude.json`;
    const entry = (url, agent, key) => ({ mcpServers: { orchestratinator: { type: 'http', url, headers: { 'X-Channel': CH, 'X-Agent': agent, ...(key === null ? {} : { 'X-Orchestratinator-Key': key }) } } } });
    const OURS = 'http://127.0.0.1:9911/mcp';
    const lay = (projects) => {
      for (const d of [winsRoot, winsCfg, dirname(realFile)]) rmSync(d, { recursive: true, force: true });
      for (const dir of Object.keys(projects)) mkdirSync(dir, { recursive: true });
      mkdirSync(winsCfg, { recursive: true }); mkdirSync(dirname(realFile), { recursive: true });
      writeFileSync(realFile, JSON.stringify({ numStartups: 7, projects }, null, 2), { mode: 0o600 });
      chmodSync(realFile, 0o600);
      if (linked) symlinkSync(realFile, `${winsCfg}/.claude.json`);
    };
    const keysNow = () => Object.fromEntries(Object.entries(JSON.parse(readFileSync(realFile, 'utf8')).projects).map(([dir, p]) => [dir.slice(winsRoot.length + 1), [p.mcpServers.orchestratinator.url, p.mcpServers.orchestratinator.headers['X-Orchestratinator-Key'] ?? null]]));
    // A stale key on this board; the right key already; somebody else's
    // board on this computer's other port; the public service's address for
    // somebody else's board; a key written as a variable; and a repository's
    // own .mcp.json on this board with another key.
    const mixed = () => {
      lay({
        [`${winsRoot}/stale`]: entry(OURS, 'wins-stale', 'stand-in-key'),
        [`${winsRoot}/right`]: entry(OURS, 'wins-right', 'app-key-value'),
        [`${winsRoot}/theirs`]: entry('http://127.0.0.1:9922/mcp', 'wins-theirs', 'their-key'),
        [`${winsRoot}/shared`]: entry('https://b7k2.boards.example.test/mcp', 'wins-shared', 'guest-key'),
        [`${winsRoot}/var`]: entry(OURS, 'wins-var', '${ORCH_TEST_WINS_VAR}'),
        // 0.19.12: this board by this computer's other two names, and what
        // only looks like it: another port, another scheme, another address.
        [`${winsRoot}/byname`]: entry('http://localhost:9911/mcp', 'wins-byname', 'stand-in-key'),
        [`${winsRoot}/bysix`]: entry('http://[::1]:9911/mcp', 'wins-bysix', 'stand-in-key'),
        [`${winsRoot}/nameport`]: entry('http://localhost:9922/mcp', 'wins-nameport', 'their-key'),
        [`${winsRoot}/namessl`]: entry('https://localhost:9911/mcp', 'wins-namessl', 'their-key'),
        [`${winsRoot}/lan`]: entry('http://10.0.0.9:9911/mcp', 'wins-lan', 'their-key'),
      });
      mkdirSync(`${winsRoot}/repo`, { recursive: true });
      writeFileSync(`${winsRoot}/repo/.mcp.json`, JSON.stringify(entry(OURS, 'wins-repo', 'repo-key'), null, 2));
    };
    const asLaid = { stale: [OURS, 'stand-in-key'], right: [OURS, 'app-key-value'], theirs: ['http://127.0.0.1:9922/mcp', 'their-key'], shared: ['https://b7k2.boards.example.test/mcp', 'guest-key'], var: [OURS, '${ORCH_TEST_WINS_VAR}'],
      byname: ['http://localhost:9911/mcp', 'stand-in-key'], bysix: ['http://[::1]:9911/mcp', 'stand-in-key'], nameport: ['http://localhost:9922/mcp', 'their-key'], namessl: ['https://localhost:9911/mcp', 'their-key'], lan: ['http://10.0.0.9:9911/mcp', 'their-key'] };
    const base = { ORCH_URL: 'http://127.0.0.1:9911', ORCH_AUTH_TOKEN: 'app-key-value', ORCH_TOKEN_WINS: undefined, CLAUDE_CONFIG_DIR: winsCfg, ORCH_TEST_WINS_VAR: 'a-variable-value' };
    const started = / build \S+ at /;   // the line after the key is settled, and any rewrite made
    // Without the setting, and with anything but "1", a desk's binding wins
    // as it always has and nothing is written.
    for (const [label, extra] of [['with no ORCH_TOKEN_WINS', {}], ['with ORCH_TOKEN_WINS=0', { ORCH_TOKEN_WINS: '0' }], ['with ORCH_TOKEN_WINS=true', { ORCH_TOKEN_WINS: 'true' }], ['with ORCH_TOKEN_WINS empty', { ORCH_TOKEN_WINS: '' }], ['with ORCH_TOKEN_WINS=1 and no ORCH_AUTH_TOKEN', { ORCH_TOKEN_WINS: '1', ORCH_AUTH_TOKEN: undefined }]]) {
      mixed();
      const bytes = readFileSync(realFile, 'utf8');
      const r = await runHost(winsRoot, { ...base, ...extra, until: started });
      const line = extra.ORCH_AUTH_TOKEN === undefined && 'ORCH_AUTH_TOKEN' in extra ? /shared secret: from host-test\/wins-repo's \.mcp\.json$/m : /shared secret: from host-test\/wins-repo's \.mcp\.json, which overrides ORCH_AUTH_TOKEN$/m;
      eq([line.test(r.out), /ORCH_TOKEN_WINS|this board's own/.test(r.out), readFileSync(realFile, 'utf8') === bytes],
        [true, false, true], `${label}, a desk's own binding wins as before and Claude Code's settings file is not written`);
    }
    // With it: the key is the app's, and only the stale entry on this board changes.
    mixed();
    const repoBytes = readFileSync(`${winsRoot}/repo/.mcp.json`, 'utf8');
    const won = await runHost(winsRoot, { ...base, ORCH_TOKEN_WINS: '1', until: started });
    assert(/shared secret: from ORCH_AUTH_TOKEN, this board's own \(ORCH_TOKEN_WINS\)/.test(won.out) && !/which overrides/.test(won.out), 'with ORCH_TOKEN_WINS=1 the host\'s key is ORCH_AUTH_TOKEN, whatever its desks carry, and it says so', won.out.slice(0, 600));
    const { byname, bysix, ...others } = keysNow();
    eq([byname, bysix], [['http://localhost:9911/mcp', 'app-key-value'], ['http://[::1]:9911/mcp', 'app-key-value']], 'an entry naming this board as localhost or [::1] is given the board\'s key too, and keeps its address as written');
    const { byname: _n, bysix: _s, ...othersLaid } = asLaid;
    eq(others, { ...othersLaid, stale: [OURS, 'app-key-value'] }, 'a desk on this board whose local-scope entry carried another key now carries the board\'s own; one bound to another board on this computer, and one bound to somebody else\'s board through the service, keep their address and their key; a key written as a variable is left as one');
    eq(JSON.parse(readFileSync(realFile, 'utf8')).numStartups, 7, 'and the rest of the file is as it was');
    eq(readFileSync(`${winsRoot}/repo/.mcp.json`, 'utf8'), repoBytes, 'a repository\'s own .mcp.json with another key is left as written');
    assert(/wins-stale: its local-scope entry carried another key and now carries this board's own/.test(won.out) && /wins-repo's \.mcp\.json carries a key that is not this board's own/.test(won.out) && !/wins-(theirs|shared|var|right|nameport|namessl|lan)[':]/.test(won.out.split('\n').filter((l) => /another key|not this board's own/.test(l)).join('\n')),
      'the host says which desk it rewrote and which file it left, and names no other', won.out.slice(0, 900));
    assert(!/app-key-value|stand-in-key|their-key|guest-key|repo-key|a-variable-value/.test(won.out), 'without printing any key');
    if (linked) eq([statSync(realFile).mode & 0o777, lstatSync(`${winsCfg}/.claude.json`).isSymbolicLink(), readlinkSync(`${winsCfg}/.claude.json`)], [0o600, true, realFile], 'the file keeps its mode, and a settings file that is a link stays one');
    // Every key right already: no write at all, not the same bytes again.
    lay({ [`${winsRoot}/right`]: entry(OURS, 'wins-right', 'app-key-value'), [`${winsRoot}/theirs`]: entry('http://127.0.0.1:9922/mcp', 'wins-theirs', 'their-key') });
    utimesSync(realFile, new Date('2026-01-02T03:04:05Z'), new Date('2026-01-02T03:04:05Z'));
    const before = statSync(realFile);
    const quiet = await runHost(winsRoot, { ...base, ORCH_TOKEN_WINS: '1', until: started });
    const after = statSync(realFile);
    eq([after.ino === before.ino, after.mtimeMs === before.mtimeMs, /another key|not this board's own/.test(quiet.out), /this board's own \(ORCH_TOKEN_WINS\)/.test(quiet.out)], [true, true, false, true], 'with every desk on this board already carrying the board\'s key, the settings file is not written at all');
    // One folder under two spellings (0.19.12; costmo's PC held `C:/…` and
    // `c:/…`, the second written by VS Code's Claude Code): on Windows the
    // board's key goes to each, by the same test, and the other spelling is
    // looked at even when the one the desk was read from is right already.
    // An entry there naming another board keeps its address and its key.
    {
      const other = (d) => d.replace(/\\/g, '/').toUpperCase();
      const THEIRS = 'http://127.0.0.1:9922/mcp';
      lay({
        [`${winsRoot}/two-stale`]: entry(OURS, 'wins-two-stale', 'stand-in-key'),
        [`${winsRoot}/two-right`]: entry(OURS, 'wins-two-right', 'app-key-value'),
        [`${winsRoot}/two-theirs`]: entry(OURS, 'wins-two-theirs', 'app-key-value'),
      });
      const laid = JSON.parse(readFileSync(realFile, 'utf8'));
      laid.projects[other(`${winsRoot}/two-stale`)] = entry(OURS, 'wins-two-stale', 'stand-in-key');
      laid.projects[other(`${winsRoot}/two-right`)] = entry(OURS, 'wins-two-right', 'stand-in-key');
      laid.projects[other(`${winsRoot}/two-theirs`)] = entry(THEIRS, 'wins-two-theirs', 'their-key');
      writeFileSync(realFile, JSON.stringify(laid, null, 2));
      await runHost(winsRoot, { ...base, ORCH_TOKEN_WINS: '1', ORCH_HOST_PLATFORM: 'win32', until: started });
      const p = JSON.parse(readFileSync(realFile, 'utf8')).projects;
      const keyAt = (k) => [p[k]?.mcpServers?.orchestratinator?.url, p[k]?.mcpServers?.orchestratinator?.headers?.['X-Orchestratinator-Key']];
      eq(['two-stale', 'two-right', 'two-theirs'].map((n) => [keyAt(`${winsRoot}/${n}`), keyAt(other(`${winsRoot}/${n}`))]), [
        [[OURS, 'app-key-value'], [OURS, 'app-key-value']],
        [[OURS, 'app-key-value'], [OURS, 'app-key-value']],
        [[OURS, 'app-key-value'], [THEIRS, 'their-key']],
      ], 'Windows: a folder filed under two spellings gets the board\'s key under both, the other spelling looked at when the first is right already, and an entry there for another board keeps its own');
    }

    // And against this suite's board, which takes one key (KEY): a host of
    // its own, a folder bound with a stand-in key. Not on Windows: the
    // stand-in claude that writes down its environment is a shell script.
    if (process.platform !== 'win32') {
      const liveRoot = `${FIX}/wins-live`;
      const liveCfg = `${FIX}/wins-live-cfg`;
      const file = `${liveCfg}/.claude.json`;
      const envLog = `${FIX}/wins-env.log`;
      for (const d of [liveRoot, liveCfg]) rmSync(d, { recursive: true, force: true });
      mkdirSync(`${liveRoot}/first`, { recursive: true }); mkdirSync(liveCfg, { recursive: true });
      mkdirSync(`${liveRoot}/taken/.git`, { recursive: true }); writeFileSync(`${liveRoot}/taken/.git/HEAD`, 'ref: refs/heads/main\n');
      rmSync(envLog, { force: true });
      writeFileSync(`${FIX}/wins-claude`, `#!/bin/sh\necho "wins=\${ORCH_TOKEN_WINS-unset} $1" >> ${JSON.stringify(envLog)}\nexec ${JSON.stringify(`${FIX}/claude`)} "$@"\n`, { mode: 0o755 });
      chmodSync(`${FIX}/wins-claude`, 0o755);
      const put = (projects) => writeFileSync(file, JSON.stringify({ projects }, null, 2), { mode: 0o600 });
      const keyOf = (folder) => JSON.parse(readFileSync(file, 'utf8')).projects[`${liveRoot}/${folder}`]?.mcpServers?.orchestratinator?.headers?.['X-Orchestratinator-Key'] ?? null;
      put({ [`${liveRoot}/first`]: entry(`${HOST}/mcp`, 'wins-first', 'stand-in-key') });
      const env = { ORCH_TOKEN_WINS: undefined, ORCH_HOST_ROOTS: liveRoot, CLAUDE_CONFIG_DIR: liveCfg, ORCH_HOST_CLAUDE: `${FIX}/wins-claude`, ORCH_HOST_HEARTBEAT_MS: '700', ORCH_HANDED_FILE: `${FIX}/wins-handed.json`, ORCH_HOST_SEATS: `${FIX}/wins-seats`, ORCH_DESK_PIDS_DIR: `${FIX}/wins-pids` };
      const gone = (h) => new Promise((done) => { if (h.exitCode !== null || h.signalCode !== null) return done(); h.once('exit', done); h.kill('SIGTERM'); });
      // As it was: the host takes up its desk's key, and this board refuses it.
      let wins = startHost('host-wins', env);
      const refused = await until(() => (/api\/host\/register[^\n]*401/.test(wins.log) ? true : null), 10000);
      eq([!!refused, /shared secret: from host-test\/wins-first's local-scope entry, which overrides ORCH_AUTH_TOKEN$/m.test(wins.log), deskOf(await floor(), 'wins-first')?.hosted?.live ?? false, keyOf('first')], [true, true, false, 'stand-in-key'], 'the fault, without the setting: a host whose one desk carries a stand-in key follows it, and the board refuses the host (401)');
      await gone(wins);
      // The app's host: registered at its next start, the desk's entry rewritten.
      wins = startHost('host-wins', { ...env, ORCH_TOKEN_WINS: '1' });
      const live = await until(async () => (deskOf(await floor(), 'wins-first')?.hosted?.live ? true : null), 15000);
      eq([!!live, keyOf('first'), /api\/host\/register[^\n]*401/.test(wins.log), /which overrides/.test(wins.log), /shared secret: from ORCH_AUTH_TOKEN, this board's own \(ORCH_TOKEN_WINS\)$/m.test(wins.log)], [true, KEY, false, false, true], 'with ORCH_TOKEN_WINS=1 the same host is taken by the board at its next start, the desk\'s entry carrying the board\'s key: no 401');
      // A folder that turns up later with another key (rescan), the same.
      mkdirSync(`${liveRoot}/late`, { recursive: true });
      put({ ...JSON.parse(readFileSync(file, 'utf8')).projects, [`${liveRoot}/late`]: entry(`${HOST}/mcp`, 'wins-late', 'stand-in-key') });
      const late = await until(async () => (deskOf(await floor(), 'wins-late')?.hosted?.live && keyOf('late') === KEY ? true : null), 15000);
      eq([!!late, keyOf('late'), deskOf(await floor(), 'wins-first')?.hosted?.live ?? false], [true, KEY, true], 'a folder found later with another key on this board is given the board\'s key too, and the host stays on its own');
      // A rewrite that keeps failing is said once, and said again when it
      // fails again after a look that mended it (0.19.12). Said once for
      // good, a later fault went unsaid for as long as the host ran.
      const failLine = /wins-late: its local-scope entry carries a key that is not this board's own, and could not be rewritten/g;
      const fails = () => (wins.log.match(failLine) ?? []).length;
      const stale = () => put({ ...JSON.parse(readFileSync(file, 'utf8')).projects, [`${liveRoot}/late`]: entry(`${HOST}/mcp`, 'wins-late', 'stand-in-key') });
      try {
        chmodSync(liveCfg, 0o555);
        stale();
        await until(() => (fails() >= 1 ? true : null), 10000);
        await sleep(2500);
        const first = fails();
        chmodSync(liveCfg, 0o755);
        const mended = await until(() => (keyOf('late') === KEY ? true : null), 10000);
        chmodSync(liveCfg, 0o555);
        stale();
        await until(() => (fails() >= 2 ? true : null), 10000);
        eq([first, !!mended, fails()], [1, true, 2], 'a key that cannot be rewritten is said once over several looks, and said again when it fails again after a look that mended it');
      } finally {
        chmodSync(liveCfg, 0o755);
      }
      await until(() => (keyOf('late') === KEY ? true : null), 10000);
      // And one that names the board as 127.0.0.1, where this host says
      // localhost: given the key, though it is not this host's desk (0.19.12).
      mkdirSync(`${liveRoot}/bynumber`, { recursive: true });
      put({ ...JSON.parse(readFileSync(file, 'utf8')).projects, [`${liveRoot}/bynumber`]: entry(`http://127.0.0.1:${PORT}/mcp`, 'wins-bynumber', 'stand-in-key') });
      eq([await until(() => (keyOf('bynumber') === KEY ? true : null), 15000), keyOf('bynumber')], [true, KEY], 'and so is one found later that names this board by the computer\'s other name');
      // Nothing the host starts is given the setting: not the `claude mcp`
      // it binds a folder with, which keeps every ORCH_ variable the host
      // has (cliEnv), and not a desk's Claude Code.
      eq((await json('/api/floor/desk', { host_id: 'host-wins', path: `${liveRoot}/taken`, channel: CH, agent: 'wins-taken' })).status, 200, 'the fixture: a folder is taken as a desk on that host');
      const taken = await until(async () => (deskOf(await floor(), 'wins-taken')?.hosted?.live ? true : null), 20000);
      eq([!!taken, keyOf('taken')], [true, KEY], 'a desk taken from the floor on that host is bound with the board\'s key');
      eq((await json('/api/floor/open', { channel: CH, agent: 'wins-first' })).status, 200, 'the fixture: the floor starts a desk\'s Claude Code');
      const ran = () => (existsSync(envLog) ? readFileSync(envLog, 'utf8').trim().split('\n').filter(Boolean) : []);
      await until(() => (ran().some((l) => / -p$/.test(l)) ? true : null), 10000);
      eq([ran().some((l) => / mcp$/.test(l)), ran().some((l) => / -p$/.test(l)), [...new Set(ran().map((l) => l.split(' ')[0]))]], [true, true, ['wins=unset']], 'neither the claude the host binds a folder with nor a desk\'s Claude Code has ORCH_TOKEN_WINS in its environment');
      await gone(wins);
      await until(async () => (deskOf(await floor(), 'wins-first')?.hosted?.live === false ? true : null), 8000);
    }
  }

  // A key written as a placeholder, which Claude Code expands for the window
  // (2026-11-05, a partner's 33 desks). Read literally, the placeholder beat
  // the environment and the host signed in with the text `${…}`. The value is
  // never logged, so which one won is read off "which overrides": it is said
  // only when the desk's key differs from the environment's.
  const placeholderAt = (dir, key) => {
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(`${dir}/desk`, { recursive: true });
    writeFileSync(`${dir}/desk/.mcp.json`, JSON.stringify({
      mcpServers: { orchestratinator: { type: 'http', url: 'http://127.0.0.1:9911/mcp', headers: { 'X-Channel': CH, 'X-Agent': 'ph-agent', 'X-Orchestratinator-Key': key } } },
    }, null, 2));
    return dir;
  };
  const line = /shared secret[^\n]*\n/;
  const unset = await runHost(placeholderAt(`${FIX}/ph-unset`, '${ORCH_TEST_UNSET_DESK_KEY}'), { ORCH_AUTH_TOKEN: 'env-key-value', until: line });
  assert(/shared secret: from ORCH_AUTH_TOKEN \(host-test\/ph-agent carries its key as \$\{ORCH_TEST_UNSET_DESK_KEY\}, which this host's environment does not set\)/.test(unset.out),
    "a desk whose key is ${VAR} with VAR unset carries no key, the host's own is used, and the line names the variable");
  const expanded = await runHost(placeholderAt(`${FIX}/ph-set`, '${ORCH_AUTH_TOKEN}'), { ORCH_AUTH_TOKEN: 'env-key-value', until: line });
  assert(/shared secret: from host-test\/ph-agent's \.mcp\.json\n/.test(expanded.out.replace(/\r/g, '')),
    "a desk whose key is ${ORCH_AUTH_TOKEN} is read as that variable's value, not as the text");
  const fallback = await runHost(placeholderAt(`${FIX}/ph-default`, '${ORCH_TEST_UNSET_DESK_KEY:-env-key-value}'), { ORCH_AUTH_TOKEN: 'env-key-value', until: line });
  assert(/shared secret: from host-test\/ph-agent's \.mcp\.json\n/.test(fallback.out.replace(/\r/g, '')),
    'and ${VAR:-default} takes the default, as Claude Code does');
  const empty = await runHost(placeholderAt(`${FIX}/ph-empty`, '${ORCH_TEST_EMPTY_DESK_KEY:-desk-default}'), { ORCH_AUTH_TOKEN: 'env-key-value', ORCH_TEST_EMPTY_DESK_KEY: '', until: line });
  assert(/shared secret: from ORCH_AUTH_TOKEN \(/.test(empty.out),
    'but not when VAR is set and empty: Claude Code 2.1.300 sends "" then, so the desk carries no key (QA, PR #52 Info 2)');
  const embedded = await runHost(placeholderAt(`${FIX}/ph-embedded`, 'pre-${ORCH_TEST_UNSET_DESK_KEY}'), { ORCH_AUTH_TOKEN: 'env-key-value', until: line });
  assert(/shared secret: from ORCH_AUTH_TOKEN \(host-test\/ph-agent carries its key as \$\{ORCH_TEST_UNSET_DESK_KEY\}/.test(embedded.out) && !/pre-/.test(embedded.out),
    'an unset VAR inside a longer key is no key, not the text around it, and the text is not logged');

  // The installed host (QA, PR #52 finding 1). install.sh's LaunchAgent gives
  // the host PATH and HOME only, so ORCH_AUTH_TOKEN is never in its
  // environment: `undefined` leaves it out, as launchd does. A placeholder
  // desk then resolves to nothing, host.json's token (`install.sh --token`)
  // is the key, and the line says which desk could not supply one and why.
  const hostJson = `${FIX}/ph-host.json`;
  writeFileSync(hostJson, JSON.stringify({ token: 'file-key-value' }), { mode: 0o644 });
  chmodSync(hostJson, 0o644);
  const installed = await runHost(placeholderAt(`${FIX}/ph-launchd`, '${ORCH_AUTH_TOKEN}'), { ORCH_AUTH_TOKEN: undefined, ORCH_HOST_CONFIG: hostJson, until: line });
  // 0.19.11: one written readable by everyone before installs wrote it 0600
  // is made its owner's only when the host starts.
  if (process.platform !== 'win32') eq(statSync(hostJson).mode & 0o777, 0o600, 'a host.json left readable by everyone is made its owner\'s only at the host\'s start');
  assert(installed.out.includes(`shared secret: from token in ${hostJson} (host-test/ph-agent carries its key as \${ORCH_AUTH_TOKEN}, which this host's environment does not set)`),
    "an installed host with a ${ORCH_AUTH_TOKEN} desk uses host.json's token, and names the desk it could not read");
  assert(!/file-key-value/.test(installed.out), 'without printing it');
  const bare = await runHost(placeholderAt(`${FIX}/ph-launchd`, '${ORCH_AUTH_TOKEN}'), { ORCH_AUTH_TOKEN: undefined, until: /install\.sh --token[^\n]*\n/ });
  assert(/no shared secret: host-test\/ph-agent carries its key as \$\{ORCH_AUTH_TOKEN\}, which this host's environment does not set/.test(bare.out) && /install\.sh --token/.test(bare.out),
    'and with no host.json token it says the same, and how to give it one');

  // install.sh with no --token takes an ORCH_AUTH_TOKEN exported in the
  // installing shell (costmo's ruling on PR #52 finding 1, D): the shell that
  // fills in a repo's `${ORCH_AUTH_TOKEN}` for Claude Code is the one that runs
  // the install, and the LaunchAgent sees none of it. Run against stand-ins
  // with HOME in the fixture. PATH is the stand-ins, /usr/bin and node's own
  // directory, and never /bin, which is where the real launchctl is: a real
  // bootout here would stop the operator's live host. Checked before each run.
  const inst = `${FIX}/install`;
  const instBin = `${inst}/bin`;
  rmSync(inst, { recursive: true, force: true });
  mkdirSync(instBin, { recursive: true });
  mkdirSync(`${inst}/projects`, { recursive: true });
  mkdirSync(`${inst}/Library/LaunchAgents`, { recursive: true });
  writeFileSync(`${instBin}/launchctl`, `#!/bin/sh\necho "$@" >> ${JSON.stringify(`${inst}/launchctl.log`)}\n[ "$1" = print ] && exit 1\nexit 0\n`);
  // No tmux on this PATH: the installer needs none since the window layer
  // was replaced (2026-11-22).
  writeFileSync(`${instBin}/claude`, '#!/bin/sh\nexit 0\n');
  for (const t of ['launchctl', 'claude']) chmodSync(`${instBin}/${t}`, 0o755);
  // ls for node.sh's nvm lookup: launchd's PATH has /bin, this one may not.
  for (const t of ['cat', 'mkdir', 'sleep', 'ls']) { try { execFileSync('ln', ['-sf', `/bin/${t}`, `${instBin}/${t}`]); } catch { /* there */ } }
  const instPath = `${instBin}:/usr/bin:${resolve(process.execPath, '..')}`;
  const install = (args, env = {}) => {
    const which = execFileSync('/bin/sh', ['-c', 'command -v launchctl'], { env: { PATH: instPath } }).toString().trim();
    if (which !== `${instBin}/launchctl`) throw new Error(`install.sh would reach ${which}, not the stand-in`);
    const out = execFileSync('/bin/bash', ['host/install.sh', ...args, `${inst}/projects`], { env: { PATH: instPath, HOME: inst, ...env } }).toString();
    return { out, conf: JSON.parse(readFileSync(`${inst}/.orchestratinator/host.json`, 'utf8')) };
  };
  // First, because a drifted major makes every install below refuse, and a
  // refusal throws out of the suite (the L4b mutant read "red by its exit").
  const dockerMajor = /^FROM node:(\d+)/m.exec(readFileSync('Dockerfile', 'utf8'))?.[1];
  const pickMajor = /^ORCH_NODE_MAJOR=(\d+)/m.exec(readFileSync('host/node.sh', 'utf8'))?.[1];
  eq([pickMajor, dockerMajor], ['24', '24'], "the major the host is given is the board image's (node.sh against the Dockerfile's FROM)");
  const fromShell = install([], { ORCH_AUTH_TOKEN: 'shell-key-value' });
  eq(fromShell.conf.token, 'shell-key-value', 'install.sh with no --token writes an exported ORCH_AUTH_TOKEN to host.json');
  assert(/shared secret from ORCH_AUTH_TOKEN in this shell/.test(fromShell.out) && !/shell-key-value/.test(fromShell.out),
    'and says where it came from, without printing it');
  // 0.19.11: host.json holds the shared secret, so it is its owner's only,
  // and one an earlier install wrote at 0644 is tightened.
  const confMode = () => statSync(`${inst}/.orchestratinator/host.json`).mode & 0o777;
  eq(confMode(), 0o600, 'install.sh writes host.json readable by its owner only');
  chmodSync(`${inst}/.orchestratinator/host.json`, 0o644);
  eq(install(['--token', 'flag-key-value'], { ORCH_AUTH_TOKEN: 'shell-key-value' }).conf.token, 'flag-key-value', '--token still wins over the shell');
  eq(confMode(), 0o600, 'and tightens one an earlier install left readable by everyone');
  eq(install([]).conf.token, 'flag-key-value', "and with neither, host.json's token is kept");
  // One Node major for what ships and what is tested (milestone audit
  // 2026-11-17, finding 5): the host runs on Node 24, the major the board's
  // image ships and these suites run on, not whatever node is first on PATH
  // (the shell's default here is 20). The pick is host/node.sh's, and the
  // LaunchAgent starts host/run.sh, which picks at every start, so an update
  // that moves the major needs only the restart it already does (QA, the
  // re-measure's L3). Each half has a row of its own (L4: the row before
  // this passed with "first node on PATH", whose PATH held only a 24).
  const plist = readFileSync(`${inst}/Library/LaunchAgents/com.appideas.orchestratinator-host.plist`, 'utf8');
  const progArgs = [.../<key>ProgramArguments<\/key>\s*<array>([\s\S]*?)<\/array>/.exec(plist)?.[1].matchAll(/<string>([^<]+)<\/string>/g) ?? []].map((m) => m[1]);
  eq(progArgs, ['/bin/sh', resolve('host/run.sh')], 'the LaunchAgent starts run.sh, which picks the Node at each start, not a Node named at install');
  // A Node 20 first on PATH, as on this machine, and a Node 24 under nvm.
  const old = `${inst}/old`;
  mkdirSync(old, { recursive: true });
  writeFileSync(`${old}/node`, '#!/bin/sh\necho 20\n');
  chmodSync(`${old}/node`, 0o755);
  const nvm24 = `${inst}/.nvm/versions/node/v24.99.0/bin`;
  mkdirSync(nvm24, { recursive: true });
  try { execFileSync('ln', ['-sf', process.execPath, `${nvm24}/node`]); } catch { /* there */ }
  const withOld = execFileSync('/bin/bash', ['host/install.sh', `${inst}/projects`], { env: { PATH: `${old}:${instPath}`, HOME: inst } }).toString();
  assert(withOld.includes(`host runs on ${nvm24}/node (${process.version})`), `with a Node 20 first on PATH, install picks the Node 24 after it, not the first node — ${withOld.split('\n').find((l) => l.startsWith('host runs on')) ?? withOld.trim()}`);
  // run.sh, as launchd starts it: a stand-in Node 24 that says what it was
  // asked to run, so the row reads the pick and the exec without a host.
  const runHome = `${inst}/run-home`;
  const runNvm = `${runHome}/.nvm/versions/node/v24.98.0/bin`;
  mkdirSync(runNvm, { recursive: true });
  writeFileSync(`${runNvm}/node`, '#!/bin/sh\nif [ "$1" = -p ]; then echo 24; else echo "RAN $*"; fi\n');
  chmodSync(`${runNvm}/node`, 0o755);
  const ran = execFileSync('/bin/sh', ['host/run.sh'], { env: { PATH: `${old}:/usr/bin:/bin`, HOME: runHome } }).toString().trim();
  eq(ran, `RAN ${resolve('host/index.js')}`, 'run.sh picks the Node 24 at start, past a Node 20 first on PATH, and runs the host on it');
  let noNode = '';
  try { execFileSync('/bin/sh', ['host/run.sh'], { env: { PATH: `${old}:/usr/bin:/bin`, HOME: `${inst}/nowhere` }, stdio: ['ignore', 'pipe', 'pipe'] }); } catch (err) { noNode = `exit ${err.status}: ${String(err.stderr)}`; }
  // Homebrew's node@24 is found wherever HOME points, so on a machine that has one this row has nothing to say.
  if (['/opt/homebrew/opt/node@24/bin/node', '/usr/local/opt/node@24/bin/node'].some((f) => existsSync(f))) console.log('  - (a Homebrew node@24 is installed here: "no Node 24" cannot be staged)');
  else assert(/^exit 1: no Node 24 found/.test(noNode) && /not started/.test(noNode), `and with no Node 24 it starts nothing and says why in the log — ${noNode.trim().split('\n')[0]}`);
  writeFileSync(`${instBin}/node20`, '#!/bin/sh\necho 20\n');
  chmodSync(`${instBin}/node20`, 0o755);
  let refusal = '';
  try { install([], { ORCH_NODE: `${instBin}/node20` }); } catch (err) { refusal = String(err.stderr ?? ''); }
  assert(/^ORCH_NODE is .*node20, which is not Node 24/.test(refusal), `and a Node of another major is refused, in words, before anything is written — ${refusal.trim()}`);

  /* ── Windows: what a desk's tools start outlives the desk, as on a Mac (0.19.9) ──
   * A Bash tool's background command outlives its bash, so taskkill /T
   * from the desk's Claude Code never reaches it (measured on 2.1.346: a
   * `&` and a run_in_background). P18 put each desk in a Job object to end
   * it; costmo ruled it back to 0.19.8's behaviour (host/deskjob.js). The
   * stand-in starts one the same way, a Git Bash `sleep &`, and says its
   * Windows pid. Real processes, so only on Windows, and only where Git
   * Bash is. */
  console.log('\n  Windows: what a desk\'s tools start outlives the desk, as on a Mac');
  if (process.platform === 'win32' && existsSync('C:/Program Files/Git/bin/bash.exe')) {
    const { Agent } = await import('../host/agent.js');
    const J = await import('../host/deskjob.js');
    const { endLeftover, leftoverDesks } = await import('../host/claude.js');
    const box = `${FIX}/p18`;
    mkdirSync(box, { recursive: true });
    // Starts `sleep` in the background, writes its pid, and stays until its
    // input closes, or leaves at once with P18_LEAVE set.
    writeFileSync(`${box}/stand.mjs`, `import { spawnSync } from 'node:child_process';
import { writeFileSync, existsSync } from 'node:fs';
const out = process.env.P18_OUT;
// Only once the test says go: a real Claude Code runs no tool in its first
// second.
while (!existsSync(out + '.go')) await new Promise((r) => setTimeout(r, 50));
spawnSync('C:/Program Files/Git/bin/bash.exe', ['-c', 'sleep 300 >/dev/null 2>&1 & cat /proc/$!/winpid > "$0"', out.replace(/\\\\/g, '/')], { windowsHide: true });
if (process.env.P18_LEAVE) process.exit(0);
process.stdin.resume();
process.stdin.on('end', () => process.exit(0));
`);
    // In the suite's own stand-in form, which check-host's preload starts as
    // node itself, so the desk's pid is the stand-in's.
    writeFileSync(`${box}/claude`, `#!/bin/sh\nexec ${JSON.stringify('node')} ${JSON.stringify(`${box}/stand.mjs`)} "$@"\n`);
    // A Claude Code started through something else (cmd.exe for a .cmd
    // install, or a wrapper): the host's pid is the wrapper's, the roster's
    // Claude Code's own. The wrapper starts the stand-in and says its pid.
    writeFileSync(`${box}/wrap.mjs`, `import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
const c = spawn(process.execPath, [${JSON.stringify(`${box}/stand.mjs`)}, ...process.argv.slice(2)], { stdio: 'inherit', windowsHide: true });
writeFileSync(process.env.P18_OUT + '.cc', String(c.pid));
c.on('exit', (code) => process.exit(code ?? 0));
`);
    writeFileSync(`${box}/claude-wrapped`, `#!/bin/sh\nexec ${JSON.stringify('node')} ${JSON.stringify(`${box}/wrap.mjs`)} "$@"\n`);
    const alivePid = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
    let n = 0;
    const desk = async ({ leave = false, wrapped = false } = {}) => {
      const out = `${box}/sleep-${++n}.pid`;
      const a = new Agent({ cwd: box, claude: `${box}/${wrapped ? 'claude-wrapped' : 'claude'}`, env: { ...process.env, P18_OUT: out, P18_LEAVE: leave ? '--leave' : '' } });
      a.start();
      // A real Claude Code runs no tool in its first second.
      await sleep(1500);
      writeFileSync(`${out}.go`, '');
      const sleepPid = await until(() => { try { const v = Number(readFileSync(out, 'utf8').trim()); return v > 0 ? v : null; } catch { return null; } }, 15000);
      const cc = wrapped ? Number(readFileSync(`${out}.cc`, 'utf8')) : a.pid;
      return { a, sleepPid, cc, out, exit: new Promise((r) => (a.exited ? r() : a.once('exit', r))) };
    };
    const ended = (pid) => until(() => (alivePid(pid) ? null : true), 5000);
    const strays = [];
    try {
      // No desk is put in a job (costmo, 0.19.9 review: "Back to 0.19.8 =
      // Mac"): what its tools leave in the background outlives every end of
      // the desk, as on a Mac. A job was built and measured on real Claude
      // Code, and no setting gave an end on Leave and quit alone
      // (host/deskjob.js); this stand-in cannot show why, so these rows say
      // only that no job is held and nothing is ended.
      const d1 = await desk();
      strays.push(d1.sleepPid);
      eq(alivePid(d1.sleepPid), true, 'Windows, the fixture: the desk\'s background sleep runs');
      eq(await J.endDesk(d1.a.pid), 'none', 'Windows: a desk\'s Claude Code is in no job of the host\'s');
      d1.a.kill();
      await d1.exit;
      await sleep(1000);
      eq(alivePid(d1.sleepPid), true, 'Windows: a desk the host ends (a Leave, a quit, a Start new, a handoff) leaves what its tools started in the background running, as on a Mac and in 0.19.8');
      const d2 = await desk({ leave: true });
      strays.push(d2.sleepPid);
      await d2.exit;
      await sleep(1000);
      eq(alivePid(d2.sleepPid), true, 'Windows: and so does a Claude Code that ends by itself');
      // An earlier run's desk: the next run ends it by taskkill /T, and the
      // job it asks for by the desk's pid names nothing.
      const d3 = await desk();
      strays.push(d3.sleepPid);
      const left = d3.a.pid;
      d3.a.child.removeAllListeners('exit');
      const asked = J.asks;
      await endLeftover(left);
      eq(await ended(left), true, 'Windows: a leftover from an earlier run is ended');
      eq(J.asks, asked, 'Windows: and nothing is asked of the job helper, so no PowerShell is started for it (0.19.10 Q5)');
      await sleep(1000);
      eq(alivePid(d3.sleepPid), true, 'Windows: and what its tools left in the background runs on, as in 0.19.8');
      // The same through a wrapper: the earlier run recorded the wrapper's
      // pid, and the roster names Claude Code's (desktop-windows, D7c).
      const d4 = await desk({ wrapped: true });
      strays.push(d4.sleepPid, d4.cc);
      d4.a.child.removeAllListeners('exit');
      const sessions = join(process.env.ORCH_CLAUDE_HOME ?? join((await import('node:os')).homedir(), '.claude'), 'sessions');
      mkdirSync(sessions, { recursive: true });
      writeFileSync(join(sessions, `${d4.cc}.json`), JSON.stringify({ pid: d4.cc, sessionId: 'p18-wrapped', cwd: box, kind: 'interactive', entrypoint: 'sdk-cli', startedAt: Date.now() }));
      writeFileSync(`${box}/desk-pids.json`, JSON.stringify([{ pid: d4.a.pid, cwd: box, session: 'p18-wrapped', channel: 'c', agent: 'w' }]));
      const l4 = (await leftoverDesks(`${box}/desk-pids.json`)).live[0];
      eq([l4?.pid === d4.cc, l4?.spawned === d4.a.pid, d4.cc !== d4.a.pid], [true, true, true], 'Windows: a leftover started through a wrapper is Claude Code\'s pid, and the pid the earlier run started is kept beside it');
      await endLeftover(l4.pid, { job: l4.spawned });
      eq(await ended(d4.cc), true, 'Windows: and it is ended by Claude Code\'s pid, the job that pid names being none');
      rmSync(join(sessions, `${d4.cc}.json`), { force: true });
      // A kept pid Windows has given to another program, beside the same
      // conversation in that folder: never a desk unless its Claude Code
      // descends from the kept pid. A person's terminal `claude --resume`
      // there was ended by an uninstall (QA, 0.19.9's review).
      const other = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 120000)'], { stdio: 'ignore', windowsHide: true });
      const term = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 120000)'], { stdio: 'ignore', windowsHide: true });
      const sdk = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 120000)', '--', '-p', '--input-format', 'stream-json', '--permission-prompt-tool', 'stdio'], { stdio: 'ignore', windowsHide: true });
      strays.push(other.pid, term.pid, sdk.pid);
      await sleep(500);
      writeFileSync(`${box}/desk-pids.json`, JSON.stringify([{ pid: other.pid, cwd: box, session: 'q1-reused', channel: 'c', agent: 'r' }]));
      writeFileSync(join(sessions, `${term.pid}.json`), JSON.stringify({ pid: term.pid, sessionId: 'q1-reused', cwd: box, kind: 'interactive', entrypoint: 'cli', startedAt: Date.now() }));
      eq((await leftoverDesks(`${box}/desk-pids.json`)).live, [], 'Windows: a kept pid that is now another program is no leftover, though a terminal runs the same conversation in that folder');
      rmSync(join(sessions, `${term.pid}.json`), { force: true });
      writeFileSync(join(sessions, `${sdk.pid}.json`), JSON.stringify({ pid: sdk.pid, sessionId: 'q1-reused', cwd: box, kind: 'interactive', entrypoint: 'sdk-cli', startedAt: Date.now() }));
      eq((await leftoverDesks(`${box}/desk-pids.json`)).live, [], 'Windows: nor is one beside a desk-shaped Claude Code on that conversation that the kept pid did not start');
      rmSync(join(sessions, `${sdk.pid}.json`), { force: true });
      writeFileSync(join(sessions, `${term.pid}.json`), JSON.stringify({ pid: term.pid, sessionId: 'q1-own', cwd: box, kind: 'interactive', entrypoint: 'cli', startedAt: Date.now() }));
      writeFileSync(`${box}/desk-pids.json`, JSON.stringify([{ pid: term.pid, cwd: box, session: 'q1-own', channel: 'c', agent: 'r' }]));
      eq((await leftoverDesks(`${box}/desk-pids.json`)).live, [], 'Windows: and a kept pid that is now a terminal\'s Claude Code in that folder is no leftover');
      rmSync(join(sessions, `${term.pid}.json`), { force: true });
      for (const k of [other, term, sdk]) k.kill();
      // Started before its job was made, as a .cmd's cmd.exe starts Claude
      // Code at once: what the process has already started is taken too.
      const out5 = `${box}/sleep-early.pid`;
      const w5 = spawn(process.execPath, [`${box}/wrap.mjs`], { env: { ...process.env, P18_OUT: out5 }, stdio: ['pipe', 'ignore', 'ignore'], windowsHide: true, detached: true });
      const cc5 = await until(() => { try { return Number(readFileSync(`${out5}.cc`, 'utf8')) || null; } catch { return null; } }, 15000);
      await sleep(300);
      const held5 = await J.holdDesk(w5.pid);
      writeFileSync(`${out5}.go`, '');
      const sleep5 = await until(() => { try { return Number(readFileSync(out5, 'utf8')) || null; } catch { return null; } }, 15000);
      strays.push(sleep5, cc5, w5.pid);
      await J.endDesk(w5.pid);
      eq([held5, await ended(sleep5), await ended(cc5)], ['held', true, true], 'Windows: a Claude Code its wrapper started before the job was made is in the job, and so is what it starts');
      // A helper that could not start is said once, and again only after one
      // has started since (QA, 0.19.9's review, Low 3).
      J.stopHelper();
      const said = [], keepWarn = console.warn, root = process.env.SystemRoot;
      console.warn = (...a) => said.push(a.join(' '));
      try {
        process.env.SystemRoot = 'C:/nowhere-q5';
        await J.endDesk(4); await J.endDesk(4);
        const once = said.length;
        process.env.SystemRoot = root;
        const fine = await J.endDesk(4);
        process.env.SystemRoot = 'C:/nowhere-q5';
        await J.stopHelper({ keepSaid: true });
        await J.endDesk(4);
        eq([once, fine, said.length], [1, 'none', 2], 'Windows: a job helper that cannot start is said once, and again after one has started since');
      } finally { console.warn = keepWarn; process.env.SystemRoot = root; }
    } finally {
      for (const pid of strays) if (pid && alivePid(pid)) { try { execFileSync('taskkill', ['/PID', String(pid), '/F'], { windowsHide: true, stdio: 'ignore' }); } catch { /* gone */ } }
      J.stopHelper();
    }
  }

  /* ── Windows: a Claude Code installed as claude.cmd alone (0.19.9) ─────
   * An npm install puts only claude.cmd on PATH. Node will not start a .cmd
   * without a shell (EINVAL, thrown at once), and up to 0.19.9 every command
   * the host gives Claude Code but a desk's own process did so: registration
   * threw ("Cannot access 'timer' before initialization") and Take a desk
   * failed at "claude mcp add exited ? — spawn EINVAL" (core-windows,
   * measured). The host's own modules, in a process whose PATH has only a
   * claude.cmd stand-in, as the host would run them. */
  console.log('\n  Windows: a Claude Code installed as claude.cmd alone');
  if (process.platform === 'win32') {
    const npm = `${FIX}/npm-only`, bin = join(npm, 'bin');
    mkdirSync(bin, { recursive: true });
    writeFileSync(join(npm, 'fake.mjs'), `import { appendFileSync } from 'node:fs';
const a = process.argv.slice(2);
appendFileSync(${JSON.stringify(join(npm, 'argv.log'))}, JSON.stringify(a) + '\\n');
if (a[0] === 'auth') process.stdout.write('{"loggedIn": true, "authMethod": "claude.ai"}\\n');
else if (a[0] === '--version') process.stdout.write('2.1.346 (Claude Code)\\n');
else if (a[0] === 'mcp') process.stdout.write('Added HTTP MCP server orchestratinator\\n');
`);
    writeFileSync(join(bin, 'claude.cmd'), `@"${process.execPath}" "${join(npm, 'fake.mjs')}" %*\r\n`);
    const sys = join(process.env.SystemRoot || 'C:\\Windows', 'System32');
    const env = { ...process.env, PATH: `${bin};${sys}`, ORCH_NODE_BIN: process.execPath };
    delete env.ORCH_HOST_CLAUDE;
    const here = (m) => JSON.stringify(`file:///${resolve(`host/${m}`).replace(/\\/g, "/")}`);
    writeFileSync(join(npm, 'probe.mjs'), `const W = await import(${here('claude.js')});
const A = await import(${here('auth.js')});
const V = await import(${here('version.js')});
const M = await import(${here('mcp.js')});
const out = { found: W.CLAUDE };
out.signedIn = await A.signedIn().catch((e) => 'threw: ' + e.message);
out.version = await V.claudeVersion();
out.add = await M.mcpAdd(${JSON.stringify(npm)}, { url: 'http://127.0.0.1:1/mcp', channel: 'my team', agent: 'pat', key: 'k1' });
out.bad = await A.signedIn({ claude: 'nul\\u0000here' }).catch((e) => 'threw: ' + e.message);
console.log(JSON.stringify(out));
`);
    let got = {};
    try { got = JSON.parse(execFileSync(env.ORCH_NODE_BIN, [join(npm, 'probe.mjs')], { env, cwd: process.cwd(), encoding: 'utf8', windowsHide: true, timeout: 60000 }).trim().split('\n').pop()); } catch (e) { got = { error: String(e.stderr || e.message).slice(0, 300) }; }
    eq(/claude\.cmd$/i.test(String(got.found)), true, `Windows, the fixture: with only claude.cmd on PATH the host finds it (${got.found ?? got.error})`);
    eq(got.signedIn, true, 'Windows: the host reads a claude.cmd install as signed in');
    eq(got.version, '2.1.346', 'Windows: and reads its version');
    eq(got.add, { ok: true }, 'Windows: and binds a folder through it (claude mcp add)');
    const said = existsSync(join(npm, 'argv.log')) ? readFileSync(join(npm, 'argv.log'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : [];
    eq(said.find((a) => a[0] === 'mcp'), ['mcp', 'add', '-s', 'local', '--transport', 'http', 'orchestratinator', 'http://127.0.0.1:1/mcp', '-H', 'X-Channel: my team', '-H', 'X-Agent: pat', '-H', 'X-Orchestratinator-Key: k1'], 'Windows: with every argument arriving whole through cmd.exe, a space in one included');
    eq(got.bad, null, 'Windows: a Claude Code that cannot be started at all reads as "could not say", not as a failed registration');

    // The shim npm writes (cmd-shim, read off 2.1.353's install with npm
    // 11.19.1): its last line runs what the package's bin names, and the host
    // starts that itself. The claude.cmd above is not one of npm's, so it
    // went through cmd.exe; these do not.
    const head = '@ECHO off\r\nGOTO start\r\n:find_dp0\r\nSET dp0=%~dp0\r\nEXIT /b\r\n:start\r\nSETLOCAL\r\nCALL :find_dp0\r\n';
    const pkg = join(npm, 'shim', 'node_modules', '@anthropic-ai', 'claude-code');
    mkdirSync(join(pkg, 'bin'), { recursive: true });
    // A package whose bin is a script: node, then the script.
    copyFileSync(join(npm, 'fake.mjs'), join(pkg, 'cli.mjs'));
    writeFileSync(join(npm, 'shim', 'claude.cmd'), `${head}\r\nIF EXIST "%dp0%\\node.exe" (\r\n  SET "_prog=%dp0%\\node.exe"\r\n) ELSE (\r\n  SET "_prog=node"\r\n  SET PATHEXT=%PATHEXT:;.JS;=;%\r\n)\r\n\r\nendLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\node_modules\\@anthropic-ai\\claude-code\\cli.mjs" %*\r\n`);
    rmSync(join(npm, 'argv.log'), { force: true });
    const viaNpm = { ...env, PATH: `${join(npm, 'shim')};${dirname(process.execPath)};${sys}` };
    let got2 = {};
    try { got2 = JSON.parse(execFileSync(env.ORCH_NODE_BIN, [join(npm, 'probe.mjs')], { env: viaNpm, cwd: process.cwd(), encoding: 'utf8', windowsHide: true, timeout: 60000 }).trim().split('\n').pop()); } catch (e) { got2 = { error: String(e.stderr || e.message).slice(0, 300) }; }
    const said2 = existsSync(join(npm, 'argv.log')) ? readFileSync(join(npm, 'argv.log'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : [];
    eq([got2.signedIn, got2.version, got2.add, said2.find((a) => a[0] === 'mcp')?.[9]], [true, '2.1.346', { ok: true }, 'X-Channel: my team'], `Windows: through npm's shim for a script, the host reads it signed in, reads its version and binds through it, arguments whole (${got2.error ?? 'ran'})`);
    // And for a native exe, the shape 2.1.353 has, started detached as a
    // desk is (0.19.7): through cmd.exe that wrote nothing, so a desk could
    // not run. node.exe stands in for claude.exe (a hard link, no copy).
    const P = await import('../host/plan.js');
    try { linkSync(process.execPath, join(pkg, 'bin', 'node.exe')); } catch { copyFileSync(process.execPath, join(pkg, 'bin', 'node.exe')); }
    writeFileSync(join(npm, 'shim', 'exe.cmd'), `${head}"%dp0%\\node_modules\\@anthropic-ai\\claude-code\\bin\\node.exe"   %*\r\n`);
    const [f3, a3, o3] = P.claudeCommand(join(npm, 'shim', 'exe.cmd'), ['-e', 'process.stdin.once("data", (d) => console.log(process.pid + " " + d))'], { stdio: ['pipe', 'pipe', 'ignore'], detached: true });
    const c3 = spawn(f3, a3, o3);
    let out3 = '';
    c3.stdout.on('data', (d) => { out3 += d; });
    c3.stdin.end('hello');
    await new Promise((r) => { c3.on('exit', r); c3.on('error', r); });
    eq(out3.trim(), `${c3.pid} hello`, 'Windows: through npm\'s shim for an exe, started detached as a desk is, the process the host holds is the program itself, and its pipes reach it');
    // A desk's own process (Agent) through the shim: its pid is the one the
    // program says, which is what the roster names (claude.exe's own pid
    // writes ~/.claude/sessions/<pid>.json), so the floor reads it as its own.
    writeFileSync(join(pkg, 'cli.mjs'), `import { writeFileSync } from 'node:fs';\nwriteFileSync(${JSON.stringify(join(npm, 'desk.pid'))}, String(process.pid));\nprocess.stdin.resume();\nprocess.stdin.on('end', () => process.exit(0));\n`);
    const { Agent } = await import('../host/agent.js');
    const d = new Agent({ cwd: npm, claude: join(npm, 'shim', 'claude.cmd'), env: { ...process.env, PATH: viaNpm.PATH } });
    d.start();
    const said3 = await until(() => { try { return Number(readFileSync(join(npm, 'desk.pid'), 'utf8')) || null; } catch { return null; } }, 15000);
    eq([said3 > 0, said3 === d.pid], [true, true], 'Windows: a desk through npm\'s shim is Claude Code\'s own pid, as on a native install');
    d.kill();
    // Not one of npm's shapes, or a target not on disk: cmd.exe, as before.
    writeFileSync(join(npm, 'shim', 'gone.cmd'), `${head}"%dp0%\\node_modules\\nowhere\\claude.exe"   %*\r\n`);
    eq([P.spawnPlan(join(npm, 'shim', 'gone.cmd'), ['x'], null)[0], P.spawnPlan(join(bin, 'claude.cmd'), ['x'], null)[0]], ['cmd.exe', 'cmd.exe'], 'Windows: a shim whose target is not on disk, or that is not npm\'s, still runs through cmd.exe');
  }

  /* ── Windows: the supervisor Task Scheduler starts ──────────────────────────
   * Task Scheduler restarts nothing that exits and stops a task by killing it
   * (pc-developer, Windows 11, 2026-11-20), so host/supervise.mjs restarts
   * the host and stops it by asking over the IPC channel. Neither is
   * Windows-only code, so both run here. Each host below serves a folder
   * with no desks in it, so it touches nothing the suite's own host has. */
  console.log('\n  the supervisor Windows runs the host under');
  {
    const supHome = `${inst}/sup-home`;
    const empty = `${inst}/sup-empty`;
    mkdirSync(`${supHome}/.orchestratinator`, { recursive: true });
    mkdirSync(empty, { recursive: true });
    const supLog = `${supHome}/.orchestratinator/log/host.log`;
    const stopFile = `${supHome}/.orchestratinator/host.stop`;
    const readLog = () => { try { return readFileSync(supLog, 'utf8'); } catch { return ''; } };
    // The one-supervisor lock (task 348 F3), at a short path: a socket path
    // under the fixture is longer than the system takes.
    const supLock = join(process.env.TMPDIR || tmpdir(), `orch-sup-${process.pid}.sock`);
    const supEnv = (env) => ({ PATH: process.env.PATH, HOME: supHome, TMPDIR: process.env.TMPDIR ?? '/tmp', ORCH_HOST_CONFIG: '/nonexistent/host.json', ORCH_SUPERVISE_RESTART_MS: '300', ORCH_SUPERVISE_LOCK: supLock, ...env });
    const supervise = (env) => spawn(process.execPath, ['host/supervise.mjs'], { env: supEnv(env), stdio: 'ignore' });

    // A host that cannot start (no board named anywhere) exits, and is started again.
    const crashing = supervise({ ORCH_HOST_ROOTS: empty });
    const restarted = await until(() => ((readLog().match(/supervisor: started the host/g) ?? []).length >= 2 ? true : null), 15000);
    assert(restarted, `a host that exits is started again (${(readLog().match(/supervisor: started the host/g) ?? []).length} starts)`);
    assert(/supervisor: the host exited \(code \d+\); starting it again/.test(readLog()), 'and the log says it exited and is being started again');
    writeFileSync(stopFile, 'stop');
    const crashExit = await Promise.race([new Promise((d) => crashing.once('exit', (code) => d(code))), sleep(10000).then(() => 'still running')]);
    eq(crashExit, 0, 'the stop file stops the supervisor, with exit 0');
    eq(existsSync(stopFile), false, 'and it takes the stop file away, so the next start is not stopped by it');
    if (crashExit === 'still running') crashing.kill('SIGKILL');

    // A host that is running is asked, over IPC, and leaves on its own.
    writeFileSync(supLog, '');
    const running = supervise({ ORCH_URL: HOST, ORCH_AUTH_TOKEN: KEY, ORCH_HOST_ROOTS: empty, ORCH_HOST_ID: 'host-test-sup', ORCH_HOST_NAME: 'Supervised' });
    const up = await until(async () => ((await (await json('/api/floor/folders')).json()).hosts.find((h) => h.host_id === 'host-test-sup')?.live ? true : null), 20000);
    assert(up, 'the fixture: the supervised host registers with the board');
    // A second supervisor while one runs (Task Scheduler's Start after an End
    // that killed only conhost, task 348 F3): it starts nothing, and says so.
    const second = supervise({ ORCH_URL: HOST, ORCH_AUTH_TOKEN: KEY, ORCH_HOST_ROOTS: empty, ORCH_HOST_ID: 'host-test-sup', ORCH_HOST_NAME: 'Supervised' });
    const secondExit = await Promise.race([new Promise((d) => second.once('exit', (code) => d(code))), sleep(10000).then(() => 'still running')]);
    eq(secondExit, 0, 'a second supervisor for the same host exits at once, rather than start a second host');
    assert(/another supervisor already runs this host/.test(readLog()), 'and says why in the log');
    eq((readLog().match(/supervisor: started the host/g) ?? []).length, 1, 'and only the first one\'s host was started');
    if (secondExit === 'still running') second.kill('SIGKILL');
    writeFileSync(stopFile, 'stop');
    const t0 = Date.now();
    const runExit = await Promise.race([new Promise((d) => running.once('exit', (code) => d(code))), sleep(30000).then(() => 'still running')]);
    eq(runExit, 0, `asked to stop, the supervisor exits 0 (in ${Date.now() - t0}ms)`);
    const said = readLog();
    assert(/supervisor: asked to stop; telling the host/.test(said) && /supervisor: stopped/.test(said), 'having told the host and said it stopped');
    assert(!/did not leave in time/.test(said), 'and the host left on its own, told over the channel, rather than being ended');
    assert(!/the host exited \(code \d+\); starting it again/.test(said), 'and nothing was started again after the stop');
    if (runExit === 'still running') running.kill('SIGKILL');

    // Its parent gone (Task Scheduler's End kills conhost and nothing under
    // it): the supervisor stops the host properly and leaves.
    writeFileSync(supLog, '');
    const parentEnv = { ...supEnv({ ORCH_URL: HOST, ORCH_AUTH_TOKEN: KEY, ORCH_HOST_ROOTS: empty, ORCH_HOST_ID: 'host-test-sup2', ORCH_HOST_NAME: 'Supervised 2' }) };
    const parent = spawn(process.execPath, ['-e', `const c = require('child_process').spawn(process.execPath, ['host/supervise.mjs'], { stdio: 'ignore', detached: true }); console.log(c.pid); setInterval(() => {}, 1000);`], { env: parentEnv, stdio: ['ignore', 'pipe', 'ignore'] });
    const supPid = await new Promise((d) => parent.stdout.once('data', (b) => d(Number(String(b).trim()))));
    const up2 = await until(async () => ((await (await json('/api/floor/folders')).json()).hosts.find((h) => h.host_id === 'host-test-sup2')?.live ? true : null), 20000);
    assert(up2, 'the fixture: a supervisor started by a process of its own runs its host');
    parent.kill('SIGKILL');
    const supGone = await until(() => { try { process.kill(supPid, 0); return null; } catch { return true; } }, 30000);
    assert(supGone && /the process that started this supervisor is gone/.test(readLog()) && /supervisor: stopped/.test(readLog()), 'when the process that started it is killed, it stops its host properly and leaves');
    if (!supGone) { try { process.kill(supPid, 'SIGKILL'); } catch { /* gone */ } }
  }

  /* ── what the host log says ─────────────────────────────────────────────────
   * Issue #5. The log is one append-only file under launchd, and on 2026-11-03
   * it held 7,379 failure lines without a time among them, each reading
   * `fetch failed` or "The operation was aborted due to timeout" — countable,
   * but never lined up with the board's own log for the same minutes, and
   * never put against a route. Step 1: every line carries a UTC time. Step 2:
   * a failed request names its method, URL, what failed and how long it
   * waited. Run against a stand-in board in this process, so each way a
   * request fails is one the case chose, and the backoff and the events
   * requeue are asserted beside it: this round adds evidence, not behaviour. */

  /* 0.19.5 (QA's 0.19.3 review): every guest host of an app shared
   * guest-hosts/handed.json, keyed with no board, so two boards with an agent
   * of the same name cleared each other's handoff. One file a config now, and
   * a guest host's first read after the update is the shared file's. */
  console.log('\n  which file keeps a host\'s handoffs');
  {
    const gdir = `${FIX}/handed-files/guest-hosts`;
    // Expected paths are built with join, as the host builds them: on Windows it answers with a backslash (core-windows, task 585).
    mkdirSync(gdir, { recursive: true });
    eq([handedFileFor('/x/.orchestratinator/host.json'), handedFileFor(`${gdir}/b1.json`), handedFileFor(`${gdir}/b2.json`)],
      [join('/x/.orchestratinator', 'handed.json'), join(gdir, 'b1.handed.json'), join(gdir, 'b2.handed.json')],
      'the installed host keeps handed.json; each guest host a file of its own, named for its board');
    const one = handedFiles(`${gdir}/b1.json`);
    const two = handedFiles(`${gdir}/b2.json`);
    writeFileSync(`${gdir}/handed.json`, JSON.stringify({ 'ch|dev': { id: 'old-1', at: 1 } }));
    eq([one.readFrom(), two.readFrom()], [join(gdir, 'handed.json'), join(gdir, 'handed.json')], 'a guest host with no file of its own yet reads the shared one: the update forgets no handoff');
    writeFileSync(one.file, JSON.stringify({ 'ch|dev': { id: 'b1-conv', at: 2 } }));
    eq([one.readFrom(), two.readFrom()], [one.file, join(gdir, 'handed.json')], 'once it has its own it reads only that, and the other board\'s host still reads the shared one');
    eq(JSON.parse(readFileSync(`${gdir}/handed.json`, 'utf8'))['ch|dev'].id, 'old-1', 'and an agent of the same name on another board keeps its entry');
    const set = handedFiles(`${gdir}/b1.json`, `${FIX}/handed-files/forced.json`);
    eq([set.file, set.readFrom()], [`${FIX}/handed-files/forced.json`, `${FIX}/handed-files/forced.json`], 'ORCH_HANDED_FILE is the one file, read and written, with no shared fallback');
    eq(handedFiles('/x/.orchestratinator/host.json').readFrom(), join('/x/.orchestratinator', 'handed.json'), 'the installed host has no fallback: its own file was the shared name');
  }

  /* Issue #31, in-process: how long an attachment is kept. Claude Code's own
   * cleanupPeriodDays, 30 when unset or unreadable, never under a day. */
  console.log('\n  how long an attachment is kept');
  {
    const sdir = `${FIX}/retention`;
    mkdirSync(sdir, { recursive: true });
    const settings = (v) => { writeFileSync(`${sdir}/settings.json`, v === undefined ? '{}' : JSON.stringify({ cleanupPeriodDays: v })); return `${sdir}/settings.json`; };
    eq([retentionDays(settings(undefined)), retentionDays(settings(7)), retentionDays(settings(0)), retentionDays(settings('x')), retentionDays(`${sdir}/none.json`)],
      [30, 7, 1, 30, 30], 'Claude Code\'s cleanupPeriodDays when set, 30 when it is not, and never less than a day');
    const udir = `${FIX}/sweep`;
    const old = 'aaaaaaaaaaaa1111', fresh = 'bbbbbbbbbbbb2222';
    for (const id of [old, fresh]) { mkdirSync(`${udir}/${id}`, { recursive: true }); writeFileSync(`${udir}/${id}/f.txt`, id); }
    mkdirSync(`${udir}/Not-an-upload`, { recursive: true });
    const t = (Date.now() - 8 * 86400_000) / 1000;
    utimesSync(`${udir}/${old}`, t, t);
    utimesSync(`${udir}/Not-an-upload`, t, t);
    eq(sweepUploads({ dir: udir, days: 7 }), 1, 'a sweep removes what is older than the retention');
    eq([existsSync(`${udir}/${old}`), existsSync(`${udir}/${fresh}`), existsSync(`${udir}/Not-an-upload`)], [false, true, true],
      'and leaves what is younger, and anything in the folder that is not an upload of its own');
    eq(withAttachments('', ['/u/a b.png']), `${ATTACHED_HEADER}\n- /u/a b.png`, 'a message of files alone is the list alone');
    // What a message held for its file is named by (0.19.5). Another
    // operator's files alone arrive as the board's "From <name>:" line and
    // nothing after, and named by that line the sender's bubble found no
    // note (desktop-windows, 13260).
    const hf = [{ id: 'f_9', name: 'a b.png' }, { id: 'f_10', name: 'c.png' }];
    eq([heldNoteText('', hf), heldNoteText('   ', hf), heldNoteText('look', hf), heldNoteText(' look \n', hf)], ['f_9/a b.png', 'f_9/a b.png', 'look', 'look'],
      'a held message is named by its words, and files alone by the first file\'s id and name');
    eq([heldNoteText('From Gail:\n\n', hf), heldNoteText('From Gail:\n\n  ', hf), heldNoteText('From a guest:\n\n', [hf[1]])], ['f_9/a b.png', 'f_9/a b.png', 'f_10/c.png'],
      'another operator\'s files alone, which arrive as the board\'s "From <name>:" line and nothing after, are named by the file too');
    eq([heldNoteText('From Gail:\n\nlook', hf), heldNoteText('From Gail:\n\nnudge', hf), heldNoteText('From qa (Gail\'s agent):\n\nA file: c.png (4 B).', hf)],
      ['From Gail:\n\nlook', 'From Gail:\n\nnudge', 'From qa (Gail\'s agent):\n\nA file: c.png (4 B).'], 'their words stay as the board sent them, and so does an agent\'s send_file');
    eq([heldNoteText('From me:', hf), heldNoteText('From here:\nmore', hf)], ['From me:', 'From here:\nmore'], 'and words a person typed that begin "From" are words: only the board\'s own line, blank line and all, is not');
    eq([heldNoteText('', [{ name: 'old.png' }]), heldNoteText('', []), heldNoteText(null, null)], ['old.png', '', ''], 'a file with no id is named by its name, and nothing by nothing');

    // QA, PR #58 Info 3: two of fetchUpload's claims, against a board of a
    // few lines. A body that ends short of its length is never put where the
    // agent is told to look. (Node's fetch throws on it before fetchUpload's
    // own size check runs, measured: that check is a second guard, so this
    // row is about the outcome, whichever guard takes it.) And a file sent
    // again is kept from that send: its folder's time moves, so a sweep at
    // the retention leaves it.
    const fdir = `${FIX}/fetch-unit`;
    let served = 0;
    const tiny = http.createServer((req, res) => { served++; res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': '5' }); res.end('hello'); });
    await new Promise((r) => tiny.listen(0, '127.0.0.1', r));
    const short = net.createServer((sock) => sock.once('data', () => sock.end('HTTP/1.1 200 OK\r\ncontent-type: application/octet-stream\r\ncontent-length: 10\r\nconnection: close\r\n\r\nabcd')));
    await new Promise((r) => short.listen(0, '127.0.0.1', r));
    // 0.19.8 O3a: a body sent with no content-length (chunked) is whole.
    const chunked = http.createServer((req, res) => { res.writeHead(200, { 'content-type': 'application/octet-stream' }); res.write('hel'); res.end('lo'); });
    await new Promise((r) => chunked.listen(0, '127.0.0.1', r));
    try {
      const nid = 'chunkedcccc3333';
      const got = await fetchUpload({ url: `http://127.0.0.1:${chunked.address().port}`, token: KEY, hostId: 'h', file: { id: nid, name: 'whole.bin' }, dir: fdir }).then((p) => readFileSync(p, 'utf8'), (e) => e.message);
      eq(got, 'hello', 'a file the board sends with no content-length arrives whole, not "short of 0 bytes"');
    } finally { chunked.close(); }
    try {
      const sid = 'shortaaaa1111';
      const why = await fetchUpload({ url: `http://127.0.0.1:${short.address().port}`, token: KEY, hostId: 'h', file: { id: sid, name: 'cut.bin' }, dir: fdir }).then(() => null, (e) => e.message);
      assert(/^cut\.bin did not arrive whole/.test(why ?? ''), `a file that arrives short is refused — ${why}`);
      eq([existsSync(`${fdir}/${sid}/cut.bin`), existsSync(`${fdir}/${sid}/cut.bin.part`)], [false, false], 'and nothing of it is left where the agent would be told to look');
      const rid = 'resendbbbb2222';
      const url = `http://127.0.0.1:${tiny.address().port}`;
      const first = await fetchUpload({ url, token: KEY, hostId: 'h', file: { id: rid, name: 'again.txt' }, dir: fdir });
      const old = (Date.now() - 8 * 86400_000) / 1000;
      utimesSync(`${fdir}/${rid}`, old, old);
      const second = await fetchUpload({ url, token: KEY, hostId: 'h', file: { id: rid, name: 'again.txt' }, dir: fdir });
      eq([first === second, served], [true, 1], 'a file sent again is the same file, not fetched twice');
      eq([sweepUploads({ dir: fdir, days: 7 }), existsSync(second)], [0, true], 'and it is kept from that send: a sweep at the retention leaves it');
    } finally {
      tiny.close(); short.close();
    }
  }

  console.log('\n  what the host log says');
  const STAMP = /^\[host\] (\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z) /;
  const timedLines = (out, from, to) => {
    const lines = out.split('\n').filter(Boolean);
    const bad = lines.filter((l) => {
      const m = STAMP.exec(l);
      return !m || Date.parse(m[1]) < from - 1000 || Date.parse(m[1]) > to + 1000;
    });
    return lines.length && !bad.length ? true : `${lines.length} lines, untimed or out of range: ${JSON.stringify(bad.slice(0, 2))}`;
  };

  // The lines a host writes before it stops on an error are console.error,
  // not log/warn — the issue's :1626–1707.
  deskAt(`${boards}/two`, 'board-b', 'http://127.0.0.1:9922');
  let from = Date.now();
  const splitAgain = await runHost(boards);
  eq([splitAgain.code, /different boards/.test(splitAgain.out), timedLines(splitAgain.out, from, Date.now())], [1, true, true],
    'every line a host writes as it stops on an error carries the time it was written, in UTC');
  rmSync(`${boards}/two`, { recursive: true, force: true });

  // A stack trace is one call and many lines; each of them is the host's.
  const L = await import('../host/log.js').catch(() => ({}));
  eq(L.stamp?.(['fatal:', 'Error: gone\n    at main (index.js:1:1)'], new Date(0)),
    '[host] 1970-01-01T00:00:00.000Z fatal: Error: gone\n[host] 1970-01-01T00:00:00.000Z     at main (index.js:1:1)',
    'and a message of several lines is tagged and timed on every one of them');

  // Nothing listening: the socket's own refusal, said as one.
  from = Date.now();
  const noBoard = await runHost(emptyRoot, { ORCH_URL: 'http://127.0.0.1:9911', ORCH_AUTH_TOKEN: 'k', until: /retrying in 2s/ });
  eq(timedLines(noBoard.out, from, Date.now()), true, 'so does every line of a running host, its failures among them');
  assert(/POST http:\/\/127\.0\.0\.1:9911\/api\/host\/register refused \(ECONNREFUSED\) after \d+ms; retrying in 1s/.test(noBoard.out),
    'a refused request names its method, its board and path, that it was refused and how long it waited');
  eq([...noBoard.out.matchAll(/retrying in (\d+)s/g)].map((m) => Number(m[1])).slice(0, 2), [1, 2], 'and the backoff after it is what it was');

  // A board that does what each case says, one route at a time: a status
  // code, `hang` (never answers), `drop` (closes the socket), `not-json`.
  // An array is a queue, used up one request at a time; empty, it answers.
  const stand = { seen: [], hand: [] };
  const board = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => {
      const route = req.url.split('?')[0].replace('/api/host/', '');
      stand.seen.push({ route, url: req.url, body });
      const how = Array.isArray(stand[route]) ? stand[route].shift() : stand[route];
      if (how === 'hang') return;
      if (how === 'drop') { req.socket.destroy(); return; }
      const send = (status, text) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(text); };
      if (typeof how === 'number') { send(how, '{}'); return; }
      if (how === 'not-json') { send(200, '<html>'); return; }
      const reply = route === 'register' ? { ok: true, desks: [] } : route === 'work' ? { work: stand.hand.splice(0) } : { ok: true };
      // The real work route holds the poll; this one only slows it enough
      // that a host with nothing to do is not a tight loop.
      setTimeout(() => send(200, JSON.stringify(reply)), route === 'work' ? 150 : 0);
    });
  });
  await new Promise((r) => board.listen(0, '127.0.0.1', r));
  const BOARD = `http://127.0.0.1:${board.address().port}`;
  const BOARD_RE = BOARD.replace(/[.:/]/g, (c) => `\\${c}`);
  const against = (behaviour, marker) => {
    Object.assign(stand, { seen: [], hand: [], register: undefined, work: undefined, events: undefined, unregister: undefined }, behaviour);
    return runHost(emptyRoot, { ORCH_URL: BOARD, ORCH_AUTH_TOKEN: 'k', ORCH_REQUEST_TIMEOUT_MS: '300', until: marker });
  };

  const hung = await against({ register: 'hang' }, /retrying in 1s/);
  const hungAt = new RegExp(`POST ${BOARD_RE}\\/api\\/host\\/register timed out after (\\d+)ms \\(limit 300ms\\); retrying in 1s`).exec(hung.out);
  assert(!!hungAt && Number(hungAt[1]) >= 300, 'a request the board never answers names itself, says it timed out, after how long, and against what limit');

  const status = await against({ register: 503 }, /retrying in 1s/);
  assert(new RegExp(`POST ${BOARD_RE}\\/api\\/host\\/register → 503 after \\d+ms; retrying in 1s`).test(status.out),
    'a refusal by status names the board as well as the path, and how long it took');

  const polled = await against({ work: 500 }, /retrying in 2s/);
  // The poll names its run (`boot`, takeHostWork's guarantee; milestone
  // audit 2026-11-17, finding 4), so the line ends on it.
  assert(new RegExp(`GET ${BOARD_RE}\\/api\\/host\\/work\\?host_id=[^ ]+&wait=1&boot=[0-9a-f-]{36} → 500 after \\d+ms; retrying in 1s`).test(polled.out),
    'the work poll is told apart from the register that shares its warning, and names the run of the host it is');
  eq(stand.seen.map((s) => s.route).slice(0, 4), ['register', 'work', 'register', 'work'],
    'and a failed poll still re-registers before the next, as it did');

  const dropped = await against({ register: 'drop' }, /retrying in 1s/);
  const droppedLine = dropped.out.split('\n').find((l) => /retrying in 1s/.test(l)) ?? '';
  assert(new RegExp(`POST ${BOARD_RE}\\/api\\/host\\/register failed \\(UND_ERR_SOCKET: other side closed\\) after \\d+ms`).test(droppedLine) && !/refused/.test(droppedLine),
    'a socket the board closed is named by its own code — not called a refusal');

  const garbled = await against({ register: 'not-json' }, /retrying in 1s/);
  assert(new RegExp(`POST ${BOARD_RE}\\/api\\/host\\/register → 200, body failed \\(SyntaxError: [^)]*\\) after \\d+ms`).test(garbled.out),
    'and a 200 whose body is not JSON says so, rather than a parse error naming nothing');

  // The two that need the host kept running past its first failure: started
  // here rather than through runHost, which ends a host on its marker.
  const running = (behaviour) => {
    Object.assign(stand, { seen: [], hand: [], register: undefined, work: undefined, events: undefined, unregister: undefined }, behaviour);
    const p = spawn('node', ['host/index.js'], {
      env: { ...process.env, HOME, ORCH_HOST_ROOTS: emptyRoot, ORCH_HOST_CONFIG: '/nonexistent/host.json',
        ORCH_HOST_CLAUDE: `${FIX}/claude`, ORCH_URL: BOARD, ORCH_AUTH_TOKEN: 'k' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { out += d; });
    const exited = new Promise((r) => p.on('exit', r));
    return {
      out: () => out,
      stop: async (signal = 'SIGKILL') => { p.kill(signal); await Promise.race([exited, sleep(5000)]); try { p.kill('SIGKILL'); } catch { /* gone */ } return out; },
    };
  };

  // The events warn (:621) is the relay's, not the loop's. A `recent` asks
  // for one `history` event with no desk needed, and the first batch is refused.
  const relaying = running({ events: [503] });
  stand.hand.push({ id: 1, kind: 'recent', payload: { request_id: 'log-events-1' } });
  const twice = await until(() => stand.seen.filter((s) => s.route === 'events' && s.body.includes('log-events-1')).length >= 2, 8000);
  const eventsOut = await relaying.stop();
  assert(new RegExp(`events not delivered \\(POST ${BOARD_RE}\\/api\\/host\\/events → 503 after \\d+ms\\); will retry with the next batch`).test(eventsOut),
    'the events warning names the request it is about');
  assert(!!twice, 'and the batch the board refused is posted again with the next one, as it was');

  // stop() unregisters, and a refusal there used to go without a word.
  const quitting = running({ unregister: 503 });
  await until(() => stand.seen.some((s) => s.route === 'work'), 8000);
  const quitOut = await quitting.stop('SIGTERM');
  assert(new RegExp(`unregister not delivered \\(POST ${BOARD_RE}\\/api\\/host\\/unregister → 503 after \\d+ms\\)`).test(quitOut),
    'and an unregister the board refused as the host stops is said too');
  board.closeAllConnections();
  board.close();
} catch (err) {
  console.error(err);
  failures++;
} finally {
  // What the host said, and what the desk recorded, when something went
  // wrong. A failure to deliver reaches the floor as an error turn, and
  // reading it beats inferring it from a missing line.
  if (failures && server) {
    try {
      const d = await turns('free');
      console.log('\n--- desk turns ---');
      for (const t of d.rows ?? []) console.log(`${t.id} ${t.role} ${JSON.stringify((t.text ?? '').slice(0, 500))}`);
    } catch { /* the board may already be gone */ }
  }
  // What Claude Code was actually sent, and what it was started with: a
  // message that "did not land" is either a record never written to it or a
  // process never started, and these two files say which without guessing.
  if (failures) {
    for (const [label, path] of [['sent to the stand-ins', STDIN_LOG], ['claude argv', `${FIX}/argv.log`]]) {
      try { if (existsSync(path)) console.log(`\n--- ${label} ---\n${readFileSync(path, 'utf8').trim().split('\n').slice(-80).join('\n')}`); } catch { /* gone */ }
    }
  }
  if (failures && hostLog.trim()) console.log(`\n--- host log ---\n${hostLog.trim()}\n----------------`);
  // The host is stopped, not killed, so it ends its desks' Claude Codes as
  // it does on a stop; a host killed outright leaves them to end when their
  // input closes. Either way none may be left.
  if (host && host.exitCode === null) {
    const gone = new Promise((done) => host.once('exit', done));
    try { host.kill('SIGTERM'); } catch { /* gone */ }
    await Promise.race([gone, sleep(20000)]);
  }
  try { host?.kill('SIGKILL'); } catch { /* gone */ }
  try { server?.kill('SIGKILL'); } catch { /* gone */ }
  // Counted before the sweep, or the sweep would hide a leak.
  console.log('\n  what the run leaves behind');
  await until(() => (standIns().length === 0 ? true : null), 8000);
  const left = standIns();
  eq(left.length, 0, `a run leaves no stand-in claude running${left.length ? ` (pids ${left.join(', ')})` : ''}`);
  sweep();
  rmDb(DB_PATH);
  rmSync(FIX, { recursive: true, force: true });
}

console.log(failures ? `\nhost: ${failures} failed` : '\nhost: all passed');
process.exit(failures ? 1 : 0);
