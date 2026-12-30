/**
 * What the host reads of Claude Code on this machine, and the two apps it
 * hands a conversation to. Since 2026-11-22 (costmo's ruling) a desk's Claude
 * Code is a process the host runs and speaks to as data (host/agent.js,
 * host/desk.js); nothing here reads a screen or types into one. What is left
 * from the window layer is what never depended on a screen:
 *
 *   - the roster: `~/.claude/sessions/<pid>.json`, every live session's pid,
 *     cwd and id (`claude agents --json` as the fallback), which is how the
 *     host knows a conversation is open in another app;
 *   - the transcripts: `~/.claude/projects/<slug>/<session>.jsonl` and each
 *     subagent's file beside it, which the relay tails (readTranscript) and
 *     the picker and History read (sessionsIn, resumable);
 *   - the environment a desk's Claude Code is started in (windowEnv), and
 *     the shell it is started through (shellFor);
 *   - the handoffs: VS Code (openInEditor) and a terminal (openInTerminal).
 */
import { execFile, execFileSync, spawn } from 'node:child_process';
import { closeSync, constants, existsSync, fstatSync, openSync, readFileSync, readSync, readdirSync, realpathSync, mkdirSync, statSync, writeFileSync, renameSync } from 'node:fs';
import { homedir, userInfo } from 'node:os';
import { basename, dirname, isAbsolute, join, win32 as pathWin32 } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import { readDesk } from './identity.js';
import { configPath } from './seats.js';
import { log, warn } from './log.js';
import { bounded } from './exec.js';
import { claudeCommand } from './plan.js';

const run = bounded;

/**
 * A transcript, read without Node's four file workers.
 *
 * Every read through `node:fs/promises` or a stream waits for one of them,
 * and with all four held it never ends and never fails. That stopped an
 * attachment and the whole line on costmo's Mac on 2026-12-16 (uploads.js),
 * and it fits 2026-12-28, when no desk's words reached his floor until he
 * restarted the app. What held them was not found either time. So what a
 * desk wrote is read the way the roster and the settings are: at once, here.
 * Do not put an asynchronous file read back in this file.
 *
 * Opened without waiting (O_NONBLOCK, which means nothing for a plain file,
 * and does not exist on Windows): a pipe in a transcript's place would
 * otherwise hold the whole host.
 */
const READ_FLAGS = constants.O_RDONLY | (constants.O_NONBLOCK ?? 0);
function openFile(path) {
  const fd = openSync(path, READ_FLAGS);
  return {
    stat: () => fstatSync(fd),
    read(buf, at, length, from) {
      let got = 0;
      while (got < length) {
        const n = readSync(fd, buf, at + got, length - got, from + got);
        if (!n) break;
        got += n;
      }
      return { bytesRead: got };
    },
    close: () => closeSync(fd),
  };
}
function readWhole(path) { return readFileSync(path, { encoding: 'utf8', flag: READ_FLAGS }); }

/**
 * The board's key as this host holds it, for a window that cannot fill its
 * own. Set by index.js whenever the host settles on a key (useKey).
 *
 * A repo whose `.mcp.json` key is `${ORCH_AUTH_TOKEN}` works in the operator's
 * terminal because their shell exports it. A window the host opens has the
 * tmux server's environment instead, and when the host started that server
 * it is the LaunchAgent's `PATH` + `HOME`: measured by QA on PR #52, 0 of 2
 * panes carried the variable, even from a client that exported it. So Claude
 * Code sent the literal placeholder, the hook sent no key, and an enforcing
 * board refused both, for every placeholder desk opened from the floor.
 * costmo's ruling (PR #52, 2026-11-06): the pane is given that one variable,
 * set to the host's key, and nothing is written to disk. Only for a desk whose
 * key names a variable (`keyVar`, identity.js) — a literal key needs
 * nothing. Since 0.14.4 that is every such desk, not only one whose variable
 * the host could not fill: a window gets nothing of the host's own settings
 * (windowEnv, below), so "the host filled it, so the tmux server has it" no
 * longer holds. The value is what the host made of the placeholder, which is
 * what the window would make of it in the host's environment, else the key
 * the host settled on.
 */
let boardKey = null;
export function useKey(key) { boardKey = key || null; }

/** tmux `-e` arguments for a window opened in this desk's folder, or none.
 *  `-e` rather than the `env` the command line already runs through: an
 *  argument to `env` is part of the pane's start command, which tmux keeps
 *  and prints (`#{pane_start_command}`, choose-tree), so the key would be on
 *  every listing of the session. `-e` is the window's environment and
 *  nothing else (tmux 3.0 and later). */
export function paneEnv(desk, key = boardKey) {
  const value = desk?.key || key;
  return desk?.keyVar && value ? ['-e', `${desk.keyVar}=${value}`] : [];
}

/**
 * tmux escapes whatever it thinks the terminal cannot print, so a directory
 * with a character outside ASCII comes back as octal escapes unless the locale
 * says UTF-8 — and under launchd there is no locale at all. Take the person's
 * if they have one; otherwise say UTF-8, because a repo's name is not ours to
 * mangle.
 */
/** The markers a Claude Code session sets for its children; see windowEnv. */
export const PARENT_SESSION = new Set([
  'CLAUDECODE', 'CLAUDE_PID', 'CLAUDE_EFFORT',
  'CLAUDE_CODE_ENTRYPOINT', 'CLAUDE_CODE_EXECPATH', 'CLAUDE_CODE_SESSION_ID',
  'CLAUDE_CODE_SESSION_ATTENDED', 'CLAUDE_CODE_CHILD_SESSION', 'CLAUDE_CODE_CHILD_NOTES_DIR',
  'CLAUDE_CODE_MESSAGING_SOCKET', 'CLAUDE_CODE_MESSAGING_TOKEN', 'CLAUDE_CODE_SSE_PORT',
]);
/**
 * The environment tmux is run with, which is what a tmux server this host
 * starts keeps, and so what every window opened on it gets: a person's
 * environment, and nothing of the host's own settings (0.14.4; decided
 * 2026-11-20, costmo having handed the call over, recorded in CLAUDE.md, "The
 * clear of 2026-11-20", and contract `orchestratinator.consumed`,
 * `host.windows_inherit`).
 *
 * - **No `ORCH_` variable.** Those are how a host is configured, and the
 *   desktop app configures its host by environment. Handed down, every
 *   window carried the app's board address, its key, its host id and
 *   `ORCH_HOST_SUPERVISOR=app`, so a board, a host or a suite started by
 *   hand in an agent's window silently became the app's (measured that day:
 *   a host suite run from such a window read one red, the host meant to
 *   have no key having the app's). The one thing of them a window needs,
 *   the key its binding names as a variable, it is given by `-e` (paneEnv),
 *   and a seat's window its four by `-e` too (seatEnv). The suites reach
 *   their stand-ins by flag files, for the same reason, so nothing rides on
 *   this.
 * - **`TMPDIR` filled when missing**, on macOS the person's own (`getconf
 *   DARWIN_USER_TEMP_DIR`). A window the app's host opened had none, so
 *   everything in it wrote to `/tmp`. Elsewhere it is left alone.
 * - **`USER` and `LOGNAME` filled when missing**, as claudeEnv does for the
 *   host's own Claude Code calls: with HOME and PATH alone Claude Code says a
 *   signed-in Mac is signed out, and a window is a Claude Code.
 * - **None of the markers a Claude Code session sets for its own children**
 *   (`PARENT_SESSION`). A host started from inside a Claude Code window, by
 *   hand or by an app launched from one, hands them on, and a Claude Code
 *   that inherits them believes it is that session's child. Measured by
 *   pc-developer on Windows, 2026-11-20, Claude Code 2.1.330: a window under
 *   a multiplexer started from an agent's window showed "⚠ Transcript saving
 *   is off — inherited CLAUDE_CODE_CHILD_SESSION marker" and wrote no
 *   transcript, which is a desk the floor can never hear. Only the markers
 *   go: `CLAUDE_CONFIG_DIR`, `CLAUDE_CODE_USE_BEDROCK`, `ANTHROPIC_API_KEY`
 *   and the rest are how a person configures Claude Code, and a window needs
 *   them. `CLAUDE_EFFORT` is the parent's effort level, and would set the
 *   window's.
 * - **A locale**, below.
 *
 * tmux finds its socket by `TMUX_TMPDIR`, never `TMPDIR`, so filling it moves
 * no server. A server already running keeps what it was started with:
 * cleanServerEnv() takes the same variables out of it at the host's start.
 *
 * tmux escapes whatever it thinks the terminal cannot print, so a directory
 * with a character outside ASCII comes back as octal escapes unless the locale
 * says UTF-8 — and under launchd there is no locale at all. Take the person's
 * if they have one; otherwise say UTF-8, because a repo's name is not ours to
 * mangle.
 */
export function windowEnv(env = process.env, { platform = process.platform, tempDir = darwinTempDir, user = accountName } = {}) {
  const out = {};
  for (const [k, v] of Object.entries(env)) if (!k.startsWith('ORCH_') && !PARENT_SESSION.has(k)) out[k] = v;
  out.LC_ALL = env.LC_ALL || env.LC_CTYPE || env.LANG || 'en_US.UTF-8';
  if (!env.TMPDIR && platform === 'darwin') {
    const t = tempDir();
    if (t) out.TMPDIR = t;
  }
  if (!env.USER || !env.LOGNAME) {
    const u = env.USER || env.LOGNAME || user();
    if (u) { out.USER = env.USER || u; out.LOGNAME = env.LOGNAME || u; }
  }
  return out;
}

/** The person's own temporary directory on macOS, as their shell has it in
 *  `TMPDIR`, or null. */
function darwinTempDir() {
  try { return execFileSync('/usr/bin/getconf', ['DARWIN_USER_TEMP_DIR'], { encoding: 'utf8', timeout: 2000 }).trim() || null; } catch { return null; }
}
function accountName() {
  try { return userInfo().username || null; } catch { return null; }
}

/**
 * Windows, where the multiplexer is not tmux itself but a tool that answers
 * tmux's commands (psmux 3.4.0 measured by pc-developer, 2026-11-20, against
 * Claude Code 2.1.330: drawing, typing, keys, bracketed paste, `=name`, `-e`,
 * `-c`, attach and detach all as on the Mac). Two things differ, and both are
 * about how a program is found and started, not about what tmux is asked:
 *
 * - **A binary is found by its path.** winget puts psmux's `tmux.exe` in
 *   `%LOCALAPPDATA%\Microsoft\WinGet\Links` and adds that to the user's
 *   PATH, which only processes started after the install see. So the name
 *   is resolved once on PATH (findExe), then that folder, and `ORCH_TMUX` /
 *   `ORCH_HOST_CLAUDE` still win.
 * - **A window's program is started as an argument list, never a shell
 *   line** (`launchArgs`). Windows has no `exec`, so a shell line leaves the
 *   shell as the pane's process and Claude Code as its child: the pane's pid
 *   is then `bash.exe` or `powershell.exe`, never the pid `claude agents`
 *   reports, and the host finds a desk's window by exactly that join
 *   (holderOf). Given after `--`, the pane's pid is claude.exe's, and its
 *   folder is spelled as the roster spells it (both measured).
 *
 * `ORCH_HOST_PLATFORM` stands in for the platform, for the suites alone.
 */
export const WINDOWS = (process.env.ORCH_HOST_PLATFORM ?? process.platform) === 'win32';
/**
 * The first `name`.exe on PATH, else the first `name`.cmd, else the first
 * of `extra` that exists, else the bare name. The .exe first (Anthropic's
 * native install); an npm install is only a .cmd, which spawnPlan in
 * host/agent.js runs through cmd.exe (task 348 F7).
 *
 * Searched here, not asked of `where.exe`: where.exe writes in the console's
 * code page (437 on costmo's PC), so a home folder named with a letter
 * outside ASCII came back as another path, read as UTF-8 (ö is 0x94 there),
 * every spawn of Claude Code failed with ENOENT, and every take was refused
 * (desktop-windows, 0.19.11). It searched the PATH it was given, as this
 * does, plus the current folder, which the host never wants.
 */
export function findExe(name, { extra = [], path = process.env.PATH ?? '', exists = existsSync } = {}) {
  const dirs = String(path).split(';').map((d) => d.trim().replace(/^"(.*)"$/, '$1')).filter(Boolean);
  const first = (ext) => { for (const d of dirs) { const p = join(d, name + ext); if (exists(p)) return p; } return null; };
  return first('.exe') ?? first('.cmd') ?? extra.find((p) => exists(p)) ?? name;
}
export const CLAUDE = process.env.ORCH_HOST_CLAUDE ?? (WINDOWS && process.platform === 'win32' ? findExe('claude', { extra: [join(homedir(), '.local', 'bin', 'claude.exe')] }) : 'claude');

/** Long enough for a cold `claude agents --json`, short enough not to stall a poll. */
const LIST_TIMEOUT_MS = Number(process.env.ORCH_ROSTER_TIMEOUT_MS ?? 15_000);
/**
 * Where Claude Code keeps its own files. Overridable so the tests can prove
 * what happens to a message that never lands without writing into the real one.
 */
const CLAUDE_HOME = process.env.ORCH_CLAUDE_HOME ?? join(homedir(), '.claude');

/**
 * The shell a window's command runs in, for the host's sign-in reading
 * (statusCommand in host/auth.js): a window is `exec env … claude …` run by
 * tmux through its `default-shell -c` (launchArgs), so that shell's startup
 * files are part of what a window has. The floor's server says which shell
 * it uses; with no server running, tmux would start one with SHELL, then the
 * account's shell, then /bin/sh (tmux(1), default-shell), and so does this.
 * Null on Windows, where a window is the program with no shell around it.
 */
export function shellFor({ told = '', env = process.env, account = () => userInfo().shell, exists = existsSync } = {}) {
  let own = '';
  try { own = account() || ''; } catch { /* no passwd entry */ }
  for (const s of [told, env.SHELL, own]) if (s && s.startsWith('/') && exists(s)) return s;
  return '/bin/sh';
}
/**
 * The real path of a directory, with symlinks resolved.
 *
 * Everything here matches a repo to a session by comparing directories, and
 * two spellings of the same directory are the normal case, not an edge one: on
 * macOS `/tmp` is a symlink to `/private/tmp`, so a desk found at
 * `/tmp/x` and the Claude Code session that reports itself in
 * `/private/tmp/x` are the same window and must compare equal. They didn't,
 * once, and the symptom was a desk that opened a window fine and then never
 * showed a word of the conversation — the transcript path is derived from this
 * too, so a mismatch quietly pointed at a file that does not exist.
 */
export function canonical(p) {
  const at = resolved(p);
  return underLetter.size && typeof at === 'string' ? underLetter.get(at.toLowerCase()) ?? at : at;
}

/** What the file system says a path is, a drive letter's own meaning included. */
export function resolved(p) {
  if (typeof p !== 'string' || !p) return p;
  try { return realpathSync.native(p); } catch { return p; }
}

/**
 * Folders known by a Windows drive letter that stands for another path (made
 * with subst, or a mapped network drive), by the path behind it. Claude Code
 * files such a folder's binding, and its conversations, under the letter
 * (`T:/repo`), and the system resolves the letter away: the desk came up
 * live, was looked for behind the letter at its first message, read as bound
 * to nothing and was let go unanswered (core-windows, 0.20.7; the same since
 * canonical() was written). Only a folder bound under the letter alone is in
 * here. One bound behind it, or by a file in the folder, works by the path
 * behind and keeps it, and with it the conversations filed there.
 */
const underLetter = new Map();
/** What `dir` is by its letter, `[path behind, path by the letter]`, or null where the letter is a disk's own or it is a junction that leads away. */
export function byLetter(dir, resolve = resolved) {
  const letter = /^([a-z]):[\\/]/i.exec(dir)?.[1]?.toUpperCase();
  if (!letter) return null;
  const at = resolve(dir);
  if (at.slice(0, 2).toUpperCase() === `${letter}:`) return null;
  const top = `${resolve(`${letter}:\\`).replace(/\\+$/, '')}\\`;
  return `${at}\\`.toLowerCase().startsWith(top.toLowerCase()) ? [at, `${letter}:\\${at.slice(top.length)}`] : null;
}
/** Keep the letter for these folders and no others: `dirs` is every desk just found, `behind(path, dir)` whether that desk is bound there too (discover, host/identity.js). */
export function keepLetters(dirs, behind, resolve = resolved) {
  const kept = [];
  for (const dir of dirs) {
    const by = byLetter(dir, resolve);
    if (by && !behind(by[0], dir)) kept.push([by[0].toLowerCase(), by[1]]);
  }
  useLetters(kept);
}
/** The folders known by a letter, for a process or a worker of this host's own, and that one taking them up: a search runs in one, where nothing was found, and looked for the conversations behind the letter. */
export const lettersKept = () => [...underLetter];
export function useLetters(kept) {
  underLetter.clear();
  for (const [at, path] of kept) underLetter.set(at, path);
}
/** This host's roots as the board compares folders with them: by the path behind, and by the letter too while a desk is known by one. */
export function rootsSent(roots, resolve = resolved) {
  return [...new Set(roots.flatMap((r) => [resolve(r), ...(underLetter.size ? byLetter(r, resolve)?.slice(1) ?? [] : [])]))];
}

/* ───────────────────────── which window ───────────────────────── */

/**
 * Where a window is: a folder, or a folder and a seat.
 *
 * For as long as a folder was one desk, the directory was a window's whole
 * identity (paneIn, below), and every function here takes it as its first
 * argument. One agent with several sessions at once (host/seats.js) puts
 * several windows in one folder, each a different desk, and the directory
 * no longer says which. So the first argument is either the folder, as it
 * always was, for the folder's own desk, or `{ cwd, seat }` for a seat,
 * where `seat` is the tag its tmux window carries (`@orch_seat`).
 *
 * The folder's own window is the one with no tag, and that is the rule that
 * keeps every desk that existed before seats exactly as it was: nothing
 * tags a window but open() for a seat, so a host with no seats finds every
 * window as it always did.
 */
