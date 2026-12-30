/**
 * The host's hands on Claude Code's own configuration: how a desk is bound
 * from the floor, and unbound again.
 *
 * A desk taken from the floor is bound in Claude Code's *local scope* —
 * `claude mcp add -s local`, which lands in ~/.claude.json keyed by directory
 * — never by writing a `.mcp.json` into the repo. Measured 2026-09-08/09
 * (docs/desk-from-the-floor.md): local scope raises no "New MCP server found"
 * dialog, a window resumed after a rebind carries on the same conversation,
 * and a VS Code chat in the folder follows the binding by itself. It also
 * keeps the key out of the repo tree, which a `.mcp.json` does not.
 *
 * Three rules, each the answer to a failure that was seen or measured:
 *
 *   - **Write only through the CLI.** ~/.claude.json is Claude Code's file,
 *     150 KB and rewritten constantly; a hand edit races it. `claude mcp add`
 *     and `claude mcp remove` are documented, non-interactive and sub-second.
 *   - **Never from inside a pane.** A tmux pane's environment is the tmux
 *     server's, not this process's (test/host.mjs, the flag-file note), so a
 *     CLI run there would write under the wrong HOME — under test, the
 *     operator's real file. Everything here is execFile from the host itself,
 *     with an explicit cwd, because local scope is keyed by cwd.
 *   - **The key is this host's own.** cfg.token, read from a desk's binding or
 *     given to the host at install; the board never sends one, so a page that
 *     can reach the port cannot hand a key to anyone.
 *
 * The one file in the repo this touches is `.mcp.json`, and only to *remove*
 * the orchestratinator entry for this board when a desk is imported or left —
 * a project entry left beside a local one keeps raising the approval dialog
 * on every fresh window (measured), so removing it is what makes the floor's
 * binding dialog-free. Other servers in the file are kept.
 *
 * **An entry that points at another instance is touched in exactly one case:
 * a release.** The rule here used to be "never", and it went in with Take a
 * desk itself: a host serves one instance, and one that rewrote other
 * instances' entries on its own judgment would pull desks off somebody's
 * working floor. It also meant a folder bound to one instance could not be
 * opened by another without a terminal — "Change it there" — which is every
 * repo of an operator who installs the desktop app beside the Docker one, and
 * the instance being left may not even be running. costmo reversed it
 * (2026-11-08: "We need to be able to 'release' an agent so that it can be
 * opened by another instance"). What the old rule protected is kept by how
 * narrow the reversal is: only the folder the operator named, only on their
 * click on the floor that is taking it, only the entries for the instance the
 * request names — checked against the disk at the moment of the bind, so a
 * binding that changed since the click is refused, not followed — and the
 * host still only ever *writes* an entry for its own instance. A third
 * instance's entry in the same file is left where it is, as before.
 *
 * Both scopes are cleared, and leaving the `.mcp.json` entry was not an
 * option: beside a local entry it raises the approval question on every
 * fresh window (above), and under another server name the window would
 * connect to both instances at once. That file may be tracked and shared, so
 * a release can dirty the repo's tree, exactly as an import already does for
 * this instance's own entry; the dialog says so before the click.
 */
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, readlinkSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { claudeConfigPath, folderKeyIn, folderKeysIn, header, isUnder, originOf } from './identity.js';
import { canonical, resolved, CLAUDE as FOUND } from './claude.js';
import { claudeCommand } from './plan.js';
import { bounded } from './exec.js';

const run = bounded;
// The Claude Code the host found (host/claude.js): a bare `claude` finds no
// claude.cmd on Windows, which is all an npm install has (0.19.9).
const CLAUDE = FOUND;
/** A ceiling, not an estimate: `mcp add` and `mcp remove` measured at well
 *  under a second (2026-09-09). Sixty seconds is for a machine that is busy
 *  or a Claude Code that is updating itself on the way up. */
const MCP_CLI_TIMEOUT_MS = Number(process.env.ORCH_MCP_CLI_TIMEOUT_MS ?? 60_000);
/** The server name the binding is written under. The floor's hook and the
 *  host find a desk by its headers, not this name, so it is a label. */
export const SERVER_NAME = 'orchestratinator';

