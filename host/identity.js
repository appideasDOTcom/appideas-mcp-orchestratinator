import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, parse, relative, sep } from 'node:path';
import { listSeats } from './seats.js';
import { byLetter, keepLetters, projectDir, resolved } from './claude.js';

/**
 * Find the repos on this machine that belong to an orchestratinator, and which
 * desk each one is.
 *
 * A directory is a desk when a Claude Code MCP entry for it carries `X-Channel`
 * and `X-Agent` — the two headers a repo already sends to reach the board.
 * There are two places such an entry can live, and both are read, in Claude
 * Code's own order of precedence:
 *
 *   - local scope: `~/.claude.json` → `projects["<dir>"].mcpServers`, which is
 *     what `claude mcp add -s local` writes. It is what the floor binds a desk
 *     with — it raises no approval dialog and keeps the key out of the repo
 *     tree (docs/desk-from-the-floor.md, measured 2026-09-08/09);
 *   - project scope: `<dir>/.mcp.json`, the hand-written bootstrap.
 *
 * When both name a desk for one directory the local one wins, because that is
 * the entry Claude Code connects with — measured: `whoami` in such a window
 * answers the local identity, whatever the file says. The plugin hook applies
 * the same rule in its `findIdentity`; the two cannot share code (the plugin
 * runs from a cached copy), so a change here is a change there.
 *
 * Nothing is configured twice, and a directory that never opted into the board
 * cannot be hosted by accident.
 */

// `data` is here because this project's own tests write throwaway repos into
// it, each with a real `.mcp.json`. Now that the walk no longer stops at the
// first desk it finds, a host running during a test run would otherwise
// register those fixtures as desks on somebody's actual board.
const SKIP = new Set(['node_modules', '.git', 'vendor', 'dist', 'build', '.cache', 'Library', 'data']);

/** Case-insensitive, because a header name in hand-written JSON is whatever the
 *  person typing it felt like that day, and both spellings work over HTTP. */
export function header(headers, name) {
  if (!headers || typeof headers !== 'object') return null;
  const want = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === want && typeof v === 'string' && v.trim()) return v.trim();
  }
  return null;
}

/**
 * A header value as Claude Code would send it: `${VAR}` and `${VAR:-default}`
 * expanded against `env`. Null when a variable is unset and has no default —
 * the value is unknown here, and a guess is worse than nothing.
 *
 * Used for the key only, and that is why it exists: a repo that keeps its key
 * out of the tree writes `"X-Orchestratinator-Key": "${ORCH_AUTH_TOKEN}"`, its
 * windows connect because Claude Code expands it, and the host used to read
 * the placeholder literally. A desk's key outranks the environment and
 * host.json (main()), so the host then signed in with the text
 * `${ORCH_AUTH_TOKEN}` on every request, and bound every floor-opened window
 * with it too — reported from a partner's machine with 33 such desks,
 * 2026-11-05. Unresolved, the desk carries no key and the host's own
 * (environment, host.json) is used. Channel and agent are not expanded: they
 * are the window's environment, not the host's, and the two need not agree.
 * The plugin hook has the same function (`expandEnv` in report.mjs); it runs
 * in the window's own environment, so there it resolves what Claude Code did.
 *
 * Which environment matters, because the host's is not the window's. Under
 * the LaunchAgent install.sh writes, the host's environment is PATH and HOME
 * and nothing else (launchd reads no shell profile), so on an installed host
 * a `${ORCH_AUTH_TOKEN}` desk is always unresolved and its key comes from
 * host.json (`install.sh --token`). main() names such a desk at startup
 * (`unsetIn`) so host.log says why there is no key, not only that there is
 * none. Measured by QA on PR #52, launchd-shaped, 2026-11-06.
 *
 * `:-` takes the default only when the variable is unset. Set but empty, it
 * is expanded as empty, as Claude Code 2.1.300 does (it sends "" for
 * `${VAR:-dflt}` with `VAR=`; the shell would take the default, and the first
 * cut here did too — QA, PR #52 Info 2). An empty result is no key.
 */
export function expandEnv(value, env = process.env) {
  if (typeof value !== 'string') return null;
  let missing = false;
  const out = value.replace(PLACEHOLDER, (_, name, fallback) => {
    const v = env[name];
    if (v !== undefined) return v;
    if (fallback !== undefined) return fallback;
    missing = true;
    return '';
  });
  return missing || !out.trim() ? null : out.trim();
}