export const cwdOf = (where) => (typeof where === 'string' ? where : where?.cwd ?? null);
export const seatOf = (where) => (typeof where === 'string' ? null : where?.seat || null);
/**
 * Every live Claude Code session on this machine, keyed by the directory it
 * was started in. This is the whole of discovery: no `.mcp.json` crawl, no
 * hook reporting a pid, no TTL guessing which windows are still open. A
 * session that has exited is simply not in the list.
 */
export async function roster() {
  let fast = readSessionFiles();
  if (fast && fast.unchecked?.length) {
    await checkStarts(fast.unchecked);
    fast = readSessionFiles();
  }
  if (fast) { delete fast.unchecked; return fast; }
  return rosterViaCli();
}

/**
 * On Windows, a pid in a session file is the file's own process only if that
 * process started when the file says (`procStart`, a FILETIME, written by
 * Claude Code since 2.1.34x). A Claude Code ended by taskkill /F, as the host
 * ends a desk and as the desktop app's quit ends the host's tree, leaves its
 * file (desktop-windows, 0.19.8 C1: 5 of 5 and 3 of 3; a clean stop removes
 * it), and Windows gives pids out again: a later process on that pid read as
 * an editor holding the conversation, and the desk's next message was refused
 * held_by_editor (desktop-windows, 13841).
 *
 * Node has no call for another process's start time, so it is one
 * PowerShell, for every pid not yet checked at once (about 0.9 s, measured by
 * core-windows; Get-Process's StartTime equals procStart). A pid is checked
 * when it is first seen and again once its answer is START_KEEP_MS old (a
 * dead read drops it sooner). The bound is what stands between a match and
 * a desk ended and its pid handed out again between two reads, which no read
 * sees dead (coordinator-2, on 14568): the stale file's procStart is
 * unchanged, so only a new look at the pid tells. A pid not checked yet, a
 * check that failed, and a file with no procStart (an older Claude Code) are
 * read as before: alive is a holder. Within a millisecond counts as the same
 * start, since a FILETIME is past what a JSON number holds exactly.
 * `ORCH_START_LOOKUP` names a module whose `startTimes(pids)` stands in, for
 * the suites, on any platform.
 */
