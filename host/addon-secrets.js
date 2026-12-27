/**
 * Where an add-on's sensitive settings are kept on this computer (contract
 * board.addons, "the host"). A key or a token never reaches the board's
 * database, so never a backup; it is kept here, and nowhere else.
 *
 *   get(addon, key)       { value: '<text>' } | { value: null } | { unreadable: true }
 *   set(addon, key, text) { ok: true } | { ok: false, error }
 *   forget(addon, key?)   { ok: true } | { ok: false, error }   no key: every key of that add-on
 *
 * Two places, one shape:
 *
 *   the parent   ORCH_ADDON_SECRETS=parent: the process that started this
 *                host keeps them (the desktop app, in the operating system's
 *                credential store) and is asked over the host's own port,
 *                the way the folder dialog is (host/dialog.js):
 *                  host → app  { type: 'addon-secret', id, op: 'get' | 'set' | 'delete', addon, key?, value? }
 *                  app → host  { type: 'addon-secret', id, ok: true, value?, unreadable? }
 *                              { type: 'addon-secret', id, ok: false, error }
 *   a file       anything else: one JSON file beside the host's own config,
 *                mode 0600, for a host with no app around it (Docker, launchd).
 *
 * `unreadable` is a store that is away, not a value that is missing: a
 * keyring that has not been unlocked, an app that did not answer in time.
 * The value is still saved, so the person is never asked for it again; the
 * host reads it again later (Addons.beat).
 */
import { randomUUID } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { writeJson } from './mcp.js';

/** How long the parent is given to answer one request. A credential store can
 *  stand behind a prompt of the operating system's own; one not answered by
 *  then reads as unreadable, and is asked again later. */
export const SECRET_TIMEOUT_MS = Number(process.env.ORCH_ADDON_SECRET_TIMEOUT_MS ?? 5000);

// The names both stores may assume (the manifest's validator holds an id and
// a key to these, and the app refuses anything else). Checked here once more,
// in front of either store: a key is part of a file's JSON path and of a
// credential's name, and one that never matched must not reach either.
export const ADDON_NAME = /^[a-z][a-z0-9-]{0,23}$/;
export const KEY_NAME = /^[A-Za-z0-9_-]{1,64}$/;

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

/** The file. Read whole at each call: it is a few hundred bytes, and another run of the host may have written it. */
export function fileStore(file) {
  const read = () => {
    try {
      const j = JSON.parse(readFileSync(file, 'utf8'));
      return isObj(j) ? j : null;
    } catch (err) { return err?.code === 'ENOENT' ? {} : null; }
  };
  const write = (all) => {
    // Nothing left to keep: no file left behind (Remove leaves nothing).
    if (!Object.keys(all).length) { rmSync(file, { force: true }); return; }
    // 0600 before the first value is in it, and writeJson keeps a file's
    // mode from then on. Written through writeJson for its rename: a reader
    // never sees half a file.
    if (!existsSync(file)) {
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, '{}\n', { mode: 0o600, flag: 'wx' });
    }
    if (statSync(file).mode & 0o077) chmodSync(file, 0o600);
    writeJson(file, all);
  };
  return {
    kind: 'file',
    async get(addon, key) {
      const all = read();
      if (!all) return { unreadable: true };
      const v = all[addon]?.[key];
      return { value: typeof v === 'string' && v !== '' ? v : null };
    },
    async set(addon, key, value) {
      const all = read();
      // A file that does not read is left as it is: written over, every
      // other add-on's values would go with it.
      if (!all) return { ok: false, error: `${file} could not be read` };
      try { write({ ...all, [addon]: { ...(isObj(all[addon]) ? all[addon] : {}), [key]: value } }); } catch (err) { return { ok: false, error: err.code ?? err.message }; }
      return { ok: true };
    },
    async forget(addon, key) {
      const all = read();
      if (!all) return { ok: false, error: `${file} could not be read` };
      if (!isObj(all[addon])) return { ok: true };
      const mine = { ...all[addon] };
      if (key === undefined) for (const k of Object.keys(mine)) delete mine[k]; else delete mine[key];
      const next = { ...all };
      if (Object.keys(mine).length) next[addon] = mine; else delete next[addon];
      try { write(next); } catch (err) { return { ok: false, error: err.code ?? err.message }; }
      return { ok: true };
    },
  };
}

/**
 * The parent. One request and one answer, matched by id, and one request at
 * a time: the app answers each when its store has finished, in no promised
 * order across ids, so a set and a get of one key sent together are not
 * ordered (the contract, "the host"). Sent one after the other, they are.
 * An answer that comes after its request's limit is for an id nobody waits
 * on, and is dropped.
 */
export function parentStore(port, { timeoutMs = SECRET_TIMEOUT_MS } = {}) {
  let line = Promise.resolve();
  const ask = (msg) => {
    const run = () => new Promise((resolve) => {
      const id = randomUUID();
      let off = () => {};
      const timer = setTimeout(() => { off(); resolve(null); }, timeoutMs);
      off = port.on((m) => {
        if (!m || typeof m !== 'object' || m.type !== 'addon-secret' || m.id !== id) return;
        clearTimeout(timer);
        off();
        resolve(m);
      });
      port.post({ type: 'addon-secret', id, ...msg });
    });
    const answer = line.then(run, run);
    line = answer;
    return answer;
  };
  const failed = (m) => (m ? String(m.error ?? 'the app refused it').slice(0, 200) : `the app did not answer within ${Math.round(timeoutMs / 1000)}s`);
  return {
    kind: 'parent',
    async get(addon, key) {
      const m = await ask({ op: 'get', addon, key });
      // No answer, a refusal, or the store saying it cannot be read just
      // now: all three are "ask again later", never "there is none".
      if (!m || m.ok !== true || m.unreadable === true) return { unreadable: true };
      return { value: typeof m.value === 'string' && m.value !== '' ? m.value : null };
    },
    async set(addon, key, value) {
      const m = await ask({ op: 'set', addon, key, value });
      return m?.ok === true ? { ok: true } : { ok: false, error: failed(m) };
    },
    async forget(addon, key) {
      const m = await ask({ op: 'delete', addon, ...(key === undefined ? {} : { key }) });
      return m?.ok === true ? { ok: true } : { ok: false, error: failed(m) };
    },
  };
}

/** Which store this host was told to use: 'parent' or 'file'. */
export const secretsKind = (env = process.env) => (env.ORCH_ADDON_SECRETS === 'parent' ? 'parent' : 'file');

/**
 * The store for this host, with the names checked in front of it, or null
 * when it has none: told to ask a parent it was not started with.
 */
export function openSecrets({ env = process.env, file, port = null, timeoutMs } = {}) {
  const store = secretsKind(env) === 'parent' ? (port ? parentStore(port, { timeoutMs }) : null) : (file ? fileStore(file) : null);
  if (!store) return null;
  const named = (addon, key, keyOwed) => ADDON_NAME.test(String(addon ?? '')) && (key === undefined ? !keyOwed : typeof key === 'string' && KEY_NAME.test(key));
  return {
    kind: store.kind,
    get: async (addon, key) => (named(addon, key, true) ? store.get(addon, key) : { value: null }),
    set: async (addon, key, value) => (named(addon, key, true) && typeof value === 'string' && value !== '' ? store.set(addon, key, value) : { ok: false, error: 'not a name or a value this store keeps' }),
    forget: async (addon, key) => (named(addon, key, false) ? store.forget(addon, key) : { ok: false, error: 'not a name this store keeps' }),
  };
}