const PLACEHOLDER = /\$\{([A-Za-z_][A-Za-z0-9_]*)(?::-([^}]*))?\}/g;
const WHOLE_PLACEHOLDER = /^\$\{([A-Za-z_][A-Za-z0-9_]*)(?::-[^}]*)?\}$/;

/** The variables a value names that `env` gives nothing for: unset with no
 *  default, or set but empty. Names only, never the value around them, which
 *  could be part of a key. For the startup line, not for expansion. */
export function unsetIn(value, env = process.env) {
  if (typeof value !== 'string') return [];
  const names = [];
  for (const [, name, fallback] of value.matchAll(PLACEHOLDER)) {
    const v = env[name];
    if ((v === undefined && fallback === undefined) || v === '') names.push(name);
  }
  return [...new Set(names)];
}

/** The orchestratinator entry in a set of MCP servers, as a desk, or null. The
 *  signature is the pair of headers, never the entry's name. */
function deskIn(servers, dir, extra) {
  for (const [server, s] of Object.entries(servers && typeof servers === 'object' ? servers : {})) {
    const channel = header(s?.headers, 'X-Channel');
    const agent = header(s?.headers, 'X-Agent');
    if (channel && agent && typeof s?.url === 'string') {
      const raw = header(s.headers, 'X-Orchestratinator-Key');
      const key = expandEnv(raw);
      const unset = key ? [] : unsetIn(raw);
      // `keyVar`: the one variable a key that is nothing but a placeholder
      // names. A window the host opens for the desk is given that variable
      // (paneEnv in window.js), because since 0.14.4 a window gets nothing
      // of the host's own settings (TMUX_ENV in window.js): the variable the
      // binding names is the one thing of them it needs. Before that it was
      // given only when the host could not fill it, on the ground that one
      // the host filled came from the environment the tmux server inherited
      // (PR #52), which is no longer so. A key with text around the
      // placeholder gets none: the variable set to the board's key would
      // make the key something else.
      const whole = raw ? WHOLE_PLACEHOLDER.exec(raw)?.[1] : null;
      // `server`: the name the window knows this entry by, which is what
      // `/mcp reconnect <name>` takes (typedCommand in window.js). The host
      // writes `orchestratinator`; one added by hand may be called anything.
      return {
        channel, agent, cwd: dir, url: s.url, key, server,
        ...(unset.length ? { keyUnset: unset } : {}),
        ...(whole ? { keyVar: whole } : {}),
        ...extra,
      };
    }
  }
  return null;
}

/**
 * The folder Claude Code files a folder's local scope under: the folder
 * itself, or, inside a git repository, the repository's main working tree.
 * Measured on 2.1.337 (2026-12-07, costmo's sd-card-modeler take): `claude mcp
 * add -s local` run in `repo/a/b` writes `projects["repo"]`; run in a git
 * worktree, or in a folder inside one, it writes the MAIN repository's root;
 * a folder outside any repository is its own key. So a folder inside another
 * agent's repository cannot have a binding of its own in local scope: the add
 * says "already exists in local config", and forced, the two would share one
 * identity. bind() seats such a folder instead (host/seats.js).
 *
 * Read off the disk, not from `git`: a `.git` directory is a repository's
 * root; a `.git` file (a worktree, a submodule) names its git dir, whose
 * `commondir`, when there is one, is the main repository's. A submodule has
 * none and is its own root, which is unmeasured.
 */
export function localScopeKey(dir, unread = null) {
  // The suites' seam: their fixtures sit inside this repository's own
  // checkout, and their stand-in Claude Code stops its walk at the fixture
  // (test/host.mjs), as git stops at GIT_CEILING_DIRECTORIES.
  const ceiling = process.env.ORCH_HOST_SCOPE_CEILING ? [process.env.ORCH_HOST_SCOPE_CEILING, real(process.env.ORCH_HOST_SCOPE_CEILING)] : [];
  for (let at = dir; ; at = dirname(at)) {
    if (ceiling.includes(at)) return dir;
    const dotgit = join(at, '.git');
    let st = null;
    try { st = statSync(dotgit); } catch (err) { if (!ABSENT.has(err?.code)) unread?.(dotgit, err); }
    if (st?.isDirectory()) return at;
    if (st?.isFile()) {
      try {
        const m = /^gitdir:\s*(.+?)\s*$/m.exec(readFileSync(dotgit, 'utf8'));
        if (!m) return at;
        const gitdir = isAbsolute(m[1]) ? m[1] : join(at, m[1]);
        const common = readFileSync(join(gitdir, 'commondir'), 'utf8').trim();
        const main = isAbsolute(common) ? common : join(gitdir, common);
        return basename(main) === '.git' ? real(dirname(main)) : at;
      } catch { return at; }
    }
    if (dirname(at) === at) return dir;
  }
}