const starts = new Map();
const startKeepMs = () => Number(process.env.ORCH_START_KEEP_MS ?? 30_000);
const startRetryMs = () => Number(process.env.ORCH_START_RETRY_MS ?? 30_000);
let startsFailedAt = 0;
let startsWarned = false;
let startsLookup = null;
async function lookupStarts(pids) {
  startLookups++;
  if (process.env.ORCH_START_LOOKUP) {
    startsLookup ??= import(pathToFileURL(process.env.ORCH_START_LOOKUP).href).then((m) => m.startTimes);
    return (await startsLookup)(pids);
  }
  const script = `Get-Process -Id ${pids.join(',')} -ErrorAction SilentlyContinue | ForEach-Object { "$($_.Id) $($_.StartTime.ToFileTimeUtc())" }`;
  const { stdout } = await bounded('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { timeout: 8000, windowsHide: true });
  const out = new Map();
  for (const line of String(stdout).split(/\r?\n/)) {
    const m = /^(\d+) (\d+)$/.exec(line.trim());
    if (m) out.set(Number(m[1]), Number(m[2]));
  }
  return out;
}
const checksStarts = () => process.platform === 'win32' || !!process.env.ORCH_START_LOOKUP;
let checking = null;
async function checkStarts(pids) {
  if (checking) return checking;
  if (Date.now() - startsFailedAt < startRetryMs()) return;
  checking = (async () => {
    try {
      const got = await lookupStarts(pids);
      const at = Date.now();
      for (const pid of pids) starts.set(pid, { ft: got.get(pid) ?? null, at });
    } catch (err) {
      startsFailedAt = Date.now();
      // Once a run. The retry every 30 s stays, but a PowerShell that kept
      // failing wrote this line twice a minute for as long as the host ran
      // (0.19.9 Q1).
      if (startsWarned) return;
      startsWarned = true;
      warn(`the start times of Claude Code's processes could not be read (${err.message}); a session file is believed while its pid is alive`);
    } finally { checking = null; }
  })();
  return checking;
}
/** For the suites: how often the start times were looked up. */
export let startLookups = 0;
export function forgetStarts() { starts.clear(); startsFailedAt = 0; startsWarned = false; startLookups = 0; }

/** Signal 0 is the portable "are you there". EPERM means yes, just not ours. */
function alive(pid) {
  if (!pid) return false;
  try { process.kill(pid, 0); return true; } catch (err) { return err?.code === 'EPERM'; }
}
/**
 * The roster, read from the files Claude Code writes about itself.
 *
 * Every running session drops `~/.claude/sessions/<pid>.json` describing itself
 * — pid, session id, cwd, kind — and removes it on the way out. This is the
 * same information `claude agents --json` prints, from the same place, and it
 * is the difference between a host that answers in a millisecond and one that
 * does not work at all: that command takes **thirteen seconds** on this machine,
 * because it boots the whole CLI to do it. A watch loop that runs every second
 * cannot call it, and the readiness check got three tries inside a 45-second
 * budget before giving up on a window that was already running.
 *
 * A file can outlive its process if a session was killed, so the pid is checked
 * rather than trusted. Returns null — not an empty roster — when the directory
 * isn't there at all, so the caller can fall back rather than conclude that
 * nothing is running.
 */
/**
 * Which of these sessions are another host's desk processes (0.19.9, G1): a
 * Claude Code started with a binding file of its own (`--mcp-config
 * …/seats/<name>.<hash>.mcp.json`, seats.js) speaks as the desk in that file,
 * on the board that file names, never as the folder's own desk. A guest's
 * second session of its own board's agent is one: the guest's host runs it in
 * the folder the own board's host has a desk on, and read as anybody else's
 * process the folder's desk went "held elsewhere" and followed its
 * conversation. `ours`: the pids this host runs, not asked about. Only a
 * `sdk-cli` session is asked: a terminal or an editor is not one. A command
 * line that cannot be read is asked again, and counts as anybody's meanwhile.
 */
const SEAT_ARG = /--mcp-config[= ].*[\\/]seats[\\/][^\\/]+\.[0-9a-f]{8}\.mcp\.json/;
const seatKnown = new Map();
export async function othersSeats(sessions, ours = new Set()) {
  const found = new Set();
  const live = new Set();
  for (const s of sessions) {
    if (s.entrypoint !== 'sdk-cli' || ours.has(s.pid)) continue;
    const k = `${s.pid} ${s.startedAt ?? ''}`;
    live.add(k);
    if (!seatKnown.has(k)) {
      const cmd = await commandLineOf(s.pid);
      if (cmd) seatKnown.set(k, SEAT_ARG.test(cmd));
    }
    if (seatKnown.get(k)) found.add(s.pid);
  }
  for (const k of seatKnown.keys()) if (!live.has(k)) seatKnown.delete(k);
  return found;
}

function readSessionFiles() {
  const dir = join(CLAUDE_HOME, 'sessions');
  let names;
  try { names = readdirSync(dir); } catch { return null; }
  const sessions = [];
  const unchecked = [];
  for (const name of names) {
    if (!/^\d+\.json$/.test(name)) continue;
    let d;
    try { d = JSON.parse(readFileSync(join(dir, name), 'utf8')); } catch { continue; }
    if (typeof d?.cwd !== 'string' || typeof d?.sessionId !== 'string') continue;
    const pid = Number(d.pid) || null;
    if (!alive(pid)) { starts.delete(pid); continue; }
    // Another process on a pid the file's own had (roster, above).
    const born = Number(d.procStart);
    if (checksStarts() && Number.isFinite(born) && born > 0) {
      const k = starts.get(pid);
      if (!k || Date.now() - k.at > startKeepMs()) unchecked.push(pid);
      if (k && k.ft !== null && Math.abs(k.ft - born) > 10_000) continue;
    }
    sessions.push({
      pid,
      cwd: canonical(d.cwd),
      sessionId: d.sessionId,
      // The file says `bg` where `claude agents --json` says `background` for
      // the same process (2.1.258) — one word here, the CLI's, so a reader of
      // either sees the same roster. The first cut compared against the CLI's
      // word and let the daemon's session through as an editor tab.
      kind: d.kind === 'bg' ? 'background' : typeof d.kind === 'string' ? d.kind : 'interactive',
      // How this session was started — 'claude-vscode' for the VS Code
      // extension, and so on. It is the difference between a window that can be
      // typed into and one that has to be reached another way, which is not a
      // detail: it decides whether a message can be delivered at all.
      entrypoint: typeof d.entrypoint === 'string' ? d.entrypoint : null,
      name: typeof d.name === 'string' ? d.name : null,
      // Claude Code's handle for a background session — what `claude stop`
      // and `claude attach` take. `name` is a label and may be words.
      job: typeof d.jobId === 'string' ? d.jobId : null,
      startedAt: Number(d.startedAt) || null,
      // The tmux pane an interactive Claude Code runs in (`orch:@12.%12`) and
      // whether it is in a turn (`busy` / `idle`), as 2.1.330 writes them:
      // how an earlier host's window is known, and when it may be ended
      // (endLegacyWindows).
      tmux: typeof d.tmux === 'string' ? d.tmux : null,
      status: typeof d.status === 'string' ? d.status : null,
    });
  }
  return { ok: true, sessions, unchecked };
}

/** The documented way to ask, kept as a fallback. Correct, and very slow. */
async function rosterViaCli() {
  let out;
  try {
    ({ stdout: out } = await run(...claudeCommand(CLAUDE, ['agents', '--json'], { timeout: LIST_TIMEOUT_MS, encoding: 'utf8' })));
  } catch (err) {
    if (err?.code === 'ENOENT') return { ok: false, error: 'the claude CLI is not on PATH', sessions: [] };
    return { ok: false, error: (err?.stderr || err?.message || String(err)).trim(), sessions: [] };
  }
  let rows;
  try {
    rows = JSON.parse(out);
  } catch {
    return { ok: false, error: 'claude agents --json did not return JSON', sessions: [] };
  }
  if (!Array.isArray(rows)) return { ok: false, error: 'unexpected roster shape', sessions: [] };
  return {
    ok: true,
    sessions: rows
      .filter((r) => r && typeof r.cwd === 'string' && typeof r.sessionId === 'string')
      // A process that is gone holds nothing, whatever the list says. The
      // CLI should never print one, and the session-file reader above checks
      // the same way; a stand-in that cannot unwrite its own entry can, and
      // read as an editor it refused every reopen after the first.
      .filter((r) => alive(Number(r.pid)))
      .map((r) => ({
        pid: Number(r.pid) || null,
        cwd: canonical(r.cwd),
        sessionId: r.sessionId,
        kind: typeof r.kind === 'string' ? r.kind : 'interactive',
        name: typeof r.name === 'string' ? r.name : null,
        startedAt: Number(r.startedAt) || null,
      })),
  };
}

/**
 * The desk processes a host has running, kept on disk so the next run of the
 * same host knows any that a crash left behind (task 340, desktop-dev,
 * measured on 2.1.330). A host stopped properly ends its desks (stop() in
 * host/agent.js). A host that dies outright (a kill, a crash that takes the
 * process, the app's utility process going with the app) closes their input
 * and nothing else, and a Claude Code whose input closes finishes the turn it
 * is in first: a desk in a 41 s tool call ran on 38 s with nobody listening.
 * A host started meanwhile then found its conversation held by a process it
 * did not know and refused it ("held elsewhere"), so the operator was handed
 * a remedy for the host's own leftover. Task 340 ended it first; 0.19.7
 * takes it up as the desk's own and lets it finish (leftoverDesks), and
 * the file also keeps how far each conversation had reached the board.
 *
 * One file per host id, beside host.json: two hosts on one machine (the
 * app's and one started by hand) never end each other's desks.
 *
 * And per config file, when that is not host.json (0.19.12). The app gives
 * each joined board's host a config file of its own (guest-hosts/<board>.json)
 * but one id per operator, so a computer joined to two boards of one operator
 * had two hosts on one record: the second to start read the first one's
 * running desks as an earlier run's, had no desk for them, and ended them
 * about a minute after every app start (the PC, three starts, on 0.19.10 and
 * 0.19.11), and each wrote the file with its own rows only. Named as
 * handedFileFor names a host's handoffs. host.json keeps the name it had, so
 * the app's own host and an installed one read what they wrote before.
 */
export function deskPidsFile(hostId, configFile = process.env.ORCH_HOST_CONFIG ?? join(homedir(), '.orchestratinator', 'host.json')) {
  const safe = String(hostId ?? 'host').replace(/[^A-Za-z0-9._-]/g, '_');
  // Beside host.json, as the seats and the uploads are: ~/.orchestratinator
  // for a launchd host, the app's profile for the app's.
  const dir = process.env.ORCH_DESK_PIDS_DIR ?? dirname(configFile);
  const name = basename(configFile).replace(/\.json$/i, '').replace(/[^A-Za-z0-9._-]/g, '_');
  return join(dir, name === 'host' ? `desk-pids-${safe}.json` : `desk-pids-${safe}.${name}.json`);
}

/**
 * The record a host with a config file of its own shared with every other
 * host of its id until 0.19.12, or null when its record is the one it always
 * had. Read once, at the first start that has no record of its own (main()),
 * so a host killed across the update still finds what it left.
 */
export function sharedDeskPidsFile(hostId, configFile) {
  const own = deskPidsFile(hostId, configFile);
  const was = deskPidsFile(hostId, join(dirname(own), 'host.json'));
  return was === own ? null : was;
}

/** Write the running desks' pids (best effort: a host that cannot write it runs as before). */
export function noteDeskPids(file, rows) {
  try {
    mkdirSync(dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}`;
    writeFileSync(tmp, `${JSON.stringify(rows)}\n`);
    renameSync(tmp, file);
    return true;
  } catch { return false; }
}

/**
 * A desk's own command line (agentArgs): `-p` and the space form of
 * --permission-prompt-tool. The VS Code extension's Claude Code also speaks
 * stream-JSON both ways, but with `--permission-prompt-tool=stdio` and no
 * `-p` (read off a running one, 2.1.329), so it never matches. A line
 * that could not be read is null, neither.
 */
function deskLine(cmd) {
  if (!cmd) return null;
  return cmd.split(/\s+/).includes('-p') && cmd.includes('--input-format stream-json') && cmd.includes('--permission-prompt-tool stdio');
}

/**
 * Windows: whether `pid` started `top`, through up to four processes
 * between (cmd.exe, a wrapper, Git Bash's exec, which keeps its own process),
 * each started no earlier than the one above it, so a parent id Windows has
 * given out again does not count. One CIM read of every process. A read
 * that fails is no: the desk is left running rather than a guess ended.
 */
async function startedBelow(pid, top) {
  const script = "Get-CimInstance Win32_Process | ForEach-Object { '{0} {1} {2}' -f $_.ProcessId, $_.ParentProcessId, $_.CreationDate.ToFileTimeUtc() }";
  const rows = new Map();
  try {
    const { stdout } = await bounded('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { timeout: 15_000, windowsHide: true });
    for (const line of String(stdout).split(/\r?\n/)) {
      const m = /^(\d+) (\d+) (\d+)$/.exec(line.trim());
      if (m) rows.set(Number(m[1]), { parent: Number(m[2]), born: Number(m[3]) });
    }
  } catch { return false; }
  let at = top;
  for (let hop = 0; hop < 5; hop++) {
    const me = rows.get(at), up = rows.get(me?.parent);
    if (!me || !up || up.born > me.born) return false;
    if (me.parent === pid) return true;
    at = me.parent;
  }
  return false;
}

// Windows has no `ps`; PowerShell's CIM row has the same line.
// A program that could not be run or did not answer in time (PowerShell
// blocked, a load that holds it past its limit) is not run again for 30 s,
// doubling to 10 min, and the line reads unknown meanwhile: othersSeats asks
// again at every watch tick for a line it could not read, so a PowerShell
// that failed was started for each such session every tick (QA, 0.19.9's
// review, Low 4). Off Windows an exit status is an answer (`ps -p` of a pid
// that has gone); on Windows a gone pid's CIM query exits 0 with an empty
// line, so any exit there but 0 is a failure (CIM broken, a policy). A
// leftover's own read passes `fresh` and is never held back: it is rare,
// and its answer decides what is ended (core-pi, on 390d6c45).
let lineFailedAt = 0, lineWaitMs = 0;
export let lineLookups = 0;
export function forgetLines() { lineFailedAt = 0; lineWaitMs = 0; lineLookups = 0; }
async function commandLineOf(pid, { fresh = false } = {}) {
  if (!fresh && lineWaitMs && Date.now() - lineFailedAt < lineWaitMs) return null;
  lineLookups++;
  try {
    const r = await (process.platform === 'win32'
      ? bounded('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `(Get-CimInstance Win32_Process -Filter 'ProcessId=${Number(pid)}').CommandLine`], { timeout: 10_000, windowsHide: true })
      : bounded('ps', ['-o', 'command=', '-p', String(pid)], { timeout: 5000 }));
    lineWaitMs = 0;
    return String(r.stdout).trim();
  } catch (err) {
    if (typeof err?.code === 'number' && process.platform !== 'win32') { lineWaitMs = 0; return null; }
    lineFailedAt = Date.now();
    lineWaitMs = Math.min(lineWaitMs ? lineWaitMs * 2 : 30_000, 600_000);
    return null;
  }
}

/**
 * The desk processes an earlier run of this host left running, and how far
 * that run had read each desk's conversation (0.19.7, item 6). Ended at once
 * until 0.19.7 (task 340), and that was the loss: a host killed during a
 * long turn (an update's quit, a crash, a force quit) left its Claude Code
 * to finish the turn with its input closed, and the next run ended it in
 * the middle, so the turn's answer was never written and a message queued
 * behind it was never taken; its "queued" note stood for good (desktop-dev
 * on 0.19.6, then core on a real 2.1.348 through this host). Now the next
 * run lets it finish (Host.adoptLeftover). Measured on 2.1.348 with its
 * parent killed: it finishes the turn and every message it had queued,
 * writes them to the transcript, and leaves; a permission it asks for with
 * nobody to answer fails at once and the turn goes on without the tool, so
 * it never waits for ever.
 *
 * A pid counts only while it is still a desk's Claude Code: on a Mac or
 * Linux `ps` shows the desk's own command line (a pid the system has since
 * given to something else, or the VS Code extension's Claude Code, which
 * speaks stream-JSON too, is left alone); on Windows, which has no `ps`,
 * Claude Code's own roster lists that pid in that folder. `read` is where
 * the earlier run had read each desk's conversation to (Host.noteRead), so
 * what was written while no host was running reaches the floor too.
 */
export async function leftoverDesks(file) {
  let rows = [];
  try { rows = JSON.parse(readFileSync(file, 'utf8')); } catch { return { live: [], read: [] }; }
  if (!Array.isArray(rows)) rows = [];
  const live = [];
  const listed = process.platform === 'win32' ? new Map(((await roster()).sessions ?? []).map((s) => [s.pid, s])) : null;
  for (const r of rows) {
    const pid = Number(r?.pid);
    if (!Number.isInteger(pid) || pid <= 1 || pid === process.pid || !alive(pid)) continue;
    let own = pid;
    if (listed) {
      if (!r.cwd) continue;
      // Only a desk's Claude Code: a terminal's or an editor's is another
      // entrypoint, and one the uninstall ended was a person's own
      // (QA, 0.19.9's review, Q1 of 0.19.10).
      const desk = (x) => x && x.entrypoint === 'sdk-cli' && canonical(x.cwd) === canonical(r.cwd);
      let s = listed.get(pid);
      if (s && (!desk(s) || deskLine(await commandLineOf(s.pid, { fresh: true })) === false)) continue;
      // The roster's pid is Claude Code's own; the one kept may be the
      // cmd.exe a `.cmd` install is started through (spawnPlan), or a
      // wrapper's. Then the conversation in that folder names it, but only
      // when its process descends from the kept one: a kept pid Windows has
      // given to another program, beside a `claude --resume` of the same
      // conversation in a terminal there, was that terminal ended.
      if (!s) {
        const x = [...listed.values()].find((y) => r.session && y.sessionId === r.session && desk(y));
        if (!x || !(await startedBelow(pid, x.pid))) continue;
        s = x;
      }
      own = s.pid;
    } else if (!deskLine(await commandLineOf(pid, { fresh: true }))) continue;
    // `spawned`: the process the earlier run started, whose pid names the
    // desk's job (host/deskjob.js); Claude Code's own when it was started as
    // itself, cmd.exe's or a wrapper's when not (desktop-windows, D7c: a job
    // looked for by Claude Code's pid was not found, and nothing ended).
    live.push({ pid: own, spawned: pid, cwd: r.cwd ?? null, session: r.session ?? null, channel: r.channel ?? null, agent: r.agent ?? null });
  }
  // The offset belongs to `read`, the conversation it was read in
  // (Host.notePids writes both), not to `session`, the desk's conversation
  // now: after a Start new or a move those differ, and keyed by `session`
  // the new conversation was followed from the old one's offset and its
  // start went missing on the floor (QA, core #101's review; 0.19.8 C4).
  const read = rows
    .filter((r) => typeof r?.channel === 'string' && typeof r?.agent === 'string' && typeof r?.read === 'string' && Number.isInteger(r?.offset) && r.offset >= 0)
    .map((r) => ({ channel: r.channel, agent: r.agent, session: r.read, offset: r.offset, ...(r.subs && typeof r.subs === 'object' ? { subs: r.subs } : {}) }));
  return { live, read };
}

/**
 * When a process started, as `ps` words it (`lstart`, a second coarse and
 * the same words however long after it is asked), or null: no `ps` on
 * Windows, a pid that is gone. Asked in one locale and one time zone, so
 * two runs of a host read the same words: `lstart` is local time, and a
 * laptop that crossed a zone between a crash and the next start no longer
 * knew its own leftover. A record from before 0.20.5 has local words; where
 * they differ nothing is ended, as for any that does not match.
 */
export async function startWords(pid) {
  if (process.platform === 'win32' || !Number.isInteger(pid) || pid <= 1) return null;
  const said = await bounded('ps', ['-o', 'lstart=', '-p', String(pid)], { timeout: 5000, windowsHide: true, env: { ...process.env, LC_ALL: 'C', LANG: 'C', TZ: 'UTC' } }).then((r) => String(r.stdout).trim(), () => '');
  return said || null;
}

/**
 * The kept copies of add-ons' connectors an earlier run of this host left
 * running (OR-5, 0.20.3): rows of the same record as its desks, `{ pid,
 * addon, started }` (Host.notePids).
 *
 * A desk's Claude Code ends by itself when a killed host's pipes close,
 * and one in a turn is let finish. A kept copy has no turn, and one that
 * goes on though its input has closed would run for good with nobody to
 * end it: a host killed outright never ran its stop. So the next run ends
 * it, at once.
 *
 * By its pid and when it started, both, and by nothing of its command
 * line: a pid the system has since given to another program started at
 * another time, and is left alone. Where no start time was kept (Windows,
 * which has no `ps`; there a child goes with the job its host was in)
 * nothing is ended.
 */
export async function leftoverKept(file) {
  let rows = [];
  try { rows = JSON.parse(readFileSync(file, 'utf8')); } catch { return []; }
  const out = [];
  for (const r of Array.isArray(rows) ? rows : []) {
    const pid = Number(r?.pid);
    if (typeof r?.addon !== 'string' || typeof r?.started !== 'string' || !r.started || !Number.isInteger(pid) || pid <= 1 || pid === process.pid || !alive(pid)) continue;
    if (await startWords(pid) !== r.started) continue;
    out.push({ pid, addon: r.addon });
  }
  return out;
}

/** End one leftover: SIGTERM ends Claude Code at once, tool and all (0.5 s, measured); SIGKILL after `graceMs`. */
// `job` is the pid the earlier run spawned (leftoverDesks' `spawned`), still
// passed by the desktop's uninstall; no run puts a desk in a job since
// 0.19.9's review, so nothing is asked of host/deskjob.js for it. Asking
// started a hidden PowerShell and compiled its C# on every leftover ended
// and every uninstall, to be told 'none' (0.19.10 Q5).
export async function endLeftover(pid, { graceMs = 5000, job = pid } = {}) {
  // On Windows the whole tree, as a desk's own is ended (Agent.kill): a
  // signal there is TerminateProcess of the one pid, and leaves its tool running.
  if (process.platform === 'win32') {
    if (!alive(pid)) return false;
    await bounded('taskkill', ['/PID', String(pid), '/T', '/F'], { timeout: 10_000, windowsHide: true }).catch(() => null);
    return true;
  }
  try { process.kill(pid, 'SIGTERM'); } catch { return false; }
  const end = Date.now() + graceMs;
  while (alive(pid) && Date.now() < end) await sleep(100);
  if (alive(pid)) { try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ } }
  return true;
}

/** Whether a pid is still running (signal 0). */
export const isAlive = (pid) => alive(pid);

/**
 * The windows an earlier build of the host ran desks in, ended so their
 * conversations can come to the floor (0.15.0's upgrade, measured
 * 2026-11-22 in task 341 C1). Up to 0.14.x each desk's Claude Code ran in a
 * window of the host's tmux session `orch` (psmux on Windows), and those
 * windows outlive the host that made them. After the upgrade the new host
 * found each desk's conversation held by that window's process, so every
 * desk read "held by an editor", and Open on the floor said "Quit it there
 * first" about a window in a detached session nobody could see or knew of.
 *
 * So the new host ends them at its start, as it ends a background session
 * on a click (releaseBackground): the host made them, nobody is at them, and
 * the conversation is on disk and resumes on the floor. Only a window of
 * that session whose folder is one of this host's desks' (a seat's included:
 * it shares its desk's folder) is touched; a pane in any other folder, and
 * every other session and socket, is left alone. A machine with no tmux, or
 * no such session, is a no-op. `ORCH_TMUX` and `ORCH_TMUX_SESSION`, which
 * 0.14.x read, still name the binary and the session.
 */
const LEGACY_SEP = '|';   // 0.14.x's own: a tab comes back as `_` with no locale (launchd)
function legacyTmux() {
  if (process.env.ORCH_TMUX) return process.env.ORCH_TMUX;
  if (!WINDOWS) return 'tmux';
  const links = join(process.env.LOCALAPPDATA ?? join(homedir(), 'AppData', 'Local'), 'Microsoft', 'WinGet', 'Links');
  return process.platform === 'win32' ? findExe('tmux', { extra: [join(links, 'tmux.exe')] }) : 'tmux';
}
const tmuxRun = (bin, args) => bounded(bin, args, { timeout: 5000, windowsHide: true, env: { ...process.env, LC_ALL: process.env.LC_ALL ?? 'en_US.UTF-8' } })
  .then((r) => String(r.stdout), () => null);

const legacySessionName = () => (process.env.ORCH_TMUX_SESSION ?? 'orch').replace(/[^A-Za-z0-9._-]/g, '-') || 'orch';
/** A roster entry that is an earlier host's window: its pane is in the host's session. */
export const isLegacyWindow = (s) => typeof s?.tmux === 'string' && s.tmux.startsWith(`${legacySessionName()}:`);

/** End one such window: its tmux window if there is one, its process either way. */
export async function endLegacyWindow({ pid, window = null }, { graceMs = 5000 } = {}) {
  const bin = legacyTmux();
  const win = window ?? null;
  if (win) await tmuxRun(bin, ['kill-window', '-t', win]);
  if (Number.isInteger(pid) && pid > 1) {
    const end = Date.now() + graceMs;
    while (alive(pid) && Date.now() < end) await sleep(100);
    if (alive(pid)) { try { process.kill(pid, 'SIGTERM'); } catch { /* gone */ } }
    const hard = Date.now() + graceMs;
    while (alive(pid) && Date.now() < hard) await sleep(100);
    if (alive(pid)) { try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ } }
  }
  return { ok: !alive(pid) };
}
const windowOf = (tmux) => /:(@\d+)/.exec(tmux ?? '')?.[1] ?? null;

/**
 * Every earlier-host window in one of these folders: from the roster (its
 * `tmux` field names the session) and from tmux itself (a pane of the
 * session, for a build whose roster writes no `tmux`). An idle one is ended;
 * a busy one (the roster's `status`) is left to finish its turn and returned
 * as waiting, to be looked at again, because ending it would cut off work in
 * flight. An agent of the operator's own may be mid-turn in one at the
 * moment the new host starts (the desktop app's update, run while its agents
 * work, is exactly that).
 */
export async function endLegacyWindows(deskDirs, opts = {}) {
  const session = legacySessionName();
  const mine = new Set(deskDirs.map((d) => canonical(d)));
  const roster = readSessionFiles()?.sessions ?? [];
  const out = await tmuxRun(legacyTmux(), ['list-panes', '-s', '-t', `=${session}`, '-F', ['#{window_id}', '#{window_name}', '#{pane_pid}', '#{pane_current_path}'].join(LEGACY_SEP)]);
  const panes = new Map();
  for (const line of (out ?? '').split(/\r?\n/).filter(Boolean)) {
    const [win, name, pidText, ...rest] = line.split(LEGACY_SEP);
    if (Number(pidText)) panes.set(Number(pidText), { window: win, name, cwd: canonical(rest.join(LEGACY_SEP)) });
  }
  const found = new Map();
  for (const r of roster) {
    if (r.kind !== 'interactive' || !mine.has(r.cwd)) continue;
    if (!isLegacyWindow(r) && !panes.has(r.pid)) continue;
    found.set(r.pid, { pid: r.pid, cwd: r.cwd, session: r.sessionId, status: r.status, window: windowOf(r.tmux) ?? panes.get(r.pid)?.window ?? null, name: panes.get(r.pid)?.name ?? r.name ?? null });
  }
  for (const [pid, p] of panes) {
    // A pane whose process has gone (0.14.x set remain-on-exit) holds nothing.
    if (!found.has(pid) && mine.has(p.cwd) && alive(pid)) found.set(pid, { pid, cwd: p.cwd, session: null, status: null, window: p.window, name: p.name });
  }
  const ended = [];
  const waiting = [];
  for (const w of found.values()) {
    if (w.status === 'busy') { waiting.push(w); continue; }
    await endLegacyWindow(w, opts);
    ended.push(w);
  }
  return { ended, waiting };
}

/**
 * Claude Codes resuming a conversation that Claude Code's roster does not
 * list yet: session id → pid, from the process table. (task 348 F6,
 * pc-developer, measured on Windows; the premise read on macOS by QA.) A
 * terminal opened by "Open in Claude" on a folder taken under 0.15 stops at
 * Claude Code's trust question, because the desk's own Claude Code (`-p`)
 * never asked it, and until it is answered that Claude Code writes no roster
 * entry. The floor then read the desk as held by nobody, took the next
 * message and started a second process on the conversation. The process
 * table has the terminal's `claude --resume <id>` from its first moment.
 * A desk's own command line (`-p`, `--print`) is never one of these.
 */
/**
 * One process's command line, read as a Claude Code resuming a conversation:
 * its session id, or null. Pure, for the suites. Claude Code is \`claude\`,
 * \`claude.exe\`, or an npm install's \`node …/claude-code/cli.js\` (what a
 * \`claude.cmd\` runs on Windows: pc-developer, task 348); never one started
 * with \`-p\` or \`--print\`, which is a desk's own.
 */
export function resumingIdOf(cmd) {
  if (typeof cmd !== 'string') return null;
  const argv = cmd.trim().split(/\s+/).map((a) => a.replace(/^"|"$/g, ''));
  const isClaude = argv.some((a) => /(^|[\\/])claude(\.exe)?$/i.test(a) || /claude-code[\\/]cli\.m?js$/i.test(a));
  if (!isClaude || argv.includes('-p') || argv.includes('--print')) return null;
  for (let i = 0; i < argv.length; i++) {
    const m = /^--resume=(.+)$/.exec(argv[i]);
    const id = m ? m[1] : argv[i] === '--resume' ? argv[i + 1] : null;
    if (id && /^[0-9a-f-]{8,}$/i.test(id)) return id;
  }
  return null;
}

export async function resumingProcesses() {
  const out = new Map();
  const take = (pid, cmd) => {
    if (!pid) return;
    const id = resumingIdOf(cmd);
    if (id) out.set(id, pid);
  };
  if (process.platform === 'win32') {
    const ps = await bounded('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', "Get-CimInstance Win32_Process -Filter \"Name='claude.exe' OR Name='node.exe'\" | Select-Object ProcessId,CommandLine | ConvertTo-Json -Compress"], { timeout: 8000, windowsHide: true })
      .then((r) => String(r.stdout), () => null);
    let rows = [];
    try { rows = JSON.parse(ps || '[]'); } catch { rows = []; }
    for (const r of Array.isArray(rows) ? rows : [rows]) take(Number(r?.ProcessId), r?.CommandLine);
    return out;
  }
  const ps = await bounded('ps', ['-Ao', 'pid=,command='], { timeout: 5000, maxBuffer: 16 * 1024 * 1024 })
    .then((r) => String(r.stdout), () => '');
  for (const line of ps.split('\n')) {
    const m = /^\s*(\d+)\s+(.*)$/.exec(line);
    if (m) take(Number(m[1]), m[2]);
  }
  return out;
}

/** When a process started, in ms, from how long `ps` says it has run; null when it cannot say. */
export async function startedAt(pid) {
  if (!pid) return null;
  const r = await bounded('ps', ['-o', 'etime=', '-p', String(pid)], { timeout: 5000 }).then((x) => String(x.stdout).trim(), () => null);
  const m = /^(?:(\d+)-)?(?:(\d+):)?(\d+):(\d+)$/.exec(r ?? '');
  if (!m) return null;
  const secs = (Number(m[1] ?? 0) * 86400) + (Number(m[2] ?? 0) * 3600) + (Number(m[3]) * 60) + Number(m[4]);
  return Date.now() - (secs * 1000);
}

/**
 * The conversation a window with no record is on: the one in its folder
 * somebody last spoke in, when that was after the window started. Anything
 * older is not this window's, and a folder just taken starts a new
 * conversation rather than whichever old one is in it (resumable). Null
 * when nothing was said in it: a new conversation loses nothing.
 */
export async function spokenSince(where, sinceMs) {
  if (seatOf(where) || !sinceMs) return null;
  const newest = await newestConversation(canonical(cwdOf(where)));
  if (!newest) return null;
  const at = Date.parse(newest.at);
  // A second of grace: a turn's stamp is the window's clock at the write,
  // and the start is `ps`, which counts whole seconds.
  return Number.isFinite(at) && at >= sinceMs - 1000 ? newest.id : null;
}

/** The variable a seat's window carries: the path of its binding file. */
export const SEAT_ENV = 'ORCH_DESK_CONFIG';

/**
 * A slash command as the composer takes one: a single line, `/name` and
 * whatever follows. Anything with a newline in it is a message, whatever its
 * first character — the window's own rule, and the reason a pasted block that
 * happens to start with "/" is never mistaken for a command.
 */
export function commandOf(text) {
  const t = String(text ?? '').trim();
  if (!t || t.includes('\n')) return null;
  const m = /^\/([A-Za-z][\w:-]*)(?:\s+(.*))?$/.exec(t);
  return m ? { name: m[1].toLowerCase(), args: (m[2] ?? '').trim() } : null;
}

const SGR = /\x1b\[[0-9;]*m/g;
/**
 * Hand a message to Claude Code in the editor, through the URL the extension
 * publishes for exactly this.
 *
 * `vscode://anthropic.claude-code/open?session=…&prompt=…` opens a conversation
 * in VS Code with the text already in the input box. It is a supported entry
 * point declared by the extension, not a way around one — the same link a page
 * or a menu item would use.
 *
 * Two things it will not do, both load-bearing:
 *   - it does not press Enter, so the person sends their own message;
 *   - it refuses a session that is already open ("Session is already open") and
 *     drops the prompt, so the caller must know that case and say so rather
 *     than hand over a message that goes nowhere.
 */
export async function openInEditor({ sessionId = null, text = null, cwd = null } = {}) {
  // Both parts are optional: with a prompt this hands over a message, without
  // one it just brings the conversation up in the editor.
  if (!sessionId && !(typeof text === "string" && text.trim())) {
    return { ok: false, error: 'nothing to open' };
  }
  const q = new URLSearchParams();
  if (sessionId) q.set('session', sessionId);
  if (typeof text === 'string' && text.trim()) q.set('prompt', text);
  const url = `vscode://anthropic.claude-code/open?${q}`;
  // ORCH_EDITOR_OPEN names a program run with the URL in place of `open -a`:
  // test:host's seam, so a handback in the suite puts nothing on the
  // operator's screen. Nothing installed sets it.
  const opener = process.env.ORCH_EDITOR_OPEN;
  if (!opener && LINUX) return openUrlLinux(url, cwd);
  if (!opener && WINDOWS) return openUrlWindows(url, cwd);
  try {
    if (opener) await run(opener, [url], { timeout: 10_000 });
    else {
      const open = (what) => run('open', ['-a', 'Visual Studio Code', what], { timeout: 10_000 });
      if (cwd) { await open(cwd); await sleep(FOLDER_FIRST_MS); }
      await open(url);
    }
    return { ok: true, url };
  } catch (err) {
    return { ok: false, error: (err?.stderr || err?.message || String(err)).trim() };
  }
}

/**
 * Linux has no `open -a`: a `vscode://` link is the desktop's to route, and
 * VS Code's own .desktop file registers the scheme (x-scheme-handler/vscode).
 * `xdg-open` first, which is how any Linux app opens a link; then VS Code's
 * own `code --open-url`, for a desktop whose handler table lost the scheme.
 * Started detached and not awaited past its start: xdg-open can stay up as
 * long as the app it launched (gio on some desktops), and the host's line is
 * the one that delivers messages.
 */
async function openUrlLinux(url, cwd) {
  const tried = [];
  // The folder by VS Code's own `code`: xdg-open on a folder is the file
  // manager. With no `code` on PATH the link goes alone, as it did.
  const code = cwd ? onPath('code') : null;
  if (code) {
    try { await startSettled(code, [cwd]); await sleep(FOLDER_FIRST_MS); } catch (err) {
      return { ok: false, error: `VS Code did not open ${cwd}: ${err?.message ?? err}` };
    }
  }
  for (const [cmd, args] of [['xdg-open', [url]], ['code', ['--open-url', url]]]) {
    const exe = onPath(cmd);
    if (!exe) continue;
    try {
      await startSettled(exe, args);
      return { ok: true, url };
    } catch (err) { tried.push(`${cmd}: ${err?.message ?? err}`); }
  }
  // Measured on Ubuntu 26.04 with no VS Code: xdg-open (gio) exits 4 at once
  // with "The specified location is not supported". Said as what it means.
  return { ok: false, error: `VS Code did not open: nothing on this machine opens VS Code's links, so VS Code (with the Claude Code extension) is not installed here${tried.length ? ` (${tried.join('; ')})` : ''}.` };
}

// On a Mac and on Linux the desk's folder is opened first, then, this long
// after, the link (costmo, 2026-12-12, "Fix it in 0.18.6"; Windows does the
// same in openUrlWindows). VS Code hands a link to its front window, and on
// another folder the extension starts a blank chat there, with the desk
// already ended: it had always done so, and the operator's way round it was
// to bring the right window to the front himself. Measured on real VS Code
// 1.149 and extension 2.1.346 on a Mac: a folder's new window was in front
// 0.9 s after `open`, and the link reached it at waits of 0.3, 1 and 3 s;
// with no wait it went to the old front window. A window already on the
// folder is the one used, whichever is in front; a window duplicated from it,
// or a workspace file holding it, is not, and "Your fix is preferable to the
// manual workaround" was his answer to that. `open` returns at once, so the
// wait is a fixed one, and the host's other work waits behind it.
const FOLDER_FIRST_MS = Number(process.env.ORCH_OPEN_SETTLE_MS ?? 3000);

/**
 * Windows has no `open -a`. What opens a `vscode://` link there is the
 * command VS Code registers for its scheme (HKCR\vscode\shell\open\command:
 * `"…\Code.exe" --open-url -- "%1"`, the Insiders build's own exe where that
 * is the one installed), so the host reads it and runs it itself. Measured on
 * Windows 11, VS Code 1.150.0, extension 2.1.346 (core-windows, 2026-12-12):
 *   - Never through cmd.exe: the link carries `&` (session and prompt).
 *   - Never with windowsHide. Every other spawn in host/ carries it, but
 *     here the SW_HIDE travels through to Code.exe's own first window, and
 *     VS Code came up running with an invisible window and nothing on the
 *     taskbar. Code.exe is a GUI program and opens no console, as wt.exe.
 *   - The desk's folder first, then the link. The extension's `/open` reads
 *     only `session` and `prompt`, and VS Code hands a link to its last
 *     active window; in a window on another folder (or none) the extension
 *     says "Couldn't open that session here, so this is a new one" and starts
 *     a blank conversation. Opening the folder makes its window the active
 *     one (a window already on it is reused), and SETTLE_MS between the two
 *     lets a VS Code that was not running create that window first.
 *   - No handler registered means no VS Code: said in words, and nothing is
 *     run, because a link with no handler makes Windows draw its "pick an
 *     app" dialog on the operator's screen.
 */
async function openUrlWindows(url, cwd, { query = vscodeHandler } = {}) {
  let handler;
  try { handler = await query(); } catch (err) {
    // Not "not installed": nobody knows that when the read itself failed.
    const why = String(err?.message ?? err);
    warn(`VS Code's link handler could not be read from the registry: ${why}`);
    return { ok: false, error: `VS Code did not open: which program opens VS Code's links could not be read from this machine's registry (${why}).` };
  }
  if (!handler) return { ok: false, error: 'VS Code did not open: nothing on this machine opens VS Code\'s links, so VS Code (with the Claude Code extension) is not installed here.' };
  try {
    // startSettled sets no windowsHide, and must not: hidden, Code.exe's own
    // window came up invisible (above).
    if (cwd) await startSettled(handler.exe, [cwd]);
    await startSettled(handler.exe, handler.args.map((a) => a.replace(/%1|%l|%L/g, url)));
    // VS Code opened behind, its taskbar button flashing, when there had
    // been input to another window just before (desktop-windows, walk 3):
    // the foreground lock again, so Windows Terminal's unlock, aimed at
    // VS Code's window on the folder. Started, not awaited, as for wt.exe.
    if (cwd && process.platform === 'win32') {
      const folder = pathWin32.basename(cwd), proc = pathWin32.basename(handler.exe).replace(/\.exe$/i, '');
      bringToFront(folder, { proc, what: `VS Code's window on ${folder}` });
    }
    return { ok: true, url };
  } catch (err) {
    return { ok: false, error: `VS Code did not open: ${handler.exe} ${err?.message ?? err}` };
  }
}

/**
 * The command Windows runs for a `vscode://` link, as an exe and its
 * arguments, or null when nothing is registered. HKCR is HKCU's classes over
 * HKLM's, so a per-user install and a system one are both read here. A read
 * that fails or times out throws, so it is never said as "not installed".
 *
 * Read as documentsDir reads Documents, and not with reg.exe for the same
 * reason: a per-user VS Code sits under C:\Users\<name>, reg.exe writes the
 * pipe in the OEM code page, and under a user named José the path came back
 * as "Jos\uFFFD" (设计师 as "???", Łukasz as "Lukasz"), so Open in VS Code
 * ended the desk and then read ENOENT (QA's #94 review, measured by
 * core-windows, 2026-12-12). GetValue expands a REG_EXPAND_SZ itself and
 * leaves a REG_SZ as it is. "-" is "nothing registered": it is not base64,
 * and an answer of nothing at all is a read that failed. A per-user key this
 * user may not read is "-" too: Windows itself answers "not there" for it
 * through HKCR (measured the same day), so nothing opens the links then.
 */
const HANDLER_PS = "$ErrorActionPreference = 'Stop'; $v = $null; "
  + "$k = [Microsoft.Win32.Registry]::ClassesRoot.OpenSubKey('vscode\\shell\\open\\command'); if ($k) { $v = $k.GetValue('') }; "
  + "if ($v) { [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes([string]$v)) } else { '-' }";
const HANDLER_TIMEOUT_MS = 10_000;
export async function vscodeHandler({ exec = run } = {}) {
  let out;
  try {
    // ORCH_HOST_REG is test:claude's seam: a stand-in run in PowerShell's
    // place, as ORCH_EDITOR_OPEN is test:host's; nothing installed sets it.
    out = (await exec(process.env.ORCH_HOST_REG || docsPowerShell(), ['-NoProfile', '-NonInteractive', '-Command', HANDLER_PS], { encoding: 'utf8', timeout: HANDLER_TIMEOUT_MS, windowsHide: true })).stdout;
  } catch (err) {
    if (err?.killed) throw new Error(`PowerShell gave no answer within ${HANDLER_TIMEOUT_MS / 1000} s`);
    throw new Error(String(err?.stderr ?? '').trim().split(/\r?\n/)[0] || (err?.code != null ? `PowerShell: ${err.code}` : String(err?.message ?? err)));
  }
  const said = String(out ?? '').trim();
  if (said === '-') return null;
  if (!said || !/^[A-Za-z0-9+/]+={0,2}$/.test(said)) throw new Error(`PowerShell answered ${JSON.stringify(said.slice(0, 80))}`);
  return parseHandler(Buffer.from(said, 'base64').toString('utf8'));
}

/** A registered command line to { exe, args }, split as Windows splits its quoted parts; null when it is not an exe's. */
export function parseHandler(command) {
  const parts = [...String(command ?? '').matchAll(/"([^"]*)"|(\S+)/g)].map((x) => x[1] ?? x[2]);
  if (!parts.length || !/\.exe$/i.test(parts[0])) return null;
  const args = parts.slice(1);
  if (!args.some((a) => /%1|%l/i.test(a))) args.push('%1');
  return { exe: parts[0], args };
}

/**
 * Start a program and give it a moment: one that exits with an error inside
 * SETTLE_MS failed (xdg-open with no handler exits 4 at once), one that is
 * still running or exited 0 did its job. Never waits longer than that,
 * because an opener can stay up as long as the app it launched.
 */
const SETTLE_MS = Number(process.env.ORCH_OPEN_SETTLE_MS ?? 4000);
function startSettled(exe, args, { cwd } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(exe, args, { cwd, detached: true, stdio: ['ignore', 'ignore', 'pipe'] });
    let err = '';
    child.stderr.on('data', (d) => { if (err.length < 400) err += d; });
    const t = setTimeout(() => { child.stderr.destroy(); child.unref(); resolve(); }, SETTLE_MS);
    child.once('error', (e) => { clearTimeout(t); reject(e); });
    child.once('exit', (code) => {
      clearTimeout(t);
      if (code === 0) resolve();
      else reject(new Error(`${err.trim().split('\n').pop() || 'failed'} (exit ${code})`));
    });
  });
}

/** True on Linux, or where the suites say so (ORCH_HOST_PLATFORM). */
const LINUX = (process.env.ORCH_HOST_PLATFORM ?? process.platform) === 'linux';

/** A program on PATH (or in the usual bin folders), by its path; null when there is none. */
export function onPath(name, { env = process.env, exists = existsSync } = {}) {
  // ORCH_PATH_ONLY is the suites' alone: a Linux row run on a Mac with a PATH
  // of stand-ins found the Mac's own /usr/local/bin/code past them, and put
  // real VS Code windows on the operator's screen (0.19.11). Nothing
  // installed sets it.
  const dirs = [...String(env.PATH ?? '').split(':'), ...(env.ORCH_PATH_ONLY ? [] : ['/usr/local/bin', '/usr/bin', '/bin'])];
  for (const d of dirs) if (d && exists(join(d, name))) return join(d, name);
  return null;
}

/**
 * The terminals a Linux desktop may have, and how each is told to run a
 * command in a new window. Which one is the person's own is the desktop's:
 * xdg-terminal-exec (the freedesktop default-terminal spec, which GNOME and
 * Ubuntu ship) first, then the desktop's own terminal by XDG_CURRENT_DESKTOP
 * (Konsole on KDE; Ptyxis, Console and GNOME Terminal on GNOME, Ptyxis being
 * the default since Ubuntu 25.10 and Fedora 41), then Debian's
 * x-terminal-emulator and xterm. ORCH_TERMINAL names one outright, as it
 * names iTerm or Terminal on a Mac.
 */
export const LINUX_TERMINALS = {
  'xdg-terminal-exec': { app: 'the default terminal', args: (argv) => argv },
  ptyxis: { app: 'Ptyxis', args: (argv) => ['--new-window', '--', ...argv] },
  kgx: { app: 'Console', args: (argv) => ['--', ...argv] },
  'gnome-terminal': { app: 'GNOME Terminal', args: (argv) => ['--', ...argv] },
  konsole: { app: 'Konsole', args: (argv) => ['-e', ...argv] },
  'x-terminal-emulator': { app: 'the default terminal', args: (argv) => ['-e', ...argv] },
  xterm: { app: 'xterm', args: (argv) => ['-e', ...argv] },
};

/** The order to try them in, for this desktop. Pure, for test:claude. */
export function linuxTerminalOrder(env = process.env) {
  const want = String(env.ORCH_TERMINAL ?? '').trim().toLowerCase();
  if (want) return [want];
  const desk = String(env.XDG_CURRENT_DESKTOP ?? '').toLowerCase();
  const own = /kde/.test(desk) ? ['konsole'] : /gnome|unity|ubuntu/.test(desk) ? ['ptyxis', 'kgx', 'gnome-terminal'] : [];
  const rest = ['ptyxis', 'kgx', 'gnome-terminal', 'konsole'].filter((t) => !own.includes(t));
  return ['xdg-terminal-exec', ...own, ...rest, 'x-terminal-emulator', 'xterm'];
}

/**
 * What a Linux terminal runs: the person's own shell, as a login shell so
 * their PATH (~/.local/bin, where Claude Code installs itself) is there, in
 * the desk's folder, running Claude Code on the conversation; and that shell
 * again after it exits, so the window stays as a Mac's Terminal does. The
 * folder and session go in as arguments, never into the script's text.
 */
export function linuxTerminalArgv({ cwd, sessionId, shell, claude = 'claude', configDir = null }) {
  // `$4`: the settings folder this host's Claude Code is kept in, when that
  // is not the usual one (terminalConfigDir). GNOME Terminal and Ptyxis are
  // one process serving every window, so the host's own environment does not
  // reach the shell: it is said here.
  const script = 'cd -- "$1" || exit; if [ -n "$4" ]; then export CLAUDE_CONFIG_DIR="$4"; fi; if [ -n "$2" ]; then "$3" --resume "$2"; else "$3"; fi; exec "$0" -l';
  return [shell, '-lc', script, shell, cwd, sessionId ?? '', claude, configDir ?? ''];
}

/**
 * The settings folder a terminal's Claude Code must be told of: the host's
 * own CLAUDE_CONFIG_DIR, when it runs under one. A terminal is a program of
 * its own and does not inherit it, so `claude --resume <id>` looked in
 * ~/.claude and said "No conversation found with session ID" (OR-139,
 * measured 2026-11-23 and again 2026-12-29 on 0.20.6). Null on an ordinary
 * computer, and the line typed is then what it always was.
 */
export function terminalConfigDir({ env = process.env } = {}) {
  const dir = typeof env.CLAUDE_CONFIG_DIR === 'string' ? env.CLAUDE_CONFIG_DIR.trim() : '';
  return dir || null;
}

/** The line a Mac's terminal is told to type, and the one shown when none opens. */
export function terminalLine({ cwd, sessionId, claude = 'claude', configDir = null }) {
  const q = (v) => `'${String(v).replace(/'/g, `'\\''`)}'`;
  return `cd ${q(cwd)} && ${configDir ? `CLAUDE_CONFIG_DIR=${q(configDir)} ` : ''}${q(claude)}${sessionId ? ` --resume ${sessionId}` : ''}`;
}

/**
 * The Claude Code a terminal of the person's own is told to run: the one
 * this host runs its desks with, by its whole path where that is known. A
 * bare `claude` was typed until 0.19.8 (D3), and the app installs Claude
 * Code into ~/.local/bin, which a new Mac account's login zsh does not have
 * on its PATH (measured 2026-12-19: `env -i HOME=<empty> zsh -lic 'command
 * -v claude'` finds nothing), so a newcomer's Open in Claude said "command
 * not found". The host's own PATH has it (the app puts it there), and so
 * does Debian's stock ~/.profile (desktop-pi, the same day). Bare only when
 * nothing is found, as before.
 */
export function terminalClaude({ env = process.env, exists = existsSync, claude = CLAUDE, platform = process.platform } = {}) {
  if (isAbsolute(claude)) return claude;
  // On Windows CLAUDE is already findExe's answer, which knows .exe and .cmd
  // (claude.exe, claude.cmd): one it did not find stays the bare name.
  // onPath splits PATH on ':' and knows no PATHEXT, so there it could only
  // answer a drive-relative path (core-windows, 0.19.8).
  if (platform === 'win32') return claude;
  return onPath(claude, { env, exists }) ?? claude;
}

async function openInTerminalLinux({ cwd, sessionId, cmd }) {
  const argv = linuxTerminalArgv({ cwd, sessionId, shell: shellFor(), claude: terminalClaude(), configDir: terminalConfigDir() });
  const order = linuxTerminalOrder();
  const tried = [];
  for (const name of order) {
    const term = LINUX_TERMINALS[name];
    if (!term) return { ok: false, cmd, error: `ORCH_TERMINAL is set to "${process.env.ORCH_TERMINAL}", which this host has no script for. Set it to one of ${Object.keys(LINUX_TERMINALS).join(', ')}, or run \`${cmd}\` yourself.` };
    const exe = onPath(name);
    if (!exe) continue;
    try {
      await startSettled(exe, term.args(argv), { cwd });
      return { ok: true, app: term.app, cmd };
    } catch (err) { tried.push(`${name}: ${err?.message ?? err}`); }
  }
  return { ok: false, cmd, error: `could not open a terminal: ${tried.length ? tried.join('; ') : 'none of ' + order.join(', ') + ' is installed'}. Run \`${cmd}\` on this machine yourself.` };
}

/**
 * A string as AppleScript source. Backslash first, or the escape of the quote
 * gets escaped in turn and the script ends mid-literal.
 */
const osaString = (v) => `"${String(v).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;

/**
 * The terminals this knows how to open, and how to tell each one to run a
 * command in a new window.
 *
 * Two of them, and the choice is not cosmetic. This button exists for the
 * moment somebody has stopped trusting what the floor is showing them; opening
 * Terminal.app in front of a person who lives in iTerm adds one more unfamiliar
 * thing to a screen that has already confused them once.
 */
const TERMINALS = {
  iterm: {
    app: 'iTerm',
    path: '/Applications/iTerm.app',
    script: (cmd) => [
      'tell application "iTerm"',
      '  activate',
      '  set w to (create window with default profile)',
      `  tell current session of w to write text ${osaString(cmd)}`,
      'end tell',
    ].join('\n'),
  },
  terminal: {
    app: 'Terminal',
    path: '/System/Applications/Utilities/Terminal.app',
    script: (cmd) => [
      'tell application "Terminal"',
      `  do script ${osaString(cmd)}`,
      '  activate',
      'end tell',
    ].join('\n'),
  },
};

/** Which one to open: what ORCH_TERMINAL names, else whichever is installed. */
function pickTerminal() {
  const want = (process.env.ORCH_TERMINAL ?? '').trim().toLowerCase();
  // Set but unrecognised is an error, not a reason to quietly open the other
  // one. Someone who wrote a terminal's name in a config file will not be
  // looking for the reason a different terminal opened.
  if (want) return TERMINALS[want] ?? null;
  for (const t of [TERMINALS.iterm, TERMINALS.terminal]) if (existsSync(t.path)) return t;
  return TERMINALS.terminal;
}

/**
 * Windows Terminal opened by the host lands behind the window in front
 * (pc-developer, 2026-11-20: "YES, BUT BEHIND"), because a hidden process may
 * not take the front. host/front-win.ps1 finds the new window by its title
 * and brings it forward with the unlock measured for the folder dialog.
 * Started and not awaited: it waits up to FRONT_WAIT_MS for the window to
 * appear, and the host's line is the one that delivers messages. What it
 * reports goes to the host log. Measured (pc-developer, 2026-11-20, 9e160cc):
 * in front and focused 1.0 to 1.3 s after opening, 4 of 4, from both
 * buttons; the table is in front-win.ps1's header.
 */
// Read by the host and handed to powershell as text, never as a path:
// in the desktop app this file is inside app.asar, which Electron's fs reads
// and powershell.exe cannot ("The argument '…\app.asar\…\front-win.ps1' to
// the -File parameter does not exist", desktop-windows, 2026-12-12, on a
// packaged 0.18.6 build, and so in every released app since the unlock
// shipped). host/dialog.js still runs dialog-win.ps1 by path: under the app
// the folder dialog's backend is `parent`, so that file is not reached there.
const FRONT_SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'front-win.ps1');
const FRONT_WAIT_MS = 5000;
// PowerShell ends a '…' string at any of five characters, not one: ' and the
// curly U+2018 to U+201B. A folder named "Chris’s app" was a parse error, and
// one named "x’ (Write-Host hi) #" ran its command (QA's #94 review, measured
// by core-windows, 2026-12-12). Doubled, each is itself.
const psQuote = (v) => `'${String(v).replace(/['\u2018-\u201B]/g, '$&$&')}'`;
/**
 * front-win.ps1's command line: a window titled `title`, or, with `proc`
 * (an image name, "Code"), the window of that process on the folder named
 * `title` (Open in VS Code, whose window the host cannot title). The script
 * goes as `-EncodedCommand` (UTF-16LE, base64) of `& { <script> } <args>`,
 * every argument single-quoted, so no path and no execution policy is
 * involved. Its comment header is left out of the copy to keep the command
 * line short (Windows allows 32,767 characters).
 */
