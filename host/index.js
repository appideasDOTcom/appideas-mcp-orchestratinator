#!/usr/bin/env node
/**
 * The orchestratinator host: this workstation's link between the floor and the
 * Claude Code conversations here.
 *
 * Each desk's Claude Code is a process this host runs and speaks to as data,
 * through Claude Code's stream-JSON interface (host/agent.js, host/desk.js).
 * A conversation is one process, so one app holds it at a time: the floor,
 * or the operator's editor or terminal after a handoff (CLAUDE.md, "The one
 * rule everything else follows from"). Until 0.15.0 desks ran in tmux
 * windows that the host typed into and read back; that layer is gone, and
 * an upgrade ends the windows it left (W.endLegacyWindows).
 *
 * What this process actually does:
 *
 *   - enumerates the repos here that belong to the board (each one's
 *     `.mcp.json` says which desk it is),
 *   - reads Claude Code's roster for which conversations are live, and whose,
 *   - tails each live session's own transcript and sends the turns up, so a
 *     turn you type in your own terminal appears on the floor with nothing
 *     reporting it,
 *   - and does what the floor asks: deliver a message, answer a permission
 *     prompt or a question, stop a turn, start a desk's Claude Code.
 *
 * It only ever reaches out. The server never connects to this machine and
 * nothing here listens on a port. If the server is down it retries with
 * backoff; if this host is down the floor says so.
 *
 *   ORCH_HOST_ROOTS   colon-separated directories to look for repos under
 *   ORCH_URL          the board, e.g. http://localhost:8787 (from .mcp.json if unset)
 *   ORCH_AUTH_TOKEN   the shared secret                     (from .mcp.json if unset)
 *   ORCH_HOST_NAME    how this machine shows on the floor   (hostname if unset)
 *   ORCH_TMUX_SESSION the tmux session 0.14.x ran desks in, whose windows
 *                     an upgrade ends (orch)
 *   ORCH_HOST_SUPERVISOR who restarts this process: `app` for the desktop
 *                     app (launchd is read from XPC_SERVICE_NAME) — host/update.js
 *   ORCH_FOLDER_DIALOG  a program to run as the folder dialog, or `parent` to
 *                     ask the process that started this one — host/dialog.js
 */
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { stat as lookAsync } from 'node:fs/promises';
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir, hostname } from 'node:os';
import { basename, delimiter, dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import { Worker } from 'node:worker_threads';
import { askBoard, discover, entryKeys, folderGone, folderKeysIn, keyAbove, listFolder, localEntries, localFiledElsewhere, localScopeKey, oneFolder, originOf, readDesk, readLocalScope, sameBoard, scopeUnread } from './identity.js';
import * as W from './claude.js';
import { Desk, handedFiles } from './desk.js';
import * as M from './mcp.js';
import * as S from './seats.js';
import * as D from './dialog.js';
import * as H from './history.js';
import * as U from './update.js';
import * as UP from './uploads.js';
import * as A from './auth.js';
import * as V from './version.js';
import * as C from './canary.js';
import { Addons } from './addons.js';
import { log, warn, error, failureOf, requestFailed } from './log.js';

// The installer's line for giving the host its key, in this platform's own
// words (pc-developer, task 348 I4: a Windows host told its person to run
// ./host/install.sh).
const INSTALL_TOKEN_LINE = process.platform === 'win32'
  ? 'powershell -ExecutionPolicy Bypass -File host\\install.ps1 -Token <the ORCH_AUTH_TOKEN from the server\'s .env> <your projects folder>'
  : './host/install.sh --token <the ORCH_AUTH_TOKEN from the server\'s .env> <your projects dir>';
// How long after Open in Claude or Open in VS Code the host also reads the
// process table for the conversation's new holder (task 348 F6).
const HANDOFF_WATCH_MS = 30 * 60_000;
const CONFIG_FILE = process.env.ORCH_HOST_CONFIG ?? join(homedir(), '.orchestratinator', 'host.json');
// What the protocol probe said about each Claude Code version this host has
// seen (task 351), beside host.json; and the folder it runs in, kept, so
// Claude Code's own list of projects gains one entry, not one a run.
const CANARY_FILE = process.env.ORCH_CANARY_FILE ?? join(dirname(CONFIG_FILE), 'claude-canary.json');
// Which conversations were handed to VS Code or a terminal (Desk.keepHanded),
// by desk, so a restarted host still knows (0.19.3). One file a config since
// 0.19.5 (handedFileFor): guest hosts had shared one. A guest host with no
// file of its own yet reads the shared one, so an update forgets nothing;
// it never writes there.
const HANDED = handedFiles(CONFIG_FILE, process.env.ORCH_HANDED_FILE ?? null);
const HANDED_FILE = HANDED.file;
const handedSource = HANDED.readFrom;
const CANARY_DIR = join(dirname(CONFIG_FILE), 'canary');
/** A desk's names before a rename this host followed (Host.renamed), beside
 *  host.json, one file a config as the handoffs are (handedFileFor). */
const RENAMED_FILE = process.env.ORCH_HOST_RENAMED
  ?? join(dirname(CONFIG_FILE), basename(CONFIG_FILE).replace(/\.json$/i, '') === 'host' ? 'renamed.json' : `${basename(CONFIG_FILE).replace(/\.json$/i, '')}.renamed.json`);
/** What each conversation is called, kept from the one read of its whole
 *  file (W.useTitles, OR-219), beside host.json and one file a config too. */
const TITLES_FILE = process.env.ORCH_HOST_TITLES
  ?? join(dirname(CONFIG_FILE), basename(CONFIG_FILE).replace(/\.json$/i, '') === 'host' ? 'titles.json' : `${basename(CONFIG_FILE).replace(/\.json$/i, '')}.titles.json`);
/** Which folders' board-tool allow rule this machine's host wrote (task 352
 *  B, host/mcp.js), beside the desk-pid record, so Leave removes only that. */
const BOARD_TOOLS_RECORD = join(dirname(W.deskPidsFile('host')), 'board-tools-allowed.json');
/** What a held settings file answers a write with, and how long an edit it
 *  refused is made again at each look (Host.spelledNowOrLater). */
const HELD = new Set(['EPERM', 'EBUSY', 'EACCES', 'ECHANGED']);
const LATER_MS = 15 * 60_000;
/** How long a queued permission answer stays worth delivering. */
const ANSWER_TTL_MS = Number(process.env.ORCH_ANSWER_TTL_MS ?? 30_000);
const HEARTBEAT_MS = Number(process.env.ORCH_HOST_HEARTBEAT_MS ?? 60_000);
/**
 * How often a host whose line is held by a file going to or from the board
 * says it is still here (keptLive). The board reads a host as live for 90 s
 * after it last heard from it (HOST_STALE_SECONDS in src/floor.js, never under
 * 30), and the work poll and the heartbeat are both on the line the fetch
 * holds, so 100 MB on a link of about 9 Mbit/s or less read the host offline
 * until it ended (CLAUDE.md, "A file attached to a message", Info 8). Under
 * the smallest window the board takes, so one late touch is not a gap.
 */
const KEEP_LIVE_MS = Math.max(100, Number(process.env.ORCH_HOST_KEEP_LIVE_MS ?? 20_000));
/** How often a startup question still on screen is said to the board again. */
const STARTUP_RESAY_MS = Number(process.env.ORCH_STARTUP_RESAY_MS ?? 60_000);
/** How often a registered floor window's screen is read for a dialog or a screen the floor does not know (Desk.tick). */
const SCREEN_LOOK_MS = Math.max(500, Number(process.env.ORCH_SCREEN_LOOK_MS ?? 3000));
/** How long a screen the floor does not know must stand unchanged before the desk says so. */
const UNKNOWN_SETTLE_MS = Math.max(0, Number(process.env.ORCH_UNKNOWN_SETTLE_MS ?? 2500));
/** How long a host told to stop waits for the item in hand to finish (stop()). */
const STOP_DRAIN_MS = Number(process.env.ORCH_STOP_DRAIN_MS ?? 15_000);
const WORK_WAIT_S = Math.max(1, Number(process.env.ORCH_HOST_POLL_WAIT ?? 25));
/** How often the roster and the transcripts are re-read. */
const WATCH_MS = Math.max(250, Number(process.env.ORCH_HOST_WATCH_MS ?? 700));
/* test:host's seam for the move race (bind): ms to hold after a bind's rescan. */
const BIND_GAP_MS = Math.max(0, Number(process.env.ORCH_HOST_BIND_GAP_MS ?? 0) || 0);
/* test:host's seam for a rename (rename()): ms held after the desk takes its
 * new names in memory and before its binding is rewritten, so a watch tick
 * lands while the folder still names the old ones, every run. */
// The suites' seam, as BIND_GAP_MS is: the moment a desk being reopened runs
// nothing, held longer than a watch tick.
const REOPEN_GAP_MS = Math.max(0, Number(process.env.ORCH_HOST_REOPEN_GAP_MS ?? 0) || 0);
const RENAME_GAP_MS = Math.max(0, Number(process.env.ORCH_HOST_RENAME_GAP_MS ?? 0) || 0);
/** How many times a bind writes its local-scope entry again when the rescan
 *  after it finds the entry gone (bind(), 0.17.8), and how long it waits
 *  before each look. */
const BIND_REWRITES = 3;
/** Whether `dir` holds a local-scope entry filed under the folder itself
 *  (by the board's server name), as opposed to one Claude Code would read
 *  from a repository root above it. */
const ownLocal = (dir) => localEntries(dir).entries.some((x) => x.name === M.SERVER_NAME);
/** Remove `dir`'s own local-scope entry `name`, in mcpRemove's shape. By
 *  the CLI where Claude Code files the folder's local scope under the folder,
 *  and by editing the file where it files it under a repository's root
 *  (M.editLocalEntry: the CLI there would remove the root's entry). */
/** A folder bound under itself whose local scope Claude Code files under
 *  a repository made above it since: its entry is written where it is,
 *  never through the CLI (removeLocal). A folder in a repository with no
 *  entry of its own is bound by bindOwn instead. */
const keepsOwnLocal = (dir) => ownLocal(dir) && localFiledElsewhere(dir);
const removeLocal = async (dir, name = M.SERVER_NAME) => {
  if (!localFiledElsewhere(dir)) return M.mcpRemove(dir, name);
  const r = M.editLocalEntry(dir, name);
  return r.ok ? { ok: true, removed: r.changed } : { ok: false, error: r.error };
};
const BIND_REWRITE_GAP_MS = Math.max(0, Number(process.env.ORCH_HOST_BIND_REWRITE_GAP_MS ?? 400) || 0);
/** Whether `dir` holds a local-scope entry for this board under a server name of its own, as one added by hand may. */
const otherNamed = (dir, origin) => localEntries(dir).entries.some((x) => x.board === origin && x.name !== M.SERVER_NAME);
/** This board's own orchestratinator entry in `dir`'s local scope, if there is one. */
const leftoverEntry = (dir, origin) => {
  const held = localEntries(dir);
  return held.ok && held.entries.some((x) => x.board === origin);
};
// The picker's list: newest first, by file. See sessionsIn in window.js.
const SESSIONS_LIMIT = Number(process.env.ORCH_SESSIONS_LIMIT ?? 30);
// Settable only so the host suite can watch a request time out without
// waiting five seconds for each one; nothing installed sets it.
const REQUEST_TIMEOUT_MS = Number(process.env.ORCH_REQUEST_TIMEOUT_MS ?? 5_000);
const SLOW_ITEM_MS = Number(process.env.ORCH_SLOW_ITEM_MS ?? 30_000);
// How long the line waits for a message's files before it goes on to the
// other desks (take()). A file from a board on this machine takes
// milliseconds, so nearly every one is still delivered in its turn.
const FILES_LINE_MS = Number(process.env.ORCH_FILES_LINE_MS ?? 2_000);
// How long a Claude Code an earlier run of this host left running is let
// finish its turn before it is ended (adoptLeftover). It always finishes on
// its own (W.leftoverDesks has the measurement); this is for a tool that
// never ends. Its desk's messages wait for it meanwhile.
// One desk's read of its transcript (Host.lookAt): how long the round waits
// for it before the other desks go on, and how long before it is taken for
// one that never comes back and is begun again.
const LOOK_WAIT_MS = Math.max(50, Number(process.env.ORCH_LOOK_WAIT_MS ?? 2_000));
const LOOK_STUCK_MS = Math.max(200, Number(process.env.ORCH_LOOK_STUCK_MS ?? 30_000));
const LOOKS_DROPPED_MAX = 2;
// And for a caller that wants what is on the disk now (the stop's last read).
const LOOK_LAST_MS = Math.max(LOOK_WAIT_MS, 5_000);
const LEFTOVER_MS = Number(process.env.ORCH_LEFTOVER_MS ?? 30 * 60_000);
// Work that only reads, which goes on while a leftover finishes: the board's
// REHANDED_WORK (src/floor.js), harmless to do at any time.
const READ_ONLY_WORK = new Set(['prompt', 'sessions', 'read', 'recent', 'search', 'browse', 'rescan']);
// A conversation read whole goes up in pages: so many turns, or so many
// characters, whichever comes first — one long reply must not make a page
// the board's body limit refuses.
const READ_PAGE_TURNS = Number(process.env.ORCH_READ_PAGE_TURNS ?? 200);
const READ_PAGE_CHARS = Number(process.env.ORCH_READ_PAGE_CHARS ?? 256 * 1024);
// A search of every transcript runs as host/history.js in a process of its
// own, and is ended if it has not answered in this long.
const HISTORY_SCRIPT = fileURLToPath(new URL('./history.js', import.meta.url));
const SEARCH_TIMEOUT_MS = Number(process.env.ORCH_SEARCH_TIMEOUT_MS ?? 60_000);
// Under the desktop app the search cannot be a process: the host runs in
// Electron's utility process, whose execPath is the app's binary, and the
// app's RunAsNode fuse is off. So there it is a worker thread (history.js
// says why that keeps what the process was for). Everywhere else it is the
// process, as it always was. ORCH_SEARCH_IN=worker is the suites' seam for
// the app's path under plain Node; nothing installed sets it.
const SEARCH_IN_WORKER = !!process.versions.electron || process.env.ORCH_SEARCH_IN === 'worker';
/** How long a request for the folder dialog stays worth acting on — shorter
 *  than the 8 s the page waits, on purpose, so a dialog that does open is one
 *  the page is still there to hear about. See D.pickIsStale. */
const PICK_TTL_MS = Number(process.env.ORCH_PICK_TTL_MS ?? 6_000);

/**
 * Which key answers a permission prompt in Claude Code's own dialog. The floor
 * knows a prompt is open because the plugin's PermissionRequest hook says so —
 * structured, not scraped — and this is how the answer is typed back in.
 *
 * Deny is Escape, not a number. Claude Code's prompts do not have a fixed shape:
 * some offer three options ("Yes" / "Yes, and don't ask again" / "No"), some
 * only two ("Yes, allow reading from etc/" / "No"), and the folder-trust dialog
 * has its own. A deny that pressed "3" would do nothing at all on a two-option
 * prompt — leaving it open while the floor reported it answered — and on some
 * other shape could land on an option that is not a refusal. Escape is offered
 * by every one of them ("Esc to cancel") and was verified against a live prompt
 * to produce `The tool use was rejected`.
 *
 * Allow is "1" because the first option is the affirmative in every dialog, and
 * a number is immune to the selection having been moved by whoever is sitting
 * at the window.
 */
// The three that are always offered. Fallbacks only: when the board has read the
// window's own list it sends the option's number instead, because "No" is not
// always 3 and Escape is a different thing from choosing it — the prompt's own
// footer says so ("3. No" beside "Esc to cancel").
const ANSWER_KEY = { allow: '1', deny: 'Escape', cancel: 'Escape' };

/* The same two keys, for a prompt nothing could read. Deliberately only two:
   "interrupt" is not here because it already has its own path, which stops the
   turn rather than guessing at an answer. */
const PRESS_KEY = { yes: '1', no: 'Escape' };

/* ───────────────────────── configuration ───────────────────────── */

/**
 * The person's Documents folder (W.documentsDir), or, for the suites, a
 * stand-in for it: `ORCH_DOCUMENTS_STANDIN` names a JSON file, `{ "dir":
 * <path>, "after_ms": <n> }` to answer that path after n ms, or `{ "reject":
 * <words> }` to fail. The read that answers something other than
 * <home>/Documents is Windows' alone, and what the host does with a slow,
 * different or failed answer (Host.readDocuments, Host.team) is not, so
 * test:host plays the answer here (QA's #84 F1 re-measure: both of that
 * code's inversions stayed green in the suite).
 */
function documentsRead() {
  const file = process.env.ORCH_DOCUMENTS_STANDIN;
  if (!file) return W.documentsDir();
  return new Promise((answer, fail) => {
    let s;
    try { s = JSON.parse(readFileSync(file, 'utf8')) ?? {}; } catch (err) { fail(err); return; }
    setTimeout(() => (s.reject ? fail(new Error(String(s.reject))) : answer(String(s.dir))), Math.max(0, Number(s.after_ms) || 0));
  });
}

/** Host.renamed as it was kept (saveRenamed): a file that is not there, or not a map of names, is nothing kept. */
function readRenamed() {
  const out = new Map();
  let all = null;
  try { all = JSON.parse(readFileSync(RENAMED_FILE, 'utf8')); } catch { return out; }
  if (!all || typeof all !== 'object' || Array.isArray(all)) return out;
  for (const [k, v] of Object.entries(all)) if (typeof v === 'string' && k.includes('|') && v.includes('|')) out.set(k, v);
  return out;
}

/**
 * host.json holds the board's shared secret, and install.sh and addRoot
 * wrote it readable by everyone (0644) until 0.19.11. A file left so is
 * made its owner's only at the host's start. Not on Windows, where a mode
 * says nothing about who may read a file: there the folder is the
 * person's own profile.
 */
function tightenConfig(file = CONFIG_FILE) {
  if (process.platform === 'win32') return;
  try {
    const mode = statSync(file).mode & 0o777;
    if (mode & 0o077) { chmodSync(file, 0o600); log(`made ${file} readable by its owner only (it was ${mode.toString(8).padStart(4, '0')})`); }
  } catch (err) { if (err?.code !== 'ENOENT') warn(`could not make ${file} readable by its owner only: ${err.message}`); }
}

/**
 * ORCH_TOKEN_WINS=1, beside ORCH_AUTH_TOKEN: that key is this board's own,
 * said by the app that runs the board and starts this host (costmo,
 * 2026-12-22, "Core cure now"). It reverses, for such a host only, the rule
 * that a desk's own binding wins (main(), 2026-09-09). On Linux the app's
 * board runs on a stand-in key in a start whose keyring does not answer; a
 * desk taken then carried that key, the host followed its desk at every
 * later start, and the board refused it (401) for good, with nothing on a
 * screen that put it right (desktop-pi's row g). The app knows its board's
 * key and a desk's binding there is only a copy of it, so the copy follows.
 * Any other value, or no ORCH_AUTH_TOKEN, is a host as it always was. Taken
 * out of the environment once read: nothing this host starts is given it.
 *
 * "This board" is an address's scheme, host and port, and never its path
 * (sameBoard, host/identity.js; `localhost`, `127.0.0.1` and `[::1]` are one
 * host). So this is never to be set for a board reached by a path on an
 * address it shares (`https://boards.example/a`): every other board there
 * would read as this one, and its desks would be given this one's key.
 */
const TOKEN_WINS = process.env.ORCH_TOKEN_WINS === '1' && !!process.env.ORCH_AUTH_TOKEN;
delete process.env.ORCH_TOKEN_WINS;
/** The folders whose key could not be made the board's own, by the words
 *  last said for each: said again when the words change, and after a look
 *  that mended it. Said once for good, a second fault (a file held open,
 *  then a file that is not JSON) went unsaid for as long as the host ran. */
const keyLeft = new Map();
/** Whether a desk's folder is filed under two spellings in local scope
 *  (folderKeysIn, Windows only): then its other spelling is looked at at
 *  every look, whatever key the one it was read from carries. */
const twinSpelled = (d, local) => d.scope === 'local' && folderKeysIn(local.desks, d.cwd).length > 1;
/**
 * Give a desk on this board the board's own key (TOKEN_WINS), in the
 * local-scope entry it was read from. Which board a desk is on is its
 * entry's address as written, read again here just before the write, and
 * nothing else: main() hands this every desk found under the roots, and a
 * folder bound to another board on this computer, or to somebody else's
 * through the service, is never written and never sent this key. A seat's
 * file is written with the host's key at every look (rescan). A `.mcp.json`
 * is the repository's own file and is left as written, and so is a key
 * written as a `${VAR}`: the desk's Claude Code is given that variable, set
 * to this host's key (agentEnv). Every spelling the folder is filed under
 * (M.editEverySpelling), each entry by the same test.
 */
function followBoardKey(d, cfg) {
  if (d.seat) return false;
  const said = `${d.channel}/${d.agent}`;
  const k = `${d.cwd}|${d.server}`;
  const once = (words) => { if (keyLeft.get(k) !== words) { keyLeft.set(k, words); warn(words); } return false; };
  if (d.scope !== 'local') return sameBoard(d.url, cfg.url) && once(`${said}'s .mcp.json carries a key that is not this board's own; the file is the repository's and is left as written`);
  const r = M.editEverySpelling(d.cwd, (x) => x.name === d.server && sameBoard(x.url, cfg.url) && x.key !== cfg.token && !/\$\{/.test(x.key ?? ''), { key: cfg.token });
  if (!r.ok) return once(`${said}: its local-scope entry carries a key that is not this board's own, and could not be rewritten — ${r.error}`);
  keyLeft.delete(k);
  if (r.changed) log(`${said}: its local-scope entry carried another key and now carries this board's own`);
  return r.changed > 0;
}

function loadConfig() {
  let file = {};
  if (existsSync(CONFIG_FILE)) {
    tightenConfig();
    try { file = JSON.parse(readFileSync(CONFIG_FILE, 'utf8')); } catch (e) { warn(`could not read ${CONFIG_FILE}: ${e.message}`); }
  }
  // Split on the platform's own list separator: ':' cuts a Windows root at
  // its drive letter (`C:\Users\…`, pc-developer, 2026-11-20), and ';' is
  // what PATH and every other list there uses.
  const roots = (process.env.ORCH_HOST_ROOTS ? process.env.ORCH_HOST_ROOTS.split(delimiter) : file.roots ?? [process.cwd()])
    .map((r) => r.replace(/^~(?=$|[\\/])/, homedir()))
    .filter(Boolean);
  return {
    roots,
    // Where the roots came from, because a folder taken from the picker
    // outside them is added to them — in memory always, and in the file when
    // the file is what they were read from. See Host.addRoot.
    rootsFrom: process.env.ORCH_HOST_ROOTS ? 'ORCH_HOST_ROOTS' : 'file',
    url: process.env.ORCH_URL ?? file.url ?? null,
    token: process.env.ORCH_AUTH_TOKEN ?? file.token ?? null,
    // Where the token came from, for the log and for rescan(): a desk's own
    // key outranks both of these, and only these — see main().
    tokenSource: process.env.ORCH_AUTH_TOKEN ? 'ORCH_AUTH_TOKEN' : file.token ? `token in ${CONFIG_FILE}` : null,
    // The app's host: ORCH_AUTH_TOKEN is the board's own key and no desk's
    // outranks it (TOKEN_WINS).
    tokenWins: TOKEN_WINS,
    name: process.env.ORCH_HOST_NAME ?? file.name ?? hostname(),
    hostId: process.env.ORCH_HOST_ID ?? file.host_id ?? hostname(),
  };
}

/* ───────────────────────── one desk ───────────────────────── */

// A desk, and the Claude Code the host runs for it, is host/desk.js since the
// window layer was replaced (costmo, 2026-11-22).

/* ───────────────────────── the host ───────────────────────── */

class Host {
  constructor(cfg) {
    this.cfg = cfg;
    this.desks = new Map();
    // Edits to the folder's other spelling in Claude Code's settings file that
    // a held file refused, in the order they were made, each tried again at
    // the next looks (spelledNowOrLater).
    this.heldEdits = [];
    // Which run of this host it is, so the board can tell work an earlier run
    // took and never finished from work this one is doing (takeHostWork in
    // src/db.js; milestone audit 2026-11-17, finding 4). With what is
    // finished and not yet said (`acks`, sent on the next work poll), what
    // was taken and not started (`inHand`), and the item being carried out.
    this.boot = randomUUID();
    this.acks = [];
    this.inHand = [];
    // By desk, what waits for a file still coming, the item it belongs to
    // first; and what is back in front of the line since (take()).
    this.aside = new Map();
    this.ready = [];
    this.current = null;
    // A move's reopen intent, keyed like `desks`, for the rescan to set on the desk it creates (bind).
    this.intents = new Map();
    this.inRepoSaid = new Set(); // desks said to be started with a binding file of their own inside a repository (seatConfig)
    // A desk's names before a rename, keyed like `desks`, to the names it has
    // now (rename()): work queued under the old names before the rename
    // still reaches the desk (deskFor). Kept on disk (RENAMED_FILE, 0.19.8;
    // QA's #90 F2b): in memory only, a host restarted after a rename whose
    // binding it could not rewrite dropped every message the board sent
    // under the new names, which is how the board sends them from then on.
    this.renamed = readRenamed();
    // Claude Code's sign-in on this machine (host/auth.js): `status` is what
    // `claude auth status` last said (null: never asked, or it could not
    // say), `said` that a window has recorded "Not logged in" since the last
    // sign-in or reply, and `signing` the sign-in running now, if any. Work
    // for the host's own line that a sign-in left behind goes in `later`.
    this.auth = { status: null, said: false, signing: null, signingStop: null };
    this.later = [];
    // What discover() last found under the roots that could become a desk;
    // posted with every registration. See rescan().
    this.folders = [];
    // The desks' reads under way, dropped ones included (lookAt).
    this.looks = new Set();
    this.outbox = [];
    this.flushTimer = null;
    this.stopping = false;
    // The folder dialog on this machine's screen, while one is open. See pick().
    this.picking = null;
    // The update being carried out, if one is. See update().
    this.updating = null;
    // The search of this machine's transcripts that is running, if one is. See search().
    this.searching = null;
    // Add-ons (host/addons.js): their files and sensitive settings beside
    // this host's own config, their connectors on its desks. Making this
    // touches nothing; with no add-on added it never does.
    this.addons = new Addons(this, { dataDir: dirname(CONFIG_FILE), configName: basename(CONFIG_FILE).replace(/\.json$/i, ''), port: D.parentPort() });
  }

  /**
   * A board given as `localhost`: its addresses, looked up once at the start
   * and kept for ask() (OR-197, OR-229). A name is looked up by one of Node's
   * four file workers, for each new connection, so with those held a host
   * went silent as soon as its open connections were spent, and its stop
   * waited on requests that never left (measured: last heard 27 s ago after
   * 45 s, killed at 25 s; given 127.0.0.1, neither). Every address found is
   * kept, not the first: here that is ::1, and a board may listen on
   * 127.0.0.1 alone. Only the requests use them: the bindings, the origin
   * and the log keep the name as it was typed. Not found is as before.
   */
  findBoard() {
    const { protocol, hostname } = new URL(this.cfg.url);
    if (protocol !== 'http:' || hostname !== 'localhost') return;
    lookup(hostname, { all: true }).then((found) => {
      this.boardAt = found.map(({ address, family }) => {
        const at = new URL(this.cfg.url);
        at.hostname = family === 6 ? `[${address}]` : address;
        return at.href.replace(/\/+$/, '');
      });
      log(`localhost is ${found.map((f) => f.address).join(' and ')}, looked up once`);
    }).catch(() => {});
  }

  /** A fetch to the board, at the addresses findBoard kept (askBoard): every request of this host's goes through here. */
  ask(path, init) { return askBoard(this.boardAt?.length ? this.boardAt : [this.cfg.url], path, init); }

  /**
   * One request to the board. A failure is thrown as one sentence naming the
   * request, the board, what failed and how long it waited (requestFailed in
   * host/log.js) — and every caller logs err.message as it always has, so
   * the run loop's one warn and the events warn say it without being told.
   * Until issue #5 only a non-2xx reply named even its path; a refusal and a
   * timeout reached the log as `fetch failed` and "The operation was aborted
   * due to timeout", for the register, the work poll and the events alike.
   */
  async request(path, { method = 'GET', body, timeout = REQUEST_TIMEOUT_MS } = {}) {
    const url = `${this.cfg.url}${path}`;
    const started = Date.now();
    const failed = (what) => new Error(requestFailed({ method, url, what, waitedMs: Date.now() - started, limitMs: timeout }));
    const init = {
      method,
      headers: { 'content-type': 'application/json', 'x-orchestratinator-key': this.cfg.token ?? '' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(timeout),
    };
    let res;
    try { res = await this.ask(path, init); } catch (err) { throw failed(failureOf(err)); }
    if (!res.ok) {
      // A refusal's words ride on the error, for the one caller that acts
      // on them (register(), a protocol mismatch). Read best-effort: a
      // board that answered with no JSON is still a plain status.
      const err = failed(`→ ${res.status}`);
      err.status = res.status;
      try { err.body = await res.json(); } catch { err.body = null; }
      throw err;
    }
    // The signal covers the body too, so a board that sends its headers and
    // then stalls times out here, after the status said 200.
    try { return await res.json(); } catch (err) { throw failed(`→ ${res.status}, body ${failureOf(err)}`); }
  }

  /**
   * The environment a desk's Claude Code runs in: a person's own, nothing of
   * this host's settings (W.windowEnv, 0.14.4's ruling), with the board's key
   * where the binding names a variable for it, and for a seat the four that
   * tell the plugin's hook which desk it is (host/seats.js).
   */
  agentEnv(desk) {
    const env = W.windowEnv();
    if (desk.seat) {
      const [channel, agent] = String(desk.seat).split('/').map((part) => { try { return decodeURIComponent(part); } catch { return part; } });
      Object.assign(env, { ORCH_DESK_CONFIG: S.configPath(desk.seat), ORCH_DESK_ROOT: desk.cwd, ORCH_CHANNEL: channel, ORCH_AGENT: agent });
      return env;
    }
    const kv = W.paneEnv(readDesk(desk.cwd));
    if (kv.length) { const at = kv[1].indexOf('='); env[kv[1].slice(0, at)] = kv[1].slice(at + 1); }
    return env;
  }

  /** The pids of the Claude Codes this host runs for its desks, and for its seats alone. */
  ourPids() { return new Set([...this.desks.values()].filter((d) => d.running).map((d) => d.proc.pid)); }
  /** Kept on disk at each start and exit of a desk's process, so the next
   *  run can let finish what a crash left (W.leftoverDesks, task 340, 0.19.7). */
  notePids() {
    // And, for every desk on a conversation, how far this run has relayed it
    // (`read`, `offset`, and `subs`, its subagents' files by name; noteRead),
    // so a run after a kill reads what was written while no host was running
    // (0.19.7, item 6; the subagents' since OR-223). A leftover still
    // finishing is kept too: a second kill meanwhile must not lose it.
    const rows = [];
    for (const d of this.desks.values()) {
      const pid = d.running ? d.proc.pid : d.leftover?.pid ?? null;
      const read = this.relayed?.get(d) ?? null;
      if (!pid && !read) continue;
      rows.push({ pid, cwd: d.cwd, session: d.sessionId ?? d.lastSessionId ?? null, channel: d.channel, agent: d.agent, ...(read ? { read: read.session, offset: read.offset, subs: read.subs } : {}) });
    }
    // And the kept copies of add-ons' connectors, while there are any
    // (Addons.keptRows; W.leftoverKept): no desk's reader takes a row with
    // no folder and no desk's command line for one of its own.
    if (this.addons?.copies.size) rows.push(...this.addons.keptRows());
    W.noteDeskPids(W.deskPidsFile(this.cfg.hostId), rows);
  }

  /**
   * Keep how far each desk's conversation has reached the board (notePids),
   * once the events read from it have been delivered: never ahead of them,
   * so a kill between the read and the send re-reads rather than skips.
   * Written only when it moved.
   */
  noteRead(snapshot) {
    let moved = false;
    this.relayed ??= new Map();
    for (const [d, session, offset, subs] of snapshot) {
      const was = this.relayed.get(d);
      if (!session) { if (was) { this.relayed.delete(d); moved = true; } continue; }
      if (was?.session === session && was.offset === offset && JSON.stringify(was.subs) === JSON.stringify(subs)) continue;
      this.relayed.set(d, { session, offset, subs });
      moved = true;
    }
    if (moved) this.notePids();
  }

  /**
   * A desk's Claude Code an earlier run of this host left running when it
   * died without its stop (W.leftoverDesks), let finish (0.19.7, item 6;
   * costmo, "Let it finish"). Its turn and any message it had queued go on
   * to their end, and the watch relays them as they are written; the desk
   * reads working, and its stop sign ends it. Its work waits aside until it
   * has gone (take()), so no second Claude Code is started on the
   * conversation beside it. One that no desk here takes up is ended, as
   * before (task 340): nobody would relay it.
   */
  adoptLeftover(l, { shared = false } = {}) {
    const desk = (l.channel && l.agent ? this.desks.get(`${l.channel}|${l.agent}`) : null)
      ?? [...this.desks.values()].find((d) => !d.seat && l.cwd && W.canonical(d.cwd) === W.canonical(l.cwd));
    // From the record every host of this id shared until 0.19.12: a row no
    // desk here takes up is another host's, running or left, and is its to
    // take up. Never ended from here.
    if (shared && (!desk || desk.leftover)) return;
    if (!desk || desk.leftover) {
      W.endLeftover(l.pid, { job: l.spawned ?? l.pid }).then((ok) => { if (ok) log(`ended a desk's Claude Code an earlier run of this host left running (pid ${l.pid}${l.cwd ? `, ${l.cwd}` : ''}${l.session ? `, conversation ${l.session}` : ''})`); });
      return;
    }
    desk.leftover = { pid: l.pid, job: l.spawned ?? l.pid, session: l.session ?? null, since: Date.now() };
    log(`${desk.label}: its Claude Code (pid ${l.pid}) was left running by an earlier run of this host; it finishes its turn, and the desk's messages wait for it`);
    const say = (state) => this.emit({ type: 'state', channel: desk.channel, agent: desk.agent, state, ...(state === 'working' ? { at: new Date().toISOString() } : {}) }, true);
    // After the first registration: before it, the board drops what is said of a desk it has no row for.
    (this.afterRegister ??= []).push(() => { if (desk.leftover) { say('working'); desk.report(); } });
    (async () => {
      const { pid, job, since } = desk.leftover;
      while (W.isAlive(pid) && !this.stopping) {
        if (Date.now() - since > LEFTOVER_MS) {
          warn(`${desk.label}: the Claude Code an earlier run left (pid ${pid}) was still running after ${Math.round(LEFTOVER_MS / 60_000)} min, so the host ended it`);
          await W.endLeftover(pid, { job });
          break;
        }
        await sleep(500);
      }
      // A host stopping keeps it in its record for the next run (notePids).
      if (this.stopping) return;
      desk.leftover = null;
      log(`${desk.label}: the Claude Code an earlier run left (pid ${pid}) has finished`);
      this.notePids();
      // Its last words before the desk's own messages go in.
      try { await this.watch({ wait: true }); } catch { /* the loop reads again */ }
      if (!desk.running) { desk.turnState = 'idle'; say('idle'); }
      desk.report();
      const held = this.aside.get(desk);
      if (held) { this.aside.delete(desk); this.ready.unshift(...held); }
    })().catch((err) => warn(`${desk.label}: an earlier run's Claude Code: ${err.message}`));
  }

  /** A desk's handoff as kept on disk (Desk.keepHanded), or null. */
  handedFor(channel, agent) {
    let all = {};
    try { all = JSON.parse(readFileSync(handedSource(), 'utf8')) ?? {}; } catch { return null; }
    const h = all[`${channel}|${agent}`];
    return h && typeof h.id === 'string' && Number.isFinite(h.at) ? { id: h.id, at: h.at, pid: null } : null;
  }

  /**
   * Keep a desk's handoff, or forget it (null). Read, changed and written
   * whole for the one desk, so another desk's entry is never lost; written
   * beside and renamed, as the probe's results are, so a host ended halfway
   * leaves the old file and never half of one. A write that fails is said
   * and the handoff is kept in memory as before.
   */
  keepHanded(channel, agent, h) {
    const key = `${channel}|${agent}`;
    let all = {};
    // From the shared file too while this host has none, so the first write
    // carries this host's other desks' entries over with it.
    try { all = JSON.parse(readFileSync(handedSource(), 'utf8')) ?? {}; } catch { /* absent or unreadable: written fresh */ }
    if (h) all[key] = h; else if (key in all) delete all[key]; else return;
    try {
      mkdirSync(dirname(HANDED_FILE), { recursive: true });
      writeFileSync(`${HANDED_FILE}.${process.pid}`, `${JSON.stringify(all, null, 2)}\n`);
      renameSync(`${HANDED_FILE}.${process.pid}`, HANDED_FILE);
    } catch (err) { warn(`which conversation ${agent} handed over could not be kept on disk (${err.message}); a restart of the host will forget it`); }
  }

  /**
   * Check a Claude Code version this host has not checked with the protocol
   * probe (host/canary.js, task 351; costmo, 2026-11-23: "Orchestratinator
   * breaks every time anything comes in even with the slightest difference
   * from before"). Once per version and probe per machine, kept in CANARY_FILE; run
   * in the background, one at a time; desks are not held by it. A probe
   * whose first message does not come back (not signed in, no network) is
   * kept as "could not be checked" with why, and not run again for that
   * version: it does not loop. A machine signed out is not probed at all
   * until it is signed in. \`ORCH_CANARY=off\` (the suites) runs nothing;
   * \`ORCH_CANARY_STANDIN\` names a module whose probeClaude stands in.
   */
  canaryCheck(version) {
    if (!version || process.env.ORCH_CANARY === 'off' || this.canaryRunning || this.canaryUnkept === version) return;
    const read = () => { try { return JSON.parse(readFileSync(CANARY_FILE, 'utf8')) ?? {}; } catch { return {}; } };
    // Kept by version and by the probe that ran (C.keptCanary): a changed
    // probe, or a result kept before results named their probe, runs again.
    // A stand-in is named by its own file's text, the real probe by its
    // source (C.PROBE_REV).
    const standin = process.env.ORCH_CANARY_STANDIN;
    let rev = C.PROBE_REV;
    if (standin) { try { rev = C.probeRev(readFileSync(standin, 'utf8')); } catch { rev = 'standin'; } }
    const known = C.keptCanary(read(), version, rev);
    if (known) {
      this.canary = known;
      // Kept by another host on this machine while this one held back (the
      // lock below): said here as this host's own probe would have said it.
      if (this.canaryWaited === version) { this.canaryWaited = null; this.announceCanary(known); }
      return;
    }
    if (this.signedOut()) return;
    // One probe at a time among the hosts sharing this probe folder
    // (C.takeProbeLock). One held back reads the result at a later
    // heartbeat, or probes itself if the other kept none.
    const lock = `${CANARY_FILE}.lock`;
    const took = C.takeProbeLock(lock);
    if (!took.ok) {
      if (this.canaryWaited !== version) log(`another host on this machine${took.by ? ` (pid ${took.by})` : ''} is checking Claude Code ${version} with the protocol probe; this host reads what it finds`);
      this.canaryWaited = version;
      return;
    }
    this.canaryRunning = true;
    log(`checking Claude Code ${version} with the protocol probe (about a minute, a dozen short haiku turns)`);
    const at = () => new Date().toISOString();
    const probe = standin
      ? import(pathToFileURL(standin).href).then((m) => m.probeClaude)
      : Promise.resolve(C.probeClaude);
    probe
      .then((fn) => fn({ claude: W.CLAUDE, model: 'haiku', dir: CANARY_DIR }).then((r) => this.probeAgain(fn, r)))
      .then((r) => {
        const first = r.rows.find((x) => /the turn ends in one result/.test(x.what));
        if (!r.total || (first && !first.ok)) return { version, probe: rev, at: at(), error: `its first message did not come back (${first?.saw || 'no answer'}), so nothing could be compared` };
        return { version, probe: rev, at: at(), ok: r.fails === 0, total: r.total, differed: r.rows.filter((x) => !x.ok).map(({ what, saw }) => ({ what, saw })) };
      }, (err) => ({ version, probe: rev, at: at(), error: err.message, unkept: err?.unkept === true }))
      .then((res) => {
        // A probe the host's own stop ended proves nothing about Claude
        // Code: kept, it would read "could not be checked" for this version
        // for good. Left unkept, the next run checks it again.
        if (this.stopping) return;
        // Nor does a probe whose folder was not ready (C.freshFolder): not
        // kept, and not tried again by this host, so it does not loop; the
        // next start checks the version.
        if (res.unkept) {
          this.canaryUnkept = version;
          warn(`the protocol probe did not run for Claude Code ${version} (${res.error}); the host's next start runs it`);
          return;
        }
        const all = read();
        all[version] = res;
        try {
          mkdirSync(dirname(CANARY_FILE), { recursive: true });
          writeFileSync(`${CANARY_FILE}.${process.pid}`, `${JSON.stringify(all, null, 2)}\n`);
          renameSync(`${CANARY_FILE}.${process.pid}`, CANARY_FILE);
        } catch (err) { warn(`the protocol probe's result for ${version} could not be kept (${err.message}); it will run again`); }
        this.canaryWaited = null;
        this.announceCanary(res);
      })
      .finally(() => { this.canaryRunning = false; C.releaseProbeLock(lock); });
  }

  /**
   * A probe in which a check differed is run once more, and only a check
   * that differs both times is said. On a very busy computer one check of 32
   * could read differently with nothing in Claude Code changed, and the line
   * stood on every desk until the next version (backlog, 2026-12-13). A
   * probe whose first message did not come back is said as it was: it
   * compared nothing, so there is nothing to check again. A second run that
   * fails outright leaves the first's reading standing.
   */
  async probeAgain(fn, r) {
    if (!r?.total || !r.fails) return r;
    const first = r.rows.find((x) => /the turn ends in one result/.test(x.what));
    if (first && !first.ok) return r;
    if (this.stopping) return r;
    log(`${r.fails} of the protocol probe's ${r.total} checks differed; running the probe once more before saying so`);
    const again = await fn({ claude: W.CLAUDE, model: 'haiku', dir: CANARY_DIR, again: true }).catch((err) => ({ error: err?.message ?? String(err) }));
    // Only a check the second run made and passed is cleared: one it never
    // reached (a run cut short) proves nothing, and neither does a second run
    // whose own first message did not come back.
    const firstAgain = again?.rows?.find?.((x) => /the turn ends in one result/.test(x.what));
    const passed = Array.isArray(again?.rows) && !(firstAgain && !firstAgain.ok) ? new Set(again.rows.filter((x) => x.ok).map((x) => x.what)) : new Set();
    const rows = r.rows.map((x) => (x.ok || !passed.has(x.what) ? x : { ...x, ok: true }));
    const fails = rows.filter((x) => !x.ok).length;
    log(`the probe run again: ${again?.error ? `it did not finish (${again.error})` : `${again?.fails ?? '?'} of ${again?.total ?? '?'} differed`}; ${fails ? `${fails} differed both times` : 'none differed both times'}`);
    return { ...r, rows, fails };
  }

  /** What a probe found: on the board, in the log, and on every desk this host runs unless nothing differed. */
  announceCanary(res) {
    const { version } = res;
    this.canary = res;
    this.emit({ type: 'canary', canary: res }, true);
    const words = res.error
      ? `Claude Code ${version} could not be checked with the floor's protocol probe: ${res.error}`
      : res.ok
        ? `Claude Code ${version} checked with the floor's protocol probe: it speaks what the floor reads (${res.total} of ${res.total})`
        : `Claude Code ${version} answered ${res.differed.length} of the floor's ${res.total} protocol checks differently from what it was built on; the floor names them at the top`;
    log(words);
    // A version that speaks what the floor reads is said in the log only
    // (0.19.11, costmo: off the desks' chat). A difference, or a version
    // that could not be checked, is said on every desk too.
    if (res.ok && !res.error) return;
    // After the first registration: before it, a desk new to this board
    // has no row there and what is said about it is dropped.
    const tell = () => { for (const d of this.desks.values()) d.told(words); };
    if (this.registered) tell(); else (this.afterRegister ??= []).push(tell);
  }

  /** End the windows an earlier host ran this host's desks in (W.endLegacyWindows); say each on its desk. */
  async sweepLegacy({ deferTold = false } = {}) {
    const desks = [...this.desks.values()];
    const { ended, waiting } = await W.endLegacyWindows(desks.map((d) => d.cwd));
    for (const l of ended) {
      const desk = desks.find((d) => W.canonical(d.cwd) === l.cwd && !d.seat) ?? desks.find((d) => W.canonical(d.cwd) === l.cwd);
      const words = `the host ended the tmux window an earlier version ran this desk's Claude Code in (${l.name ? `window ${l.name}, ` : ''}pid ${l.pid ?? 'unknown'}), so its conversation continues here; the next message resumes it`;
      // Said after the first registration when asked: before it, a desk new
      // to this board has no row there and the board drops what is said.
      const say = () => (desk ? desk.told(words, l.session ?? undefined) : log(words));
      if (deferTold) (this.afterRegister ??= []).push(say); else say();
    }
    if (waiting.length && !this.legacyWaiting) for (const w of waiting) log(`left the tmux window an earlier version ran ${w.cwd} in (pid ${w.pid}) to finish its turn; the floor takes it over when it ends`);
    this.legacyWaiting = waiting.length > 0;
  }
  seatPids() { return new Set([...[...this.desks.values()].filter((d) => d.running && d.seat).map((d) => d.proc.pid), ...(this.theirSeats ?? [])]); }

  /** A seat's own binding file, which its Claude Code is started with; none for a folder's own desk. */
  /**
   * The binding file a desk's Claude Code is started with, or null for the
   * folder's own. A seat's is its record's.
   *
   * And a desk bound in local scope under its own folder that a git
   * repository has since appeared above (costmo's appideas-marketing team,
   * 2026-12-10: `git init` at the team's folder, its six desks already
   * bound). Claude Code files a folder's local scope under its repository's
   * root (measured on 2.1.337; localScopeKey), finds no entry there, and
   * every such desk's Claude Code ran with no board tools: "Server not
   * found: orchestratinator" at each reconnect, for a day. bindOwn handles a
   * folder already in a repository when it is bound; nothing looked again
   * once one appeared, and a re-take could not heal it (its `claude mcp
   * remove` resolves to the root). So at each start such a desk gets a file
   * of its own, written from its own local-scope entry as it stands (url,
   * names, the key as written, a `${VAR}` kept as one), under the entry's
   * server name, the way bindOwn's seat file is, and is started with it.
   * The entry itself stays: it is how this host and the plugin's hook still
   * find the desk by its folder, and the desk keeps its conversation. Leave,
   * a re-take or move, and a rename edit that entry where it is
   * (M.editLocalEntry), since `claude mcp` run in the folder reaches the
   * root's.
   */
  /** The tag of the binding file seatConfig writes for a folder's own desk
   *  inside a repository (never a seat's: a seat's tag is its record's). By
   *  its folder, not its names, so a rename rewrites the one file and Leave
   *  finds it whatever the desk was called when it started. */
  inRepoTag(cwd) { return `in-repo:${cwd}`; }

  /** Write the folder's own local-scope entry where it is filed, for a
   *  folder inside a repository made since it was bound (keepsOwnLocal), in
   *  mcpAdd's shape: as this host binds, with this board's address and key. */
  writeOwnLocal(dir, { channel, agent }) {
    const r = M.editLocalEntry(dir, M.SERVER_NAME, { url: `${this.cfg.url}/mcp`, channel, agent, key: this.cfg.token, create: true });
    return r.ok ? { ok: true } : { ok: false, error: r.error };
  }

  /**
   * The binding files of folders that have been deleted, removed at the
   * host's start (OR-165): each holds the board's key, and only a Leave or a
   * later start of the desk took one away, neither of which a deleted folder
   * gets. A file does not say whose it is, so the folders are asked: every
   * one Claude Code's settings file names, and this board's seats. A seat's
   * record stays. Nothing is lost by it, since a folder that comes back has
   * its file written at its next look or start.
   */
  sweepConfigs() {
    const origin = originOf(this.cfg.url);
    const files = [
      // Windows: `projects` may say C:/…, and the file is by the folder as
      // Node spells it.
      ...[...readLocalScope().trusted.keys()].flatMap((dir) => [...new Set([dir, resolve(dir)])].map((d) => [this.inRepoTag(d), dir])),
      ...S.listSeats().filter((s) => s.board === origin).map((s) => [s.seat, s.cwd]),
    ];
    for (const [tag, dir] of files) {
      if (!S.hasConfig(tag) || !folderGone(dir)) continue;
      S.removeConfig(tag);
      log(`${dir} has been deleted; removed the binding file written for it`);
    }
  }

  seatConfig(desk) {
    if (desk.seat) return S.configPath(desk.seat);
    const tag = this.inRepoTag(desk.cwd);
    const elsewhere = desk.scope === 'local' && localFiledElsewhere(desk.cwd);
    // "No repository above it" is believed only when the way up was read. A
    // permission or a volume that is not there answers the same, and the
    // file was removed for it, with a log line saying the repository had gone
    // (QA, PR #105 H2). The file names what the folder's own entry does, so
    // starting with it is right whichever it is.
    const unread = desk.scope === 'local' && !elsewhere && S.hasConfig(tag) ? scopeUnread(desk.cwd) : null;
    if (!elsewhere && !unread) {
      // The repository above it gone again (or the desk bound another way
      // since): the file written for it is taken away at this start, which
      // runs on the folder's own entry. It had stayed until Leave (QA, the
      // 0.18.5 review, Info), naming the desk to anything that read it.
      if (S.hasConfig(tag)) {
        S.removeConfig(tag);
        this.inRepoSaid.delete(desk.label);
        log(`${desk.label}: ${desk.cwd} is no longer inside a repository that hides its binding; removed the binding file of its own and started it with the folder's`);
      }
      return null;
    }
    const e = localEntries(desk.cwd).entries.find((x) => x.name === desk.server && x.channel === desk.channel && x.agent === desk.agent);
    if (!e) return null;
    try {
      const file = S.writeConfig({ seat: tag, channel: desk.channel, agent: desk.agent }, { url: e.url, key: e.key, name: e.name });
      if (unread) log(`${desk.label}: ${unread} could not be read, so whether ${desk.cwd} is still inside a repository is not known; kept its binding file and started it with that`);
      else if (!this.inRepoSaid.has(desk.label)) {
        this.inRepoSaid.add(desk.label);
        log(`${desk.label}: ${desk.cwd} is inside the repository at ${localScopeKey(desk.cwd)}, where Claude Code looks for its binding and finds none; started with a binding file of its own (${file})`);
      }
      return file;
    } catch (err) {
      warn(`${desk.label}: ${desk.cwd} is inside a repository, and a binding file of its own could not be written (${err.message}); its Claude Code starts without the board's tools`);
      return null;
    }
  }

  /**
   * Run `work`, a file going to or from the board, and while it runs tell the
   * board every KEEP_LIVE_MS that this host is still here. An empty batch of
   * events is the touch: the board's /api/host/events marks the host seen
   * before it reads a single event, and every board this host can register
   * with takes one. Not the heartbeat's register(): that rescans and names
   * every desk, which is the line's work, and the line is busy. Outside the
   * events chain (flush), because it carries nothing that has an order.
   */
  async keptLive(what, work) {
    const touch = () => this.request('/api/host/events', { method: 'POST', body: { host_id: this.cfg.hostId, events: [] }, timeout: 10_000 })
      .catch((err) => warn(`saying this host is still here during ${what}: ${err.message}`));
    const t = setInterval(touch, KEEP_LIVE_MS);
    try { return await work(); } finally { clearInterval(t); }
  }

  emit(ev, now = false) {
    this.outbox.push(ev);
    this.pushed = (this.pushed ?? 0) + 1;
    if (now) return this.flush();
    if (!this.flushTimer) this.flushTimer = setTimeout(() => this.flush(), 150);
    return undefined;
  }

  /**
   * One batch on the wire at a time, in the order the events were said. An
   * urgent event used to start a POST of its own beside one still in flight,
   * and the board took whichever landed first: a turn's `working` could land
   * after its `idle`, and the desk read working until the next turn (the
   * host suite under load, 2026-11-22). A flush asked for meanwhile waits
   * for the one sending, then sends what has gathered.
   */
  flush() {
    clearTimeout(this.flushTimer);
    this.flushTimer = null;
    this.flushing = (this.flushing ?? Promise.resolve()).then(() => this.sendOutbox());
    return this.flushing;
  }

  async sendOutbox() {
    if (!this.outbox.length) return;
    const events = this.outbox.splice(0);
    try {
      await this.request('/api/host/events', { method: 'POST', body: { host_id: this.cfg.hostId, events } });
      // Sent in the order said, and put back in front on a failure, so this
      // counts the earliest events said (noteRead).
      this.delivered = (this.delivered ?? 0) + events.length;
    } catch (err) {
      warn(`events not delivered (${err.message}); will retry with the next batch`);
      this.outbox.unshift(...events);
      if (!this.flushTimer) this.flushTimer = setTimeout(() => this.flush(), 1000);
    }
  }

  /** The person's Documents folder (W.documentsDir has why it is not always
   *  <home>/Documents on Windows). Read once a run, in the background: on
   *  Windows it is a PowerShell start, seconds when cold (QA's #84 F1), and
   *  a registration must not wait on it. Until it answers, a registration
   *  says <home>/Documents, and the host registers again when it answers
   *  with anything else, so the wizard's Folders line follows within the
   *  read. A team waits for it (`documentsRead`). */
  documents() {
    if (this.documentsAt) return this.documentsAt;
    this.readDocuments();
    return join(homedir(), 'Documents');
  }

  readDocuments() {
    // A read that fails is <home>/Documents, said once (QA's #84 F1
    // re-measure, F2-r1). W.documentsDir catches everything itself today,
    // but documents() starts this read and does not wait on it, so a
    // rejection here would be an unhandled one, and Node ends the host on
    // that. The catch is ahead of the `then`, so the fallback is kept as
    // the answer and registers nothing new.
    return (this.documentsRead ??= documentsRead().catch((err) => {
      const dir = join(homedir(), 'Documents');
      warn(`the Documents folder could not be read (${err?.message ?? err}); a team folder goes under ${dir}`);
      return dir;
    }).then((dir) => {
      this.documentsAt = dir;
      if (dir !== join(homedir(), 'Documents') && !this.stopping) {
        this.register().catch((err) => warn(`registering with the Documents folder: ${err.message}`));
      }
      return dir;
    }));
  }

  async register() {
    // Which Claude Code runs here, and a change said on every desk this host
    // runs (host/version.js: report only, never a gate). Read before the
    // desks, so the line reaches the board in this heartbeat's events.
    const cv = await V.claudeVersion();
    if (cv) {
      const change = V.versionChange(V.lastVersion(this.cfg.hostId), cv);
      // In the host's log only (0.19.11, costmo: off the desks' chat, as is
      // a probe that found nothing). What the probe finds that matters, a
      // difference or no check at all, is still said on the desks.
      if (change) log(`Claude Code is now ${change.to} on this machine (it was ${change.from})`);
      V.keepVersion(this.cfg.hostId, cv);
      this.claudeVersion = cv;
      this.canaryCheck(cv);
    }
    // Where each desk stands, reported every time rather than once. `window`
    // is the desk's own Claude Code while the host runs one (`proc:<pid>`),
    // the mark the board has always read as "the floor holds it"; and
    // `outside_pid` a Claude Code somebody else runs on its conversation (a
    // terminal or an editor). What a desk's Claude Code is asking is said
    // again as `ask` events, so a board that restarted raises it again.
    const desks = [];
    for (const d of this.desks.values()) {
      for (const ev of d.standingAsks()) this.emit(ev);
      // Whether its turn is running, said again (0.17.7, QA's item on #79:
      // a registration used to reset every desk to idle, so a turn whose
      // newest row was not a tool read idle from the first heartbeat, or a
      // board restart, until it ended). Sent as an event, not a field of
      // this registration, so it keeps its place among the turn's own
      // `state` events: a turn that ends after this line is said after it,
      // and its idle is the last word (QA's inverse a). `turns: true` below
      // tells the board this host says it, so the board keeps what it has.
      // None for a desk whose conversation a process not the host's runs
      // (a terminal, an editor, a leftover finishing its turn): the host
      // knows nothing of that turn, and its idle put a terminal's desk to
      // idle mid-turn at every registration (owed since 0.17.7; 0.19.8 P7).
      if (d.running || !(d.outsidePid || d.leftover)) this.emit({ type: 'turn_state', channel: d.channel, agent: d.agent, state: d.running && d.turnState === 'working' ? 'working' : 'idle' });
      desks.push({
        channel: d.channel, agent: d.agent, cwd: d.cwd, scope: d.scope,
        session_id: d.sessionId ?? d.lastSessionId,
        // The same mark as the desk's holder report: a registration that
        // said null for an earlier version's window mid-turn put the desk
        // back to unheld at every heartbeat (patch E's row, which reads past
        // the first registration).
        window: d.windowMark,
        outside_pid: d.running ? null : d.outsidePid,
        window_open: d.windowMark,
        holders: d.holders ?? 0,
        // What its Claude Code waits on (0.17.6), so a board that restarted
        // draws it again within a heartbeat. Null while none runs.
        waiting: d.running ? d.proc.waitingNow() : null,
        // Whether VS Code can open its conversation (0.18.6, Desk.noteEditor),
        // so a board that restarted offers Open in VS Code rightly within a
        // heartbeat. Null while nothing is known.
        editor_opens: d.editorKnown,
      });
    }
    // The folders too, with paths and roots spelled the one way the board
    // will compare them, and a mark on any bound to some other board — the
    // origin is this host's to know, not the walk's.
    const origin = originOf(this.cfg.url);
    const roots = W.rootsSent(this.cfg.roots);
    const folders = (this.folders ?? []).map((f) => ({
      ...f,
      path: W.canonical(f.path),
      other_board: f.bound && f.bound.board !== origin ? f.bound.board : null,
    }));
    // And whether this machine can show its own folder dialog, so the page
    // knows which picker to draw before anybody clicks: the native one, or its
    // own list for a host with no backend. See host/dialog.js.
    // And that it can release a folder from another instance (`release`,
    // see bind): a host from before that would read the work as a plain take
    // and leave the old binding standing beside the new one, so the board
    // asks only a host that says it can.
    // And itself: the build it runs, the clone it runs from, and the board
    // container that clone's compose project runs here, if any. That is how
    // the board knows which host can update it, and what an update would be
    // refused for before anyone presses it (issue #40, host/update.js).
    const me = await U.selfReport().catch((err) => ({ clone: { path: U.CLONE, error: err.message }, protocol: U.BUILD.protocol, supervisor: U.supervisor() }));
    let reply;
    try {
      reply = await this.request('/api/host/register', {
        // `seats`: this host can put a second desk in a folder (sit()). A board
        // asks only a host that says so; an older one would ignore the work.
        // `uploads`: it fetches a message's attachments (host/uploads.js); a
        // board refuses files to a host that does not say so.
        // `renames`: it follows a desk's identity rename (rename()). A board
        // refuses a rename to a host that does not say so, since an older
        // one ignores a work kind it does not know.
        // `addons`: it takes `addon` work and runs add-ons' connectors
        // (host/addons.js). Said only by a host that has a folder for them
        // and one to unpack them in, a place for their sensitive settings
        // and a Node to run them with (seams), and absent otherwise, so the
        // body of a host that has none is what it was before add-ons.
        method: 'POST', body: { host_id: this.cfg.hostId, name: this.cfg.name, desks, tmux: null, roots, folders, dialog: D.hasDialog(), release: true, seats: true, renames: true, teams: true, home: homedir(), documents: this.documents(), sep, uploads: true, files: true, reconnect: true, signin: true, turns: true, before: true, clock: new Date().toISOString(), signed_out: this.signedOut(), boot: this.boot, claude_version: this.claudeVersion ?? null, canary: this.canary ?? null, ...(this.addons.capable() ? { addons: 1 } : {}), ...me },
      });
    } catch (err) {
      // The board refusing this host for its protocol (protocolRefusal in
      // src/floor.js): its words go to the log and to whoever started this
      // process, once per wording, and the host keeps trying on the run
      // loop's backoff — a board rebuilt beside a running host is this for
      // the seconds until the host restarts, and the desktop app shows the
      // words until one side is updated.
      if (err.body?.code === 'protocol_mismatch') {
        const why = err.body.error;
        if (why !== this.refusedWhy) {
          error(`registration refused: ${why}`);
          this.refusedWhy = why;
          D.tellParent({ type: 'registration', state: 'refused', what: 'protocol', why, board: err.body.board ?? null, host: err.body.host ?? null });
        }
        throw new Error(`registration refused (protocol ${err.body.host?.protocol ?? 'none'} here, ${err.body.board?.protocol ?? '?'} at the board)`);
      }
      throw err;
    }
    if (this.refusedWhy) {
      log('registration accepted again');
      this.refusedWhy = null;
      D.tellParent({ type: 'registration', state: 'accepted' });
    }
    // Take back the conversation ids the board is holding. A restarted host
    // has none of its own, and without them the next message from the floor
    // starts a new conversation instead of continuing the one on screen.
    for (const d of Array.isArray(reply?.desks) ? reply.desks : []) {
      const desk = this.desks.get(`${d.channel}|${d.agent}`);
      // From where the run before had relayed it, when that is known
      // (noteRead): what was written while no host was running, a reply a
      // killed host's Claude Code finished, reaches the floor (0.19.7).
      const read = this.readAt?.get(`${d.channel}|${d.agent}`);
      if (desk && !desk.lastSessionId && d.sdk_session_id) await desk.follow(d.sdk_session_id, read?.session === d.sdk_session_id ? read.offset : 'end', read?.subs);
    }
    return reply;
  }

  /**
   * Look at the roots again, and take up whatever has appeared, moved or gone
   * since the last look.
   *
   * discoverDesks() used to run once, in main(), and the list it returned was
   * this host's for life. That made the most ordinary thing a person does —
   * point a repo's .mcp.json at this board, or at a new channel, and open
   * Claude Code in it — the one thing the floor could not follow: the hooks
   * reported the desk within a second (they read .mcp.json per event) while
   * the host went on serving the list it had at boot, and the compose box said
   * "No host on this board is running that repo" until somebody restarted a
   * launchd job. Closing the editor, reopening it and reloading the page all
   * correctly changed nothing. Restarting a service is not an acceptable price
   * for editing a file, so the host looks again: before every heartbeat on its
   * own, and on request (a `rescan` work item), which the board sends the
   * moment a session starts in a repo no host runs. The walk is shallow — see
   * discoverDesks — and measured at ~200ms over a real projects directory.
   *
   * A desk that has moved (same name, different repo) is a different desk and
   * gets a fresh Desk: it reads its own transcript from its own offset rather
   * than carrying the old repo's. A desk that is gone is dropped here, and the
   * next register() — which names every desk this host has, every time — is
   * how the board learns to mark it offline.
   */
  /**
   * M.editEverySpelling, kept and made again at the next looks when Claude
   * Code's settings file was held. On Windows any program holding
   * ~/.claude.json open refuses the rename writeJson ends with (EPERM; EBUSY
   * and EACCES are the same refusal), and a file changed under the write
   * twice gives ECHANGED. The edit was said once in the host log and never
   * made: after a rename the folder's other spelling kept the old names,
   * and the old name came back as a desk at the next look, for good
   * (core-windows, 0.19.12 W3b, a real host and Claude Code 2.1.355 on the
   * PC). Claude Code's own `claude mcp` writes go through such a hold; only
   * this host's rename is refused.
   *
   * Each edit names its entries by a test (the old names, this board), so
   * making it again changes only what is still as it was. Kept edits go in
   * the order they were made, and one still refused holds back the later
   * ones for its folder, so an edit never lands before one made before it.
   * One still refused after LATER_MS is given up on, in the log, as before.
   */
  spelledNowOrLater(dir, test, to, what) {
    this.retryLater();
    if (this.heldEdits.some((e) => e.dir === dir)) {
      this.heldEdits.push({ dir, test, to, what, until: Date.now() + LATER_MS });
      return { ok: true, changed: 0, later: true };
    }
    const r = M.editEverySpelling(dir, test, to);
    if (r.ok || !HELD.has(r.code)) return r;
    this.heldEdits.push({ dir, test, to, what, until: Date.now() + LATER_MS });
    warn(`${what}: ${r.error}; made again at each look until the file can be written`);
    return { ...r, later: true };
  }

  /** The kept edits made again (spelledNowOrLater), at each look. */
  retryLater() {
    const left = [];
    const held = new Set();
    for (const e of this.heldEdits) {
      if (held.has(e.dir)) { left.push(e); continue; }
      const r = M.editEverySpelling(e.dir, e.test, e.to);
      if (r.ok) { log(`${e.what}: made now that the file can be written (${r.changed} entr${r.changed === 1 ? 'y' : 'ies'})`); continue; }
      if (HELD.has(r.code) && Date.now() < e.until) { left.push(e); held.add(e.dir); continue; }
      warn(`${e.what}: given up on: ${r.error}`);
    }
    this.heldEdits = left;
  }

  async rescan(reason = 'heartbeat') {
    this.retryLater();
    const origin = originOf(this.cfg.url);
    const local = readLocalScope();
    // Only this board's seats: the record is one file for every host beside
    // it, and a seat of the same names on another board filled the name
    // first, so this board's was never found and its take was taken back
    // (0.19.12, seen on the PC with two joined boards).
    const seenNow = discover(this.cfg.roots, { local, seats: S.listSeats().filter((s) => s.board === origin) });
    // What is under the roots that could become a desk, for the floor's
    // "take a desk" dialog. Carried on the next register(): a bind, a move
    // and a leave each end in a rescan, so the list is fresh within a second
    // of any change made from here, and the board's "look again" is a rescan.
    this.folders = seenNow.folders;
    const found = seenNow.desks.filter((d) => originOf(d.url) === origin);
    // One bound to this board by another of this computer's names is not a
    // desk of this host's, and is given the board's key as main() gives it.
    if (this.cfg.tokenWins) for (const d of seenNow.desks) if (originOf(d.url) !== origin && d.key && d.key !== this.cfg.token) followBoardKey(d, this.cfg);
    const seen = new Set();
    let changed = false;
    // A desk being renamed (rename()) is already under its new names here
    // while its binding on disk is being rewritten, and the disk may still
    // name the old ones, or for a moment nothing. Read as it stands, that
    // was a new Desk under the old names and the renamed one dropped, its
    // Claude Code ended: the one thing a rename must not do. So the old
    // names in its folder are not a desk, and it is not dropped.
    // A second guard, behind boundAt's: a rename runs on the work line, so
    // the only rescan that can land mid-rename is a watch tick's
    // letGoIfReleased, which boundAt already stops. A mutant removing this
    // alone survives test:host by design (mutants-0-18-4-rename-host); it
    // is here for the next path that rescans off the work line.
    const renaming = new Map([...this.desks.values()].filter((x) => x.renaming).map((x) => [x.renaming, x]));
    for (const d of found) {
      const k = `${d.channel}|${d.agent}`;
      const r = renaming.get(k);
      if (r && r.cwd === W.canonical(d.cwd) && !!r.seat === !!d.seat) continue;
      seen.add(k);
      // A seat's binding file, written at every look: it carries the board's
      // address and key as this host holds them now, and a window for the
      // seat is started with it (host/seats.js).
      if (d.seat) {
        try { S.writeConfig(d, { url: `${this.cfg.url}/mcp`, key: this.cfg.token }); } catch (err) { warn(`${d.channel}/${d.agent}: could not write its binding file — ${err.message}`); }
      }
      // A desk's own key outranks the environment and host.json — the rule
      // main() applies at boot, kept here for a desk bound after it. A host
      // installed before any repo was bound has no key at all, and the first
      // desk to appear is where one comes from. Never a second desk's over a
      // first's: one board takes one key, and flipping between two would make
      // every other request fail in turn.
      // Except under the app (TOKEN_WINS), where the key is the board's own
      // and a desk bound here with another is given it.
      if (this.cfg.tokenWins) {
        if (d.key && (d.key !== this.cfg.token || twinSpelled(d, local))) followBoardKey(d, this.cfg);
      } else if (d.key && d.key !== this.cfg.token && this.cfg.tokenSource !== 'a desk') {
        log(`shared secret: now from ${d.channel}/${d.agent}'s ${d.scope === 'local' ? 'local-scope entry' : '.mcp.json'}${this.cfg.tokenSource ? `, which overrides ${this.cfg.tokenSource}` : ''}  (${reason})`);
        this.cfg.token = d.key;
        this.cfg.tokenSource = 'a desk';
        W.useKey(d.key);
      }
      const have = this.desks.get(k);
      if (have && have.cwd === W.canonical(d.cwd) && (have.seat ?? null) === (d.seat ?? null)) {
        // Same repo, same conversation — only where the binding is written
        // may have changed, which a floor import does (.mcp.json → local
        // scope). Not a new desk; say where it is bound now and carry on.
        if (d.server && have.server !== d.server) have.server = d.server;
        if (have.scope !== d.scope) {
          have.scope = d.scope;
          log(`desk ${d.channel}/${d.agent} is now bound in ${d.scope} scope  (${reason})`);
          changed = true;
        }
        continue;
      }
      // A desk replaced (moved to another folder) ends its Claude Code: the
      // process belongs to the folder it was started in.
      if (have?.running) have.stop().catch(() => {});
      const made = new Desk(this, d);
      // A move's intent, from bind(): on the desk from its first tick.
      if (this.intents.has(k)) made.intent = this.intents.get(k);
      this.desks.set(k, made);
      log(`${have ? 'moved' : 'found'} desk ${d.channel}/${d.agent}  ${d.cwd}  (${d.seat ? 'a seat beside the folder\'s own desk' : `${d.scope} scope`}, ${reason})`);
      changed = true;
    }
    for (const [k, desk] of this.desks) {
      if (seen.has(k) || desk.renaming) continue;
      this.desks.delete(k);
      // Its Claude Code ends with it: a desk let go (left, moved, released
      // to another instance) must not go on talking to this board.
      if (desk.running) desk.stop().catch(() => {});
      log(`dropped desk ${desk.label} — ${desk.seat ? `its seat at ${desk.cwd} is gone` : `${desk.cwd} no longer binds it to ${origin}`}  (${reason})`);
      changed = true;
    }
    return changed;
  }

  /** One read of the transcripts at a time. The stop reads them once more
   *  (stop()) while the loop's read may still be under way, and both took a
   *  conversation up from the same place, so what was written last was filed
   *  twice (test:host at a load of 250, 2026-12-13). `wait` is for a caller
   *  that wants what is on the disk now: a desk whose read is still under way
   *  from an earlier round is waited for and read again. */
  watch({ wait = false } = {}) {
    const look = () => this.lookAround(wait);
    const now = this.looking ? this.looking.then(look, look) : look();
    this.looking = now;
    return now;
  }

  /** Re-read the roster and each desk's transcript. This is the whole of how
   *  the floor learns what is happening — no hook has to report a turn. */
  async lookAround(wait = false) {
    let r = await W.roster();
    // A roster that cannot be read is said once, and the last one that could
    // be stands in for it: what the desks write is relayed all the same. It
    // returned here without a word until 0.20.5.
    if (!r.ok) {
      if (!this.rosterSaid) warn(`which Claude Codes run on this machine could not be read (${r.error ?? 'no reason given'}); going on with the last list`);
      this.rosterSaid = true;
      if (!this.rosterRead) return;
      r = this.rosterRead;
    } else { this.rosterSaid = false; this.rosterRead = r; }
    // Every live session per directory, not the newest one.
    //
    // A repo routinely has several conversations open at once — two editor
    // tabs, an old one reopened to look something up. Reducing them to
    // "newest" made a desk change conversation whenever a tab closed: the
    // history on the floor vanished and the next message landed in whichever
    // one happened to win. A desk is one conversation; it picks its own.
    const byCwd = new Map();
    for (const s of r.sessions) {
      if (s.kind !== 'interactive') continue;
      if (!byCwd.has(s.cwd)) byCwd.set(s.cwd, []);
      byCwd.get(s.cwd).push(s);
    }
    // A folder can hold several desks (host/seats.js), each with a Claude
    // Code of its own. A desk's sessions are its own process's and anybody
    // else's in the folder (a terminal, an editor), never another desk's.
    const ours = new Map([...this.desks.values()].filter((d) => d.running || d.leftover).map((d) => [d.running ? d.proc.pid : d.leftover.pid, d]));
    // A terminal's or an editor's Claude Code that the roster does not list
    // yet (W.resumingProcesses), looked for only while a handoff is recent
    // (HANDOFF_WATCH_MS): that is when one is waiting on the trust question.
    // Every 2 s, every 5 s on Windows, where asking the system is slow. A
    // desk being started looks for itself as well (Desk.ensure).
    const handing = [...this.desks.values()].some((d) => d.handedOffAt && Date.now() - d.handedOffAt < HANDOFF_WATCH_MS);
    if (!handing) this.resuming = new Map();
    else if (!this.resumingAt || Date.now() - this.resumingAt > (process.platform === 'win32' ? 5000 : 2000)) {
      this.resumingAt = Date.now();
      try { this.resuming = await W.resumingProcesses(); } catch { this.resuming = new Map(); }
    }
    for (const desk of this.desks.values()) desk.resuming = this.resuming ?? new Map();
    // Another host's desk in one of these folders (a guest's host, or this
    // computer's own beside it) is nobody holding the folder's desk (G1).
    const folders = new Set([...this.desks.values()].filter((d) => !d.seat).map((d) => d.cwd));
    this.theirSeats = await W.othersSeats([...folders].flatMap((cwd) => byCwd.get(cwd) ?? []), new Set(ours.keys()));
    for (const desk of this.desks.values()) {
      // A seat's are its own process's only; the folder's own desk has the
      // rest, an editor's or a terminal's included (host/seats.js).
      const live = (byCwd.get(desk.cwd) ?? []).filter((s) => (desk.seat ? ours.get(s.pid) === desk : ours.get(s.pid) === desk || (!ours.has(s.pid) && !this.theirSeats.has(s.pid))));
      if (wait && desk.look) await Promise.race([desk.look.done, sleep(LOOK_LAST_MS)]);
      await this.lookAt(desk, live, wait ? LOOK_LAST_MS : LOOK_WAIT_MS);
    }
  }

  /**
   * Whether Node's file workers answer (host/claude.js, openFile): one short
   * look at the disk through them, given `ms`. Asked at each heartbeat and at
   * the stop. Nothing here waits for them any more, but what holds them on
   * costmo's Mac is not known (2026-12-16, 2026-12-28), and the time it
   * began is the first thing to know. Said once each time.
   */
  async workersAnswer(ms) {
    if (!this.askingWorkers) {
      const asked = { done: false };
      asked.answer = lookAsync('/').catch(() => null).then(() => { asked.done = true; if (this.askingWorkers === asked) this.askingWorkers = null; });
      this.askingWorkers = asked;
    }
    const { answer } = this.askingWorkers;
    const held = await Promise.race([answer.then(() => false), sleep(ms).then(() => true)]);
    if (held && !this.workersHeld) warn(`Node's file workers have not answered in ${ms} ms; what the desks write is read without them`);
    else if (!held && this.workersHeld) log("Node's file workers answer again");
    this.workersHeld = held;
  }

  /**
   * One desk's read, which never holds the others for more than `limit`.
   *
   * The round used to await each desk's read with no limit. On 2026-12-28 one
   * never came back on costmo's Mac: every later round waited behind it, the
   * stop's last one too, so nothing any desk there wrote reached the floor.
   * What costmo typed still reached the desks, their answers were not shown,
   * its receipts stood at "queued", the log said nothing, and only quitting
   * the app ended it. The file reads no longer wait for anything (openFile in
   * host/claude.js); this is for whatever else a read may come to wait on.
   *
   * A read still under way is left to finish and its desk is passed over
   * meanwhile. Past LOOK_STUCK_MS it is dropped (Desk.watch, `dropped`) and
   * begun again, and the log names the desk and what it was waiting on. No
   * more than LOOKS_DROPPED_MAX that have not come back stand at once.
   */
  async lookAt(desk, live, limit = LOOK_WAIT_MS) {
    const was = desk.look;
    if (was) {
      const ms = Date.now() - was.since;
      if (ms < LOOK_STUCK_MS) return;
      const lost = [...this.looks].filter((l) => l.dropped).length;
      const again = lost < LOOKS_DROPPED_MAX;
      if (!was.said) {
        was.said = true;
        warn(`${desk.label}: reading ${was.at ?? 'its conversation'} has not come back after ${Math.round(ms / 1000)} s; ${again ? 'reading it again' : `${lost} other reads have not come back either, so this one is waited for`}`);
      }
      if (!again) return;
      was.dropped = true;
      // The conversation it was joining is not joined, so the next read may.
      if (was.joins) desk.joining = null;
    }
    const look = { since: Date.now(), at: null, dropped: false, said: false, done: null };
    desk.look = look;
    this.looks.add(look);
    look.done = desk.watch(live, look)
      .catch((err) => { if (!look.dropped) warn(`${desk.label}: ${err.message}`); })
      .then(() => { this.looks.delete(look); if (desk.look === look) desk.look = null; });
    let timer;
    await Promise.race([look.done, new Promise((r) => { timer = setTimeout(r, limit); })]);
    clearTimeout(timer);
  }

  /**
   * Where a desk's folder is bound right now, read off the disk: null when
   * that is still this desk on this instance, otherwise what it says instead.
   *
   * A host learns that a binding has gone at its next rescan, up to a
   * heartbeat later, and until then acts on the desk as its own. That was
   * harmless while the only thing that removed a binding was this host's
   * own leave. A release is another instance's host rebinding the folder
   * (see bind), and this host is the one being left: it would open a window
   * in a folder that now answers to the other instance, type the old
   * floor's messages into it, and relay its conversation back. So the two
   * moments that matter look first: work for the desk (handle), and a
   * window coming up in its folder (Desk.watch).
   *
   * A local-scope file that cannot be read says nothing either way, and
   * nothing is concluded from it: Claude Code rewrites it constantly, and a
   * read that lands mid-write must not cost a desk.
   */
  boundAt(desk) {
    // A desk being renamed is this host's own rewrite in progress (rename()):
    // its folder names the old names, or for a moment nothing, and neither is
    // a release. Read as one, a watch tick let the desk go mid-rename.
    if (desk.renaming) return null;
    // A seat is bound by this host's own record, never by the folder's
    // entry: the folder names its own desk, which is the point of a seat
    // (host/seats.js). Read against the folder, as it was from the merge of
    // seats (main, 0.12.9) into a develop that had this check (0.12.7)
    // until 0.14.4, every seat read as released: its window coming up and
    // every piece of work for it, Leave included, let it go, and the rescan
    // found it again from its record at once. The host log said so every
    // watch tick; the floor showed "not done: … is <folder's desk> on this
    // instance now" on every message, and a seat that could not be left.
    if (desk.seat) {
      const origin = originOf(this.cfg.url);
      const still = S.listSeats().some((s) => s.channel === desk.channel && s.agent === desk.agent && s.board === origin);
      return still ? null : { says: 'no longer a seat here' };
    }
    const local = readLocalScope();
    if (!local.ok) return null;
    const now = readDesk(desk.cwd, local);
    if (now && originOf(now.url) === originOf(this.cfg.url) && now.channel === desk.channel && now.agent === desk.agent) return null;
    return { says: !now ? 'bound to nothing' : originOf(now.url) === originOf(this.cfg.url) ? `${now.channel}/${now.agent} on this instance` : `bound to ${originOf(now.url)}` };
  }

  /** Drop a desk whose folder no longer binds it here, now rather than at the
   *  next heartbeat, and say so. True when it was let go. */
  async letGoIfReleased(desk, when) {
    const gone = this.boundAt(desk);
    if (!gone) return false;
    log(`${desk.label}: ${desk.cwd} is ${gone.says} now (${when}) — letting the desk go`);
    if (await this.rescan(`its folder is ${gone.says} — ${desk.label}`)) await this.register();
    return true;
  }

  /**
   * Take a desk from the floor: bind a folder under this host's roots to a
   * (channel, agent) in Claude Code's local scope — importing, and removing,
   * the folder's own .mcp.json entry for this board if it has one — and open
   * a window there. See host/mcp.js for what "bind" means and why.
   *
   * Every step is a line in the log. A window opening in a folder the
   * operator did not name in a terminal is exactly the kind of surprise this
   * host is built not to spring, and the log is where they will read what
   * happened. Refusals go to the desk as an error turn too, quoting the CLI's
   * own last line rather than a guessed cause.
   *
   * Handled before the desk lookup, because until this runs there is no desk.
   */
  async bind(item) {
    const { channel, agent } = item;
    const p = item.payload ?? {};
    const path = typeof p.path === 'string' ? p.path : '';
    // Where a refusal is said. A move that has not rebound anything yet is
    // said on the desk it is moving FROM — where the agent still is, and the
    // only one of the two the board has a hosted row for. Said on the target,
    // as it was, the board dropped it (no row there until `bound`), so a move
    // the host refused reached no floor at all (QA, PR #33 finding 1). Once
    // the folder is bound to the new names the target is where it belongs.
    //
    // `taking` names the desk that was being taken, wherever the refusal is
    // said. The board keeps what became of each take it accepted under that
    // name (`live.takes` in src/floor.js), which is the only place a refusal
    // for a desk with no row on this instance can be read: a plain take, and
    // every release, since the desk being released sits on another instance.
    let rebound = false;
    // Set once this bind has taken the folder's old binding away: a refusal
    // after that puts it back first and says so. Before 0.19.12 a move whose
    // `claude mcp add` failed left the folder bound to nothing, and the
    // words on the floor did not say it (Copilot, PR #14).
    let putBack = null;
    const fail = (message, code = 'bind_failed') => {
      const back = putBack?.();
      putBack = null;
      if (back) message += back.ok ? ', so the old binding was put back' : `, and the old binding could not be put back (${back.error}), so ${path} is bound to nothing here now`;
      const at = p.from && !rebound ? p.from : { channel, agent };
      const said = at === p.from && !message.startsWith('not moved') ? `not moved to ${channel}: ${message}` : message;
      warn(`${channel}/${agent}: ${said}`);
      return this.emit({ type: 'error', channel: at.channel, agent: at.agent, code, message: said, taking: { channel, agent } }, true);
    };
    // Any folder the picker showed can be a desk. The roots used to fence
    // this. What the board trusts is its network and whoever operates it
    // (docs/security.md; Docker publishes the port on every interface), so
    // the only refusals left are a path that is not a folder here.
    if (!path) return fail('refused: no folder was named', 'bind_refused');
    if (!existsSync(path)) return fail(`refused: ${path} does not exist`, 'bind_refused');
    if (!this.cfg.token) {
      return fail(`this host has no shared secret to bind with — run  ${INSTALL_TOKEN_LINE}  on it, or bind one repo by hand`, 'no_key');
    }
    const dir = W.canonical(path);
    const origin = originOf(this.cfg.url);
    // A move closes the folder's window and reopens it under the new names,
    // because a running window keeps the headers it started with (measured
    // 2026-09-09). Mid-turn it is refused before anything is touched, quoting
    // the pane rather than guessing why it is busy.
    //
    // A release is the same close-and-reopen for a folder bound to another
    // instance (host/mcp.js has the ruling, and why it is this narrow). The
    // request names the instance being left, and the disk is read again now:
    // the operator confirmed leaving that one, so a binding that has changed
    // since the click is refused rather than followed. This instance knows
    // nothing about that desk's turns, so the pane is the only busy check
    // there is, where a move between floors has the board's as well.
    const leaving = typeof p.release?.board === 'string' && p.release.board ? p.release.board : null;
    if (leaving) {
      const now = readDesk(dir);
      const nowAt = now ? originOf(now.url) : null;
      if (nowAt !== leaving) {
        const is = !now ? 'bound to nothing' : nowAt === origin ? `bound to this instance already, as ${now.channel}/${now.agent}` : `bound to ${nowAt}`;
        return fail(`not released: ${dir} is ${is} now, not to ${leaving} as it was when you asked. Look at the folder again.`, 'bind_refused');
      }
      if (now.agent !== agent) return fail(`not released: ${dir} names its agent ${now.agent}, and ${agent} was asked for`, 'bind_refused');
    }
    const folderDesk = [...this.desks.values()].find((d) => d.cwd === dir && !d.seat);
    if ((p.from || leaving) && folderDesk?.proc?.working) {
      return fail(leaving ? `not released from ${leaving} — its Claude Code is in the middle of a turn` : `not moved to ${channel} — its Claude Code is in the middle of a turn`, 'bind_refused');
    }
    log(`${channel}/${agent}: binding ${dir}${leaving ? ` — releasing it from ${leaving}` : ''}${!leaving && p.import ? ' — importing its .mcp.json entry' : ''}${p.from ? ` — moving it from ${p.from.channel}/${p.from.agent}` : ''}`);
    // A desk already at this folder — the import case — keeps its conversation:
    // the Desk object survives the rescan (same cwd), and its pinned id is
    // handed to the new binding's registration below.
    // The folder's own desk, never one of its seats (host/seats.js): a seat
    // has a window and a binding of its own and is not what is being rebound.
    const before = [...this.desks.values()].find((d) => d.cwd === dir && !d.seat);
    let oldLast = before?.lastSessionId ?? null;
    // A seat that already carries the names this folder is being bound to
    // gives them up: the folder's own entry is what a window here connects
    // with, and two desks cannot answer to one name.
    const twin = this.desks.get(`${channel}|${agent}`);
    if (twin?.seat) {
      // Never mid-turn, as for the folder's own window above and for a
      // seat that is left: this closes the seat's window. The board refuses
      // it too, from the desk's last turn; this is the pane's word, for a
      // window that started working since (QA, PR #57 finding 3: the check
      // above reads the folder's own window, and this one had none).
      if (twin.proc?.working) {
        return fail(`${p.from ? `not moved to ${channel}` : `not bound to ${channel}/${agent}`} — ${agent} already has a desk on ${channel} in this folder, and its Claude Code is in the middle of a turn`, 'bind_refused');
      }
      await twin.stop();
      S.removeSeat(channel, agent, origin);
      log(`${channel}/${agent}: its seat at ${twin.cwd} is replaced by the folder's own binding`);
    }
    if (leaving) {
      // The file first: it is the one step that can refuse without having
      // changed anything (a .mcp.json that is not JSON). Then local scope, by
      // the name each entry was written under. A step that fails after one
      // that took says both, because the folder is then half released and
      // the words on the floor are the only record of which half.
      const dropped = M.dropProjectEntry(dir, { origin, also: [leaving] });
      if (!dropped.ok) return fail(`not released: left ${dir}/.mcp.json alone: ${dropped.error}`);
      if (dropped.removed.length) {
        log(`${channel}/${agent}: removed ${dropped.removed.join(', ')} from ${dir}/.mcp.json${dropped.kept.length ? ` (kept ${dropped.kept.join(', ')})` : ''}`);
      }
      for (const x of dropped.foreign) log(`${channel}/${agent}: left ${x.name} in ${dir}/.mcp.json alone — it points at ${x.board}`);
      const held = localEntries(dir);
      const names = held.ok ? held.entries.filter((x) => x.board === leaving).map((x) => x.name) : [M.SERVER_NAME];
      for (const name of names) {
        const rm = await removeLocal(dir, name);
        if (!rm.ok) {
          return fail(`${dropped.removed.length ? `took the entry for ${leaving} out of ${dir}/.mcp.json, but ` : 'not released: '}could not remove the local-scope entry "${name}" in ${dir}: ${rm.error}`);
        }
        if (rm.removed) log(`${channel}/${agent}: removed the local-scope entry "${name}" in ${dir}, which pointed at ${leaving}`);
      }
      const spelled = M.editEverySpelling(dir, (x) => x.board === leaving);
      if (!spelled.ok) return fail(`${dropped.removed.length ? `took the entry for ${leaving} out of ${dir}/.mcp.json, but ` : 'not released: '}could not remove the local-scope entries in ${dir}: ${spelled.error}`);
    } else if (p.import || before || leftoverEntry(dir, origin)) {
      // `leftoverEntry`: this board's own entry in local scope with no desk
      // here to show for it, which a bind that did not take leaves behind
      // (costmo, 2026-12-05: a take on a new floor whose rescan missed the
      // desk, then a second take refused by `claude mcp add` with "MCP server
      // orchestratinator already exists in local config"). It is this
      // board's entry, being rebound by this board, so it is replaced.
      // Only an entry filed under this folder itself. `claude mcp remove`
      // run here removes whatever Claude Code files the folder's local
      // scope under, which inside a git repository is the repository's root
      // (localScopeKey): another agent's binding, never this one's to take.
      //
      // The file first, as a release does: a .mcp.json that is not JSON is
      // refused with nothing changed.
      const local = M.localAsWritten(dir);
      const dropped = M.dropProjectEntry(dir, { origin });
      if (!dropped.ok) return fail(`left ${dir}/.mcp.json alone: ${dropped.error}`);
      const old = () => M.putBindingBack(dir, { local, project: dropped });
      // Also with nothing of its own taken yet: a failed add may have left an
      // entry beside one the folder has under another name.
      if (dropped.removed.length || otherNamed(dir, origin)) putBack = old;
      if (dropped.removed.length) {
        log(`${channel}/${agent}: removed ${dropped.removed.join(', ')} from ${dir}/.mcp.json${dropped.kept.length ? ` (kept ${dropped.kept.join(', ')})` : ''}`);
      }
      if (ownLocal(dir) && !localFiledElsewhere(dir)) {
        const rm = await M.mcpRemove(dir);
        if (!rm.ok) return fail(`could not clear the old local-scope entry in ${dir}: ${rm.error}`);
        putBack = old;
        if (rm.removed) log(`${channel}/${agent}: removed the previous local-scope entry in ${dir}`);
      }
      for (const x of dropped.foreign) log(`${channel}/${agent}: left ${x.name} in ${dir}/.mcp.json alone — it points at ${x.board}`);
    }
    // A folder already bound under itself, inside a repository made since
    // (keepsOwnLocal): its entry is rewritten in place, and it stays the
    // folder's own desk, conversation and all; it starts with a binding file
    // of its own (seatConfig). The CLI would write under the root.
    const inPlace = !leaving && (keepsOwnLocal(dir) || (otherNamed(dir, origin) && localFiledElsewhere(dir)));
    const added = inPlace ? this.writeOwnLocal(dir, { channel, agent }) : await M.mcpAdd(dir, { url: `${this.cfg.url}/mcp`, channel, agent, key: this.cfg.token });
    // A folder whose local scope Claude Code files under another folder: one
    // inside a git repository, filed under the repository's root (measured
    // on 2.1.337; localScopeKey in host/identity.js). Read off what the add
    // did, not predicted: refused because that root already holds a binding
    // (costmo's sd-card-modeler, 2026-12-07: three takes, "MCP server
    // orchestratinator already exists in local config", the root being
    // another agent's desk), or written under the root, where this desk
    // would have run in the root's folder and every other folder in the
    // repository would answer to its name. Either way the desk gets a
    // binding of its own (bindOwn). Never a refusal: the operator chose a
    // folder, and where it sits in a repository is not theirs to fix.
    if (!leaving && !ownLocal(dir)) {
      const elsewhere = added.ok ? entryKeys({ board: origin, channel, agent }).map((k) => keyAbove(dir, k)).find(Boolean) ?? null : null;
      if (elsewhere || (!added.ok && /already exists/i.test(added.error))) {
        if (elsewhere) {
          const rm = await M.mcpRemove(dir);
          if (!rm.ok) return fail(`could not bind ${dir}: Claude Code filed its binding under ${elsewhere}, and taking it back out failed: ${rm.error}`);
        }
        return this.bindOwn(item, dir, elsewhere ?? localScopeKey(dir), fail, () => { rebound = true; });
      }
    }
    if (!added.ok) {
      // Past a release's removals there is no binding to put back with: the
      // old one was another instance's, key and all. Said as it stands.
      return fail(leaving ? `released ${dir} from ${leaving}, but could not bind it here: ${added.error}. The folder is bound to nothing now.` : `could not bind ${dir}: ${added.error}`);
    }
    rebound = true;
    putBack = null;
    log(`${channel}/${agent}: bound ${dir} in local scope`);
    // An entry for this board added by hand under another name is the old
    // binding too. Left beside the new one it came first in the file, so the
    // folder was still read as the desk it had been and the move ended in
    // "the rescan did not find the desk" (0.19.12). Taken away only now, so a
    // refusal above leaves it as it was.
    if (!leaving && otherNamed(dir, origin)) {
      const gone = this.spelledNowOrLater(dir, (x) => x.name !== M.SERVER_NAME && x.board === origin, null, `${channel}/${agent}: the old local-scope entry under another name in ${dir}`);
      if (gone.later) { /* said, and made at the next looks */ } else if (gone.ok) log(`${channel}/${agent}: removed ${gone.changed} local-scope entr${gone.changed === 1 ? 'y' : 'ies'} for this board under another name in ${dir}`);
      else warn(`${channel}/${agent}: the old local-scope entry in ${dir} could not be removed: ${gone.error}`);
    }
    // This board's entry under the folder's other spelling (Windows,
    // M.editEverySpelling) is made this binding too: left as it was, the
    // folder was still found as the desk it had been, under its old names.
    const spelled = this.spelledNowOrLater(dir, (x) => x.name === M.SERVER_NAME && x.board === origin, { url: `${this.cfg.url}/mcp`, channel, agent, key: this.cfg.token }, `${channel}/${agent}: the folder's other spelling, bound`);
    if (!spelled.ok && !spelled.later) warn(`${channel}/${agent}: the folder's other spelling in Claude Code's settings file could not be rewritten: ${spelled.error}`);
    // The board's own tools ask nothing in a folder the floor took (task 352
    // B, host/mcp.js): a take, an import, a move and a release all bind here.
    const allowed = M.allowBoardTools(dir, BOARD_TOOLS_RECORD);
    if (allowed.added) log(`${channel}/${agent}: allowed the board's tools (${M.boardToolRule()}) in ${allowed.file}`);
    else if (!allowed.ok) warn(`${channel}/${agent}: the board's tools will ask for permission there: ${allowed.error}`);
    this.addRoot(dir);
    // Whether the move closes the floor's window for a new conversation is
    // asked before the rescan, and the intent is handed to the rescan to set
    // as it creates the desk (`intents`). Set after it, as it was, it came
    // one await too late: watchLoop() is a loop of its own, and a tick in
    // that await found the new desk with no intent and the old window still
    // running, adopted that conversation by newest-wins, and filed its
    // session row on the new floor. That was test:host's move-section red,
    // seven sightings, all under load, and read on the seventh (CLAUDE.md,
    // Tests).
    //
    // A release (a folder bound to another instance, seated here) goes by
    // the same rules, for the same reasons. Its window, when there is one,
    // was opened under the other instance's address and keeps it until it is
    // closed, whichever host opened it: both hosts on a machine see every
    // pane on the tmux server and find one by its folder. With no window to
    // close there is no pin either, since this host never watched the
    // folder, so the conversation it arrives on is read off the disk: the
    // one somebody last spoke in, from its tail, because this instance has
    // none of its turns.
    // A Claude Code running in the folder when it moves (the folder's own
    // desk's, or one the instance being left runs) is ended, and the new
    // floor gets a new conversation (#24 Decided 2). Ours is stopped here;
    // the other instance's host lets its own go when it reads the folder's
    // new binding (letGoIfReleased).
    const inFolder = (await W.roster()).sessions?.some((x) => W.canonical(x.cwd) === dir && x.kind === 'interactive') ?? false;
    const pane = (p.from || leaving) && (folderDesk?.running || inFolder) ? true : null;
    if (pane && folderDesk?.running) await folderDesk.stop();
    const fresh = !!pane && p.open !== false;
    if (leaving && !fresh && !oldLast) oldLast = await W.lastSpokenIn(dir).catch(() => null);
    const key = `${channel}|${agent}`;
    if (fresh) {
      const since = Date.now();
      this.intents.set(key, { sessionId: null, pid: null, since, until: since + 45_000 + WATCH_MS });
    }
    try {
      await this.rescan(`bound from the floor — ${channel}/${agent}`);
    } finally {
      this.intents.delete(key);
    }
    // A seam for test:host: the moment after the rescan held open, so a
    // watch tick lands in it every run rather than under load only. Unset
    // (the default) it is no pause at all.
    if (BIND_GAP_MS) await sleep(BIND_GAP_MS);
    let desk = this.desks.get(key);
    // The entry can be gone again a moment after `claude mcp add` wrote it
    // (costmo, 2026-12-05: written at 01:25:53.0, missing from the rescan's
    // read at 01:25:53.1, there again a minute later, gone by 01:32). Every
    // running Claude Code rewrites ~/.claude.json whole, and one holding an
    // older copy drops a new entry. So a missed desk is looked for in the
    // file itself, and an entry that is not there is written again, a few
    // times, before the bind is called failed.
    for (let tries = 0; !desk && tries < BIND_REWRITES; tries++) {
      const held = localEntries(dir);
      const ours = held.ok && held.entries.some((x) => x.board === origin && x.channel === channel && x.agent === agent);
      if (held.ok && !ours) {
        const again = inPlace ? this.writeOwnLocal(dir, { channel, agent }) : await M.mcpAdd(dir, { url: `${this.cfg.url}/mcp`, channel, agent, key: this.cfg.token });
        if (!again.ok && !/already exists/i.test(again.error)) return fail(`could not bind ${dir}: its entry was gone from local scope a moment after it was written, and writing it again failed: ${again.error}`);
        log(`${channel}/${agent}: the local-scope entry in ${dir} was gone a moment after it was written (another Claude Code rewrote ~/.claude.json); wrote it again`);
      }
      await sleep(BIND_REWRITE_GAP_MS);
      await this.rescan(`bound from the floor, looked for again — ${channel}/${agent}`);
      desk = this.desks.get(key);
    }
    if (!desk) {
      return fail(`bound ${dir}, but the rescan did not find the desk — is ${this.cfg.url} the board its entry names?`);
    }
    // A moved desk whose window the floor holds: that window is still on the
    // old channel, so it is closed — and the new floor gets a NEW
    // conversation (#24 Decided 2, costmo 2026-11-03: "A new session should
    // be started instead"). The one it was on stays in its folder, where the
    // session picker and History reach it.
    //
    // It used to reopen on the same conversation, and that was refused every
    // time on the live board (10 of 10, 2026-10-19 → 11-02): open() asks who
    // holds the conversation it is resuming, and the answer was the window
    // just killed — still in the roster, alive and in no pane, so an editor
    // (outside_tmux). A fresh window leaves the roster 4–14 ms after
    // kill-window, which is a race the live windows lost; the floor's own
    // window would have to be told from a real second holder by timing, and
    // a real second holder must still be refused. A new conversation has
    // no holder to ask about. Measured in task 253.
    //
    // So nothing here pins the old id on the new floor, and the reopen's
    // intent is set before anything else can tick, by the rescan as it
    // creates the desk (above): between the rescan and the reopen the old
    // window is still running in this folder, and newest-wins in watch()
    // would adopt it. An editor's chat is left alone;
    // it follows the new binding on its next tool call. A desk with no floor
    // window takes the open path below, as it always has, onto its last
    // conversation (#24 Decided 3, costmo 2026-11-03: "Last conversation") —
    // there is no closing window there for the reopen to meet.
    if (!fresh && oldLast) {
      await desk.follow(oldLast, leaving ? 'tail' : 'end');
    }
    await this.register();
    await this.emit({ type: 'bound', channel, agent, cwd: dir, scope: 'local', session_id: fresh ? null : oldLast, from: p.from ?? null, released_from: leaving }, true);
    if (p.open === false) {
      // Asked to open nothing, a released folder's window is still closed:
      // left running it goes on talking to the instance it was released
      // from. Said on the desk if it cannot be, since that is then the state.
      return undefined;
    }
    if (fresh) {
      await this.reopen(desk, { sessionId: null });
      return undefined;
    }
    // The desk's last conversation through resumeId(), which checks the disk
    // first (resumable), never handed straight to --resume (mobile-dev's
    // Android walk, 2026-11-29, a real 2.1.331): a desk taken, left before
    // anybody spoke in it and taken again held the id its first process was
    // named, with no transcript behind it, and Claude Code ended on its
    // first line with "No conversation found", so the desk came up in Error.
    const r = await desk.ensure();
    if (!r.ok) this.emit({ type: 'error', channel, agent, message: r.error, code: r.code ?? null }, true);
    return undefined;
  }

  /**
   * A new desk beside the folder's own: the same agent, in the same folder,
   * with a session of its own — on another floor, or in a second meeting
   * room on the same one (costmo, 2026-11-16; host/seats.js has what was
   * measured). Nothing of the folder's own desk is touched: its binding
   * stays, its window keeps running, and so does every other seat's.
   *
   * It always opens on a new conversation, or on the one the board names
   * (a meeting room resumed: the seat was closed when its room ended and
   * this is it coming back). Never on "the folder's last conversation",
   * which is the open path's rule for a folder that is one desk: here that
   * conversation is most likely the one another desk's window is running.
   *
   * A refusal before the seat exists is said on the desk it was made
   * beside, for the reason a refused move is said where the agent still is
   * (bind): the new desk has no row on the board until `bound`, and an
   * error for a desk the board has no row for is dropped.
   */
  async sit(item) {
    const { channel, agent } = item;
    const p = item.payload ?? {};
    const path = typeof p.path === 'string' ? p.path : '';
    const beside = p.beside && typeof p.beside === 'object' && p.beside.channel && p.beside.agent ? p.beside : null;
    let seated = false;
    const fail = (message, code = 'seat_failed') => {
      const at = beside && !seated ? beside : { channel, agent };
      const said = at === beside ? `no new desk on ${channel}: ${message}` : message;
      warn(`${channel}/${agent}: ${said}`);
      // `taking` names the seat, as bind()'s fail does a take's: a seat
      // asked by a guest on a folder bound to its own board has no `beside`
      // (seatDesk's `away`), so the line was said on a desk the board has no
      // row for and dropped, and the guest's dialog waited out its 90 s
      // (0.19.10 K2). The board files the refusal against the take
      // (settleTake) before it drops the line.
      return this.emit({ type: 'error', channel: at.channel, agent: at.agent, code, message: said, taking: { channel, agent } }, true);
    };
    if (!path) return fail('refused: no folder was named', 'seat_refused');
    if (!existsSync(path)) return fail(`refused: ${path} does not exist`, 'seat_refused');
    if (!this.cfg.token) return fail('this host has no shared secret to bind a desk with', 'no_key');
    const dir = W.canonical(path);
    const origin = originOf(this.cfg.url);
    const key = `${channel}|${agent}`;
    const have = this.desks.get(key);
    if (have && !(have.seat && have.cwd === dir)) {
      return fail(`refused: ${channel}/${agent} is already a desk here, at ${have.cwd}`, 'seat_refused');
    }
    const sessionId = typeof p.session_id === 'string' && p.session_id ? p.session_id : null;
    log(`${channel}/${agent}: a new desk at ${dir}, beside ${beside ? `${beside.channel}/${beside.agent}` : 'the folder\'s own'}${sessionId ? ` — on ${sessionId}` : ''}`);
    let seat;
    try {
      seat = S.addSeat({ channel, agent, cwd: dir, board: origin });
      S.writeConfig(seat, { url: `${this.cfg.url}/mcp`, key: this.cfg.token });
    } catch (err) {
      return fail(`could not record the new desk: ${err.message}`);
    }
    // The intent before the rescan makes the desk, as in bind(): a watch tick
    // between the two must not find the desk with nothing to wait for.
    const since = Date.now();
    this.intents.set(key, { sessionId, pid: null, since, until: since + 45_000 + WATCH_MS });
    try {
      await this.rescan(`a new desk from the floor — ${channel}/${agent}`);
    } finally {
      this.intents.delete(key);
    }
    const desk = this.desks.get(key);
    if (!desk?.seat) {
      S.removeSeat(channel, agent, origin);
      return fail(`recorded the new desk at ${dir}, but the rescan did not find it`);
    }
    seated = true;
    await this.register();
    await this.emit({ type: 'bound', channel, agent, cwd: dir, scope: 'seat', session_id: null, from: null, beside }, true);
    if (p.open === false) return undefined;
    await this.reopen(desk, { sessionId, known: p.known === true });
    return undefined;
  }

  /**
   * bind() for a folder that cannot hold a local-scope entry of its own
   * (localScopeKey: it is inside a git repository, whose root holds the
   * folder's local scope). The desk is a seat (host/seats.js): its binding is
   * the host's record and a file handed to its Claude Code with
   * --mcp-config, under the board's server name (`orchestratinator`, which
   * is what every bind writes), so this desk's names outrank whatever the
   * repository's root is bound as. A root bound by hand under another name
   * would be a second server in this desk's Claude Code; not seen. A take, a team's
   * agent, an import and a move all come here; a release does not (the
   * folder holds none of the other instance's binding). It opens on the
   * desk's own last conversation here when the board names one (D2), else
   * on a new one, as a seat does: the folder's newest may be another desk's.
   */
  async bindOwn(item, dir, scoped, fail, rebound) {
    const { channel, agent } = item;
    const p = item.payload ?? {};
    const origin = originOf(this.cfg.url);
    const key = `${channel}|${agent}`;
    const have = this.desks.get(key);
    if (have && !(have.seat && have.cwd === dir)) {
      return fail(`not bound: ${agent} is already a desk on ${channel} on this computer, at ${have.cwd}. Pick another name, or leave that desk first.`, 'bind_refused');
    }
    const from = p.from ? this.desks.get(`${p.from.channel}|${p.from.agent}`) : null;
    if (from?.seat && from.cwd === dir && from !== have) {
      if (from.proc?.working) return fail(`not moved to ${channel} — its Claude Code is in the middle of a turn`, 'bind_refused');
      await from.stop();
      S.removeSeat(from.channel, from.agent, origin);
    }
    log(`${channel}/${agent}: binding ${dir} with a binding of its own — Claude Code files its local scope under the repository at ${scoped}${p.from ? ` — moving it from ${p.from.channel}/${p.from.agent}` : ''}`);
    try {
      const seat = S.addSeat({ channel, agent, cwd: dir, board: origin });
      S.writeConfig(seat, { url: `${this.cfg.url}/mcp`, key: this.cfg.token });
    } catch (err) {
      return fail(`could not record a binding for ${dir}: ${err.message}`);
    }
    rebound();
    const allowed = M.allowBoardTools(dir, BOARD_TOOLS_RECORD);
    if (allowed.added) log(`${channel}/${agent}: allowed the board's tools (${M.boardToolRule()}) in ${allowed.file}`);
    else if (!allowed.ok) warn(`${channel}/${agent}: the board's tools will ask for permission there: ${allowed.error}`);
    const since = Date.now();
    this.intents.set(key, { sessionId: null, pid: null, since, until: since + 45_000 + WATCH_MS });
    try {
      await this.rescan(`bound from the floor — ${channel}/${agent}`);
    } finally {
      this.intents.delete(key);
    }
    const desk = this.desks.get(key);
    if (!desk?.seat) {
      S.removeSeat(channel, agent, origin);
      return fail(`recorded a binding for ${dir}, but the rescan did not find the desk`);
    }
    log(`${channel}/${agent}: bound ${dir} (its own binding, beside the repository's at ${scoped})`);
    await this.register();
    await this.emit({ type: 'bound', channel, agent, cwd: dir, scope: 'seat', session_id: null, from: p.from ?? null, released_from: null }, true);
    if (p.open === false) return undefined;
    // Its own last conversation here, when the board names one and it is not
    // a move (D2, 0.19.9): named by the desk's own names, so not another
    // desk's newest. resumable() takes it only with turns in its transcript,
    // and for a seat never falls back to the folder's newest.
    const own = !p.from && typeof p.session_id === 'string' && p.session_id ? p.session_id : null;
    const back = own ? await W.resumable(desk.where, own, { seatPids: this.seatPids() }) : { id: null };
    await this.reopen(desk, { sessionId: back.id ?? null });
    return undefined;
  }

  /**
   * Leave a desk: close the floor's window there, take the binding out of
   * wherever it was read from — the local-scope entry, and the .mcp.json entry
   * for this board — and let the rescan drop the desk, which the next
   * registration reports as offline. The seat stays on the floor; whether the
   * agent is gone is the board's question, not this one's.
   */
  async unbind(desk) {
    const { channel, agent } = desk;
    const fail = (message) => {
      warn(`${desk.label}: ${message}`);
      return this.emit({ type: 'error', channel, agent, code: 'unbind_failed', message }, true);
    };
    if (desk.running) {
      await desk.stop();
      log(`${desk.label}: ended its Claude Code`);
    }
    // A seat's binding is the host's own record and nothing of the folder's
    // (host/seats.js): the folder's own desk, and its other seats, stay.
    if (desk.seat) {
      S.removeSeat(channel, agent, originOf(this.cfg.url));
      log(`${desk.label}: removed its seat at ${desk.cwd}`);
      // The last seat in a folder whose own desk has left takes the board's
      // tools rule with it, as that desk's Leave would have (QA, PR #106 L4:
      // it stayed for good). Whether another board's desk still runs on it
      // is read off the folder itself: a binding in Claude Code's settings
      // file or the folder's .mcp.json (readDesk), on any board, keeps it.
      // And only what a host of this computer recorded adding is taken out
      // (unallowBoardTools): a rule the person wrote stays.
      if (!S.listSeats().some((s) => oneFolder(s.cwd, desk.cwd)) && !readDesk(desk.cwd)) {
        const unallowed = M.unallowBoardTools(desk.cwd, BOARD_TOOLS_RECORD);
        if (unallowed.removed) log(`${desk.label}: took the board's tools rule out of ${unallowed.file}`);
        else if (!unallowed.ok) warn(`${desk.label}: ${unallowed.error}`);
      }
      await this.rescan(`left from the floor — ${desk.label}`);
      await this.register();
      return this.emit({ type: 'unbound', channel, agent, cwd: desk.cwd, seat: true }, true);
    }
    const rm = await removeLocal(desk.cwd, desk.server);
    if (!rm.ok) return fail(`could not remove the local-scope entry in ${desk.cwd}: ${rm.error}`);
    // And under the folder's other spelling (Windows, M.editEverySpelling):
    // left there, the folder was found again as this desk at the next look.
    const spelled = M.editEverySpelling(desk.cwd, (x) => x.name === desk.server && x.board === originOf(this.cfg.url));
    if (!spelled.ok) return fail(`could not remove the local-scope entry in ${desk.cwd}: ${spelled.error}`);
    S.removeConfig(this.inRepoTag(desk.cwd));
    if (rm.removed) log(`${desk.label}: removed the local-scope entry in ${desk.cwd}`);
    // The rule stays while a second session is still seated in this folder,
    // on this board or another (0.19.12): it is the one rule they all run
    // on, and Leave of the folder's own desk took it from under them.
    // The folders compared, not the strings (oneFolder): a seat recorded
    // under another spelling of this folder is seated here too.
    const unallowed = S.listSeats().some((s) => oneFolder(s.cwd, desk.cwd)) ? { ok: true, removed: false } : M.unallowBoardTools(desk.cwd, BOARD_TOOLS_RECORD);
    if (unallowed.removed) log(`${desk.label}: took the board's tools rule out of ${unallowed.file}`);
    else if (!unallowed.ok) warn(`${desk.label}: ${unallowed.error}`);
    const dropped = M.dropProjectEntry(desk.cwd, { origin: originOf(this.cfg.url), channel, agent });
    if (!dropped.ok) return fail(`left ${desk.cwd}/.mcp.json alone: ${dropped.error}`);
    if (dropped.removed.length) log(`${desk.label}: removed ${dropped.removed.join(', ')} from ${desk.cwd}/.mcp.json`);
    await this.rescan(`left from the floor — ${desk.label}`);
    await this.register();
    return this.emit({ type: 'unbound', channel, agent, cwd: desk.cwd }, true);
  }

  /** The key a desk has now for names it may have had before a rename
   *  (rename()): work queued under the old names before the board renamed
   *  the desk. A desk that really holds the names outranks the memory. */
  keyOf(channel, agent) {
    let k = `${channel}|${agent}`;
    for (let hops = 0; !this.desks.has(k) && this.renamed.has(k) && hops < 32; hops++) k = this.renamed.get(k);
    return k;
  }

  deskFor(channel, agent) { return this.desks.get(this.keyOf(channel, agent)); }

  /** Host.renamed written down (best effort: a host that cannot write it maps what it holds in memory, as before 0.19.8). */
  saveRenamed() {
    try { M.writeJson(RENAMED_FILE, Object.fromEntries(this.renamed)); } catch (err) { warn(`the names before a rename could not be kept in ${RENAMED_FILE} (${err.code ?? err.message}); they hold until this host stops`); }
  }

  /**
   * The operator renamed a floor or an agent on the board (2026-12-10): the
   * identity the desk's binding carries as X-Channel and X-Agent. The board
   * moves its own records at once and keeps the old names as an alias for
   * good; this is the host following, quietly. The desk's running Claude
   * Code is NOT stopped or restarted (the operator's ruling: a rename must
   * be quiet). Its MCP session keeps the headers it started with until it
   * next starts on its own, and the board's alias reads them; a seat's
   * process keeps ORCH_CHANNEL and ORCH_AGENT the same way. What changes now
   * is everything the host says (every event from here on carries the new
   * names, Desk reads its own at each emit) and the binding on disk, so the
   * next process starts as the new names (ensure).
   *
   * A step that fails after an earlier one took puts back what it can and
   * says what stands, in one sentence, on the desk's new names: the board
   * has already moved its records there, and the alias covers the old ones.
   */
  async rename(item) {
    const p = item.payload ?? {};
    const name = (v, d) => (typeof v === 'string' && v.trim() ? v.trim() : d);
    const asked = { channel: item.channel, agent: item.agent };
    const to = { channel: name(p.to?.channel, asked.channel), agent: name(p.to?.agent, asked.agent) };
    const said = (n) => `${n.channel}/${n.agent}`;
    const fail = (message) => {
      warn(`rename of ${said(asked)} to ${said(to)}: ${message}`);
      return this.emit({ type: 'error', channel: to.channel, agent: to.agent, code: 'rename_failed', message, renaming: { from: asked, to } }, true);
    };
    const toKey = `${to.channel}|${to.agent}`;
    const desk = this.deskFor(asked.channel, asked.agent);
    if (!desk) return fail(`not renamed: there is no desk ${said(asked)} on ${this.cfg.name} (it may have been left or moved since), so nothing here was changed`);
    const was = { channel: desk.channel, agent: desk.agent, seat: desk.seat };
    const fromKey = `${was.channel}|${was.agent}`;
    // Already under these names: the same rename handed over twice, found by
    // the names it had (deskFor). Said as done, with nothing touched.
    if (fromKey === toKey) {
      await this.register().catch((err) => warn(`registering after a rename: ${err.message}`));
      return this.emit({ type: 'renamed', channel: to.channel, agent: to.agent, from: asked }, true);
    }
    const other = this.desks.get(toKey);
    if (other) return fail(`not renamed: ${said(to)} is already a desk on ${this.cfg.name}, at ${other.cwd}, so ${said(was)} keeps its names`);
    log(`${desk.label}: renaming to ${said(to)}, its Claude Code left running${desk.running ? ` (pid ${desk.proc.pid})` : ''}`);
    const rekey = (n, seat) => {
      const k0 = `${desk.channel}|${desk.agent}`;
      const k1 = `${n.channel}|${n.agent}`;
      this.desks.delete(k0);
      desk.channel = n.channel;
      desk.agent = n.agent;
      desk.seat = seat;
      this.desks.set(k1, desk);
      if (this.intents.has(k0)) { this.intents.set(k1, this.intents.get(k0)); this.intents.delete(k0); }
      // Who holds it and on which conversation are said again under the
      // names it has now (Desk.report): the same facts, so nothing on a
      // board that moved its records changes, and a row for the new names
      // has them either way.
      desk.reported = null;
      desk.saidSession = null;
    };
    // The guard for the watch (boundAt) and the rescan: until the binding on
    // disk names the new names, the folder reads as the old ones, or as
    // nothing, and neither is the desk leaving.
    desk.renaming = fromKey;
    try {
      rekey(to, was.seat ? S.seatTag(to.channel, to.agent) : null);
      if (RENAME_GAP_MS) await sleep(RENAME_GAP_MS);
      let wrote;
      try { wrote = await this.rewriteBinding(desk, was, to); } catch (err) { wrote = { ok: false, error: `the rename stopped on an error in the host (${err.message}); its binding may be half rewritten, and the next look at its folder says which names it has` }; }
      if (!wrote.ok) {
        rekey(was, was.seat);
        // The board has already moved every record to the new names, and
        // sends this desk's work under them from now on: map them back to
        // the desk, so a message is delivered and not dropped as "work for a
        // desk this host doesn't have" (QA, #90 F2). What the host says is
        // still under the old names, which the board's alias reads as the
        // new ones. Only while no desk here really holds the new names
        // (keyOf).
        this.renamed.set(toKey, fromKey);
        this.saveRenamed();
        return fail(wrote.error);
      }
      // Work queued under the old names reaches the desk (deskFor). An
      // earlier name that pointed at the old names points here now, and a
      // rename back to an earlier name is not a loop.
      for (const [k, v] of this.renamed) if (v === fromKey) this.renamed.set(k, toKey);
      this.renamed.delete(toKey);
      this.renamed.set(fromKey, toKey);
      this.saveRenamed();
      log(`${desk.label}: bound as ${said(to)} in ${wrote.where}`);
      // Looked at once, still guarded: the same Desk (same folder) under the
      // new names, its process, its pin and its transcript watch untouched.
      await this.rescan(`renamed from the floor — ${said(was)} is ${said(to)}`);
    } finally {
      desk.renaming = null;
    }
    if (this.desks.get(toKey) !== desk) warn(`${said(to)}: the look after the rename did not find the desk where it was renamed to`);
    // A seat's old binding file stays while the Claude Code started with it
    // runs: the plugin's hook in that process reads it at every event
    // (ORCH_DESK_CONFIG). Removed once that process has ended, unless a seat
    // has been given those names again meanwhile.
    if (was.seat) {
      const gone = () => { if (desk.seat !== was.seat && !S.listSeats().some((s) => s.seat === was.seat)) S.removeConfig(was.seat); };
      if (desk.running) desk.proc.once('exit', gone);
      else gone();
    }
    await this.register().catch((err) => warn(`registering after a rename: ${err.message}`));
    desk.report();
    return this.emit({ type: 'renamed', channel: to.channel, agent: to.agent, from: asked }, true);
  }

  /**
   * A renamed desk's binding, written again under its new names where it
   * was written before (rename()): a seat's record and its file, a folder's
   * `.mcp.json` entry in place, or its local-scope entry by `claude mcp`.
   * `{ ok, where }`, or `{ ok: false, error }` with what stands said: a step
   * that fails after an earlier one took puts the old binding back first.
   */
  async rewriteBinding(desk, was, to) {
    const dir = desk.cwd;
    const origin = originOf(this.cfg.url);
    const said = (n) => `${n.channel}/${n.agent}`;
    if (was.seat) {
      const seat = S.renameSeat(was, to, origin);
      if (!seat) return { ok: false, error: `not renamed: there is no seat on record here as ${said(was)}, or ${said(to)} is one already, so it is still ${said(was)}` };
      try {
        S.writeConfig(seat, { url: `${this.cfg.url}/mcp`, key: this.cfg.token });
      } catch (err) {
        const back = S.renameSeat(to, was, origin);
        return { ok: false, error: back ? `not renamed: its binding file could not be written (${err.message}), so it is still ${said(was)}` : `its binding file could not be written (${err.message}), and its record could not be put back, so it is on record as ${said(to)} with no binding file` };
      }
      return { ok: true, where: 'its own binding file' };
    }
    if (desk.scope === 'project') {
      const r = M.renameProjectEntry(dir, { origin, from: was, to });
      if (!r.ok) return { ok: false, error: `not renamed: ${r.error}, so it was left as it was and the desk is still ${said(was)}` };
      if (!r.renamed.length) return { ok: false, error: `not renamed: ${dir}/.mcp.json holds no entry for ${said(was)} on this board, so nothing was changed` };
      return { ok: true, where: `${dir}/.mcp.json${r.inPlace ? '' : ' (written out whole)'}` };
    }
    // Local scope, filed under the folder itself (readDesk reads no other):
    // each of this board's entries for the old names, removed and written
    // again under the same server name with its own url and key, a `${VAR}`
    // kept as one (localEntries).
    const held = localEntries(dir);
    if (!held.ok) return { ok: false, error: `not renamed: Claude Code's settings file could not be read, so the binding in ${dir} was left as it is and the desk is still ${said(was)}` };
    const mine = held.entries.filter((x) => x.board === origin && x.channel === was.channel && x.agent === was.agent);
    if (!mine.length) return { ok: false, error: `not renamed: ${dir} holds no local-scope entry for ${said(was)} on this board, so nothing was changed` };
    // The folder's other spelling (Windows, M.editEverySpelling), once the
    // one Claude Code reads here is renamed: left, it was still the desk
    // under the old names at the next look.
    const twins = () => {
      const r = this.spelledNowOrLater(dir, (x) => x.board === origin && x.channel === was.channel && x.agent === was.agent, { channel: to.channel, agent: to.agent }, `${said(to)}: the folder's other spelling, renamed from ${said(was)}`);
      if (!r.ok && !r.later) warn(`${said(to)}: the folder's other spelling in Claude Code's settings file could not be rewritten: ${r.error}`);
    };
    // Inside a repository made since the folder was bound, the CLI reaches
    // the root's entry, not this one (keepsOwnLocal): each entry's two
    // headers are rewritten where it is, in one write each, and looked for
    // again below as after the CLI. Its binding file follows at the desk's
    // next start (seatConfig), as a running Claude Code keeps its headers
    // anyway.
    if (localFiledElsewhere(dir)) {
      for (const e of mine) {
        const r = M.editLocalEntry(dir, e.name, to);
        if (!r.ok) return { ok: false, error: `not renamed: the local-scope entry "${e.name}" in ${dir} could not be rewritten (${r.error}), so the desk is still ${said(was)}` };
      }
      const now = localEntries(dir);
      if (now.ok && !now.entries.some((x) => x.board === origin && x.channel === to.channel && x.agent === to.agent)) {
        const again = M.editLocalEntry(dir, mine[0].name, { url: mine[0].url, channel: to.channel, agent: to.agent, key: mine[0].key, create: true });
        if (!again.ok) return { ok: false, error: `the local-scope entry in ${dir} was gone a moment after it was rewritten as ${said(to)}, and writing it again failed (${again.error})` };
      }
      // The binding file a running Claude Code was started with names the
      // new desk too, for a reconnect that reads it again.
      if (S.hasConfig(this.inRepoTag(dir))) {
        try { S.writeConfig({ seat: this.inRepoTag(dir), channel: to.channel, agent: to.agent }, { url: mine[0].url, key: mine[0].key, name: mine[0].name }); } catch (err) { warn(`${said(to)}: its binding file could not be rewritten (${err.message}); its next start writes it`); }
      }
      twins();
      return { ok: true, where: `local scope at ${dir} (written in place: Claude Code files this folder's local scope under the repository at ${localScopeKey(dir)})` };
    }
    const entry = (e, n) => ({ url: e.url, channel: n.channel, agent: n.agent, key: e.key, name: e.name });
    const done = [];
    // The entries already renamed go back to the old names, so one desk is
    // never half one name and half the other.
    const putBack = async () => {
      for (const e of done) {
        const rm = await M.mcpRemove(dir, e.name);
        const add = rm.ok ? await M.mcpAdd(dir, entry(e, was)) : rm;
        if (!add.ok) return false;
      }
      return true;
    };
    for (const e of mine) {
      const rm = await M.mcpRemove(dir, e.name);
      if (!rm.ok) {
        const back = await putBack();
        return { ok: false, error: back ? `not renamed: the local-scope entry "${e.name}" in ${dir} could not be removed (${rm.error}), so the desk is still ${said(was)}` : `the local-scope entry "${e.name}" in ${dir} could not be removed (${rm.error}), and the entries already renamed could not be put back: ${dir} is bound partly as ${said(to)} now` };
      }
      const add = await M.mcpAdd(dir, entry(e, to));
      if (!add.ok) {
        const again = await M.mcpAdd(dir, entry(e, was));
        const back = again.ok && await putBack();
        return { ok: false, error: back ? `not renamed: the local-scope entry in ${dir} could not be written under the new names (${add.error}), so the old one was put back and the desk is still ${said(was)}` : `the local-scope entry "${e.name}" in ${dir} was removed and could not be written again (${add.error}), so ${dir} is bound to nothing on this board now` };
      }
      done.push(e);
    }
    // Another Claude Code rewriting ~/.claude.json from an older copy can
    // drop an entry a moment after it was written (bind(), 0.17.8): looked
    // for, and written again a few times, as a bind does.
    for (let tries = 0; ; tries++) {
      const now = localEntries(dir);
      if (!now.ok || now.entries.some((x) => x.board === origin && x.channel === to.channel && x.agent === to.agent)) break;
      if (tries >= BIND_REWRITES) {
        const stands = now.entries.find((x) => x.board === origin);
        return { ok: false, error: `the local-scope entry in ${dir} was written as ${said(to)} and was gone again each time it was looked for (another Claude Code rewriting ~/.claude.json), so ${dir} is ${stands ? `bound as ${said(stands)}` : 'bound to nothing on this board'} now` };
      }
      const again = await M.mcpAdd(dir, entry(mine[0], to));
      if (!again.ok && !/already exists/i.test(again.error)) return { ok: false, error: `the local-scope entry in ${dir} was gone a moment after it was written as ${said(to)}, and writing it again failed (${again.error}), so ${dir} is bound to nothing on this board now` };
      log(`${said(to)}: the local-scope entry in ${dir} was gone a moment after it was written (another Claude Code rewrote ~/.claude.json); wrote it again`);
      await sleep(BIND_REWRITE_GAP_MS);
    }
    twins();
    return { ok: true, where: `local scope at ${dir}` };
  }

  /**
   * Put this desk's window on another of its folder's conversations — or on
   * a new one. The session picker's primitive, and a move's (always on a new
   * one — see bind): close, then open with `--resume` or without.
   *
   * Reopening the conversation its own window holds races that window out of
   * the roster (issue #24): open() can find it still there, alive and in no
   * pane, and refuse it as an editor. Nothing does that — the picker disables
   * the current row and a move asks for a new conversation — so it is not
   * guarded against here; a real second holder must still be refused.
   *
   * Close first, because open() returns early on an existing pane and
   * ignores `resume`; a window that is mid-turn is not closed, and the refusal
   * quotes the pane's bottom line rather than guessing why it is busy. Then
   * the intent — see Desk.watch — and the offset: 'end' when the board holds
   * this conversation's turns already, 'tail' when it has never seen them,
   * so the panel opens on the conversation's recent past. `null` starts a
   * fresh one, which has no id until its window registers; the intent's pid
   * is how that one is recognised.
   */
  async reopen(desk, options) {
    // The desk is changing over: between its old Claude Code ending and the
    // new one starting it runs none, and the watch must not take up another
    // one open in the folder meanwhile (Desk.watch).
    desk.changing = true;
    try { return await this.reopenNow(desk, options); } finally { desk.changing = false; }
  }

  async reopenNow(desk, { sessionId = null, known = false, exact = false } = {}) {
    const { channel, agent } = desk;
    const fail = (message, code = 'reopen_failed') => {
      warn(`${desk.label}: ${message}`);
      desk.intent = null;
      return this.emit({ type: 'error', channel, agent, code, message }, true);
    };
    if (desk.proc?.working) return fail('not reopened — its Claude Code is in the middle of a turn');
    // `exact` (a meeting reopened from a phone): that conversation or none.
    // Read before anything is stopped, so a desk whose conversation is gone
    // from its folder stays on the one it has.
    if (exact && sessionId) {
      const pick = await W.resumable(desk.where, sessionId, { seatPids: this.seatPids() });
      if (pick.id !== sessionId) return fail('not reopened — its conversation is gone from its folder', 'conversation_gone');
    }
    if (desk.running) {
      await desk.stop();
      log(`${desk.label}: ended its Claude Code to reopen on ${sessionId ?? 'a new conversation'}`);
      if (REOPEN_GAP_MS) await sleep(REOPEN_GAP_MS);
    }
    // The conversation asked for, checked against the disk first, as a
    // resume always was (resumable): one never written (a pin with no
    // transcript, a conversation deleted) falls back to the folder's newest
    // that no seat runs, and a seat starts a new one. Said on the desk.
    // Handed straight to --resume, a missing id is a Claude Code that exits
    // on its first line (the seats suite, 2026-11-22).
    if (sessionId) {
      const pick = await W.resumable(desk.where, sessionId, { seatPids: this.seatPids() });
      if (pick.note) desk.told(pick.note, pick.id ?? sessionId);
      sessionId = pick.id;
    }
    // All that follow() replaces, so a refusal puts the desk back where it
    // was: kept to the first two, its subagents' places went, and their
    // files were read again from the start, filing old turns twice (0.19.8 P4).
    const before = { last: desk.lastSessionId, offset: desk.offset, subOffsets: desk.subOffsets, joinedAt: desk.joinedAt, model: desk.model };
    if (sessionId) await desk.follow(sessionId, known ? 'end' : 'tail');
    else { desk.lastSessionId = null; desk.offset = 0; }
    const r = await desk.ensure(sessionId ? { resume: sessionId } : { fresh: true });
    if (!r.ok) {
      // Refused (another app holds that conversation): the desk is not on
      // it, so it does not relay it either.
      desk.lastSessionId = before.last;
      desk.offset = before.offset;
      Object.assign(desk, { subOffsets: before.subOffsets, joinedAt: before.joinedAt, model: before.model });
      return fail(r.error);
    }
    log(`${desk.label}: reopened on ${sessionId ?? 'a new conversation'}`);
    return undefined;
  }

  /** The desks this host runs, as the history module wants them. */
  deskFolders() {
    // One desk a folder: the conversations are the folder's, and with seats
    // (host/seats.js) several desks share one. Listed under each, the same
    // conversation was in History once per desk. The folder's own desk
    // speaks for it; a folder with only seats is under its first.
    const byCwd = new Map();
    for (const d of this.desks.values()) {
      const have = byCwd.get(d.cwd);
      if (!have || (have.seat && !d.seat)) byCwd.set(d.cwd, d);
    }
    return [...byCwd.values()].map((d) => ({ channel: d.channel, agent: d.agent, cwd: d.cwd }));
  }

  /**
   * The conversations most recently spoken in, across every desk here — the
   * History dialog's list. The picker's own bounded read of each folder,
   * merged; answered as a `history` event naming the request it answers.
   * Not awaited by the work loop, like everything else here that reads disk
   * on somebody's click.
   */
  async recent(item) {
    const requestId = item.payload?.request_id ?? null;
    const at = () => new Date().toISOString();
    try {
      const rows = await H.recentAcross(this.deskFolders(), { ours: this.ourPids() });
      return this.emit({ type: 'history', kind: 'recent', request_id: requestId, at: at(), rows }, true);
    } catch (err) {
      warn(`recent conversations: ${err.message}`);
      return this.emit({ type: 'history', kind: 'recent', request_id: requestId, at: at(), rows: [], error: err.message }, true);
    }
  }

  /**
   * Search what was said in every conversation on this machine. See
   * host/history.js for why it is the transcripts and why it is a process of
   * its own.
   *
   * One search at a time: a new one ends the one before it, because the
   * person who asked has asked for something else, and two walks of the same
   * disk answer nobody sooner. The answer is a `history` event — the rows,
   * how many files were read and how long it took — or what the process said
   * when it failed, quoted.
   */
  search(item) {
    const requestId = item.payload?.request_id ?? null;
    const query = typeof item.payload?.query === 'string' ? item.payload.query : '';
    const deep = item.payload?.deep === true;
    const say = (more) => this.emit({ type: 'history', kind: 'search', request_id: requestId, query, deep, at: new Date().toISOString(), ...more }, true);
    if (this.searching) {
      log(`search: a newer search replaces "${this.searching.query}"`);
      this.searching.superseded = true;
      // Answered as it is ended: the page that asked may be another window's,
      // and unanswered it waited its three minutes out (Copilot, PR #17).
      this.searching.say({ rows: [], error: 'a newer search replaced this one' });
      try { this.searching.child.kill('SIGTERM'); } catch { /* already gone */ }
    }
    if (SEARCH_IN_WORKER) return this.searchInWorker(query, deep, say);
    let child;
    try {
      child = spawn(process.execPath, [HISTORY_SCRIPT], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    } catch (err) {
      warn(`search: could not start — ${err.message}`);
      return say({ rows: [], error: `could not start the search: ${err.message}` });
    }
    const mine = { child, query, say, superseded: false };
    this.searching = mine;
    let out = '';
    let errOut = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { errOut += d; });
    const timer = setTimeout(() => { mine.timedOut = true; child.kill('SIGTERM'); }, SEARCH_TIMEOUT_MS);
    child.on('error', (err) => { errOut += err.message; });
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      if (this.searching === mine) this.searching = null;
      // Replaced by a newer search: nobody is waiting for this one.
      if (mine.superseded) return;
      let got = null;
      try { got = JSON.parse(out); } catch { /* reported below as it came */ }
      if (code === 0 && got && Array.isArray(got.rows)) {
        log(`search: "${query}"${deep ? ' (with tool calls and thinking)' : ''} — ${got.rows.length} conversation${got.rows.length === 1 ? '' : 's'} in ${got.files} files, ${got.ms} ms`);
        say({ rows: got.rows, files: got.files, ms: got.ms });
        return;
      }
      const tail = errOut.trim().split('\n').pop() || out.trim().split('\n').pop() || '';
      const how = mine.timedOut ? `was ended after ${Math.round(SEARCH_TIMEOUT_MS / 1000)}s` : signal ? `ended on ${signal}` : `ended with exit code ${code}`;
      warn(`search: "${query}" ${how}${tail ? `: ${tail}` : ''}`);
      say({ rows: [], error: `the search ${how}${tail ? `: ${tail}` : ''}` });
    });
    child.stdin.end(JSON.stringify({ desks: this.deskFolders(), query, deep, ours: [...this.ourPids()], titles: TITLES_FILE, letters: W.lettersKept() }));
    return undefined;
  }

  /**
   * search(), run as a worker thread: the desktop app's path (SEARCH_IN_WORKER).
   * The same answer, the same log lines and the same words on a failure, so
   * the floor cannot tell the two apart. `child.kill` is what a newer search
   * calls on the one it replaces, so the worker is given one.
   */
  searchInWorker(query, deep, say) {
    let worker;
    try {
      worker = new Worker(new URL('./history.js', import.meta.url), { workerData: { historyAsk: { desks: this.deskFolders(), query, deep, ours: [...this.ourPids()], titles: TITLES_FILE, letters: W.lettersKept() } } });
    } catch (err) {
      warn(`search: could not start — ${err.message}`);
      return say({ rows: [], error: `could not start the search: ${err.message}` });
    }
    const mine = { child: { kill: () => { mine.ended = true; worker.terminate(); } }, query, say, superseded: false };
    this.searching = mine;
    let got = null;
    let failed = '';
    const timer = setTimeout(() => { mine.timedOut = true; mine.child.kill(); }, SEARCH_TIMEOUT_MS);
    worker.on('message', (m) => { if (m?.out) got = m.out; else failed = m?.error ?? ''; });
    worker.on('error', (err) => { failed = err?.message ?? String(err); });
    worker.on('exit', (code) => {
      clearTimeout(timer);
      if (this.searching === mine) this.searching = null;
      if (mine.superseded) return;
      if (!mine.timedOut && got && Array.isArray(got.rows)) {
        log(`search: "${query}"${deep ? ' (with tool calls and thinking)' : ''} — ${got.rows.length} conversation${got.rows.length === 1 ? '' : 's'} in ${got.files} files, ${got.ms} ms, in a worker`);
        say({ rows: got.rows, files: got.files, ms: got.ms });
        return;
      }
      const tail = failed.trim().split('\n').pop() || '';
      const how = mine.timedOut ? `was ended after ${Math.round(SEARCH_TIMEOUT_MS / 1000)}s` : mine.ended ? 'was ended' : `ended with exit code ${code}`;
      warn(`search: "${query}" ${how}${tail ? `: ${tail}` : ''}`);
      say({ rows: [], error: `the search ${how}${tail ? `: ${tail}` : ''}` });
    });
    return undefined;
  }

  /**
   * Read one of a desk's conversations whole, for somebody to read — the
   * transcript from its first record, its subagents' transcripts with it,
   * in the order things were said.
   *
   * Nothing is opened, closed or moved, and the desk's own place in its
   * conversation is not touched: this is a file read, and the offsets the
   * relay keeps are the relay's. It goes up as `transcript` events in pages,
   * each naming the request it answers, the last one saying `done` — the
   * board keeps it in memory only for whoever asked.
   *
   * The id is checked again here, though the board checked it: it becomes a
   * file name on this machine. A conversation that is not in this desk's
   * folder is said as that, with the folder named.
   */
  async readWhole(desk, payload) {
    const { channel, agent } = desk;
    const sessionId = typeof payload?.session_id === 'string' ? payload.session_id : '';
    const requestId = payload?.request_id ?? null;
    const say = (more) => this.emit({ type: 'transcript', channel, agent, session_id: sessionId, request_id: requestId, at: new Date().toISOString(), ...more }, true);
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(sessionId)) return say({ error: 'that is not a session id', done: true });
    const path = W.transcriptPath(desk.cwd, sessionId);
    const main = await W.readTranscript(path);
    if (!main.ok) return say({ error: `no conversation ${sessionId} in ${desk.cwd}: ${main.error}`, done: true });
    const turns = [...main.turns];
    // A subagent with no meta file yet is read under its id here rather than
    // waited for (metaGraceMs: 0): the relay waits because a stored turn is
    // never relabeled, and nothing read this way is stored.
    for (const sub of await W.subagentTranscripts(path, { metaGraceMs: 0 })) {
      const r = await W.readTranscript(sub.path, { via: sub.label });
      if (r.ok) turns.push(...r.turns);
    }
    if (turns.every((t) => Number.isFinite(Date.parse(t.at)))) turns.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
    log(`${desk.label}: read ${sessionId} whole for the floor — ${turns.length} turn${turns.length === 1 ? '' : 's'}`);
    let page = [];
    let chars = 0;
    for (const t of turns) {
      page.push({ role: t.role, text: t.text, at: t.at, tool_name: t.tool_name ?? null, tool_input: t.tool_input ?? null, via: t.via ?? null });
      chars += String(t.text ?? '').length;
      if (page.length >= READ_PAGE_TURNS || chars >= READ_PAGE_CHARS) {
        await say({ turns: page });
        page = [];
        chars = 0;
      }
    }
    return say({ turns: page, done: true });
  }

  /**
   * New team (Team templates, 0.17.11; src/team.js on the board has the
   * rules): make the team's folder and a folder for each agent in it, write
   * each new folder's CLAUDE.md, and bind and open each agent through
   * bind(), Take a desk's own path, one after another. So everything a take
   * is (the local-scope entry, the board's tools allowed, the root added,
   * the rescan that finds the desk, a refusal said where the board reads
   * it) is a team's too, and a fix to one is a fix to both.
   *
   * The team folder is `<home>/Documents/orchestratinator/<team>` (costmo, 2026-12-07: "Let us use ~/Documents/orchestratinator/ as the default parent-level folder. Create it if needed.") unless the person
   * chose one (`base`). The default is never reused: one that is there
   * already takes -2 (site-designer's default, "never reuse a folder"). A
   * chosen one is used as it is, since a person picked it. An agent's
   * folder is never reused either: one that is there takes -2, and so a
   * CLAUDE.md is only ever written into a folder this made. The board's
   * words for that file are written as they come (`brief`); nothing here
   * composes them.
   *
   * A folder that cannot be made is said for every agent not yet bound, each
   * under its own name as a take that was refused (`taking`), which is where
   * the board reads what became of a take (live.takes).
   */
  async team(item) {
    const p = item.payload ?? {};
    const channel = typeof p.channel === 'string' ? p.channel : item.channel;
    const agents = (Array.isArray(p.agents) ? p.agents : []).filter((a) => a && typeof a.agent === 'string' && a.agent);
    const refuse = (list, message) => Promise.all(list.map((a) => this.emit({ type: 'error', channel, agent: a.agent, code: 'team_failed', message, taking: { channel, agent: a.agent } }, true)));
    const free = (dir) => {
      if (!existsSync(dir)) return dir;
      for (let n = 2; n < 1000; n++) if (!existsSync(`${dir}-${n}`)) return `${dir}-${n}`;
      return null;
    };
    let base;
    if (typeof p.base === 'string' && p.base) {
      base = p.base.replace(/^~(?=$|[\\/])/, homedir());
    } else {
      await this.readDocuments();
      base = free(join(this.documents(), 'orchestratinator', String(channel).replace(/[\\/]/g, '-')));
    }
    if (!base) return refuse(agents, `not started: no free folder for the team under ${join(this.documents(), 'orchestratinator')}`);
    try {
      mkdirSync(base, { recursive: true });
    } catch (err) {
      warn(`${channel}: could not make the team folder ${base}: ${err.message}`);
      return refuse(agents, `not started: the team folder ${base} could not be made (${err.code ?? err.message})`);
    }
    log(`${channel}: making a team of ${agents.length} in ${base}`);
    const made = [];
    for (const a of agents) {
      const dir = free(join(base, String(a.folder ?? a.agent).replace(/[\\/]/g, '-')));
      try {
        if (!dir) throw Object.assign(new Error('no free name'), { code: 'EEXIST' });
        mkdirSync(dir, { recursive: true });
        if (typeof a.brief === 'string' && a.brief) writeFileSync(join(dir, 'CLAUDE.md'), a.brief, { flag: 'wx' });
        made.push({ ...a, dir });
        log(`${channel}/${a.agent}: made ${dir}`);
      } catch (err) {
        warn(`${channel}/${a.agent}: could not make its folder in ${base}: ${err.message}`);
        await refuse([a], `not started: its folder in ${base} could not be made (${err.code ?? err.message})`);
      }
    }
    for (const a of made) {
      await this.bind({ ...item, kind: 'bind', channel, agent: a.agent, payload: { path: a.dir, channel, agent: a.agent, open: p.open !== false, queued_at: p.queued_at } });
    }
    return this.emit({ type: 'team', channel, base, agents: made.map((a) => ({ agent: a.agent, path: a.dir })) }, true);
  }

  /**
   * A folder taken from the picker outside this host's roots becomes one of
   * them. The roots are where the host looks for desks on its own, and a
   * desk it has just bound is somewhere it must look — otherwise the rescan
   * that follows the bind finds nothing and the desk never registers. Kept
   * in memory, and written back to host.json when that is where the roots
   * came from; roots given by ORCH_HOST_ROOTS are the environment's to
   * change, so those live only for this run and the log says so.
   */
  addRoot(dir) {
    if (M.insideRoots(dir, this.cfg.roots)) return false;
    this.cfg.roots.push(dir);
    if (this.cfg.rootsFrom !== 'file') {
      log(`added ${dir} to this host's roots for this run — ORCH_HOST_ROOTS sets them, so add it there to keep it`);
      return true;
    }
    let file = {};
    try { file = JSON.parse(readFileSync(CONFIG_FILE, 'utf8')); } catch { /* absent or unreadable: written fresh below */ }
    file.roots = [...new Set([...(Array.isArray(file.roots) ? file.roots : []), dir])];
    try {
      mkdirSync(dirname(CONFIG_FILE), { recursive: true });
      // Its owner's only, as install.sh writes it (tightenConfig).
      writeFileSync(CONFIG_FILE, `${JSON.stringify(file, null, 2)}\n`, { mode: 0o600 });
      tightenConfig();
      log(`added ${dir} to this host's roots (${CONFIG_FILE})`);
    } catch (err) {
      warn(`added ${dir} to this host's roots for this run, but could not write ${CONFIG_FILE}: ${err.message}`);
    }
    return true;
  }

  /**
   * One folder as the board keeps it for the form: the listing, with each
   * folder marked as bound to this board or another so the dialog can say
   * which without a second question. The one shape for a folder opened in
   * the page's list and one chosen in the native dialog, so the form cannot
   * be filled two ways.
   */
  listingEvent(asked) {
    const at = new Date().toISOString();
    const r = listFolder(asked);
    if (!r.ok) return { type: 'browse', path: asked, requested: asked, at, error: r.error };
    const origin = originOf(this.cfg.url);
    const mark = (f) => ({ ...f, other_board: f.bound && f.bound.board !== origin ? f.bound.board : null });
    return {
      type: 'browse', requested: asked, path: r.path, root: r.root, parent: r.parent, at,
      self: mark(r.self), entries: r.entries.map(mark),
    };
  }

  /**
   * List one folder for the picker. Answered as an event, like the session
   * list: the work loop is one-way and the board keeps the last folder each
   * host showed.
   */
  async browse(item) {
    // No path means the host's home folder: where the page's own list starts.
    const asked = typeof item.payload?.path === 'string' && item.payload.path ? item.payload.path : homedir();
    const ev = this.listingEvent(asked);
    if (ev.error) warn(`browse ${asked}: ${ev.error}`);
    return this.emit(ev, true);
  }

  /**
   * Open the operating system's folder dialog on this machine, and say what
   * the person chose in it. See host/dialog.js for what was measured.
   *
   * Three things are said, each as a `pick` event, because the page has
   * nothing else to settle on: `open` the moment the dialog is up (from then
   * on the page waits for the person, not for a clock), then `chosen`,
   * `cancelled` or `failed`. A chosen folder is listed first, as the same
   * `browse` event the page's own list produces — that record is what says a
   * folder is already a desk, on which floor and under which agent, and it
   * is what the board checks a take against: the board never sends a path
   * this host has not named, and naming it is this.
   *
   * It opens where the page asks — the folder the last choice was made in —
   * or at the nearest folder above that which still exists (D.startFor).
   *
   * Not awaited. The work loop that calls this also delivers messages to
   * desks, and a person in a folder dialog takes as long as they take.
   *
   * One dialog at a time: a second request while one is open says `open`
   * again rather than stacking another on the screen.
   */
  pick(item) {
    const say = (state, more = {}) => this.emit({ type: 'pick', state, at: new Date().toISOString(), ...more }, true);
    if (D.pickIsStale(item, PICK_TTL_MS)) {
      warn(`not opening the folder dialog — it was asked for ${Math.round(D.pickWaited(item) / 1000)}s ago and nobody is waiting for it now`);
      return undefined;
    }
    if (this.picking) return say('open', { start: this.picking.start });
    const start = D.startFor(item.payload?.start);
    const opened = D.openFolderDialog(start);
    if (!opened.ok) {
      warn(`folder dialog: ${opened.error}`);
      return say('failed', { start, error: opened.error });
    }
    this.picking = { start, close: opened.close };
    log(`opened the folder dialog at ${start}`);
    opened.done.then((r) => {
      this.picking = null;
      if (!r.ok) {
        warn(`folder dialog: ${r.error}`);
        return say('failed', { start, error: r.error });
      }
      if (r.cancelled) {
        log(`the folder dialog was closed without a choice${r.why ? ` — ${r.why}` : ''}`);
        return say('cancelled', { start, why: r.why ?? null });
      }
      const listing = this.listingEvent(r.path);
      if (listing.error) {
        warn(`folder dialog: chose ${r.path}, which could not be listed: ${listing.error}`);
        return say('failed', { start, error: listing.error });
      }
      log(`the folder dialog chose ${listing.path}`);
      this.emit(listing);
      return say('chosen', { start, path: listing.path, parent: listing.parent });
    }).catch((err) => warn(`folder dialog: ${err.message}`));
    return say('open', { start });
  }

  /**
   * Whether Claude Code is signed out on this machine, as the board is told
   * it: `claude auth status` says so, or a window has recorded "Not logged
   * in" since the last sign-in or reply. The window's word counts on its own
   * because it is what the window believes: a credential that is present but
   * no longer accepted may still read as signed in to `auth status`.
   */
  signedOut() {
    return this.auth.status === false || this.auth.said;
  }

  /**
   * Ask Claude Code whether it is signed in, and tell the board at once when
   * the answer changes (a registration carries `signed_out`). An answer that
   * could not be had leaves the last one standing.
   */
  async checkAuth(why, { register = true, was = this.signedOut() } = {}) {
    const st = await A.signedIn({ shell: process.platform === 'win32' ? null : W.shellFor() });
    if (st !== null) this.auth.status = st;
    const now = this.signedOut();
    // Signed in another way while the floor's own sign-in waits on the
    // browser: it has nothing left to do (signIn).
    if (now === false && this.auth.signingStop) this.auth.signingStop.abort();
    if (now !== was) {
      log(`Claude Code is ${now ? 'signed out' : 'signed in'} on this machine (${why})`);
      if (register) await this.register().catch((err) => warn(`registering after the sign-in changed: ${err.message}`));
    }
    return now;
  }

  /**
   * Every turn the relay posts passes here, for the one thing about the
   * machine a turn can say: a window recorded "Not logged in" (its API error
   * when a message reaches it signed out), or a reply came back, which a
   * signed-out window cannot give.
   */
  noteTurn(turn) {
    if (turn.role === 'error' && A.isNotLoggedIn(turn.text)) {
      if (this.auth.said) return;
      // What the board was last told, read before the window's word changes it.
      const was = this.signedOut();
      this.auth.said = true;
      this.checkAuth('a window recorded "Not logged in"', { was }).catch((err) => warn(`sign-in check: ${err.message}`));
    } else if (turn.role === 'assistant' && this.auth.said) {
      const was = this.signedOut();
      this.auth.said = false;
      this.checkAuth('a window replied', { was }).catch((err) => warn(`sign-in check: ${err.message}`));
    }
  }

  /**
   * The desk's Sign in (POST /api/floor/signin): Claude Code's own sign-in,
   * run here as the person, which opens the browser on this machine (costmo,
   * 2026-11-19: the host signs in on the click, in the app and on the Docker
   * board alike). Said on the desk as it opens and as it ends. One at a time:
   * a second press while one is open says so and opens nothing.
   *
   * A window that still says it is signed out once Claude Code is signed in
   * again is reopened on its conversation. Whether a running window takes a
   * sign-in made by another process was not measured (it needs a real
   * account), so the host reads each window instead of assuming: a window
   * that took it is left alone, and one that did not is idle (a signed-out
   * window cannot be working) and is resumed where it was. The board hears
   * "signed in" only after that, so no message is typed into a window while
   * it is being reopened: until then the board still refuses them.
   */
  async signIn(desk) {
    if (this.auth.signing) {
      desk.told(`Claude Code's sign-in is already open in the browser on ${this.cfg.name}: finish it there.`);
      return;
    }
    desk.told(`Claude Code's sign-in is open in the browser on ${this.cfg.name}: finish it there, and this desk can answer again.`);
    log(`${desk.label}: opened Claude Code's sign-in`);
    const stop = new AbortController();
    this.auth.signingStop = stop;
    this.auth.signing = A.signIn({ signal: stop.signal });
    let r;
    try { r = await this.auth.signing; } finally { this.auth.signing = null; this.auth.signingStop = null; }
    // Ended because Claude Code was found signed in meanwhile (checkAuth): on
    // 2026-12-16 it was signed in 15 s after the press, and the floor waited
    // on the browser for the rest of 15 minutes, then said "not signed in"
    // on the desk. It goes on as a sign-in that finished.
    if (r.ended) r = { ok: true };
    if (!r.ok) {
      warn(`${desk.label}: Claude Code's sign-in: ${r.error}`);
      await this.emit({ type: 'error', channel: desk.channel, agent: desk.agent, code: 'signin_failed', message: `not signed in: ${r.error}` }, true);
      await this.checkAuth('after a sign-in that did not finish');
      return;
    }
    this.auth.said = false;
    const st = await A.signedIn({ shell: process.platform === 'win32' ? null : W.shellFor() });
    if (st !== null) this.auth.status = st;
    if (this.signedOut()) {
      await this.emit({ type: 'error', channel: desk.channel, agent: desk.agent, code: 'signin_failed', message: 'the sign-in ended, and Claude Code still says it is signed out here. Press Sign in to try again.' }, true);
      return;
    }
    log(`${desk.label}: Claude Code is signed in again`);
    desk.told(`signed in to Claude Code on ${this.cfg.name}`);
    this.later.push(async () => {
      await this.reopenSignedOut();
      await this.register().catch((err) => warn(`registering after the sign-in: ${err.message}`));
    });
  }

  /**
   * After a sign-in, each desk whose Claude Code is running is started again
   * on its conversation: a process started signed out is not known to take
   * a sign-in made by another (not measured: it needs a real account), and a
   * new process reads the credentials as it starts. Never mid-turn: a
   * signed-out process cannot be working.
   */
  async reopenSignedOut() {
    for (const desk of this.desks.values()) {
      if (!desk.running || desk.proc.working) continue;
      const id = desk.sessionId ?? desk.lastSessionId ?? null;
      await this.reopen(desk, { sessionId: id, known: true });
      desk.told('started its Claude Code again on the same conversation, so it reads the new sign-in', id);
    }
  }

  async handle(item) {
    if (item.kind === 'bind') {
      await this.bind(item);
      return;
    }
    if (item.kind === 'seat') {
      await this.sit(item);
      return;
    }
    if (item.kind === 'team') {
      await this.team(item);
      return;
    }
    if (item.kind === 'browse') {
      await this.browse(item);
      return;
    }
    // An add-on's work is about this machine, not one desk, and reads the
    // disk, asks the app or runs a program for up to 30 s: started and not
    // awaited, on a line of its own, answered as an event (Addons.work).
    if (item.kind === 'addon') {
      this.addons.work(item);
      return;
    }
    if (item.kind === 'pick') {
      await this.pick(item);
      return;
    }
    // History is about this machine, not one desk, and reads disk: neither
    // is awaited, so a message to a desk is never behind somebody's search.
    if (item.kind === 'recent') {
      this.recent(item).catch((err) => warn(`recent conversations: ${err.message}`));
      return;
    }
    if (item.kind === 'search') {
      this.search(item);
      return;
    }
    // Bringing this machine to a new build: minutes of git and docker, so
    // started and not awaited — the relay and every desk's messages go on
    // until the board itself goes away for the rebuild.
    if (item.kind === 'update') {
      this.update(item);
      return;
    }
    if (item.kind === 'rescan') {
      // Asked for rather than scheduled: the board saw a session start on a
      // desk no host runs, or somebody pressed the button, and this host may
      // be the one whose roots that repo is under. Before the desk lookup,
      // because not having the desk is the whole point. Register straight
      // after a change so the floor hears the answer in this tick rather than
      // at the next heartbeat.
      const why = item.payload?.why ?? 'asked';
      if (await this.rescan(`${why} — ${item.channel}/${item.agent}`)) await this.register();
      return;
    }
    // A new kind, so a host from before it ignores the work (below: "work
    // for a desk this host doesn't have", or no case for it), and the board
    // asks only a host that registers with `renames: true`.
    if (item.kind === 'rename') {
      await this.rename(item);
      return;
    }
    const desk = this.deskFor(item.channel, item.agent);
    if (!desk) return warn(`work for a desk this host doesn't have: ${item.channel}/${item.agent}`);
    // Not into a folder that has been released to another instance since
    // this host last looked (boundAt): said on the desk, in what the disk
    // says, and the desk let go. The page hands a refused message back to
    // its box on an error turn, so the words are not lost.
    {
      const gone = this.boundAt(desk);
      if (gone) {
        await this.emit({ type: 'error', channel: desk.channel, agent: desk.agent, code: 'released', message: `not done: ${desk.cwd} is ${gone.says} now, not ${desk.label} on this instance. The desk is let go here.` }, true);
        await this.letGoIfReleased(desk, `${item.kind} work arrived for it`);
        return undefined;
      }
    }
    switch (item.kind) {
      case 'send_file': {
        // Its own desk's agent asked to send a file (board.files): read it
        // here, on this computer, and stream it to the board, which passes it
        // on. Awaited on this line like an attachment's fetch: a file is a
        // read and one request. A file it cannot send is said to the board,
        // which tells the agent that asked. The sending is filesFor's.
        const r = await (item.files ?? this.filesFor(item, desk));
        if (r.error) warn(`${desk.label}: a file was not sent — ${r.error}`);
        else log(`${desk.label}: sent ${r.name} (${r.size} bytes) to the board`);
        break;
      }
      case 'chat': {
        let text = typeof item.payload?.text === 'string' ? item.payload.text : '';
        // A wake from the floor (wakeDue in src/floor.js): said on the desk
        // with what it is for, so the operator can see why it started.
        const woken = item.payload?.woken;
        if (woken && typeof woken === 'object') {
          const parts = [];
          if (Number(woken.unread)) parts.push(`${Number(woken.unread)} unread message${Number(woken.unread) === 1 ? '' : 's'}`);
          if (Number(woken.tasks)) parts.push(`${Number(woken.tasks)} task${Number(woken.tasks) === 1 ? '' : 's'}`);
          desk.told(`woken by the floor: ${parts.join(', ') || 'work waiting'}, and no Claude Code running here`);
        }
        // Attachments (issue #31): each fetched from the board onto this
        // machine, outside the repo, and named in the message by its path
        // (host/uploads.js). The message is typed in its place among its own
        // desk's; a slow fetch holds that desk's work and no other's
        // (take()). One that does not arrive stops
        // the message: words about a file the agent cannot open are worse
        // than the error turn, which hands the words and the files back to
        // the box. The host says it is still here while one comes (keptLive).
        const files = Array.isArray(item.payload?.files) ? item.payload.files : [];
        // The board's notes that ride in front (OR-222): passed beside the
        // words, never joined to them, so a receipt, a title and the turn on
        // the floor stay the person's own words.
        const before = Array.isArray(item.payload?.before) ? item.payload.before.filter((t) => typeof t === 'string' && t.trim()) : [];
        if (files.length) {
          let paths;
          try {
            paths = await (item.files ?? this.filesFor(item, desk));
          } catch (err) {
            warn(`${desk.label}: an attachment did not arrive — ${err.message}; the message was not sent`);
            // The why, then what became of the message. Not "not sent — …":
            // a meeting room puts "not delivered — " before a desk's error, and
            // the two read as "not delivered — not sent — …" (QA, PR #58 Info 6).
            this.emit({ type: 'error', channel: desk.channel, agent: desk.agent, code: 'upload_failed', message: `${err.message}; nothing was typed`, ...(before.length ? { unsaid: item.id } : {}) }, true);
            break;
          }
          text = UP.withAttachments(text, paths, typeof item.payload?.attached_by === 'string' ? item.payload.attached_by : null);
          log(`${desk.label}: ${paths.length} attachment${paths.length === 1 ? '' : 's'} in ${UP.uploadsDir()}`);
        }
        // A meeting room's notice is the board's, typed nobody asked for at
        // this moment: `notice` on the work, or (from a board before it) the
        // text being one <meeting-room> block, as the relay files it.
        const notice = item.payload?.notice === true || /^<meeting-room>[\s\S]*<\/meeting-room>$/.test(text.trim());
        if (text.trim()) await desk.say(text, { unasked: notice && !files.length, before, item: item.id });
        break;
      }
      case 'permission': {
        // The operator's answer to something the desk's Claude Code asked,
        // as data: a row's number, or allow, deny, cancel (desk.js).
        const r = await desk.answerPermission(item.payload?.request_id, item.payload?.decision, item.payload?.reason ?? null);
        if (!r.ok) {
          warn(`${desk.label}: could not answer — ${r.error}`);
          this.emit({ type: 'error', channel: desk.channel, agent: desk.agent, code: r.code === 'stale_request' ? 'stale_request' : null, message: `your answer did not reach Claude Code — ${r.error}` }, true);
        }
        break;
      }
      case 'prompt':
        // The board asking what a prompt offers: the host said it whole when
        // Claude Code asked, and says it again.
        for (const ev of desk.standingAsks()) this.emit(ev, true);
        break;
      case 'answer': {
        const r = desk.answerQuestion(item.payload?.request_id, item.payload?.answers ?? null);
        if (!r.ok) this.emit({ type: 'error', channel: desk.channel, agent: desk.agent, code: 'answer_failed', message: `your answers did not reach Claude Code — ${r.error}` }, true);
        break;
      }
      case 'press':
        // From a board that still offers a blind key at a prompt it could
        // not read. Nothing is unreadable now: every question arrives as data.
        this.emit({ type: 'error', channel: desk.channel, agent: desk.agent, code: 'press_failed', message: 'nothing was pressed: what Claude Code asks now reaches the floor as data, to be answered there' }, true);
        break;
      case 'interrupt':
        await desk.interrupt();
        break;
      case 'signin':
        // Waits on a person in a browser for minutes, so it is started and
        // not awaited: every desk's messages go on meanwhile.
        this.signIn(desk).catch((err) => warn(`${desk.label}: sign-in: ${err.message}`));
        break;
      case 'reconnect':
        // `names`: a take claimed a name this desk had before a rename, and
        // its tools are to speak as the names it has now (Desk.renew). Else
        // the board went away and its tools with it (reconnectDue).
        if (item.payload?.names === true) await desk.renew();
        else await desk.reconnect();
        break;
      case 'handback': {
        // Give the conversation to the editor: end ours first, then open it
        // there. The order matters: the reverse leaves two live copies.
        // Not a seat's: an editor in this folder loads the folder's binding,
        // so the conversation would carry on as the folder's own desk.
        if (desk.seat) {
          this.emit({ type: 'error', channel: desk.channel, agent: desk.agent, code: 'seat_no_editor', message: 'this desk shares its folder with another desk, and an editor opened there is that desk, not this one, so this conversation stays on the floor.' }, true);
          break;
        }
        const id = desk.sessionId ?? desk.lastSessionId;
        // A conversation VS Code's Claude Code will not open (it began on the
        // floor: W.editorOpens) is refused before anything is stopped, so
        // the desk is not ended for a blank chat. The board refuses it first
        // when it knows; this is for a press that raced the host's report.
        if (id && (await W.editorOpens(W.transcriptPath(desk.cwd, id)).catch(() => null)) === false) {
          this.emit({ type: 'error', channel: desk.channel, agent: desk.agent, code: 'editor_cannot_open', message: W.EDITOR_CANNOT_OPEN }, true);
          break;
        }
        // Nothing on disk to open (nobody has spoken to the desk): said on
        // the desk's holder once its Claude Code has ended (Desk.report).
        desk.handedEmpty = !id || !(await W.transcriptSize(W.transcriptPath(desk.cwd, id))) ? { id: id ?? null } : null;
        desk.handOff(id);
        await desk.stop();
        desk.handedOffAt = Date.now();
        desk.report();
        // Started and not awaited: on a Mac and on Linux it waits 3 s between
        // the folder and the link (FOLDER_FIRST_MS), about as long on Windows,
        // and every other desk's messages on this host waited behind it on
        // this line. This desk's own next start waits for it instead
        // (Desk.ensure), so the floor never resumes the conversation while
        // VS Code is being handed it. A failure is said as before.
        const opening = W.openInEditor({ sessionId: id, cwd: desk.cwd })
          .then((opened) => { if (!opened.ok) this.emit({ type: 'error', channel: desk.channel, agent: desk.agent, message: opened.error }, true); })
          .catch((err) => warn(`${desk.label}: Open in VS Code: ${err.message}`))
          .finally(() => { if (desk.opening === opening) desk.opening = null; });
        desk.opening = opening;
        break;
      }
      case 'open': {
        const r = await desk.ensure();
        if (!r.ok) this.emit({ type: 'error', channel: desk.channel, agent: desk.agent, message: r.error, code: r.code ?? null }, true);
        break;
      }
      case 'unbind':
        await this.unbind(desk);
        break;
      case 'sessions': {
        const rows = await W.sessionsIn(desk.cwd, { limit: SESSIONS_LIMIT, ours: this.ourPids() });
        this.emit({ type: 'sessions', channel: desk.channel, agent: desk.agent, at: new Date().toISOString(), rows }, true);
        break;
      }
      case 'read':
        this.readWhole(desk, item.payload).catch((err) => warn(`${desk.label}: could not read ${item.payload?.session_id} — ${err.message}`));
        break;
      case 'reopen':
        await this.reopen(desk, {
          sessionId: typeof item.payload?.session_id === 'string' && item.payload.session_id ? item.payload.session_id : null,
          known: item.payload?.known === true,
          exact: item.payload?.exact === true,
        });
        break;
      case 'attach':
      case 'claude': {
        // "Open in Claude": the conversation handed to a terminal of the
        // operator's own. The desk's Claude Code ends first, then the
        // terminal resumes the conversation; the floor follows what is said
        // there, and Open on the floor brings it back once that one exits.
        if (desk.seat) {
          this.emit({ type: 'error', channel: desk.channel, agent: desk.agent, code: 'seat_no_editor', message: 'this desk shares its folder with another desk, and a terminal opened there is that desk, not this one, so this conversation stays on the floor.' }, true);
          break;
        }
        const id = desk.sessionId ?? await desk.resumeId();
        desk.handOff(id);
        await desk.stop();
        desk.handedOffAt = Date.now();
        const t = await W.openInTerminal({ cwd: desk.cwd, sessionId: id });
        if (!t.ok) { this.emit({ type: 'error', channel: desk.channel, agent: desk.agent, message: t.error }, true); break; }
        desk.told(`handed to ${t.app} (\`${t.cmd}\`). What is said there reaches the floor; Open on the floor brings it back once you exit there.`, id);
        break;
      }
      default:
        warn(`unknown work kind ${item.kind}`);
    }
  }

  /**
   * Carry out an update the board asked for (issue #40; host/update.js has
   * the steps). Each step goes to the board as an `update` event the moment it
   * starts and ends; the events survive the board's own restart in the
   * outbox, which retries. Last, this process exits and launchd starts the
   * new code — after every event has been delivered, because the board
   * closes the run only on hearing the restart and then this host again.
   */
  update(item) {
    const p = item.payload ?? {};
    const say = (step, state, detail) => {
      (state === 'failed' || state === 'refused' ? warn : log)(`update ${String(p.commit).slice(0, 7)}: ${step} ${state}${detail ? ` — ${detail}` : ''}`);
      return this.emit({ type: 'update', run_id: p.run_id, step, state, detail, at: new Date().toISOString() }, true);
    };
    if (this.updating) {
      say('preflight', 'refused', 'this host is already carrying out an update');
      return;
    }
    const restart = async () => {
      const until = Date.now() + 60_000;
      // Flushed first, then read: a batch on the wire is out of the outbox
      // until it fails, so an empty outbox alone is not "delivered".
      for (;;) {
        await this.flush();
        if (!this.outbox.length || Date.now() > until) break;
        await sleep(1000);
      }
      log('update: exiting so launchd starts the new build');
      await this.stop();
      process.exit(0);
    };
    this.updating = U.runUpdate({ commit: p.commit, branch: p.branch, repo: p.repo, from: p.from, finish: p.finish === true }, { say, ask: (path, init) => this.ask(path, init), restart })
      .catch((err) => say('preflight', 'failed', `the update stopped on an error in the host: ${err.message}`))
      .finally(() => { this.updating = null; });
  }

  /**
   * Read the roster and the transcripts, forever, on its own clock.
   *
   * This is deliberately not part of run(). The two used to share one loop, and
   * handling a chat blocked it: send() opens a window, waits up to
   * READY_TIMEOUT_MS for Claude Code to come up, then up to LAND_TIMEOUT_MS for
   * the message to appear in the transcript. For that minute-plus the floor was
   * told nothing at all — no reply, not even the echo of the message it had
   * just sent, which the composer reads as a send that failed. Then the whole
   * minute arrived in a single batch the moment send() returned. Relaying what
   * is happening cannot be behind doing what was asked.
   */
  async watchLoop() {
    while (!this.stopping) {
      try {
        await this.watch();
        // What was read is kept as relayed once it is on the board (noteRead).
        const snapshot = [...this.desks.values()].map((d) => [d, d.lastSessionId, d.offset, d.subsRead()]);
        const upTo = this.pushed;
        await this.flush();
        if ((this.delivered ?? 0) >= (upTo ?? 0)) this.noteRead(snapshot);
      } catch (err) { warn(`watch: ${err.message}`); }
      // An earlier host's window that was mid-turn at the start: looked at
      // each tick until its turn ends, then ended (sweepLegacy).
      if (this.legacyWaiting) { try { await this.sweepLegacy(); } catch (err) { warn(`legacy windows: ${err.message}`); } }
      if (this.stopping) break;
      await sleep(WATCH_MS);
    }
  }

  async run() {
    let backoff = 1000;
    let lastRegister = 0;
    let watching = null;
    while (!this.stopping) {
      try {
        if (Date.now() - lastRegister > HEARTBEAT_MS) {
          // Look before saying: the heartbeat names every desk this host has,
          // so a desk bound since the last one is on the board a minute later
          // at the latest, with nothing restarted. See rescan().
          await this.rescan('heartbeat');
          // And whether Claude Code is still signed in here, so the board can
          // say a desk cannot answer before anybody types to it (host/auth.js).
          await this.checkAuth('heartbeat', { register: false });
          await this.register();
          lastRegister = Date.now();
          this.registered = true;
          this.addons.beat();
          this.workersAnswer(10_000).catch(() => {});
          for (const say of (this.afterRegister ?? []).splice(0)) say();
          // Attachments past Claude Code's own cleanupPeriodDays (host/uploads.js).
          try {
            const gone = UP.sweepUploads();
            if (gone) log(`removed ${gone} attachment${gone === 1 ? '' : 's'} older than ${UP.retentionDays()} days`);
          } catch (err) { warn(`attachment sweep: ${err.message}`); }
        }
        // The relay starts only after the first registration has landed, and
        // that order is not tidiness. A desk's first watch tick reports which
        // session is live there and who holds it, and the server files both
        // against a row that register() creates — an event for a desk the
        // server has never heard of is dropped without a word. Started beside
        // register(), the first tick won that race on a desk new to this host
        // (measured 2026-09-02: a session adopted and reported within
        // milliseconds of boot, invisible on the board for a full heartbeat),
        // and neither event is ever re-sent, because from the host's side
        // nothing changed. Still a separate loop once it runs — see watchLoop.
        watching ??= this.watchLoop();
        // The long poll is the pacing for *work*. The transcripts are read by
        // watchLoop() beside this, not between these lines.
        // What was finished since the last poll rides on this one; kept
        // until a poll carrying it has been answered.
        const saying = this.acks.slice();
        const reply = await (this.polling = this.request(
          `/api/host/work?host_id=${encodeURIComponent(this.cfg.hostId)}&wait=${Math.ceil(WATCH_MS / 1000)}&boot=${this.boot}${saying.length ? `&done=${saying.join(',')}` : ''}`,
          { timeout: WATCH_MS + 10_000 },
        ));
        this.acks = this.acks.filter((id) => !saying.includes(id));
        // One at a time, and none started once a stop has begun: those go
        // back in line for the next run (stop()).
        // What a sign-in left for this line: a window to reopen once Claude
        // Code is signed in again (signIn). On the line, because it closes a
        // window, and nothing else may be typing into it meanwhile.
        while (this.later.length && !this.stopping) {
          const job = this.later.shift();
          await job().catch((err) => warn(`a job left for the host's line: ${err.message}`));
        }
        // `held_since`: the board's `waited_ms` stops here, and what is
        // handed over waits on for the items in front of it (D.pickWaited).
        const held = Date.now();
        this.inHand = (reply.work ?? []).map((i) => ({ ...i, held_since: held }));
        for (let item; !this.stopping && (item = this.ready.shift() ?? this.inHand.shift());) await this.take(item);
        backoff = 1000;
      } catch (err) {
        if (this.stopping) break;
        warn(`${err.message}; retrying in ${backoff / 1000}s`);
        lastRegister = 0;
        await sleep(backoff);
        backoff = Math.min(backoff * 2, 30_000);
      }
    }
    if (watching) await watching;
  }

  /** The files an item carries, on their way: a message's attachments as their paths, or a send_file's answer. */
  filesFor(item, desk) {
    const board = { ask: (path, init) => this.ask(path, init), token: this.cfg.token, hostId: this.cfg.hostId };
    if (item.kind === 'send_file') {
      return this.keptLive('a file sent to the board', () => UP.sendFile({ ...board, transfer: String(item.payload?.transfer ?? ''), path: item.payload?.path, cwd: desk.cwd ?? item.payload?.cwd ?? null, seat: desk.seat ?? null }));
    }
    return this.keptLive('an attachment\'s fetch', async () => {
      const paths = [];
      for (const f of item.payload.files) paths.push(await UP.fetchUpload({ ...board, file: f, desk: { cwd: desk.cwd, seat: desk.seat ?? null } }));
      return paths;
    });
  }

  /**
   * One item off the line. A file on its way is the only thing here that can
   * take minutes, and until 0.19.4 every desk's messages waited behind it: on
   * 2026-12-16 one screenshot held all of them for over four minutes, until
   * the app was restarted. So a file that is not in after FILES_LINE_MS goes
   * aside, with whatever comes for the same desk meanwhile, in order, and the
   * line goes on to the other desks. Once the file is in, or has failed, they
   * come back in front of the line. Everything else is done here, one at a
   * time, as before.
   */
  async take(item) {
    // Back from aside: its file is in, or has failed, and handle() says which.
    if (item.files) return this.work(item);
    const desk = this.deskFor(item.channel, item.agent);
    // The stop sign on a desk whose earlier run's Claude Code is finishing
    // ends that, at once (Desk.interrupt).
    if (desk?.leftover && item.kind === 'interrupt') return this.work(item);
    const waiting = desk && this.aside.get(desk);
    if (waiting) { waiting.push(item); return; }
    // The rest waits aside until it has gone (adoptLeftover), in order, and
    // the line goes on to the other desks; what only reads goes on. A
    // message is said queued, as one behind a running turn is: it is.
    if (desk?.leftover && !READ_ONLY_WORK.has(item.kind)) {
      this.aside.set(desk, [item]);
      if (item.kind === 'chat') {
        const words = item.payload?.files?.length ? UP.heldNoteText(item.payload?.text, item.payload.files) : item.payload?.text;
        if (words) this.emit({ type: 'delivery', channel: desk.channel, agent: desk.agent, state: 'queued', text: words, held: false }, true);
      }
      return;
    }
    const carries = item.kind === 'send_file' || (item.kind === 'chat' && Array.isArray(item.payload?.files) && item.payload.files.length > 0);
    // Not for a folder let go of meanwhile: handle() says so instead.
    const files = desk && carries && !this.boundAt(desk) ? this.filesFor(item, desk) : null;
    if (files) {
      item.files = files;
      let settled = false;
      const done = files.then(() => {}, () => {}).then(() => { settled = true; });
      // Aside from the first moment, so a stop meanwhile hands it back (stop()).
      this.aside.set(desk, [item]);
      await Promise.race([done, sleep(FILES_LINE_MS)]);
      if (this.stopping) return;
      if (!settled) {
        warn(`${desk.label}: a file is slow in coming; this desk's messages wait for it, the others go on`);
        // Said to the board, as a message a working desk has queued is: the
        // page's clock read "not recorded — send again" at 30 s over a
        // message that was here and went once its file was in, and a person
        // doing as it said sent it twice (0.19.4, 12444). The words, or for
        // files alone the first file's `<id>/<name>` (heldNoteText), which
        // is what the page matches its bubble on (attachMatch) and what the
        // turn's attachment path contains, so the turn that delivers it
        // takes the note down.
        // An upload that fails is an error event, which takes it down too.
        // Only this message: the board keeps one note a desk, and one that
        // named several would never be matched by any one turn.
        // `waits`, not a value of `held`: a phone already in a store reads
        // any `held` as "it goes in once the request above is answered"
        // (mobile-dev, 13270), and a page from before as taken by the
        // window. With `held` left false both say it is queued, which is so.
        if (item.kind === 'chat') {
          const words = UP.heldNoteText(item.payload?.text, item.payload.files);
          if (words) this.emit({ type: 'delivery', channel: desk.channel, agent: desk.agent, state: 'queued', text: words, waits: 'file' }, true);
        }
        done.then(() => {
          this.ready.unshift(...this.aside.get(desk));
          this.aside.delete(desk);
        });
        return;
      }
      this.aside.delete(desk);
    }
    await this.work(item);
  }

  /** Do one item, and say it is done. */
  async work(item) {
    // Which desk the host is acting on, so the watch does not put the
    // host's own passing screens on the floor as unknown (Desk.tick).
    this.acting = { channel: item.channel, agent: item.agent };
    this.current = this.handle(item).catch((err) => warn(`${item.kind} for ${item.channel}/${item.agent}: ${err.message}`));
    // Everything behind this item waits for it, so one that takes this
    // long is said: a stall once stood 45 s with nothing in the log to
    // say what the host was on (2026-12-13, host/exec.js).
    const slow = setTimeout(() => warn(`still on ${item.kind} for ${item.channel}/${item.agent} after ${SLOW_ITEM_MS / 1000}s; the work behind it waits`), SLOW_ITEM_MS);
    await this.current;
    clearTimeout(slow);
    this.current = null;
    this.acting = null;
    this.acks.push(item.id);
    // Said now when more of the batch is still to go, not on the next
    // poll: that poll comes only after the whole batch, and a host
    // killed before it had every item it finished said lost on its
    // desk, a typed message among them as "send it again" (QA, the
    // milestone audit's re-measure, L1). The last item of a batch
    // rides the poll that follows at once. A failure leaves it for
    // that poll, as before.
    if (this.inHand.length || this.ready.length) await this.sayDone();
  }

  /** What this run finished and has not said yet, told to the board now (the release route with nothing to release). */
  async sayDone() {
    const saying = this.acks.slice();
    if (!saying.length) return;
    try {
      await this.request('/api/host/work/release', { method: 'POST', body: { host_id: this.cfg.hostId, boot: this.boot, done: saying, release: [] }, timeout: 5000 });
      this.acks = this.acks.filter((id) => !saying.includes(id));
    } catch (err) { warn(`finished work not said yet (${err.message}); it goes with the next work poll`); }
  }

  async stop() {
    if (this.stopping) return;
    this.stopping = true;
    log('shutting down');
    // A folder dialog is this process's question, and with nobody left to
    // hear the answer it comes off the screen.
    this.picking?.close();
    try { this.searching?.child.kill('SIGTERM'); } catch { /* already gone */ }
    this.addons.stop();
    // The item in hand is finished, up to STOP_DRAIN_MS: a message half
    // typed is the worst way to stop. What was taken and never started goes
    // back in line for the next run, and what was finished is said, so the
    // board loses nothing it handed over (takeHostWork's guarantee). A host
    // killed outright says neither; its next run's registration sorts that.
    if (this.current) {
      const left = await Promise.race([this.current.then(() => false), sleep(STOP_DRAIN_MS).then(() => true)]);
      if (left) warn(`stopping with an item still in hand after ${STOP_DRAIN_MS / 1000}s; the next run will say it on its desk`);
    }
    // With work set aside the line goes on asking for more, and the board would
    // hand what is released here straight back to that ask. So it is let
    // end first, two seconds at most, and what it brought goes back too.
    if (this.aside.size || this.ready.length) await Promise.race([Promise.resolve(this.polling).catch(() => {}).then(() => sleep(0)), sleep(WATCH_MS + 1000)]);
    // Set aside for a file still coming counts as never started: nothing of it was typed.
    const release = [...this.ready, ...[...this.aside.values()].flat(), ...this.inHand].map((i) => i.id);
    if (release.length || this.acks.length) {
      try {
        await this.request('/api/host/work/release', { method: 'POST', body: { host_id: this.cfg.hostId, boot: this.boot, done: this.acks, release }, timeout: 2000 });
        if (release.length) log(`handed ${release.length} item${release.length === 1 ? '' : 's'} not yet started back to the board`);
      } catch (err) { warn(`release not delivered (${err.message}); the next run will sort what this one took`); }
    }
    // Each desk's Claude Code is this process's child now (host/desk.js):
    // its input is closed, so a turn running finishes and the process
    // leaves, and one that has not left by the grace is ended. The
    // conversation is on disk; the next run of the host resumes it at the
    // desk's next message.
    await Promise.all([...this.desks.values()].map((d) => d.stop().catch(() => {})));
    // What their add-ons' tools went through, now that no desk is using it.
    await this.addons.ended();
    // And the protocol probe's own Claude Code, if a stop lands while it runs
    // (C.endProbes; desktop-dev's rehearse:lifecycle found one left behind).
    const probing = C.endProbes();
    if (probing) log(`ended the protocol probe's Claude Code (${probing}), which was still running`);
    // One last read of every desk's transcript, so what was written between
    // the relay's last tick and the stop reaches the floor (pc-developer,
    // measured on Windows: a reply finished 234 ms before a stop was never
    // relayed). Its place is kept as the watch keeps one (noteRead), so the
    // next run goes on after it: without that, these words were on the floor
    // a second time at the next start (OR-196).
    await this.workersAnswer(2000);
    try { await this.watch({ wait: true }); } catch (err) { warn(`last read of the transcripts: ${err.message}`); }
    const snapshot = [...this.desks.values()].map((d) => [d, d.lastSessionId, d.offset, d.subsRead()]);
    const upTo = this.pushed;
    await this.flush();
    if ((this.delivered ?? 0) >= (upTo ?? 0)) this.noteRead(snapshot);
    // Best effort — the board reads a host whose heartbeat has stopped as
    // gone anyway (HOST_STALE_SECONDS) — but said, like every other request
    // that fails.
    try { await this.request('/api/host/unregister', { method: 'POST', body: { host_id: this.cfg.hostId }, timeout: 2000 }); } catch (err) { warn(`unregister not delivered (${err.message})`); }
  }
}

