/* What the board sent, put into what this window holds (0.19.2; contract
   board.mobile, "changes only"; the board's half is src/changes.js).

   Loaded ahead of app.js and floor.js, which read the two polled payloads
   through `boardReader`. Everything they are handed is a whole payload, as
   before: nothing that draws knows that only the changes travelled. Tested in
   test/traffic.mjs, which runs this same file. */
(() => {
  /**
   * `held` with the changes in `ans` put in, or null when they do not fit
   * what is held (the caller then asks for everything). Nothing in `held` is
   * altered, and a piece that did not change is the same object in both.
   */
  function mergeChanges(held, ans) {
    if (!held || ans.since !== held.rev) return null;
    const out = fieldsIn(held, ans);
    out.rev = ans.rev;
    if ('now' in ans) {
      if ('now' in held) out.now = ans.now;
      // /api/state's clock is inside `server`, with the uptime it goes with.
      if (out.server && 'now' in out.server) {
        const up = Math.round((Date.parse(ans.now) - Date.parse(out.server.started_at)) / 1000);
        out.server = { ...out.server, now: ans.now, ...(Number.isFinite(up) ? { uptime_seconds: up } : {}) };
      }
    }
    if (!ans.channels) return out;
    const channels = listIn(held.channels, 'channel', ans.channels, (was, entry) => {
      const c = fieldsIn(entry.new ? { channel: entry.channel } : was, entry);
      for (const [list, part] of Object.entries(entry)) {
        if (!part || typeof part !== 'object' || list === 'set' || list === 'gone') continue;
        const next = listIn(entry.new ? [] : was[list] ?? [], 'agent', part, (_, item) => item);
        if (!next) return null;
        c[list] = next;
      }
      return c;
    });
    if (!channels) return null;
    out.channels = channels;
    return out;
  }
  function fieldsIn(was, part) {
    const out = { ...was, ...(part.set ?? {}) };
    for (const k of part.gone ?? []) delete out[k];
    return out;
  }
  /** A list kept by name: the changed items put in, then the order as it now stands. Null when a name is not there. */
  function listIn(was, id, part, put) {
    const items = new Map((was ?? []).map((x) => [x[id], x]));
    for (const entry of part.changed ?? []) {
      const before = items.get(entry[id]);
      if (!before && !part.order) return null;
      const next = put(before ?? { [id]: entry[id] }, entry);
      if (!next) return null;
      items.set(entry[id], next);
    }
    const out = (part.order ?? (was ?? []).map((x) => x[id])).map((k) => items.get(k));
    return out.includes(undefined) ? null : out;
  }

  /* Fields that move on every read: never a change by themselves, so the copy
     here may hold an older value than the board's. */
  const CLOCKS = new Set(['now', 'uptime_seconds', 'waiting_seconds', 'folders_at', 'last_seen', 'seen_at']);
  /** The first place two payloads differ, clocks aside, or null. */
  function firstDifference(a, b, at = '') {
    if (a === b) return null;
    if (a && b && typeof a === 'object' && typeof b === 'object' && Array.isArray(a) === Array.isArray(b)) {
      if (Array.isArray(a) && a.length !== b.length) return `${at} (${a.length} and ${b.length})`;
      for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
        if (CLOCKS.has(k)) continue;
        const d = firstDifference(a[k], b[k], `${at}.${k}`);
        if (d) return d;
      }
      return null;
    }
    return at || '(all of it)';
  }

  /* How often a window reads everything again whatever it holds, so a mistake
     in the above mends itself and is written to the console. */
  const WHOLE_EVERY_MS = 5 * 60_000;

  /**
   * The one reader of a polled payload. `get(url)` is the caller's own fetch
   * (its timeout, its errors) and answers parsed JSON; what comes back is a
   * whole payload of the caller's own, free to be altered: the copy kept here
   * is never handed out.
   * A board that sends no `rev` is from before this, or has it turned off,
   * and is read as it always was.
   */
  function boardReader(path, { wholeEvery = WHOLE_EVERY_MS, now = Date.now, log = console, check = () => false } = {}) {
    let held = null;
    let wholeAt = 0;
    const stats = { whole: 0, changes: 0, compared: 0, differed: [] };
    const url = (rev) => `${path}?since=${encodeURIComponent(rev ?? '')}`;
    async function whole(get) {
      const body = await get(url(null));
      stats.whole += 1;
      if (held && body.rev != null && held.rev === body.rev) {
        stats.compared += 1;
        const d = firstDifference(held, body);
        if (d) { stats.differed.push(d); log.warn(`${path}: what this window held was not what the board has, at ${d}. Read whole again.`); }
      }
      held = body.rev == null ? null : body;
      wholeAt = now();
      return body;
    }
    async function read(get) {
      let body;
      if (!held || now() - wholeAt >= wholeEvery) body = await whole(get);
      else {
        const base = held;
        const ans = await get(url(base.rev));
        if (!('since' in ans)) { stats.whole += 1; held = ans.rev == null ? null : ans; wholeAt = now(); body = ans; } else {
          // Merged into what was held when it was asked. Another read may have
          // landed meanwhile: the older of the two never replaces the newer.
          const next = mergeChanges(base, ans);
          if (!next) body = await whole(get);
          else { stats.changes += 1; if (held === base) held = next; body = next; }
        }
        if (check()) await whole(get);
      }
      return body.rev == null ? body : structuredClone(body);
    }
    return { read, stats, forget: () => { held = null; }, held: () => held };
  }

  /**
   * A reader of /api/activity's pages. A page either moved, and is sent
   * whole, or did not, and is two fields: there is nothing to merge. Only the
   * newest page read is kept, by its address.
   */
  function pageReader() {
    let held = null;
    return async (url, get) => {
      const rev = held?.url === url ? held.body.rev : '';
      const ans = await get(`${url}${url.includes('?') ? '&' : '?'}since=${encodeURIComponent(rev)}`);
      if (ans.rev == null) { held = null; return ans; }
      if (ans.rows) held = { url, body: ans };
      else if (!rev || ans.since !== rev) throw new Error('an answer to a page this window does not hold');
      return held?.url === url ? structuredClone(held.body) : ans;
    };
  }

  const api = { mergeChanges, firstDifference, boardReader, pageReader };
  if (typeof window !== 'undefined') window.boardChanges = api;
  else globalThis.boardChanges = api;
})();