export function frontArgv(title, { proc = null, waitMs = FRONT_WAIT_MS, text = null } = {}) {
  const body = String(text ?? readFileSync(FRONT_SCRIPT, 'utf8')).replace(/^﻿?\s*<#[\s\S]*?#>\s*/, '');
  // Progress records off: under -EncodedCommand powershell writes them to
  // stderr as CLIXML, which would stand in a "not brought to the front" line.
  const cmd = `$ProgressPreference = 'SilentlyContinue'\n& {\n${body}\n} ${psQuote(title)} ${psQuote(waitMs)}${proc ? ` -Process ${psQuote(proc)}` : ''}`;
  return ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(cmd, 'utf16le').toString('base64')];
}
function bringToFront(title, { proc = null, what = `the Windows Terminal window "${title}"` } = {}) {
  const ps = join(process.env.SystemRoot || process.env.SYSTEMROOT || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  execFile(ps, frontArgv(title, { proc }),
    { timeout: FRONT_WAIT_MS + 10_000, encoding: 'utf8', windowsHide: true }, (err, stdout, stderr) => {
      let said = null;
      try { said = JSON.parse(String(stdout).trim()); } catch { /* reported below as it came */ }
      if (said?.front) log(`brought ${what} to the front`);
      else warn(`${what} opened but was not brought to the front: ${said?.why ?? (String(stderr).trim() || err?.message || 'no answer')}`);
    });
}

/**
 * "Open in Claude": the conversation handed to a terminal of the operator's
 * own, running `claude --resume <id>` in the desk's folder (costmo's ruling,
 * 2026-11-22: the desk's Claude Code is the host's child, with no screen to
 * attach to, so a terminal is a handoff, as VS Code always was). The caller
 * ends the desk's own process first: two processes on one conversation
 * diverge without a word.
 */
export async function openInTerminal({ cwd, sessionId }) {
  const resume = sessionId ? ` --resume ${sessionId}` : '';
  if (WINDOWS) {
    const title = `orchestratinator · ${Date.now().toString(36).slice(-4)}`;
    const bin = terminalClaude();
    const cmd = `${/\s/.test(bin) ? `"${bin}"` : bin}${resume}`;
    try {
      await new Promise((resolve, reject) => {
        const child = spawn('wt.exe', ['-w', 'new', 'new-tab', '-d', cwd, '--title', title, '--suppressApplicationTitle', bin, ...(sessionId ? ['--resume', sessionId] : [])], { detached: true, stdio: 'ignore' });
        child.once('error', reject);
        child.once('spawn', () => { child.unref(); resolve(); });
      });
      bringToFront(title);
      return { ok: true, app: 'Windows Terminal', cmd };
    } catch (err) {
      return { ok: false, cmd, error: `could not open Windows Terminal: ${err?.code === 'ENOENT' ? 'wt.exe is not installed' : err?.message ?? err}. Run \`${cmd}\` in ${cwd} yourself.` };
    }
  }
  const cmd = terminalLine({ cwd, sessionId, claude: terminalClaude(), configDir: terminalConfigDir() });
  if (LINUX) return openInTerminalLinux({ cwd, sessionId, cmd });
  const term = pickTerminal();
  if (!term) return { ok: false, cmd, error: `ORCH_TERMINAL is set to "${process.env.ORCH_TERMINAL}", which this host has no script for. Set it to "iterm" or "terminal", or run \`${cmd}\` yourself.` };
  try {
    await run('osascript', ['-e', term.script(cmd)], { timeout: 15_000 });
    return { ok: true, app: term.app, cmd };
  } catch (err) {
    const why = (err?.stderr || err?.message || String(err)).trim();
    return { ok: false, cmd, error: `could not open ${term.app}: ${why}. Run \`${cmd}\` on this machine yourself.` };
  }
}

/**
 * Claude Code's own transcript for a session. This is the mirror: both sides
 * of the conversation, written by Claude Code itself, whoever typed it and
 * from wherever. The floor tails it instead of being told about turns, which
 * is why a turn you type in your own terminal shows up on the floor without
 * anything reporting it.
 */
export function transcriptPath(cwd, sessionId) {
  return join(projectDir(cwd), `${sessionId}.jsonl`);
}

/** Claude Code's own directory for a working directory: one transcript per
 *  session, plus a subdirectory per session for its subagents. Exists only
 *  once Claude Code has opened the folder, which is what the folder list
 *  reads it for. */
export function projectDir(cwd) {
  return join(CLAUDE_HOME, 'projects', projectSlug(cwd));
}

/**
 * Claude Code's own directory name for a working directory: every character
 * that is not a letter or digit becomes a dash. Exported because it is the one
 * place the rule lives — the folder list and the session picker find a
 * directory's transcripts by it, and two spellings of one rule is how a desk
 * ends up reading a file that does not exist.
 */
export function projectSlug(cwd) {
  return cwd.replace(/[^A-Za-z0-9]/g, '-');
}

/**
 * Which conversation `--resume` can actually open here.
 *
 * The board pins a desk to the session id the roster last showed for it, and
 * the roster is written when a process starts. A process that starts as one
 * session and picks another up from inside — /resume in a VS Code tab — keeps
 * its first id in the roster and writes every word into the other file. Close
 * it, and the desk is pinned to an id that never became a transcript, and
 * `claude --resume <that>` can only say "No conversation found with session
 * ID" and exit. Seen on 2.1.258 (2026-09-09): service-developer pinned to
 * 47717b6c…, eight session rows from one afternoon of opening and closing
 * tabs, three with a file on disk, one with any turns in it.
 *
 * So the pin is checked against the disk, and when nobody has spoken in it
 * the desk's conversation is the one in this folder with the latest turn.
 * "Spoken" is as readTranscript files it — a `user` or `assistant` turn — and
 * not a record type: a tab in which somebody typed /resume and nothing else
 * holds three user records, all of them the command and its output, which the
 * reader files as context. The first cut counted those and opened that tab
 * (62c585ba) instead of the conversation. By the time of the last turn, not
 * the file's mtime, because reopening a conversation appends metadata without
 * saying anything (a `bridge-session` record moved 8cac3404's mtime to today
 * while its last word was yesterday's). With nothing spoken anywhere the
 * window starts fresh, as it does for a desk with no pin at all — and a desk
 * with no pin is left alone: a folder just taken from the floor starts a new
 * conversation, not whichever old one happens to be in it.
 *
 * Nothing here decides silently. The note says what was asked for and what
 * was opened, and the caller puts it where the operator will read it.
 */
export async function resumable(where, sessionId, { seatPids = new Set() } = {}) {
  if (!sessionId) return { id: null, note: null };
  const here = canonical(cwdOf(where));
  const own = transcriptPath(here, sessionId);
  const exists = existsSync(own);
  if (exists && await lastTurnAt(own)) return { id: sessionId, note: null };
  const asked = `${sessionId} ${exists ? 'has no turns in it' : 'never wrote a transcript'}, so there is nothing to resume there`;
  // A seat never falls back to "the newest in this folder". The folder is
  // several desks' (see "which window"), and its newest conversation is most
  // likely the one another desk's window is running: resumed here as well,
  // two processes would append to one transcript. It starts a new one.
  if (seatOf(where)) return { id: null, note: `${asked}; this desk shares its folder with another desk, so it starts a new conversation rather than take the folder's newest.` };
  // And the folder's own desk never falls back onto a conversation one of
  // its seats is running, for the same reason.
  // The seats' own Claude Codes, which the host names (host/desk.js): a
  // conversation one of them is running is not this desk's to take.
  const r = await roster();
  const theirs = new Set((r.ok ? r.sessions : []).filter((x) => x.cwd === here && seatPids.has(x.pid)).map((x) => x.sessionId));
  const newest = await newestConversation(here, theirs);
  // Said as a fact about the folder, not as something done: the caller may
  // still be refused — by a background session holding the conversation, for
  // one — and "opened X instead" above a refusal to open X is a false record.
  if (!newest) return { id: null, note: `${asked}; nothing else in this folder has any either, so a new conversation starts.` };
  return {
    id: newest.id,
    note: `${asked}; the conversation here is ${newest.id} — the newest in this folder, last turn ${newest.at}.`,
  };
}

/** The transcript in this folder whose last turn is latest, or null. */
async function newestConversation(cwd, skip = new Set()) {
  let names;
  try { names = readdirSync(projectDir(cwd)).filter((f) => f.endsWith('.jsonl') && !skip.has(f.slice(0, -'.jsonl'.length))); } catch { return null; }
  let best = null;
  for (const name of names) {
    const at = await lastTurnAt(join(projectDir(cwd), name));
    if (at && (!best || at > best.at)) best = { id: name.slice(0, -'.jsonl'.length), at };
  }
  return best;
}

/**
 * When somebody last said something in a transcript, or null if nobody has.
 * Through readTranscript, so "said" means exactly what the floor draws as a
 * person or the agent speaking — the one reader, not a second opinion on
 * record types. Read whole rather than tailed: it runs once per open, on a
 * folder's few files, and the whole point is not to miss the last word.
 */
async function lastTurnAt(path) {
  const r = await readTranscript(path);
  if (!r.ok) return null;
  let last = null;
  for (const t of r.turns) {
    if ((t.role === 'user' || t.role === 'assistant') && Number.isFinite(Date.parse(t.at))) last = t.at;
  }
  return last;
}

/**
 * The conversations in a folder, newest first — the floor's session picker.
 *
 * Thirty, by the file's mtime, and each read twice: the first 64 KB for the
 * first thing a person said (its timestamp is when the conversation began)
 * and the last 256 KB for the newest title record and the last spoken turn.
 * A title is Claude Code's own: `custom-title` (the person named it, /rename)
 * over `ai-title` (Claude Code named it) over the first prompt clipped — and
 * `title_source` says which, so the page can mark a named one. The first
 * prompt is read by readTranscript's block rule (contextTagOf), so a message
 * that opens with an `<ide_opened_file>` block is titled by the words after
 * it, not the tag.
 *
 * What sits past the head and before the tail (OR-219): the two reads found
 * no title for 95 of costmo's 100 History rows, because a conversation begun
 * on the floor has no `ai-title` and its first words come after 64 KB of
 * Claude Code's own records (376 of 451 files). So a file longer than the
 * head is read whole once, off this call (wantTitles, scanTitles), and what
 * that finds is kept by the host (useTitles): the first real words, the
 * agent's first line, and a title record wherever it sits. A list made
 * before that read has ended has the two reads' answer, and the next list
 * has the rest. A file with no spoken turn at all is listed with no
 * title: a tab opened and closed, and the page says so rather than hiding it,
 * because the current window's own conversation looks exactly like that for
 * its first minute.
 *
 * `live`/`held` come from the roster and the panes, the same join holderOf
 * makes: a row an editor holds cannot be reopened here, and the page needs
 * to know which row that is.
 *
 * `branch` and `model` are read from the same two bounded reads, off the
 * transcript's own records rather than from the board's `agent_sessions` —
 * which has a model for one session in four (66 of 274 on the first board
 * measured, 2026-10-01) and nothing at all for a conversation the hook never
 * reported.
 */
const SESSIONS_HEAD_BYTES = 64 * 1024;
const SESSIONS_TAIL_BYTES = 256 * 1024;
export async function sessionsIn(cwd, { limit = 30, ours = new Set() } = {}) {
  const here = canonical(cwd);
  const dir = projectDir(here);
  let names;
  try { names = readdirSync(dir).filter((f) => f.endsWith('.jsonl')); } catch { return []; }
  const files = [];
  for (const name of names) {
    try {
      const st = statSync(join(dir, name));
      if (st.isFile()) files.push({ name, size: st.size, mtime: st.mtime });
    } catch { /* gone between readdir and stat */ }
  }
  files.sort((a, b) => b.mtime - a.mtime);
  // `ours`: the pids of the Claude Codes the host runs for its desks. A live
  // conversation one of them runs is the floor's; any other is an editor's
  // or a terminal's.
  const r = await roster();
  const rows = [];
  for (const f of files.slice(0, Math.max(1, limit))) {
    const id = f.name.slice(0, -'.jsonl'.length);
    const meta = await transcriptMeta(join(dir, f.name), f.size);
    const claiming = r.ok ? r.sessions.filter((x) => x.sessionId === id) : [];
    // What the whole file said, kept from its one read (useTitles); the
    // tail's title is the newer, so it is believed first. A name the person
    // gave wins over everything, wherever it was found.
    const kept = titleKept(id);
    if (f.size > SESSIONS_HEAD_BYTES) wantTitles(join(dir, f.name), id, f.size);
    const custom = meta.custom ?? kept?.custom ?? null;
    const ai = meta.ai ?? kept?.ai ?? null;
    const prompt = meta.prompt ?? kept?.prompt ?? null;
    const reply = prompt ? null : (meta.reply ?? kept?.reply ?? null);
    const title = custom ?? ai ?? (prompt ? clipTitle(prompt) : reply);
    rows.push({
      id,
      title,
      title_source: custom ? 'custom' : ai ? 'ai' : prompt ? 'prompt' : reply ? 'reply' : null,
      first_prompt: prompt ? prompt.slice(0, 200) : null,
      started_at: meta.startedAt ?? kept?.startedAt ?? null,
      branch: meta.branch,
      model: meta.model,
      last_at: meta.lastAt ?? f.mtime.toISOString(),
      modified_at: f.mtime.toISOString(),
      size: f.size,
      spoken: Boolean(prompt || meta.lastAt),
      live: claiming.length > 0,
      held: claiming.length ? (claiming.some((x) => ours.has(x.pid)) ? 'floor' : 'editor') : null,
      kind: claiming[0]?.kind ?? null,
      pid: claiming[0]?.pid ?? null,
    });
  }
  return rows;
}

/**
 * The conversation in a folder somebody last spoke in, as the session picker
 * would list it, or null. For a desk released from another instance (bind in
 * host/index.js): this host has never watched the folder, so it has no pin
 * to keep, and the agent should arrive on the conversation it was having
 * rather than on a blank one. The picker's bounded reads, not resumable()'s
 * whole-file ones: a release can be one of thirty in a row.
 */
export async function lastSpokenIn(cwd) {
  const rows = (await sessionsIn(cwd)).filter((r) => r.spoken);
  rows.sort((a, b) => String(b.last_at).localeCompare(String(a.last_at)));
  return rows[0]?.id ?? null;
}

/**
 * The permission modes a desk can be started in for a person's own choice.
 * costmo's rule (2026-11-23, after 0.15.0 ran his `auto` desks in
 * `default`): "'Default' from our perspective is, and ALWAYS will be, 'DON'T
 * ANNOY THE SHIT OUT OF THE OPERATOR OR MAKE THE TOOL UNUSEABLE'." So a
 * desk runs in a mode the person chose (a conversation left in it, or a
 * `defaultMode` in their settings), and otherwise in `auto`: never Claude
 * Code's `default` because nothing was recorded (Desk.modeFor). Each was
 * measured on 2.1.331 as a `-p` flag, `bypassPermissions` included.
 */
export const CARRIED_MODES = new Set(['auto', 'acceptEdits', 'plan', 'dontAsk', 'bypassPermissions']);

/**
 * The mode a desk runs in, from what the person chose (Desk.modeFor reads
 * the two): `read`, the conversation's last interactive `permission-mode`
 * record, counts when it is not `default` (an interactive session writes
 * `default` whether anybody chose it or not); `set`, their settings'
 * `defaultMode`, counts as it is, and goes as no flag so Claude Code applies
 * it itself; nothing chosen is `auto`. `flag` is the command line's,
 * `expect` what Claude Code should then run in.
 */
export function pickMode(read, set) {
  if (read && read !== 'default' && CARRIED_MODES.has(read)) return { flag: read, expect: read };
  if (set) return { flag: null, expect: set };
  return { flag: 'auto', expect: 'auto' };
}

/**
 * The `permissions.defaultMode` a person set for a folder, as Claude Code
 * reads it: the folder's `.claude/settings.local.json`, then its
 * `.claude/settings.json`, then the user's `settings.json`. Null when none
 * says one (or a file is not JSON: that is not a choice). Claude Code applies
 * it itself when the desk is started with no flag.
 */
export function settingsMode(cwd) {
  for (const f of [join(cwd, '.claude', 'settings.local.json'), join(cwd, '.claude', 'settings.json'), join(CLAUDE_HOME, 'settings.json')]) {
    let d;
    try { d = JSON.parse(readFileSync(f, 'utf8')); } catch { continue; }
    const m = d?.permissions?.defaultMode;
    if (typeof m === 'string' && m) return m;
  }
  return null;
}
const MODE_TAIL_BYTES = 4 * 1024 * 1024;

/**
 * The mode a transcript was last in, from its last `permission-mode` record,
 * or null. Read from the tail first (one is written each turn), then whole.
 * Only an interactive Claude Code writes that record (Shift+Tab's choice);
 * a `-p` one writes none, even started with a mode (QA, 2026-11-23). And
 * only that record: a `-p` process's user records say the mode the host
 * started it in, which is not the person's choice.
 */
export async function conversationMode(path) {
  let fh;
  try { fh = openFile(path); } catch { return null; }
  try {
    const { size } = fh.stat();
    for (const from of size > MODE_TAIL_BYTES ? [size - MODE_TAIL_BYTES, 0] : [0]) {
      const buf = Buffer.alloc(size - from);
      fh.read(buf, 0, buf.length, from);
      const lines = buf.toString('utf8').split('\n');
      for (let i = lines.length - 1; i >= 0; i--) {
        if (!lines[i].includes('"permission-mode"')) continue;
        let r;
        try { r = JSON.parse(lines[i]); } catch { continue; }
        if (r?.type === 'permission-mode' && typeof r.permissionMode === 'string') return r.permissionMode;
      }
    }
    return null;
  } finally { fh.close(); }
}

/**
 * Whether VS Code's Claude Code can open a conversation: true, false, or null
 * when the transcript has said nothing yet (no file, no entrypoint).
 *
 * The extension hides a conversation Claude Code recorded as programmatic,
 * and its link (`/open?session=`) then starts a blank one, "Couldn't open
 * that session here, so this is a new one". Every conversation that began on
 * the floor is one, because a desk's Claude Code is `claude -p` and writes
 * `"entrypoint":"sdk-cli"`. Read from extension 2.1.346 (core-windows,
 * 2026-12-12, and its source on the Mac): `fwe` takes the first
 * `"entrypoint"` in the file's head chunk, else the tail's last, and hides
 * sdk-cli, sdk-ts and sdk-py; it also hides a conversation whose first
 * parentUuid record's sessionKind is daemon or daemon-worker, or whose
 * first and last parentUuid records both carry `"nestedSession":true`.
 * Measured on Windows: a clean `claude -p` conversation never opened, and
 * the same transcript with only its entrypoint changed to `cli` opened on
 * its conversation. A conversation that began in a terminal or in VS Code
 * and went on on the floor keeps its first entrypoint, and opens.
 * costmo's ruling (2026-12-12, by dialog): VS Code is offered only when it
 * can open the conversation, so the desk's Claude Code is never ended for
 * a blank chat. The extension's own chunk size is not read; 64 KB holds the
 * first records of any conversation.
 */
/** Said on a desk when Open in VS Code is refused for that reason (src/floor.js has the same words; test:floor holds the two to one). */
export const EDITOR_CANNOT_OPEN = "VS Code can't open this conversation: VS Code's Claude Code doesn't list conversations begun on the floor or by another Claude Code. Open it in Claude instead.";
export const EDITOR_HIDDEN_ENTRYPOINTS = new Set(['sdk-cli', 'sdk-ts', 'sdk-py']);
const EDITOR_CHUNK = 64 * 1024;
export function editorOpensText(head, tail = '') {
  const first = (text, re) => re.exec(text)?.[1] ?? null;
  const last = (text, re) => { let m, v = null; const g = new RegExp(re.source, 'g'); while ((m = g.exec(text))) v = m[1]; return v; };
  const ENTRY = /"entrypoint"\s*:\s*"([^"]*)"/;
  const entry = first(head, ENTRY) ?? last(tail, ENTRY);
  if (!entry) return null;
  if (EDITOR_HIDDEN_ENTRYPOINTS.has(entry)) return false;
  const parentLines = (text) => text.split('\n').filter((l) => l.includes('"parentUuid":'));
  const firstRec = parentLines(head)[0] ?? head;
  const kind = first(firstRec, /"sessionKind"\s*:\s*"([^"]*)"/);
  if (kind === 'daemon' || kind === 'daemon-worker') return false;
  const lastRec = parentLines(tail).pop() ?? tail;
  if (/"nestedSession"\s*:\s*true/.test(firstRec) && /"nestedSession"\s*:\s*true/.test(lastRec)) return false;
  return true;
}
export async function editorOpens(path) {
  let fh;
  try { fh = openFile(path); } catch { return null; }
  try {
    const { size } = fh.stat();
    const headBuf = Buffer.alloc(Math.min(size, EDITOR_CHUNK));
    fh.read(headBuf, 0, headBuf.length, 0);
    let tail = '';
    if (size > EDITOR_CHUNK) {
      const tailBuf = Buffer.alloc(EDITOR_CHUNK);
      fh.read(tailBuf, 0, EDITOR_CHUNK, size - EDITOR_CHUNK);
      tail = tailBuf.toString('utf8');
    } else tail = headBuf.toString('utf8');
    return editorOpensText(headBuf.toString('utf8'), tail);
  } catch { return null; } finally { fh.close(); }
}

