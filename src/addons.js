/**
 * Add-ons, the board's half (0.20; contract board.addons).
 *
 * An add-on is a folder on the owner's computer, kept and run by the host
 * there. The board shows one before it is there, from the public list
 * (src/addon-list.js) or from the zip or folder somebody chose
 * (src/addon-file.js), and then asks the host to add exactly that. So every
 * route here that needs the computer is a question put on the host's work
 * queue (one kind, `addon`, with an `op`) and an HTTP answer held until the
 * host's event comes back, the way the folder picker asks (`browse`), except
 * that the page waits on the one request instead of polling a second route:
 * each answer here is for one click, and nothing else reads it.
 *
 * What the board keeps is the row (src/db.js, `addons`): the manifest, the
 * icon and the view, and what the owner chose. What it keeps only in memory:
 * each add-on's state as its host last said it, a sensitive value for the
 * seconds between the owner's request and the host taking it, and the files
 * of an add-on somebody chose until they add it.
 *
 * Owner only. The wall is GUEST_DENY in src/relay.js, ahead of every route,
 * as it is for /api/admin; there is deliberately no second check in the
 * routes, so the suite's guest rows prove that wall and not a stand-in for it.
 */
import express from 'express';
import { createHash, randomBytes } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { validateManifest, saysOf, hostOfSite } from './addon-manifest.js';
import { createAddonList, createDailyRead, LIST_PAGE } from './addon-list.js';
import { FILE_MOST, FileFault, addonOf, readFolder, readZip } from './addon-file.js';
import { nameOf } from './relay.js';
import { SERVER_CHANNEL } from './auth.js';
import { iso } from './agent-state.js';

/** A record's time, always with its milliseconds: `hosts.last_seen` is kept to the second. */
const isoMs = (s) => iso(s && !/\.\d+$/.test(s) ? `${s}.000` : s);

/** What /health says a board with these routes has (`addons`), whatever its version reads. */
/** Where the guests' buildings are kept (settings), while an add-on that keeps off shared floors is added. */
const GUESTS_KEY = 'addons.guests';
export const ADDONS_API = 1;

/** Every path of these routes, and the host's two doors: where a request's body may hold a sensitive value or the token for one (src/server.js). */
export const ADDON_PATHS = /^\/api\/(addons|host\/addon-(secret|files))(\/|$)/;
/** The one route here whose body is not parsed for it: a zip's bytes, or a folder's files, over the 4 MB every other body may be (src/server.js). */
export const ADDON_FILE_PATH = '/api/addons/file';

/** How long a route waits for its host's answer before 504 addon_host_silent. The host's own limit on a call is 30 s. */
export const ADDON_WAIT_MS = Number(process.env.ORCH_ADDON_WAIT_MS) > 0 ? Number(process.env.ORCH_ADDON_WAIT_MS) : 35_000;
/**
 * How long an add waits. The host's own limit on fetching an archive is
 * 30 s, and the files are unpacked and put in place after that: with the
 * wait above, an archive that came at the last moment was added on the
 * computer and refused on the page.
 */
export const ADDON_ADD_WAIT_MS = Number(process.env.ORCH_ADDON_WAIT_MS) > 0 ? ADDON_WAIT_MS : 40_000;
/** How long a press of Sign in waits for its host to say the page is opening. Finding the service's sign-in is a few requests of 10 s at most. */
export const ADDON_SIGNIN_WAIT_MS = Number(process.env.ORCH_ADDON_WAIT_MS) > 0 ? ADDON_WAIT_MS : 25_000;
/** How long a sensitive value waits in memory for its host to take it. */
export const ADDON_TAKE_MS = Number(process.env.ORCH_ADDON_TAKE_MS) > 0 ? Number(process.env.ORCH_ADDON_TAKE_MS) : 10 * 60_000;
/** How many chosen files are held at once, and for how long. In memory only: 11 MB each at the very most. */
export const ADDON_FILES_KEPT = 4;
export const ADDON_FILE_KEEP_MS = Number(process.env.ORCH_ADDON_FILE_KEEP_MS) > 0 ? Number(process.env.ORCH_ADDON_FILE_KEEP_MS) : 60 * 60_000;
/** How long the host has to come for the files of an add. */
export const ADDON_FILE_TAKE_MS = Number(process.env.ORCH_ADDON_FILE_TAKE_MS) > 0 ? Number(process.env.ORCH_ADDON_FILE_TAKE_MS) : 60_000;

/**
 * Written first into every view (contract, "the view > how it is shown";
 * measured in Chrome 159 and Electron 45, docs/retired/private/0.20.md M2): with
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
export const HOST_STATES = ['missing', 'needs_setting', 'secret_waiting', 'checking', 'not_answering', 'refused', 'unreachable', 'needs_sign_in', 'signing_in', 'ok'];
/** The two of them that only an add-on somebody signs in to can be in. */
const SIGNIN_STATES = ['needs_sign_in', 'signing_in'];
/** What a sign-in can end with that a person is told of. A no at the service, and the time running out, are only needs_sign_in. */
export const SIGNIN_ERRORS = ['sign_in_unsupported', 'site_not_named', 'unreachable', 'no_browser', 'failed'];
/** What a host may answer a press with that is no fault: the sign-in was ended, or there is nothing left to sign in to. */
const SIGNIN_ENDED = ['stopped', 'denied', 'timeout', 'off', 'addon_none'];

/** Whether a manifest's tools are a service's own, reached by signing in to it (server.type "remote"): no program, no key, and a Sign in. */
const isRemote = (manifest) => manifest?.server?.type === 'remote';

/**
 * An add-on's tool as Claude Code names it, mcp__addon-<id>__<tool>, read
 * into its two parts, or null for any other tool. An id has no underscore,
 * so the first "__" after it is the join whatever the tool is called. A
 * service's own tools may have upper case letters and hyphens in them.
 */
export function addonTool(name) {
  const m = /^mcp__addon-([a-z][a-z0-9-]{0,23})__([A-Za-z0-9_-]{1,40})$/.exec(typeof name === 'string' ? name : '');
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

/**
 * A state as a host said it, cut to the contract's fields; null when it
 * names no code the board knows, or a sign-in's for an add-on that has
 * none: a sign-in's end can arrive after an update made it a program's.
 */
export function cleanState(s, manifest = null) {
  if (!s || typeof s !== 'object' || !HOST_STATES.includes(s.code)) return null;
  if (SIGNIN_STATES.includes(s.code)) return isRemote(manifest) ? { code: s.code } : null;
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

/** What a sign-in ended with, as a host said it, cut to a code the board knows and a real host name; else null. */
export function cleanSignInError(e) {
  if (!e || typeof e !== 'object' || !SIGNIN_ERRORS.includes(e.code)) return null;
  const host = hostOfSite(e.host);
  return { code: e.code, ...(host ? { host } : {}) };
}

/** How long a span of the work record is kept after it ended (contract board.addons, "the work record"). */
export const WORK_KEEP_DAYS = 400;
/** How many of its rows one read answers, and how long a stretch one may ask for. */
export const WORK_PAGE = 1000;
export const WORK_RANGE_DAYS = 366;
/** What a view may keep (contract, "storage"): so many keys, each value so large, and so much in all. */
export const STORE_KEYS = 64;
export const STORE_KEY = /^[a-z0-9_.-]{1,64}$/;
export const STORE_VALUE = 64 * 1024;
export const STORE_ALL = 1024 * 1024;

/**
 * What an add-on was granted on this board, from its manifest (`can` on its
 * row and in a view's `init`), so one view file can run on a board from
 * before 0.20.3, which says none of it, and on this one.
 */
export function canOf(manifest) {
  return [
    ...(manifest?.view && manifest.reads?.includes('work') ? ['read.work'] : []),
    ...(manifest?.view && manifest.storage === true ? ['store'] : []),
    ...(manifest?.view ? ['save'] : []),
    ...(manifest?.server?.type === 'node' && manifest.events?.length ? ['events'] : []),
  ];
}

/**
 * An ISO time off a request as SQLite's own text, UTC to the millisecond, or
 * null. One with no zone is null: it would be read in the zone of the
 * computer the board is on, which is not the view's to know (QA, #108 L1).
 */
function sqlTime(v) {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}T.*(Z|[+-]\d{2}:\d{2})$/.test(v)) return null;
  const at = Date.parse(v);
  return Number.isFinite(at) ? { at, text: new Date(at).toISOString().replace('T', ' ').replace('Z', '') } : null;
}