/** What a stat answers for a path that is not there; anything else (EACCES,
 *  EIO, ELOOP) says nothing about whether it is. */
const ABSENT = new Set(['ENOENT', 'ENOTDIR']);

/**
 * The first place on `dir`'s way up to its repository that could not be read,
 * as `<path> (<code>)`, or null when every one was: whether localScopeKey's
 * "no repository above it" is what the disk says, or only what a permission
 * or a missing volume left it with. The folder itself not being there is the
 * same: nothing above it was read either.
 */
export function scopeUnread(dir) {
  try { statSync(dir); } catch (err) { return `${dir} (${err?.code ?? err?.message})`; }
  let why = null;
  localScopeKey(dir, (at, err) => { why ??= `${at} (${err?.code ?? err?.message})`; });
  return why;
}

/** Where a disk is put when it is there: with the disk away, the folder above
 *  what was on it is one of these. macOS spells each a second way, under its
 *  data volume. */
const HOLDS_DISKS = /^(\/System\/Volumes\/Data)?(\/(Volumes|mnt|media(\/[^/]+)?|run\/media(\/[^/]+)?|net|Network(\/Servers)?)?)?$/;

/** What the system leaves in a folder nobody has put anything in. Finder
 *  writes its own into a mount point while nothing is mounted there. */
const LITTER = /^(\.DS_Store|\._.*|\.localized|desktop\.ini|Thumbs\.db|\.Trashes|\.fseventsd|\.Spotlight-V100|System Volume Information|\$RECYCLE\.BIN)$/i;

/**
 * Whether a folder has been deleted, and not merely gone from sight with the
 * disk it is on (OR-165). Only when the folder it was in is still there with
 * something real in it. In doubt it is kept, since a file left behind costs
 * less than an agent's binding taken from a disk that is only away:
 *
 *   - the folder above is missing too: it may be a mount point that went with
 *     its disk, or another disk may be on the drive's letter (a folder at
 *     the top of a drive has nothing else to tell that by);
 *   - the folder above is where disks are put, or holds nothing but LITTER,
 *     as a mount point does with nothing mounted. A folder whose only child
 *     was deleted looks the same, so that child's file is kept too;
 *   - a link whose end is missing, or any error but "not there".
 *
 * Still read as deleted: a mount point that is itself the folder, taken away
 * at the unmount from beside something else.
 */
export function folderGone(dir) {
  const missing = (p) => {
    try { statSync(p); return false; } catch (err) { if (!ABSENT.has(err?.code)) throw err; }
    try { lstatSync(p); } catch { return true; }
    throw new Error('a link to nothing');
  };
  try {
    if (!isAbsolute(dir) || !missing(dir)) return false;
    const above = dirname(dir);
    if (missing(above) || HOLDS_DISKS.test(above) || dirname(above) === above) return false;
    return readdirSync(above).some((name) => !LITTER.test(name));
  } catch { return false; }
}

/** Every `projects` key holding a binding to `board` (an origin) as
 *  channel/agent: where Claude Code filed it, which for a folder inside a git
 *  repository is not the folder (localScopeKey). */
export function entryKeys({ board, channel, agent }, file = claudeConfigPath()) {
  let projects;
  try { projects = JSON.parse(readFileSync(file, 'utf8'))?.projects; } catch { return []; }
  const keys = [];
  for (const [k, v] of Object.entries(projects && typeof projects === 'object' ? projects : {})) {
    for (const s of Object.values(v?.mcpServers ?? {})) {
      if (typeof s?.url === 'string' && originOf(s.url) === board && header(s.headers, 'X-Channel') === channel && header(s.headers, 'X-Agent') === agent) { keys.push(k); break; }
    }
  }
  return keys;
}

/** Where Claude Code keeps the file local scope lives in. `CLAUDE_CONFIG_DIR`
 *  moves the whole thing — measured 2026-09-09: with it set, `claude mcp add`
 *  writes `<dir>/.claude.json` and leaves the real `~/.claude.json` untouched,
 *  so a host reading only the home file would see no desk on such a machine. */