/** The host's environment without any `CLAUDE*` variable: a host started from
 *  inside a Claude Code session (a test, an agent) would otherwise hand the
 *  CLI a nested-session environment. Except `CLAUDE_CONFIG_DIR`, which says
 *  which config the person's Claude Code reads, and which the host reads
 *  bindings from (identity.js): dropped, `mcp add` wrote a desk's binding into
 *  the default ~/.claude.json and the rescan looked for it in the other, so
 *  no desk could be taken under it (desktop-dev, measured on 7c9ca84, a
 *  scratch app with a config dir of its own; the same line since 0.14.6). */
export function cliEnv() {
  return Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('CLAUDE') || k === 'CLAUDE_CONFIG_DIR'));
}

const lastLine = (s) => String(s ?? '').trim().split('\n').filter((l) => l.trim()).pop() ?? '';

async function cli(args, dir) {
  try {
    const { stdout } = await run(...claudeCommand(CLAUDE, args, {
      cwd: dir, env: cliEnv(), timeout: MCP_CLI_TIMEOUT_MS, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
    }));
    return { ok: true, out: lastLine(stdout) };
  } catch (e) {
    return {
      ok: false,
      code: typeof e.code === 'number' ? e.code : null,
      error: e.killed ? `timed out after ${MCP_CLI_TIMEOUT_MS / 1000}s` : (lastLine(e.stderr) || lastLine(e.stdout) || e.message),
    };
  }
}

/** Bind `dir` as (channel, agent) on `url`'s board, in local scope. `name`
 *  is for a rename (Host.rename), which writes the new names under the name
 *  the old entry had: the desk's running Claude Code knows its server by that
 *  name (`/mcp reconnect <name>`, commandPlan in host/desk.js). */
export async function mcpAdd(dir, { url, channel, agent, key, name = SERVER_NAME }) {
  const args = ['mcp', 'add', '-s', 'local', '--transport', 'http', name, url, '-H', `X-Channel: ${channel}`, '-H', `X-Agent: ${agent}`];
  if (key) args.push('-H', `X-Orchestratinator-Key: ${key}`);
  const r = await cli(args, dir);
  return r.ok ? { ok: true } : { ok: false, error: `claude mcp add exited ${r.code ?? '?'} — ${r.error}` };
}

/** Remove `dir`'s local-scope binding. An absent one is not a failure: the
 *  CLI says `No MCP server named "…" in local scope` and exits 1 (measured),
 *  and the caller wanted it gone either way. `name` is for a release, whose
 *  entry may have been written by hand under a name of its own. */
export async function mcpRemove(dir, name = SERVER_NAME) {
  const r = await cli(['mcp', 'remove', '-s', 'local', name], dir);
  if (r.ok) return { ok: true, removed: true };
  if (/No MCP server named/i.test(r.error)) return { ok: true, removed: false };
  return { ok: false, error: `claude mcp remove exited ${r.code ?? '?'} — ${r.error}` };
}

/**
 * Remove, or rename, one local-scope entry filed under `dir` itself, by
 * writing Claude Code's settings file in place of `claude mcp`. Only for a
 * folder whose local scope Claude Code now files under another folder
 * (localFiledElsewhere: a git repository made above a desk already bound,
 * costmo's appideas-marketing team on 2026-12-10). There `claude mcp
 * remove -s local` reaches the repository root's entry, never this one,
 * and `add` writes under the root, where every folder in the repository
 * would answer to its names. So Leave, a re-take and a rename of such a
 * desk come here (Host.dropLocal, Host.rename).
 *
 * `to` null removes the entry. `{ channel, agent }` rewrites its two
 * headers under their own spelling, and nothing else of it changes (url,
 * key, a `${VAR}` kept as one): a rename. With `url` and `key` too it is a
 * bind's whole entry, written in the shape `claude mcp add --transport
 * http` writes, and made if it is not there (`create`: an entry another
 * Claude Code's rewrite dropped). Read just before the write and renamed over
 * the file, as `claude mcp` itself writes it. Another Claude Code rewriting
 * the file from an older copy can still put an entry back (bind(), 0.17.8);
 * the callers look again afterwards, as they do after the CLI.
 */
