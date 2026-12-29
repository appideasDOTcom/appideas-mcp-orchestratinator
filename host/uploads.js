/**
 * A message's attachments, on this machine (issue #31).
 *
 * The board stages a file for an hour and no longer (src/uploads.js). A
 * window reads from this machine's disk, so the host fetches each file a
 * message names, writes it here and types its path into the message. Three
 * decisions behind that, each costmo's or measured:
 *
 *   - **Outside every repo.** `~/.orchestratinator/uploads/<id>/<name>`,
 *     beside host.json. Inside the desk's folder an attachment would be a
 *     change in somebody's working tree. Outside it, the measured question
 *     was whether a window may read it: on Claude Code 2.1.326, a window in
 *     manual mode read a file here and a PNG beside it with the Read tool and
 *     raised no permission prompt (probe, 2026-11-17). Where a machine's
 *     settings do ask, the prompt is an ordinary one, drawn on the floor and
 *     answered there like any other.
 *   - **The path is named, not pasted as an image.** A message is typed into
 *     the window, and an image path inside a typed or pasted message stays
 *     text (the same probe). The agent reads the file when it wants it, which
 *     is also what lets a 100 MB log be attached without filling the context.
 *   - **It lives as long as Claude Code keeps the transcript that names it**
 *     (costmo, 2026-11-17). `cleanupPeriodDays` in Claude Code's own
 *     settings, 30 days when unset, is how long Claude Code keeps a
 *     conversation and its pasted text; past it the conversation is gone
 *     from disk anyway. Read at each sweep, so a change to the setting
 *     applies without a restart. Never less than a day: Claude Code reads 0
 *     as "keep nothing", and a file deleted before its message is read would
 *     be a message about nothing. A file sent again is kept from that send.
 */
import { randomUUID } from 'node:crypto';
import { closeSync, constants, createReadStream, existsSync, fstatSync, mkdirSync, openSync, readdirSync, readFileSync, readlinkSync, realpathSync, renameSync, rmSync, statSync, utimesSync, writeFileSync, writeSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, parse, relative, resolve, sep } from 'node:path';
import { Readable } from 'node:stream';
import { askBoard, isUnder } from './identity.js';

const DAY_MS = 24 * 60 * 60 * 1000;
export const DEFAULT_RETENTION_DAYS = 30;
/**
 * How long a request for a file may go with nothing arriving. For a fetch
 * from the board it is a stall, not a total (0.17.6): 100 MB on a LAN is
 * seconds, and on a link of 6 Mbit/s it is over two minutes of bytes still
 * coming, which a total of 120 s cut off at the end while the host kept
 * itself live for it (keptLive in host/index.js). A sendFile's request keeps
 * it as a total: the board's own wait for the transfer bounds that one.
 */
const FETCH_TIMEOUT_MS = Number(process.env.ORCH_UPLOAD_FETCH_MS ?? 120_000);

/**
 * The line that opens the list, and that the page reads a message's
 * attachments by (`splitAttached` in src/ui/floor.js; test/floor.mjs holds
 * the two to one spelling). Words an operator would not type as the last
 * paragraph of a message, and that tell the agent what the paths are.
 */
// "Attached by the operator:" since 2026-11-17 (costmo, on QA's note that
// "from the floor" read as a place, wrong for a meeting room). The page
// still reads the old spelling, so messages sent before draw as files.
export const ATTACHED_HEADER = 'Attached by the operator:';

/** Where attachments are kept: beside host.json, or where a suite says. */
export function uploadsDir() {
  return process.env.ORCH_HOST_UPLOADS
    ?? join(dirname(process.env.ORCH_HOST_CONFIG ?? join(homedir(), '.orchestratinator', 'host.json')), 'uploads');
}

/** Claude Code's settings file: the one whose cleanupPeriodDays the files follow. */
function claudeSettings() {
  const home = process.env.ORCH_CLAUDE_HOME ?? process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), '.claude');
  return join(home, 'settings.json');
}

