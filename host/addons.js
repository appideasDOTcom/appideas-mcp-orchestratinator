/**
 * Add-ons, the host's half (contract board.addons; 0.20 Stage 1).
 *
 * An add-on is a folder with a manifest and, optionally, a connector: one
 * JavaScript file that speaks MCP over stdin and stdout. The board keeps
 * which add-ons there are, on which floors, and their plain settings. This
 * computer keeps the files, the sensitive settings, and runs the program.
 *
 * What the board asks arrives as one work kind, `addon`, with `{ req, op }`,
 * and each is answered by one `addon` event carrying the same `req`:
 *
 *   read    a folder's manifest and icon, for the Add screen; nothing copied.
 *           With `list` in place of `path`: one add-on of the public list,
 *           fetched, held to the list's size and sha256 and unpacked into a
 *           folder of this host's, then read as any folder is (opReadList)
 *   add     the files the manifest names, copied into this host's own folder,
 *           from the folder named or from the one a `list` read unpacked
 *   sync    every add-on of this host as the board has it: on, floors, settings;
 *           what this host holds that is not among them goes (opSync)
 *   secret  sensitive values, fetched once from the board by a one-time token
 *   forget  sensitive values dropped
 *   remove  its files, its sensitive values and its tools on the desks, gone
 *   check   "Try again": is its connector answering, and what does it say
 *   call    one tool of its connector, for its view
 *
 * Two copies of a connector run, each started the same way (connectorCommand):
 *
 *   a desk's   started by the desk's Claude Code, which the host hands the
 *              command to as the MCP server `addon-<id>` (hand, below);
 *   our own    started here for one check or one call and ended after it.
 *
 * With no add-on added nothing here makes a folder, a file or a process: the
 * store is made by the first `add`, and everything else waits for a `sync`
 * that names a row, which the board sends when a run of this host or its
 * rows are new to it and never while it has none. A registration says
 * `addons: 1` and nothing more.
 */