export function editLocalEntry(dir, name, to = null, file = claudeConfigPath()) {
  return onceMore(() => editLocalEntryOnce(dir, name, to, file));
}

function editLocalEntryOnce(dir, name, to, file) {
  let raw;
  let json;
  try {
    raw = readFileSync(file, 'utf8');
    json = JSON.parse(raw);
  } catch (e) {
    return { ok: false, error: `${file} could not be read (${e.code ?? e.message})` };
  }
  const key = folderKeyIn(json?.projects, dir);
  let servers = key ? json.projects[key]?.mcpServers : null;
  if (!servers || typeof servers !== 'object' || !Object.hasOwn(servers, name)) {
    if (!to?.create || !key) return { ok: true, changed: false };
    servers = json.projects[key].mcpServers = (servers && typeof servers === 'object') ? servers : {};
    servers[name] = { type: 'http', url: to.url, headers: {} };
  }
  if (to) {
    const s = servers[name];
    if (!s || typeof s !== 'object') return { ok: false, error: `the local-scope entry "${name}" in ${dir} is not an object` };
    if (!s.headers || typeof s.headers !== 'object') s.headers = {};
    const h = s.headers;
    const keyOf = (want) => Object.keys(h).find((k) => k.toLowerCase() === want.toLowerCase()) ?? want;
    if (typeof to.url === 'string') s.url = to.url;
    h[keyOf('X-Channel')] = to.channel;
    h[keyOf('X-Agent')] = to.agent;
    if (typeof to.key === 'string' && to.key) h[keyOf('X-Orchestratinator-Key')] = to.key;
  } else {
    delete servers[name];
  }
  try {
    writeJson(file, json, raw);
  } catch (e) {
    return { ok: false, code: e.code, error: `${file} could not be written (${e.code ?? e.message})` };
  }
  return { ok: true, changed: true };
}

/**
 * One edit, made in every spelling `dir` is filed under (folderKeysIn): on
 * Windows Claude Code's settings file can hold one folder as `C:/…` and as
 * `c:/…`, and `claude mcp` and editLocalEntry each reach one of them. The
 * other kept the old names or key: after a rename, a re-take or Leave the
 * folder was still found as the desk it was (atFolder reads either), and a
 * window reading that spelling connected with the old binding.
 *
 * Each orchestratinator entry under each spelling is passed to `test` in
 * localEntries' shape, and only an entry it passes is changed, so an entry
 * naming another board is left as it is. `to` null removes it; otherwise
 * each of `url`, `channel`, `agent` and `key` that `to` names is written and
 * nothing else of the entry changes. An entry that already reads so is not
 * counted, and the file is written once, only when something changed.
 */
export function editEverySpelling(dir, test, to = null, file = claudeConfigPath()) {
  return onceMore(() => editEverySpellingOnce(dir, test, to, file));
}

function editEverySpellingOnce(dir, test, to, file) {
  let raw;
  let json;
  try {
    raw = readFileSync(file, 'utf8');
    json = JSON.parse(raw);
  } catch (e) {
    return { ok: false, error: `${file} could not be read (${e.code ?? e.message})` };
  }
  let changed = 0;
  for (const at of folderKeysIn(json?.projects, dir)) {
    const servers = json.projects[at]?.mcpServers;
    if (!servers || typeof servers !== 'object') continue;
    for (const [name, s] of Object.entries(servers)) {
      const h = s?.headers && typeof s.headers === 'object' ? s.headers : null;
      const channel = header(h, 'X-Channel');
      const agent = header(h, 'X-Agent');
      if (!(channel && agent && typeof s.url === 'string')) continue;
      if (!test({ name, at, board: originOf(s.url), channel, agent, url: s.url, key: header(h, 'X-Orchestratinator-Key') ?? null })) continue;
      if (!to) { delete servers[name]; changed++; continue; }
      const keyOf = (want) => Object.keys(h).find((k) => k.toLowerCase() === want.toLowerCase()) ?? want;
      const was = JSON.stringify(s);
      if (typeof to.url === 'string') s.url = to.url;
      for (const [field, hdr] of [['channel', 'X-Channel'], ['agent', 'X-Agent'], ['key', 'X-Orchestratinator-Key']]) {
        if (typeof to[field] === 'string' && to[field]) h[keyOf(hdr)] = to[field];
      }
      if (JSON.stringify(s) !== was) changed++;
    }
  }
  if (!changed) return { ok: true, changed };
  try {
    writeJson(file, json, raw);
  } catch (e) {
    return { ok: false, code: e.code, error: `${file} could not be written (${e.code ?? e.message})` };
  }
  return { ok: true, changed };
}