/** Days an attachment is kept: Claude Code's cleanupPeriodDays, 30 when unset, at least 1. */
export function retentionDays(settingsPath = claudeSettings()) {
  let v;
  try { v = JSON.parse(readFileSync(settingsPath, 'utf8'))?.cleanupPeriodDays; } catch { v = undefined; }
  const n = Number(v);
  if (v === undefined || v === null || !Number.isFinite(n)) return DEFAULT_RETENTION_DAYS;
  return Math.max(1, n);
}

/**
 * What a message held for its file is named by on the board (the `delivery`
 * note's text, take() in host/index.js): its words, or for files alone the
 * first file's `<id>/<name>`, which is what the page matches its bubble on
 * (attachMatch) and what the delivering turn's attachment path contains.
 *
 * Another operator's message arrives with the board's "From <name>:" line
 * and a blank line before the words (attributedText, src/floor.js), so one
 * of files alone is that line with nothing after it. That is not words:
 * named by it, the sender's bubble found no note ("sending…", then "not
 * recorded — send again" at 30 s) and the note was drawn as a second
 * bubble (desktop-windows, 13260, 0.19.5). Told from typed words by that
 * shape, the blank line included, which a typed "From me:" does not have.
 */
export function heldNoteText(text, files) {
  const raw = String(text ?? '');
  const words = /^From [^\n]+:\n\n\s*$/.test(raw) ? '' : raw.trim();
  if (words) return words;
  const f = files?.[0];
  return f?.id ? `${f.id}/${f.name}` : String(f?.name ?? '');
}

/**
 * The message as typed: the operator's words, then the list. One path a
 * line, so a name with spaces in it is still one path, and nothing on a line
 * but the path after its dash.
 */
export function withAttachments(text, paths, by = null) {
  if (!paths?.length) return text ?? '';
  // `by`: who attached them, when it was another agent's send_file
  // (board.files), so the list reads "Attached by qa:" rather than claiming
  // the operator did. The page reads either (splitAttached, src/ui/floor.js).
  const who = typeof by === 'string' ? by.replace(/[\r\n:]/g, ' ').trim().slice(0, 80) : '';
  const list = [who ? `Attached by ${who}:` : ATTACHED_HEADER, ...paths.map((p) => `- ${p}`)].join('\n');
  const words = String(text ?? '').trim();
  return words ? `${words}\n\n${list}` : list;
}

const ID_RE = /^[a-z0-9]{8,40}$/;

/**
 * Where a path really is, links followed, whether or not anything is there:
 * realpathSync for what exists, and the same walk by hand for what does not.
 * So sendFile can say "outside your folder" before it looks for the file, and
 * the answer about a path outside is the same whether or not it exists, a
 * link in the folder pointing at nothing included. Null for a ring of links.
 */
function whereItIs(path) {
  // On Windows the system's own answer (realpathSync.native): the JavaScript
  // walk keeps an 8.3 name and the case it was given, and on core-windows' PC
  // "DESKS~1.JSO" in an attachment's folder was read as an attachment, so the
  // record of whose it is was sent; a file named in another case or by its
  // short path was refused (0.19.8, G5 on Windows).
  try { return process.platform === 'win32' ? realpathSync.native(path) : realpathSync(path); } catch { /* not there, or not ours to look at */ }
  const from = resolve(path);
  let at = parse(from).root;
  const parts = from.slice(at.length).split(sep);
  for (let links = 0; parts.length;) {
    const part = parts.shift();
    if (!part || part === '.') continue;
    if (part === '..') { at = dirname(at); continue; }
    const next = join(at, part);
    let to = null;
    try { to = readlinkSync(next); } catch { /* not a link, or not there */ }
    if (to === null) { at = next; continue; }
    if (++links > 40) return null;
    const root = isAbsolute(to) ? parse(to).root : '';
    if (root) at = root;
    parts.unshift(...to.slice(root.length).split(/[\\/]/));
  }
  return at;
}