export function claudeConfigPath() {
  return join(process.env.CLAUDE_CONFIG_DIR ?? homedir(), '.claude.json');
}

/** The resolved spelling of a path, or the path itself when it has none.
 *  Claude Code keys `projects` by the resolved path (measured: a cwd of
 *  `/tmp/x` is filed under `/private/tmp/x`), and a root can be given either
 *  way, so every lookup tries both. */
function real(dir) {
  try { return realpathSync(dir); } catch { return dir; }
}

/**
 * Windows spells one folder several ways, and Claude Code and Node pick
 * different ones: `claude mcp add -s local` keys `projects` as `C:/Users/…`,
 * while `path.resolve` and `realpathSync` give `C:\Users\…` (measured by
 * pc-developer, 2026-11-20, Windows 11, Claude Code 2.1.330, Node 26). The
 * plugin's hook missed every binding that way until 9e59853 (`localAt` in
 * plugin/hooks/report.mjs), and these lookups are the same lookup on the
 * host's side. So on Windows a folder is compared by one key, slashes one way
 * and lower case (the file system is case-insensitive there, and nothing
 * promises the two writers agree on case). Elsewhere a path is compared
 * exactly as before: a backslash is an ordinary character in a POSIX file
 * name, and case matters. The exact spellings are always tried first, so a
 * POSIX host does no more work than it did.
 *
 * `ORCH_HOST_PLATFORM` stands in for `process.platform`, for the suites alone,
 * as `ORCH_HOOK_PLATFORM` does for the hook.
 */
const WINDOWS = (process.env.ORCH_HOST_PLATFORM ?? process.platform) === 'win32';
const folderKey = (dir) => dir.replace(/\\/g, '/').toLowerCase();

/** What `map` (a Map, or a plain object such as `projects`) holds for `dir`,
 *  under its own spelling, its resolved one, or on Windows either folded. */
export function atFolder(map, dir) {
  if (!map) return undefined;
  const get = map instanceof Map ? (k) => map.get(k) : (k) => (Object.hasOwn(map, k) ? map[k] : undefined);
  const exact = get(dir) ?? get(real(dir));
  if (exact !== undefined || !WINDOWS) return exact;
  const want = new Set([folderKey(dir), folderKey(real(dir))]);
  for (const [known, v] of map instanceof Map ? map : Object.entries(map)) if (want.has(folderKey(known))) return v;
  return undefined;
}

/** The key atFolder() would read `dir` under in a plain object, or null:
 *  for a write to the entry it found (host/mcp.js, editLocalEntry). */
export function folderKeyIn(map, dir) {
  return folderKeysIn(map, dir)[0] ?? null;
}

/** Every key `dir` is filed under in a Map or a plain object, folderKeyIn's
 *  first. On Windows one folder can be filed twice: Claude Code's settings
 *  file held costmo's under both `C:/…` and `c:/…` (0.19.11, read on the
 *  PC; VS Code's Claude Code writes the second), and an edit made to one
 *  key alone left the other naming the old binding (editEverySpelling in
 *  host/mcp.js). Elsewhere a folder has the one key, as before. */
export function folderKeysIn(map, dir) {
  if (!map || typeof map !== 'object') return [];
  const keys = map instanceof Map ? [...map.keys()] : Object.keys(map);
  const exact = [dir, real(dir)].filter((k, i, a) => a.indexOf(k) === i && keys.includes(k));
  if (!WINDOWS) return exact.slice(0, 1);
  const want = new Set([folderKey(dir), folderKey(real(dir))]);
  return [...exact, ...keys.filter((k) => !exact.includes(k) && want.has(folderKey(k)))];
}

/** Whether Claude Code files `dir`'s local scope under another folder (its
 *  repository's root, localScopeKey), so `claude mcp add|remove -s local`
 *  run there reaches that folder's entry and never one filed under `dir`
 *  itself. */
export function localFiledElsewhere(dir) {
  const at = localScopeKey(dir);
  return !sameFolder(at, dir) && !sameFolder(at, real(dir));
}

/** Whether two spellings name one folder: exactly, or on Windows folded as
 *  atFolder() folds them (a worktree's root comes back from realpathSync in
 *  the disk's own case, which a folder typed or picked need not share). */
const sameFolder = (a, b) => a === b || (WINDOWS && folderKey(a) === folderKey(b));