/* ───────────────────────── main ───────────────────────── */

async function main() {
  const cfg = loadConfig();

  const local = readLocalScope();
  const { desks: found, folders } = discover(cfg.roots, { local, ...(cfg.url ? { seats: S.listSeats().filter((s) => s.board === originOf(cfg.url)) } : {}) });
  if (!found.length) {
    warn(`no desks found under ${cfg.roots.join(', ')} — a desk is a directory whose .mcp.json carries X-Channel and X-Agent`);
  }

  // Which board this host serves. A configured url wins; otherwise the desks
  // decide, and only when they agree. Taking the first desk in walk order is
  // what this used to do, and it is how a host ends up bound to a board none of
  // the desks you care about live on: it registers, reports itself healthy, and
  // silently serves nothing, with the only evidence a `skipping` line that
  // scrolls past. Ambiguity is the user's to resolve, so say so and stop.
  const origins = [...new Set(found.map((d) => originOf(d.url)).filter(Boolean))];
  if (!cfg.url && origins.length === 1) cfg.url = origins[0];
  if (!cfg.url && origins.length > 1) {
    error(`the desks under ${cfg.roots.join(', ')} point at ${origins.length} different boards, and nothing here says which one this host serves:`);
    for (const o of origins) {
      const names = found.filter((d) => originOf(d.url) === o).map((d) => `${d.channel}/${d.agent}`);
      const shown = names.slice(0, 3).join(', ') + (names.length > 3 ? `, +${names.length - 3} more` : '');
      error(`  ${o}  — ${names.length} desk${names.length === 1 ? '' : 's'}: ${shown}`);
    }
    error('pick one:  ./host/install.sh --url <board> <your projects dir>');
    error(`or set ORCH_URL, or add "url" to ${CONFIG_FILE}`);
    process.exit(1);
  }
  if (!cfg.url) {
    error('no server: set ORCH_URL, or put a repo with an orchestratinator .mcp.json under ORCH_HOST_ROOTS');
    process.exit(1);
  }
  cfg.url = cfg.url.replace(/\/+$/, '');
  const origin = originOf(cfg.url);
  const mine = found.filter((d) => originOf(d.url) === origin);
  for (const d of found.filter((d) => originOf(d.url) !== origin)) {
    log(`skipping ${d.channel}/${d.agent} — its board is ${originOf(d.url)}, this host serves ${origin}`);
  }
  // The shared secret, and where it came from. A desk's own binding wins over
  // ORCH_AUTH_TOKEN and over host.json (operator's rule, 2026-09-09): a repo
  // bound by hand is the most direct statement of which key this board takes,
  // and a machine whose environment carries a stale one should follow its
  // desks rather than the other way round. The environment and the file exist
  // for the machine with no hand-bound desk at all — every desk on it taken
  // from the floor, which the host can only do with a key of its own. From a
  // desk on the board we actually serve: a key from another board
  // authenticates against nothing here. The value itself is never logged.
  //
  // Not under the app (TOKEN_WINS, beside loadConfig): its key is the board's
  // own, so no desk's is taken up, and each desk on this board that carries
  // another is given it before any Claude Code is started on it.
  const keyed = mine.find((d) => d.key);
  const bindingOf = (d) => `${d.channel}/${d.agent}'s ${d.scope === 'local' ? 'local-scope entry' : '.mcp.json'}`;
  if (cfg.tokenWins) {
    log(`shared secret: from ${cfg.tokenSource}, this board's own (ORCH_TOKEN_WINS)`);
    for (const d of found) if (d.key && (d.key !== cfg.token || twinSpelled(d, local))) followBoardKey(d, cfg);
  } else if (keyed) {
    const overrides = cfg.token && cfg.token !== keyed.key ? `, which overrides ${cfg.tokenSource}` : '';
    log(`shared secret: from ${bindingOf(keyed)}${overrides}`);
    cfg.token = keyed.key;
    cfg.tokenSource = 'a desk';
    const others = mine.filter((d) => d.key && d.key !== keyed.key);
    if (others.length) warn(`${others.length} desk${others.length === 1 ? '' : 's'} carr${others.length === 1 ? 'ies' : 'y'} a different key from ${keyed.channel}/${keyed.agent}'s — ${others.map((d) => `${d.channel}/${d.agent}`).join(', ')}. One board takes one key; using ${keyed.channel}/${keyed.agent}'s, and the others will be refused by the board.`);
  } else {
    // A desk whose key is a placeholder this host cannot fill (`keyUnset`,
    // host/identity.js) is named, because under launchd that is every such
    // desk: the LaunchAgent's environment is PATH and HOME, so a repo that
    // keeps `${ORCH_AUTH_TOKEN}` in its .mcp.json works in its own windows
    // and gives the host nothing (QA, PR #52 finding 1). Without the name the
    // log said only that there was no key, and the README had said such a
    // machine needed no --token.
    const ph = mine.filter((d) => d.keyUnset);
    const vars = [...new Set(ph.flatMap((d) => d.keyUnset))].map((v) => `\${${v}}`).join(', ');
    const placeholders = ph.length
      ? `${ph[0].channel}/${ph[0].agent}${ph.length > 1 ? ` and ${ph.length - 1} other desk${ph.length === 2 ? '' : 's'}` : ''} carr${ph.length === 1 ? 'ies' : 'y'} its key as ${vars}, which this host's environment does not set`
      : null;
    if (cfg.token) {
      log(`shared secret: from ${cfg.tokenSource} (${placeholders ?? 'no desk here carries one'})`);
    } else {
      warn(`no shared secret: ${placeholders ?? 'no desk here carries a key'}, ORCH_AUTH_TOKEN is unset and ${CONFIG_FILE} has no "token". A board that enforces one will refuse this host, and the floor cannot bind a desk from here. Give it one with:  ${INSTALL_TOKEN_LINE}`);
    }
  }
  W.useKey(cfg.token);
  if (found.length && !mine.length) {
    warn(`every desk found points at another board — this host serves ${origin} and has nothing to do`);
  }

  await U.readBuild();
  const by = U.supervisor();
  log(`build ${U.BUILD.version} at ${U.BUILD.commit?.slice(0, 7) ?? 'an unknown commit'} · protocol ${U.BUILD.protocol ?? 'none'} · clone ${U.CLONE}${by === 'launchd' ? '' : by === 'app' ? ' · run by the desktop app, which updates it' : by ? ` · run by ${by}, which the board cannot update` : ' · not under launchd, so the board cannot update this host'}`);
  // The folder dialog's backend, when it is the parent process: said at
  // startup, because a host told to ask a parent it does not have would
  // otherwise only be found out at the first click (host/dialog.js).
  if (D.dialogBackend() === 'parent' && !D.parentPort()) warn('ORCH_FOLDER_DIALOG=parent, but nothing started this process with a message port — this host has no folder dialog');

  // Desks an earlier run of this host left running when it died without its
  // stop (a kill, a crash), and how far it had relayed each conversation
  // (W.leftoverDesks; 0.19.7, item 6). Read before anything here resumes a
  // conversation; each leftover is let finish (adoptLeftover).
  const pidsFile = W.deskPidsFile(cfg.hostId);
  const left = await W.leftoverDesks(pidsFile);
  // The record this host shared with the other hosts of its id until 0.19.12
  // (W.deskPidsFile): read at the one start that has no record of its own
  // yet, for this host's desks only. After that it is nobody's, and goes once
  // no desk in it is running.
  const sharedFile = W.sharedDeskPidsFile(cfg.hostId);
  let shared = { live: [], read: [] };
  if (sharedFile && existsSync(sharedFile)) {
    shared = await W.leftoverDesks(sharedFile);
    if (existsSync(pidsFile)) { if (!shared.live.length) { try { rmSync(sharedFile, { force: true }); } catch { /* the next start tries again */ } } shared = { live: [], read: [] }; }
  }

  // Attachments from before 0.19.8 have no record of whose they are: each is
  // kept sendable by this host's own desks until the sweep takes it, once
  // (UP.grantOldUploads). Before any desk can ask.
  try {
    const kept = UP.grantOldUploads();
    if (kept) log(`${kept} attachment${kept === 1 ? '' : 's'} from before 0.19.8 kept for this host's desks to send on`);
  } catch (err) { warn(`attachments from before 0.19.8: ${err.code ?? err.message}`); }

  W.useTitles(TITLES_FILE, { scan: true });
  const host = new Host(cfg);
  host.findBoard();
  // Told where add-ons go and not able to use it: said once, here, with why
  // (seams in host/addons.js). A host that was told nothing says nothing.
  if (!host.addons.capable() && ['ORCH_ADDONS_DIR', 'ORCH_ADDON_SECRETS', 'ORCH_ADDON_NODE'].some((k) => process.env[k])) warn(`add-ons are not offered by this host: ${host.addons.seams.why}`);
  host.folders = folders;
  for (const d of mine) host.desks.set(`${d.channel}|${d.agent}`, new Desk(host, d));
  host.sweepConfigs();
  left.read.push(...shared.read.filter((r) => host.desks.has(`${r.channel}|${r.agent}`) && !left.read.some((x) => x.channel === r.channel && x.agent === r.agent)));
  host.readAt = new Map(left.read.map((r) => [`${r.channel}|${r.agent}`, r]));
  // Kept in the record until this run has read further, so a second kill
  // before its first read still finds where the first run had got to.
  host.relayed = new Map(left.read.filter((r) => host.desks.has(`${r.channel}|${r.agent}`)).map((r) => [host.desks.get(`${r.channel}|${r.agent}`), { session: r.session, offset: r.offset, subs: r.subs }]));
  // A kept copy of an add-on's connector the earlier run left (W.leftoverKept):
  // ended now, by pid, since nothing else ever would.
  for (const k of await W.leftoverKept(pidsFile)) {
    try { process.kill(k.pid, 'SIGKILL'); log(`ended the kept connector of add-on ${k.addon} an earlier run of this host left running (pid ${k.pid})`); } catch { /* gone meanwhile */ }
  }
  for (const l of left.live) host.adoptLeftover(l);
  for (const l of shared.live) host.adoptLeftover(l, { shared: true });
  host.notePids();
  // The tmux windows an earlier build (0.14.x) ran these desks in, ended so
  // their conversations come to the floor instead of reading "held by an
  // editor" behind a window nobody can see (W.endLegacyWindows, task 341).
  // A window mid-turn is left to finish and looked at again by the watch.
  await host.sweepLegacy({ deferTold: true });

  log(`${cfg.name} (${cfg.hostId}) → ${cfg.url} · ${mine.length} desk${mine.length === 1 ? '' : 's'}`);
  for (const d of mine) log(`  ${d.channel}/${d.agent}  ${d.cwd}  (${d.scope} scope)`);

  let stopped = null;
  const stop = () => (stopped ??= host.stop().finally(() => process.exit(0)));
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
  // A host that exits on anything but its stop (an uncaught error, a fatal
  // one in main) takes its desks with it rather than leaving each to finish
  // its turn with nobody listening (task 340). A kill outright runs nothing
  // here: the next run's leftoverDesks is for that.
  process.on('exit', () => {
    for (const d of host.desks.values()) { try { d.proc?.kill('SIGTERM', { sync: true }); } catch { /* gone */ } }
    // And the add-ons' connectors: a kept one may go on with its input closed.
    try { host.addons.endNow(); } catch { /* gone */ }
    try { C.endProbes({ sync: true }); } catch { /* gone */ }
    // Node waits for its file workers before it leaves, and one that is held
    // held the host there for good (measured on 24.22.2, `process.reallyExit`
    // too): the app gave it 30 s and ended it. All is said and stopped by
    // now, so a host whose workers do not answer ends itself outright.
    if (host.workersHeld) process.kill(process.pid, 'SIGKILL');
  });
  // And when the process that started it says so, which is the only stop
  // Windows has: Task Scheduler's own is a kill with no signal (measured), so
  // host/supervise.mjs asks over the IPC channel and waits. Any parent may
  // send it; none sent it before, so nothing else changes.
  D.parentPort()?.on((m) => { if (m && typeof m === 'object' && m.type === 'stop') stop(); });

  await host.run();
}

main().catch((err) => {
  error('fatal:', err?.stack ?? err);
  process.exit(1);
});