/**
 * The conversation a running Claude Code is on, from its own roster file, or
 * null. A `-p` process names its conversation in `init`, which it writes only
 * when its first message arrives, so a desk opened on a new conversation had
 * no id until somebody typed, and the floor's New session spun for ever
 * (costmo, 2026-11-23). Its roster file carries the id from its first
 * milliseconds (measured on 2.1.331, nothing sent).
 */
export function sessionOfPid(pid) {
  if (!pid) return null;
  try {
    const d = JSON.parse(readFileSync(join(CLAUDE_HOME, 'sessions', `${pid}.json`), 'utf8'));
    return typeof d?.sessionId === 'string' ? d.sessionId : null;
  } catch { return null; }
}

/** A title from a first prompt: its first line, whitespace folded, 80 characters. */
function clipTitle(s) {
  const line = String(s).trim().split('\n')[0].replace(/\s+/g, ' ');
  return line.length > 80 ? `${line.slice(0, 79).trimEnd()}…` : line;
}

/**
 * What the head and the tail of one transcript say about it. Both reads are
 * bounded; on a small file they overlap and the whole file is read once.
 */
async function transcriptMeta(path, size) {
  const out = { custom: null, ai: null, prompt: null, reply: null, startedAt: null, lastAt: null, branch: null, model: null };
  let fh;
  try { fh = openFile(path); } catch { return out; }
  try {
    const headLen = Math.min(size, SESSIONS_HEAD_BYTES);
    const head = Buffer.alloc(headLen);
    fh.read(head, 0, headLen, 0);
    const whole = size <= SESSIONS_HEAD_BYTES;
    const headLines = head.toString('utf8').split('\n');
    if (!whole) headLines.pop();   // a line cut by the byte limit is not a record
    let tailLines = [];
    if (!whole) {
      const tailLen = Math.min(size, SESSIONS_TAIL_BYTES);
      const tail = Buffer.alloc(tailLen);
      fh.read(tail, 0, tailLen, size - tailLen);
      tailLines = tail.toString('utf8').split('\n');
      if (tailLen < size) tailLines.shift();   // the partial first line an arbitrary offset lands in
    }
    const parse = (line) => { try { return line.trim() ? JSON.parse(line) : null; } catch { return null; } };
    const titleOf = (d) => {
      if (d?.type === 'custom-title' && typeof d.customTitle === 'string' && d.customTitle.trim()) out.custom = d.customTitle.trim();
      else if (d?.type === 'ai-title' && typeof d.aiTitle === 'string' && d.aiTitle.trim()) out.ai = d.aiTitle.trim();
    };
    for (const line of headLines) {
      const d = parse(line);
      if (!d) continue;
      titleOf(d);
      // The first real words (realWordsOf), not the first user record: a
      // nudge, a command or a compaction's summary titled nothing anybody
      // would know the conversation by.
      if (!out.prompt) {
        const text = realWordsOf(d);
        if (text) {
          out.prompt = text;
          out.startedAt = Number.isFinite(Date.parse(d.timestamp)) ? d.timestamp : null;
        }
      }
      if (!out.reply) out.reply = replyOf(d);
    }
    // Titles: the newest record wins, and the tail is newer than the head.
    // The last spoken turn: scanned from the end, like lastTurnAt.
    const later = whole ? headLines : tailLines;
    for (const line of later) titleOf(parse(line));
    for (let i = later.length - 1; i >= 0 && !out.lastAt; i--) {
      if (!later[i].includes('"timestamp"')) continue;
      const d = parse(later[i]);
      if (d && (d.type === 'user' || d.type === 'assistant') && !d.isSidechain && Number.isFinite(Date.parse(d.timestamp))) out.lastAt = d.timestamp;
    }
    // The branch and the model, as the conversation last had them: Claude
    // Code writes `gitBranch` on its records and `message.model` on every
    // assistant turn, and both can change mid-conversation (a checkout, a
    // /model), so the newest record that says is the one to believe — the
    // tail first, then the head for a file whose tail is all tool output.
    // `<synthetic>` is the model Claude Code names on a message it wrote
    // itself (an API error, an interrupt), which is nobody's model.
    const said = (d) => {
      if (!d || d.isSidechain) return;
      if (!out.branch && typeof d.gitBranch === 'string' && d.gitBranch.trim()) out.branch = d.gitBranch.trim();
      const m = d.type === 'assistant' ? d.message?.model : null;
      if (!out.model && typeof m === 'string' && m.trim() && m !== '<synthetic>') out.model = m.trim();
    };
    const scan = (lines) => {
      for (let i = lines.length - 1; i >= 0 && !(out.branch && out.model); i--) {
        if (lines[i].includes('"gitBranch"') || lines[i].includes('"model"')) said(parse(lines[i]));
      }
    };
    scan(later);
    if (!whole) scan(headLines);
  } finally {
    fh.close();
  }
  return out;
}