/** Whether two recorded folders are one: as sameFolder, or once each is
 *  resolved. For records another program or another host wrote, such as a
 *  seat's `cwd` (host/seats.js): on Windows a seat filed as `c:\…` or `C:/…`
 *  was not the folder's desk at `C:\…` to a string compare, so Leave of the
 *  folder's desk took the board's tools rule from under it (core-windows,
 *  measured on the PC, 0.19.12 W4). */
export const oneFolder = (a, b) => sameFolder(a, b) || sameFolder(real(a), real(b));

/**
 * The folder above `dir` that `key`, a `projects` key, names, in `dir`'s
 * own spelling, or null when `key` is not above it: where Claude Code filed
 * a folder's local scope when it filed it under the folder's repository
 * (localScopeKey). On Windows the key is `C:/Users/…/repo` and the folder
 * `C:\Users\…\repo\sub`, so a plain `startsWith(key + sep)` never matched
 * there, and Take a desk inside a repository was refused, its entry left
 * under the root (desktop-windows, 0.19.11 R2-5a). Folded as atFolder()
 * folds; elsewhere compared exactly.
 */
export function keyAbove(dir, key) {
  for (const d of [dir, real(dir)]) {
    if (d.startsWith(key + sep)) return key;
    if (!WINDOWS) continue;
    const k = folderKey(key).replace(/\/+$/, '');
    if (folderKey(d).startsWith(k + '/')) return d.slice(0, k.length);
  }
  return null;
}

/**
 * Every local-scope desk on this machine, keyed by directory, plus which
 * directories Claude Code has been told to trust (the folder-trust question a
 * fresh window asks — surfaced on the floor, never pressed here).
 *
 * Read once per walk rather than once per directory: the file is ~150 KB on a
 * working machine and Claude Code rewrites it constantly. A read that lands
 * mid-rewrite — or a file that is absent, or hand-edited into nonsense —
 * yields an empty map with `ok: false`, and the walk carries on with
 * `.mcp.json` alone: the desks it found before local scope existed, never
 * half of something.
 */
export function readLocalScope(file = claudeConfigPath()) {
  const desks = new Map();
  const trusted = new Map();
  let projects;
  try {
    projects = JSON.parse(readFileSync(file, 'utf8'))?.projects;
  } catch {
    return { ok: false, desks, trusted };
  }
  if (!projects || typeof projects !== 'object') return { ok: true, desks, trusted };
  for (const [dir, p] of Object.entries(projects)) {
    if (!p || typeof p !== 'object') continue;
    const trust = p.hasTrustDialogAccepted === true;
    trusted.set(dir, trust);
    const desk = deskIn(p.mcpServers, dir, { scope: 'local', trusted: trust });
    if (desk) desks.set(dir, desk);
  }
  return { ok: true, desks, trusted };
}

/**
 * Every orchestratinator entry Claude Code holds for `dir` in local scope, by
 * the name it was written under and the instance it points at.
 *
 * For a release (host/mcp.js): `claude mcp remove` takes a name, and an entry
 * somebody added by hand need not be called what this host calls its own.
 * `ok: false` when the file could not be read — the caller then knows nothing
 * about the names, which is not the same as there being none.
 */
export function localEntries(dir, file = claudeConfigPath()) {
  let projects;
  try {
    projects = JSON.parse(readFileSync(file, 'utf8'))?.projects;
  } catch {
    return { ok: false, entries: [] };
  }
  const servers = atFolder(projects, dir)?.mcpServers;
  const entries = [];
  for (const [name, s] of Object.entries(servers && typeof servers === 'object' ? servers : {})) {
    const channel = header(s?.headers, 'X-Channel');
    const agent = header(s?.headers, 'X-Agent');
    // `url` and `key` as written (the key unexpanded, a `${VAR}` kept as
    // one), for a rename, which writes the entry again under new names and
    // nothing else changed (Host.rename).
    if (channel && agent && typeof s?.url === 'string') entries.push({ name, board: originOf(s.url), channel, agent, url: s.url, key: header(s.headers, 'X-Orchestratinator-Key') ?? null });
  }
  return { ok: true, entries };
}

/**
 * The desk a directory is bound as, or null: its local-scope entry first, then
 * its `.mcp.json`. `local` is a `readLocalScope()` result — pass one in to read
 * the file once for a whole walk.
 */
