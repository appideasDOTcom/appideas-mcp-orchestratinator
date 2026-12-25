/**
 * The public list of add-ons, the board's half (0.20 Stage 2; contract
 * board.addons, "the public list").
 *
 * The list is a repository of add-ons anybody may read:
 * github.com/appideasDOTcom/orchestratinator-add-ons. Its `index.json` says
 * what it holds, and each entry names an archive by size and sha256. The
 * board reads the index and nothing else: an archive is fetched by the
 * owner's computer (host/addons.js), which holds it to the size and the
 * sum the board took from here before a byte of it is unpacked.
 *
 * Three things this file is careful about, since it is the first place the
 * product reads somebody else's words off the network:
 *
 *   where   One address, written below. Nothing in the index, in a request
 *           or in an entry ever names another: an entry's `path` and
 *           `archive` are only checked to be what its id and version make
 *           them, and are then dropped.
 *   when    When the owner opens the list or asks for one of its add-ons,
 *           and once a day while one added from it is there, so a row can
 *           say "Update available" (costmo, 2026-12-24; createDailyRead,
 *           below). A board with none from the list that nobody opens the
 *           list on sends GitHub nothing.
 *   what    512 KB and 10 s at most, no redirect followed, and every
 *           entry read through the rules the repository's own check holds
 *           an add-on to. An entry that fails one is left out and the rest
 *           are listed, so one bad line does not take the list away.
 */
import { validateManifest } from './addon-manifest.js';

/** Where the list is. `ORCH_ADDONS_LIST` in the board's own environment replaces it (listBase). */
export const LIST_BASE = 'https://raw.githubusercontent.com/appideasDOTcom/orchestratinator-add-ons/main';
/** An add-on's own page there, for a person to open: `${LIST_PAGE}/<id>`. Never fetched. */
export const LIST_PAGE = 'https://github.com/appideasDOTcom/orchestratinator-add-ons/tree/main/add-ons';
/** How long a read of the index is kept. */
export const LIST_KEEP_MS = 10 * 60_000;
/** The most an index may be. */
export const LIST_MOST = 512 * 1024;
/** How long the list is given to answer, body and all. */
export const LIST_WAIT_MS = 10_000;
/** How old the last good read is before the daily one is due. */
export const LIST_EVERY_MS = 86_400_000;
/** How long after a daily read that failed before the next. */
export const LIST_RETRY_MS = 60 * 60_000;
/** The most an archive may be; an entry that says more is not listed, and a host fetches no more. */
export const ARCHIVE_MOST = 4 * 1024 * 1024;

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/**
 * The address the list is read from, or null when the environment names
 * one that is not taken.
 *
 * `ORCH_ADDONS_LIST` is for the suites' stand-in and for somebody keeping a
 * list of their own. Plain http is taken for 127.0.0.1 alone: an archive is
 * held to a sum that came over this same line, so a line anybody on the
 * network can write to proves nothing. An address that is not taken means
 * no list, and never the public one: whoever set it meant not to ask
 * GitHub.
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
 * An icon's svg text, by the rules the repository's check holds one to
 * (iconFaults in its tools/addon.mjs). The board draws an icon as an image,
 * where nothing in it runs; these are refused all the same, as they are
 * there, so what the list shows is what its own check would pass.
 */
