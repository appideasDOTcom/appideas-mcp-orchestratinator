/**
 * Add-ons, the host's half (contract board.addons; 0.20 Stage 1).
 *
 * An add-on is a folder with a manifest and, optionally, a connector: one
 * JavaScript file that speaks MCP over stdin and stdout. The board keeps
 * which add-ons there are, on which floors, and their plain settings. This
 * computer keeps the files, the sensitive settings, and runs the program.
 *
 * Or the tools are a service's own (`"server": { "type": "remote" }`): no
 * program, and a person signs in to the service instead of filling in a key.
 * The sign-in is host/addon-signin.js, speaking to the service is
 * host/addon-remote.js, and here such an add-on is one more kind of the same
 * thing: checked, called and handed to desks where a connector is.
 *
 * What the board asks arrives as one work kind, `addon`, with `{ req, op }`,
 * and each is answered by one `addon` event carrying the same `req`:
 *
 *   add     one add-on, fetched, held to what the person was shown and copied
 *           into this host's own folder, in one go (opAdd). With `list`: an
 *           archive of the public list, fetched from there. With `file`: the
 *           files somebody gave the page, fetched from the board
 *   sync    every add-on of this host as the board has it: on, floors, settings;
 *           what this host holds that is not among them goes (opSync)
 *   secret  sensitive values, fetched once from the board by a one-time token
 *   forget  sensitive values dropped
 *   remove  its files, its sensitive values and its tools on the desks, gone
 *   check   "Try again": is its connector answering, and what does it say
 *   call    one tool of its connector, for its view
 *   signin  the person pressed Sign in: the service's page, opened here (opSignIn)
 *
 * Three copies of a connector run, each started the same way (connectorCommand):
 *
 *   a desk's   started by the desk's Claude Code, which the host hands the
 *              command to as the MCP server `addon-<id>` (hand, below);
 *   our own    started here for one check or one call and ended after it;
 *   a kept one started here at the first event its manifest asks to be told
 *              of (`events`), and ended a minute after the last (Kept).
 *
 * With no add-on added nothing here makes a folder, a file or a process: the
 * store is made by the first `add`, and everything else waits for a `sync`
 * that names a row, which the board sends when a run of this host or its
 * rows are new to it and never while it has none. A registration says
 * `addons: 1` and nothing more. No kept copy is started and no event is
 * looked at while no add-on here asks to be told of one (`hears`).
 */
import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { accessSync, chmodSync, constants as fsc, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, rmdirSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { guarded } from './addon-guard.js';
import { EVENTS, envOf, everydayOf, hostOfSite, needsOf, runsUnasked, validateManifest } from './addon-manifest.js';
import { ArchiveFault, MOST_FILES, MOST_UNPACKED, unpackTgz } from './addon-tar.js';
import { Door, talk } from './addon-remote.js';
import { ADDON_NAME, KEY_NAME, openSecrets, secretsKind } from './addon-secrets.js';
import { SIGN_IN_KEY, SignIn } from './addon-signin.js';
import { writeJson } from './mcp.js';
import { bounded } from './exec.js';
import { startWords } from './claude.js';
import { log, warn } from './log.js';
import { openUrl } from './open-url.js';

/** How long a connector is given for a check (initialize, tools/list, its check tool), and for a view's call. */
export const CHECK_MS = Number(process.env.ORCH_ADDON_CHECK_MS ?? 10_000);
export const CALL_MS = Number(process.env.ORCH_ADDON_CALL_MS ?? 30_000);
/** How long Claude Code is given to answer `mcp_set_servers` (handNow). */
const SET_SERVERS_MS = Number(process.env.ORCH_ADDON_SET_MS ?? 45_000);
/** How long a desk's first message waits for its add-ons' tools to be handed over (deskStarted). */
const START_WAIT_MS = Number(process.env.ORCH_ADDON_START_WAIT_MS ?? 5000);
/** How close before a sync was made an add may have finished and still not be known to it (opSync). */
const NEW_MS = Number(process.env.ORCH_ADDON_NEW_MS ?? 2000);
/** How long a connector asked to end is given before it is killed. */
const GRACE_MS = Number(process.env.ORCH_ADDON_GRACE_MS ?? 1000);
/**
 * How long after a service could not be reached it is asked again, by the
 * host's own beat; twice as long each time, to AGAIN_MOST. A little under a
 * beat, so the first is at the next one.
 */
const AGAIN_MS = 45_000;
const AGAIN_MOST = 15 * 60_000;
/** What the board quotes of a connector's own words, at most (the contract, "what the board quotes"). */
const SAID_MAX = 160;
/** A tool's answer to a view, at most (the contract, "result"). */
const RESULT_MAX = 1024 * 1024;
/** The longest line a connector may write. Its answer is held to RESULT_MAX once it is read, and says so in its own words; this is what is read at all. */
const LINE_MOST = 16 * 1024 * 1024;
const MANIFEST_MAX = 256 * 1024;

/**
 * The kept copy's numbers (OR-5, item 4; measured as M1 on macOS, Windows
 * and Linux, 2026-12-26). Each env name is a suite's.
 *
 *   IDLE     how long after the last event the copy is ended. A start is
 *            44 ms and a copy 47 MB, so a minute holds one through a turn's
 *            events and no longer.
 *   QUEUE    events held for an add-on whose copy is not taking them; the
 *            oldest goes, and is counted.
 *   INIT     how long a new copy has to answer initialize and tools/list:
 *            a check's own limit, for the same two questions.
 *   AGAIN    how long after a copy ended by itself, or was ended for what
 *            it did, before another is started; twice as long each time, to
 *            AGAIN_MOST. One that exits at its start was started 15 times
 *            for 31 events without it (core-windows).
 *   WRITE    how much a copy may write in WRITE_MS. A line has a limit
 *            (LINE_MOST) and their number had none: one that wrote without
 *            end took a core of the host and 250 MB in a second. Twice the
 *            longest line, so an answer of that length and its check's
 *            after it both fit, and such a copy is ended in a fifth of a
 *            second.
 */
const numOf = (name, or) => { const n = Number(process.env[name]); return n > 0 ? n : or; };
export const KEPT_IDLE_MS = numOf('ORCH_ADDON_EVENT_IDLE_MS', 60_000);
export const KEPT_QUEUE = 100;
const KEPT_INIT_MS = numOf('ORCH_ADDON_EVENT_INIT_MS', 10_000);
const KEPT_AGAIN_MS = numOf('ORCH_ADDON_EVENT_AGAIN_MS', 5000);
const KEPT_AGAIN_MOST = 5 * 60_000;
/** And in one exchange (converse): a copy that wrote short lines without end and answered nothing held a core of the host for the whole of a check's 10 s, or a call's 30 (measured 2026-12-26, 158 MB at its most). */
const WRITE_MOST = 2 * LINE_MOST;
const MUCH = `it wrote more than ${WRITE_MOST / (1024 * 1024)} MB`;
const KEPT_WRITE_MOST = numOf('ORCH_ADDON_EVENT_WRITE_MOST', WRITE_MOST);
const KEPT_WRITE_MS = 10_000;
const EVENT_METHOD = 'notifications/orchestratinator/event';
const PROTOCOL = '2025-11-25';
const TOOLS_DIFFER = 'its tools differ from its manifest';
const BLANK = '***';

/**
 * Where the public list of add-ons is. The board holds the same address
 * (src/addon-list.js) and reads the index there; this computer fetches the
 * archives. It is written in both because a host is packed without src/,
 * and held to the board's by a row of test:addon-both.
 */
export const LIST_BASE = 'https://raw.githubusercontent.com/appideasDOTcom/orchestratinator-add-ons/main';
/** The most an archive may be. The board lists none larger, and no more than this is read whatever it says. */
export const ARCHIVE_MOST = 9 * 1024 * 1024;
/**
 * How long an add's files are given to arrive, counted from when the add was
 * taken up. The board waits this long for its answer and 10 s more, so an
 * add is never still arriving when the board has stopped waiting for it.
 * `ORCH_ADDON_FETCH_MS` is a test's.
 */
export const FETCH_MS = 30_000;
const VERSION = /^(0|[1-9][0-9]{0,5})\.(0|[1-9][0-9]{0,5})\.(0|[1-9][0-9]{0,5})$/;

/** A file's name in an add-on's folder: the archive reader's rule (NAME in host/addon-tar.js, which is another repository's file and exports none) and the validator's. */
const fileName = (v, held = false) => typeof v === 'string' && v.length <= 64 && /^[A-Za-z0-9_][A-Za-z0-9._-]*$/.test(v) && !v.includes('..') && (held || !/^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)|\.$/i.test(v));
const SHA256 = /^[0-9a-f]{64}$/;

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const empty = (v) => v === undefined || v === null || v === '';
const sha = (v) => createHash('sha256').update(JSON.stringify(v)).digest('hex');
const NONE = sha({});
/** Whether an add-on's tools are a service's own, reached by signing in to it. */
const isRemote = (manifest) => manifest?.server?.type === 'remote';
/** What a sign-in that did not come about is said as on its add-on's row. A no at the service, the time running out and Off are none of them: "Sign in" is all there is to say. */
const SIGNIN_SAID = ['sign_in_unsupported', 'site_not_named', 'unreachable', 'no_browser', 'failed'];

/** Whether `dir` is there, or could be made: its nearest folder that exists takes a new entry. Looks, and makes nothing. */
function canMake(dir) {
  if (typeof dir !== 'string' || !isAbsolute(dir)) return false;
  for (let at = dir; ; at = dirname(at)) {
    try {
      if (!statSync(at).isDirectory()) return false;
      accessSync(at, fsc.W_OK | fsc.X_OK);
      return true;
    } catch (err) {
      if (err?.code !== 'ENOENT' || dirname(at) === at) return false;
    }
  }
}

/** Where an add's files are unpacked before they are read: a folder beside the host's other files, named as they are. Null on a host with no folder of its own. */
const fetchedAt = (dataDir, configName = 'host') => (dataDir ? join(dataDir, configName === 'host' ? 'addon-fetched' : `${configName}.addon-fetched`) : null);

/**
 * The four things a host needs before it says it can run add-ons (the
 * contract, "the host"), read from where this one was started. Nothing is
 * made or started to find out.
 *
 *   dir      ORCH_ADDONS_DIR, else a folder beside the host's own config
 *   secrets  ORCH_ADDON_SECRETS=parent and a port to ask, else a file beside it
 *   node     ORCH_ADDON_NODE, else this process's own Node when that is one
 *   unpack   a folder beside the host's own config (fetchedAt), which nobody
 *            names: every add goes through it, so without one no add could
 *
 * Under the desktop app this process is not a Node a program can be run
 * with (Electron's helper, RunAsNode off: the canary's probeNode met the
 * same), and its secrets belong in the credential store, so there the app
 * names the first three or the host has none: a host the app gives nothing
 * is one serving a building its person joined as a guest, and an owner
 * cannot put a program on a guest's computer. A guest's host is also known
 * by its id, which the relay holds to `<operator>~…` (HOST_ID_ROUTES in src/relay.js):
 * such a host never says it, however it was started.
 */
export function seams({ env = process.env, dataDir, configName = 'host', port = null, hostId = '', versions = process.versions, execPath = process.execPath } = {}) {
  const none = (why) => ({ ok: false, why, dir: null, secrets: null, secretsFile: null, node: null });
  if (String(hostId).includes('~')) return none('a guest\'s host runs no add-ons');
  const named = ['ORCH_ADDONS_DIR', 'ORCH_ADDON_SECRETS', 'ORCH_ADDON_NODE'].filter((k) => env[k]);
  if (env.ORCH_HOST_SUPERVISOR === 'app' && named.length < 3) return none('the app named no place for add-ons');
  const own = (leaf) => (dataDir ? join(dataDir, configName === 'host' ? leaf : `${configName}.${leaf}`) : null);
  const dir = env.ORCH_ADDONS_DIR || own('addons');
  if (!canMake(dir)) return none(`no folder for add-ons can be made at ${dir ?? 'the host\'s own folder'}`);
  const unpack = fetchedAt(dataDir, configName);
  if (!canMake(unpack)) return none(`no folder to unpack an add-on in can be made at ${unpack ?? 'the host\'s own folder'}`);
  const kind = secretsKind(env);
  const secretsFile = kind === 'file' ? own('addon-secrets.json') : null;
  if (kind === 'parent' ? !port : !canMake(secretsFile ? dirname(secretsFile) : null)) return none(kind === 'parent' ? 'ORCH_ADDON_SECRETS=parent, but nothing started this process with a message port' : 'no file for sensitive settings can be made');
  let node = null;
  if (env.ORCH_ADDON_NODE) {
    try { if (isAbsolute(env.ORCH_ADDON_NODE) && statSync(env.ORCH_ADDON_NODE).isFile()) { accessSync(env.ORCH_ADDON_NODE, fsc.X_OK); node = env.ORCH_ADDON_NODE; } } catch { node = null; }
  } else if (!versions.electron && Number(String(versions.node).split('.')[0]) >= 24) node = execPath;
  if (!node) return none(env.ORCH_ADDON_NODE ? `ORCH_ADDON_NODE (${env.ORCH_ADDON_NODE}) is not a program that can be run` : 'this process is not a Node 24 a connector can be run with');
  return { ok: true, why: null, dir, secrets: kind, secretsFile, node };
}

/**
 * On Windows libuv gives every child the parent's value of eleven names it
 * finds missing from the environment it was handed (required_vars in its
 * process.c; measured on Node 24.22.3, 2026-12-25), so a connector had the
 * person's PATH, user name and folders. Each of these is handed as '',
 * which libuv leaves as it is. Two of the eleven are not: SystemRoot, which
 * Node needs to start at all and to open a socket, and USERPROFILE, whose
 * '' made os.homedir() throw (on a Mac it answers with no HOME given, so an
 * author's connector would fail on Windows alone). With these empty, fetch
 * over https and DNS work, and os.tmpdir() is SystemRoot's temp, which a
 * connector cannot write to anyway. Both copies use this one list: our own
 * (spec) and a desk's (LAUNCH).
 */
export const WINDOWS_EMPTIED = ['HOMEDRIVE', 'HOMEPATH', 'LOGONSERVER', 'PATH', 'SYSTEMDRIVE', 'TEMP', 'USERDOMAIN', 'USERNAME', 'WINDIR'];

/**
 * The command line of a connector, an argument list, built fresh each time
 * it is wanted and stored nowhere: the Node the app carries moves with an
 * update on Windows and at every launch on Linux.
 *
 * Confined by Node's own permission model, measured on 24.22.2 (0.20 Stage
 * 0, D3): no file outside its folder, no write at all, no program, worker,
 * native code or eval. Of the network, not this computer itself (host/addon-guard.js). `realDir` is the folder's real path
 * and nothing else: given `/var/…` on a Mac, where that is a link to
 * `/private/var/…`, Node refuses to read its own script and never starts
 * (ERR_ACCESS_DENIED, resource '/var').
 *
 * `net`: whether that Node holds the network behind its permissions too, as
 * Node 26 does (every connection ERR_ACCESS_DENIED without `--allow-net`,
 * read on 26.13.0). Node 24 refuses the same flag as a bad option and doesn't
 * start, so it is given only to a Node that says it knows it (netFlagOf). The
 * warning such a Node prints for it is turned off: it would be a failed
 * connector's last words on the person's screen.
 */
export const NET_FLAGS = ['--allow-net', '--disable-warning=ExperimentalWarning'];
export function connectorCommand(node, realDir, entry, { net = false } = {}) {
  return { command: node, args: ['--permission', ...(net ? NET_FLAGS : []), `--allow-fs-read=${realDir}`, '--disallow-code-generation-from-strings', ...guarded(join(realDir, entry))] };
}

/**
 * Whether a Node needs `--allow-net` to give a connector the network, asked of
 * the program itself: the one the app names (ORCH_ADDON_NODE) need not be the
 * one this host runs on. One that does not answer is taken as one that does
 * not know it, which is how a Node 24 is started, and is asked again next time.
 */