export function readDesk(dir, local = readLocalScope()) {
  const mine = atFolder(local.desks, dir);
  if (mine) return { ...mine, cwd: dir };
  const file = join(dir, '.mcp.json');
  if (!existsSync(file)) return null;
  try {
    const desk = deskIn(JSON.parse(readFileSync(file, 'utf8'))?.mcpServers, dir, { scope: 'project' });
    if (!desk) return null;
    desk.trusted = atFolder(local.trusted, dir) ?? false;
    return desk;
  } catch {
    // A malformed .mcp.json is already breaking this repo's MCP connection and
    // its owner will hear about it from somewhere that can actually help.
    return null;
  }
}

/** Whether a directory's `.mcp.json` carries an orchestratinator entry for
 *  any board at all — the file the README's step 3 has people write. */
function hasMcpEntry(dir) {
  const file = join(dir, '.mcp.json');
  if (!existsSync(file)) return false;
  try { return !!deskIn(JSON.parse(readFileSync(file, 'utf8'))?.mcpServers, dir, {}); } catch { return false; }
}

/** What Claude Code's own project directory says about a folder: how many
 *  sessions have been run there and when the newest transcript was last
 *  written to. Absent for a folder Claude Code has never opened. */
function activityOf(dir) {
  let sessions = 0;
  let last = 0;
  const pdir = projectDir(dir);
  let entries;
  try { entries = readdirSync(pdir, { withFileTypes: true }); } catch { return { opened: false, sessions, last_active: null }; }
  for (const e of entries) {
    if (!e.isFile() || !e.name.endsWith('.jsonl')) continue;
    sessions++;
    try { last = Math.max(last, statSync(join(pdir, e.name)).mtimeMs); } catch { /* being written */ }
  }
  return { opened: true, sessions, last_active: last ? new Date(last).toISOString() : null };
}

/**
 * One folder as the floor draws it: what it is bound as and from which file,
 * whether a `.mcp.json` entry exists to import, whether Claude Code trusts it
 * yet (a fresh window asks otherwise, on the desk), whether it is a git
 * checkout, and when it was last worked in. One shape for the candidate walk
 * and for the picker, so the two can never describe a folder differently.
 */
function folderRecord(dir, depth, desk, local) {
  const act = activityOf(dir);
  return {
    path: dir,
    name: basename(dir),
    depth,
    bound: desk ? { channel: desk.channel, agent: desk.agent, scope: desk.scope, board: originOf(desk.url) } : null,
    has_mcp_json: hasMcpEntry(dir),
    trusted: desk?.trusted ?? atFolder(local.trusted, dir) ?? false,
    git: existsSync(join(dir, '.git')),
    opened: act.opened,
    last_active: act.last_active,
    sessions: act.sessions,
  };
}

/** The most folders a host will ever offer. The list is for a person picking
 *  one from a dialog, and past a few hundred it is a search, not a list. */
export const FOLDER_CAP = 300;

/** Whether `path` is `root` or inside it, by this machine's own rules: on
 *  Windows `\` and either case (`path.relative` compares a drive path that
 *  way), elsewhere exactly as before. `startsWith(root + '/')` was the old
 *  test, and no Windows path ever passed it (pc-developer, 2026-11-20). */
export const isUnder = (path, root) => {
  const r = relative(root, path);
  return r === '' || (r.split(sep)[0] !== '..' && !isAbsolute(r));
};
/** How many folders `path` is below `root`. */
const depthUnder = (path, root) => relative(root, path).split(sep).filter(Boolean).length;

/**
 * Walk each root for desks, and for the folders that could become one.
 *
 * Shallow on purpose: repos live a few levels under a projects directory, and
 * a host that crawls a home directory looking for them is a host people turn
 * off. Every directory reached is checked for a binding; it is *offered* as a
 * folder only when something says a person might mean it — it sits directly
 * under a root, it is a git checkout, Claude Code has opened it before, or it
 * is bound already. Everything else is walked through in silence.
 *
 * Each folder says what the floor's "take a desk" dialog needs to draw its
 * row and its confirmation: what it is bound as and from which file, whether a
 * `.mcp.json` entry exists to import, whether Claude Code trusts it yet (a
 * fresh window asks otherwise, on the desk), and when it was last worked in —
 * which is what sorts the list, newest first, so "recently opened" is the top
 * of it rather than a feature of its own.
 */