/**
 * Take the orchestratinator entry for `origin`'s board out of `dir/.mcp.json`,
 * keeping every other server and the file's own indentation. Entries that
 * point at another board are left alone and named in `foreign`; a file that
 * cannot be read as JSON is left alone and refused, because a rewrite would
 * replace whatever the person meant with nothing.
 *
 * `also` names further instances whose entries go too: a release passes the
 * one the folder is leaving (see the header). Whole instances, never
 * narrowed by channel or agent — a folder is one desk, and an entry for the
 * instance being left under any names is the binding being released.
 */
export function dropProjectEntry(dir, { origin, channel = null, agent = null, also = [] } = {}) {
  const file = join(dir, '.mcp.json');
  if (!existsSync(file)) return { ok: true, removed: [], kept: [], foreign: [] };
  let raw;
  let json;
  try {
    raw = readFileSync(file, 'utf8');
    json = JSON.parse(raw);
  } catch (e) {
    return { ok: false, code: 'unreadable', error: `${file} could not be read as JSON — ${e.message}` };
  }
  const servers = json?.mcpServers;
  if (!servers || typeof servers !== 'object') return { ok: true, removed: [], kept: [], foreign: [] };
  const removed = [];
  const kept = [];
  const foreign = [];
  for (const [name, s] of Object.entries(servers)) {
    const ch = header(s?.headers, 'X-Channel');
    const ag = header(s?.headers, 'X-Agent');
    if (!(ch && ag && typeof s?.url === 'string')) { kept.push(name); continue; }
    const board = originOf(s.url);
    const ours = also.includes(board) || (board === origin && (!channel || ch === channel) && (!agent || ag === agent));
    if (ours) removed.push(name);
    else { kept.push(name); foreign.push({ name, board, channel: ch, agent: ag }); }
  }
  if (removed.length) {
    for (const name of removed) delete servers[name];
    const indent = /^([ \t]+)"/m.exec(raw)?.[1] ?? '  ';
    const left = JSON.stringify(json, null, indent) + (raw.endsWith('\n') ? '\n' : '');
    writeFileSync(file, left);
    return { ok: true, removed, kept, foreign, was: raw, left };
  }
  return { ok: true, removed, kept, foreign };
}

/** One local-scope entry filed under `dir` itself, whole and as written, and
 *  every spelling of the folder that holds that same entry (folderKeysIn), or
 *  null: what a bind keeps before it removes the entry (putBindingBack). On
 *  Windows `claude mcp remove` (2.1.355) clears the entry under each spelling
 *  holding the same one, so one kept spelling put back one of two (0.19.12,
 *  measured on the PC). */
export function localAsWritten(dir, name = SERVER_NAME, file = claudeConfigPath()) {
  try {
    const projects = JSON.parse(readFileSync(file, 'utf8'))?.projects;
    const entry = projects?.[folderKeyIn(projects, dir)]?.mcpServers?.[name] ?? null;
    if (!entry) return null;
    const same = JSON.stringify(entry);
    const keys = folderKeysIn(projects, dir).filter((k) => JSON.stringify(projects[k]?.mcpServers?.[name] ?? null) === same);
    return { entry, keys };
  } catch { return null; }
}

/**
 * Put a folder's old binding back after a bind that could not write the new
 * one (Host.bind): the local-scope entry whole, under every spelling that
 * held it (`local`, localAsWritten; null takes away one the failed add left,
 * under the folder's first spelling), and the `.mcp.json` byte for byte,
 * unless something else has written that file since (`project`, what
 * dropProjectEntry answered). Written to the file and not through `claude
 * mcp add`: that command failing is why this runs.
 */