/**
 * Which desks an attachment was fetched for, kept in its own folder so the
 * sweep takes it with the file. A name that starts with a dot is no
 * attachment's: fetchUpload strips them.
 *
 * A desk here is its folder, and its tag when it is a seat (host/seats.js),
 * not its names: a move to another floor or a rename keeps the folder, and
 * the same name taken by another folder later is another desk. A renamed
 * seat's tag changes, so what it was sent before is no longer its to resend.
 */
const DESKS_FILE = '.desks.json';

const deskId = (desk) => (desk?.cwd ? { folder: whereItIs(desk.cwd), seat: desk.seat ?? null } : null);
const sameDesk = (a, b) => !!a?.folder && !!b?.folder && isUnder(a.folder, b.folder) && isUnder(b.folder, a.folder) && (a.seat ?? null) === (b.seat ?? null);

function desksOf(home) {
  try {
    const v = JSON.parse(readFileSync(join(home, DESKS_FILE), 'utf8'));
    return Array.isArray(v) ? v.filter((d) => typeof d?.folder === 'string' || d?.anyDesk === true) : [];
  } catch { return []; }
}

/**
 * An attachment fetched before 0.19.8 has no record, so after the update
 * even the desk it was sent to would be refused it until the sweep took it
 * (QA on PR #102; costmo, "Keep old files sendable"). So at a host's first
 * start with records, each attachment already here is given one entry,
 * `anyDesk`: any of this host's own desks may send it on, as every desk
 * could before, and a second session (a seat) may not. Once, and never
 * again: the mark in the uploads folder is written after, so an attachment
 * with no record from then on (its record could not be written, noteDesk)
 * stays refused. The folder's time is put back, because the sweep reads it:
 * an old file keeps the day it would have gone. A folder of a fresh install
 * gets the mark too, with nothing to grant. Returns how many were granted.
 */
const GRANTED_MARK = '.desks-recorded';

export function grantOldUploads(dir = uploadsDir()) {
  const mark = join(dir, GRANTED_MARK);
  if (existsSync(mark)) return 0;
  let names = [];
  try { names = readdirSync(dir); } catch { /* none yet: nothing to grant */ }
  let n = 0;
  for (const id of names) {
    if (!ID_RE.test(id)) continue;
    const home = join(dir, id);
    let st;
    try { st = statSync(home); } catch { continue; }
    if (!st.isDirectory() || existsSync(join(home, DESKS_FILE))) continue;
    const tmp = join(home, `${DESKS_FILE}.${randomUUID().slice(0, 8)}.tmp`);
    try {
      writeFileSync(tmp, JSON.stringify([{ anyDesk: true }]), { mode: 0o600 });
      renameSync(tmp, join(home, DESKS_FILE));
      n++;
    } catch { rmSync(tmp, { force: true }); }
    try { utimesSync(home, st.atime, st.mtime); } catch { /* kept from now instead: a later sweep */ }
  }
  mkdirSync(dir, { recursive: true });
  writeFileSync(mark, '');
  return n;
}

/** Put a desk on an attachment's record. One that cannot be written costs the
 *  desk a resend (it is refused), never the message it is arriving with. */
function noteDesk(home, desk) {
  const id = deskId(desk);
  if (!id?.folder) return;
  const have = desksOf(home);
  if (have.some((d) => sameDesk(d, id))) return;
  const tmp = join(home, `${DESKS_FILE}.${randomUUID().slice(0, 8)}.tmp`);
  try {
    writeFileSync(tmp, JSON.stringify([...have, id]), { mode: 0o600 });
    renameSync(tmp, join(home, DESKS_FILE));
  } catch { rmSync(tmp, { force: true }); }
}

/**
 * Whether a desk may send the file at `real`: one in its folder, or an
 * attachment this host fetched for it. The uploads folder is asked first, so
 * a desk whose folder contains it (a home folder) has no other way in.
 */