export function discover(roots, { maxDepth = 4, local = readLocalScope(), seats = listSeats(), resolve = resolved } = {}) {
  const desks = new Map();
  const folders = [];
  const offered = new Set();
  const offer = (dir, depth, desk) => {
    if (offered.has(dir)) return;
    const rec = folderRecord(dir, depth, desk, local);
    if (!(depth === 1 || rec.git || rec.opened || desk)) return;
    offered.add(dir);
    folders.push(rec);
  };
  // A root on a drive letter that stands for another path is that path too:
  // Take a desk binds a folder there behind the letter, and the look after
  // it found nothing under the letter alone (core-windows, 0.20.7).
  const behind = [];
  const walk = (dir, depth, letter) => {
    const desk = readDesk(dir, local) ?? (letter ? readDesk(resolve(dir), local) : null);
    if (desk) desks.set(`${desk.channel}|${desk.agent}`, desk);
    offer(dir, depth, desk);
    // Keep going even after finding one. Desks nest: a workspace directory can
    // be a desk in its own right and still contain the plugin repos that are
    // desks too. Stopping here — which this used to do, on the reasoning that a
    // desk's subdirectories are its own files — made every one of those nested
    // desks invisible, so a host would report a single desk and look broken.
    if (depth >= maxDepth) return;
    let entries = [];
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (!e.isDirectory() || SKIP.has(e.name) || (e.name.startsWith('.') && e.name !== '.')) continue;
      const path = join(dir, e.name);
      try { if (statSync(path).isDirectory()) walk(path, depth + 1, letter); } catch { /* skip */ }
    }
  };
  const under = [];
  for (const root of roots) {
    if (!existsSync(root)) continue;
    under.push(real(root));
    const letter = WINDOWS ? byLetter(root, resolve) : null;
    if (letter) behind.push(letter);
    walk(root, 0, letter);
  }
  // A local-scope desk the walk could not reach — deeper than maxDepth, or
  // inside a directory the walk skips — is still a desk Claude Code can see.
  // The walk is shallow so that a host does not crawl a home directory, but a
  // binding written by hand or from the floor is an explicit act, and it is
  // taken up wherever it sits, as long as that is under a root. The roots are
  // where this host looks, and a folder taken from the picker outside them
  // is added to them by the host (Host.addRoot) — so this stays the one rule,
  // and a host with no board pinned still works its board out from the
  // desks it was told to look at rather than from every binding on the disk.
  for (const [dir, desk] of local.desks) {
    const k = `${desk.channel}|${desk.agent}`;
    if (desks.has(k) || !existsSync(dir)) continue;
    const here = real(dir);
    let root = under.find((r) => isUnder(here, r));
    if (!root) {
      const by = behind.find(([at]) => isUnder(here, at));
      // The binding under the letter is the folder's, when it has both.
      if (!by || readDesk(join(by[1], relative(by[0], here)), local)) continue;
      root = by[0];
    }
    desks.set(k, desk);
    offer(dir, depthUnder(here, root), desk);
  }
  // Which of the folders found are known by a drive letter that stands for
  // another path: canonical() keeps the letter for those (host/claude.js).
  if (WINDOWS && local.ok) {
    const bound = new Map([...desks.values()].map((d) => [d.cwd, d]));
    keepLetters(bound.keys(), (at, dir) => {
      const there = readDesk(at, local), d = bound.get(dir);
      return !!there && there.channel === d.channel && there.agent === d.agent && originOf(there.url) === originOf(d.url);
    }, resolve);
  }
  // And the seats: extra desks in a folder that is already a desk, which no
  // file of Claude Code's can name (host/seats.js). The host's own record
  // names them, so they are taken up wherever the folder is, roots or not —
  // the record was written by a take from the floor, an explicit act like a
  // local-scope binding. A name a real binding already carries is that
  // binding's: the folder's own entry is what its windows connect with.
  // `url` is the board's origin, which is all a seat's record keeps of it.
  for (const s of seats) {
    const k = `${s.channel}|${s.agent}`;
    if (desks.has(k) || !existsSync(s.cwd)) continue;
    desks.set(k, {
      channel: s.channel, agent: s.agent, cwd: s.cwd, url: s.board, key: null,
      scope: 'seat', seat: s.seat,
      trusted: atFolder(local.trusted, s.cwd) ?? false,
    });
  }
  // Newest first, never-opened last, then by name — the order a person
  // looking for "the one I was just in" wants, and a stable one otherwise.
  folders.sort((a, b) => {
    if (a.last_active !== b.last_active) return a.last_active ? (b.last_active ? b.last_active.localeCompare(a.last_active) : -1) : 1;
    return a.name.localeCompare(b.name);
  });
  return { desks: [...desks.values()], folders: folders.slice(0, FOLDER_CAP) };
}