export function putBindingBack(dir, { local = null, project = null }, file = claudeConfigPath()) {
  const r = onceMore(() => {
    try {
      const raw = readFileSync(file, 'utf8');
      const json = JSON.parse(raw);
      const want = local?.entry ?? null;
      const keys = local?.keys?.length ? local.keys : [folderKeyIn(json.projects, dir) ?? dir];
      let changed = false;
      for (const key of keys) {
        const now = json.projects?.[key]?.mcpServers?.[SERVER_NAME] ?? null;
        if (JSON.stringify(now) === JSON.stringify(want)) continue;
        const at = ((json.projects ??= {})[key] ??= {});
        const servers = (at.mcpServers ??= {});
        if (want) servers[SERVER_NAME] = want; else delete servers[SERVER_NAME];
        changed = true;
      }
      if (changed) writeJson(file, json, raw);
      return { ok: true };
    } catch (e) {
      return { ok: false, code: e.code, error: `${file} could not be written (${e.code ?? e.message})` };
    }
  });
  if (!r.ok || project?.was === undefined) return r;
  const at = join(dir, '.mcp.json');
  try {
    if (readFileSync(at, 'utf8') !== project.left) return { ok: false, error: `${at} has changed since` };
    writeFileSync(at, project.was);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: `${at} could not be written (${e.code ?? e.message})` };
  }
}

/**
 * Rename this board's desk in `dir/.mcp.json`: every entry pointing at
 * `origin` as `from` (channel and agent) is made to name `to`, and nothing
 * else in the file changes (Host.rename; the operator's identity rename,
 * 2026-12-10). The desk keeps its binding where the person wrote it: a
 * `.mcp.json` is often tracked, and moving it into local scope instead would
 * be a change to somebody's repository that nobody asked for.
 *
 * Byte for byte where it can be: the two header values are replaced in the
 * file's own text, and the result is kept only if it parses to exactly the
 * file with those values changed. A file whose text does not allow that
 * (the same value under another board's entry, a value written with \u
 * escapes) is written out whole in its own indentation, as dropProjectEntry
 * writes one. A file that is not JSON is refused and left alone.
 */
export function renameProjectEntry(dir, { origin, from, to }) {
  const file = join(dir, '.mcp.json');
  if (!existsSync(file)) return { ok: true, renamed: [] };
  let raw;
  let json;
  try {
    raw = readFileSync(file, 'utf8');
    json = JSON.parse(raw);
  } catch (e) {
    return { ok: false, code: 'unreadable', error: `${file} could not be read as JSON — ${e.message}` };
  }
  const servers = json?.mcpServers;
  if (!servers || typeof servers !== 'object') return { ok: true, renamed: [] };
  // Each header's own spelling in the file (`x-channel` is as good as
  // `X-Channel` to header()), so the text is matched as it is written.
  const keyOf = (headers, h) => Object.keys(headers ?? {}).find((k) => k.toLowerCase() === h.toLowerCase());
  const want = JSON.parse(raw);
  const renamed = [];
  const swaps = [];
  for (const [name, s] of Object.entries(servers)) {
    if (typeof s?.url !== 'string' || originOf(s.url) !== origin) continue;
    if (header(s.headers, 'X-Channel') !== from.channel || header(s.headers, 'X-Agent') !== from.agent) continue;
    renamed.push(name);
    for (const [h, was, now] of [['X-Channel', from.channel, to.channel], ['X-Agent', from.agent, to.agent]]) {
      const k = keyOf(s.headers, h);
      want.mcpServers[name].headers[k] = now;
      if (was !== now) swaps.push({ k, was, now });
    }
  }
  if (!renamed.length) return { ok: true, renamed };
  const esc = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  let text = raw;
  for (const { k, was, now } of swaps) {
    const at = new RegExp(`(${esc(JSON.stringify(k))}\\s*:\\s*)${esc(JSON.stringify(was))}`, 'g');
    text = text.replace(at, (_, lead) => lead + JSON.stringify(now));
  }
  let inPlace = false;
  try { inPlace = JSON.stringify(JSON.parse(text)) === JSON.stringify(want); } catch { inPlace = false; }
  if (!inPlace) {
    const indent = /^([ \t]+)"/m.exec(raw)?.[1] ?? '  ';
    text = JSON.stringify(want, null, indent) + (raw.endsWith('\n') ? '\n' : '');
  }
  try { writeFileSync(file, text); } catch (e) { return { ok: false, code: 'unwritable', error: `${file} could not be written (${e.code ?? e.message})` }; }
  return { ok: true, renamed, inPlace };
}