function mayDeskSend(real, desk) {
  if (!real) return false;
  const uploads = whereItIs(uploadsDir());
  if (uploads && isUnder(real, uploads)) {
    const [id, name, ...deeper] = relative(uploads, real).split(sep);
    if (!ID_RE.test(id ?? '') || !name || name.startsWith('.') || deeper.length) return false;
    const me = deskId(desk);
    return desksOf(join(uploads, id)).some((d) => (d.anyDesk ? !!me?.folder && !me.seat : sameDesk(d, me)));
  }
  const folder = deskId(desk)?.folder;
  return !!folder && isUnder(real, folder);
}

/**
 * Fetch one staged file into `<dir>/<id>/<name>` and return its path. A file
 * already here under that id (a meeting room sent it to two desks on this
 * host, or the message is being sent again) is not fetched twice; its
 * lifetime starts again from now. `desk` ({cwd, seat}) is who it is for, put on
 * the file's record, which is what lets that desk send it on (mayDeskSend).
 *
 * `ask` is the host's way to its board (Host.ask); without one, `url` is asked.
 *
 * Written to a `.part` and renamed, so a fetch cut off halfway never leaves
 * a file the agent could be told about.
 */
export async function fetchUpload({ url, ask = (path, init) => askBoard([url], path, init), token, hostId, file, desk = null, dir = uploadsDir() }) {
  const id = String(file?.id ?? '');
  if (!ID_RE.test(id)) throw new Error('an attachment with no id');
  const name = String(file?.name ?? '').replace(/[\\/]/g, ' ').replace(/^\.+/, '').trim() || 'file';
  const home = join(dir, id);
  const path = join(home, name);
  if (existsSync(path)) {
    const now = new Date();
    try { utimesSync(home, now, now); } catch { /* still there; kept by its old time */ }
    noteDesk(home, desk);
    return path;
  }
  // One file for several desks (a meeting room) is one fetch: since 0.19.4 a
  // slow one no longer holds the line, so a second desk can ask meanwhile.
  let fetching = coming.get(path);
  if (!fetching) {
    fetching = bring({ ask, token, hostId, id, name, home, path }).finally(() => coming.delete(path));
    coming.set(path, fetching);
  }
  await fetching;
  noteDesk(home, desk);
  return path;
}

/** The fetches under way, by the path each will have. */
const coming = new Map();