/** The desks alone. */
export function discoverDesks(roots, opts) {
  return discover(roots, opts).desks;
}

/**
 * One folder and the folders inside it — the picker's view.
 *
 * A person taking a desk thinks "my agent lives in this directory": they open
 * folders until they are standing in it. So this lists one level at a time,
 * from a root down, the way a file picker does, and the walk above is not
 * used for it: a flat list of every folder that might be a desk, shown by
 * its last path segment, was 95 names from nowhere on the first machine it
 * ran on (2026-09-10). Dotfolders and node_modules are not shown; everything
 * else is, because a folder called `build` or `data` can be somebody's
 * project. It starts at the home folder and goes anywhere the host's user
 * can read — the roots are where the host looks for desks on its own, not a
 * limit on what a person may pick.
 */
export function listFolder(dir, { local = readLocalScope() } = {}) {
  const here = real(dir);
  let stat;
  try { stat = statSync(here); } catch (err) { return { ok: false, error: `${dir} could not be opened: ${err.code === 'ENOENT' ? 'no such folder' : err.message}` }; }
  if (!stat.isDirectory()) return { ok: false, error: `${dir} is a file, not a folder` };
  const depthOf = (p) => p.split(sep).filter(Boolean).length;
  const record = (p) => folderRecord(p, depthOf(p), readDesk(p, local), local);
  let entries;
  try { entries = readdirSync(here, { withFileTypes: true }); } catch (err) { return { ok: false, error: `${dir} could not be read: ${err.code === 'EACCES' ? 'your account cannot read it' : err.message}` }; }
  const children = [];
  for (const e of entries) {
    if (!e.isDirectory() || e.name.startsWith('.') || e.name === 'node_modules') continue;
    children.push(record(join(here, e.name)));
  }
  children.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
  // The picker's path runs from the top of the disk: anything the host's user
  // can read is a place an agent may live.
  // The top of the tree is this machine's: `/`, or on Windows the folder's
  // drive (`C:\`), which `path.parse` gives either way. It said `/` on
  // Windows too (pc-developer, 2026-11-20), and the drive's own parent is
  // itself, so it has none.
  const top = parse(here).root || '/';
  return { ok: true, path: here, root: top, parent: here === top ? null : dirname(here), self: record(here), entries: children };
}

/** The origin a desk's board lives on, for matching desks to this host's server. */
export function originOf(url) {
  try { return new URL(url).origin; } catch { return null; }
}

/**
 * One request to a board known by more than one address (Host.findBoard):
 * the next is asked only when the connection itself failed, since nothing
 * was sent then, and the one that answered is asked first from then on.
 * `init` may be a function, called again with true for a later address: a
 * body that is a stream cannot be sent twice.
 */
export async function askBoard(bases, path, init) {
  const asked = [...bases];
  for (const base of asked) {
    try {
      const res = await fetch(`${base}${path}`, typeof init === 'function' ? init(base !== asked[0]) : init);
      if (base !== asked[0]) bases.sort((a, b) => (b === base) - (a === base));
      return res;
    } catch (err) {
      if (err?.cause?.syscall !== 'connect' || base === asked.at(-1)) throw err;
    }
  }
}

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);

/**
 * Whether two addresses are one board: the same scheme, host and port, with
 * this computer's three names for itself read as one host. An entry somebody
 * wrote by hand says `localhost` where the desktop app says `127.0.0.1`.
 * Nothing else is folded: another port is another board, and so is https, or
 * this computer by its name or its address on the network. The path is not
 * read, so two boards behind one address are not told apart. Used only to
 * decide whose key an entry carries (followBoardKey); which desks are this
 * host's is still originOf, compared exactly.
 */
export function sameBoard(a, b) {
  const at = (url) => {
    try {
      const u = new URL(url);
      // A space cannot be in a host name, so no real one reads as this.
      return LOOPBACK.has(u.hostname) ? `this computer ${u.protocol}${u.port}` : u.origin;
    } catch { return null; }
  };
  const one = at(a);
  return one !== null && one === at(b);
}