export function iconInOrder(text) {
  if (typeof text !== 'string') return false;
  if (!/^\s*(<\?xml[^>]*\?>\s*)?<svg[\s>]/i.test(text)) return false;
  if (!/<svg[^>]*\bviewBox\s*=\s*["']0 0 24 24["']/i.test(text)) return false;
  const refused = [
    /<script[\s>/]/i, /<foreignObject[\s>/]/i, /<text[\s>/]/i, /<image[\s>/]/i, /<a[\s>/]/i, /<style[\s>/]/i,
    /<!(DOCTYPE|ENTITY)/i, /\son[a-z]+\s*=/i, /\b(xlink:)?href\s*=\s*["'](?!#)/i, /url\(\s*["']?(?!#)/i,
  ];
  return !refused.some((re) => re.test(text));
}

/**
 * One entry of index.json as the board keeps it, or null when it is not
 * one the list's own tools could have written.
 *
 * Its words (id, name, version, description, author, licence, sites, the
 * version of the app it needs) go through the manifest's validator, the
 * one file the board, the host and the repository all carry, by way of a
 * manifest made of them: so a name too long for a row, or an id that is
 * not one, is refused here by the same line that refuses it in a folder.
 * The view in that manifest is only there because a manifest must have a
 * server or a view; the entry's own `server` and `view` are read below.
 */
export function listEntry(e) {
  if (!isObject(e)) return null;
  const icon = e.icon === null || e.icon === undefined ? null : e.icon;
  if (icon !== null && !iconInOrder(icon)) return null;
  const v = validateManifest({
    manifest_version: 1, id: e.id, name: e.name, version: e.version, description: e.description, author: e.author,
    ...(e.license !== undefined && e.license !== null ? { license: e.license } : {}),
    ...(e.compatibility !== undefined && e.compatibility !== null ? { compatibility: e.compatibility } : {}),
    ...(e.sites !== undefined ? { sites: e.sites } : {}),
    ...(icon !== null ? { icon: 'icon.svg' } : {}),
    view: { entry_point: 'view.html', scope: 'board' },
  }, icon !== null ? { view: 0, icon: Buffer.byteLength(icon, 'utf8') } : undefined);
  if (!v.ok) return null;
  const m = v.manifest;
  if (typeof e.server !== 'boolean' || typeof e.view !== 'boolean' || (!e.server && !e.view)) return null;
  if (!Number.isInteger(e.tools) || e.tools < 0 || e.tools > 40 || (!e.server && e.tools !== 0)) return null;
  if (!Number.isInteger(e.size) || e.size < 1 || e.size > ARCHIVE_MOST) return null;
  if (typeof e.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(e.sha256)) return null;
  // Checked and not kept: the address of an archive is made from the id and
  // the version, by the computer that fetches it, and from nothing said here.
  if (e.archive !== `${m.id}-${m.version}.tgz` || e.path !== `add-ons/${m.id}`) return null;
  return {
    id: m.id, name: m.name, version: m.version, description: m.description, author: m.author,
    icon, sites: m.sites ?? [], server: e.server, tools: e.tools, view: e.view,
    compatibility: m.compatibility ?? null, size: e.size, sha256: e.sha256,
  };
}

/** A body read to `most` bytes: its bytes, or null when it is longer. Nothing past the limit is kept, and the rest is not waited for. */
async function bodyUpTo(res, most) {
  const reader = res.body?.getReader();
  if (!reader) return Buffer.alloc(0);
  const parts = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > most) { reader.cancel().catch(() => {}); return null; }
    parts.push(value);
  }
  return Buffer.concat(parts);
}

/**
 * The board's reader of the index. `get()` answers `{ entries: Map(id ->
 * entry), at }` or `{ code: 'list_unreachable' | 'list_invalid' }`.
 *
 * A read that worked is kept LIST_KEEP_MS; one that did not is not kept,
 * so the next ask reads again. Two asks at once share one read. `onRead`
 * hears of each read that worked, and `onDrop` that the copy was let go.
 * `now`, `fetchImpl` and `waitMs` are a test's.
 */
export function createAddonList({ env = process.env, version = null, fetchImpl = (...a) => fetch(...a), now = Date.now, waitMs = LIST_WAIT_MS, onRead = () => {}, onDrop = () => {} } = {}) {
  let kept = null;
  let reading = null;

  async function read() {
    const base = listBase(env);
    const unreachable = (saw) => {
      // What was seen, and nothing guessed from it.
      console.error(`[orchestratinator] add-ons list: ${saw}`);
      return { code: 'list_unreachable' };
    };
    if (!base) return unreachable('ORCH_ADDONS_LIST is not an https address (or http://127.0.0.1), so no list is read');
    let body = null;
    try {
      // One GET with nothing of the board's in it but which version asks,
      // as the update check says it (src/updates.js). `manual`: a redirect
      // is an answer that is not the list, and is not gone after.
      const res = await fetchImpl(`${base}/index.json`, { redirect: 'manual', signal: AbortSignal.timeout(waitMs), headers: { 'user-agent': `appideas-orchestratinator/${version ?? '0'}` } });
      if (res.status !== 200) {
        res.body?.cancel().catch(() => {});
        return unreachable(`index.json answered ${res.status}`);
      }
      body = await bodyUpTo(res, LIST_MOST);
    } catch (err) {
      return unreachable(`index.json could not be read (${err?.cause?.code ?? err?.name ?? 'Error'})`);
    }
    if (body === null) return { code: 'list_invalid' };
    let obj = null;
    try { obj = JSON.parse(body.toString('utf8')); } catch { return { code: 'list_invalid' }; }
    if (!isObject(obj) || obj.index !== 1 || !Array.isArray(obj.addons)) return { code: 'list_invalid' };
    const entries = new Map();
    // An id said twice is listed once, as its first line: which archive a
    // second line means is not something to choose between.
    for (const e of obj.addons) { const entry = listEntry(e); if (entry && !entries.has(entry.id)) entries.set(entry.id, entry); }
    return { entries, at: now() };
  }

  function get({ fresh = false } = {}) {
    if (!fresh && kept && now() - kept.at < LIST_KEEP_MS) return Promise.resolve(kept);
    reading ??= read().then((r) => { reading = null; if (r.entries) { kept = r; onRead(r); } return r; }, (err) => { reading = null; throw err; });
    return reading;
  }

  /** The copy is let go: the next ask reads the list again. */
  function drop() { kept = null; onDrop(); }

  /**
   * One entry, for a read of it: `{ entry }`, `{ code }` when the list
   * cannot be read, or `{ gone: true }` when the list does not hold it.
   * "Does not hold it" is never said of a copy read for somebody earlier:
   * the list is read again for this ask first, and the copy is then let go.
   */
  async function entryOf(id) {
    const before = kept;
    let r = await get();
    if (r.code) return r;
    if (!r.entries.has(id) && r === before) r = await get({ fresh: true });
    if (r.code) return r;
    if (r.entries.has(id)) return { entry: r.entries.get(id) };
    drop();
    return { gone: true };
  }

  return { get, drop, entryOf, held: () => kept };
}

/**
 * The daily read: what makes a row in Settings say "Update available" with
 * nobody having opened the list.
 *
 * `wanted()` is whether to read at all: an add-on added from the list is
 * there, and the owner has not turned the daily check off. `lastAt()` is
 * when the list was last read well, by anybody, across restarts: opening
 * the list counts, so an owner who has just looked is not followed by a
 * second read. A last read in the future is a clock that was put back, and
 * is read as none.
 *
 * `ORCH_ADDONS_LIST_EVERY_MS` shortens the day for a suite or a walk, and
 * the look and the wait after a failure with it. Nothing in an owner's
 * copy sets it.
 */
export function createDailyRead({ list, wanted, lastAt, env = process.env, now = Date.now }) {
  const said = Number(env.ORCH_ADDONS_LIST_EVERY_MS);
  const every = said > 0 ? Math.max(1000, said) : LIST_EVERY_MS;
  const retry = Math.min(LIST_RETRY_MS, every);
  const look = Math.min(10 * 60_000, every);
  let failedAt = null;

  /** One look: true when it read the list, whatever came of it. */
  async function tick() {
    if (!wanted()) return false;
    const t = now();
    const at = lastAt();
    if (at && at <= t && t - at < every) return false;
    if (failedAt !== null && failedAt <= t && t - failedAt < retry) return false;
    const r = await list.get({ fresh: true });
    failedAt = r.code ? t : null;
    return true;
  }

  /** Soon after start, for a board that was off when it was due, then on the clock. */
  function start() {
    const go = () => tick().catch((err) => console.warn(`[orchestratinator] add-ons list, daily read: ${err.message}`));
    setTimeout(go, Math.min(look, 30_000)).unref();
    setInterval(go, look).unref();
  }

  return { tick, start, every, retry, look };
}