/** The fence: is `dir` one of the roots, or under one? Both sides resolved,
 *  because a root can be given through a symlink and a path can arrive
 *  spelled either way. */
export function insideRoots(dir, roots) {
  const here = resolved(dir);
  return roots.map((r) => resolved(r)).some((r) => isUnder(here, r));
}

/**
 * The board's own tools, allowed in the folder a desk is bound in (task 352 B,
 * costmo 2026-11-23, "in 0.15.0": his first session on the PC asked him for
 * every whoami, poll and send). One rule, `mcp__<server>`, in the folder's
 * `.claude/settings.local.json`, which Claude Code keeps out of git by
 * itself. Measured on 2.1.330, a -p desk on a scratch board: with no rule
 * whoami and list_tasks each raised can_use_tool; with `mcp__orchestratinator`
 * (or `mcp__orchestratinator__*`) neither did. Every other tool still asks.
 *
 * What the host adds it records (`record`, a file beside host.json), so
 * Leave takes away only that: a rule the person wrote is theirs, and is
 * never recorded or removed. A settings file that is not JSON is left alone,
 * as a .mcp.json is (above): the desk is bound, and its board tools ask.
 */
export function boardToolRule(name = SERVER_NAME) { return `mcp__${name}`; }
const SETTINGS_FILE = 'settings.local.json';
const settingsAt = (dir) => join(dir, '.claude', SETTINGS_FILE);
const readRecord = (record) => { try { return JSON.parse(readFileSync(record, 'utf8')) ?? {}; } catch { return {}; } };
/** The file's text now, or '' when it is not there: what a write that read
 *  nothing (raw '') expects to find. */
const readOr = (f) => { try { return readFileSync(f, 'utf8'); } catch (err) { if (err?.code === 'ENOENT') return ''; throw err; } };
/** For test:host alone: called just before the rename, where another
 *  program's write would land. */
export const writeSeam = { beforeRename: null };
/** An edit run again once when the file changed between its read and its
 *  write (ECHANGED, writeJson), and then given up on as any failed write is. */
const onceMore = (edit) => { const r = edit(); return r?.code === 'ECHANGED' ? edit() : r; };
/* Written beside the file and renamed over it, so a reader never sees half
 * of it. Two things a rename loses are kept by hand (QA, #91 M-2, measured
 * on a scratch HOME): the file's mode (a 600 ~/.claude.json became 644
 * under umask 022) and a symlink (the link was replaced by a regular file,
 * its target left as it was). So a link is written through, at its real
 * path, and the temporary file takes the old file's mode before the rename.
 * A file that is new takes the umask's mode, as writeFileSync gives.
 *
 * With `raw`, the text the caller read and changed, the file is read again
 * just before the rename, and a file that no longer reads so is not written
 * over: the temporary file goes and the write throws ECHANGED, which the
 * caller answers by reading again and applying its change once more
 * (onceMore). Renamed over, another program's write made in that instant
 * was lost (2 writes in 245 under two hosts, 0.19.11's race rig). Nothing
 * closes the instant between this read and the rename; it narrows it. */
export const writeJson = (file, json, raw) => {
  const indent = /^([ \t]+)"/m.exec(raw ?? '')?.[1] ?? '  ';
  let target = file;
  let mode = null;
  try { target = realpathSync(file); mode = statSync(target).mode & 0o7777; } catch {
    // Not there yet: written where it was named. A link to nothing is written
    // through only to a settings.local.json in a folder already there; any
    // other is replaced by a plain file, as 0.19.7 did, so a cloned repo's
    // link makes nothing outside it (0.19.8 P17, costmo's "narrow fix").
    try {
      if (lstatSync(file).isSymbolicLink()) {
        const to = resolve(dirname(file), readlinkSync(file));
        if (basename(to) === SETTINGS_FILE && statSync(dirname(to)).isDirectory()) target = to;
      }
    } catch { /* nothing there, or its folder is missing: written where it was named */ }
  }
  mkdirSync(dirname(target), { recursive: true });
  const tmp = `${target}.${process.pid}`;
  // A write or rename refused leaves nothing beside the file: on Windows any
  // process holding ~/.claude.json open refuses the rename (EPERM), and
  // `.claude.json.<pid>` stayed there, one for each host that tried
  // (core-windows, 0.19.11, measured on the PC).
  try {
    writeFileSync(tmp, JSON.stringify(json, null, indent) + '\n', mode == null ? undefined : { mode });
    if (mode != null) chmodSync(tmp, mode);
    writeSeam.beforeRename?.(target);
    if (raw !== undefined && readOr(target) !== raw) throw Object.assign(new Error(`${file} was changed by another program while it was being written`), { code: 'ECHANGED' });
    renameSync(tmp, target);
  } catch (err) {
    try { rmSync(tmp, { force: true }); } catch { /* the error said is the write's */ }
    throw err;
  }
};