import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { accessSync, chmodSync, constants as fsc, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, rmdirSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { envOf, hostOfSite, needsOf, validateManifest } from './addon-manifest.js';
import { ArchiveFault, unpackTgz } from './addon-tar.js';
import { ADDON_NAME, KEY_NAME, openSecrets, secretsKind } from './addon-secrets.js';
import { writeJson } from './mcp.js';
import { log, warn } from './log.js';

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
/** What the board quotes of a connector's own words, at most (the contract, "what the board quotes"). */
const SAID_MAX = 160;
/** A tool's answer to a view, at most (the contract, "result"). */
const RESULT_MAX = 1024 * 1024;
const MANIFEST_MAX = 256 * 1024;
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
export const ARCHIVE_MOST = 4 * 1024 * 1024;
/** How long an archive is given to arrive, its headers and its body together. `ORCH_ADDON_FETCH_MS` is a test's. */
export const FETCH_MS = 30_000;
/** How long a folder fetched from the list and never added is kept. */
export const FETCHED_KEEP_MS = 24 * 60 * 60_000;
const VERSION = /^(0|[1-9][0-9]{0,5})\.(0|[1-9][0-9]{0,5})\.(0|[1-9][0-9]{0,5})$/;

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const empty = (v) => v === undefined || v === null || v === '';
const sha = (v) => createHash('sha256').update(JSON.stringify(v)).digest('hex');
const NONE = sha({});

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

/**
 * The three things a host needs before it says it can run add-ons (the
 * contract, "the host"), read from where this one was started. Nothing is
 * made or started to find out.
 *
 *   dir      ORCH_ADDONS_DIR, else a folder beside the host's own config
 *   secrets  ORCH_ADDON_SECRETS=parent and a port to ask, else a file beside it
 *   node     ORCH_ADDON_NODE, else this process's own Node when that is one
 *
 * Under the desktop app this process is not a Node a program can be run
 * with (Electron's helper, RunAsNode off: the canary's probeNode met the
 * same), and its secrets belong in the credential store, so there the app
 * names all three or the host has none: a host the app gives nothing is one
 * serving a building its person joined as a guest, and an owner cannot put
 * a program on a guest's computer. A guest's host is also known by its id,
 * which the relay holds to `<operator>~…` (HOST_ID_ROUTES in src/relay.js):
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
 * The command line of a connector, an argument list, built fresh each time
 * it is wanted and stored nowhere: the Node the app carries moves with an
 * update on Windows and at every launch on Linux.
 *
 * Confined by Node's own permission model, measured on 24.22.2 (0.20 Stage
 * 0, D3): no file outside its folder, no write at all, no program, worker,
 * native code or eval. Not the network. `realDir` is the folder's real path
 * and nothing else: given `/var/…` on a Mac, where that is a link to
 * `/private/var/…`, Node refuses to read its own script and never starts
 * (ERR_ACCESS_DENIED, resource '/var').
 */
export function connectorCommand(node, realDir, entry) {
  return { command: node, args: ['--permission', `--allow-fs-read=${realDir}`, '--disallow-code-generation-from-strings', join(realDir, entry)] };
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
 * there is none (Windows) the connector is its child, given its three
 * streams, and ended with it. On Windows SystemRoot is kept: Node there
 * cannot open a socket without it, and a connector always has the network.
 * Neither Windows path has been run there.
 */
const LAUNCH = [
  'const [dir, entry, ...keep] = process.argv.slice(1);',
  'const env = {};',
  'for (const k of process.platform === "win32" ? [...keep, "SystemRoot"] : keep) if (process.env[k] !== undefined) env[k] = process.env[k];',
  'const args = ["--permission", "--allow-fs-read=" + dir, "--disallow-code-generation-from-strings", require("node:path").join(dir, entry)];',
  'if (typeof process.execve === "function") process.execve(process.execPath, [process.execPath, ...args], env);',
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

class Fault extends Error {
  constructor(why, message) { super(message); this.why = why; }
}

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
    track?.add(child);
    let stderr = '';
    let gone = false;
    let closed = false;
    let nextId = 0;
    const waits = new Map();
    const drop = (fault) => { for (const w of waits.values()) w.reject(fault); waits.clear(); };
    const whenClosed = new Promise((done) => {
      child.once('close', () => { closed = true; track?.delete(child); done(); });
      child.once('error', (err) => { gone = true; closed = true; track?.delete(child); drop(new Fault('spawn', err.message)); done(); });
    });
    child.once('exit', (code, signal) => { gone = true; drop(new Fault('exited', `it ended (${signal ?? `code ${code}`}) before it answered`)); });
    child.stderr.on('data', (d) => { stderr = (stderr + d).slice(-4000); });
    child.stdin.on('error', () => { /* written to after it left: its exit says so */ });
    createInterface({ input: child.stdout }).on('line', (line) => {
      let m;
      try { m = JSON.parse(line); } catch { return; }
      const w = m && typeof m === 'object' && m.id !== undefined && m.method === undefined ? waits.get(m.id) : null;
      if (w) { waits.delete(m.id); w.resolve(m); }
    });
    const write = (o) => { try { child.stdin.write(`${JSON.stringify(o)}\n`); } catch { /* gone */ } };
    const conn = {
      request: (method, params) => new Promise((res, rej) => {
        if (gone) { rej(new Fault('exited', 'it ended before it answered')); return; }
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

/** The start of every exchange: initialize, and the names tools/list gives. */
async function opened(conn) {
  const init = await conn.request('initialize', { protocolVersion: PROTOCOL, capabilities: {}, clientInfo: { name: 'orchestratinator', version: '1' } });
  if (init.error) throw new Fault('protocol', `initialize: ${init.error.message ?? 'refused'}`);
  conn.notify('notifications/initialized');
  const names = [];
  let cursor;
  for (let page = 0; page < 20; page++) {
    const r = await conn.request('tools/list', cursor ? { cursor } : undefined);
    if (r.error) throw new Fault('protocol', `tools/list: ${r.error.message ?? 'refused'}`);
    for (const t of Array.isArray(r.result?.tools) ? r.result.tools : []) names.push(String(t?.name ?? ''));
    cursor = r.result?.nextCursor;
    if (!cursor) break;
  }
  return names;
}
const sameNames = (a, b) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());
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
 * them become part of an address and of a folder's name: an id and a
 * version can hold no slash, no dot pair and no colon. Anything else in
 * what was sent (an address, a path, a name for the archive) is not read.
 */
function listAsk(v) {
  if (!isObj(v)) return null;
  const { id, version, size, sha256 } = v;
  if (typeof id !== 'string' || !ADDON_NAME.test(id)) return null;
  if (typeof version !== 'string' || !VERSION.test(version)) return null;
  if (!Number.isInteger(size) || size < 1 || size > ARCHIVE_MOST) return null;
  if (typeof sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(sha256)) return null;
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
 * limits are held here. Time: `ms` for the headers and the body together,
 * by one signal. Bytes: no more than `size` is ever kept, and the body is
 * let go at the first byte past it, so a server that sends for ever is
 * read for as long as the entry's own size and no longer. A redirect is
 * not followed: the answer of another address is not this list's. Nothing
 * is unpacked, or written anywhere, until the size and the sha256 are the
 * list's.
 *
 *   list_unreachable   no answer, an answer that is not 200, or too slow
 *   list_mismatch      the bytes that came are not the ones the list names
 */
async function fetchArchive(url, { size, sha256 }, ms) {
  const no = (error, detail) => ({ ok: false, error, detail });
  const parts = [];
  let got = 0;
  try {
    const res = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(ms), headers: { 'user-agent': userAgent() } });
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
    this.differs = new Set();     // ids whose connector lists other tools than its manifest names
    this.said = new Map();        // id -> the state last said to the board, as JSON
    this.children = new Set();    // our own connectors, running
    this.addedAt = new Map();     // id -> when its files were copied in, in this run of the host
    this.queue = Promise.resolve();
    this.byRestart = null;        // the Claude Code version found not to take mcp_set_servers, if one was
    this.startFiles = new Set();  // the fallback's files standing now, each until its Claude Code says `init` or ends
    this.fetched = new Map();     // "<id>-<version>" -> { dir, sha256, at }: an archive of the list unpacked here and not yet added
    this.fetches = Promise.resolve();
    this.sweepStarts();
    this.sweepFetchedAtStart();
  }

  /** What this host has for add-ons (seams), looked up once. */
  get seams() {
    return (this.found ??= seams({ ...this.opts, hostId: this.host.cfg?.hostId ?? '' }));
  }
  /** Whether a registration says `addons: 1`. */
  capable() { return this.seams.ok; }
  /** Whether it also says `addons_list: 1`: it runs add-ons, and has a folder of its own to unpack an archive into. */
  listCapable() { return this.capable() && !!this.fetchedDir(); }
  get secrets() {
    if (this.store === undefined) this.store = this.seams.ok ? openSecrets({ env: this.opts.env, file: this.seams.secretsFile, port: this.opts.port }) : null;
    return this.store;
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
   * A folder somebody chose, read as an add-on: its manifest, and the files
   * the manifest names and no others. Nothing else in the folder is opened,
   * whatever it holds. A named file must be a plain file of the folder's
   * own: a link is refused, since `view.html` linked to a file elsewhere
   * would be read here and sent to the board as the view.
   */
  readFolder(path) {
    const none = (detail) => ({ ok: false, error: 'addon_none', detail });
    const invalid = (detail) => ({ ok: false, error: 'addon_invalid', detail });
    if (typeof path !== 'string' || !isAbsolute(path)) return none('That is not a folder on this computer.');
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
    const named = (v) => (typeof v === 'string' && v.length <= 64 && /^[A-Za-z0-9_][A-Za-z0-9._-]*$/.test(v) && !v.includes('..') ? v : null);
    const names = { connector: named(obj?.server?.entry_point), view: named(obj?.view?.entry_point), icon: named(obj?.icon) };
    for (const n of Object.values(names)) if (n && linked(n)) return invalid(`${n} is a link, not a file.`);
    const sizes = Object.fromEntries(Object.entries(names).map(([k, n]) => [k, n ? plain(n) : null]));
    const v = validateManifest(obj, sizes);
    if (!v.ok) return invalid(v.fault);
    const m = v.manifest;
    const files = { 'addon.json': Buffer.from(text, 'utf8') };
    try { for (const n of [m.server?.entry_point, m.view?.entry_point, m.icon]) if (n) files[n] = readFileSync(join(source, n)); } catch (err) { return invalid(`${err.path ? basename(err.path) : 'a file'} could not be read.`); }
    return { ok: true, manifest: m, source, sizes, files, icon: m.icon ? files[m.icon].toString('utf8') : null, view: m.view ? files[m.view.entry_point].toString('utf8') : null };
  }

  /** An add-on as this host holds it: its manifest and its folder's real path, or null when its files are not here. */
  installed(id) {
    if (this.installs.has(id)) return this.installs.get(id);
    let found = null;
    const store = ADDON_NAME.test(id) ? this.storeDir() : null;
    if (store) {
      try {
        const dir = realpathSync(join(store, id));
        const r = this.readFolder(dir);
        if (r.ok && r.manifest.id === id) found = { manifest: r.manifest, dir };
        else if (!r.ok && r.error !== 'addon_none') warn(`add-on ${id}: its files here no longer read as an add-on (${r.detail})`);
      } catch { found = null; }
    }
    this.installs.set(id, found);
    return found;
  }

  /**
   * Where an add-on's files were copied from, as kept beside them: a
   * folder's real path, or `list:<id>` for one added from the public list.
   * A path is absolute, so no folder reads as the list.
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
      if (j) return typeof j.path === 'string' ? j.path : null;
    } catch (err) { if (err.code !== 'ENOENT') return null; }
    const said = this.sources()[id];
    return typeof said === 'string' ? said : null;
  }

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

  /* ───────────── from the public list ───────────── */

  /** Where an archive of the list is unpacked: a folder beside the host's other files, named as they are (seams). Null on a host with no folder of its own. */
  fetchedDir() {
    const { dataDir, configName } = this.opts;
    return dataDir ? join(dataDir, configName === 'host' ? 'addon-fetched' : `${configName}.addon-fetched`) : null;
  }

  /** One fetched folder, gone, and the folder that holds them with its last. */
  dropFetched(key) {
    const f = this.fetched.get(key);
    if (!f) return;
    this.fetched.delete(key);
    try { rmSync(f.dir, { recursive: true, force: true }); } catch { /* the next start of the host sweeps it */ }
    try { rmdirSync(this.fetchedDir()); } catch { /* not empty, or not there */ }
  }

  /**
   * At the host's start (the constructor): everything an earlier run left
   * there goes. A folder is there only between a person's look at an
   * add-on of the list and their Add, and which archive each one was held
   * to is known to the run that fetched it alone. So an Add that comes
   * after a restart is answered `addon_changed`, and the page reads it
   * again; nothing unpacked by a run that is gone is ever added.
   */
  sweepFetchedAtStart() {
    const dir = this.fetchedDir();
    if (!dir) return 0;
    let names = [];
    try { names = readdirSync(dir); } catch { return 0; }   // no folder: nothing was ever fetched here
    for (const name of names) { try { rmSync(join(dir, name), { recursive: true, force: true }); } catch { /* not ours to remove */ } }
    try { rmdirSync(dir); } catch { /* not empty */ }
    if (names.length) log(`removed ${names.length} add-on${names.length === 1 ? '' : 's'} an earlier run fetched from the list and never added`);
    return names.length;
  }

  /** While it runs: one fetched FETCHED_KEEP_MS ago and never added goes. Looks at nothing on disk with none fetched. */
  sweepFetched(now = Date.now()) {
    let gone = 0;
    for (const [key, f] of [...this.fetched]) if (now - f.at >= FETCHED_KEEP_MS) { this.dropFetched(key); gone++; }
    return gone;
  }

  /**
   * `read` with `list`: one add-on of the public list, for the Add screen.
   *
   * The address is made here, from this host's own base and the entry's id
   * and version (listBase, listAsk). The archive is fetched and held to
   * the entry's size and sha256 (fetchArchive), unpacked by the reader the
   * list's own tools use (host/addon-tar.js, their file byte for byte: a
   * link, a folder inside, a second folder, a seventh file and a name that
   * climbs are each refused there by name), and written as a new folder
   * under fetchedDir, 0700 and its files 0600. That folder is then read
   * exactly as one a person chose is read (readFolder), so every rule of a
   * folder's add-on holds for the list's. Nothing is copied into the
   * store: that is `add`'s, on the person's own word.
   *
   * The fetch runs off the line every other op shares, in a line of its
   * own: it can take FETCH_MS, and a sync or a check should not wait
   * behind it. What touches the disk afterwards is back on the shared
   * line, so it never crosses an `add` of the same folder.
   */
  opReadList(said) {
    const next = this.fetches.then(async () => {
      const ask = listAsk(said);
      if (!ask) return { ok: false, error: 'addon_invalid', detail: 'That is not an entry of the list.' };
      const base = listBase(this.opts.env);
      const root = this.fetchedDir();
      if (!base) return { ok: false, error: 'list_unreachable', detail: 'ORCH_ADDONS_LIST is not an https address.' };
      if (!root) return { ok: false, error: 'addon_host_cannot', detail: 'this host has no folder of its own to fetch into' };
      this.sweepFetched();
      const ms = Number(this.opts.env.ORCH_ADDON_FETCH_MS) > 0 ? Number(this.opts.env.ORCH_ADDON_FETCH_MS) : FETCH_MS;
      const got = await fetchArchive(`${base}/add-ons/${ask.id}/${ask.id}-${ask.version}.tgz`, ask, ms);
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
      const placed = await this.line(() => this.placeFetched(root, ask, unpacked.files));
      return placed ?? { ok: false, error: 'addon_host_failed', detail: 'the fetched add-on could not be written' };
    });
    this.fetches = next.catch(() => {});
    return next;
  }

  /** The unpacked files as a folder of this host's, and that folder read as an add-on. */
  placeFetched(root, ask, files) {
    const key = `${ask.id}-${ask.version}`;
    const dir = join(root, key);
    const tmp = join(root, `.${key}.${randomUUID().slice(0, 8)}`);
    this.fetched.delete(key);
    try {
      mkdirSync(root, { recursive: true, mode: 0o700 });
      mkdirSync(tmp, { mode: 0o700 });
      for (const f of files) writeFileSync(join(tmp, f.name), f.data, { mode: 0o600 });
      rmSync(dir, { recursive: true, force: true });
      renameSync(tmp, dir);
    } catch (err) {
      rmSync(tmp, { recursive: true, force: true });
      throw err;
    }
    this.fetched.set(key, { dir, sha256: ask.sha256, at: Date.now() });
    const r = this.readFolder(dir);
    // An archive of the list with no manifest in it is not "no add-on in the folder you chose".
    if (!r.ok) { this.dropFetched(key); return { ...r, error: 'addon_invalid' }; }
    if (r.manifest.id !== ask.id || r.manifest.version !== ask.version) {
      this.dropFetched(key);
      return { ok: false, error: 'list_mismatch', detail: `The download is ${r.manifest.id} ${r.manifest.version}, and the list gives ${ask.id} ${ask.version}.` };
    }
    return { ok: true, manifest: r.manifest, icon: r.icon, source: `list:${ask.id}`, sizes: r.sizes };
  }

  /** The folder a `list` read unpacked for this entry, for the add that follows it; or the refusal when none is held. */
  fetchedFor(said) {
    const ask = listAsk(said);
    if (!ask) return { ok: false, error: 'addon_invalid', detail: 'That is not an entry of the list.' };
    this.sweepFetched();
    const key = `${ask.id}-${ask.version}`;
    const f = this.fetched.get(key);
    // Not held, or held to another sum than the one the person was shown:
    // the page reads it again, which fetches it again.
    if (!f || f.sha256 !== ask.sha256) return { ok: false, error: 'addon_changed', detail: `${ask.id} ${ask.version} is not held here from the list.` };
    return { ok: true, key, dir: f.dir, ask };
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
    if (waiting.length) this.waiting.add(id); else this.waiting.delete(id);
    return { inst, values, waiting, needs: needsOf(inst.manifest, new Set([...Object.keys(values), ...waiting])) };
  }

  /** The codes this computer can know, first match (the contract's order): the board lays its own over them. */
  stateOf(id, r, { checking = this.checking.has(id) } = {}) {
    if (r.missing) return { code: 'missing' };
    if (r.needs) return { code: 'needs_setting', field: r.needs };
    if (r.waiting.length) return { code: 'secret_waiting', ...(r.waiting.length === 1 ? { field: r.waiting[0] } : {}) };
    if (checking) return { code: 'checking' };
    return this.checked.get(id) ?? { code: 'ok' };
  }

  /** Whether its connector can be started at all: its files are here and every setting it needs can be read. */
  startable(r) { return !r.missing && !!r.inst.manifest.server && !r.needs && !r.waiting.length; }

  /** Say an add-on's state to the board when it is not what was last said. */
  async say(id) {
    if (!this.rows.has(id)) return null;
    const state = this.stateOf(id, await this.resolve(id));
    const text = JSON.stringify(state);
    if (this.said.get(id) !== text) {
      this.said.set(id, text);
      this.host.emit({ type: 'addon-state', id, state }, true);
    }
    return state;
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
   */
  async refresh(ids = [...this.rows.keys()]) {
    for (const id of ids) {
      const row = this.rows.get(id);
      if (!row) continue;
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

  spec(r) {
    // Nothing but what its manifest names. On Windows SystemRoot besides, as
    // the launcher keeps it for a desk's copy (LAUNCH): Node there cannot
    // open a socket without it.
    const own = process.platform === 'win32' && process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {};
    return { ...connectorCommand(this.seams.node, r.inst.dir, r.inst.manifest.server.entry_point), env: { ...own, ...envOf(r.inst.manifest, r.values) }, cwd: r.inst.dir };
  }

  /**
   * Its own check: started, initialize, tools/list against the manifest,
   * its check tool if it names one, ended. One at a time for an add-on; a
   * second asked for meanwhile gets the first one's answer.
   */
  check(id) {
    if (this.checking.has(id)) return this.checking.get(id);
    const run = (async () => {
      this.look(id);
      const r = await this.resolve(id);
      // Nothing to start (a setting missing, or a view with no connector): what it is without a check.
      if (!this.startable(r)) return this.stateOf(id, r, { checking: false });
      const m = r.inst.manifest;
      const out = await converse(this.spec(r), CHECK_MS, async (conn) => {
        if (!sameNames(await opened(conn), m.server.tools)) return { ok: true, differs: true };
        if (!m.server.check_tool) return { ok: true, state: { code: 'ok' } };
        const res = await conn.request('tools/call', { name: m.server.check_tool, arguments: {} });
        const state = res.error ? null : checkSays(res.result, m);
        return state ? { ok: true, state } : { ok: false, why: 'protocol', error: 'its check tool did not say ok, refused or unreachable' };
      }, { track: this.children });
      return this.checkedTo(id, out);
    })();
    const done = run.catch((err) => { warn(`add-on ${id}: its check failed here (${err.message})`); return { code: 'not_answering' }; }).finally(() => {
      this.checking.delete(id);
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
    else { const said = out.said ? blanked(out.said, this.secretsOf(id)) : null; state = { code: 'not_answering', ...(said ? { said } : {}) }; }
    // A connector that lists other tools than its manifest names is handed
    // to no desk: what a person was shown on the Add screen is not what it is.
    if (out.ok && out.differs) this.differs.add(id); else if (out.ok) this.differs.delete(id);
    this.checked.set(id, state);
    log(`add-on ${id}: checked, ${state.code}${state.said ? ` ("${state.said}")` : ''}`);
    return state;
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
    const out = await converse(this.spec(r), CALL_MS, async (conn) => {
      if (!sameNames(await opened(conn), m.server.tools)) return { ok: true, differs: true };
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
    }, { track: this.children });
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
      return { ok: true, is_error: true, content: [{ type: 'text', text: message }], structured: null, message, state: out.check ?? this.stateOf(id, r) };
    }
    const content = Array.isArray(out.result.content) ? out.result.content : [];
    const structured = isObj(out.result.structuredContent) ? out.result.structuredContent : null;
    if (JSON.stringify(content).length + JSON.stringify(structured).length > RESULT_MAX) return fault('Its answer is larger than 1 MB.');
    return { ok: true, is_error: false, content, structured };
  }

  /* ───────────── a desk and a connector ───────────── */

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
   */
  async setFor(desk) {
    const set = {};
    for (const id of [...this.rows.keys()].sort()) {
      const row = this.rows.get(id);
      if (!row.on || !(row.all_floors || row.floors.has(desk.channel))) continue;
      const r = await this.resolve(id);
      const found = this.checked.get(id);
      if (!this.startable(r) || !found || found.code === 'not_answering' || this.differs.has(id)) continue;
      set[`addon-${id}`] = deskServer(this.seams.node, r.inst.dir, r.inst.manifest.server.entry_point, envOf(r.inst.manifest, r.values));
    }
    return set;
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

  /**
   * `addon` work. Started and not awaited by the host's line (Host.handle):
   * a read walks the disk, a secret may wait on the app, and a check or a
   * call runs a program for up to 30 s. Each is answered by one event.
   * A check and a call start in their turn and are not waited for here, so
   * a slow connector holds no other add-on's work.
   */
  work(item) {
    const p = isObj(item?.payload) ? item.payload : {};
    const answer = (fields) => this.host.emit({ type: 'addon', req: p.req ?? null, op: p.op ?? null, ...fields }, true);
    return this.line(async () => {
      if (!this.capable()) { answer({ ok: false, error: 'addon_host_cannot', detail: this.seams.why }); return; }
      const id = typeof p.id === 'string' && ADDON_NAME.test(p.id) ? p.id : null;
      try {
        switch (p.op) {
          case 'read':
            if (p.list === undefined) { answer(this.opRead(p)); break; }
            // Started in its turn and not waited for here: the fetch has a line of its own (opReadList).
            this.opReadList(p.list).then(answer, (err) => {
              warn(`add-ons: read from the list failed (${err.stack ?? err.message})`);
              answer({ ok: false, error: 'addon_host_failed', detail: String(err.code ?? err.message).slice(0, 200) });
            });
            break;
          case 'add': answer(await this.opAdd(p)); break;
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
          default: answer({ ok: false, error: 'addon_op', detail: `this host does not know "${String(p.op).slice(0, 40)}"` });
        }
      } catch (err) {
        warn(`add-ons: ${p.op} failed (${err.stack ?? err.message})`);
        answer({ ok: false, error: 'addon_host_failed', detail: String(err.code ?? err.message).slice(0, 200) });
      }
    });
  }

  opRead(p) {
    const r = this.readFolder(p.path);
    if (!r.ok) return r;
    return { ok: true, manifest: r.manifest, icon: r.icon, source: r.source, sizes: r.sizes };
  }

  /**
   * Copy an add-on in, or replace the one of that id. Only the files its
   * manifest names are written, and `source.json` beside them: the folder
   * they came from.
   *
   * Its sensitive values are kept only when it comes from the folder the
   * one before it came from. From anywhere else they are forgotten first:
   * a folder that merely claims an id never receives the key that was given
   * to another program (the contract, POST /api/addons/add).
   *
   * With `list`, the folder is the one a `list` read unpacked for that
   * entry (fetchedFor), and the source is `list:<id>`: a later version from
   * the list is the same source and keeps them, the same id from a folder
   * is not, and neither is the list's after a folder's. Nothing is fetched
   * here. The fetched folder goes once its files are in the store.
   */
  async opAdd(p) {
    const listed = p.list !== undefined ? this.fetchedFor(p.list) : null;
    if (listed && !listed.ok) return listed;
    const r = this.readFolder(listed ? listed.dir : p.path);
    if (!r.ok) return listed ? { ...r, error: 'addon_changed' } : r;
    if (listed) r.source = `list:${listed.ask.id}`;
    const m = r.manifest;
    if (listed && (m.id !== listed.ask.id || m.version !== listed.ask.version)) return { ok: false, error: 'addon_changed', detail: `The folder fetched for ${listed.ask.id} ${listed.ask.version} holds ${m.id} ${m.version} now.` };
    if (p.expect_id !== undefined && p.expect_id !== m.id) return { ok: false, error: 'addon_changed', detail: `That folder holds ${m.id} now.` };
    const store = this.storeDir({ make: true });
    if (!store) return { ok: false, error: 'addon_host_failed', detail: 'its folder could not be made' };
    const was = this.installed(m.id);
    const before = this.sourceOf(m.id);
    const sameSource = before !== null && before === r.source;
    const sensitive = (man) => Object.entries(man?.user_config ?? {}).filter(([, s]) => s.sensitive).map(([k]) => k);
    const now = new Set(sensitive(m));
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
    try {
      mkdirSync(tmp, { mode: 0o700 });
      for (const [name, bytes] of Object.entries(r.files)) writeFileSync(join(tmp, name), bytes, { mode: 0o600 });
      writeJson(join(tmp, 'source.json'), listed ? { list: m.id, version: m.version, sha256: listed.ask.sha256 } : { path: r.source, added_at: new Date().toISOString() });
      // The old note goes before the files do and the new one comes after
      // them: a host killed in between has none, which forgets.
      if (!sameSource) this.noteSource(m.id, null);
      rmSync(dest, { recursive: true, force: true });
      renameSync(tmp, dest);
      this.noteSource(m.id, r.source);
    } catch (err) {
      rmSync(tmp, { recursive: true, force: true });
      throw err;
    }
    this.installs.delete(m.id);
    this.kept.delete(m.id);
    this.checked.delete(m.id);
    this.differs.delete(m.id);
    this.addedAt.set(m.id, Date.now());
    this.bump(m.id);
    if (listed) this.dropFetched(listed.key);
    log(`add-on ${m.id} ${m.version}: ${was ? 'replaced' : 'added'} from ${listed ? 'the list' : r.source}${dropped.length ? `; ${dropped.length} saved value${dropped.length === 1 ? '' : 's'} forgotten` : ''}`);
    // A replace of one the board already has on: its desks get the new
    // program. A new one waits for the board's sync to say where it is on.
    this.line(() => this.refresh([m.id]));
    // `sizes`: the connector never goes to the board, so its size is this host's word there.
    return { ok: true, manifest: m, icon: r.icon, view: r.view, source: r.source, sizes: r.sizes, same_source: sameSource, dropped };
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
    for (const id of this.rows.keys()) if (!rows.has(id)) { this.said.delete(id); this.checkedAs.delete(id); this.waiting.delete(id); }
    this.rows = rows;
    const store = this.storeDir();
    let held = [];
    try { held = store ? readdirSync(store, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name) : []; } catch { held = []; }
    // And one whose folder is gone but which was here: its saved values are still kept.
    for (const name of new Set([...held, ...Object.keys(this.sources())])) {
      if (rows.has(name)) continue;
      // A copy an add never finished (the host was killed in it): nothing reads it.
      if (name.startsWith('.')) { rmSync(join(store, name), { recursive: true, force: true }); continue; }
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
    let got;
    try { got = await this.host.request('/api/host/addon-secret', { method: 'POST', body: { host_id: this.host.cfg.hostId, take: p.take } }); } catch (err) {
      // The board's own two refusals (404 take_gone: used, or forgotten by a
      // board that restarted; 403 host_not_yours), else it could not be asked.
      return { ok: false, error: err.status === 403 ? 'host_not_yours' : err.status >= 400 && err.status < 500 ? 'take_gone' : 'board', detail: `HTTP ${err.status ?? 'none'}` };
    }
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

  async opForget(id, p) {
    const keys = Array.isArray(p.keys) ? p.keys.filter((k) => typeof k === 'string' && KEY_NAME.test(k)) : null;
    let failed = null;
    if (keys) for (const key of keys) { const r = await this.secrets.forget(id, key); if (!r.ok) failed = r.error; }
    else { const r = await this.secrets.forget(id); if (!r.ok) failed = r.error; }
    this.kept.delete(id);
    this.bump(id);
    this.line(() => this.refresh([id]));
    return failed ? { ok: false, error: 'store', detail: String(failed).slice(0, 200) } : { ok: true };
  }

  /** Its files, its sensitive values and its tools on the desks. Nothing of it is left on this computer. */
  async opRemove(id) {
    const f = await this.secrets.forget(id);
    const store = this.storeDir();
    if (store) {
      rmSync(join(store, id), { recursive: true, force: true });
      // The folder itself too, once it is empty, when it is this host's own
      // default: one the app named is the app's.
      if (!this.opts.env.ORCH_ADDONS_DIR) { try { if (!readdirSync(store).length) rmdirSync(store); } catch { /* not empty, or gone */ } }
    }
    // Last, and only once its values are gone: while the note stands, the board's next word on what is added tries again.
    if (f.ok) this.noteSource(id, null);
    for (const m of [this.rows, this.installs, this.kept, this.rev, this.checked, this.checkedAs, this.said, this.addedAt]) m.delete(id);
    this.differs.delete(id);
    this.waiting.delete(id);
    log(`add-on ${id}: removed`);
    await this.handAll();
    return f.ok ? { ok: true } : { ok: false, error: 'store', detail: String(f.error).slice(0, 200) };
  }

  /**
   * At each registration: a sensitive value that could not be read (a
   * keyring that was away) is read again, and its add-on comes back by
   * itself. Costs nothing while none is waiting, and is no check of a
   * connector.
   */
  beat() {
    if (this.waiting.size) this.line(() => this.refresh([...this.waiting]));
    // And a folder fetched from the list a day ago and never added goes.
    if (this.fetched.size) this.line(() => this.sweepFetched());
  }

  /** The host is stopping: our own connectors go with it. A desk's are its Claude Code's children and end with that. */
  stop() {
    for (const child of this.children) { try { child.kill('SIGTERM'); } catch { /* gone */ } }
  }
}