/*
 * What a conversation is called (OR-219; costmo, 2026-12-29: a short title
 * written by Claude, and for the conversations already there their first
 * real words).
 *
 * The board's own words to an agent, which are nobody's subject: the bell,
 * Autopilot's nudge, the floor's wake, another operator's bell (NUDGE_WORD,
 * AUTO_PREFIX, WAKE_PREFIX and BELL_FROM_PREFIX in src/floor.js). host/
 * imports nothing from src/, so they are said again here, and test/claude.mjs
 * holds the two equal.
 */
export const NUDGE_WORDS = { word: 'nudge', auto: 'nudge — auto-nudge: ', wake: 'nudge — the floor woke you: ', bell: 'nudge — from ' };
const INTERRUPTED = /^\s*\[Request interrupted by user[^\]]*\]\s*$/;

/**
 * The real words in what an operator sent, or null: the paste wrapper and
 * another sender's "From <name>:" line off, and nothing for a nudge, a slash
 * command, a tagged note, Claude Code's line for a stop, or a bare
 * "continue". A path is not a command ("/Users/pat/x fails").
 */
export function realWords(text) {
  let s = unwrapPaste(text).trim();
  const from = /^From [^\n]{1,80}:\n\n([\s\S]*)$/.exec(s);
  if (from) s = from[1].trim();
  if (!s || contextTagOf(s) || INTERRUPTED.test(s)) return null;
  // A tagged block whose tag carries an attribute (`<agent-message from="…">`,
  // 4 of 989 real transcripts): Claude Code's, though contextTagOf reads it
  // as words.
  if (/^<([A-Za-z][\w-]*)\s[^>]*>[\s\S]*<\/\1>$/.test(s)) return null;
  if (s === NUDGE_WORDS.word || s.startsWith(NUDGE_WORDS.auto) || s.startsWith(NUDGE_WORDS.wake) || s.startsWith(NUDGE_WORDS.bell)) return null;
  if (/^\/[A-Za-z][\w:-]*(\s|$)/.test(s)) return null;
  if (/^(please\s+)?continue[.!]?$/i.test(s)) return null;
  return s;
}

/**
 * The operator's real words in one record of a transcript, or null. What
 * readTranscript files as the operator's, by its block rule: a `user` record
 * that is not meta, a subagent's or a compaction's summary, and a message
 * taken mid-turn (`queued_command`), each without its injected blocks.
 */
export function realWordsOf(d) {
  if (!d || d.isSidechain) return null;
  let content;
  if (d.type === 'attachment' && d.attachment?.type === 'queued_command') { if (d.attachment.isMeta === true) return null; content = d.attachment.prompt; }
  else if (d.type === 'user' && !d.isMeta && !d.isCompactSummary) content = d.message?.content;
  else return null;
  const blocks = typeof content === 'string' ? [content]
    : Array.isArray(content) ? content.filter((b) => b?.type === 'text' && typeof b.text === 'string').map((b) => b.text) : [];
  return realWords(blocks.map(unwrapPaste).filter((b) => !contextTagOf(b) && !INTERRUPTED.test(b)).join(''));
}

/** The first line of what the agent said in one record, clipped as a title, or null: never Claude Code's own records under its name. */
function replyOf(d) {
  if (d?.type !== 'assistant' || d.isSidechain || d.isApiErrorMessage || d.message?.model === '<synthetic>') return null;
  const text = textOf(d.message?.content).trim();
  return text ? clipTitle(text) : null;
}

// What a line must hold to be worth parsing. Most of a transcript is tool
// output, megabytes to a line, and a title needs none of it.
const NEEDLE = Object.fromEntries(Object.entries({
  custom: '"custom-title"', ai: '"ai-title"', user: '"type":"user"', queued: '"queued_command"', result: '"type":"tool_result"', assistant: '"type":"assistant"',
}).map(([k, v]) => [k, Buffer.from(v)]));
const TITLE_CHUNK_BYTES = 4 * 1024 * 1024;

/**
 * One transcript read from `from` to its end for what names it: the first
 * real words and when, the agent's first line, and the newest title record
 * of each kind. `have` is what an earlier read of the bytes before `from`
 * found. Returns null for a file that cannot be read.
 *
 * Read here, at once (openFile says why), a chunk at a time with `pause`
 * awaited between two: 4 MB is a few milliseconds, so a 100 MB transcript
 * holds nothing for longer than that. `to` is the end of the last whole
 * line, so a record being written is read by the next call.
 */
export async function scanTitles(path, { from = 0, have = {}, pause = null } = {}) {
  const out = { to: from, prompt: have.prompt ?? null, startedAt: have.startedAt ?? null, reply: have.reply ?? null, custom: null, ai: null };
  const parse = (line) => { try { return JSON.parse(line.toString('utf8')); } catch { return null; } };
  const read = (line) => {
    let d;
    if (line.includes(NEEDLE.custom) || line.includes(NEEDLE.ai)) {
      d = parse(line);
      if (d?.type === 'custom-title' && typeof d.customTitle === 'string' && d.customTitle.trim()) out.custom = d.customTitle.trim();
      else if (d?.type === 'ai-title' && typeof d.aiTitle === 'string' && d.aiTitle.trim()) out.ai = d.aiTitle.trim();
    }
    if (!out.prompt && (line.includes(NEEDLE.user) || line.includes(NEEDLE.queued)) && !line.includes(NEEDLE.result)) {
      d ??= parse(line);
      const text = realWordsOf(d);
      if (text) {
        out.prompt = text.slice(0, 300);
        out.startedAt = Number.isFinite(Date.parse(d.timestamp)) ? d.timestamp : null;
      }
    }
    if (!out.reply && line.includes(NEEDLE.assistant)) out.reply = replyOf(d ?? parse(line));
  };
  let fh;
  try { fh = openFile(path); } catch { return null; }
  try {
    const size = fh.stat().size;
    const buf = Buffer.allocUnsafe(Math.max(1, Math.min(TITLE_CHUNK_BYTES, size - from)));
    let carry = null;
    for (let at = from; at < size;) {
      const n = fh.read(buf, 0, Math.min(buf.length, size - at), at).bytesRead;
      if (!n) break;
      const chunk = carry ? Buffer.concat([carry, buf.subarray(0, n)]) : buf.subarray(0, n);
      const base = at - (carry ? carry.length : 0);
      let start = 0;
      for (let nl; (nl = chunk.indexOf(10, start)) !== -1; start = nl + 1) read(chunk.subarray(start, nl));
      out.to = base + start;
      carry = start < chunk.length ? Buffer.from(chunk.subarray(start)) : null;
      at += n;
      if (pause && at < size) await pause();
    }
  } catch { return null; } finally { fh.close(); }
  return out;
}

