/**
 * Add-ons, the board's half (0.20; contract board.addons).
 *
 * An add-on is a folder on the owner's computer. The board never reads that
 * folder: the host beside it does, and the board asks the host. So every
 * route here that needs the computer is a question put on the host's work
 * queue (one kind, `addon`, with an `op`) and an HTTP answer held until the
 * host's event comes back, the way the folder picker asks (`browse`), except
 * that the page waits on the one request instead of polling a second route:
 * each answer here is for one click, and nothing else reads it.
 *
 * What the board keeps is the row (src/db.js, `addons`): the manifest, the
 * icon and the view, and what the owner chose. What it keeps only in memory:
 * each add-on's state as its host last said it, and a sensitive value for
 * the seconds between the owner's request and the host taking it.
 *
 * Owner only. The wall is GUEST_DENY in src/relay.js, ahead of every route,
 * as it is for /api/admin; there is deliberately no second check in the
 * routes, so the suite's guest rows prove that wall and not a stand-in for it.
 */
import express from 'express';
import { randomBytes } from 'node:crypto';
import { validateManifest, saysOf, hostOfSite } from './addon-manifest.js';
import { createAddonList, createDailyRead, LIST_PAGE } from './addon-list.js';
import { nameOf } from './relay.js';
import { SERVER_CHANNEL } from './auth.js';

/** What /health says a board with these routes has (`addons`), whatever its version reads. */
export const ADDONS_API = 1;

/** Every path of these routes, and the host's door for a sensitive value: where a request's body may hold one (src/server.js). */
export const ADDON_PATHS = /^\/api\/(addons|host\/addon-secret)(\/|$)/;

/** How long a route waits for its host's answer before 504 addon_host_silent. The host's own limit on a call is 30 s. */
export const ADDON_WAIT_MS = Number(process.env.ORCH_ADDON_WAIT_MS) > 0 ? Number(process.env.ORCH_ADDON_WAIT_MS) : 35_000;
/** How long a sensitive value waits in memory for its host to take it. */
export const ADDON_TAKE_MS = Number(process.env.ORCH_ADDON_TAKE_MS) > 0 ? Number(process.env.ORCH_ADDON_TAKE_MS) : 10 * 60_000;

/**
 * Written first into every view (contract, "the view > how it is shown";
 * measured in Chrome 159 and Electron 45, docs/.private/0.20.md M2): with
 * it a frame's fetch, image and WebSocket make no request at all.
 */
export const VIEW_CSP = '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'unsafe-inline\'; style-src \'unsafe-inline\'; img-src data:">';

/**
 * A view's file as its frame gets it. The policy goes ahead of every byte of
 * the author's, not into their <head>: a browser applies a meta policy from
 * where it stands onward, so a script written above it would run without one,
 * and looking for "the head" in a file somebody else wrote is a parse this
 * could get wrong. An author's own policy further down can only narrow ours.
 * The doctype in front is the board's too: a <meta> ahead of the author's
 * doctype would otherwise put every view in quirks mode.
 */
export const viewHtml = (view) => `<!doctype html>${VIEW_CSP}${view ?? ''}`;

/** The states a host can say (contract, GET /api/addons); the board lays its own four over them. */
export const HOST_STATES = ['missing', 'needs_setting', 'secret_waiting', 'checking', 'not_answering', 'refused', 'unreachable', 'ok'];

/**
 * An add-on's tool as Claude Code names it, mcp__addon-<id>__<tool>, read
 * into its two parts, or null for any other tool. An id has no underscore,
 * so the first "__" after it is the join whatever the tool is called.
 */
export function addonTool(name) {
  const m = /^mcp__addon-([a-z][a-z0-9-]{0,23})__([a-z0-9_]{1,40})$/.exec(typeof name === 'string' ? name : '');
  return m ? { id: m[1], tool: m[2] } : null;
}

/** Whether version `have` is `need` or later, each three numbers. Unreadable on either side is yes: nothing is refused on a guess. */
export function versionAtLeast(have, need) {
  const parts = (v) => { const m = /^(\d+)\.(\d+)\.(\d+)/.exec(String(v ?? '')); return m ? m.slice(1).map(Number) : null; };
  const a = parts(have); const b = parts(need);
  if (!a || !b) return true;
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return true;
}

/**
 * The first version of the board that has add-ons. A board running this
 * code has them, so it is at least this, whatever its own version reads:
 * a development tree keeps the last release's number until the next one
 * is named, and an add-on written for ">=0.20.0" (the public template
 * says exactly that) was refused by every such board as needing a later
 * one, so nobody could add the template to the board it was written on.
 */
export const ADDONS_SINCE = '0.20.0';

/**
 * The board version a manifest asks for, when this board is older than it;
 * else null. This board is the later of its own version and ADDONS_SINCE.
 * Once its version is 0.20.0 or later that is its own version, and the
 * constant changes nothing.
 */
export function needsBoard(manifest, version) {
  const need = String(manifest?.compatibility?.orchestratinator ?? '').replace(/^>=/, '');
  const have = version && !versionAtLeast(version, ADDONS_SINCE) ? ADDONS_SINCE : version;
  return need && have && !versionAtLeast(have, need) ? need : null;
}

/** A state as a host said it, cut to the contract's fields; null when it names no code the board knows. */
export function cleanState(s, manifest = null) {
  if (!s || typeof s !== 'object' || !HOST_STATES.includes(s.code)) return null;
  const out = { code: s.code };
  const field = nameOf(s.field);
  if (field && Object.prototype.hasOwnProperty.call(manifest?.user_config ?? {}, field)) out.field = field;
  const host = hostOfSite(s.host);
  if (host) out.host = host;
  // The host has already blanked every saved value out of this and cut it;
  // cut again here, so nothing longer is kept or sent whatever a host does.
  if (typeof s.said === 'string' && s.said.trim()) out.said = s.said.trim().slice(0, 160);
  return out;
}

const has = (o, k) => Object.prototype.hasOwnProperty.call(o ?? {}, k);
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const bytes = (text) => Buffer.byteLength(text, 'utf8');

/** Why a value does not fit its setting (true), by the manifest's own rules for a default. */
function badValue(setting, value) {
  if (setting.type === 'boolean') return typeof value !== 'boolean';
  if (setting.type === 'number') return !(typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= Number.MAX_SAFE_INTEGER);
  if (typeof value !== 'string' || [...value].length > 500) return true;
  return !!setting.options && !setting.options.includes(value);
}