/** The source of a row added from a zip or a folder. One from the list has `list:<id>`. */
const FROM_FILE = 'file';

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
  // A suite's stand-in for a service is on http://127.0.0.1, which no
  // manifest may name otherwise. The host asks for the same word (host/addon-signin.js).
  const local = env.ORCH_ADDON_REMOTE_LOCAL === '1';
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
  /**
   * id -> { signed_in, error }, of an add-on somebody signs in to: whether
   * its host says it is signed in, and what the last sign-in ended with.
   * Memory only, as a state is. All the board ever has of a sign-in is these
   * two: the address, the code and the tokens are between the add-on's
   * computer and the service, and nothing here reads them if a host sends
   * them (cleanState, cleanSignInError).
   */
  const signins = new Map();
  /** What was said of an add-on is of the one that was there: let go when it is replaced or removed. */
  const unsaid = (id) => { states.delete(id); signins.delete(id); };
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
  /**
   * sum -> the add-on somebody chose a file or a folder of (addonOf,
   * src/addon-file.js), from when it was shown to them until they add it.
   * Oldest first. Never written anywhere: a board that restarts has
   * forgotten it, the add is refused file_gone, and the page, which still
   * has what was chosen, sends it again.
   */
  const chosen = new Map();
  /**
   * take -> the files of one add, on their way to the owner's computer. Not
   * on the work item for `takes`' reason and one more: they would be 3 MB
   * of a row in the board's database.
   */
  const fileTakes = new Map();

  /**
   * op -> the buildings a guest's card opens, for the add-ons that keep off
   * floors a guest can reach (`shared_floors: false`). costmo, 2026-12-26, for
   * Canva, whose rules say a shared agent must not run on another person's
   * sign-in: "Keep it off shared floors".
   *
   * Learned from a guest's own requests, ahead of the route each one is for
   * (noteGuest), since the board is told of a guest no sooner: an invitation
   * nobody has used is the service's alone, and a guest who has never been
   * here has asked an agent nothing. Forgotten when the service ends its
   * access (guestCut). Written down only while such an add-on is added, so
   * that a board that restarts with the guest away doesn't hand the tools
   * back until it returns, and a board with none keeps nothing.
   */
  const guests = new Map(Object.entries(store.getSetting(GUESTS_KEY) ?? {}).filter(([, b]) => Array.isArray(b)));
  /** Whether an add-on keeps off a floor a guest can reach. */
  const keepsOff = (m) => m?.shared_floors === false;
  /** The floors, of those named, that a guest's card opens. */
  function sharedOf(channels) {
    const opened = new Set([...guests.values()].flat());
    if (!opened.size || !channels.length) return new Set();
    const at = store.floorBuildings(channels);
    return new Set(channels.filter((c) => opened.has(at.get(c))));
  }

  const prune = () => {
    const now = Date.now();
    for (const [k, t] of takes) if (now - t.at > ADDON_TAKE_MS) takes.delete(k);
    for (const [k, w] of waiting) if (now - w.at > Math.max(ADDON_TAKE_MS, ADDON_WAIT_MS * 2)) waiting.delete(k);
    for (const [k, c] of chosen) if (now - c.at > ADDON_FILE_KEEP_MS) chosen.delete(k);
    for (const [k, t] of fileTakes) if (now - t.at > ADDON_FILE_TAKE_MS) fileTakes.delete(k);
    while (takes.size > 200) takes.delete(takes.keys().next().value);
    while (chosen.size > ADDON_FILES_KEPT) chosen.delete(chosen.keys().next().value);
    while (waiting.size > 1000) waiting.delete(waiting.keys().next().value);
  };

  /** Put one question to a host. Resolves with its event, or null when the wait ran out. */
  function ask(hostId, op, payload = {}, { wait = true, ms = ADDON_WAIT_MS, note = {} } = {}) {
    prune();
    const req = randomBytes(12).toString('hex');
    const entry = { hostId, op, at: Date.now(), resolve: null, ...note };
    waiting.set(req, entry);
    const answer = wait ? new Promise((resolve) => {
      const timer = setTimeout(() => { entry.resolve = null; resolve(null); }, ms);
      entry.resolve = (ev) => { clearTimeout(timer); entry.resolve = null; resolve(ev); };
    }) : Promise.resolve(null);
    store.enqueueHostWork(hostId, '*', '*', 'addon', { req, op, ...payload });
    live.wake(hostId);
    return answer;
  }

  /* ───────────────────── the record of what was done ───────────────────── */

  /** Who pressed, worded as the floor's own rows are (actorOf, src/floor.js). */
  const actorOf = (req) => (req.relay?.name ? `${req.relay.name} (remote)` : 'operator');
  /**
   * A row in the log for an add, an update, a remove, on, off, a setting and
   * the floors, written beside the write it tells of and never ahead of it. What a host
   * is told in a sync is not an act and has none. A setting is named by its
   * title and never with a value, sensitive or not: the log is in every
   * backup (the values' own rule, `takes` above).
   */
  const noteAct = (actor, action, manifest, did) => store.logAdmin(SERVER_CHANNEL, `addon.${action}`, { actor, target: manifest.id, detail: did });
  const noteSet = (actor, manifest, keys) => {
    if (keys.length) noteAct(actor, 'set', manifest, `changed ${keys.map((k) => `"${manifest.user_config[k].title}"`).join(', ')} of "${manifest.name}"`);
  };
  /** The floors somebody chose, by the names the page draws, when they are not the ones it had: in any order, they are the same. */
  const noteFloors = (actor, row, where) => {
    const had = floorsNow(row);
    if (where.all_floors === row.all_floors && (where.all_floors || (had.length === where.floors.length && where.floors.every((f) => had.includes(f))))) return;
    const names = floorNames();
    const at = where.all_floors ? 'all floors' : where.floors.map((f) => `"${names.get(f) ?? f}"`).join(', ') || 'no floors';
    noteAct(actor, 'floors', row.manifest, `put "${row.manifest.name}" on ${at}`);
  };
  /** Of the settings a request named, the plain ones that are not now as they were. */
  const moved = (manifest, given, was, now) => Object.keys(given ?? {}).filter((k) => !manifest.user_config[k].sensitive && !isDeepStrictEqual(was[k], now[k]));

  /* ───────────────────── rows, as they are read ───────────────────── */

  const hostRows = () => new Map(store.listHosts().map((h) => [h.host_id, h]));
  /**
   * Where a row works now: its floors, less those a guest can reach when it
   * keeps off them. The person's own choice (`all_floors`, `floors`) stays as
   * it was made, and counts again when the guest is gone. With "all floors"
   * and a guest about, the floors are named one by one, or a floor made in a
   * building the guest can open would have the tools before anybody looked.
   */
  function worksOn(row) {
    if (!keepsOff(row.manifest) || !guests.size) return { all_floors: row.all_floors, floors: floorsNow(row) };
    const chosen = row.all_floors ? [...floorNames().keys()] : floorsNow(row);
    const shared = sharedOf(chosen);
    return { all_floors: false, floors: chosen.filter((f) => !shared.has(f)) };
  }
  /** For the page, of an add-on that keeps off them and of no other: that it does, and which floors those are now. */
  const offShared = (m) => (keepsOff(m) ? { shared_floors: false, floors_shared: [...sharedOf(openFloors())] } : {});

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

  /** What the list, a chosen file and a row all draw from a manifest. */
  const facts = (manifest, icon) => ({
    id: manifest.id, name: manifest.name, version: manifest.version, description: manifest.description, author: manifest.author,
    icon: iconUri(icon),
  });

  /** The plain values a version of a manifest keeps: a key it still has, not sensitive, the value still one it takes. */
  function keptSettings(manifest, saved) {
    const out = {};
    for (const [k, s] of Object.entries(manifest.user_config ?? {})) {
      if (!s.sensitive && has(saved, k) && !badValue(s, saved[k])) out[k] = saved[k];
    }
    return out;
  }

  /** Whether a row was added from the public list. */
  const isListed = (row) => row.source === `list:${row.id}`;

  /** Whether adding one asks for its floors: it gives agents tools, or its view works on one floor. */
  const asksFloors = (manifest) => !!manifest.server || manifest.view?.scope === 'floor';

  /**
   * An add-on as a page draws it before an add, from the list and from a
   * file alike: what it is, what it says it does, the settings to fill in,
   * and what it would replace. `was` is the row of that id, when there is
   * one, and `same` whether this comes from where that one came from, which
   * is what lets its sensitive settings stay (keepsSecrets). `listed`
   * whether it comes from the public list.
   */
  const shown = (manifest, icon, was, { same = false, listed = false } = {}) => ({
    ...facts(manifest, icon),
    says: saysOf(manifest, { listed }),
    ...(isRemote(manifest) ? { signin: true } : {}),
    // On a replace, what will be kept: plain values always, sensitive ones only from the same source.
    settings: settingsOf(manifest, was ? keptSettings(manifest, was.settings) : {}, was && same ? was.secret_keys : []),
    view: manifest.view ? { scope: manifest.view.scope } : null,
    asks_floors: asksFloors(manifest),
    ...offShared(manifest),
    needs: needsBoard(manifest, version),
    // `says` is the lines of the one that is added now, so the page can mark
    // what this version asks for that the person has not already agreed to.
    replaces: was ? { version: was.manifest.version ?? null, same_source: same, says: saysOf(was.manifest, { listed: isListed(was) }), host_id: was.host_id } : null,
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
   * floor at all: there is nothing to choose. And not of one that keeps off
   * shared floors whose chosen floor is shared: one was chosen, and it
   * comes back by itself. The page says that from `floors_shared`.
   */
  function needsFloor(row, state) {
    if (state.code !== 'ok' || row.all_floors) return false;
    const m = row.manifest;
    if (!saysOf(m).some((s) => s.kind === 'tools') && m.view?.scope !== 'floor') return false;
    const open = openFloors();
    return open.length > 0 && !floorsNow(row).some((f) => open.includes(f));
  }

  /** The floors a view that works on one is told of, with their names; none for a view of the whole board: a connector has the network, so what its view is told may leave the computer. */
  function viewFloors(row) {
    if (row.manifest.view?.scope !== 'floor') return [];
    const names = floorNames();
    const archived = new Set(store.listChannelFlags().filter((f) => f.archived_at).map((f) => f.channel));
    const at = worksOn(row);
    return (at.all_floors ? [...names.keys()].filter((f) => !archived.has(f)) : at.floors.filter((f) => !row.all_floors || !archived.has(f))).map((f) => ({ id: f, name: names.get(f) ?? f }));
  }
  /** For a view's window that is open: its floors as they are now, and a word for the view's own text, which an author's next copy changes and its version may not. */
  const viewNow = (row) => {
    if (!row.manifest.view) return {};
    const text = store.getAddon(row.id)?.view ?? '';
    return { view_floors: viewFloors(row), view_is: createHash('sha256').update(text).digest('hex').slice(0, 16) };
  };

  /** A row's sign-in, for an add-on that has one. */
  function signinOf(row) {
    if (!isRemote(row.manifest)) return {};
    const s = signins.get(row.id);
    return { signin: { signed_in: s?.signed_in === true }, ...(s?.error ? { signin_error: s.error } : {}) };
  }

  function rowOut(row, hosts = hostRows()) {
    const m = row.manifest;
    const h = hosts.get(row.host_id);
    const state = stateOf(row, hosts);
    return {
      ...facts(m, row.icon),
      on: row.on, all_floors: row.all_floors, floors: floorsNow(row), ...offShared(m),
      computer: h?.name ?? row.host_id, host_id: row.host_id,
      // On the board's own computer, where the board can tell which that
      // is (hostOwn): the one a page may call "this computer". Absent on
      // every other, and on all when it cannot tell.
      ...(hostOwn() === row.host_id ? { here: true } : {}),
      says: saysOf(m, { listed: isListed(row) }),
      settings: settingsOf(m, row.settings, row.secret_keys),
      state,
      ...signinOf(row),
      // Added from the public list: "Add again…" downloads it again, since
      // the person who added it that way has no file of it to choose.
      ...(isListed(row) ? { listed: true } : {}),
      // Added from a file: "Add again…" asks for one.
      ...(row.source === FROM_FILE ? { from_file: true } : {}),
      ...(needsFloor(row, state) ? { needs_floor: true } : {}),
      view: m.view ? { scope: m.view.scope } : null,
      ...viewNow(row),
      can: canOf(m),
      // A newer version in the public list, from the board's last read of
      // it, however long ago: a row is never a reason to ask the list
      // anything. Absent until the owner has opened the list on this run
      // of the board, and whenever a press of Update would be refused.
      ...(updateOf(row) ? { update: updateOf(row) } : {}),
    };
  }

  /**
   * Whether the list's version of an add-on (its manifest) is an update this
   * row can take: only of one added from the list (a file's copy is its
   * author's own, and writing the list's over it would lose their work),
   * only a newer version, only one this board is not too old for, and only
   * while the computer it is on runs add-ons. Said once here, for the list's
   * row and for the row in Settings: neither offers a press that would be
   * refused.
   */
  const canUpdate = (row, m) => !!row && row.source === `list:${m.id}` && !versionAtLeast(row.manifest.version, m.version)
    && !needsBoard(m, version) && store.hostAddons(row.host_id) > 0;
  /** The version a row could be updated to, by the board's last read of the list (seen), or null. */
  const updateOf = (row) => { const m = seen.entries.get(row.id); return m && canUpdate(row, m) ? m.version : null; };

  /* ───────────────────── what a host is told ───────────────────── */

  /** Every row of one host, as `sync` carries them. Plain settings only: the host has the others already. */
  const syncList = (hostId) => store.listAddons({ view: false }).filter((r) => r.host_id === hostId).map((r) => ({
    // An add-on that asks for a newer board is not run on this one.
    id: r.id, on: r.on && !needsBoard(r.manifest, version), ...worksOn(r), settings: r.settings,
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

  /** `guests`, as it is to be found after a restart: only while an add-on that asks for it is added. */
  function keepGuests() {
    const want = guests.size && store.listAddons({ view: false }).some((r) => keepsOff(r.manifest)) ? Object.fromEntries(guests) : null;
    if (JSON.stringify(want) !== JSON.stringify(store.getSetting(GUESTS_KEY) ?? null)) store.setSetting(GUESTS_KEY, want);
  }

  /** Tell each computer whose add-ons keep off shared floors where they work now, when that is not what it was last told. */
  function guestsMoved() {
    keepGuests();
    for (const hostId of new Set(store.listAddons({ view: false }).filter((r) => keepsOff(r.manifest)).map((r) => r.host_id))) {
      const last = synced.get(hostId);
      if (last && store.hostAddons(hostId) > 0 && last.sig !== JSON.stringify(syncList(hostId))) sync(hostId);
    }
  }

  /**
   * A guest's request, before the route it is for: the rows go to the
   * computer in the same queue as whatever this request asks of it, and in
   * front. Looked at when its card has changed, and at each act (a floor may
   * have moved into its building since), never at a poll.
   */
  function noteGuest(relay, { act = false } = {}) {
    if (relay?.role !== 'guest' || !relay.op) return;
    const opens = [...relay.buildings].sort();
    const was = guests.get(relay.op);
    const same = !!was && was.join('\n') === opens.join('\n');
    if (!same) guests.set(relay.op, opens);
    if (!same || act) guestsMoved();
  }

  /** The service has changed or ended a guest's access: the buildings it still opens. */
  function guestCut(op, still) {
    if (still.length) guests.set(op, [...still].sort()); else if (!guests.delete(op)) return;
    guestsMoved();
  }

  /** Keep what a host said of one of its own add-ons. */
  function noteState(hostId, id, state) {
    const row = id ? store.getAddon(id) : null;
    if (!row || row.host_id !== hostId) return null;
    const clean = cleanState(state, row.manifest);
    if (!clean) return null;
    states.set(row.id, clean);
    if (isRemote(row.manifest)) {
      const was = signins.get(row.id);
      const signed = typeof state.signed_in === 'boolean' ? state.signed_in : SIGNIN_STATES.includes(clean.code) ? false : !!was?.signed_in;
      // What went wrong stands until the next press (signIn) or until it is
      // signed in. A state that says nothing of it does not take it away:
      // a check of a row that is not signed in says none.
      const error = cleanSignInError(state.signin_error) ?? (signed && !was?.signed_in ? null : was?.error ?? null);
      signins.set(row.id, { signed_in: signed, error });
    }
    return clean;
  }

  /**
   * A host's answer to a press of Sign in: its page is opening, or why it
   * is not. Kept on the row, where a sign-in's own end comes too, so the
   * page reads one thing whichever it was.
   */
  function noteSignIn(hostId, id, ev) {
    const row = store.getAddon(id);
    if (!row || row.host_id !== hostId || !isRemote(row.manifest)) return;
    if (ev.ok === false) {
      // Ended by a person (a no at the service, Off, Remove) or by its 15
      // minutes: nothing went wrong, and the state says what is asked for.
      if (SIGNIN_ENDED.includes(ev.error)) return;
      // A word that is not one of a sign-in's is still a sign-in that did not start.
      signins.set(id, { signed_in: false, ...signins.get(id), error: cleanSignInError({ code: ev.error, host: ev.host }) ?? { code: 'failed' } });
    } else if (states.get(id)?.code === 'needs_sign_in') {
      // Said before the host's own state for it comes. Only of one that is
      // not signed in: one that is goes on working while somebody signs in
      // again, and its line does not change.
      states.set(id, { code: 'signing_in' });
    }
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
    if (w.op === 'signin') noteSignIn(hostId, w.id, ev);
    if (w.op === 'secret' && ok && Array.isArray(ev.set)) {
      const row = store.getAddon(w.id);
      if (row && row.host_id === hostId) {
        // Only keys that were sent, and only settings this manifest marks sensitive.
        const saved = ev.set.map(nameOf).filter((k) => k && w.keys.includes(k) && row.manifest.user_config?.[k]?.sensitive && has(row.manifest.user_config, k));
        if (saved.length) {
          store.setAddon(row.id, { secret_keys: [...new Set([...row.secret_keys, ...saved])] });
          // Here and not in the route: a value kept after the route stopped waiting was still changed.
          if (w.by) noteSet(w.by, row.manifest, saved);
        }
      }
    }
    // Files the host put in place for a route that has stopped waiting: no row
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

  /** The host an add names, or the refusal already sent. */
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

  /** Why a row's computer cannot be asked (hostCan said no): it is not here, or it runs no add-ons. */
  const nobodyAt = (h, row, res) => (!h || h.operator || !hostHere(h)
    ? refuse(res, 409, 'no_host', { computer: h?.name ?? row.host_id })
    : refuse(res, 409, 'host_old', { computer: h.name }));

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

  /**
   * What a host's add put in place, checked again here: the manifest, and
   * what the board will keep of its files. The icon and the view are
   * measured as they arrived. The connector never comes to the board: its
   * size is the host's word, and a host that sends none has checked it with
   * this same validator.
   */
  function found(ev) {
    const text = (v) => (typeof v === 'string' ? v : null);
    const icon = text(ev.icon);
    const view = text(ev.view);
    const sizes = { connector: isObject(ev.sizes) ? ev.sizes.connector : 0, view: view === null ? null : bytes(view), icon: icon === null ? null : bytes(icon) };
    const v = validateManifest(ev.manifest, sizes, { local });
    return v.ok ? { manifest: v.manifest, icon: v.manifest.icon ? icon : null, view: v.manifest.view ? view : null } : { fault: v.fault };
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
  // settings. It was sent on as addon_invalid, which says what was
  // chosen is at fault. Any other word a host uses still is.
  const HOST_REFUSALS = ['addon_none', 'addon_invalid', 'addon_host_cannot'];
  /** A host's refusal of an add, sent on. */
  const hostRefusal = (res, ev) => refuse(res, 409, HOST_REFUSALS.includes(ev.error) ? ev.error : 'addon_invalid', typeof ev.detail === 'string' && ev.detail ? { detail: ev.detail.slice(0, 300) } : {});

  /* ───────────────────── the routes ───────────────────── */

  // A CSRF lock, as on every route that changes the board (auth.adminGuard):
  // the reads too, since a list of what is installed and a view's html are
  // the owner's alone.
  router.use('/api/addons', auth.adminGuard);
  // server.js already says no-store for all of /api; said here as well
  // because the contract promises it of these answers by name.
  router.use('/api/addons', (_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });

  router.get('/api/addons', held((req, res) => {
    const hosts = hostRows();
    res.json({
      addons: store.listAddons({ view: false }).map((r) => rowOut(r, hosts)),
      // Where an add-on can be added now: the owner's own computers that are
      // here and run them. Never a guest's (`operator`).
      // `here: true` on the board's own computer, as on a row (rowOut).
      // Asked only by a setup that is open for an add-on that keeps off shared
      // floors: what it was opened with may be older than a guest.
      ...(req.query?.shared === '1' ? { floors_shared: [...sharedOf(openFloors())] } : {}),
      can_add: [...hosts.values()].filter(hostCan).map((h) => ({ host_id: h.host_id, name: h.name, ...(hostOwn() === h.host_id ? { here: true } : {}) })),
    });
  }));

  /**
   * A request's body, counted as it comes: null past `most`, and undefined
   * when whoever was sending it went away. Nothing past the limit is kept.
   * The rest of the body is let run out unread for a while after the
   * answer, rather than the connection closed on it: closed at once, a
   * browser still sending reads a lost connection and not the 413 that says
   * why.
   */
  const bodyUpTo = (req, most) => new Promise((resolve) => {
    const over = () => {
      req.removeAllListeners('data');
      req.resume();
      const stop = setTimeout(() => req.destroy(), 10_000);
      stop.unref();
      req.once('close', () => clearTimeout(stop));
      resolve(null);
    };
    if (Number(req.headers['content-length']) > most) { over(); return; }
    const parts = [];
    let size = 0;
    req.on('data', (part) => {
      size += part.length;
      if (size > most) { parts.length = 0; over(); return; }
      parts.push(part);
    });
    req.once('end', () => resolve(Buffer.concat(parts)));
    req.once('error', () => resolve(undefined));
  });

  /**
   * A zip or a folder somebody chose, read here and shown as the list shows
   * its own, before anything is added. Its files are then held under their
   * sum for the add that follows (chosen, above), and nothing else of what
   * was sent is. `again` is the row it was pressed on, "Add again…": the
   * one way a file may be said to be the same add-on as the one before it.
   */
  router.post(ADDON_FILE_PATH, held(async (req, res) => {
    const again = req.query?.again === undefined ? null : nameOf(req.query.again);
    const on = again ? store.getAddon(again) : null;
    if (req.query?.again !== undefined && !again) return bad(res, 'again');
    if (again && !on) return refuse(res, 404, 'addon_unknown');
    const kind = String(req.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase();
    if (kind !== 'application/zip' && kind !== 'application/json') return bad(res, 'content-type');
    const body = await bodyUpTo(req, FILE_MOST);
    if (body === undefined) return undefined;
    if (body === null) return refuse(res, 413, 'too_large');
    let a = null;
    try {
      let folder = null;
      if (kind === 'application/json') { try { folder = JSON.parse(body.toString('utf8'))?.files; } catch { return bad(res, 'files'); } }
      a = addonOf(kind === 'application/zip' ? readZip(body) : readFolder(folder), { local });
    } catch (err) {
      if (!(err instanceof FileFault)) throw err;
      if (err.code === 'too_large') return refuse(res, 413, 'too_large', { file: err.file });
      return err.code === 'bad_request' ? bad(res, 'files') : refuse(res, 409, err.code, err.detail ? { detail: err.detail } : {});
    }
    if (on && a.manifest.id !== on.id) return refuse(res, 409, 'addon_other', { name: a.manifest.name });
    const no = unwelcome(a.manifest);
    if (no) return refuse(res, 409, no[0], no[1]);
    // Chosen again, it is the newest: the oldest out is the one longest unlooked at.
    chosen.delete(a.sum);
    chosen.set(a.sum, { ...a, at: Date.now() });
    prune();
    setTimeout(prune, ADDON_FILE_KEEP_MS + 50).unref();
    const was = store.getAddon(a.manifest.id);
    return res.json({ ...shown(a.manifest, a.icon, was, { same: !!on && on.source === FROM_FILE }), file: a.sum });
  }));

  /**
   * What a request's `settings` come to, read whole before anything is done
   * with any of it: { plain, secrets, forget }, or { bad: <field> }. A key
   * given a value is set, one given nothing (null or "") is emptied, and
   * one not named is left as `saved` has it. The one reading of settings
   * there is, for an add and for a set.
   */
  function settingsIn(manifest, saved, given) {
    if (given !== undefined && !isObject(given)) return { bad: 'settings' };
    const config = manifest.user_config ?? {};
    const plain = { ...saved };
    const secrets = {};
    const forget = [];
    for (const [key, value] of Object.entries(given ?? {})) {
      if (!has(config, key)) return { bad: key };
      const s = config[key];
      const empty = value === null || value === '';
      if (!empty && badValue(s, value)) return { bad: key };
      if (s.sensitive) { if (empty) forget.push(key); else secrets[key] = value; } else if (empty) delete plain[key]; else plain[key] = value;
    }
    return { plain, secrets, forget };
  }

  /**
   * Take a save to the add-on's computer, its row being written: what is to
   * be forgotten, then the sensitive values (a take, once, `takes` above),
   * then its rows. One sync and last, so the first check that comes of it
   * has every setting. Answers { unsaved } (the keys whose values the
   * computer says it did not keep) or { silent: true } when it never
   * answered for them, and is then told no rows.
   *
   * Used by an add and a set alike: a sensitive value has one way to a
   * computer, and every rule about it is on that way. `by` is who is logged
   * for the values; a first add names nobody, since its own row says it all.
   */
  async function carry(hostId, id, { secrets, forget }, by = null) {
    if (forget.length) ask(hostId, 'forget', { id, keys: forget }, { wait: false });
    const keys = Object.keys(secrets);
    let unsaved = [];
    if (keys.length) {
      prune();
      const take = randomBytes(32).toString('hex');
      takes.set(take, { hostId, id, values: secrets, at: Date.now() });
      const ev = await ask(hostId, 'secret', { id, keys, take }, { note: { id, keys, by } });
      // Not taken back: the host may yet come for it inside the take's own
      // time, and its late answer is still kept (applyEvent).
      if (!ev) return { silent: true, unsaved: keys };
      // The host said it did not keep them (its store refused, the take
      // was gone). A first save shows that by `set` staying false. A
      // replaced one cannot: the old value is still kept, so `set` is
      // true and the page read "Saved" for a value that was dropped.
      if (ev.ok === false) unsaved = keys;
    }
    await sync(hostId, { wait: true });
    return { unsaved };
  }

  /**
   * Ask an add-on's computer to open the service's page, the sign-in the
   * person has pressed for. Answers false when the computer never answered.
   * What came of it is on the row (noteSignIn).
   */
  async function signIn(row) {
    // One of the board's own four: it is not to run, or nobody is there to
    // open a page. The row's state says which.
    if (['needs_board', 'off', 'waiting_host', 'host_old'].includes(stateOf(row).code)) return true;
    // The press is what clears the last one's line.
    signins.set(row.id, { signed_in: false, ...signins.get(row.id), error: null });
    return !!await ask(row.host_id, 'signin', { id: row.id }, { ms: ADDON_SIGNIN_WAIT_MS, note: { id: row.id } });
  }

  /** A save's answer: the row as it is listed, and what was not kept when something was not. */
  const rowWith = (id, unsaved) => ({ ...rowOut(store.getAddon(id)), ...(unsaved.length ? { unsaved } : {}) });

  /**
   * The same-source rule (contract, POST /api/addons/add): the sensitive
   * values a person gave to one program are kept for the next version of
   * that program and handed to nothing else that claims its id. From the
   * list over the list's own; or a file said to be the next one of a row
   * that came from a file, on that row ("Add again…"). A file dropped on
   * the page is not that, whatever id it has. And only on the same
   * computer, which is where the values are.
   */
  const keepsSecrets = (was, hostId, source, again) => !!was && was.host_id === hostId && was.source === source && (source !== FROM_FILE || again);

  /**
   * What an add from the list is of: { source, manifest, ask }, or null
   * with the refusal sent. The request names an id and the sum that was on
   * the screen. Everything the computer is told is the board's own copy of
   * the index, and there is no address in it.
   */
  async function fromTheList(id, req, res) {
    const of = await list.entryOf(id);
    // The board's own computer could not read the list: the same two codes
    // the list's own route gives, and no `computer`, which names a host.
    if (of.code) { refuse(res, 409, of.code); return null; }
    if (of.gone) { refuse(res, 409, 'list_gone'); return null; }
    const e = of.entry;
    // The person read one version and the list has another by now: shown the
    // new one, they press again or do not. Without this an add would put in
    // place something nobody had looked at.
    if (e.sha256 !== nameOf(req.body.sha256)) { refuse(res, 409, 'list_changed', { entry: listOut(e, store.getAddon(id)) }); return null; }
    return { source: `list:${id}`, manifest: e.manifest, ask: () => ({ list: { version: e.manifest.version, size: e.size, sha256: e.sha256 } }) };
  }

  /** What an add from a file is of, as fromTheList's. The files wait under a take for the computer to come for them. */
  function fromAFile(hostId, req, res) {
    prune();
    const c = chosen.get(nameOf(req.body.file));
    if (!c) { refuse(res, 409, 'file_gone'); return null; }
    return { source: FROM_FILE, manifest: c.manifest, ask: () => {
      const take = randomBytes(32).toString('hex');
      fileTakes.set(take, { hostId, files: c.files, at: Date.now() });
      setTimeout(prune, ADDON_FILE_TAKE_MS + 50).unref();
      return { file: { sha256: c.sum, take } };
    } };
  }

  router.post('/api/addons/add', held(async (req, res) => {
    const body = req.body ?? {};
    // From the list or from a file. The two differ in where the board has
    // the add-on from and in what the host is handed, and in nothing after.
    const listed = body.list !== undefined;
    const id = listed ? nameOf(body.list) : null;
    if (listed && (!id || !/^[a-z][a-z0-9-]{0,23}$/.test(id) || body.file !== undefined)) return bad(res, 'list');
    const sum = nameOf(listed ? body.sha256 : body.file);
    if (!sum || !/^[0-9a-f]{64}$/.test(sum)) return bad(res, listed ? 'sha256' : 'file');
    if (body.again !== undefined && (typeof body.again !== 'boolean' || listed)) return bad(res, 'again');
    if (body.signin !== undefined && typeof body.signin !== 'boolean') return bad(res, 'signin');
    // Said before anything is done, as the route below says it: added first
    // and refused after, one press would be half done.
    if (body.signin && req.relay) return refuse(res, 403, 'host_not_yours');
    const h = listed ? listHost(id, req, res) : hostFor(req, res);
    if (!h) return undefined;
    const hostId = h.host_id;
    const from = listed ? await fromTheList(id, req, res) : fromAFile(hostId, req, res);
    if (!from) return undefined;
    const { source, manifest } = from;
    if (body.signin && !isRemote(manifest)) return bad(res, 'signin');
    // All of it before the host hears of any: these are the board's own
    // reasons, and it knows them from what it showed.
    const early = unwelcome(manifest);
    if (early) return refuse(res, 409, early[0], early[1]);
    const before = store.getAddon(manifest.id);
    let where = null;
    if (!before) {
      where = body.floors === undefined && !asksFloors(manifest) ? { all_floors: false, floors: [] } : floorsIn(body.floors);
      if (!where) return bad(res, 'floors');
    }
    const settings = (row) => settingsIn(manifest, row ? keptSettings(manifest, row.settings) : {}, body.settings);
    const wrong = settings(before).bad;
    if (wrong) return bad(res, wrong);

    // `keep`: whether the sensitive values it has are this one's too. The
    // host holds that against its own note of where the add-on came from,
    // and keeps them only when both say so.
    const keep = keepsSecrets(before, hostId, source, body.again === true);
    const ev = await ask(hostId, 'add', { id: manifest.id, manifest, keep, ...from.ask() }, { ms: ADDON_ADD_WAIT_MS });
    if (!ev) return silent(res);
    if (ev.ok === false) {
      // What was fetched is not what the copy of the index says. Either may
      // be the one at fault, so the copy goes and the next ask reads the
      // list again. A fetch that failed lets it go as well: an archive that
      // left the list since the copy was made (a new version takes its
      // place there) reads as one that cannot be fetched, and with the copy
      // kept every "try again" for ten minutes would ask for it again.
      if (listed && (ev.error === 'list_mismatch' || ev.error === 'list_unreachable')) {
        list.drop();
        return refuse(res, 409, ev.error, { ...(ev.error === 'list_unreachable' ? { computer: h.name } : {}), ...(typeof ev.detail === 'string' && ev.detail ? { detail: ev.detail.slice(0, 300) } : {}) });
      }
      // The files were not there when the host came for them (a board that
      // restarted, a host that was a minute behind): sent again, they are.
      if (!listed && ev.error === 'take_gone') return refuse(res, 409, 'file_gone');
      return hostRefusal(res, ev);
    }
    const f = found(ev);
    // The host has held what it found to the manifest it was sent, and this
    // holds the host to it: the row is what the person was shown, or there
    // is none. (By way of JSON, as the host's word has come: a default of -0
    // is 0 there.)
    const other = !f.fault && !isDeepStrictEqual(f.manifest, JSON.parse(JSON.stringify(manifest)));
    if (other && listed) list.drop();
    const no = f.fault ? ['addon_invalid', { detail: f.fault }] : other ? [listed ? 'list_mismatch' : 'addon_invalid', {}] : unwelcome(manifest);
    if (no) {
      // The host has put files in place that the board will not keep. With
      // no row for them, they are taken away again; ones that replaced a
      // row's are left, and its own check then says its tools differ. A host
      // makes that check, and says a state again at all, only once it is
      // told its rows: without the sync the row kept the state of the files
      // before these.
      if (!store.getAddon(manifest.id)) ask(hostId, 'remove', { id: manifest.id }, { wait: false });
      else sync(hostId);
      return refuse(res, 409, no[0], no[1]);
    }
    // Read again: the host may have had half a minute, and the row may have been set or removed in it.
    const was = store.getAddon(manifest.id);
    const put = settings(was);
    const sensitive = Object.entries(manifest.user_config ?? {}).filter(([, s]) => s.sensitive).map(([k]) => k);
    /**
     * Decided here as well as on the host, from what the row itself
     * recorded, so a host that has lost its own note of the source cannot
     * say "same" for something that merely claims the id; and then the host
     * is told to forget, since it believes it kept.
     */
    const same = keep && keepsSecrets(was, hostId, source, body.again === true) && ev.same_source === true;
    const dropped = Array.isArray(ev.dropped) ? ev.dropped.map(nameOf) : [];
    const kept = same ? was.secret_keys.filter((k) => sensitive.includes(k) && !dropped.includes(k) && !put.forget.includes(k)) : [];
    if (!same && ev.same_source === true) ask(hostId, 'forget', { id: manifest.id }, { wait: false });
    // It has moved to another computer: the one it was on gives it up, files and values.
    if (was && was.host_id !== hostId && store.hostAddons(was.host_id) > 0) ask(was.host_id, 'remove', { id: was.id }, { wait: false });
    // What its view kept is held to the sensitive values' own rule, by the
    // same word (`same`): kept for the next version of the same program,
    // and handed to nothing else that claims its id.
    if (was && !(same && manifest.storage === true)) store.addonStoreClear(manifest.id);
    unsaid(manifest.id);
    // (`where` is null only when the row this replaces went while the host was asked.)
    const place = where ?? floorsIn(body.floors) ?? { all_floors: false, floors: [] };
    store.putAddon({
      id: manifest.id, host_id: hostId, manifest, icon: f.icon, view: f.view, source,
      on: was ? was.on : true,
      all_floors: was ? was.all_floors : place.all_floors,
      floors: was ? was.floors : place.floors,
      settings: put.plain,
      secret_keys: kept,
    });
    const by = actorOf(req);
    if (!was) noteAct(by, 'add', manifest, `added "${manifest.name}" ${manifest.version}`);
    else {
      // The same version over itself has its row too: its files were put in
      // place again, and the board never sees whether the connector's differ.
      // One of another name is another program as far as a reader can tell.
      const { name, version: from } = was.manifest;
      noteAct(by, 'update', manifest, name !== manifest.name ? `replaced "${name}" ${from} with "${manifest.name}" ${manifest.version}`
        : from === manifest.version ? `added "${name}" ${from} again` : `updated "${name}" from ${from} to ${manifest.version}`);
      noteSet(by, manifest, [...moved(manifest, body.settings, was.settings, put.plain), ...put.forget.filter((k) => was.secret_keys.includes(k))]);
    }
    workKept();
    keepGuests();
    // The row is made, and the rest is not a reason to refuse the add: a
    // sensitive value the computer never answered for is one it has not
    // said it kept, and a first check that does not come leaves the row
    // reading "checking".
    const told = await carry(hostId, manifest.id, { secrets: put.secrets, forget: same ? was.secret_keys.filter((k) => !kept.includes(k) && !dropped.includes(k)) : [] }, was ? by : null);
    if (told.silent) sync(hostId);
    // Last, and with its rows told: the computer signs in to what it has
    // been told is added and on. Nothing that comes of it undoes the add.
    if (body.signin && store.getAddon(manifest.id)) await signIn(store.getAddon(manifest.id));
    // (Removed on another page while the computer was asked.)
    if (!store.getAddon(manifest.id)) return refuse(res, 404, 'addon_unknown');
    return res.json(rowWith(manifest.id, told.unsaved));
  }));

  router.post('/api/addons/set', held(async (req, res) => {
    const row = rowFor(req.body?.id, res);
    if (!row) return undefined;
    const body = req.body ?? {};
    // Everything is read before anything is written: a request is taken whole or not at all.
    if (body.on !== undefined && typeof body.on !== 'boolean') return bad(res, 'on');
    const where = body.floors === undefined ? null : floorsIn(body.floors);
    if (body.floors !== undefined && !where) return bad(res, 'floors');
    const put = settingsIn(row.manifest, row.settings, body.settings);
    if (put.bad) return bad(res, put.bad);
    const { secrets, forget } = put;
    const h = hostRows().get(row.host_id);
    const can = hostCan(h);
    // A sensitive value has one place to go. With nobody there to take it,
    // it is refused rather than held for a computer that may not come back.
    if ((Object.keys(secrets).length || forget.length) && !can) {
      return nobodyAt(h, row, res);
    }
    store.setAddon(row.id, {
      ...(body.on !== undefined ? { on: body.on } : {}),
      ...(where ? where : {}),
      ...(body.settings !== undefined ? { settings: put.plain } : {}),
      ...(forget.length ? { secret_keys: row.secret_keys.filter((k) => !forget.includes(k)) } : {}),
    });
    const by = actorOf(req);
    if (body.on !== undefined && body.on !== row.on) noteAct(by, body.on ? 'on' : 'off', row.manifest, `turned ${body.on ? 'on' : 'off'} "${row.manifest.name}"`);
    if (where) noteFloors(by, row, where);
    noteSet(by, row.manifest, [...moved(row.manifest, body.settings, row.settings, put.plain), ...forget.filter((k) => row.secret_keys.includes(k))]);
    const told = can ? await carry(row.host_id, row.id, put, by) : { unsaved: [] };
    if (told.silent) return silent(res);
    return res.json(rowWith(row.id, told.unsaved));
  }));

  /**
   * Sign in, and sign in again. The page the service has for it is opened
   * by the add-on's computer, in the browser there, since the answer comes
   * back to that computer alone. So never through the service, whoever asks,
   * as the host's doors are not: the page would open where the person who
   * pressed cannot see it.
   */
  router.post('/api/addons/signin', held(async (req, res) => {
    if (req.relay) return refuse(res, 403, 'host_not_yours');
    const row = rowFor(req.body?.id, res);
    if (!row) return undefined;
    if (!isRemote(row.manifest)) return bad(res, 'id');
    const h = hostRows().get(row.host_id);
    if (!hostCan(h)) return nobodyAt(h, row, res);
    if (!await signIn(row)) return silent(res);
    const after = store.getAddon(row.id);
    return after ? res.json(rowOut(after)) : refuse(res, 404, 'addon_unknown');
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
    noteAct(actorOf(req), 'remove', row.manifest, `removed "${row.manifest.name}" ${row.manifest.version}`);
    workKept();
    unsaid(row.id);
    keepGuests();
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
    const floors = viewFloors(row);
    return res.json({
      html: viewHtml(row.view),
      // The theme, colours and fonts are the page's to add: the board does not know them.
      init: { api: 1, addon: { id: m.id, name: m.name, version: m.version }, floor: floors[0]?.id ?? null, floors, agent: null, can: canOf(m) },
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
      const works = worksOn(row);
      if (!at || !(works.all_floors ? floorNames().has(at) : works.floors.includes(at))) return no('off');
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

  /* ───────────────────── the work record, and what a view keeps (0.20.3) ───────────────────── */

  /**
   * The floors whose record an add-on may read: the ones it works on
   * (worksOn). A view for the whole board that was never asked for floors
   * (it has no tools) works on the whole board, less the floors a guest can
   * reach when it keeps off them. That includes a floor whose last desk has
   * moved off it, which the board no longer lists: its hours were worked.
   */
  function readFloors(row) {
    const at = worksOn(row);
    const every = () => { const all = [...new Set([...floorNames().keys(), ...store.workFloors()])]; const shared = keepsOff(row.manifest) ? sharedOf(all) : new Set(); return all.filter((f) => !shared.has(f)); };
    if (at.all_floors) return every();
    if (at.floors.length || asksFloors(row.manifest)) return at.floors;
    return row.manifest.view?.scope === 'board' ? every() : [];
  }

  /** Whether an add-on is not to run at all here: off, or written for a later board. */
  const isOff = (row) => !row.on || !!needsBoard(row.manifest, version);

  /**
   * When agents worked, for a view that was granted it (`reads: ["work"]`).
   * The page asks, never the frame. Times and names only: no word of a
   * turn, a message, a task or a prompt is in the table to give.
   */
  router.get('/api/addons/read', held((req, res) => {
    const row = rowFor(req.query?.id, res);
    if (!row) return undefined;
    if (nameOf(req.query?.what) !== 'work') return bad(res, 'what');
    if (!canOf(row.manifest).includes('read.work')) return refuse(res, 403, 'not_granted');
    if (isOff(row)) return refuse(res, 409, 'off');
    const from = sqlTime(req.query?.from);
    const to = sqlTime(req.query?.to);
    if (!from) return bad(res, 'from');
    if (!to) return bad(res, 'to');
    if (to.at < from.at || to.at - from.at > WORK_RANGE_DAYS * 86_400_000) return refuse(res, 400, 'bad_range');
    const cursor = req.query?.cursor === undefined ? 0 : Number(req.query.cursor);
    if (!Number.isSafeInteger(cursor) || cursor < 0 || (req.query?.cursor !== undefined && !/^\d{1,15}$/.test(String(req.query.cursor)))) return bad(res, 'cursor');
    let floors = readFloors(row);
    if (req.query?.floor !== undefined) {
      const floor = nameOf(req.query.floor);
      const at = floor ? store.resolveAlias?.(floor, null)?.channel ?? floor : null;
      if (!floor) return bad(res, 'floor');
      // A floor it is not on: the word a call there gets.
      if (!floors.includes(at)) return refuse(res, 409, 'off');
      floors = [at];
    }
    const found = store.readWork({ channels: floors, from: from.text, to: to.text, cursor, limit: WORK_PAGE + 1 });
    const page = found.slice(0, WORK_PAGE);
    const names = floorNames();
    const hosts = hostRows();
    const people = store.listProfiles();
    return res.json({
      rows: page.map((r) => ({
        id: r.id, floor: r.channel, floor_name: names.get(r.channel) ?? r.channel,
        agent: r.agent, agent_name: people[r.agent]?.persona ?? r.agent,
        // Its name or nothing: a computer this board has no row for (a backup
        // brought here) has only the board's own id for it, which is no name.
        computer: hosts.get(r.host_id)?.name ?? null, session: r.session_id ?? null,
        kind: r.kind, ask: r.ask ?? null,
        // SQLite's own text, UTC with no zone on it: through iso(), or a
        // board east of Greenwich reads each one hours early. An end the
        // board gave itself is from `last_seen`, which has no milliseconds:
        // it says .000, so every time here has one form.
        start: isoMs(r.started_at), end: isoMs(r.ended_at), cut: r.cut === 1,
        ...(r.tokens_in !== null ? { tokens_in: r.tokens_in } : {}),
        ...(r.tokens_out !== null ? { tokens_out: r.tokens_out } : {}),
        ...(r.cost_usd !== null ? { cost_usd: r.cost_usd } : {}),
        ...(r.model !== null ? { model: r.model } : {}),
      })),
      next: found.length > WORK_PAGE ? page[page.length - 1].id : null,
    });
  }));

  /**
   * What a view keeps for itself (`storage: true`): a few plain values
   * under its own keys. Past a limit it is refused whole, never cut: a view
   * that read back less than it wrote would not know.
   */
  router.post('/api/addons/store', held((req, res) => {
    const row = rowFor(req.body?.id, res);
    if (!row) return undefined;
    const body = req.body ?? {};
    const op = nameOf(body.op);
    if (!['get', 'set', 'delete', 'keys'].includes(op)) return bad(res, 'op');
    if (!canOf(row.manifest).includes('store')) return refuse(res, 403, 'not_granted');
    if (isOff(row)) return refuse(res, 409, 'off');
    if (op === 'keys') return res.json({ keys: store.addonStoreKeys(row.id).map((k) => k.key) });
    const key = typeof body.key === 'string' && STORE_KEY.test(body.key) ? body.key : null;
    if (!key) return bad(res, 'key');
    if (op === 'get') {
      const text = store.addonStoreGet(row.id, key);
      return res.json({ value: text === undefined ? null : JSON.parse(text) });
    }
    if (op === 'delete') { store.addonStoreDelete(row.id, key); return res.json({ ok: true }); }
    // A value that is null is a value; one that is not there is not.
    if (!has(body, 'value') || body.value === undefined) return bad(res, 'value');
    const text = JSON.stringify(body.value);
    const others = store.addonStoreKeys(row.id).filter((k) => k.key !== key);
    if (bytes(text) > STORE_VALUE || others.length >= STORE_KEYS || others.reduce((n, k) => n + k.bytes, 0) + bytes(text) > STORE_ALL) return refuse(res, 413, 'store_full');
    store.addonStoreSet(row.id, key, text);
    return res.json({ ok: true });
  }));

  /**
   * The record's clock, running only while it is kept (store.onWork says
   * when that changes): a computer that went away without a word closes its
   * desks' spans, as cut. Old rows are another timer's, once a day whether
   * or not a reader is added: a board can run for months after its last
   * reader was removed, and what that one left behind still gets old.
   */
  const WORK_SWEEP_MS = Number(env.ORCH_WORK_SWEEP_MS) > 0 ? Number(env.ORCH_WORK_SWEEP_MS) : 30_000;
  let workTimer = null;
  const workTick = () => {
    const hosts = hostRows();
    store.cutWorkGone((hostId) => { const h = hosts.get(hostId); return !h || !hostHere(h); });
  };
  const workClock = (on) => {
    if (on && !workTimer) { workTimer = setInterval(workTick, WORK_SWEEP_MS); workTimer.unref(); }
    if (!on && workTimer) { clearInterval(workTimer); workTimer = null; }
  };
  // (A stand-in store in a suite may have none of these: `?.`.)
  store.onWork?.((on) => {
    workClock(on);
    // The first reader added: a desk that is at work now is recorded from
    // now, not from its next change. (Not at a start: a desk the last run
    // left working opens its span when its computer registers.)
    if (on) { const hosts = hostRows(); for (const d of store.listHostedDesks()) { const h = hosts.get(d.host_id); if (h && hostHere(h)) store.noteWork(d.channel, d.agent); } }
  });
  store.pruneWork?.(WORK_KEEP_DAYS);
  if (store.pruneWork) setInterval(() => { try { store.pruneWork(WORK_KEEP_DAYS); } catch (err) { console.error(`[orchestratinator] add-ons: the work record's old rows were not dropped: ${err.code ?? err.name}`); } }, Number(env.ORCH_WORK_PRUNE_MS) > 0 ? Number(env.ORCH_WORK_PRUNE_MS) : 86_400_000).unref();
  workClock(store.workOn?.() === true);
  /** After a row is written or removed: whether the record is kept is read again, here and never at a desk's change. */
  function workKept() { store.workRefresh?.(); }

  /* ───────────────────── the public list (Stage 2) ───────────────────── */

  /**
   * What the last good read of the list said, for "Update available" on a
   * row: longer than the ten minutes the list itself is kept, and across a
   * restart, so a row does not lose its line until the next day's read.
   *
   * Written down (settings, `addons.list`) for the add-ons added from the
   * list alone, and only what updateOf reads of each one's manifest. With
   * none added from it nothing is written, and a board that has never had
   * one keeps the database it had.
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
    seen = { at: r.at, entries: new Map([...r.entries].map(([id, e]) => [id, e.manifest])) };
    const rows = fromList();
    if (!rows.length && !store.getSetting(SEEN_KEY)) return;
    const mine = rows.map((row) => seen.entries.get(row.id)).filter(Boolean);
    store.setSetting(SEEN_KEY, { at: r.at, entries: mine.map((m) => ({ id: m.id, version: m.version, compatibility: m.compatibility ?? null })) });
  };
  // The copy was wrong about an add-on somebody pressed: nothing is offered from it, here or after a restart.
  const onDrop = () => { seen = NONE_SEEN; if (store.getSetting(SEEN_KEY)) store.setSetting(SEEN_KEY, null); };

  // Read when the owner's page asks for the list or for one of its add-ons,
  // and once a day while one added from it is there (src/addon-list.js).
  const list = createAddonList({ env, version, onRead, onDrop });
  const daily = createDailyRead({ list, env, wanted: () => dailyCheck() && fromList().length > 0, lastAt: () => seen.at });

  /** An entry of the list as the page draws it, beside the row of that id when there is one: from anywhere, since one id is one add-on. */
  const listOut = (e, row) => ({
    ...shown(e.manifest, e.icon, row, { same: !!row && isListed(row), listed: true }),
    // Said back by an add, so that what is added is what was on the screen.
    sha256: e.sha256,
    // Only where a press of Update would be taken (canUpdate).
    update: canUpdate(row, e.manifest),
    featured: e.featured,
    // For a person to open, so made here from the id and never read from the index.
    page: `${LIST_PAGE}/${e.manifest.id}`,
  });

  /**
   * `?held=1` is for a page that is loaded before anybody looks at it (the
   * app's Add-ons tab): the copy this board has in memory, however old, or
   * `not_read` with none. It starts no read and does not make the copy last
   * longer, so nobody's GitHub is asked for a screen nobody has opened. The
   * page asks without it once it is seen.
   *
   * `?fresh=1` is a person's press ("Check for updates"): the repository is
   * read now, whatever copy is held. A read that works renews the rows'
   * "Update available" as any does (onRead); one that does not leaves the
   * held copy and the rows as they were, and answers its code.
   */
  router.get('/api/addons/list', held(async (req, res) => {
    const r = req.query?.held === '1' ? list.held() ?? { code: 'not_read' } : await list.get({ fresh: req.query?.fresh === '1' });
    // A list that cannot be read is not a fault of the board's: 200, and a code the page has words for.
    if (r.code) return res.json({ list: null, code: r.code });
    const rows = new Map(store.listAddons({ view: false }).map((x) => [x.id, x]));
    return res.json({ list: [...r.entries.values()].map((e) => listOut(e, rows.get(e.manifest.id))), read_at: new Date(r.at).toISOString() });
  }));

  /**
   * The computer an add from the list goes to, or the refusal already sent.
   *
   * An add-on that was added from the list is on one computer, and its
   * update is fetched by that computer whatever the request names: the
   * page's Update is pressed on the add-on's row, not on a computer, and a
   * second copy on another of the owner's computers is not what it means.
   * Anything else (a new one, or one added from a file) goes where the
   * request says, as a file's does.
   */
  function listHost(id, req, res) {
    const row = store.getAddon(id);
    return row && row.source === `list:${id}` ? hostFor({ body: { host_id: row.host_id } }, res) : hostFor(req, res);
  }

  /* ───────────────────── the host's doors ───────────────────── */

  /**
   * What waits under a take, for the host it waits for; else the refusal,
   * already sent. Once: the take is forgotten as it is read, whoever asked
   * and whatever is answered, so a second asker is told nothing, and so is
   * the first if it asks again.
   */
  function taken(from, req, res) {
    res.set('Cache-Control', 'no-store');
    prune();
    // Never through the service, whoever asks: no host that came that way has
    // add-ons (noteHost), and a guest is refused before this (GUEST_DENY). The
    // take is left as it is, so the asking does not use it up.
    if (req.relay) { refuse(res, 403, 'host_not_yours'); return null; }
    const take = nameOf(req.body?.take);
    const t = take ? from.get(take) : null;
    if (take) from.delete(take);
    if (!t) { refuse(res, 404, 'take_gone'); return null; }
    if (nameOf(req.body?.host_id) !== t.hostId) { refuse(res, 403, 'host_not_yours'); return null; }
    return t;
  }

  /** A host comes for the sensitive values a `secret` item named. */
  router.post('/api/host/addon-secret', auth.ingestGuard, held((req, res) => {
    const t = taken(takes, req, res);
    return t && res.json({ ok: true, id: t.id, values: t.values });
  }));

  /** And for the files of an add from a zip or a folder, once, by the same rules. */
  router.post('/api/host/addon-files', auth.ingestGuard, held((req, res) => {
    const t = taken(fileTakes, req, res);
    return t && res.json({ files: t.files });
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

  return { router, applyEvent, noteHost, noteGuest, guestCut, floorsMoved: guestsMoved, floorList, ofTool, states, takes, fileTakes, chosen, waiting, list, daily };
}