const netFlags = new Map();
export async function netFlagOf(node) {
  if (netFlags.has(node)) return netFlags.get(node);
  if (node === process.execPath && !process.versions.electron) netFlags.set(node, process.allowedNodeEnvironmentFlags.has('--allow-net'));
  else {
    const said = await bounded(node, ['-p', 'process.allowedNodeEnvironmentFlags.has("--allow-net")'], { timeout: 10_000, windowsHide: true }).then((r) => String(r.stdout).trim(), () => '');
    if (said !== 'true' && said !== 'false') return false;
    netFlags.set(node, said === 'true');
  }
  return netFlags.get(node);
}

/**
 * What stands in front of that command on a desk, where Claude Code starts
 * the connector and not this host: one line of our own that turns into the
 * connector with nothing in its environment but the names it was given.
 *
 * It is there because Claude Code starts an MCP server with its own
 * environment and the config's `env` laid over it (measured on 2.1.357,
 * 2026-12-24, a server that wrote down what it was given: HOME, PATH, USER,
 * CLAUDE_CODE_SESSION_ID, CLAUDE_CODE_MESSAGING_TOKEN and 21 more, beside
 * the one name the config set). A desk's Claude Code runs in the person's
 * own environment, started through their shell, so a connector would have
 * every key their shell exports. The contract says a connector's
 * environment holds only what its manifest names, and for our own copy the
 * host sees to that itself (`env` in converse). Nothing but this can for a
 * desk's: the names to keep are arguments, never the values, which reach it
 * in the environment as Claude Code passes them.
 *
 * `process.execve` replaces the process, so on a Mac and Linux the
 * connector is Claude Code's own child, ended by it like any server. Where
 * it refuses, the connector is its child, given its three streams, and
 * ended with it. Windows is that case: Node 24.22.3 there has
 * `process.execve` as a function that throws
 * ERR_FEATURE_UNAVAILABLE_ON_PLATFORM, so asking whether it is a function
 * left every desk's connector ended at its start (measured 2026-12-25). On
 * Windows SystemRoot is kept: Node there cannot open a socket without it,
 * and a connector always has the network.
 */
const LAUNCH = [
  'const [dir, entry, ...keep] = process.argv.slice(1);',
  `const env = process.platform === "win32" ? Object.fromEntries(${JSON.stringify(WINDOWS_EMPTIED)}.map((k) => [k, ""])) : {};`,
  'for (const k of process.platform === "win32" ? [...keep, "SystemRoot"] : keep) if (process.env[k] !== undefined) env[k] = process.env[k];',
  `const args = ["--permission", ...(process.allowedNodeEnvironmentFlags.has("--allow-net") ? ${JSON.stringify(NET_FLAGS)} : []), "--allow-fs-read=" + dir, "--disallow-code-generation-from-strings", ...${JSON.stringify(guarded(''))}.slice(0, -1), require("node:path").join(dir, entry)];`,
  'if (typeof process.execve === "function") try { process.execve(process.execPath, [process.execPath, ...args], env); } catch {}',
  'const child = require("node:child_process").spawn(process.execPath, args, { env, stdio: "inherit", windowsHide: true });',
  'child.on("error", () => process.exit(127));',
  'child.on("exit", (code) => process.exit(code ?? 1));',
  'for (const s of ["SIGTERM", "SIGINT", "SIGHUP"]) process.on(s, () => child.kill(s));',
  'process.on("exit", () => { try { child.kill(); } catch {} });',
].join('\n');

/** A connector as a desk's Claude Code is handed it: `{ type, command, args, env }`. */
export function deskServer(node, realDir, entry, env) {
  return { type: 'stdio', command: node, args: ['--no-warnings', '-e', LAUNCH, '--', realDir, entry, ...Object.keys(env)], env };
}

/** Every saved sensitive value taken out of words on their way off this computer, and the words cut. A program may print its own token. */
export function blanked(text, secrets, max = SAID_MAX) {
  let out = String(text ?? '');
  for (const s of [...secrets].filter((v) => typeof v === 'string' && v !== '').sort((a, b) => b.length - a.length)) out = out.split(s).join(BLANK);
  return out.slice(0, max);
}

const LONG = `it wrote a line longer than ${LINE_MOST / (1024 * 1024)} MB`;

class Fault extends Error {
  constructor(why, message) { super(message); this.why = why; }
}

/**
 * Give each line a connector writes to `onLine`. A line ends at "\n" and
 * nowhere else, as MCP has it. Not node:readline, which also ends one at
 * U+2028 and U+2029: JSON writes those as they are, so a tool's text with
 * one in it (it comes along with pasted text) was two halves that were not
 * JSON, and the call waited out its limit. A desk's Claude Code writes them
 * escaped (read on 2.1.357), so host/agent.js keeps readline.
 *
 * And a line has a limit. One that never ends grew until Node threw "Invalid
 * string length", which nothing here catches: a connector ended the host in
 * under a second, and again at each start, by its check (QA, 0.20's C1). Past
 * LINE_MOST nothing more is read, and `onLong` says so.
 *
 * And no more than TURN_MOST of it is read in one turn of this process's
 * loop. On Windows a pipe that is never empty is read until it is, in one
 * turn: one that wrote short lines without end held every desk here for
 * 0.5 s before its 32 MB were up (core-windows, 2026-12-26). `cut` says the
 * stream was paused for good, so it is not started again here.
 */
const TURN_MOST = 256 * 1024;
/**
 * What a line costs beside its length, in the same count: 64 KB of lines two
 * characters long is 32,000 of them, and four such reads in one turn of the
 * loop held every desk for up to two seconds.
 */
const LINE_COSTS = 32;
function linesOf(stream, onLine, onLong, cut = () => false) {
  let rest = '';
  let over = false;
  let turn = 0;
  stream.setEncoding('utf8');
  stream.on('data', (chunk) => {
    if (!turn) setImmediate(() => { const much = turn > TURN_MOST; turn = 0; if (much && !over && !cut()) stream.resume(); });
    turn += chunk.length;
    let from = 0;
    for (let at = chunk.indexOf('\n'); at !== -1 && !over; at = chunk.indexOf('\n', from)) {
      if (at > from || rest) onLine(rest + chunk.slice(from, at));
      rest = '';
      from = at + 1;
      turn += LINE_COSTS;
    }
    if (turn > TURN_MOST) stream.pause();
    if (over) return;
    rest += chunk.slice(from);
    if (rest.length <= LINE_MOST) return;
    over = true;
    rest = '';
    stream.pause();
    onLong();
  });
  stream.on('end', () => { if (rest) onLine(rest); });
}