/*
 * What those reads found, kept by the host so each file is read once and
 * afterwards only for what was added to it: one JSON file beside host.json,
 * { v, sessions: { <session id>: { size, to, prompt, startedAt, reply,
 * custom, ai, asked } } }. `ai` is also where a title Claude wrote for the
 * host is kept (Desk.nameIt): Claude Code writes its record once or twice and
 * not again at a resume (measured on 2.1.358), so the tail loses it. `asked`:
 * Claude was asked for this conversation's title, which is done once.
 *
 * `scan`: only the host reads whole files. A search (host/history.js, a
 * process or a thread of its own) is given the file and reads what is kept.
 * With no file named, nothing is kept and nothing is read whole, which is
 * every caller before this.
 */
const titles = { file: null, scan: false, map: new Map(), queue: [], running: new Map(), busy: false, dirty: false, idle: [] };
const breathe = () => new Promise((r) => setImmediate(r));
export function useTitles(file, { scan = false } = {}) {
  titles.file = file || null;
  titles.scan = !!file && scan;
  titles.map = new Map();
  titles.queue = [];
  titles.dirty = false;
  if (!file) return;
  try {
    const d = JSON.parse(readWhole(file));
    if (d?.v === 1 && d.sessions && typeof d.sessions === 'object') titles.map = new Map(Object.entries(d.sessions).filter(([, e]) => e && typeof e === 'object'));
  } catch { /* none kept yet, or not ours to read: each file is read again */ }
}
function saveTitles() {
  if (!titles.file || !titles.dirty) return;
  titles.dirty = false;
  try {
    mkdirSync(dirname(titles.file), { recursive: true });
    const tmp = `${titles.file}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify({ v: 1, sessions: Object.fromEntries(titles.map) }), { mode: 0o600 });
    renameSync(tmp, titles.file);
  } catch (err) {
    // Said once a run: nothing is lost but the reading, done again next time.
    if (!titles.warned) warn(`conversation titles could not be kept in ${titles.file} (${err.code ?? err.message}); each file is read again after a restart`);
    titles.warned = true;
  }
}
/** What is kept of a conversation, or null. */
export function titleKept(id) { return titles.map.get(id) ?? null; }
/** One file read for what was added since its last read, and kept. Resolves with what is kept of it now. */
export function titlesOf(path, id) {
  const going = titles.running.get(id);
  if (going) return going;
  const read = (async () => {
    const e = titles.map.get(id) ?? {};
    let size;
    try { size = statSync(path).size; } catch { return e; }
    // Shorter than it was read to: not the file that was read. From its start.
    const from = Number.isInteger(e.to) && e.to <= size ? e.to : 0;
    if (from && size === e.size) return e;
    const got = await scanTitles(path, { from, have: from ? e : {}, pause: breathe });
    if (!got) return e;
    const now = { ...(titles.map.get(id) ?? {}), size, to: got.to, prompt: got.prompt, startedAt: got.startedAt, reply: got.reply, custom: got.custom ?? (from ? e.custom : null) ?? null, ai: got.ai ?? e.ai ?? null };
    titles.map.set(id, now);
    titles.dirty = true;
    saveTitles();
    return now;
  })().finally(() => titles.running.delete(id));
  titles.running.set(id, read);
  return read;
}
/** A file to read whole when the host has a moment (sessionsIn): one at a time, never awaited by who asked. */
function wantTitles(path, id, size) {
  if (!titles.scan || titles.map.get(id)?.size === size || titles.queue.some((q) => q.id === id)) return;
  titles.queue.push({ path, id });
  if (titles.busy) return;
  titles.busy = true;
  (async () => {
    try {
      // After whoever asked has gone on: nothing is read in a list's own turn.
      for (let q; (await breathe(), q = titles.queue.shift());) await titlesOf(q.path, q.id);
    } finally {
      titles.busy = false;
      saveTitles();
      for (const done of titles.idle.splice(0)) done();
    }
  })();
}
/** Resolves when no file is waiting to be read (the suites' wait, and nothing else's). */
export function titlesIdle() { return titles.busy ? new Promise((r) => titles.idle.push(r)) : Promise.resolve(); }
/** Claude was asked for a conversation's title, and what it answered, kept. */
export function titleAsked(id, title = null) {
  const e = titles.map.get(id) ?? {};
  titles.map.set(id, { ...e, asked: true, ai: (typeof title === 'string' && title.trim()) ? title.trim().slice(0, 200) : (e.ai ?? null) });
  titles.dirty = true;
  saveTitles();
}

/**
 * How much of a transcript exists right now.
 *
 * Used as the starting offset when a desk begins following a conversation, so
 * that attaching to one already hours long doesn't replay it onto the floor —
 * while a conversation that is genuinely new starts at 0 and has its opening
 * exchange reported like any other. Guessing this from "is this the first
 * read" instead silently loses the first turns of every new session.
 */
/** When a conversation was begun, in ms: the first time written in its file; null when none is in its first 64 KB. */
export async function conversationBegan(path) {
  let fh;
  try { fh = openFile(path); } catch { return null; }
  try {
    const buf = Buffer.alloc(64 * 1024);
    const { bytesRead } = fh.read(buf, 0, buf.length, 0);
    const at = Date.parse(/"timestamp"\s*:\s*"([^"]+)"/.exec(buf.toString('utf8', 0, bytesRead))?.[1] ?? '');
    return Number.isFinite(at) ? at : null;
  } catch { return null; } finally { fh.close(); }
}
/**
 * Where to start reading a conversation's recent past (Desk.follow's
 * 'tail'): far enough back to hold `turns` spoken turns, read back from
 * `from` bytes and doubled to at most `max`. It was the last 64 KB, which
 * since Claude Code writes each request and every tool's output into the
 * file held a median of 2 spoken turns over the 40 newest conversations on
 * costmo's Mac mini, and none in 7 of them (measured 2026-12-21: 256 KB held
 * 8, 1 MB 15). Counted with readTranscript, so a turn is what the floor
 * files. A file smaller than the window is read from its start.
 */
export async function tailFrom(path, size, { turns = 20, from = 256 * 1024, max = 4 * 1024 * 1024 } = {}) {
  let k = Math.max(1, from);
  for (;;) {
    const at = Math.max(0, size - k);
    if (at === 0) return 0;
    const r = await readTranscript(path, { after: at }).catch(() => null);
    const spoken = (r?.turns ?? []).filter((t) => t.role === 'user' || t.role === 'assistant').length;
    if (spoken >= turns || k >= max) return at;
    k = Math.min(max, k * 2);
  }
}

export async function transcriptSize(path) {
  try {
    return statSync(path).size;
  } catch {
    return 0;
  }
}

/** The text of one content block list, ignoring tool calls and thinking. */
function textOf(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content.filter((b) => b?.type === 'text' && typeof b.text === 'string').map((b) => b.text).join('');
}

/**
 * The tag name if this whole string is machine-injected context —
 * <ide_opened_file>…</ide_opened_file> and kin — else null. Opening and
 * closing names may differ, because a slash command is recorded as one string
 * of several wrappers (<command-name>…</command-args>); the label is the
 * first tag either way. Matched against whole blocks only, never inside one,
 * so nobody's prose is parsed — the worst case, a person whose entire message
 * is one tagged block, renders labeled as context: visible, never lost.
 */
/**
 * The words inside the window's own paste wrapper, with the wrapper gone.
 *
 * Since 2.1.29x a long paste is recorded as
 * `<pasted_content id="4a60">…</pasted_content id="4a60">` — the operator's
 * message, with tags on it that contextTagOf does not match (the tag carries
 * an attribute, and the closing one does too) — so the floor drew the tags
 * as the operator's words. Every pair is unwrapped, by its id, wherever it
 * stands in the block; the wrapper is the window's, the words are the
 * person's. What is sent from the floor avoids the wrapper altogether now
 * (wouldWrap / typeInto); this is for what was pasted by hand.
 */
export function unwrapPaste(s) {
  return String(s ?? '').replace(/<pasted_content id="([^"]*)">\n?([\s\S]*?)\n?<\/pasted_content id="\1">/g, '$2');
}

function contextTagOf(s) {
  const m = /^\s*<([A-Za-z][\w-]*)>[\s\S]*<\/[A-Za-z][\w-]*>\s*$/.exec(s);
  return m ? m[1] : null;
}

/**
 * The only tool_input keys the floor's collapsed line ever reads. A Write of a
 * whole file would otherwise put that file on the network on its way to
 * becoming a one-line summary.
 */
const TOOL_INPUT_KEYS = ['command', 'file_path', 'path', 'pattern', 'description', 'prompt', 'url'];

function reduceToolInput(input) {
  if (!input || typeof input !== 'object') return null;
  const out = {};
  for (const k of TOOL_INPUT_KEYS) {
    if (typeof input[k] === 'string' && input[k].trim()) out[k] = input[k].slice(0, 300);
  }
  return Object.keys(out).length ? out : null;
}

/**
 * Read a transcript into turns the floor can render. `after` is a byte offset,
 * so tailing is a read from where the last one stopped rather than a re-parse
 * of a conversation that may be very long.
 */
export async function readTranscript(path, { after = 0, via = null } = {}) {
  if (!existsSync(path)) return { ok: false, error: 'no transcript yet', turns: [], offset: after };
  const { size } = statSync(path);
  if (size <= after) return { ok: true, turns: [], offset: size };
  // From the previous offset on, and no more of the file than that. Never
  // mid-line: a JSONL file being appended to can be read between the write
  // and its newline.
  const fh = openFile(path);
  const buf = Buffer.alloc(size - after);
  let slice;
  try { slice = buf.toString('utf8', 0, fh.read(buf, 0, buf.length, after).bytesRead); } finally { fh.close(); }
  // Splitting on the newline always leaves a final element that is not a
  // finished line — the empty string after a trailing newline, or the half of
  // a line that has been written so far. Either way it is not ours to consume.
  const complete = slice.split('\n').slice(0, -1);
  const consumed = complete.reduce((n, l) => n + Buffer.byteLength(l) + 1, 0);

  // This is the floor's only source of conversation turns. The hooks report
  // state — a prompt is open, a turn started, a turn ended — but not content:
  // two sources would file every turn twice, and the transcript is the one
  // Claude Code writes itself, whoever typed and from wherever.
  const turns = [];
  /* The text blocks of a message, whichever shape it was written in: a plain
   * string, or a content-block list with the text blocks picked out. */
  const blocksOf = (content) => (typeof content === 'string' ? [content]
    : Array.isArray(content)
      ? content.filter((b) => b?.type === 'text' && typeof b.text === 'string').map((b) => b.text)
      : []);
  /* A message is not all the person. Claude Code glues injected context onto
   * what somebody typed — IDE state, slash-command records, its own notices —
   * each as its own block (or a whole message of them). Joining every block
   * into one string put that context on the floor as the operator's words,
   * tag and all. The block boundary is the discriminator: a block that is
   * wholly one tagged wrapper becomes a `context` turn labeled by its tag, and
   * only the remaining blocks are the person. One rule for every door a
   * message comes in by — see the two callers. */
  const personTurns = (blocks, at, uuid) => {
    let human = [];
    const flush = () => {
      const text = human.join('');
      if (text.trim()) turns.push({ role: 'user', text, at, uuid });
      human = [];
    };
    for (const raw of blocks) {
      // The wrapper the window puts round a long paste is not the person's
      // words, and the words inside it are — see unwrapPaste.
      const s = unwrapPaste(raw);
      const tag = contextTagOf(s);
      // A command's stdout carries the SGR codes the window printed it with
      // ("\u001b[2mCompacted…"); a context line is read, not rendered.
      if (tag) {
        flush();
        const text = s.replace(SGR, '').trim();
        // A command's output that is only the plugin's hook command echoed
        // back ("Compacted PreCompact [p=$(cat); … report.mjs …] completed
        // successfully", after /compact; pc-developer, task 348 I1): the
        // floor's own plumbing, which nobody reading the desk asked to see.
        if (tag === 'local-command-stdout' && /\[p=\$\(cat\);[\s\S]*report\.mjs/.test(text)) continue;
        turns.push({ role: 'context', text, tool_name: tag, at, uuid });
      } else if (/^\s*\[Request interrupted by user[^\]]*\]\s*$/.test(s)) {
        // Claude Code's own record of a stop (QA, L2: "[Request interrupted
        // by user for tool use]" read as the operator's words). A quiet line.
        flush();
        turns.push({ role: 'context', text: s.trim(), tool_name: 'interrupted', at, uuid });
      } else human.push(s);
    }
    flush();
  };
  for (const line of complete) {
    if (!line.trim()) continue;
    let d;
    try { d = JSON.parse(line); } catch { continue; }

    /* A message read while the agent was working.
     *
     * This is a user turn by every measure that matters — a person typed it,
     * the agent answered it — and it is the only record of one. Claude Code
     * writes a queued message down in one of two shapes, and which one you get
     * depends on when it was picked up:
     *
     *   drained at the end of a turn → a `user` record, at consumption
     *   injected mid-turn           → this `attachment`, and nothing else
     *
     * Measured, both ways, on 2.1.220. The second shape is now the common one,
     * because the floor stopped holding messages for a working desk — and
     * skipping it meant the operator's own message never appeared in the
     * conversation at all. Seen end to end on the real board: the agent
     * answered "MIDTURN-PROOF-SEEN" six seconds after it was sent, and the
     * floor showed the reply to a question nobody could see being asked.
     *
     * `prompt` was a plain string on 2.1.220 and is a content-block list
     * ([{type:'text',text:'…'}]) by 2.1.251 — read from a live transcript
     * 2026-09-01, after String() turned every mid-turn message on the floor
     * into "[object Object]". textOf handles both, same as a user record.
     *
     * Not deduplicated against the `user` shape, deliberately. The two are
     * exclusive — the same message is never written both ways — and matching
     * on text across reads to guard against it would swallow the case where
     * somebody really does send the same words twice, which on this board is
     * an ordinary thing to do: "nudge" is a word people send repeatedly. If
     * that exclusivity ever stops holding, a message appears twice, which is
     * visible and fixable; the other mistake is silent.
     */
    if (d.type === 'attachment' && d.attachment?.type === 'queued_command' && !d.isSidechain) {
      // Claude Code's own, by its own mark, as a `user` record with isMeta
      // is (below): a subagent handing back (`<agent-message from="…">
      // [Subagent hand-back] …`), or another session's message. Its tag
      // carries an attribute, which contextTagOf does not read, so the whole
      // frame was filed as the person's words and drawn as their own bubble
      // (desktop-dev's walk, 2026-12-29, 2.1.358). Every one of 229 such
      // records on this machine, 2.1.331 to 2.1.358, has isMeta true, and no
      // message a person sent mid-turn has it (3,771). Not a turn at all: a
      // subagent's report is already on the floor as that subagent's own
      // last words (`via`), as its tool result never was one.
      if (d.attachment.isMeta === true) continue;
      // Not always a person. Claude Code delivers its own notices through
      // this same queue — a background command finishing, a subagent's result
      // — as one <task-notification> block, and this used to file each as the
      // operator's words: "YOU", over fourteen kilobytes of another agent's
      // report, drawn as plain text because that is what the operator's own
      // typing is drawn as (seen on the qa desk, 2026-09-02). The same block
      // rule a user record gets, so the panel can tell the system from the
      // person here too.
      personTurns(blocksOf(d.attachment.prompt), d.timestamp ?? null, d.uuid ?? null);
      continue;
    }

    // The boundary Claude Code writes when it compacts: a system record, with
    // how much and how long in compactMetadata. Filed as a context line in
    // the compaction's own terms, so the floor can say what happened where
    // it happened; the state while it ran is the hooks' (PreCompact /
    // PostCompact), not this record's — it is written only at the end.
    if (d.type === 'system' && d.subtype === 'compact_boundary' && !via) {
      const m = d.compactMetadata ?? {};
      const n = (x) => (Number.isFinite(Number(x)) ? Number(x).toLocaleString('en-US') : null);
      const secs = Number.isFinite(Number(m.durationMs)) ? `${(Number(m.durationMs) / 1000).toFixed(1)} s` : null;
      const text = `Conversation compacted${m.trigger ? ` (${m.trigger})` : ''}` +
        (n(m.preTokens) && n(m.postTokens) ? `: ${n(m.preTokens)} → ${n(m.postTokens)} tokens` : '') + (secs ? ` in ${secs}` : '');
      turns.push({ role: 'context', text, tool_name: 'compact', at: d.timestamp ?? null, uuid: d.uuid ?? null });
      continue;
    }
    if (d.type !== 'user' && d.type !== 'assistant') continue;
    // Sidechain is a subagent's own conversation. In the session's transcript
    // it is skipped: it belongs inside the tool call that owns it, not beside
    // the turns of the session that spawned it. But it is no longer written
    // there at all — each subagent has a file of its own under
    // <session dir>/subagents/ (see subagentTranscripts), every record flagged
    // isSidechain — and those files are read through here with `via` set,
    // which turns the flag from a filter into a label. Without that the floor
    // showed "Agent: <description>" and then nothing until the report came
    // back, while the editor showed every "Let me search for…" in between
    // (2.1.258, 2026-09-03).
    if (d.isMeta || (d.isSidechain && !via)) continue;
    const at = d.timestamp ?? null;
    const uuid = d.uuid ?? null;

    if (d.type === 'user') {
      // A subagent's user records are its brief — already on the floor as the
      // Agent tool line that spawned it — and its tool results. Neither is a
      // person speaking, so neither is a turn.
      if (via) continue;
      // The summary a compaction leaves behind — "This session is being
      // continued from a previous conversation…", 5–19k characters — is a
      // user record by shape and nobody's words by any other measure. It
      // used to be drawn as "you:" (issue #15). A system record, labeled, for
      // the page to draw collapsed.
      if (d.isCompactSummary) {
        const text = textOf(d.message?.content);
        if (text.trim()) turns.push({ role: 'context', text, tool_name: 'compact-summary', at, uuid });
        continue;
      }
      // A user record is not all the operator — see personTurns.
      personTurns(blocksOf(d.message?.content), at, uuid);
      continue;
    }
    const content = d.message?.content;
    // Not the agent either: the record Claude Code writes when a turn ends in
    // an API error is an assistant record flagged isApiErrorMessage with
    // model "<synthetic>" — measured on an auto-compact that thrashed, whose
    // text ("Autocompact is thrashing: …") the floor had drawn as the agent's
    // own words beside an error saying nothing. Its own role, so the desk
    // reads it as what it is.
    if (d.isApiErrorMessage) {
      const text = signedOutText(textOf(content), d.error);
      const limit = usageLimitOf(d);
      if (text.trim()) turns.push({ role: 'error', text, at, uuid, ...(via ? { via } : {}), ...(limit ? { limit } : {}) });
      continue;
    }
    // Nor is any other record Claude Code writes itself under the model
    // "<synthetic>": "No response requested." when a conversation whose
    // turn was cut off is resumed (task 348 F4, measured on 2.1.330), which
    // the floor drew as the agent's own answer. Surfaced as a quiet line,
    // never as the agent's words.
    if (d.message?.model === '<synthetic>') {
      const text = textOf(content);
      if (text.trim()) turns.push({ role: 'context', text, tool_name: 'synthetic', at, uuid, ...(via ? { via } : {}) });
      continue;
    }
    // What the agent thought before it spoke — Claude Code's thinking blocks,
    // which the window draws in dim text ahead of each step. On 2.1.258 they
    // are a sentence or two of narration ("I'll leave the console checkboxes
    // as is since FreshBooks already…"; across one working desk the 90th
    // percentile was under 300 characters), and the operator read exactly
    // that in the window and found nothing on the floor (2026-09-03). Their
    // own role, so no surface files them as the agent's words. Empty blocks
    // are common and are nothing.
    for (const block of Array.isArray(content) ? content : []) {
      if (block?.type !== 'thinking' || typeof block.thinking !== 'string' || !block.thinking.trim()) continue;
      turns.push({ role: 'thinking', text: block.thinking, at, uuid, ...(via ? { via } : {}) });
    }
    const text = textOf(content);
    // Every assistant record names the model that wrote it. Carried on the
    // turn so the desk can follow a mid-session /model — the session's model
    // column is otherwise written once, at SessionStart (issue #10).
    const model = typeof d.message?.model === 'string' && d.message.model && d.message.model !== '<synthetic>' ? d.message.model : null;
    if (text.trim()) turns.push({ role: 'assistant', text, at, uuid, ...(model ? { model } : {}), ...(via ? { via } : {}) });
    else if (model && !via) turns.push({ role: 'model', text: '', model, at, uuid });
    for (const block of Array.isArray(content) ? content : []) {
      if (block?.type !== 'tool_use') continue;
      // A subagent's report to its caller, since 2.1.331, is not its last
      // text: it is the `message` of a SubagentHandback call (431 of 431
      // calls in 325 subagent files on costmo's Mac, 2.1.331 to 2.1.358, and
      // 429 of them with no text beside the call), and the floor drew the
      // call as a tool row reading only "SubagentHandback" (desktop-dev's
      // walk, 2026-12-29). Filed as what it is, the subagent's own words,
      // the row its text has always been. The copy Claude Code queues for
      // the caller is not filed (the queued_command branch above).
      if (via && block.name === 'SubagentHandback' && typeof block.input?.message === 'string' && block.input.message.trim()) {
        turns.push({ role: 'assistant', text: block.input.message, at, uuid, ...(model ? { model } : {}), via });
        continue;
      }
      turns.push({ role: 'tool', text: '', tool_name: block.name ?? 'tool', tool_input: reduceToolInput(block.input), at, uuid, ...(via ? { via } : {}) });
    }
  }
  return { ok: true, turns, offset: after + consumed };
}