export function allowBoardTools(dir, record, name = SERVER_NAME) {
  return onceMore(() => allowBoardToolsOnce(dir, record, name));
}

function allowBoardToolsOnce(dir, record, name) {
  const file = settingsAt(dir);
  const rule = boardToolRule(name);
  const had = existsSync(file);
  const raw = had ? readFileSync(file, 'utf8') : '';
  let json;
  try { json = had && raw.trim() ? JSON.parse(raw) : {}; } catch (err) { return { ok: false, error: `${file} is not JSON (${err.message}), so it was left alone` }; }
  if (!json || typeof json !== 'object' || Array.isArray(json)) return { ok: false, error: `${file} is not a settings object, so it was left alone` };
  const allow = Array.isArray(json.permissions?.allow) ? json.permissions.allow : [];
  if (allow.includes(rule)) return { ok: true, added: false };
  json.permissions = { ...(json.permissions ?? {}), allow: [...allow, rule] };
  try {
    writeJson(file, json, raw);
    const all = readRecord(record);
    all[dir] = { rule, created: !had };
    writeJson(record, all);
  } catch (err) { return { ok: false, code: err.code, error: `${file} could not be written (${err.code ?? err.message})` }; }
  return { ok: true, added: true, file };
}

/** Take away what allowBoardTools added in `dir`, and nothing else. */
export function unallowBoardTools(dir, record) {
  return onceMore(() => unallowBoardToolsOnce(dir, record));
}

function unallowBoardToolsOnce(dir, record) {
  const all = readRecord(record);
  // The record is read by folder (folderKeysIn), as Claude Code's settings
  // file is: the last seat to leave a folder names it as the seat was
  // recorded, which on Windows need not be how the take that added the rule
  // spelled it (`c:\…`, `C:/…`). Every spelling of it is forgotten together.
  const at = folderKeysIn(all, dir);
  const ours = at.length ? all[at[0]] : null;
  if (!ours) return { ok: true, removed: false };
  const file = settingsAt(dir);
  const forget = () => { for (const k of at) delete all[k]; try { writeJson(record, all); } catch { /* a record that cannot be written keeps the entry; the next Leave tries again */ } };
  if (!existsSync(file)) { forget(); return { ok: true, removed: false }; }
  const raw = readFileSync(file, 'utf8');
  let json;
  try { json = JSON.parse(raw); } catch (err) { return { ok: false, error: `${file} is not JSON (${err.message}), so it was left alone` }; }
  const allow = Array.isArray(json?.permissions?.allow) ? json.permissions.allow : [];
  if (!allow.includes(ours.rule)) { forget(); return { ok: true, removed: false }; }
  json.permissions.allow = allow.filter((r) => r !== ours.rule);
  if (!json.permissions.allow.length) delete json.permissions.allow;
  if (!Object.keys(json.permissions).length) delete json.permissions;
  try {
    // A file the host made, holding nothing else now, goes with the rule. Made
    // through a link, the target goes and the link stays as it was found.
    if (ours.created && !Object.keys(json).length) rmSync(lstatSync(file).isSymbolicLink() ? realpathSync(file) : file, { force: true });
    else writeJson(file, json, raw);
  } catch (err) { return { ok: false, code: err.code, error: `${file} could not be written (${err.code ?? err.message})` }; }
  forget();
  return { ok: true, removed: true, file };
}