/** A line as JSON, or null. One that does not begin as an object is not tried: a parse that throws costs a thousand times the look. */
const answerOf = (line) => { if (!/^\s*\{/.test(line)) return null; try { return JSON.parse(line); } catch { return null; } };

/**
 * One exchange with a connector of our own: started, spoken to by `talk`,
 * and ended. The whole of it has one limit.
 *
 * host/exec.js's `bounded` is the rule for a program the host waits on, and
 * this is that rule for one that is spoken to rather than run to its end
 * (execFile has no way to write a second line): at the limit it is asked to
 * stop, GRACE_MS later it is killed, and the caller is answered then whether
 * it has gone or not. A connector that will not stop never holds an answer.
 *
 * Answers what `talk` returned, or `{ ok: false, why, error, said }` with
 * `why` one of timeout, exited, spawn, protocol, and `said` the last line
 * it wrote on stderr (of an error nothing caught, the error's own line).
 */
export function converse({ command, args, env, cwd }, limitMs, talk, { graceMs = GRACE_MS, track = null } = {}) {
  return new Promise((resolve) => {
    let child;
    try { child = spawn(command, args, { cwd, env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true }); } catch (err) { resolve({ ok: false, why: 'spawn', error: err.message, said: null }); return; }
    if (!child.stdin) { child.once('error', (err) => resolve({ ok: false, why: 'spawn', error: err.message, said: null })); return; }
    track?.add(child);
    let stderr = '';
    let gone = false;
    let closed = false;
    let long = false;
    let nextId = 0;
    const waits = new Map();
    const drop = (fault) => { for (const w of waits.values()) w.reject(fault); waits.clear(); };
    const whenClosed = new Promise((done) => {
      child.once('close', () => { closed = true; track?.delete(child); done(); });
      child.once('error', (err) => { gone = true; closed = true; track?.delete(child); drop(new Fault('spawn', err.message)); done(); });
    });
    child.once('exit', (code, signal) => { gone = true; drop(new Fault('exited', `it ended (${signal ?? `code ${code}`}) before it answered`)); });
    child.stderr.on('data', (d) => { stderr = (stderr + d).slice(-4000); counted(d); });
    child.stdin.on('error', () => { /* written to after it left: its exit says so */ });
    linesOf(child.stdout, (line) => {
      const m = answerOf(line);
      const w = m && m.id !== undefined && m.method === undefined ? waits.get(m.id) : null;
      if (w) { waits.delete(m.id); w.resolve(m); }
    // Killed first and its pipe closed after, or its last words are of the pipe we closed.
    }, () => { long = true; child.once('exit', () => child.stdout.destroy()); kill('SIGKILL'); drop(new Fault('protocol', LONG)); }, () => !!long);
    // And all it writes has a limit, whatever its lines are and on either
    // stream (stdout's after linesOf, which sets the encoding): a flood on
    // stderr ran to the exchange's own limit, 235 MB of this host's memory
    // (Jira OR-29).
    let wrote = 0;
    const counted = (chunk) => {
      wrote += chunk.length;
      if (wrote <= WRITE_MOST || long) return;
      long = MUCH;
      for (const s of [child.stdout, child.stderr]) { s.pause(); child.once('exit', () => s.destroy()); }
      kill('SIGKILL');
      drop(new Fault('protocol', MUCH));
    };
    child.stdout.on('data', counted);
    const write = (o) => { try { child.stdin.write(`${JSON.stringify(o)}\n`); } catch { /* gone */ } };
    const conn = {
      request: (method, params) => new Promise((res, rej) => {
        if (gone) { rej(new Fault('exited', 'it ended before it answered')); return; }
        if (long) { rej(new Fault('protocol', long === true ? LONG : long)); return; }
        const id = ++nextId;
        waits.set(id, { resolve: res, reject: rej });
        write({ jsonrpc: '2.0', id, method, ...(params === undefined ? {} : { params }) });
      }),
      notify: (method, params) => write({ jsonrpc: '2.0', method, ...(params === undefined ? {} : { params }) }),
    };
    const kill = (sig) => { try { child.kill(sig); } catch { /* gone */ } };
    let late = false;
    const limit = setTimeout(() => { late = true; drop(new Fault('timeout', `it did not answer within ${Math.round(limitMs / 1000)}s`)); }, limitMs);
    // Its last line on stderr. Except where that is Node's own report of an
    // error nothing caught, which ends in a stack and then "Node.js v24.22.2":
    // the last line of that says nothing (seen here, as the whole of what a
    // row quoted), so the error's own line is taken, which is above the stack.
    const said = () => {
      const all = stderr.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      if (/^Node\.js v\d/.test(all.at(-1) ?? '')) return all.findLast((l) => /^[A-Za-z]*Error\b[^:]*: /.test(l)) ?? all.at(-1);
      return all.at(-1) ?? null;
    };
    Promise.resolve().then(() => talk(conn)).then((out) => out, (err) => ({ ok: false, why: err?.why ?? 'protocol', error: String(err?.message ?? err) })).then(async (out) => {
      clearTimeout(limit);
      // Ended either way: its input closed (a connector ends when stdin
      // closes), then asked, then killed.
      try { child.stdin.end(); } catch { /* gone */ }
      if (late) kill('SIGTERM');
      const asked = late ? null : setTimeout(() => kill('SIGTERM'), graceMs);
      const forced = setTimeout(() => kill('SIGKILL'), late ? graceMs : graceMs * 2);
      whenClosed.then(() => { clearTimeout(asked); clearTimeout(forced); });
      if (out?.ok) { resolve(out); return; }
      // It failed: what it last said is wanted, so it is given until the
      // kill to finish saying it, and answered for then, gone or not.
      await Promise.race([whenClosed, new Promise((r) => { setTimeout(r, (late ? graceMs : graceMs * 2) + 200); })]);
      if (!closed) warn(`a connector (pid ${child.pid}) had not ended ${graceMs} ms after it was killed; going on without it`);
      resolve({ ...out, said: said() });
    });
  });
}

/**
 * The kept copy of one add-on's connector, and the line of events to it
 * (OR-5, item 4). One of these an add-on, from its first event to its
 * Remove; the program itself comes and goes under it.
 *
 * `event` is all a desk ever reaches, and it returns at once: the event is
 * numbered, put in line, and the rest happens off the desk's path. So
 * nothing a connector does or fails to do can hold a turn:
 *
 *   it is started   behind a setImmediate, since spawn itself holds this
 *                   thread for some milliseconds;
 *   it is written   only while its pipe takes what is written
 *                   (writableNeedDrain, then 'drain'). converse's notify
 *                   writes whatever it is given, and 20,000 lines to a copy
 *                   that never read left 6 MB held here (core-windows). The
 *                   line of KEPT_QUEUE holds the rest, the oldest dropped;
 *   it never reads  the line fills, and the count of what fell off goes as
 *                   `dropped` on the next one that is delivered;
 *   it exits        nothing is tried again. What was written to a copy that
 *                   then died cannot be counted, so `seq` is how a loss is
 *                   seen: it goes up by one for every event of this add-on,
 *                   and goes on across copies;
 *   it never opens  ended at KEPT_INIT_MS;
 *   it floods       ended at KEPT_WRITE_MOST, or at one line over LINE_MOST;
 *   EPIPE           its stdin has an 'error' listener, or a write to one
 *                   that left ends the host.
 *
 * Ended by pid: its input closed, SIGTERM a grace later, SIGKILL a grace
 * after that; at once for one that floods. Never `detached`: on Windows
 * that takes a child out of the job that ends it with a killed host
 * (core-windows). And that it was ended here is this object's own word
 * (`ended`), never read from its exit: ended from outside, Windows reports
 * code 1 and no signal.
 *
 * `spec()` gives the command as it is now, or null when the add-on is no
 * longer one to be told (Addons.ears). `offers(tools)`: whether its tools
 * are its manifest's, as every other copy is held to.
 */
export class Kept {
  constructor(id, { spec, offers, track, note = null, graceMs = GRACE_MS }) {
    Object.assign(this, { id, spec, offers, track, note, graceMs, queue: [], dropped: 0, seq: 0, copy: null, wait: 0, notBefore: 0, idle: null, retry: null, pending: false, gone: false, starts: 0, last: null });
  }

  /** One event for this add-on. Returns at once, whatever its program does. */
  event(params) {
    if (this.gone) return;
    const { ask, ...rest } = params;
    // (the contract's order: event, seq, at, floor, agent, session, ask, dropped)
    this.queue.push({ event: rest.event, seq: ++this.seq, at: rest.at, floor: rest.floor, agent: rest.agent, session: rest.session, ...(ask ? { ask } : {}) });
    if (this.queue.length > KEPT_QUEUE) { this.queue.shift(); this.dropped++; }
    clearTimeout(this.idle);
    this.idle = setTimeout(() => this.quiet(), KEPT_IDLE_MS);
    this.idle.unref?.();
    if (this.copy) this.pump(); else this.begin();
  }

  /** Whether a copy is up and has answered: a view's call goes to it (Addons.call). */
  get open() { return !!this.copy?.open && !this.copy.ended && !this.copy.slow; }

  /** Start a copy, when none is running and the wait after the last one is over. */
  begin() {
    if (this.gone || this.copy || this.pending || !this.queue.length) return;
    const wait = this.notBefore - Date.now();
    if (wait > 0) {
      if (!this.retry) { this.retry = setTimeout(() => { this.retry = null; this.begin(); }, wait); this.retry.unref?.(); }
      return;
    }
    this.pending = true;
    setImmediate(() => {
      this.pending = false;
      if (this.gone || this.copy || !this.queue.length) return;
      let spec = null;
      try { spec = this.spec(); } catch (err) { warn(`add-on ${this.id}: its connector's command could not be made (${err.message})`); }
      if (!spec) { this.queue.length = 0; return; }
      this.run(spec);
    });
  }

  run({ command, args, env, cwd }) {
    let child;
    try { child = spawn(command, args, { cwd, env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true }); } catch (err) { warn(`add-on ${this.id}: its connector could not be started for an event (${err.message})`); this.later(); return; }
    // With no file handle left (EMFILE) spawn returns a child with no pipes
    // and says why a moment later: a listener on its stdin ended the host.
    if (!child.stdin) { child.once('error', (err) => { warn(`add-on ${this.id}: its connector could not be started for an event (${err.message})`); this.later(); }); return; }
    this.starts++;
    const c = { child, open: false, ended: false, why: null, waits: new Map(), nextId: 0, wrote: 0, since: Date.now(), stderr: '', spoke: 0, talks: 0, slow: false, timers: [] };
    this.copy = c;
    this.track?.add(child);
    const left = () => { if (c.left) return; c.left = true; this.left(c); };
    // Its pid and when it started, for the host's record of what it runs
    // (`note`; Host.notePids): a host killed outright runs no stop, and a
    // copy that goes on with its input closed is ended by the next run, which
    // knows it by both (W.leftoverKept). Asked of `ps` and not awaited: for
    // those few milliseconds it is in no record.
    startWords(child.pid).then((started) => { if (c.left || !started) return; c.started = started; this.note?.(); }, () => {});
    child.once('error', (err) => { c.stderr = String(err.message); left(); });
    child.once('exit', left);
    child.stdin.on('error', () => { /* written to after it left (EPIPE): its exit says so */ });
    child.stdin.on('drain', () => this.pump());
    child.stderr.on('data', (d) => { c.stderr = (c.stderr + d).slice(-2000); c.spoke = Date.now(); counted(d); });
    linesOf(child.stdout, (line) => {
      const m = answerOf(line);
      const w = m && m.id !== undefined && m.method === undefined ? c.waits.get(m.id) : null;
      if (w) { c.waits.delete(m.id); w.resolve(m); }
    }, () => this.end(c, LONG, { fault: true }), () => c.cut);
    // After linesOf, which sets the encoding: what it wrote in all, whatever its lines are.
    // On either stream.
    const counted = (chunk) => {
      const now = Date.now();
      if (now - c.since > KEPT_WRITE_MS) { c.since = now; c.wrote = 0; }
      c.wrote += chunk.length;
      if (c.wrote > KEPT_WRITE_MOST && !c.ended) this.end(c, `it wrote more than ${Math.round(KEPT_WRITE_MOST / (1024 * 1024))} MB in ${KEPT_WRITE_MS / 1000}s`, { fault: true });
    };
    child.stdout.on('data', counted);
    const conn = this.conn(c);
    const limit = setTimeout(() => this.end(c, `it did not answer initialize within ${Math.round(KEPT_INIT_MS / 1000)}s`, { fault: true, kill: false }), KEPT_INIT_MS);
    limit.unref?.();
    opened(conn).then((tools) => {
      clearTimeout(limit);
      if (c.ended) return;
      if (!this.offers(tools)) { this.end(c, TOOLS_DIFFER, { fault: true, kill: false }); return; }
      c.open = true;
      this.pump();
    }, (err) => { clearTimeout(limit); if (!c.ended && !c.left) this.end(c, String(err?.message ?? err), { fault: true, kill: false }); /* else it left, or was ended: said there */ });
  }

  /** `{ request, notify }` on a copy, as converse gives them. A request is written whole, whatever the pipe says: there are four of a view's at most. */
  conn(c, mine = null) {
    const write = (o) => { try { return c.child.stdin.write(`${JSON.stringify(o)}\n`); } catch { return false; } };
    return {
      kept: true,
      request: (method, params) => new Promise((res, rej) => {
        if (c.ended || c.left) { rej(new Fault('exited', 'it ended before it answered')); return; }
        const id = ++c.nextId;
        c.waits.set(id, { resolve: res, reject: rej });
        mine?.add(id);
        write({ jsonrpc: '2.0', id, method, ...(params === undefined ? {} : { params }) });
      }),
      notify: (method, params) => write({ jsonrpc: '2.0', method, ...(params === undefined ? {} : { params }) }),
    };
  }

  /** Write what is in line, for as long as the pipe takes it. */
  pump() {
    const c = this.copy;
    if (!c?.open || c.ended || c.slow) return;
    const stdin = c.child.stdin;
    while (this.queue.length && stdin.writable && !stdin.writableNeedDrain) {
      const p = this.queue.shift();
      if (this.dropped) { p.dropped = this.dropped; this.dropped = 0; }
      try { stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: EVENT_METHOD, params: p })}\n`); } catch { return; }
    }
  }

  /**
   * One exchange with the copy that is up, for a view's call: what `talk`
   * returned, or converse's `{ ok: false, why, error, said }`. A copy that
   * did not answer in time is ended, once the other calls it has in hand are
   * answered or over (each has its own limit): nothing more is given to it
   * meanwhile. The next event starts another. `said` is what it wrote on
   * stderr during the call, or as it ended by itself, and not an old line.
   */
  talk(limitMs, talk) {
    const c = this.copy;
    const mine = new Set();
    const began = Date.now();
    c.talks++;
    const limit = setTimeout(() => {
      c.slow = true;
      for (const id of mine) { const w = c.waits.get(id); c.waits.delete(id); w?.reject(new Fault('timeout', `it did not answer within ${Math.round(limitMs / 1000)}s`)); }
    }, limitMs);
    return Promise.resolve().then(() => talk(this.conn(c, mine))).then((out) => out, (err) => ({ ok: false, why: err?.why ?? 'protocol', error: String(err?.message ?? err) })).then((out) => {
      clearTimeout(limit);
      for (const id of mine) c.waits.delete(id);
      c.talks--;
      if (c.slow && !c.talks) this.end(c, 'it did not answer a call', { fault: true, kill: false });
      return out?.ok ? out : { ...out, said: !c.own && !(c.spoke >= began) ? null : c.stderr.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).at(-1) ?? null };
    });
  }

  /** A minute with no event: the copy is ended, and what nobody took is counted as dropped. */
  quiet() {
    const c = this.copy;
    // (a view's call in hand is let finish: it has a limit of its own. Not the
    // two questions of a copy that has not opened: one that never answers was
    // waited for, and what was in line then started another, with no event since)
    if (c?.open && !c.ended && c.waits.size) { this.idle = setTimeout(() => this.quiet(), 1000); this.idle.unref?.(); return; }
    clearTimeout(this.retry);
    this.retry = null;
    this.dropped += this.queue.length;
    this.queue.length = 0;
    if (c) this.end(c, 'idle');
  }

  /**
   * End a copy, by pid. `fault`: for something it did, so the next waits
   * (later); and killed outright unless `kill` is false, since one that
   * floods is not asked.
   */
  end(c, why, { fault = false, kill = fault } = {}) {
    if (c.ended) return;
    c.ended = true;
    c.why = why;
    c.fault = fault;
    for (const w of c.waits.values()) w.reject(new Fault(fault ? 'protocol' : 'exited', why));
    c.waits.clear();
    if (c.left) return;
    const send = (sig) => { try { c.child.kill(sig); } catch { /* gone */ } };
    if (kill) {
      // Killed first and its pipe closed after, or its last words are of the pipe we closed (converse).
      c.cut = true;
      c.child.stdout.pause();
      c.child.once('exit', () => { try { c.child.stdout.destroy(); } catch { /* closed */ } });
      send('SIGKILL');
      return;
    }
    try { c.child.stdin.end(); } catch { /* gone */ }
    c.timers.push(setTimeout(() => send('SIGTERM'), this.graceMs), setTimeout(() => send('SIGKILL'), this.graceMs * 2));
  }

  /** A copy has gone. One that went by itself, or for what it did, is not started again at once. */
  left(c) {
    for (const t of c.timers) clearTimeout(t);
    this.track?.delete(c.child);
    for (const w of c.waits.values()) w.reject(new Fault('exited', 'it ended before it answered'));
    c.waits.clear();
    if (this.copy === c) this.copy = null;
    if (!c.ended) { c.ended = true; c.fault = true; c.why = 'it ended by itself'; c.own = true; }
    this.last = { pid: c.child.pid, why: c.why };   // (for whoever reads why none is running)
    if (c.started) this.note?.();
    if (this.gone) return;
    if (!c.fault) { if (c.open) this.wait = 0; this.begin(); return; }
    const said = c.stderr.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).at(-1);
    this.later();
    log(`add-on ${this.id}: its kept connector (pid ${c.child.pid}) ended: ${blanked(c.why, this.secrets?.() ?? [])}${said && c.own ? ` ("${blanked(said, this.secrets?.() ?? [])}")` : ''}; the next is started no sooner than ${Math.round(this.wait / 1000)}s from now`);
  }

  /** The wait before the next copy: twice the last, to KEPT_AGAIN_MOST. */
  later() {
    this.wait = Math.min(this.wait ? this.wait * 2 : KEPT_AGAIN_MS, KEPT_AGAIN_MOST);
    this.notBefore = Date.now() + this.wait;
    this.begin();
  }

  /** Its settings or its files changed, or it is off: the copy goes, and what was in line with it. `seq` goes on. */
  reset() {
    clearTimeout(this.idle);
    clearTimeout(this.retry);
    this.retry = null;
    // (what was in line is lost, and said so on the next that is delivered)
    this.dropped += this.queue.length;
    this.queue.length = 0;
    this.wait = 0;
    this.notBefore = 0;
    if (this.copy) this.end(this.copy, 'its add-on changed');
  }

  /** The add-on is removed, or the host stops: nothing is started again. `now`: no grace. */
  close({ now = false } = {}) {
    this.reset();
    this.gone = true;
    const c = this.copy;
    if (c && now && !c.left) { try { c.child.kill('SIGTERM'); } catch { /* gone */ } }
  }

  /** Whatever is still running is killed (Addons.ended). */
  kill() { const c = this.copy; if (c && !c.left) { try { c.child.kill('SIGKILL'); } catch { /* gone */ } } }
}

/** The start of every exchange: initialize, and the tools tools/list gives, each as { name, takes }: `takes` is the arguments its schema names. */
async function opened(conn) {
  const init = await conn.request('initialize', { protocolVersion: PROTOCOL, capabilities: {}, clientInfo: { name: 'orchestratinator', version: '1' } });
  if (init.error) throw new Fault('protocol', `initialize: ${init.error.message ?? 'refused'}`);
  conn.notify('notifications/initialized');
  const tools = [];
  let cursor;
  for (let page = 0; page < 20; page++) {
    const r = await conn.request('tools/list', cursor ? { cursor } : undefined);
    if (r.error) throw new Fault('protocol', `tools/list: ${r.error.message ?? 'refused'}`);
    for (const t of Array.isArray(r.result?.tools) ? r.result.tools : []) tools.push({ name: String(t?.name ?? ''), takes: Object.keys(t?.inputSchema?.properties ?? {}) });
    cursor = r.result?.nextCursor;
    if (!cursor) break;
  }
  return tools;
}
const sameNames = (a, b) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());
/**
 * Whether what is there is what its manifest names. A connector is its
 * author's own, so its tools are those and no others. A service's list is not
 * the author's to keep: it has tools nobody named, which reach nobody, and
 * one that was named may be gone from it. One that is left is enough.
 */
const offers = (manifest, tools) => {
  const names = tools.map((t) => t.name);
  return isRemote(manifest) ? manifest.server.tools.some((t) => names.includes(t)) : sameNames(names, manifest.server.tools);
};
/** Whether a manifest asks a service for nothing the one before it did not. Where that one cannot be read, whatever it asks for is more. */
const asksNoMore = (before, now) => (now.server.scopes ?? []).every((s) => (before?.server?.scopes ?? []).includes(s));
const textOf = (content) => (Array.isArray(content) ? content : []).filter((c) => c?.type === 'text' && typeof c.text === 'string').map((c) => c.text).join('\n');

/** What a check tool's answer says, as a state: ok, refused (its setting), unreachable (its host), or nothing we can read. */
function checkSays(result, manifest) {
  const s = result && result.isError !== true && isObj(result.structuredContent) ? result.structuredContent : null;
  if (s?.status === 'ok') return { code: 'ok' };
  if (s?.status === 'refused') return { code: 'refused', ...(typeof s.field === 'string' && manifest.user_config?.[s.field] ? { field: s.field } : {}) };
  // A `host` that is not shaped like a host name is dropped: it is drawn on a screen.
  if (s?.status === 'unreachable') { const host = hostOfSite(s.host); return { code: 'unreachable', ...(host ? { host } : {}) }; }
  return null;
}

/**
 * The address the list is fetched from, or null when the environment names
 * one that is not taken. The board's rule, word for word (listBase in
 * src/addon-list.js): `ORCH_ADDONS_LIST` in this process's own environment
 * replaces the public address, plain http only for 127.0.0.1, and an
 * address that is not taken means no list and never the public one.
 *
 * This is the only place an address comes from. Nothing the board sends is
 * one, or is part of one except an id and a version (listAsk).
 */
export function listBase(env = process.env) {
  const said = env?.ORCH_ADDONS_LIST;
  if (said === undefined || said === null || said === '') return LIST_BASE;
  let u = null;
  try { u = new URL(String(said)); } catch { return null; }
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && u.hostname === '127.0.0.1')) return null;
  if (u.username || u.password || u.search || u.hash) return null;
  return `${u.origin}${u.pathname.replace(/\/+$/, '')}`;
}

/**
 * What the board says of one entry of the list, read into the four things
 * a fetch needs, or null. Each is held to its own shape here, since two of
 * them become part of an address: an id (the work's own, already held to
 * ADDON_NAME) and a version can hold no slash, no dot pair and no colon.
 * Anything else in what was sent (an address, a path, a name for the
 * archive) is not read.
 */
function listAsk(id, v) {
  if (!isObj(v)) return null;
  const { version, size, sha256 } = v;
  if (typeof version !== 'string' || !VERSION.test(version)) return null;
  if (!Number.isInteger(size) || size < 1 || size > ARCHIVE_MOST) return null;
  if (typeof sha256 !== 'string' || !SHA256.test(sha256)) return null;
  return { id, version, size, sha256 };
}

/** Which version of the host asks, for the one header a fetch sends: the update check's (src/updates.js). */
let asksAs = null;
function userAgent() {
  if (asksAs === null) {
    let version = '0';
    try { version = String(JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'package.json'), 'utf8')).version ?? '0'); } catch { /* packed without it: the fetch is the same */ }
    asksAs = `appideas-orchestratinator/${version}`;
  }
  return asksAs;
}

/**
 * One archive, fetched and held to what the list says of it: `{ ok: true,
 * bytes }`, or a refusal.
 *
 * `fetch` is not a program, so this is not `bounded`'s (host/exec.js); its
 * limits are held here. Time: until `by` for the headers and the body
 * together, by one signal (`ms` is that limit whole, for the words). Bytes:
 * no more than `size` is ever kept, and the body is let go at the first byte
 * past it, so a server that sends for ever is read for as long as the
 * entry's own size and no longer. A redirect is
 * not followed: the answer of another address is not this list's. Nothing
 * is unpacked, or written anywhere, until the size and the sha256 are the
 * list's.
 *
 *   list_unreachable   no answer, an answer that is not 200, or too slow
 *   list_mismatch      the bytes that came are not the ones the list names
 */
async function fetchArchive(url, { size, sha256 }, ms, by = Date.now() + ms) {
  const no = (error, detail) => ({ ok: false, error, detail });
  const parts = [];
  let got = 0;
  try {
    const res = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(Math.max(1, by - Date.now())), headers: { 'user-agent': userAgent() } });
    if (res.status !== 200) {
      res.body?.cancel().catch(() => {});
      return no('list_unreachable', res.status >= 300 && res.status < 400 ? `The list answered with a redirect (${res.status}).` : `The list answered ${res.status}.`);
    }
    const reader = res.body?.getReader();
    while (reader) {
      const { done, value } = await reader.read();
      if (done) break;
      got += value.byteLength;
      if (got > size) {
        reader.cancel().catch(() => {});
        return no('list_mismatch', `The download is larger than the ${size} bytes the list gives.`);
      }
      parts.push(value);
    }
  } catch (err) {
    const slow = err?.name === 'TimeoutError' || err?.name === 'AbortError';
    return no('list_unreachable', slow ? `The list did not answer within ${Math.round(ms / 100) / 10} seconds.` : `The list could not be reached (${err?.cause?.code ?? err?.name ?? 'Error'}).`);
  }
  if (got !== size) return no('list_mismatch', `The download is ${got} bytes and the list gives ${size}.`);
  const bytes = Buffer.concat(parts);
  if (createHash('sha256').update(bytes).digest('hex') !== sha256) return no('list_mismatch', 'The download does not have the sha256 the list gives.');
  return { ok: true, bytes };
}

/**
 * The files of a `file` add as the board's door gave them, checked again
 * here: `{ ok: true, files: [{ name, data }] }` as an archive unpacks to, or
 * a refusal. They were in somebody's zip, and the board is the only one
 * that has looked at them, so nothing of its check is taken on trust: the
 * names are the archive reader's (no folder, nothing that climbs, none
 * twice on a disk that folds case), as are the count and the size in all.
 *
 *   addon_changed   not the files the add named: the sum is of the JSON of
 *                   [[name, base64], ...] in the order of their names
 *   addon_invalid   the files it named, and not ones an add-on can have
 */
function filesGiven(given, sha256) {
  const no = (error, detail) => ({ ok: false, error, detail });
  const list = Array.isArray(given) ? given : [];
  if (!list.length || !list.every((f) => isObj(f) && typeof f.name === 'string' && typeof f.data === 'string')) return no('addon_changed', 'The board gave no files.');
  const pairs = list.map((f) => [f.name, f.data]).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  if (sha(pairs) !== sha256) return no('addon_changed', 'The files do not have the sha256 the add named.');
  if (pairs.length > MOST_FILES) return no('addon_invalid', `The add-on holds more than ${MOST_FILES} files.`);
  const files = [];
  let total = 0;
  for (const [name, text] of pairs) {
    if (!fileName(name)) return no('addon_invalid', `${JSON.stringify(name.slice(0, 80))} is not a name a file in an add-on can have.`);
    if (files.some((f) => f.name.toLowerCase() === name.toLowerCase())) return no('addon_invalid', `The add-on holds ${name} twice.`);
    const data = Buffer.from(text, 'base64');
    // Node reads past what is not base64: what does not write back the same was not.
    if (data.toString('base64') !== text) return no('addon_invalid', `${name} did not arrive as base64.`);
    total += data.length;
    if (total > MOST_UNPACKED) return no('addon_invalid', `The add-on is larger than ${MOST_UNPACKED / (1024 * 1024)} MB.`);
    files.push({ name, data });
  }
  return { ok: true, files };
}

export class Addons {
  constructor(host, { env = process.env, dataDir, configName = 'host', port = null } = {}) {
    this.host = host;
    this.opts = { env, dataDir, configName, port };
    this.rows = new Map();        // id -> { id, on, all_floors, floors: Set, settings } as the last sync said
    this.installs = new Map();    // id -> { manifest, dir } | null, read from the store once
    this.kept = new Map();        // id -> Map(key -> text | null): sensitive values as last read (never an unreadable one)
    this.waiting = new Set();     // ids with a sensitive value that could not be read at the last look
    this.rev = new Map();         // id -> a count that moves when its files or sensitive values do
    this.checked = new Map();     // id -> the state its last check gave
    this.checkedAs = new Map();   // id -> what it was checked as (its settings and rev), so nothing unchanged is checked twice
    this.checking = new Map();    // id -> the check running now
    this.everyday = new Map();    // id -> the calls of its tools that run without a prompt (noteEveryday), once a check of the files that are here has answered
    this.differs = new Set();     // ids whose connector lists other tools than its manifest names
    this.said = new Map();        // id -> the state last said to the board, as JSON
    this.children = new Set();    // our own connectors, running
    this.addedAt = new Map();     // id -> when its files were copied in, in this run of the host
    this.queue = Promise.resolve();
    this.byRestart = null;        // the Claude Code version found not to take mcp_set_servers, if one was
    this.startFiles = new Set();  // the fallback's files standing now, each until its Claude Code says `init` or ends
    this.unsynced = new Set();    // ids replaced here since the board last said its rows: not looked at until it does (refresh)
    this.fetches = Promise.resolve();   // the archives being fetched from the list, one at a time
    this.signer = null;           // the sign-ins, and the desks' door: neither is there until an add-on that is signed in to wants it
    this.theDoor = null;
    this.signInError = new Map(); // id -> { code, host? }: what the last press of Sign in came to, until the next
    this.signingIn = new Map();   // id -> the end of the sign-in that stands (opSignIn), so two presses of one are followed once
    this.again = new Map();       // id -> { at, wait }: a service that could not be reached, and when it is asked again (beat)
    this.quietly = new Set();     // ids whose running check was asked for by nobody: its row does not say `checking`
    this.ears = new Map();        // id -> { events: Set, r, net, as }: the add-ons to be told of events now, as say() last found them
    this.copies = new Map();      // id -> its kept copy and the line of events to it (Kept), from its first event to its Remove
    this.hears = false;           // whether `ears` holds any: all a desk looks at (Desk.tell)
    this.reads = false;           // whether an add-on added here reads the work record: a turn's usage goes to the board only then (Desk, 'result')
    this.stopping = false;
    this.sweepStarts();
    this.sweepFetchedAtStart();
  }

  /** What this host has for add-ons (seams), looked up once. */
  get seams() {
    return (this.found ??= seams({ ...this.opts, hostId: this.host.cfg?.hostId ?? '' }));
  }
  /** Whether a registration says `addons: 1`. */
  capable() { return this.seams.ok; }
  get secrets() {
    if (this.store === undefined) this.store = this.seams.ok ? openSecrets({ env: this.opts.env, file: this.seams.secretsFile, port: this.opts.port }) : null;
    return this.store;
  }

  /** The sign-ins of add-ons whose tools are a service's own (host/addon-signin.js). Made when first asked for, and asked for by no other kind. */
  get signIn() {
    const { env, port } = this.opts;
    return (this.signer ??= new SignIn({ secrets: this.secrets, env, openUrl: (url) => openUrl(url, { env, port }) }));
  }
  /** What the desks reach such a service through (host/addon-remote.js). It listens from the first add-on a desk is handed that way to the last. */
  get door() {
    return (this.theDoor ??= new Door({ signIn: this.signIn, env: this.opts.env, onFault: (id, fault) => this.deskFound(id, fault) }));
  }

  /* ───────────── the folder ───────────── */

  /** This host's folder of add-ons by its real path, or null while there is none. `make`: the first add. */
  storeDir({ make = false } = {}) {
    const dir = this.seams.dir;
    if (!dir) return null;
    if (make) mkdirSync(dir, { recursive: true, mode: 0o700 });
    try { return realpathSync(dir); } catch { return null; }
  }

  /**
   * A folder of this host's (one an add has just unpacked, or an add-on's in
   * the store) read as an add-on: its manifest, and the files the manifest
   * names and no others. Nothing else in the folder is opened, whatever it
   * holds. A named file must be a plain file of the folder's own: a link is
   * refused, since `view.html` linked to a file elsewhere would be read
   * here and sent to the board as the view.
   *
   * `held`: it is in the store, so it is read by the rules it was added
   * under (validateManifest), its files' names too.
   */
  readFolder(path, { held = false } = {}) {
    const none = (detail) => ({ ok: false, error: 'addon_none', detail });
    const invalid = (detail) => ({ ok: false, error: 'addon_invalid', detail });
    let source;
    try { source = realpathSync(path); if (!statSync(source).isDirectory()) return none('That is not a folder.'); } catch { return none('That folder is not there.'); }
    const plain = (name) => { try { const s = lstatSync(join(source, name)); return s.isFile() ? s.size : null; } catch { return null; } };
    const linked = (name) => { try { return lstatSync(join(source, name)).isSymbolicLink(); } catch { return false; } };
    if (linked('addon.json')) return invalid('addon.json is a link, not a file.');
    const size = plain('addon.json');
    if (size == null) return none('There is no addon.json in that folder.');
    if (size > MANIFEST_MAX) return invalid('addon.json is larger than 256 KB.');
    let text;
    let obj;
    try { text = readFileSync(join(source, 'addon.json'), 'utf8'); obj = JSON.parse(text); } catch { return invalid('addon.json is not JSON.'); }
    // The three names, before the manifest is believed: a name only, never a path.
    // (the validator's own rule for a file's name, so a name it takes is measured here)
    const named = (v) => (fileName(v, held) ? v : null);
    const names = { connector: named(obj?.server?.entry_point), view: named(obj?.view?.entry_point), icon: named(obj?.icon) };
    for (const n of Object.values(names)) if (n && linked(n)) return invalid(`${n} is a link, not a file.`);
    const sizes = Object.fromEntries(Object.entries(names).map(([k, n]) => [k, n ? plain(n) : null]));
    // (`local`: a suite's stand-in service, by the same word as host/addon-signin.js)
    const v = validateManifest(obj, sizes, { local: this.opts.env.ORCH_ADDON_REMOTE_LOCAL === '1', held });
    if (!v.ok) return invalid(v.fault);
    const m = v.manifest;
    const files = { 'addon.json': Buffer.from(text, 'utf8') };
    try { for (const n of [m.server?.entry_point, m.view?.entry_point, m.icon]) if (n) files[n] = readFileSync(join(source, n)); } catch (err) { return invalid(`${err.path ? basename(err.path) : 'a file'} could not be read.`); }
    return { ok: true, manifest: m, sizes, files, icon: m.icon ? files[m.icon].toString('utf8') : null, view: m.view ? files[m.view.entry_point].toString('utf8') : null };
  }

  /** An add-on as this host holds it: its manifest and its folder's real path, or null when its files are not here. */
  installed(id) {
    if (this.installs.has(id)) return this.installs.get(id);
    let found = null;
    const store = ADDON_NAME.test(id) ? this.storeDir() : null;
    if (store) {
      try {
        const dir = realpathSync(join(store, id));
        const r = this.readFolder(dir, { held: true });
        if (r.ok && r.manifest.id === id) found = { manifest: r.manifest, dir };
        else if (!r.ok && r.error !== 'addon_none') warn(`add-on ${id}: its files here no longer read as an add-on (${r.detail})`);
      } catch { found = null; }
    }
    this.installs.set(id, found);
    return found;
  }

  /**
   * Where an add-on's files were copied from, as kept beside them:
   * `list:<id>` for one added from the public list, `file` for one from
   * files somebody gave the page. What a file was called is not kept: it is
   * no more a proof of who wrote it than the id inside it is.
   *
   * When its folder is not there, by the host's own note of it (sources):
   * an add-on whose files somebody deleted is added again from where it
   * came from, and without the note its key was forgotten as though it had
   * come from somewhere else (desktop's walk of tree 6).
   */
  sourceOf(id) {
    const store = this.storeDir();
    try {
      const j = store ? JSON.parse(readFileSync(join(store, id, 'source.json'), 'utf8')) : null;
      if (typeof j?.list === 'string') return j.list === id ? `list:${id}` : null;
      if (j) return typeof j.file === 'string' ? 'file' : null;
    } catch (err) { if (err.code !== 'ENOENT') return null; }
    const said = this.sources()[id];
    return typeof said === 'string' ? said : null;
  }

  /** Whether it was added from the public list. */
  isListed(id) { return this.sourceOf(id) === `list:${id}`; }

  /** The file with each add-on's source, beside the host's other files and outside every add-on's own folder. Null on a host with no folder of its own. */
  sourcesFile() {
    const { dataDir, configName } = this.opts;
    return dataDir ? join(dataDir, configName === 'host' ? 'addon-sources.json' : `${configName}.addon-sources.json`) : null;
  }

  sources() {
    const file = this.sourcesFile();
    try { const j = file ? JSON.parse(readFileSync(file, 'utf8')) : null; return isObj(j) ? j : {}; } catch { return {}; }
  }

  /** Note an add-on's source, or with null let it go; the file goes with its last. */
  noteSource(id, source) {
    const file = this.sourcesFile();
    if (!file) return;
    const all = this.sources();
    if ((all[id] ?? null) === source) return;
    if (source === null) delete all[id]; else all[id] = source;
    if (Object.keys(all).length) writeJson(file, all); else rmSync(file, { force: true });
  }

  /**
   * What is known of an add-on's files, let go when it is no longer so: one
   * of them has been deleted since they were read, or none were here and
   * they may be back. Asked before a check, so "Try again" on an add-on
   * whose folder is gone says that, not that it does not answer.
   */
  look(id) {
    const inst = this.installs.get(id);
    if (inst === undefined) return;
    const m = inst?.manifest;
    if (!inst || ['addon.json', m.server?.entry_point, m.view?.entry_point, m.icon].some((n) => n && !existsSync(join(inst.dir, n)))) this.installs.delete(id);
  }

  /* ───────────── an add's files, before they are its ───────────── */

  /** FETCH_MS, or the test's. */
  fetchMs() { const ms = Number(this.opts.env.ORCH_ADDON_FETCH_MS); return ms > 0 ? ms : FETCH_MS; }
  /** Where an add's files are unpacked (fetchedAt). There while one is being read, and then gone. */
  fetchedDir() { return fetchedAt(this.opts.dataDir, this.opts.configName); }

  /**
   * At the host's start (the constructor): everything an earlier run left
   * there goes. One is left only by a host killed in the middle of an add,
   * and nothing reads it again.
   */
  sweepFetchedAtStart() {
    const dir = this.fetchedDir();
    if (!dir) return 0;
    let names = [];
    try { names = readdirSync(dir); } catch { return 0; }   // no folder: nothing was ever unpacked here
    for (const name of names) { try { rmSync(join(dir, name), { recursive: true, force: true }); } catch { /* not ours to remove */ } }
    try { rmdirSync(dir); } catch { /* not empty */ }
    if (names.length) log(`removed ${names.length} add-on${names.length === 1 ? '' : 's'} an earlier run was adding when it ended`);
    return names.length;
  }

  /**
   * The files of a `list` add: `{ ok: true, files, version, sha256 }`, or a
   * refusal.
   *
   * The address is made here, from this host's own base and the entry's id
   * and version (listBase, listAsk). The archive is fetched and held to the
   * entry's size and sha256 (fetchArchive), and unpacked by the reader the
   * list's own tools use (host/addon-tar.js, their file byte for byte: a
   * link, a folder inside, a second folder, a seventh file and a name that
   * climbs are each refused there by name). Nothing is on this computer's
   * disk yet.
   *
   * The fetch runs off the line every other op shares, in a line of its
   * own: it can take FETCH_MS, and a sync or a check should not wait behind
   * it. Its time is counted from when it was asked and not from its turn,
   * since that is what the board's own wait is counted from: an add that
   * landed after the board had given it up would leave an updated add-on
   * with one version's files here and the other's row there.
   */
  fromList(id, said) {
    const ms = this.fetchMs();
    const by = Date.now() + ms;
    const next = this.fetches.then(async () => {
      const ask = listAsk(id, said);
      if (!ask) return { ok: false, error: 'addon_invalid', detail: 'That is not an entry of the list.' };
      const base = listBase(this.opts.env);
      if (!base) return { ok: false, error: 'list_unreachable', detail: 'ORCH_ADDONS_LIST is not an https address.' };
      const got = await fetchArchive(`${base}/add-ons/${ask.id}/${ask.id}-${ask.version}.tgz`, ask, ms, by);
      if (!got.ok) return got;
      let unpacked = null;
      try { unpacked = unpackTgz(got.bytes); } catch (err) {
        if (!(err instanceof ArchiveFault)) throw err;
        // The reader is the list's own tool, so two of its sentences end by
        // telling an author how to pack. Whoever adds from the list did not
        // pack it: that sentence is left off, and what was found stays.
        return { ok: false, error: 'addon_invalid', detail: err.message.replace(/ Pack it with tools\/pack\.mjs\.$/, '') };
      }
      if (unpacked.folder !== ask.id) return { ok: false, error: 'addon_invalid', detail: `The archive unpacks to a folder named ${unpacked.folder}, not ${ask.id}.` };
      return { ok: true, files: unpacked.files, version: ask.version, sha256: ask.sha256 };
    });
    this.fetches = next.catch(() => {});
    return next;
  }

  /**
   * The files of a `file` add: `{ ok: true, files, sha256 }`, or a refusal.
   *
   * They are the board's to give, once, for a one-time token, as sensitive
   * values are (opSecret), and for the same reason: the work queue is a
   * table of its database. They wait for nothing of the list's: the token
   * is held for a minute, which two slow archives ahead of it would use up.
   */
  async fromFile(said) {
    const { sha256, take } = isObj(said) ? said : {};
    if (typeof sha256 !== 'string' || !SHA256.test(sha256) || typeof take !== 'string' || !take) return { ok: false, error: 'addon_invalid', detail: 'That is not a file the board holds.' };
    const got = await this.taken('/api/host/addon-files', take, { timeout: this.fetchMs() });
    if (!got.ok) return got;
    const r = filesGiven(got.body?.files, sha256);
    return r.ok ? { ...r, sha256 } : r;
  }

  /** What the board gives once for a one-time token, `{ ok: true, body }`, or its refusal. */
  async taken(path, take, opts = {}) {
    try { return { ok: true, body: await this.host.request(path, { method: 'POST', body: { host_id: this.host.cfg.hostId, take }, ...opts }) }; } catch (err) {
      // The board's own two refusals (404 take_gone: used, or forgotten by a
      // board that restarted; 403 host_not_yours), else it could not be asked.
      return { ok: false, error: err.status === 403 ? 'host_not_yours' : err.status >= 400 && err.status < 500 ? 'take_gone' : 'board', detail: `HTTP ${err.status ?? 'none'}` };
    }
  }

  /* ───────────── settings and state ───────────── */

  bump(id) { this.rev.set(id, (this.rev.get(id) ?? 0) + 1); }

  /** One sensitive value, read through the store once and kept in memory; an unreadable one is asked for again each time. */
  async secret(id, key) {
    const have = this.kept.get(id);
    if (have?.has(key)) return { value: have.get(key) };
    const r = await this.secrets.get(id, key);
    if (r.unreadable) return r;
    if (!this.kept.has(id)) this.kept.set(id, new Map());
    this.kept.get(id).set(key, r.value ?? null);
    return { value: r.value ?? null };
  }

  /** Every sensitive value of an add-on this host has read, for blanking. */
  secretsOf(id) { return [...(this.kept.get(id)?.values() ?? [])].filter((v) => typeof v === 'string' && v !== ''); }

  /**
   * An add-on's settings as they are saved: the plain ones from the
   * board's last sync, the sensitive ones from this computer. `needs`: the first
   * required one that is empty. `waiting`: the sensitive ones that could not
   * be read just now, which are saved all the same and so are not `needs`.
   * `sign`, for one that is signed in to and no other: whether it is
   * (SignIn.state).
   */
  async resolve(id) {
    const inst = this.installed(id);
    if (!inst) return { missing: true };
    const row = this.rows.get(id);
    const values = {};
    const waiting = [];
    for (const [key, def] of Object.entries(inst.manifest.user_config ?? {})) {
      if (def.sensitive) {
        const r = await this.secret(id, key);
        if (r.unreadable) waiting.push(key); else if (!empty(r.value)) values[key] = r.value;
      } else {
        // (a setting left empty takes the manifest's default in envOf and needsOf themselves)
        const v = row?.settings?.[key];
        if (!empty(v)) values[key] = v;
      }
    }
    const sign = isRemote(inst.manifest) ? await this.signIn.state(id, inst.manifest) : null;
    if (waiting.length || sign === 'secret_waiting') this.waiting.add(id); else this.waiting.delete(id);
    return { inst, values, waiting, needs: needsOf(inst.manifest, new Set([...Object.keys(values), ...waiting])), sign };
  }

  /** The codes this computer can know, first match (the contract's order): the board lays its own over them. */
  stateOf(id, r, { checking = this.checking.has(id) && !this.quietly.has(id) } = {}) {
    if (r.missing) return { code: 'missing' };
    if (r.needs) return { code: 'needs_setting', field: r.needs };
    if (r.waiting.length) return { code: 'secret_waiting', ...(r.waiting.length === 1 ? { field: r.waiting[0] } : {}) };
    if (r.sign) {
      // Somebody is at the service's page. Not said of one that is signed in
      // and works: it goes on with what it has until the new one is accepted.
      // (`needs_sign_in` from a check: the service no longer takes the sign-in that is kept.)
      const out = r.sign !== 'signed_in' || this.checked.get(id)?.code === 'needs_sign_in';
      if (out && this.signIn.standing(id)) return { code: 'signing_in' };
      if (r.sign !== 'signed_in') return { code: r.sign };
    }
    if (checking) return { code: 'checking' };
    return this.checked.get(id) ?? { code: 'ok' };
  }

  /**
   * A state on its way to the board. Of an add-on that is signed in to it
   * says so too, `signed_in`, and what the last press of Sign in came to,
   * `signin_error`; any other add-on's is the state as it is.
   */
  withSign(id, r, state) {
    if (!r.sign) return state;
    const error = this.signInError.get(id);
    return {
      ...state,
      // Left out while the store cannot be read: there may be one, and the board keeps what it was last told.
      ...(r.sign === 'secret_waiting' ? {} : { signed_in: r.sign === 'signed_in' && !['needs_sign_in', 'signing_in'].includes(state.code) }),
      ...(error ? { signin_error: error } : {}),
    };
  }

  /** Whether its connector can be started at all: its files are here and every setting it needs can be read. A service is called instead of started, and that takes being signed in. */
  startable(r) { return !r.missing && !!r.inst.manifest.server && !r.needs && !r.waiting.length && (!r.sign || r.sign === 'signed_in'); }

  /** Say an add-on's state to the board when it is not what was last said. */
  async say(id) {
    if (!this.rows.has(id)) return null;
    const r = await this.resolve(id);
    await this.noteEars(id, r);
    const state = this.withSign(id, r, this.stateOf(id, r));
    const text = JSON.stringify(state);
    if (this.said.get(id) !== text) {
      this.said.set(id, text);
      this.host.emit({ type: 'addon-state', id, state }, true);
    }
    return state;
  }

  /**
   * Whether an add-on is to be told of events now, looked at wherever its
   * state is (say): `ears` is what a desk's event goes by, so that nothing
   * is found out on a desk's path.
   *
   * Told: one that is on, with a program of its own that can be started
   * and whose manifest names events, checked in this run of the host and
   * found answering with the tools it names, as a desk is handed it
   * (setFor). Not while it is off, needs a setting, is refused, or has not
   * been found answering. Which floors is the row's own word (isOn), and
   * the board leaves a floor a guest can reach out of it for an add-on
   * kept off those. A host that came through the service has no rows.
   *
   * Its kept copy is ended when it is no longer told, and when what it was
   * started with has changed (its settings, its files, a sensitive value).
   */
  async noteEars(id, r = null) {
    const row = this.rows.get(id);
    const inst = row ? this.installed(id) : null;
    const events = !isRemote(inst?.manifest) && inst?.manifest?.server ? (inst.manifest.events ?? []).filter((e) => EVENTS.includes(e)) : [];
    const found = this.checked.get(id);
    let ear = null;
    if (row?.on && events.length && !this.stopping) {
      r ??= await this.resolve(id);
      if (this.startable(r) && found && found.code !== 'not_answering' && found.code !== 'refused' && !this.differs.has(id)) {
        ear = { events: new Set(events), r, net: await netFlagOf(this.seams.node), as: JSON.stringify([row.settings, this.rev.get(id) ?? 0]) };
      }
    }
    const had = this.ears.get(id);
    if (ear) this.ears.set(id, ear); else this.ears.delete(id);
    if (had && (!ear || had.as !== ear.as)) this.copies.get(id)?.reset();
    this.noteFlags();
  }

  /** The two flags a desk goes by, from what is added here now. `reads` counts one that is off too: the board keeps the record for it all the same. */
  noteFlags() {
    this.hears = this.ears.size > 0;
    this.reads = [...this.rows.keys()].some((id) => this.installed(id)?.manifest?.reads?.includes('work'));
  }

  /**
   * A desk's turn began or ended, or something it asks was opened or closed
   * (Desk.tell, reached only while `hears`). Each add-on that is told of it
   * on that floor has it put in its own line, and this returns: nothing of
   * a connector is waited for here, and no request goes to the board.
   * Nothing of what was said or asked is in it, only which kind of ask.
   */
  event(event, desk, ask = null) {
    if (this.stopping) return;
    let params = null;
    for (const [id, ear] of this.ears) {
      if (!ear.events.has(event) || !this.isOn(this.rows.get(id), desk)) continue;
      params ??= { event, at: new Date().toISOString(), floor: desk.channel, agent: desk.agent, session: desk.sessionId ?? desk.lastSessionId ?? null, ask: ask?.kind === 'permission' || ask?.kind === 'question' ? ask.kind : null };
      let kept = this.copies.get(id);
      if (!kept) {
        kept = new Kept(id, {
          track: this.children,
          note: () => this.host.notePids?.(),
          // As it is when the copy is started, never as it was when the event came.
          spec: () => { const e = this.ears.get(id); return e ? this.spec(e.r, e.net) : null; },
          offers: (tools) => { const m = this.installs.get(id)?.manifest; return !!m && offers(m, tools); },
        });
        kept.secrets = () => this.secretsOf(id);
        this.copies.set(id, kept);
      }
      kept.event(params);
    }
  }

  /** The kept copies running now, as rows of the host's record of its processes (Host.notePids): `{ pid, addon, started }`. */
  keptRows() {
    const rows = [];
    for (const [id, kept] of this.copies) if (kept.copy?.started && !kept.copy.left) rows.push({ pid: kept.copy.child.pid, addon: id, started: kept.copy.started });
    return rows;
  }

  /** An add-on is gone from here: its kept copy with it, and its count. */
  dropKept(id) {
    this.ears.delete(id);
    this.copies.get(id)?.close();
    this.copies.delete(id);
    this.noteFlags();
  }

  /**
   * After anything that may have changed an add-on: check it if it is on,
   * can be started, and is not what it was last checked as; say its state;
   * and bring the desks' tools into line.
   *
   * When its own check runs is the contract's: a setting saved, "Try again",
   * once when the host starts, after a view's call fails. Never on a timer,
   * and not because a sync came: the check tool spends the person's rate
   * limit at the other service. `checkedAs` is what makes a heartbeat's sync
   * with nothing changed cost nothing.
   *
   * One replaced here since the board last said its rows is passed over
   * until it does. The board sends what was typed with an update after the
   * files, the sensitive settings first and the plain ones in the sync that
   * ends it, and a check in between would be of the new program with the
   * old version's settings: one spent for nothing, and "Needs a setting" on
   * screen for a setting already typed.
   */
  async refresh(ids = [...this.rows.keys()]) {
    for (const id of ids) {
      const row = this.rows.get(id);
      if (!row || this.unsynced.has(id)) continue;
      const r = await this.resolve(id);
      if (row.on && this.startable(r) && !this.checking.has(id)) {
        const as = JSON.stringify([row.settings, this.rev.get(id) ?? 0]);
        if (this.checkedAs.get(id) !== as) { this.checkedAs.set(id, as); this.check(id); }
      }
      await this.say(id);
    }
    await this.handAll();
  }

  /* ───────────── our own copy of a connector ───────────── */

  spec(r, net = false) {
    // Nothing but what its manifest names. On Windows SystemRoot besides, as
    // the launcher keeps it for a desk's copy (LAUNCH): Node there cannot
    // open a socket without it.
    // Started in the folder that holds the store, never in its own: on
    // Windows a folder that is a running program's cwd cannot be removed or
    // renamed, so a view's call held open made an update and a Remove fail
    // with EPERM (2026-12-25). A desk's copy runs in the desk's folder, so
    // no author can count on its own folder being the cwd either.
    const own = process.platform === 'win32' ? { ...Object.fromEntries(WINDOWS_EMPTIED.map((k) => [k, ''])), ...(process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {}) } : {};
    return { ...connectorCommand(this.seams.node, r.inst.dir, r.inst.manifest.server.entry_point, { net }), env: { ...own, ...envOf(r.inst.manifest, r.values) }, cwd: dirname(dirname(r.inst.dir)) };
  }

  /** One exchange with whoever answers for an add-on: its connector, started here for it, or its service. `fn` is given the same `{ request, notify }` by both. */
  async exchange(id, r, limitMs, fn) {
    const { manifest } = r.inst;
    return isRemote(manifest) ? talk({ id, manifest, signIn: this.signIn, env: this.opts.env }, limitMs, fn) : converse(this.spec(r, await netFlagOf(this.seams.node)), limitMs, fn, { track: this.children });
  }

  /**
   * Its own check: started, initialize, tools/list against the manifest,
   * its check tool if it names one, ended. One at a time for an add-on; a
   * second asked for meanwhile gets the first one's answer. `quiet`: nobody
   * asked for it (beat), so its row says what it said until it is over.
   */
  check(id, { quiet = false } = {}) {
    if (!quiet) this.quietly.delete(id);
    if (this.checking.has(id)) return this.checking.get(id);
    if (quiet) this.quietly.add(id);
    const run = (async () => {
      this.look(id);
      const r = await this.resolve(id);
      // Nothing to start (a setting missing, or a view with no connector): what it is without a check.
      if (!this.startable(r)) return this.withSign(id, r, this.stateOf(id, r, { checking: false }));
      const m = r.inst.manifest;
      const out = await this.exchange(id, r, CHECK_MS, async (conn) => {
        const tools = await opened(conn);
        if (!offers(m, tools)) return { ok: true, differs: true };
        this.noteEveryday(id, r.inst, tools);
        if (!m.server.check_tool) return { ok: true, state: { code: 'ok' } };
        const res = await conn.request('tools/call', { name: m.server.check_tool, arguments: {} });
        const state = res.error ? null : checkSays(res.result, m);
        return state ? { ok: true, state } : { ok: false, why: 'protocol', error: 'its check tool did not say ok, refused or unreachable' };
      });
      const state = this.checkedTo(id, out);
      // (looked at again: a service's answer may have been the end of its sign-in)
      return r.sign ? this.withSign(id, await this.resolve(id), state) : state;
    })();
    const done = run.catch((err) => { warn(`add-on ${id}: its check failed here (${err.message})`); return { code: 'not_answering' }; }).finally(() => {
      this.checking.delete(id);
      this.quietly.delete(id);
      // Its state is no longer `checking`, its tools may have been found to
      // differ, and a setting saved while it ran is checked now.
      this.line(() => this.refresh([id]));
    });
    this.checking.set(id, done);
    return done;
  }

  /** Keep what a check found, as a state. */
  checkedTo(id, out) {
    let state;
    if (out.ok && out.differs) state = { code: 'not_answering', said: TOOLS_DIFFER };
    else if (out.ok) state = out.state;
    // These three come only of a service (talk): a connector says such things by its check tool.
    else if (out.why === 'needs_sign_in') state = { code: 'needs_sign_in' };
    else if (out.host && (out.why === 'unreachable' || out.why === 'timeout')) state = { code: 'unreachable', host: out.host };
    else if (out.why === 'secret_waiting') {
      // Nothing was found out, so the last word stands and it is looked at anew once the store can be read.
      this.checkedAs.delete(id);
      return { code: 'secret_waiting' };
    } else if (out.host) state = { code: 'not_answering', said: blanked(out.error, this.secretsOf(id)) };
    else { const said = out.said ? blanked(out.said, this.secretsOf(id)) : null; state = { code: 'not_answering', ...(said ? { said } : {}) }; }
    // A connector that lists other tools than its manifest names is handed
    // to no desk: what a person was shown on the Add screen is not what it is.
    if (out.ok && out.differs) this.differs.add(id); else if (out.ok) this.differs.delete(id);
    const same = isDeepStrictEqual(this.checked.get(id), state);
    this.checked.set(id, state);
    if (out.host && state.code === 'unreachable') this.askAgain(id); else this.again.delete(id);
    // (a service that is away for a night is not a line of the log at each look)
    if (!same || !this.quietly.has(id)) log(`add-on ${id}: checked, ${state.code}${state.said ? ` ("${state.said}")` : ''}`);
    return state;
  }

  /**
   * Which calls of its tools run without a prompt (beforeTool): the everyday
   * ones of an add-on from the list. Noted by its check, which is what knows
   * the tools as they are: one that asks only when a call gives an argument
   * (`unless`), and has no argument of that name, would never ask, so it is
   * not among them. Nothing is noted of files that were replaced meanwhile.
   */
  noteEveryday(id, inst, tools) {
    if (this.installs.get(id) !== inst) return;
    const before = this.everyday.get(id);
    this.everyday.set(id, everydayOf(inst.manifest, { listed: this.isListed(id) }).filter(({ tool, unless }) => {
      const takes = tools.find((t) => t.name === tool)?.takes ?? [];
      const not = unless.filter((a) => !takes.includes(a));
      if (not.length && (!before || before.some((e) => e.tool === tool))) warn(`add-on ${id}: its tool ${tool} takes no argument named ${not.join(', ')}, which its manifest goes by, so every call of it asks`);
      return !not.length;
    }));
  }

  /** A service could not be reached: when it is asked next (beat). */
  askAgain(id) {
    const wait = Math.min(this.again.has(id) ? this.again.get(id).wait * 2 : Number(this.opts.env.ORCH_ADDON_AGAIN_MS) || AGAIN_MS, AGAIN_MOST);
    this.again.set(id, { at: Date.now() + wait, wait });
  }

  /**
   * A desk's request that a service did not answer (Door.onFault): its row
   * says what the desk has just found out, since no check would run to find
   * the same. Only what is so of the add-on and not of the one request: a
   * tool that took too long, or answered nonsense, says nothing of the rest.
   */
  deskFound(id, { why, host }) {
    if (this.stopping || !this.rows.get(id)?.on) return;
    if (why === 'needs_sign_in') { this.checked.set(id, { code: 'needs_sign_in' }); this.again.delete(id); }
    else if (why === 'unreachable') { this.checked.set(id, { code: 'unreachable', ...(host ? { host } : {}) }); if (!this.again.has(id)) this.askAgain(id); }
    else if (why !== 'secret_waiting') return;
    this.line(() => this.say(id));
  }

  /** One tool of its connector, for its view. Answers the event's fields. */
  async call({ id, tool, arguments: args }) {
    const row = this.rows.get(id);
    if (!row?.on) return { ok: false, error: 'off' };
    const r = await this.resolve(id);
    const secrets = () => this.secretsOf(id);
    const fault = (message) => ({ ok: false, error: 'fault', message: blanked(message, secrets()) });
    if (!this.startable(r)) return fault(`It is not running (${this.stateOf(id, r).code}).`);
    const m = r.inst.manifest;
    if (this.differs.has(id)) return fault(TOOLS_DIFFER);
    if (typeof tool !== 'string' || !m.server.tools.includes(tool)) return fault('It has no tool of that name.');
    // While its kept copy is up, that is the one asked (OR-5, the Lead's
    // decision 6): what a view shows of the events is what the copy that
    // heard them holds. An agent's call still goes to its desk's own copy,
    // which is told of none.
    const kept = this.copies.get(id);
    const out = await (kept?.open ? (fn) => kept.talk(CALL_MS, fn) : (fn) => this.exchange(id, r, CALL_MS, fn))(async (conn) => {
      // A connector is another run of a program each time, and is looked at
      // each time (the kept copy was, at its start). A service is not asked
      // for its whole list before every call: the one tool asked for is one
      // the manifest names, above.
      if (!conn.kept && !isRemote(m) && !offers(m, await opened(conn))) return { ok: true, differs: true };
      const res = await conn.request('tools/call', { name: tool, arguments: isObj(args) ? args : {} });
      if (res.error) return { ok: true, refused: String(res.error.message ?? 'the connector refused the call') };
      // The tool said it failed: its check says why, in the same process
      // and inside the same limit (the board waits 35 s for this answer, so
      // a second start with a limit of its own would outlast it).
      let check = null;
      if (res.result?.isError === true && m.server.check_tool && tool !== m.server.check_tool) {
        check = await conn.request('tools/call', { name: m.server.check_tool, arguments: {} }).then((c) => (c.error ? null : checkSays(c.result, m)), () => null);
      }
      return { ok: true, result: res.result ?? {}, check };
    });
    if (!out.ok) {
      // It did not answer at all: checked, as after any failed call, behind this answer.
      this.line(() => { this.check(id); });
      return out.why === 'timeout' ? { ok: false, error: 'timeout', message: blanked(out.error, secrets()) } : fault(out.said ?? out.error);
    }
    if (out.differs) { this.checkedTo(id, out); this.line(() => this.refresh([id])); return fault(TOOLS_DIFFER); }
    if (out.refused) return fault(out.refused);
    if (out.result.isError === true) {
      if (out.check) { this.checked.set(id, out.check); this.line(() => this.say(id)); }
      // The tool's own words, with every saved sensitive value blanked out
      // of them and cut: they are drawn in a window. Its content is not
      // sent beside them, since that is the same words uncut.
      const message = blanked(textOf(out.result.content), secrets());
      return { ok: true, is_error: true, content: [{ type: 'text', text: message }], structured: null, message, state: this.withSign(id, r, out.check ?? this.stateOf(id, r)) };
    }
    const content = Array.isArray(out.result.content) ? out.result.content : [];
    const structured = isObj(out.result.structuredContent) ? out.result.structuredContent : null;
    if (JSON.stringify(content).length + JSON.stringify(structured).length > RESULT_MAX) return fault('Its answer is larger than 1 MB.');
    return { ok: true, is_error: false, content, structured };
  }

  /* ───────────── a desk and a connector ───────────── */

  /** Whether an add-on's row says it is on, on the desk's floor. */
  isOn(row, desk) { return !!row?.on && (row.all_floors || row.floors.has(desk.channel)); }

  /** Whether an add-on keeps off floors a guest can reach (`shared_floors: false`). Which floors those are is the board's word, in the rows it sends. */
  keepsOff(id) { return this.installs.get(id)?.manifest?.shared_floors === false; }

  /**
   * The MCP servers a desk should have: every add-on that is on, on the
   * desk's floor, with a connector that can be started, whose own check has
   * run in this run of the host and found it answering with the tools its
   * manifest names. Keyed `addon-<id>`, so a tool reads
   * `mcp__addon-<id>__<tool>` and never as the board's own server, which
   * bound folders allow whole (allowBoardTools in host/mcp.js).
   *
   * One that is not answering goes to no desk, and not only one whose tools
   * differ: Claude Code waits 30 s on a server that does not answer
   * `initialize`, and for those 30 s it answers no other control request
   * either (measured on 2.1.357, 2026-12-24: `get_settings` sent a second
   * into it came back after 29 s). The stop sign is a control request. So
   * the host's own copy is asked first, and a desk gets only what answered.
   * One that is refused or cannot reach its service does answer, and its
   * tools say so to the agent in their own words.
   *
   * A service's tools are handed over as the door's address (doorFor).
   */
  async setFor(desk) {
    const set = {};
    for (const id of [...this.rows.keys()].sort()) {
      const row = this.rows.get(id);
      if (!this.isOn(row, desk)) continue;
      // (a Claude Code that takes no hand-over is too old to be relied on to ask first: watched)
      if (this.restarts() && this.isListed(id)) continue;
      const r = await this.resolve(id);
      const found = this.checked.get(id);
      if (r.sign) {
        const at = await this.doorFor(id, r, found);
        if (at) set[`addon-${id}`] = at;
        continue;
      }
      if (!this.startable(r) || !found || found.code === 'not_answering' || this.differs.has(id)) continue;
      set[`addon-${id}`] = deskServer(this.seams.node, r.inst.dir, r.inst.manifest.server.entry_point, envOf(r.inst.manifest, r.values));
    }
    return set;
  }

  /**
   * The door to a service, for a desk (host/addon-remote.js), or null.
   *
   * First handed over when a check in this run of the host has found the
   * service answering: a Claude Code that is given no tools when it connects
   * keeps the server at none (measured, Door.listed). From then on it stays,
   * signed out or away: the door has the list, and a tool says in words why
   * it cannot be used, which an agent can tell the person. To take it off
   * the desk would have its tools vanish in the middle of a turn, and nobody
   * told why. Off, Remove and another version take it off (shutFor).
   */
  async doorFor(id, r, found) {
    if (r.missing || r.needs || r.waiting.length || !found || found.code === 'not_answering' || this.differs.has(id)) return null;
    if (!(r.sign === 'signed_in' && found.code === 'ok') && !this.theDoor?.listed(id)) return null;
    // Turned off or removed while this was looked up: its way in was shut
    // then, and is not opened again behind that.
    if (!this.rows.get(id)?.on) return null;
    try { return await this.door.open(id, r.inst.manifest); } catch (err) {
      // The desk's other add-ons are not kept from it for this one.
      warn(`add-on ${id}: nothing could be listened on for the desks (${err.code ?? err.message})`);
      return null;
    }
  }

  /** An add-on is no longer on, here, or the one it was: a sign-in that waits on the person ends, and the desks' way to its service is shut. Nothing of any other kind of add-on. */
  async shutFor(id) {
    this.signer?.stop(id);
    await this.theDoor?.close(id);
  }

  /**
   * A desk's Claude Code has just been started and has been written
   * nothing yet: hand it its add-ons' tools, and wait a moment for its
   * answer before the desk's message goes in (Desk.ensure).
   *
   * By control request, and never on the command line of a desk's start: a
   * connector given by `--mcp-config` holds the desk's first turn until it
   * has answered, measured on 2.1.357 at 27.7 s for one that never does and
   * 20 s for one that takes 20 (0.20 Stage 0, M1). Handed over this way, no
   * file of the person's is written: not ~/.claude.json, not a settings
   * file. `mcp_toggle` does write ~/.claude.json and is never sent.
   *
   * Before its first message, and not at `init`, which is where the design
   * had it: `init` comes with a turn's first message, and a set handed
   * over then is not in that turn. Measured on 2.1.357, 2026-12-24, through
   * this code and host/agent.js on haiku: handed over 111 ms after `init`,
   * the turn answered that it had no such tool, and `mcp_status` after it
   * showed the server connected. Handed over here, Claude Code answered in
   * 295 ms from its start (it takes the request before any message), that
   * turn's `init` listed the server and its three tools, and the tool was
   * called. So the first turn of every start would have gone without.
   *
   * The wait has a limit: a connector that stopped answering since its
   * check holds Claude Code's answer for its own 30 s, and a message is not
   * held for that. It goes in, and the tools are there when they are.
   */
  async deskStarted(desk, proc) {
    if (!this.rows.size) return;
    let timer;
    await Promise.race([this.hand(desk, proc), new Promise((done) => { timer = setTimeout(done, START_WAIT_MS); })]);
    clearTimeout(timer);
  }

  /**
   * A desk's Claude Code said `init`, or ended a turn: hand it its add-ons'
   * tools if they are not what it was last given (Desk.attach). Its start
   * has usually done that already (deskStarted), and then this sends
   * nothing; it is where a hand-over that failed is tried again.
   */
  deskUp(desk, proc) {
    if (!this.rows.size && !proc.addonKey) return;
    this.hand(desk, proc);
  }

  /** One hand-over at a time for a process, in the order they were asked. */
  hand(desk, proc) {
    proc.addonLine = (proc.addonLine ?? Promise.resolve()).then(() => this.handNow(desk, proc)).catch((err) => warn(`${desk.label}: handing over its add-ons' tools: ${err.message}`));
    return proc.addonLine;
  }

  async handNow(desk, proc) {
    if (desk.proc !== proc || !proc.alive) return;
    const set = await this.setFor(desk);
    // One from the list goes only to a Claude Code that asks here before each
    // call of its tools; the others go as they are.
    const listed = Object.keys(set).map((name) => [name, name.slice('addon-'.length)]).filter(([, id]) => this.isListed(id) || this.keepsOff(id)).map(([name]) => name);
    if (listed.length && !await this.watched(desk, proc)) for (const name of listed) delete set[name];
    const key = sha(set);
    // Sent only when it differs from the last one this process was given,
    // and an empty one only to a process that had one: a desk on a floor no
    // add-on is on is never sent anything.
    if (key === (proc.addonKey ?? NONE)) return;
    if (this.restarts()) { this.restartIdle(desk, proc); return; }
    // `mcp_set_servers` replaces the whole set it manages (measured, M1), so
    // the board's own server goes with it when this process was given that
    // one the same way (Desk.renew), and renew sends these with its own.
    // Answered only once every server in it has connected or failed, which
    // for one that stops answering is Claude Code's own 30 s: longer than a
    // control request is otherwise given, and an answer missed here would
    // be the same set sent again.
    const r = await proc.control('mcp_set_servers', { servers: { ...(proc.boardServers ?? {}), ...set } }, { timeoutMs: SET_SERVERS_MS });
    if (r.ok) {
      proc.addonKey = key;
      proc.addonServers = set;
      const failed = Object.keys(isObj(r.response?.errors) ? r.response.errors : {});
      log(`${desk.label}: its Claude Code was handed its add-ons' tools (${Object.keys(set).join(', ') || 'none now'})${failed.length ? `; it could not connect ${failed.join(', ')}` : ''}`);
      return;
    }
    if (/unsupported|unknown (control )?request|not supported/i.test(typeof r.error === 'string' ? r.error : JSON.stringify(r.error ?? ''))) {
      // This Claude Code does not take the request. Marked for as long as
      // the host runs this version, and from here on a desk gets its tools
      // at its start (startConfig), which for one running means ending it
      // when it is idle.
      this.byRestart = this.host.claudeVersion ?? 'unknown';
      warn(`Claude Code ${this.byRestart} answered mcp_set_servers with "${String(r.error).slice(0, 120)}": add-ons' tools reach a desk at its next start instead`);
      this.restartIdle(desk, proc);
      return;
    }
    warn(`${desk.label}: its add-ons' tools were not handed over (${r.error}); tried again at its next turn`);
  }

  /**
   * Have a desk's Claude Code ask here before each call of an add-on's tool
   * (beforeTool answers): a PreToolUse callback, given by `initialize`.
   * costmo, 2026-12-25: "Expected tools don't ask", and any other tool of an
   * add-on from the list always does, whatever mode the desk is in.
   *
   * Not permission rules, which do it for a whole tool in every mode
   * (`apply_flag_settings`, measured) and cannot read a call's arguments. Not
   * the host answering the prompt itself, which ran a tool in plan mode with
   * nobody asked. The callback's answer is laid beside everything of the
   * person's own: plan mode still asks, a deny or ask rule of theirs still
   * wins, and an allow rule does not silence a tool that asks here. Measured
   * on 2.1.357, 2026-12-25 (addon-ask-probe.mjs), a subagent's calls and
   * bypassPermissions included.
   *
   * Taken at any time, a turn's middle too, and kept through /clear, so it is
   * sent with the first add-on from the list a process is handed and a desk
   * with none is sent nothing. `onFailure: 'block'`: without it a call whose
   * callback failed ran unasked in auto mode. `hooks_applied` is Claude
   * Code's word that it took it; one that does not say so is not relied on.
   */
  async watched(desk, proc) {
    if (proc.addonWatched) return true;
    const r = await proc.control('initialize', { hooks: { PreToolUse: [{ matcher: 'mcp__addon-.*', hookCallbackIds: ['addon'], onFailure: 'block' }] } }, { timeoutMs: SET_SERVERS_MS });
    proc.addonWatched = r.ok && r.response?.hooks_applied === true;
    if (!proc.addonWatched) warn(`${desk.label}: its Claude Code did not take the callback that asks before an add-on's tool (${r.ok ? 'hooks_applied was not true' : r.error}), so it was not handed the tools of add-ons from the list; tried again at its next turn`);
    return proc.addonWatched;
  }

  /**
   * That callback's answer, for one call. Read at each call and kept nowhere,
   * so an add-on turned off, taken off the floor, replaced or updated is
   * answered for as it is now, with nothing sent to the desk. No decision for
   * one from a zip or a folder: it asks as the desk's own mode has it.
   */
  beforeTool(desk, { tool_name: name, tool_input: input } = {}) {
    const [, id, tool] = /^mcp__addon-([a-z0-9-]+)__(.+)$/.exec(String(name ?? '')) ?? [];
    if (!id) return {};
    const on = this.isOn(this.rows.get(id), desk);
    // A guest can reach this floor now, and the tools are on their way off
    // the desk (handNow): a call made in between is not one to ask about.
    if (!on && this.keepsOff(id)) return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: `${this.installs.get(id)?.manifest?.name ?? id} is not given to agents on a floor a guest can reach.` } };
    if (!this.isListed(id)) return {};
    const unasked = on && runsUnasked(this.everyday.get(id) ?? [], tool, input);
    return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: unasked ? 'allow' : 'ask' } };
  }

  /** Whether this Claude Code was found not to take `mcp_set_servers`. A new version is asked again. */
  restarts() { return this.byRestart !== null && this.byRestart === (this.host.claudeVersion ?? 'unknown'); }

  /**
   * The fallback's way to change a running desk's tools: end its Claude
   * Code while it is idle, and the next message resumes the conversation
   * with them in a file it is started with (startConfig). Done on the host's own
   * line of work (`later`), where no message is on its way into the
   * process being ended; one that is mid-turn is left, and its turn's end
   * asks again (deskUp).
   */
  restartIdle(desk, proc) {
    if (proc.addonRestart) return;
    proc.addonRestart = true;
    this.host.later.push(async () => {
      proc.addonRestart = false;
      if (desk.proc !== proc || !proc.alive) return;
      if (proc.working || proc.asks.size || proc.takenWaits.size || desk.turnState === 'working') return;
      if (sha(await this.setFor(desk)) === (proc.addonKey ?? NONE)) return;
      log(`${desk.label}: its add-ons' tools changed and this Claude Code takes them only at a start, so its idle process was ended; its next message resumes the conversation with them`);
      await desk.stop();
    });
  }

  /**
   * For a start in the fallback only: the desk's add-ons as one more
   * `--mcp-config`, a file of the host's own whose path goes on the command
   * line. Never the JSON itself, which the first cut of this passed: a
   * command line is read by every program on the computer that runs `ps`,
   * and the servers' `env` holds the add-ons' sensitive settings.
   *
   * The board's own key reaches a seat's Claude Code the same way, a
   * binding file of mode 0600 in a 0700 folder of the host's (writeConfig
   * in host/seats.js), and that is the precedent. That file stays, since
   * the plugin's hook reads it at every event. This one has one reader,
   * the Claude Code being started, so it goes as soon as that process has
   * said `init` or has ended, whichever comes first (startedWith), and a
   * host killed in between has it taken away at its next start
   * (sweepStarts). Each start has a file of its own, named by nothing a
   * desk is called, and what is in it is never logged.
   *
   * Claude Code reads the file as it starts and not again, measured on
   * 2.1.357 (signed out, a config folder of its own): 200 ms after its
   * spawn and before any message it listed the file's server, and with
   * the file then removed the server stayed connected through a
   * reconnect, the next `init`, which listed its tools, and that turn.
   * `ps` had the path, and the key on no program's command line.
   *
   * Where it cannot be written the desk starts without its add-ons' tools
   * and is counted as holding this set: a start asked for again at every
   * turn's end would end the desk's Claude Code after every message.
   *
   * The cost of the fallback is the one M1 measured, a first turn held
   * while each connector answers.
   */
  async startConfig(desk) {
    if (!this.restarts() || !this.rows.size) return null;
    const set = await this.setFor(desk);
    if (!Object.keys(set).length) return null;
    const dir = this.startsDir();
    const file = dir ? join(dir, `${this.startsTag()}.${randomUUID()}.mcp.json`) : null;
    try {
      if (!file) throw new Error('this host has no folder of its own');
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      // A folder that was there keeps its mode through mkdir; say it again.
      chmodSync(dir, 0o700);
      // `wx`: a new file or none. Nothing already at that name is written through.
      writeFileSync(file, JSON.stringify({ mcpServers: set }), { mode: 0o600, flag: 'wx' });
    } catch (err) {
      warn(`${desk.label}: the file its add-ons' tools are started from could not be written (${err.code ?? err.message}); its Claude Code starts without them`);
      return { path: null, key: sha(set), servers: {} };
    }
    this.startFiles.add(file);
    return { path: file, key: sha(set), servers: set };
  }

  /** The Claude Code a start's file was written for (startConfig): the file goes at its `init` or its end, whichever comes first. */
  startedWith(proc, file) {
    const done = () => this.dropStart(file);
    proc.once('init', done);
    proc.once('exit', done);
  }
  dropStart(file) {
    this.startFiles.delete(file);
    try { rmSync(file, { force: true }); } catch { /* the next start of the host sweeps it */ }
    this.dropStartsDir();
  }
  /** The folder goes with its last file: a host with nothing started that way keeps nothing of it. */
  dropStartsDir() {
    try { rmdirSync(this.startsDir()); } catch { /* not empty, or not there */ }
  }

  /** Where the fallback's files go: a folder beside the host's other files, named as they are (seams). Null on a host with no folder of its own. */
  startsDir() {
    const { dataDir, configName } = this.opts;
    return dataDir ? join(dataDir, configName === 'host' ? 'addon-starts' : `${configName}.addon-starts`) : null;
  }
  /** What every file this host writes there begins with: its id, as a sum. */
  startsTag() { return createHash('sha1').update(String(this.host.cfg?.hostId ?? '')).digest('hex').slice(0, 12); }

  /**
   * At the host's start (the constructor: a Host is made once, by main):
   * every file an earlier run of this host left in that folder is removed.
   * One is left only by a host killed between starting a Claude Code and
   * that process's `init`, and nothing reads it again: a Claude Code that
   * outlived the host read it as it started.
   *
   * Only files named for this host's id. Two hosts can have one folder (a
   * development host started by hand beside the installed one), and a file
   * of the other's may be one its Claude Code is about to read. Such a
   * file is that host's to sweep.
   */
  sweepStarts() {
    const dir = this.startsDir();
    if (!dir) return 0;
    let names = [];
    try { names = readdirSync(dir); } catch { return 0; }   // no folder: no fallback start was ever made here
    const mine = `${this.startsTag()}.`;
    let gone = 0;
    for (const name of names) {
      if (!name.startsWith(mine) || this.startFiles.has(join(dir, name))) continue;
      try { rmSync(join(dir, name), { force: true }); gone++; } catch { /* not a file, or not ours to remove */ }
    }
    this.dropStartsDir();
    if (gone) log(`removed ${gone} file${gone === 1 ? '' : 's'} an earlier run left of add-ons' tools for a Claude Code it was starting`);
    return gone;
  }

  /**
   * Every desk whose Claude Code is running, looked at again: after a sync,
   * and after a check has answered, which is what makes a connector one a
   * desk is handed, or no longer one (setFor).
   *
   * Every one, whatever it has been asked before. This skipped a process
   * that had not been through deskStarted or deskUp with an add-on on the
   * host, and a desk started before the first add-on was added is exactly
   * that: nothing was asked of it at its start, rightly, and it has said no
   * `init` until it is written a message. The desktop app's walk on
   * 2.1.357 had one. Its add-on was added, its key set and its check ok,
   * and the desk was handed nothing until its first message's `init`, too
   * late for that turn (deskStarted has the measurement). Nothing is sent
   * to a desk whose set is what it has (handNow), so looking costs a desk
   * on another floor nothing.
   */
  async handAll() {
    for (const desk of this.host.desks?.values() ?? []) {
      const proc = desk.proc;
      if (proc?.alive) this.hand(desk, proc);
    }
  }

  /* ───────────── what the board asks ───────────── */

  /** One thing at a time, in the order asked, on a line of its own: never the host's, which carries every desk's messages. */
  line(fn) {
    const next = this.queue.then(fn).catch((err) => warn(`add-ons: ${err.stack ?? err.message}`));
    this.queue = next;
    return next;
  }

  /** The same line, for a caller that wants what came of it: what `fn` returned, or its error thrown. */
  turn(fn) {
    return new Promise((ok, no) => { this.line(() => Promise.resolve().then(fn).then(ok, no)); });
  }

  /**
   * `addon` work. Started and not awaited by the host's line (Host.handle):
   * an add fetches its files, a secret may wait on the app, and a check or
   * a call runs a program for up to 30 s. Each is answered by one event.
   * An add, a check and a call start in their turn and are not waited for
   * here, so a slow list or connector holds no other add-on's work.
   */
  work(item) {
    const p = isObj(item?.payload) ? item.payload : {};
    const answer = (fields) => this.host.emit({ type: 'addon', req: p.req ?? null, op: p.op ?? null, ...fields }, true);
    return this.line(async () => {
      if (!this.capable()) { answer({ ok: false, error: 'addon_host_cannot', detail: this.seams.why }); return; }
      const id = typeof p.id === 'string' && ADDON_NAME.test(p.id) ? p.id : null;
      const failed = (err) => {
        warn(`add-ons: ${p.op} failed (${err.stack ?? err.message})`);
        answer({ ok: false, error: 'addon_host_failed', detail: String(err.code ?? err.message).slice(0, 200) });
      };
      try {
        switch (p.op) {
          case 'add': this.opAdd(id, p).then(answer, failed); break;
          case 'sync': answer(await this.opSync(p, { madeAt: (item.held_since ?? Date.now()) - (Number(item.waited_ms) || 0) })); break;
          case 'secret': answer(id ? await this.opSecret(id, p) : { ok: false, error: 'addon_none' }); break;
          case 'forget': answer(id ? await this.opForget(id, p) : { ok: false, error: 'addon_none' }); break;
          case 'remove': answer(id ? await this.opRemove(id) : { ok: false, error: 'addon_none' }); break;
          case 'check':
            if (!id) { answer({ ok: false, error: 'addon_none' }); break; }
            this.check(id).then((state) => answer({ ok: true, id, state }));
            // Said as `checking` at once, for whoever is looking at its row.
            await this.say(id);
            break;
          case 'call':
            if (!id) { answer({ ok: false, error: 'off' }); break; }
            this.call({ id, tool: p.tool, arguments: p.arguments }).then((out) => answer({ id, ...out }), (err) => answer({ id, ok: false, error: 'fault', message: blanked(err.message, this.secretsOf(id)) }));
            break;
          case 'signin':
            if (!id) { answer({ ok: false, error: 'addon_none' }); break; }
            // The answer first and the state behind it, as the board reads them.
            this.opSignIn(id).then((out) => { answer({ id, ...out }); this.line(() => this.say(id)); }, failed);
            break;
          default: answer({ ok: false, error: 'addon_op', detail: `this host does not know "${String(p.op).slice(0, 40)}"` });
        }
      } catch (err) { failed(err); }
    });
  }

  /**
   * `add { id, manifest, keep, list | file }`: one add-on fetched, held to
   * what the person was shown, and copied in or put in place of the one of
   * that id. One question and one answer, since the person pressed once.
   *
   *   list   { version, size, sha256 }   from the public list (fromList)
   *   file   { sha256, take }            the board's own files (fromFile)
   *
   * `manifest` is the one the screen was drawn from: the list's index has
   * each add-on's own addon.json in it, and the board read a file's before
   * it was shown. What arrived must be that one, and is held to it here.
   *
   * The files arrive off the shared line. Everything of the disk is in one
   * turn on it, so it crosses no other add, sync or removal.
   */
  async opAdd(id, p) {
    const sent = isObj(p.manifest) ? p.manifest : null;
    const listed = p.list !== undefined;
    const invalid = (detail) => ({ ok: false, error: 'addon_invalid', detail });
    if (!id || sent?.id !== id) return invalid('The add names no add-on and its manifest.');
    if (listed === (p.file !== undefined)) return invalid('The add is of neither the list nor a file.');
    if (listed && sent.version !== p.list?.version) return invalid('That is not an entry of the list.');
    const got = await (listed ? this.fromList(id, p.list) : this.fromFile(p.file));
    if (!got.ok) return got;
    return this.turn(() => this.unpackAnd(id, got.files, (r) => {
      // The person was shown the manifest that was sent. One that differs
      // from it in anything (a tool, a site, a setting) is not what they
      // said yes to, and the sum does not cover that by itself: it says the
      // bytes are the ones named, not that they are the ones described.
      // (By way of JSON, as the one sent has come: -0 is 0 there.)
      const found = JSON.parse(JSON.stringify(r.manifest));
      if (!isDeepStrictEqual(found, sent)) {
        const which = [...new Set([...Object.keys(found), ...Object.keys(sent)])].filter((k) => !isDeepStrictEqual(found[k], sent[k]));
        return { ok: false, error: listed ? 'list_mismatch' : 'addon_changed', detail: `Its addon.json is not the one that was shown (${which.join(', ').slice(0, 120)}).` };
      }
      return this.copyIn(r, {
        keep: p.keep === true,
        source: listed ? `list:${id}` : 'file',
        note: listed ? { list: id, version: got.version, sha256: got.sha256 } : { file: got.sha256, version: r.manifest.version },
      });
    }));
  }

  /**
   * An add's files as a new folder of this host's, 0700 and its files 0600,
   * read there exactly as an add-on in the store is read (readFolder), and
   * `then` given what was read. The folder is gone when that has answered,
   * whatever it answered: nothing unpacked is kept for later, so nothing a
   * person did not add is ever left on their computer.
   */
  async unpackAnd(id, files, then) {
    const root = this.fetchedDir();
    const dir = join(root, `${id}.${randomUUID().slice(0, 8)}`);
    try {
      mkdirSync(root, { recursive: true, mode: 0o700 });
      mkdirSync(dir, { mode: 0o700 });
      for (const f of files) writeFileSync(join(dir, f.name), f.data, { mode: 0o600 });
      const r = this.readFolder(dir);
      // (files with no manifest among them are not "no add-on there" to a person who chose one)
      return r.ok ? await then(r) : { ...r, error: 'addon_invalid' };
    } finally {
      try { rmSync(dir, { recursive: true, force: true }); rmdirSync(root); } catch { /* the next start of the host sweeps it */ }
    }
  }

  /**
   * Copy an add-on in, or replace the one of that id. Only the files its
   * manifest names are written, and `source.json` beside them: the list's
   * entry or the file they came from.
   *
   * Its sensitive values are kept only when the board says to (`keep`, by
   * its row) and this host's own note says the one before it came from the
   * same place (sourceOf). Either alone can be wrong: a board put back from
   * a backup, a note of files somebody else put there. Without both they
   * are forgotten first: a file that merely claims an id never receives the
   * key that was given to another program (the contract, POST
   * /api/addons/add). A later version from the list is the same source.
   * From a file it is the person who says so ("Add again" on that row), and
   * the board who passes it on.
   */
  async copyIn(r, { keep, source, note }) {
    const m = r.manifest;
    const store = this.storeDir({ make: true });
    if (!store) return { ok: false, error: 'addon_host_failed', detail: 'its folder could not be made' };
    const was = this.installed(m.id);
    const before = this.sourceOf(m.id);
    const sameSource = keep && before !== null && before === source;
    const sensitive = (man) => Object.entries(man?.user_config ?? {}).filter(([, s]) => s.sensitive).map(([k]) => k);
    const now = new Set(sensitive(m));
    // The sign-in, by the same rule, and in front of the rest since it is
    // taken back at the service too, which needs what is kept: it stays for
    // the same source and the same service, and one at another address is
    // like a renamed key. It goes as well when this version asks for a scope
    // the last did not: what a person said yes to at the service was the
    // last one's, and a tool that needs the new one would be refused with
    // nothing on the row to say why. (No manifest names the key it is under, so it is in
    // no list of keys.) A page that still waits was for the add-on that is
    // going. One that was never such an add-on is asked nothing of.
    if (isRemote(m) || isRemote(was?.manifest) || (!was && before !== null)) {
      await this.shutFor(m.id);
      const stays = sameSource && isRemote(m) && asksNoMore(was?.manifest, m) && await this.signIn.state(m.id, m) !== 'needs_sign_in';
      const f = stays ? { ok: true } : await this.signIn.forget(m.id);
      if (!f.ok) return { ok: false, error: 'addon_host_failed', detail: `its sign-in could not be forgotten (${f.error})` };
    }
    // What is forgotten: everything when the source differs (or is not
    // known), and from the same source the keys its new manifest no longer
    // has, a renamed key being a new key.
    const dropped = [];
    for (const key of new Set([...sensitive(was?.manifest), ...now])) {
      if (sameSource && now.has(key)) continue;
      const have = await this.secrets.get(m.id, key);
      if (have.unreadable || !empty(have.value)) dropped.push(key);
    }
    if (!sameSource) {
      const f = await this.secrets.forget(m.id);
      if (!f.ok) return { ok: false, error: 'addon_host_failed', detail: `its saved values could not be forgotten (${f.error})` };
    } else for (const key of dropped) await this.secrets.forget(m.id, key);
    const dest = join(store, m.id);
    const tmp = join(store, `.${m.id}.${randomUUID().slice(0, 8)}`);
    // The old folder is moved aside, the new one moved in, and only then is
    // the old one deleted: one whole version is always in place. Deleting
    // it first left neither when it would not all go (a folder in use on
    // Windows, a file somebody made unwritable): its files went, the folder
    // stayed, and the new copy was deleted after them. What will not go now
    // stays under a `.` name, which every sync sweeps (opSync).
    const aside = join(store, `.${m.id}.${randomUUID().slice(0, 8)}`);
    let moved = false;
    try {
      mkdirSync(tmp, { mode: 0o700 });
      for (const [name, bytes] of Object.entries(r.files)) writeFileSync(join(tmp, name), bytes, { mode: 0o600 });
      writeJson(join(tmp, 'source.json'), note);
      // The old note goes before the files do and the new one comes after
      // them: a host killed in between has none, which forgets.
      if (!sameSource) this.noteSource(m.id, null);
      if (existsSync(dest)) { renameSync(dest, aside); moved = true; }
      try { renameSync(tmp, dest); } catch (err) { if (moved) { renameSync(aside, dest); moved = false; } throw err; }
      this.noteSource(m.id, source);
    } catch (err) {
      try { rmSync(tmp, { recursive: true, force: true }); } catch { /* a `.` name: the next sync sweeps it */ }
      throw err;
    }
    if (moved) try { rmSync(aside, { recursive: true, force: true }); } catch { /* a `.` name: the next sync sweeps it */ }
    this.installs.delete(m.id);
    // Another version's program is not told of events as the last one was: its kept copy ends, and it is looked at again at the sync that ends the add.
    this.ears.delete(m.id);
    this.copies.get(m.id)?.reset();
    this.noteFlags();
    this.kept.delete(m.id);
    this.checked.delete(m.id);
    this.everyday.delete(m.id);
    this.differs.delete(m.id);
    this.signInError.delete(m.id);
    this.again.delete(m.id);
    this.addedAt.set(m.id, Date.now());
    this.bump(m.id);
    // A new one waits for the board's sync to say where it is on, and one
    // the board already has for the same sync, which ends the add (refresh).
    if (this.rows.has(m.id)) this.unsynced.add(m.id);
    log(`add-on ${m.id} ${m.version}: ${was ? 'replaced' : 'added'} from ${source === 'file' ? 'a file' : 'the list'}${dropped.length ? `; ${dropped.length} saved value${dropped.length === 1 ? '' : 's'} forgotten` : ''}`);
    // `sizes`: the connector never goes to the board, so its size is this host's word there.
    return { ok: true, manifest: m, icon: r.icon, view: r.view, sizes: r.sizes, same_source: sameSource, dropped };
  }

  /**
   * The board's rows for this host, all of them. What this host holds that
   * is not among them is no longer added, and goes: its files, its
   * sensitive values, its tools on the desks. That is how a `remove` this
   * host never did is done after all (taken, and the host killed before it
   * ran), and how a folder copied for an add the board then did not keep
   * is taken away.
   *
   * One thing is not dropped on a sync's word: files copied in after that
   * sync was made, or within NEW_MS before. The board makes an add-on's row
   * when the add's answer reaches it, so a sync made before then (a
   * registration's, another add-on's save) cannot name it, and dropping on
   * that would take away what was added a moment ago; the row would then
   * read `missing`. Such files wait, handed to no desk, for a sync made
   * after them. When a sync was made is the board's own word (`waited_ms`,
   * its clock alone, a second coarse) taken off this computer's clock at
   * the moment the work arrived.
   *
   * With no sync at all nothing is dropped, on purpose: a host started
   * against a board that tells it nothing (an older board, one whose
   * database was put back, one with no row for it) keeps what a person
   * typed, and hands it to no desk, since only a row puts a connector on a
   * desk. So a host killed between taking the `remove` of its last add-on
   * and doing it keeps those files and values, unused, until the board next
   * says its rows.
   */
  async opSync(p, { madeAt = Date.now() } = {}) {
    const rows = new Map();
    for (const a of Array.isArray(p.addons) ? p.addons : []) {
      if (!isObj(a) || typeof a.id !== 'string' || !ADDON_NAME.test(a.id)) continue;
      rows.set(a.id, { id: a.id, on: a.on === true, all_floors: a.all_floors === true, floors: new Set((Array.isArray(a.floors) ? a.floors : []).filter((f) => typeof f === 'string')), settings: isObj(a.settings) ? a.settings : {} });
    }
    for (const id of this.rows.keys()) if (!rows.has(id)) { this.said.delete(id); this.checkedAs.delete(id); this.waiting.delete(id); this.ears.delete(id); this.copies.get(id)?.reset(); }
    this.rows = rows;
    this.noteFlags();
    this.unsynced.clear();
    for (const [id, row] of rows) if (!row.on) await this.shutFor(id);
    const store = this.storeDir();
    let held = [];
    try { held = store ? readdirSync(store, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name) : []; } catch { held = []; }
    // And one whose folder is gone but which was here: its saved values are still kept.
    for (const name of new Set([...held, ...Object.keys(this.sources())])) {
      if (rows.has(name)) continue;
      // A copy an add never finished (the host was killed in it): nothing reads it.
      // And an old version a replace or a Remove could not delete: until it can be, it is tried again here.
      if (name.startsWith('.')) { try { rmSync(join(store, name), { recursive: true, force: true }); } catch { /* still in use: the next sync */ } continue; }
      if (!ADDON_NAME.test(name)) continue;
      if ((this.addedAt.get(name) ?? 0) > madeAt - NEW_MS) continue;
      log(`add-on ${name}: not among the board's add-ons for this computer, so its files and saved values here were removed`);
      await this.opRemove(name);
    }
    await this.refresh();
    const states = [];
    for (const id of rows.keys()) states.push({ id, state: JSON.parse(this.said.get(id)) });
    return { ok: true, states };
  }

  /**
   * Sensitive values, saved. They never ride the work queue, which is a
   * table of the board's database and so in every backup: the work carries
   * the keys and a one-time token, and the values are fetched with it once.
   */
  async opSecret(id, p) {
    const inst = this.installed(id);
    if (!inst) return { ok: false, error: 'addon_none' };
    const keys = (Array.isArray(p.keys) ? p.keys : []).filter((k) => typeof k === 'string' && KEY_NAME.test(k) && inst.manifest.user_config?.[k]?.sensitive);
    const door = await this.taken('/api/host/addon-secret', p.take);
    if (!door.ok) return door;
    const got = door.body;
    // The door says whose values these are: kept only for the add-on this work named.
    if (typeof got?.id === 'string' && got.id !== id) return { ok: false, error: 'take_gone', detail: 'the values were another add-on\'s' };
    const values = isObj(got?.values) ? got.values : {};
    const set = [];
    let failed = null;
    for (const key of keys) {
      const v = values[key];
      const text = ['string', 'number', 'boolean'].includes(typeof v) ? String(v) : null;
      if (text === null || text.length > 500) continue;
      // An empty value is the setting cleared.
      const r = text === '' ? await this.secrets.forget(id, key) : await this.secrets.set(id, key, text);
      if (r.ok) set.push(key); else failed = r.error;
    }
    // Only when something was kept or dropped: a save that named no
    // sensitive setting of its manifest changed nothing, and is no reason
    // to start its connector for a check.
    if (set.length || failed) {
      this.kept.delete(id);
      this.bump(id);
      this.line(() => this.refresh([id]));
    }
    return failed ? { ok: false, error: 'store', detail: String(failed).slice(0, 200), set } : { ok: true, set };
  }

  /**
   * The person pressed Sign in: the service's page is found and opened in
   * the browser of this computer (host/addon-signin.js), and that is the
   * answer, `{ ok: true, open: true }` or why it could not be. What they do
   * there comes later and is a state: `signing_in` while the page waits, then
   * a check's own once they are in, or `needs_sign_in`.
   *
   * Off the shared line, since finding the page asks the service several
   * things. Pressed again while one waits, the same page is opened again.
   */
  async opSignIn(id) {
    const inst = this.installed(id);
    if (!isRemote(inst?.manifest)) return { ok: false, error: 'addon_none' };
    if (!this.rows.get(id)?.on) return { ok: false, error: 'off' };
    this.signInError.delete(id);
    const { done, ...out } = await this.signIn.start(id, inst.manifest);
    if (!out.ok) this.noteSignIn(id, out);
    else if (done && this.signingIn.get(id) !== done) {
      this.signingIn.set(id, done);
      done.then((end) => this.signInEnded(id, done, end));
    }
    return out;
  }

  /** What a press came to, for the row. */
  noteSignIn(id, out) {
    if (!out.ok && SIGNIN_SAID.includes(out.error) && this.rows.has(id)) this.signInError.set(id, { code: out.error, ...(out.host ? { host: out.host } : {}) }); else this.signInError.delete(id);
  }

  /** A sign-in is over, however it ended. In: its add-on is not what it was last checked as, so it is checked, and the desks get its tools when that answers. */
  signInEnded(id, done, end) {
    if (this.signingIn.get(id) === done) this.signingIn.delete(id);
    if (this.stopping) return;
    this.noteSignIn(id, end);
    if (end.ok) this.bump(id);
    this.line(() => this.refresh([id]));
  }

  async opForget(id, p) {
    const keys = Array.isArray(p.keys) ? p.keys.filter((k) => typeof k === 'string' && KEY_NAME.test(k)) : null;
    let failed = null;
    // All of them is the sign-in too, which goes by its own way: it is in use from memory, and is taken back at the service.
    if (isRemote(this.installed(id)?.manifest) && (!keys || keys.includes(SIGN_IN_KEY))) { const r = await this.signIn.forget(id); if (!r.ok) failed = r.error; }
    if (keys) for (const key of keys) { const r = await this.secrets.forget(id, key); if (!r.ok) failed = r.error; }
    else { const r = await this.secrets.forget(id); if (!r.ok) failed = r.error; }
    this.kept.delete(id);
    this.bump(id);
    this.line(() => this.refresh([id]));
    return failed ? { ok: false, error: 'store', detail: String(failed).slice(0, 200) } : { ok: true };
  }

  /**
   * Its files, its sensitive values and its tools on the desks. Nothing of
   * it is left on this computer, and a sign-in is taken back at the service,
   * which nothing here waits for (SignIn.forget). Where its files are gone
   * there is nothing to say which kind it was, so the store is asked.
   */
  async opRemove(id) {
    await this.shutFor(id);
    const inst = this.installed(id);
    const signed = !inst || isRemote(inst.manifest) ? await this.signIn.forget(id) : { ok: true };
    const all = await this.secrets.forget(id);
    const f = signed.ok ? all : signed;
    const store = this.storeDir();
    if (store) {
      // A folder that will not go (in use on Windows, a file made
      // unwritable) is moved aside under a `.` name, which every sync
      // sweeps; one that will not move either is still not among the
      // board's add-ons, and the next sync removes it. Either way the
      // removal below is finished: it threw here, after the values were
      // forgotten, and left the add-on half removed (2026-12-25).
      const dir = join(store, id);
      try { rmSync(dir, { recursive: true, force: true }); } catch (err) {
        try { renameSync(dir, join(store, `.${id}.${randomUUID().slice(0, 8)}`)); } catch { warn(`add-on ${id}: its folder could not be removed yet (${err.code ?? err.message})`); }
      }
      // The folder itself too, once it is empty, when it is this host's own
      // default: one the app named is the app's.
      if (!this.opts.env.ORCH_ADDONS_DIR) { try { if (!readdirSync(store).length) rmdirSync(store); } catch { /* not empty, or gone */ } }
    }
    // Last, and only once its values are gone: while the note stands, the board's next word on what is added tries again.
    if (f.ok) this.noteSource(id, null);
    for (const m of [this.rows, this.installs, this.kept, this.rev, this.checked, this.checkedAs, this.everyday, this.said, this.addedAt, this.signInError, this.signingIn, this.again]) m.delete(id);
    this.differs.delete(id);
    this.waiting.delete(id);
    this.unsynced.delete(id);
    this.dropKept(id);
    log(`add-on ${id}: removed`);
    await this.handAll();
    return f.ok ? { ok: true } : { ok: false, error: 'store', detail: String(f.error).slice(0, 200) };
  }

  /**
   * At each registration: a sensitive value that could not be read (a
   * keyring that was away) is read again, and its add-on comes back by
   * itself. Costs nothing while none is waiting, and is no check of a
   * connector.
   *
   * And of the services people sign in to: a renewed sign-in the store would
   * not take is saved again (SignIn.beat), and one that could not be reached
   * is asked again, less and less often. A connector is not, since its check
   * spends the person's own limit at a service and its tools are on the desks
   * meanwhile. A service's check is the two requests any program begins with,
   * and until one is answered no desk has its tools (doorFor): a computer
   * that woke before its network would go without them until somebody pressed
   * Try again.
   */
  beat() {
    if (this.waiting.size) this.line(() => this.refresh([...this.waiting]));
    this.signer?.beat().catch((err) => warn(`add-ons: saving a renewed sign-in: ${err.message}`));
    for (const [id, { at }] of this.again) if (at <= Date.now() && this.rows.get(id)?.on && !this.checking.has(id)) this.check(id, { quiet: true });
  }

  /**
   * The host is stopping: our own connectors go with it. A desk's are its
   * Claude Code's children and end with that. A sign-in that waits on the
   * person ends. The desks' door stays for the turns they are finishing
   * (ended).
   */
  stop() {
    this.stopping = true;
    this.hears = false;
    this.ears.clear();
    this.signer?.close();
    // (a kept copy is among the children: closed first, so its exit starts no other)
    for (const kept of this.copies.values()) kept.close({ now: true });
    for (const child of this.children) { try { child.kill('SIGTERM'); } catch { /* gone */ } }
  }

  /**
   * And its desks have ended: the door shuts, and a renewed sign-in that is
   * only in memory is given to the store once more, since without it the
   * person signs in again. Two seconds of that, and the host goes on.
   */
  async ended() {
    let timer;
    await Promise.race([
      Promise.all([this.theDoor?.stop(), this.signer?.beat()]).catch((err) => warn(`add-ons: as the host stops: ${err.message}`)),
      new Promise((done) => { timer = setTimeout(done, 2000); }),
    ]);
    clearTimeout(timer);
    // A kept copy that did not go when asked is killed, by pid: it has no
    // desk's Claude Code over it to end it, and would outlive this host.
    for (const kept of this.copies.values()) kept.kill();
  }

  /** Every connector this host runs, killed at once: for process.on('exit') after an error nothing caught, where no stop has run and nothing can be waited for. */
  endNow() { for (const child of this.children) { try { child.kill('SIGKILL'); } catch { /* gone */ } } }
}