export function createAddons({ store, live, auth, version = null, hostHere = () => false, hostOwn = () => null, dailyCheck = () => true, env = process.env }) {
  const router = express.Router();
  /** floor id -> the name the page draws for it, for every floor on the board (never the board's own rows). */
  const floorNames = () => {
    const titles = store.floorTitles?.() ?? new Map();
    return new Map(store.listAllChannels().filter((c) => c !== SERVER_CHANNEL).map((c) => [c, titles.get(c) ?? c]));
  };
  /**
   * Every route here runs inside this. Express 4 does not catch what an
   * async handler throws, and Node ends the process on it; and what a plain
   * handler throws Express answers with a page that prints the error.
   * The log line is the error's kind and where, never its message: a
   * message can quote a value, and one of these routes carries a secret.
   */
  const held = (fn) => (req, res) => Promise.resolve().then(() => fn(req, res)).catch((err) => {
    console.error(`[orchestratinator] add-ons ${req.method} ${req.path} failed: ${err?.name ?? 'Error'}${String(err?.stack ?? '').split('\n').slice(1, 3).join('')}`);
    if (!res.headersSent) res.status(500).json({ error: 'addon_failed', code: 'addon_failed' });
  });

  /** id -> the state its host last said. Memory only: a host says it again in every sync's answer. */
  const states = new Map();
  /** req -> who is waited on. Kept past a route's own wait, because a late answer still says things worth keeping (a secret saved, a state). */
  const waiting = new Map();
  /**
   * take -> a sensitive value on its way to the owner's computer.
   *
   * Why this is not simply part of the work item, like every other thing a
   * host is asked: the work queue is a table (host_outbox), so a value put
   * in a payload would be in the database file, in its WAL, and in any copy
   * of either, for as long as the row lasted. Memory is the one place on the
   * board a value can wait and leave no trace. So the queue carries the
   * setting's name and a random `take`, and the host comes for the value
   * with that, once (POST /api/host/addon-secret). A board that restarts in
   * between has forgotten it; the host's fetch is then refused, it says so,
   * and the row goes on reading needs_setting, which is true.
   */
  const takes = new Map();
  /** host -> what its last sync said, and to which run of it. */
  const synced = new Map();
  /** "host\npath" -> the add-on a read found there, for the add that follows it. One read from the list is "host\nlist:<id>", with the entry it was read by. */
  const reads = new Map();

  const prune = () => {
    const now = Date.now();
    for (const [k, t] of takes) if (now - t.at > ADDON_TAKE_MS) takes.delete(k);
    for (const [k, w] of waiting) if (now - w.at > Math.max(ADDON_TAKE_MS, ADDON_WAIT_MS * 2)) waiting.delete(k);
    while (takes.size > 200) takes.delete(takes.keys().next().value);
    while (waiting.size > 1000) waiting.delete(waiting.keys().next().value);
    while (reads.size > 50) reads.delete(reads.keys().next().value);
  };

  /** Put one question to a host. Resolves with its event, or null when the wait ran out. */
  function ask(hostId, op, payload = {}, { wait = true, note = {} } = {}) {
    prune();
    const req = randomBytes(12).toString('hex');
    const entry = { hostId, op, at: Date.now(), resolve: null, ...note };
    waiting.set(req, entry);
    const answer = wait ? new Promise((resolve) => {
      const timer = setTimeout(() => { entry.resolve = null; resolve(null); }, ADDON_WAIT_MS);
      entry.resolve = (ev) => { clearTimeout(timer); entry.resolve = null; resolve(ev); };
    }) : Promise.resolve(null);
    store.enqueueHostWork(hostId, '*', '*', 'addon', { req, op, ...payload });
    live.wake(hostId);
    return answer;
  }

  /* ───────────────────── rows, as they are read ───────────────────── */

  const hostRows = () => new Map(store.listHosts().map((h) => [h.host_id, h]));
  /** Whether a host is the owner's, here, and runs add-ons. */
  const hostCan = (h) => !!h && !h.operator && hostHere(h) && store.hostAddons(h.host_id) > 0;

  /** A row's floors as they are named now: a renamed floor by its new id, one that is gone left out. */
  const floorsNow = (row) => {
    const here = floorNames();
    const out = [];
    for (const f of row.floors) {
      const now = store.resolveAlias?.(f, null)?.channel ?? f;
      if (here.has(now) && !out.includes(now)) out.push(now);
    }
    return out;
  };

  /**
   * The state the page draws: the first that applies, in the contract's
   * order. The board's four come first because each means the host's own
   * word is not to be read: the add-on is not to run at all, or nobody is
   * there to say, or what is there cannot say.
   */
  function stateOf(row, hosts = hostRows()) {
    const needs = needsBoard(row.manifest, version);
    if (needs) return { code: 'needs_board', needs };
    if (!row.on) return { code: 'off' };
    const h = hosts.get(row.host_id);
    if (!h || !hostHere(h)) return { code: 'waiting_host' };
    if (h.operator || !(store.hostAddons(h.host_id) > 0)) return { code: 'host_old' };
    // Nothing said yet (the board has just started, or the add was a moment
    // ago): its host is asked at once in both cases, so "checking" is true.
    return states.get(row.id) ?? { code: 'checking' };
  }

  const icons = new Map();
  /** icon.svg as an address an <img> can draw. An image, so nothing in it runs. */
  function iconUri(svg) {
    if (typeof svg !== 'string' || !/<svg[\s>]/i.test(svg)) return null;
    let uri = icons.get(svg);
    if (!uri) {
      uri = `data:image/svg+xml;base64,${Buffer.from(svg, 'utf8').toString('base64')}`;
      if (icons.size > 64) icons.clear();
      icons.set(svg, uri);
    }
    return uri;
  }

  /** The settings a manifest asks for, in the order it writes them, with what is saved. A sensitive one never carries a value. */
  function settingsOf(manifest, saved = {}, secretKeys = []) {
    return Object.entries(manifest.user_config ?? {}).map(([key, s]) => {
      const sensitive = !!s.sensitive;
      const set = sensitive ? secretKeys.includes(key) : has(saved, key);
      return {
        key, type: s.type, title: s.title, description: s.description ?? null, required: !!s.required,
        ...(s.options ? { options: s.options } : {}),
        sensitive, set,
        ...(sensitive ? {} : { value: has(saved, key) ? saved[key] : s.default ?? null }),
        ...(s.help_url ? { help_url: s.help_url } : {}),
        ...(s.help_label ? { help_label: s.help_label } : {}),
      };
    });
  }

  /** What the Add screen and a row both draw from a manifest. */
  const facts = (manifest, icon) => ({
    id: manifest.id, name: manifest.name, version: manifest.version, description: manifest.description, author: manifest.author,
    icon: iconUri(icon),
  });

  /** The floors a person can choose now: every floor of the board but one put away (the page's own list of them). */
  const openFloors = () => {
    const away = new Set(store.listChannelFlags().filter((f) => f.archived_at).map((f) => f.channel));
    return [...floorNames().keys()].filter((c) => !away.has(c));
  };

  /**
   * Working, and on no floor anybody can choose, while the board has one
   * (the designer's rule, 0.20): its tools reach no agent and a view that
   * works on one floor has none to show, and nothing on the row said so.
   * It happens to whoever adds an add-on before making a team: added on a
   * board with no floors, it is on none, and it is never put on a new
   * floor by itself, since that would give its tools to agents nobody
   * chose. Said once here for the row in Settings ("Choose a floor") and
   * the view's window (its cover), so the two cannot disagree.
   *
   * Only of one that is working: every other state's line comes first,
   * Off included. Not of one with neither tools nor a floor's view (a
   * view for the whole board works with no floor). Not on a board with no
   * floor at all: there is nothing to choose.
   */
  function needsFloor(row, state) {
    if (state.code !== 'ok' || row.all_floors) return false;
    const m = row.manifest;
    if (!saysOf(m).some((s) => s.kind === 'tools') && m.view?.scope !== 'floor') return false;
    const open = openFloors();
    return open.length > 0 && !floorsNow(row).some((f) => open.includes(f));
  }

  function rowOut(row, hosts = hostRows()) {
    const m = row.manifest;
    const h = hosts.get(row.host_id);
    const state = stateOf(row, hosts);
    return {
      ...facts(m, row.icon),
      on: row.on, all_floors: row.all_floors, floors: floorsNow(row),
      computer: h?.name ?? row.host_id, host_id: row.host_id,
      // On the board's own computer, where the board can tell which that
      // is (hostOwn): the one a page may call "this computer". Absent on
      // every other, and on all when it cannot tell.
      ...(hostOwn() === row.host_id ? { here: true } : {}),
      says: saysOf(m),
      settings: settingsOf(m, row.settings, row.secret_keys),
      state,
      // Added from the public list: "Add again…" downloads it again, since
      // the person who added it that way has no folder of it to choose.
      ...(row.source === `list:${row.id}` ? { listed: true } : {}),
      ...(needsFloor(row, state) ? { needs_floor: true } : {}),
      view: m.view ? { scope: m.view.scope } : null,
      // A newer version in the public list, from the board's last read of
      // it, however long ago: a row is never a reason to ask the list
      // anything. Absent until the owner has opened the list on this run
      // of the board, and whenever a press of Update would be refused.
      ...(updateOf(row) ? { update: updateOf(row) } : {}),
    };
  }

  /**
   * Whether the list's entry is an update this row can take: only of one
   * added from the list (a folder's copy is its author's own, and writing
   * the list's over it would lose their work), only a newer version, only
   * one this board is not too old for, and only while the computer it is
   * on fetches from the list. Said once here, for the list's row and for
   * the row in Settings: neither offers a press that would be refused.
   */
  const canUpdate = (row, e) => !!row && row.source === `list:${e.id}` && !versionAtLeast(row.manifest.version, e.version)
    && !needsBoard(e, version) && store.hostAddonsList(row.host_id) > 0;
  /** The version a row could be updated to, by the board's last read of the list (seen), or null. */
  const updateOf = (row) => { const e = seen.entries.get(row.id); return e && canUpdate(row, e) ? e.version : null; };

  /* ───────────────────── what a host is told ───────────────────── */

  /** Every row of one host, as `sync` carries them. Plain settings only: the host has the others already. */
  const syncList = (hostId) => store.listAddons({ view: false }).filter((r) => r.host_id === hostId).map((r) => ({
    // An add-on that asks for a newer board is not run on this one.
    id: r.id, on: r.on && !needsBoard(r.manifest, version), all_floors: r.all_floors, floors: floorsNow(r), settings: r.settings,
  }));

  /** Tell a host its rows, all of them: what it holds that is not in the list is no longer added. */
  function sync(hostId, { wait = false, boot = undefined } = {}) {
    const list = syncList(hostId);
    synced.set(hostId, { boot: boot !== undefined ? boot : synced.get(hostId)?.boot ?? null, sig: JSON.stringify(list) });
    return ask(hostId, 'sync', { addons: list }, { wait });
  }

  /**
   * A host has registered. Its word on add-ons is kept, and it is told its
   * rows when it has not been told them as they now stand: a new run of the
   * host, a board that has restarted, or rows a restore changed under it.
   *
   * With no row for it, and none it was ever told of, nothing is asked:
   * a board nobody has added an add-on to sends a host exactly what 0.19.12
   * did. A guest's host never has the capability, whatever it says.
   */
  function noteHost(hostId, body, relayed) {
    const said = body?.addons === true ? 1 : Number.isInteger(body?.addons) && body.addons > 0 ? body.addons : 0;
    const n = relayed ? 0 : said;
    if (store.hostAddons(hostId) !== n) store.setHostAddons(hostId, n);
    // Whether it also fetches from the public list (`addons_list`, Stage 2):
    // said beside `addons`, and never kept of a host that runs no add-ons.
    const lists = n && (body?.addons_list === true || (Number.isInteger(body?.addons_list) && body.addons_list > 0)) ? 1 : 0;
    if (store.hostAddonsList(hostId) !== lists) store.setHostAddonsList(hostId, lists);
    // A host that does not say the capability has been told nothing, whatever
    // an earlier build of it was told: when it says it again it is told afresh.
    if (!n) { synced.delete(hostId); return; }
    const boot = nameOf(body?.boot);
    const list = syncList(hostId);
    const last = synced.get(hostId);
    // With no rows and nothing ever told, nothing is sent (M6: a board with no
    // add-on does no add-on work). The run is still noted, so the first add's
    // own sync is not said a second time at this run's next registration.
    if (!list.length && (!last || last.sig === '[]')) { synced.set(hostId, { boot, sig: '[]' }); return; }
    if (last && last.boot === boot && last.sig === JSON.stringify(list)) return;
    sync(hostId, { boot });
  }

  /** Keep what a host said of one of its own add-ons. */
  function noteState(hostId, id, state) {
    const row = id ? store.getAddon(id) : null;
    if (!row || row.host_id !== hostId) return null;
    const clean = cleanState(state, row.manifest);
    if (clean) states.set(row.id, clean);
    return clean;
  }

  /**
   * A host's `addon` or `addon-state` event (applyHostEvent in src/floor.js).
   * An answer is taken only from the host that was asked. What it says that
   * outlives the request (a state, a secret now saved) is kept whether or
   * not a route is still waiting; the rest goes to the route and nowhere else.
   */
  function applyEvent(hostId, ev) {
    if (nameOf(ev?.type) === 'addon-state') return !!noteState(hostId, nameOf(ev.id), ev.state);
    const req = nameOf(ev?.req);
    const w = req ? waiting.get(req) : null;
    if (!w || w.hostId !== hostId) return false;
    waiting.delete(req);
    const ok = ev.ok !== false;
    if (w.op === 'sync' && ok && Array.isArray(ev.states)) {
      for (const s of ev.states) noteState(hostId, nameOf(s?.id), s?.state);
    }
    if ((w.op === 'check' || w.op === 'call') && ev.state) noteState(hostId, w.id, ev.state);
    if (w.op === 'secret' && ok && Array.isArray(ev.set)) {
      const row = store.getAddon(w.id);
      if (row && row.host_id === hostId) {
        // Only keys that were sent, and only settings this manifest marks sensitive.
        const saved = ev.set.map(nameOf).filter((k) => k && w.keys.includes(k) && row.manifest.user_config?.[k]?.sensitive && has(row.manifest.user_config, k));
        if (saved.length) store.setAddon(row.id, { secret_keys: [...new Set([...row.secret_keys, ...saved])] });
      }
    }
    // A folder the host copied for a route that has stopped waiting: no row
    // was made for it, and the whole list is what tells the host so.
    if (w.op === 'add' && ok && !w.resolve) sync(hostId);
    w.resolve?.(ev);
    return true;
  }

  /* ───────────────────── answers ───────────────────── */

  // A code is the promise (contract board.mobile.errors); the board adds no
  // sentence of its own here, so `error` carries the code as the contract
  // writes it, and `code` says it again where every other route has it.
  const refuse = (res, status, code, more = {}) => res.status(status).json({ error: code, code, ...more });
  const bad = (res, field) => refuse(res, 400, 'bad_request', { field });
  const silent = (res) => refuse(res, 504, 'addon_host_silent');

  /** The host a read or an add names, or the refusal already sent. */
  function hostFor(req, res) {
    const hostId = nameOf(req.body?.host_id);
    if (!hostId) { bad(res, 'host_id'); return null; }
    const h = hostRows().get(hostId);
    // Another person's computer: an owner cannot put a program on it.
    if (h?.operator) { refuse(res, 403, 'host_not_yours'); return null; }
    if (!h || !hostHere(h)) { refuse(res, 409, 'no_host', { computer: h?.name ?? hostId }); return null; }
    if (!(store.hostAddons(hostId) > 0)) { refuse(res, 409, 'host_old', { computer: h.name }); return null; }
    return h;
  }

  function rowFor(id, res) {
    const row = nameOf(id) ? store.getAddon(nameOf(id)) : null;
    if (!row) { if (!nameOf(id)) bad(res, 'id'); else refuse(res, 404, 'addon_unknown'); return null; }
    return row;
  }

  /** `floors` off a request: "all", or floors that are on the board. Null when it is neither. */
  function floorsIn(v) {
    if (v === 'all') return { all_floors: true, floors: [] };
    if (!Array.isArray(v)) return null;
    const here = floorNames();
    const out = [];
    for (const f of v) {
      const name = nameOf(f);
      const now = name ? store.resolveAlias?.(name, null)?.channel ?? name : null;
      if (!now || !here.has(now)) return null;
      if (!out.includes(now)) out.push(now);
    }
    return { all_floors: false, floors: out };
  }

  /** What a host's read or add found, checked again here: the manifest, and what the board will keep of its files. */
  function found(ev, { files = false } = {}) {
    const text = (v) => (typeof v === 'string' ? v : null);
    const icon = text(ev.icon);
    const view = text(ev.view);
    const said = isObject(ev.sizes) ? ev.sizes : null;
    // A read says each file's size; an add hands over the two files the
    // board keeps, and those are measured here, as they arrived. The
    // connector never comes to the board: its size is the host's word, and a
    // host that sends none has checked it with this same validator.
    const sizes = files
      ? { connector: said ? said.connector : 0, view: view === null ? null : bytes(view), icon: icon === null ? null : bytes(icon) }
      : said ? { connector: said.connector, view: said.view, icon: icon === null ? said.icon : bytes(icon) } : undefined;
    const v = validateManifest(ev.manifest, sizes);
    return v.ok ? { manifest: v.manifest, icon: v.manifest.icon ? icon : null, view: v.manifest.view ? view : null, source: nameOf(ev.source) } : { fault: v.fault };
  }

  /** Why this board will not take a manifest that is itself in order, as the refusal's body; else null. */
  function unwelcome(manifest) {
    const needs = needsBoard(manifest, version);
    if (needs) return ['addon_needs_board', { name: manifest.name, needs }];
    // Two rows, and two permission prompts, reading the same could not be told apart.
    const taken = store.listAddons({ view: false }).some((r) => r.id !== manifest.id && String(r.manifest.name ?? '').toLowerCase() === manifest.name.toLowerCase());
    return taken ? ['addon_name_taken', { name: manifest.name }] : null;
  }

  // `addon_host_cannot` is a host's own "I run no add-ons", with why in its
  // detail (seams in host/addons.js): a host that registered as able and
  // then could not make its folder or reach its place for sensitive
  // settings. It was sent on as addon_invalid, which says the folder that
  // was chosen is at fault. Any other word a host uses still is.
  const HOST_REFUSALS = ['addon_none', 'addon_invalid', 'addon_changed', 'addon_host_cannot'];
  /** A host's refusal of a read or an add, sent on. */
  const hostRefusal = (res, ev) => refuse(res, 409, HOST_REFUSALS.includes(ev.error) ? ev.error : 'addon_invalid', typeof ev.detail === 'string' && ev.detail ? { detail: ev.detail.slice(0, 300) } : {});

  /* ───────────────────── the eight routes ───────────────────── */

  // A CSRF lock, as on every route that changes the board (auth.adminGuard):
  // the reads too, since a list of what is installed and a view's html are
  // the owner's alone.
  router.use('/api/addons', auth.adminGuard);
  // server.js already says no-store for all of /api; said here as well
  // because the contract promises it of these answers by name.
  router.use('/api/addons', (_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });

  router.get('/api/addons', held((_req, res) => {
    const hosts = hostRows();
    res.json({
      addons: store.listAddons({ view: false }).map((r) => rowOut(r, hosts)),
      // Where an add-on can be added now: the owner's own computers that are
      // here and run them. Never a guest's (`operator`). `list: true` on one
      // that also fetches from the public list (`addons_list`), and absent on
      // one that does not: a page draws the list's Add only where it would
      // not be answered host_old.
      // `here: true` on the board's own computer, as on a row (rowOut).
      can_add: [...hosts.values()].filter(hostCan).map((h) => ({ host_id: h.host_id, name: h.name, ...(hostOwn() === h.host_id ? { here: true } : {}), ...(store.hostAddonsList(h.host_id) > 0 ? { list: true } : {}) })),
    });
  }));

  router.post('/api/addons/read', held(async (req, res) => {
    if (req.body?.list !== undefined) return listRead(req, res);
    const h = hostFor(req, res);
    if (!h) return undefined;
    const path = nameOf(req.body?.path);
    if (!path || !/^(\/|[A-Za-z]:[\\/])/.test(path)) return bad(res, 'path');
    const ev = await ask(h.host_id, 'read', { path });
    if (!ev) return silent(res);
    if (ev.ok === false) return hostRefusal(res, ev);
    const f = found(ev);
    if (f.fault) return refuse(res, 409, 'addon_invalid', { detail: f.fault });
    const no = unwelcome(f.manifest);
    if (no) return refuse(res, 409, no[0], no[1]);
    const was = store.getAddon(f.manifest.id);
    const same = !!was && was.host_id === h.host_id && !!was.source && was.source === f.source;
    reads.delete(`${h.host_id}\n${path}`);
    reads.set(`${h.host_id}\n${path}`, { id: f.manifest.id, manifest: f.manifest });
    return res.json({
      ...facts(f.manifest, f.icon),
      says: saysOf(f.manifest),
      // On a replace, what will be kept: plain values always, sensitive ones only from the same source.
      settings: settingsOf(f.manifest, was ? keptSettings(f.manifest, was.settings) : {}, was && same ? was.secret_keys : []),
      view: f.manifest.view ? { scope: f.manifest.view.scope } : null,
      replaces: replacing(was, same),
    });
  }));

  /**
   * What a read says of the add-on it would replace. `says` is the lines
   * the Add screen drew for the one that is added now, so the page can mark
   * what this version asks for that the person has not already agreed to.
   */
  const replacing = (was, same) => (was ? { version: was.manifest.version ?? null, same_source: same, says: saysOf(was.manifest) } : null);

  /** The plain values a new version of a manifest keeps: a key it still has, not sensitive, the value still one it takes. */
  function keptSettings(manifest, saved) {
    const out = {};
    for (const [k, s] of Object.entries(manifest.user_config ?? {})) {
      if (!s.sensitive && has(saved, k) && !badValue(s, saved[k])) out[k] = saved[k];
    }
    return out;
  }

  router.post('/api/addons/add', held(async (req, res) => {
    // From the list (`list: <id>`) or from a folder (`path`). The two differ
    // in what the host is handed and in what the row records as its source,
    // and in nothing after that: `path` below is that source, "list:<id>"
    // for the list, which no folder's path can read as.
    const listed = req.body?.list !== undefined;
    const h = listed ? listHost(req, res) : hostFor(req, res);
    if (!h) return undefined;
    const hostId = h.host_id;
    const path = listed ? `list:${nameOf(req.body.list)}` : nameOf(req.body?.path);
    if (!listed && (!path || !/^(\/|[A-Za-z]:[\\/])/.test(path))) return bad(res, 'path');
    // What is added is what was read: the person agreed to the lines the Add
    // screen drew from that read. With none remembered (the board restarted
    // in between, or nothing was read) there is nothing they agreed to.
    const read = reads.get(`${hostId}\n${path}`);
    if (!read) return refuse(res, 409, 'addon_changed');
    const before = store.getAddon(read.id);
    let where = null;
    if (!before) {
      const needsFloors = !!read.manifest.server || read.manifest.view?.scope === 'floor';
      where = req.body?.floors === undefined && !needsFloors ? { all_floors: false, floors: [] } : floorsIn(req.body?.floors);
      if (!where) return bad(res, 'floors');
    }
    // Asked before the host copies anything: these two are the board's own
    // reasons, and it knows them from the read.
    const early = unwelcome(read.manifest);
    if (early) return refuse(res, 409, early[0], early[1]);

    // From the list the host is handed the entry the read was made by, the
    // board's own (never the request's): it adds the folder it fetched for
    // exactly that version and sum, or says it holds none.
    const ev = await ask(hostId, 'add', { ...(listed ? { list: read.list } : { path }), expect_id: read.id });
    if (!ev) return silent(res);
    if (ev.ok === false) return hostRefusal(res, ev);
    const f = found(ev, { files: true });
    // The source of a list's add-on is the board's word, since it is the
    // board that asked for it from the list: whatever the host calls it.
    if (listed && !f.fault) f.source = path;
    const was = f.fault ? null : store.getAddon(f.manifest.id);
    const other = !f.fault && (f.manifest.id !== read.id || (listed && f.manifest.version !== read.list.version));
    const no = f.fault ? ['addon_invalid', { detail: f.fault }] : other ? ['addon_changed', {}] : unwelcome(f.manifest);
    if (no) {
      // The host has copied a folder the board will not keep. With no row
      // for it, it is taken away again; one that replaced a row's files is
      // left, and its own check then says its tools differ.
      const id = nameOf(ev.manifest?.id);
      if (id && !store.getAddon(id)) ask(hostId, 'remove', { id }, { wait: false });
      return refuse(res, 409, no[0], no[1]);
    }
    const m = f.manifest;
    const sensitive = Object.entries(m.user_config ?? {}).filter(([, s]) => s.sensitive).map(([k]) => k);
    /**
     * The same-source rule (contract, POST /api/addons/add): a replace keeps
     * its sensitive values only when it comes from the folder the add-on was
     * added from, on the same computer. Decided here as well as on the host,
     * from what the row itself recorded, so a host that has lost its own
     * record of the source cannot say "same" for a folder that merely claims
     * the id; and then the host is told to forget, since it believes it kept.
     */
    const same = !!was && was.host_id === hostId && !!was.source && was.source === f.source && ev.same_source === true;
    const dropped = Array.isArray(ev.dropped) ? ev.dropped.map(nameOf) : [];
    const kept = was && same ? was.secret_keys.filter((k) => sensitive.includes(k) && !dropped.includes(k)) : [];
    if (was) {
      const gone = was.secret_keys.filter((k) => !kept.includes(k));
      if (was.host_id !== hostId) {
        // It has moved to another computer: the one it was on gives it up, files and values.
        if (store.hostAddons(was.host_id) > 0) ask(was.host_id, 'remove', { id: was.id }, { wait: false });
      } else if (gone.length && ev.same_source === true) {
        ask(hostId, 'forget', same ? { id: m.id, keys: gone } : { id: m.id }, { wait: false });
      }
      states.delete(was.id);
    }
    // (`where` is null only when the row this replaces went while the host was asked.)
    const place = where ?? floorsIn(req.body?.floors) ?? { all_floors: false, floors: [] };
    store.putAddon({
      id: m.id, host_id: hostId, manifest: m, icon: f.icon, view: f.view, source: f.source,
      on: was ? was.on : true,
      all_floors: was ? was.all_floors : place.all_floors,
      floors: was ? was.floors : place.floors,
      settings: was ? keptSettings(m, was.settings) : {},
      secret_keys: kept,
    });
    reads.delete(`${hostId}\n${path}`);
    // The row is made; the host's first word on it is waited for so the
    // answer carries a state, and an answer that does not come is not a
    // refusal of the add.
    await sync(hostId, { wait: true });
    return res.json(rowOut(store.getAddon(m.id)));
  }));

  router.post('/api/addons/set', held(async (req, res) => {
    const row = rowFor(req.body?.id, res);
    if (!row) return undefined;
    const body = req.body ?? {};
    const config = row.manifest.user_config ?? {};
    // Everything is read before anything is written: a request is taken whole or not at all.
    if (body.on !== undefined && typeof body.on !== 'boolean') return bad(res, 'on');
    const where = body.floors === undefined ? null : floorsIn(body.floors);
    if (body.floors !== undefined && !where) return bad(res, 'floors');
    if (body.settings !== undefined && !isObject(body.settings)) return bad(res, 'settings');
    const plain = { ...row.settings };
    const secrets = {};
    const forget = [];
    for (const [key, value] of Object.entries(body.settings ?? {})) {
      if (!has(config, key)) return bad(res, key);
      const s = config[key];
      const empty = value === null || value === '';
      if (!empty && badValue(s, value)) return bad(res, key);
      if (s.sensitive) { if (empty) forget.push(key); else secrets[key] = value; } else if (empty) delete plain[key]; else plain[key] = value;
    }
    const h = hostRows().get(row.host_id);
    const can = hostCan(h);
    // A sensitive value has one place to go. With nobody there to take it,
    // it is refused rather than held for a computer that may not come back.
    if ((Object.keys(secrets).length || forget.length) && !can) {
      return !h || h.operator || !hostHere(h) ? refuse(res, 409, 'no_host', { computer: h?.name ?? row.host_id }) : refuse(res, 409, 'host_old', { computer: h.name });
    }
    store.setAddon(row.id, {
      ...(body.on !== undefined ? { on: body.on } : {}),
      ...(where ? where : {}),
      ...(body.settings !== undefined ? { settings: plain } : {}),
      ...(forget.length ? { secret_keys: row.secret_keys.filter((k) => !forget.includes(k)) } : {}),
    });
    let unsaved = [];
    if (can) {
      if (forget.length) ask(row.host_id, 'forget', { id: row.id, keys: forget }, { wait: false });
      const keys = Object.keys(secrets);
      if (keys.length) {
        prune();
        const take = randomBytes(32).toString('hex');
        takes.set(take, { hostId: row.host_id, id: row.id, values: secrets, at: Date.now() });
        const ev = await ask(row.host_id, 'secret', { id: row.id, keys, take }, { note: { id: row.id, keys } });
        // Not taken back: the host may yet come for it inside the take's own
        // time, and its late answer is still kept (applyEvent).
        if (!ev) return silent(res);
        // The host said it did not keep them (its store refused, the take
        // was gone). A first save shows that by `set` staying false. A
        // replaced one cannot: the old value is still kept, so `set` is
        // true and the page read "Saved" for a value that was dropped.
        if (ev.ok === false) unsaved = keys;
      }
      await sync(row.host_id, { wait: true });
    }
    return res.json({ ...rowOut(store.getAddon(row.id)), ...(unsaved.length ? { unsaved } : {}) });
  }));

  router.post('/api/addons/check', held(async (req, res) => {
    const row = rowFor(req.body?.id, res);
    if (!row) return undefined;
    const now = stateOf(row);
    // One of the board's own four: there is nothing to ask the host, or nobody to ask.
    if (['needs_board', 'off', 'waiting_host', 'host_old'].includes(now.code)) return res.json({ state: now });
    const ev = await ask(row.host_id, 'check', { id: row.id }, { note: { id: row.id } });
    if (!ev) return silent(res);
    const after = store.getAddon(row.id);
    return after ? res.json({ state: stateOf(after) }) : refuse(res, 404, 'addon_unknown');
  }));

  router.post('/api/addons/remove', held((req, res) => {
    const row = rowFor(req.body?.id, res);
    if (!row) return undefined;
    store.removeAddon(row.id);
    states.delete(row.id);
    // The row is what makes it added, so it is gone now whoever is listening.
    // Its host is told through the queue, which keeps the word for a host
    // that is away; one that never ran add-ons holds nothing to take away.
    if (store.hostAddons(row.host_id) > 0) {
      ask(row.host_id, 'remove', { id: row.id }, { wait: false });
      const last = synced.get(row.host_id);
      if (last) last.sig = JSON.stringify(syncList(row.host_id));
    }
    return res.json({ ok: true });
  }));

  router.get('/api/addons/view', held((req, res) => {
    const id = nameOf(req.query?.id);
    const row = id ? store.getAddon(id) : null;
    if (!id) return bad(res, 'id');
    if (!row || !row.manifest.view || typeof row.view !== 'string') return refuse(res, 404, 'addon_unknown');
    const m = row.manifest;
    const names = floorNames();
    // Only the floors it was added to are named to it, and none for a view
    // of the whole board: a connector has the network, so what its view is
    // told may leave the computer.
    const archived = new Set(store.listChannelFlags().filter((f) => f.archived_at).map((f) => f.channel));
    const floors = m.view.scope !== 'floor' ? [] : (row.all_floors ? [...names.keys()].filter((f) => !archived.has(f)) : floorsNow(row)).map((f) => ({ id: f, name: names.get(f) ?? f }));
    return res.json({
      html: viewHtml(row.view),
      // The theme, colours and fonts are the page's to add: the board does not know them.
      init: { api: 1, addon: { id: m.id, name: m.name, version: m.version }, floor: floors[0]?.id ?? null, floors, agent: null },
    });
  }));

  router.post('/api/addons/call', held(async (req, res) => {
    const row = rowFor(req.body?.id, res);
    if (!row) return undefined;
    const tool = nameOf(req.body?.tool);
    if (!tool || !(row.manifest.server?.tools ?? []).includes(tool)) return bad(res, 'tool');
    const args = req.body?.arguments ?? {};
    if (!isObject(args)) return bad(res, 'arguments');
    const no = (code, message = null) => res.json({ ok: false, code, message });
    const now = stateOf(row);
    if (now.code === 'needs_board' || now.code === 'off') return no('off');
    const floor = req.body?.floor == null ? null : nameOf(req.body.floor);
    if (req.body?.floor != null) {
      const at = floor ? store.resolveAlias?.(floor, null)?.channel ?? floor : null;
      if (!at || !(row.all_floors ? floorNames().has(at) : floorsNow(row).includes(at))) return no('off');
    }
    // Nobody to run it: the same word a view gets when its tool never answers.
    if (now.code === 'waiting_host' || now.code === 'host_old') return no('timeout');
    const ev = await ask(row.host_id, 'call', { id: row.id, tool, arguments: args }, { note: { id: row.id } });
    if (!ev) return no('timeout');
    const words = (v) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 160) : null);
    if (ev.ok === false) return no(['timeout', 'off'].includes(ev.error) ? ev.error : 'fault', words(ev.message));
    const content = Array.isArray(ev.content) ? ev.content : [];
    if (ev.is_error) {
      // The host has run the check (contract, "result"): its word decides
      // between a setting to put right, a service that is away, and the
      // tool's own fault in the tool's own words.
      const code = ['refused', 'unreachable'].includes(ev.state?.code) ? ev.state.code : 'fault';
      return no(code, words(ev.message) ?? words(content.filter((c) => c?.type === 'text' && typeof c.text === 'string').map((c) => c.text).join(' ')));
    }
    const structured = isObject(ev.structured) ? ev.structured : null;
    if (bytes(JSON.stringify([content, structured])) > 1024 * 1024) return no('fault', 'The result is larger than 1 MB.');
    return res.json({ ok: true, content, structured });
  }));

  /* ───────────────────── the public list (Stage 2) ───────────────────── */

  /**
   * What the last good read of the list said, for "Update available" on a
   * row: longer than the ten minutes the list itself is kept, and across a
   * restart, so a row does not lose its line until the next day's read.
   *
   * Written down (settings, `addons.list`) for the add-ons added from the
   * list alone, and only what updateOf reads of each. With none added from
   * it nothing is written, and a board that has never had one keeps the
   * database it had.
   */
  const SEEN_KEY = 'addons.list';
  const NONE_SEEN = { at: 0, entries: new Map() };
  const fromList = () => store.listAddons({ view: false }).filter((r) => r.source === `list:${r.id}`);
  let seen = (() => {
    const was = store.getSetting(SEEN_KEY);
    if (!isObject(was) || !Number.isFinite(was.at) || !Array.isArray(was.entries)) return NONE_SEEN;
    return { at: was.at, entries: new Map(was.entries.filter(isObject).map((e) => [e.id, e])) };
  })();
  const onRead = (r) => {
    seen = r;
    const rows = fromList();
    if (!rows.length && !store.getSetting(SEEN_KEY)) return;
    const mine = rows.map((row) => r.entries.get(row.id)).filter(Boolean);
    store.setSetting(SEEN_KEY, { at: r.at, entries: mine.map((e) => ({ id: e.id, version: e.version, compatibility: e.compatibility })) });
  };
  // The copy was wrong about an add-on somebody pressed: nothing is offered from it, here or after a restart.
  const onDrop = () => { seen = NONE_SEEN; if (store.getSetting(SEEN_KEY)) store.setSetting(SEEN_KEY, null); };

  // Read when the owner opens the list or asks for one of its add-ons, and
  // once a day while one added from it is there (src/addon-list.js).
  const list = createAddonList({ env, version, onRead, onDrop });
  const daily = createDailyRead({ list, env, wanted: () => dailyCheck() && fromList().length > 0, lastAt: () => seen.at });

  /** An entry of the list as the page draws it, beside the row of that id when there is one. */
  const listOut = (e, row) => ({
    id: e.id, name: e.name, version: e.version, description: e.description, author: e.author,
    icon: iconUri(e.icon), sites: e.sites, server: e.server, tools: e.tools, view: e.view,
    needs: needsBoard(e, version),
    // Added from anywhere: one id is one add-on, whether a folder or the list put it there.
    added: row ? { version: row.manifest.version ?? null, host_id: row.host_id } : null,
    // Only where a press of Update would be taken (canUpdate).
    update: canUpdate(row, e),
    // For a person to open, so made here from the id and never read from the index.
    page: `${LIST_PAGE}/${e.id}`,
  });

  router.get('/api/addons/list', held(async (_req, res) => {
    const r = await list.get();
    // A list that cannot be read is not a fault of the board's: 200, and a code the page has words for.
    if (r.code) return res.json({ list: null, code: r.code });
    const rows = new Map(store.listAddons({ view: false }).map((x) => [x.id, x]));
    return res.json({ list: [...r.entries.values()].map((e) => listOut(e, rows.get(e.id))), read_at: new Date(r.at).toISOString() });
  }));

  /**
   * The computer a read or an add from the list goes to, or the refusal
   * already sent.
   *
   * An add-on that was added from the list is on one computer, and its
   * update is fetched by that computer whatever the request names: the
   * page's Update is pressed on the add-on's row, not on a computer, and a
   * second copy on another of the owner's computers is not what it means.
   * Anything else (a new one, or one added from a folder) goes where the
   * request says, as a folder's does.
   */
  function listHost(req, res) {
    const id = nameOf(req.body?.list);
    if (!id || !/^[a-z][a-z0-9-]{0,23}$/.test(id)) { bad(res, 'list'); return null; }
    const row = store.getAddon(id);
    if (req.body?.id !== undefined) {
      if (nameOf(req.body.id) !== id) { bad(res, 'id'); return null; }
      if (!row) { refuse(res, 404, 'addon_unknown'); return null; }
    }
    const h = row && row.source === `list:${id}` ? hostFor({ body: { host_id: row.host_id } }, res) : hostFor(req, res);
    if (!h) return null;
    // A host from Stage 1: it runs add-ons and fetches none.
    if (!(store.hostAddonsList(h.host_id) > 0)) { refuse(res, 409, 'host_old', { computer: h.name }); return null; }
    return h;
  }

  /**
   * POST /api/addons/read with `list: <id>`: the owner's computer fetches
   * that add-on's archive and reads it as it reads a folder.
   *
   * What the host is told is four things out of the board's own copy of
   * the index (id, version, size, sha256) and no address. The request
   * gives the id and nothing else that is used.
   */
  async function listRead(req, res) {
    const h = listHost(req, res);
    if (!h) return undefined;
    const id = nameOf(req.body.list);
    const of = await list.entryOf(id);
    // The board's own computer could not read the list: the same two codes
    // the list's own route gives, and no `computer`, which names a host.
    if (of.code) return refuse(res, 409, of.code);
    if (of.gone) return refuse(res, 409, 'list_gone');
    const e = of.entry;
    // The board's own two reasons, known from the entry: said before anything is fetched.
    const early = unwelcome(e);
    if (early) return refuse(res, 409, early[0], early[1]);
    const asked = { id: e.id, version: e.version, size: e.size, sha256: e.sha256 };
    const ev = await ask(h.host_id, 'read', { list: asked });
    if (!ev) return silent(res);
    if (ev.ok === false) {
      const detail = typeof ev.detail === 'string' && ev.detail ? { detail: ev.detail.slice(0, 300) } : {};
      // What was fetched is not what the copy of the index says. Either
      // may be the one at fault, so the copy goes and the next ask reads
      // the list again. A fetch that failed lets it go as well: an archive
      // that left the list since the copy was made (a new version takes
      // its place there) reads as one that cannot be fetched, and with the
      // copy kept every "try again" for ten minutes would ask for it again.
      if (ev.error === 'list_mismatch' || ev.error === 'list_unreachable') {
        list.drop();
        return refuse(res, 409, ev.error, { ...(ev.error === 'list_unreachable' ? { computer: h.name } : {}), ...detail });
      }
      return hostRefusal(res, ev);
    }
    const f = found(ev);
    if (f.fault) return refuse(res, 409, 'addon_invalid', { detail: f.fault });
    // An archive with the list's sum whose own manifest says another id or
    // version: the list and its archive disagree, which is the same thing.
    if (f.manifest.id !== e.id || f.manifest.version !== e.version) { list.drop(); return refuse(res, 409, 'list_mismatch'); }
    const no = unwelcome(f.manifest);
    if (no) return refuse(res, 409, no[0], no[1]);
    const source = `list:${e.id}`;
    const was = store.getAddon(e.id);
    const same = !!was && was.host_id === h.host_id && was.source === source;
    reads.delete(`${h.host_id}\n${source}`);
    reads.set(`${h.host_id}\n${source}`, { id: e.id, manifest: f.manifest, list: asked });
    return res.json({
      ...facts(f.manifest, f.icon),
      says: saysOf(f.manifest),
      settings: settingsOf(f.manifest, was ? keptSettings(f.manifest, was.settings) : {}, was && same ? was.secret_keys : []),
      view: f.manifest.view ? { scope: f.manifest.view.scope } : null,
      replaces: replacing(was, same),
      // Which computer fetched it, and will add it: not always the one the request named (listHost).
      host_id: h.host_id, computer: h.name,
    });
  }

  /* ───────────────────── the host's door ───────────────────── */

  /**
   * A host comes for the sensitive values a `secret` item named. Once: the
   * take is forgotten as it is read, whoever asked and whatever is answered,
   * so a second asker is told nothing, and so is the first if it asks again.
   */
  router.post('/api/host/addon-secret', auth.ingestGuard, held((req, res) => {
    res.set('Cache-Control', 'no-store');
    prune();
    // Never through the service, whoever asks: no host that came that way has
    // add-ons (noteHost), and a guest is refused before this (GUEST_DENY). The
    // take is left as it is, so the asking does not use it up.
    if (req.relay) return refuse(res, 403, 'host_not_yours');
    const take = nameOf(req.body?.take);
    const t = take ? takes.get(take) : null;
    if (take) takes.delete(take);
    if (!t) return refuse(res, 404, 'take_gone');
    const hostId = nameOf(req.body?.host_id);
    if (hostId !== t.hostId) return refuse(res, 403, 'host_not_yours');
    return res.json({ ok: true, id: t.id, values: t.values });
  }));

  /* ───────────────────── what /api/floor and a push read ───────────────────── */

  /**
   * The add-ons that are on and have a view, for the header: id and name.
   * Empty with none. No icon: /api/floor is polled by every window, and an
   * icon is up to 20 KB of the same bytes in each answer. The header's
   * popout reads them from GET /api/addons when it is opened.
   */
  function floorList() {
    const out = [];
    for (const r of store.listAddons({ view: false })) {
      if (r.on && r.has_view && r.manifest.view && !needsBoard(r.manifest, version)) out.push({ id: r.id, name: r.manifest.name });
    }
    return out;
  }

  /** An add-on's tool on a permission, as { id, name, tool }; null for any other tool, and for an id no row has. */
  function ofTool(toolName) {
    const t = addonTool(toolName);
    const row = t ? store.getAddon(t.id) : null;
    return row ? { id: row.id, name: row.manifest.name ?? row.id, tool: t.tool } : null;
  }

  return { router, applyEvent, noteHost, floorList, ofTool, states, takes, waiting, list, daily };
}