async function bring({ ask, token, hostId, id, name, home, path }) {
  // Named, as every other failure here is: the desk is told which file, and
  // a bare "EEXIST: … mkdir '<path>'" named none.
  try { mkdirSync(home, { recursive: true }); } catch (err) { throw new Error(`${name} could not be written on this machine (${err.code ?? err.message})`); }
  const part = `${path}.${randomUUID().slice(0, 8)}.part`;
  // Aborted when nothing has arrived for FETCH_TIMEOUT_MS, the answer's
  // headers first and then each chunk of the body; never for taking long.
  // `stalled` ends the wait itself, whatever the abort is heard by: on
  // 2026-12-16 a fetch outlived this limit by minutes, with no word, and
  // every message on the machine waited behind it (docs/agents/attachments.md).
  const ac = new AbortController();
  let stall = null;
  let giveUp;
  const stalled = new Promise((_, reject) => { giveUp = reject; });
  stalled.catch(() => {});
  const arm = () => {
    clearTimeout(stall);
    stall = setTimeout(() => {
      const e = new Error(`nothing arrived for ${Math.round(FETCH_TIMEOUT_MS / 1000)} s`);
      e.name = 'TimeoutError';
      ac.abort(e);
      giveUp(e);
    }, FETCH_TIMEOUT_MS);
  };
  const orStalled = (work) => Promise.race([work, stalled]);
  let fd = null;
  arm();
  try {
    let res;
    try {
      res = await orStalled(ask(`/api/host/upload?host_id=${encodeURIComponent(hostId)}&id=${encodeURIComponent(id)}`, {
        headers: { 'x-orchestratinator-key': token ?? '' },
        signal: ac.signal,
      }));
    } catch (err) {
      throw new Error(`could not reach the board for ${name} (${err.cause?.code ?? err.name ?? err.message})`);
    }
    if (!res.ok) {
      const why = await orStalled(res.json()).then((b) => b?.error).catch(() => null);
      throw new Error(`the board would not give ${name}: ${why ?? res.status}`);
    }
    let got = 0;
    try {
      arm();
      // Written here, a chunk at a time, and not through a write stream. A
      // stream's open waits for one of Node's four file workers, and with all
      // four held it never opens, never fails and never closes, so the abort
      // above ended nothing (reproduced 2026-12-16: the row "with every file
      // worker held" in test:host). The rest of this host writes this way.
      fd = openSync(part, 'wx');
      const body = res.body?.getReader();
      while (body) {
        const { done, value } = await orStalled(body.read());
        if (done) break;
        arm();
        for (let at = 0; at < value.length;) at += writeSync(fd, value, at);
        got += value.length;
      }
      closeSync(fd);
      fd = null;
    } catch (err) {
      throw new Error(`${name} did not arrive whole (${ac.signal.aborted ? ac.signal.reason?.message : err.message})`);
    }
    // Only a length that was declared: Number(null) is 0, and a whole file
    // sent with none (chunked) read as "arrived short (n of 0 bytes)".
    const declared = res.headers.get('content-length');
    const want = declared == null || declared === '' ? NaN : Number(declared);
    // A second guard. Measured on Node 24 (QA, PR #58 Info 3): a body that
    // ends short of its content-length makes fetch itself throw
    // ("terminated"), whether the board closes or drops the socket, so the
    // read above fails first. Kept for a body whose length was not
    // declared or that a proxy rewrote.
    if (Number.isFinite(want) && got !== want) throw new Error(`${name} arrived short (${got} of ${want} bytes)`);
    renameSync(part, path);
    return path;
  } catch (err) {
    ac.abort();
    if (fd !== null) { try { closeSync(fd); } catch { /* closed already */ } }
    rmSync(part, { force: true });
    throw err;
  } finally {
    clearTimeout(stall);
  }
}

/** The most one send_file carries: the board's cap on a staged file. */
export const SEND_MAX_BYTES = 100 * 1024 * 1024;

/**
 * Read a file on this machine for its own desk's send_file and stream it to
 * the board (contract board.files). The path is the agent's: absolute, or
 * relative to the desk's folder, and inside that folder or an attachment this
 * desk was sent. Only a regular file this user can read, of at most SEND_MAX_BYTES; anything else is said to the board in words
 * (POST /api/host/file/fail), which tells the agent that asked. Returns
 * {ok} or {error}.
 */