/**
 * The subagents of a conversation, each with the transcript it writes.
 *
 * The Agent tool does not write into the transcript of the session that
 * spawned it. Each call gets a file of its own — `<session dir>/subagents/
 * agent-<id>.jsonl`, beside an `agent-<id>.meta.json` naming its type and the
 * description the caller gave it — and the session's transcript holds only
 * the tool_use that started it and the report that came back. Read on a live
 * session, 2.1.258. `label` is that description, which is the same words the
 * editor puts over the block: "Usage-limit warning behaviour".
 *
 * A readdir per desk per tick. Cheap, and it has to be a scan: a subagent can
 * start at any moment, and nothing else announces its file.
 */
/* How long a subagent transcript with no meta file beside it is left unread
   before it is read under its id. See subagentTranscripts. */
const SUBAGENT_META_GRACE_MS = Number(process.env.ORCH_SUBAGENT_META_GRACE_MS ?? 120_000);
/** When each meta-less subagent transcript was first seen, by path. */
const subagentFirstSeen = new Map();

/**
 * A turn that found the desk signed out, in the floor's words: what Claude
 * Code observed ("Not logged in"), and the remedy the floor runs itself, the
 * desk's Sign in. Claude Code's own line ends "Please run /login", a command
 * nobody can type into a desk the host runs (costmo, 2026-11-23, on the app
 * at b1a774a: the proof a user can sign in cannot be a command a user will
 * not run). Measured on 2.1.330 signed out: an assistant record flagged
 * isApiErrorMessage, `error: "authentication_failed"`, text "Not logged in ·
 * Please run /login". The board says it the same way (src/floor.js).
 */
/**
 * A usage limit's reset, off the record Claude Code writes when a turn ends
 * on one: `{ resets_at: <ISO>, type }`, or null for any other error.
 * Measured 2026-12-26 on 137 such records in a month of transcripts here
 * (2.1.332 to 2.1.358; the 5-hour, the weekly and one model's limit): every
 * one has `error: "rate_limit"` and the reset in unix seconds, twice, in
 * `quotaLimits.resetsAt` and `apiErrorParams.rate_limit_info.resetsAt`, and
 * the two agree. The sentence ("You've hit your 5-hour limit · resets 7:10pm
 * (America/Los_Angeles)") has no date in two of its three forms, so it is
 * never parsed. The board's Autopilot waits for this time (autopilotDue).
 */
export function usageLimitOf(d) {
  if (d?.error !== 'rate_limit') return null;
  const info = d.quotaLimits ?? d.apiErrorParams?.rate_limit_info ?? null;
  const s = Number(info?.resetsAt ?? d.apiErrorParams?.rate_limit_info?.resetsAt);
  if (!Number.isFinite(s) || s <= 0) return null;
  const type = info?.rateLimitType ?? d.apiErrorParams?.rate_limit_info?.rateLimitType;
  return { resets_at: new Date(s * 1000).toISOString(), type: typeof type === 'string' ? type : null };
}

export const SIGNED_OUT_WORDS = 'Not logged in: Claude Code is signed out on this machine. Press Sign in on this desk to sign in again.';
export function signedOutText(text, code = null) {
  return code === 'authentication_failed' || /^\s*Not logged in\b/i.test(String(text ?? '')) ? SIGNED_OUT_WORDS : text;
}

/**
 * Whose ask this is, when a subagent asked: the description its caller gave
 * it, from `agent-<id>.meta.json` beside its transcript (task 352: the floor
 * showed a background subagent's prompt as its parent's). Null when the meta
 * is not there to read; the caller says "a subagent" then.
 */
export function subagentLabel(cwd, sessionId, agentId) {
  if (!cwd || !sessionId || !agentId) return null;
  try {
    const meta = JSON.parse(readFileSync(join(projectDir(cwd), sessionId, 'subagents', `agent-${agentId}.meta.json`), 'utf8'));
    const label = [meta?.description, meta?.agentType].find((v) => typeof v === 'string' && v.trim());
    return label ? String(label).trim().slice(0, 120) : null;
  } catch { return null; }
}

export async function subagentTranscripts(mainPath, { metaGraceMs = SUBAGENT_META_GRACE_MS } = {}) {
  const dir = `${String(mainPath).replace(/\.jsonl$/, '')}/subagents`;
  if (!existsSync(dir)) return [];
  let all = [];
  try { all = readdirSync(dir); } catch { /* gone since */ }
  const names = all.filter((n) => /^agent-[^/]+\.jsonl$/.test(n)).sort();
  const out = [];
  for (const name of names) {
    const id = name.slice('agent-'.length, -'.jsonl'.length);
    const path = join(dir, name);
    let meta = null;
    try { meta = JSON.parse(readWhole(join(dir, `agent-${id}.meta.json`))); } catch { /* no meta yet */ }
    // The meta file usually lands in the same second as the transcript, but
    // not always: over 50 real pairs on one machine, two came meta-first and
    // one transcript came 52 seconds before its meta (QA, PR #3 review,
    // 2026-09-03). Reading it in the meantime filed its first turns under the
    // id and the rest under the description, and nothing relabels. So a
    // transcript with no meta is left alone until the meta arrives — its
    // turns are read then, from the first word — and only after a long grace
    // is it read under its id, in case the meta never comes.
    if (!meta) {
      const seen = subagentFirstSeen.get(path) ?? Date.now();
      subagentFirstSeen.set(path, seen);
      if (Date.now() - seen < metaGraceMs) continue;
    } else {
      subagentFirstSeen.delete(path);
    }
    const label = [meta?.description, meta?.agentType].find((v) => typeof v === 'string' && v.trim()) ?? id;
    out.push({
      id, path, label: String(label).trim().slice(0, 120),
      agentType: meta?.agentType ?? null, toolUseId: meta?.toolUseId ?? null,
    });
  }
  return out;
}

/**
 * A model or effort change from the floor, saved as the person's default for
 * new sessions (costmo, 2026-11-22, by AskUserQuestion: "Also save as
 * default", keeping his 2026-11-14 ruling). On the programmatic path Claude
 * Code makes such a change for the one conversation ("Set model to Haiku 5.5
 * for this session only", measured on 2.1.330, settings untouched), so the
 * host writes what the terminal's /model and /effort write, in Claude Code's
 * own shape: `model` as the name given ("opus"), and effort per model under
 * `modelSettings.<model id>.effortLevel`. Only those keys; the rest of the
 * file is left as it is. Written whole to a file beside it and renamed over
 * it, so a reader never meets half a file.
 */
export function saveDefaults({ model = null, effort = null, modelId = null } = {}, file = join(CLAUDE_HOME, 'settings.json')) {
  let d = {};
  try { d = JSON.parse(readFileSync(file, 'utf8')) ?? {}; } catch (err) { if (err.code !== 'ENOENT') return { ok: false, error: `could not read ${file}: ${err.message}` }; }
  // Nothing to write (an effort whose model is not known yet): said, not
  // reported as saved.
  if (!model && !(effort && modelId)) return { ok: true, wrote: false };
  if (model) d.model = model;
  if (effort && modelId) {
    d.modelSettings = d.modelSettings && typeof d.modelSettings === 'object' ? d.modelSettings : {};
    d.modelSettings[modelId] = { ...(d.modelSettings[modelId] ?? {}), effortLevel: effort };
  }
  try {
    mkdirSync(dirname(file), { recursive: true });
    const tmp = `${file}.orch-${process.pid}`;
    writeFileSync(tmp, `${JSON.stringify(d, null, 2)}\n`);
    renameSync(tmp, file);
    return { ok: true, wrote: true };
  } catch (err) {
    return { ok: false, error: `could not write ${file}: ${err.message}` };
  }
}

const STOP_TIMEOUT_MS = Number(process.env.ORCH_STOP_TIMEOUT_MS ?? 30_000);
const RELEASE_TIMEOUT_MS = Number(process.env.ORCH_RELEASE_TIMEOUT_MS ?? 10_000);

function heldInBackground(held, why) {
  const job = held.job ?? held.name ?? String(held.pid);
  return {
    ok: false,
    code: 'held_by_background',
    error: `That conversation is running as a background Claude Code session (${job}, pid ${held.pid})${why ? `, and ${why}` : ''}.`,
  };
}

/**
 * Move a conversation out of a background session so the desk can take it.
 *
 * Claude Code's daemon keeps a conversation running after its tab has gone
 * (kind `bg` in its session file, a job id), and answers a `--resume` of it
 * with "running as a background session (<id>) ... claude stop <id> first to
 * resume it here". So this runs `claude stop`, and it is the one thing the
 * host does on the person's behalf. The click on the floor is the handoff,
 * the tab is already closed, so there is nothing of theirs to close, and
 * `claude stop` keeps the conversation in Claude Code's own words (measured
 * 2026-09-09 on 2.1.258). The alternative was a desk that said "run
 * `claude stop 323362b2`" to the people this floor exists to keep out of a
 * terminal, which stranded a working channel for an afternoon. Gone means
 * gone from the roster, not "the command returned".
 *
 * Carried over from the window layer when it was replaced (2026-11-22): the
 * first cut of the process layer refused such a conversation with "close it
 * there", which is the stranding again.
 */
export async function releaseBackground(held) {
  const job = held.job ?? held.name ?? String(held.pid);
  let stopped;
  try {
    stopped = await run(...claudeCommand(CLAUDE, ['stop', job], { timeout: STOP_TIMEOUT_MS }));
  } catch (err) {
    const why = (err?.stderr || err?.stdout || err?.message || String(err)).trim();
    return heldInBackground(held, `\`claude stop ${job}\` did not stop it: ${why}`);
  }
  const until = Date.now() + RELEASE_TIMEOUT_MS;
  for (;;) {
    const r = await roster();
    if (r.ok && !r.sessions.some((x) => x.pid === held.pid)) return { ok: true, job };
    if (Date.now() >= until) {
      return heldInBackground(held, `\`claude stop ${job}\` said "${(stopped?.stdout ?? '').trim()}" but the session was still running ${RELEASE_TIMEOUT_MS / 1000}s later`);
    }
    await new Promise((res) => setTimeout(res, 250));
  }
}

/**
 * The person's Documents folder: where a team is made when none is chosen
 * (`<Documents>/orchestratinator/<team>`, costmo, 2026-12-07).
 *
 * On Windows it is often not `<home>\Documents`: OneDrive's folder backup,
 * on by default on many Windows 11 installs, moves Documents to
 * `<home>\OneDrive\Documents`, and a team made in the old path works but is
 * not where Explorer shows Documents (QA's #82 review, Low, 0.17.13). The
 * known folder is what Explorer uses, and its path is the `Personal` value
 * under User Shell Folders, a REG_EXPAND_SZ holding `%USERPROFILE%`-style
 * variables. Read through Windows PowerShell, which every Windows has; anything it
 * cannot give (no value, a variable not set, a path that is not absolute,
 * a folder that is not on disk) falls back to `<home>\Documents`.
 * Elsewhere it is `<home>/Documents`.
 *
 * Not `reg query`: reg.exe writes to a pipe in the console's OEM code page
 * (CP437 on desktop-windows' PC, 2026-12-08, QA's #84 F1), so "José" came
 * back as "Jos\uFFFD" and "设计师" as "???", lost before Node saw a byte.
 * PowerShell reads the raw value (`DoNotExpandEnvironmentNames`, so the
 * expansion stays ours and testable) and writes it as base64 of its UTF-8
 * bytes: plain ASCII on the pipe, whatever the code page. `-NoProfile` so a
 * person's profile script neither runs nor prints into the answer. Async,
 * because a cold PowerShell start takes seconds on some PCs and the host's
 * event loop is the relay's (Host.documents in host/index.js reads it once a
 * run, in the background).
 */
const SHELL_FOLDERS_PS = "$k = Get-Item -LiteralPath 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\User Shell Folders'; "
  + "$v = $k.GetValue('Personal', $null, 'DoNotExpandEnvironmentNames'); "
  + "if ($v) { [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes([string]$v)) }";
const docsPowerShell = () => join(process.env.SystemRoot || process.env.SYSTEMROOT || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
/** PowerShell's answer (base64 of the raw value's UTF-8) to a path, or null. */
export function shellFolderOf(stdout, env = process.env) {
  const b64 = String(stdout ?? '').trim();
  if (!b64 || !/^[A-Za-z0-9+/]+={0,2}$/.test(b64)) return null;
  const raw = Buffer.from(b64, 'base64').toString('utf8').trim();
  if (!raw) return null;
  const keys = Object.keys(env ?? {});
  let missing = false;
  const path = raw.replace(/%([^%]+)%/g, (_, name) => {
    const k = keys.find((x) => x.toLowerCase() === name.toLowerCase());
    const v = k ? env[k] : undefined;
    if (typeof v !== 'string' || !v) { missing = true; return ''; }
    return v;
  });
  if (missing || !/^(?:[A-Za-z]:[\\/]|\\\\)/.test(path)) return null;
  return path.replace(/[\\/]+$/, '');
}
// `exec` is the suites' seam for the default query (QA's 0.17.13 I7): the
// rows inject `query` itself, so nothing held its time limit, and a read
// with none could hang the team route's first answer for as long as
// PowerShell does. The default is execFile, the read it always was.
export async function documentsDir({ platform = process.platform, home = homedir(), env = process.env, exists = existsSync, exec = run, query = () => exec(docsPowerShell(), ['-NoProfile', '-NonInteractive', '-Command', SHELL_FOLDERS_PS], { encoding: 'utf8', timeout: 10000, windowsHide: true }).then((r) => r.stdout) } = {}) {
  const fallback = join(home, 'Documents');
  if (platform !== 'win32') return fallback;
  try {
    const found = shellFolderOf(await query(), env);
    return found && exists(found) ? found : fallback;
  } catch { return fallback; }
}