export async function sendFile({ url, ask = (to, init) => askBoard([url], to, init), token, hostId, transfer, path, cwd, seat = null, maxBytes = SEND_MAX_BYTES }) {
  const headers = { 'x-orchestratinator-key': token ?? '' };
  const fail = async (message) => {
    try {
      await ask('/api/host/file/fail', { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify({ host_id: hostId, transfer, message }), signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
    } catch { /* the board's own wait ends it as slow */ }
    return { error: message };
  };
  const raw = String(path ?? '').trim();
  if (!raw) return fail('no path was named');
  // `~` is the agent's shorthand for home, and no shell is between it and
  // here: `~/notes.md` was read as a folder named `~` inside the desk's
  // folder and answered "does not exist" (0.19.9 N6). Only a leading `~`
  // alone or before a slash; `~bob/x` and `a/~/x` are names. Home is still
  // outside the folder unless the folder holds it, so the check below
  // decides as before.
  const tilde = /^~(?=$|[\\/])/.test(raw) ? resolve(homedir(), raw.slice(1).replace(/^[\\/]+/, '')) : raw;
  const full = isAbsolute(tilde) ? tilde : resolve(cwd || homedir(), tilde);
  const name = basename(full);
  // Only from the desk's own folder or the attachments it was sent (QA, PR #66
  // I4). The agent asking is the desk's own, but its board tools run unasked
  // in a folder the floor took (the bind's mcp__orchestratinator rule), so
  // this never meets Claude Code's Read check, and on a shared building the
  // receiver may be a guest's computer. So the host draws the line itself,
  // on the real path (a link inside the folder pointing out of it is out),
  // and says it to the agent in words.
  //
  // Asked before anything is looked for, so a refusal never says whether the
  // file exists, and from here on only the real path is read: the path as it
  // was given could be pointed somewhere else in between (0.19.8).
  const real = whereItIs(full);
  if (!mayDeskSend(real, { cwd, seat })) {
    return fail(`${raw} is outside ${cwd ? `your folder (${cwd})` : 'your folder'}, so it was not sent; send_file sends a file from your folder or from your attachments`);
  }
  let st;
  try { st = statSync(real); } catch (err) { return fail(err.code === 'ENOENT' ? `${raw} does not exist on this computer` : `${raw} could not be read (${err.code ?? err.message})`); }
  if (st.isDirectory()) return fail(`${raw} is a folder; send one file`);
  if (!st.isFile()) return fail(`${raw} is not a regular file`);
  if (st.size > maxBytes) return fail(`${name} is ${Math.round(st.size / 1048576)} MB, more than the ${Math.round(maxBytes / 1048576)} MB one send carries`);
  // Opened without following a link put there since, and looked at again once
  // open: what is sent is the file that was checked. O_NONBLOCK so a pipe put
  // in its place cannot hold the host. Windows has neither flag.
  const open = () => {
    let fd = null;
    try {
      fd = openSync(real, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
      st = fstatSync(fd);
      if (!st.isFile() || st.size > maxBytes || whereItIs(real) !== real) throw Object.assign(new Error('not the file that was checked'), { code: 'ESTALE' });
    } catch (err) {
      if (fd !== null) closeSync(fd);
      throw err;
    }
    return createReadStream(null, { fd });
  };
  let bytes;
  try { bytes = open(); } catch (err) { return fail(`${raw} could not be read (${err.code ?? err.message})`); }
  const signal = AbortSignal.timeout(FETCH_TIMEOUT_MS);
  try {
    const res = await ask(`/api/host/file?host_id=${encodeURIComponent(hostId)}&transfer=${encodeURIComponent(transfer)}&name=${encodeURIComponent(name)}`, (again) => {
      // The first address's body is spent, so the file is opened anew, looked at as before.
      if (again) { bytes.destroy(); bytes = open(); }
      return { method: 'POST', headers: { ...headers, 'content-type': 'application/octet-stream', 'content-length': String(st.size) }, body: Readable.toWeb(bytes), duplex: 'half', signal };
    });
    if (!res.ok) {
      const why = await res.json().then((b) => b?.error).catch(() => null);
      return { error: `the board would not take ${name}: ${why ?? res.status}` };
    }
    return { ok: true, name, size: st.size };
  } catch (err) {
    return { error: `could not send ${name} to the board (${err.cause?.code ?? err.code ?? err.name ?? err.message})` };
  } finally {
    bytes.destroy();   // closes the file when the request ended before reading it all
  }
}

/**
 * Remove every attachment older than the retention, by its folder's time
 * (set when it was written, and again whenever it is sent again). Returns how
 * many went. Cheap enough for every heartbeat: one readdir and a stat each.
 */
export function sweepUploads({ dir = uploadsDir(), days = retentionDays(), nowMs = Date.now() } = {}) {
  let names;
  try { names = readdirSync(dir); } catch { return 0; }
  let n = 0;
  for (const f of names) {
    if (!ID_RE.test(f)) continue;
    const p = join(dir, f);
    try {
      if (nowMs - statSync(p).mtimeMs > days * DAY_MS) { rmSync(p, { recursive: true, force: true }); n++; }
    } catch { /* gone already */ }
  }
  return n;
}
