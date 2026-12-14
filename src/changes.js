/**
 * Only what changed, for the two payloads every window and phone polls
 * (0.19.2; contract board.mobile, "changes only").
 *
 * Measured on costmo's board, 2026-12-13: /api/floor is 280 KB every 2 s for
 * each window and every 4 s for a phone, /api/state 410 KB every 2.5 s, and
 * of two reads 3 s apart 3 KB and 0.5 KB differ. So a reader may say what it
 * holds, `?since=<rev>`, and is sent the rest.
 *
 * The promise is one sentence: what the reader holds after merging
 * (src/ui/changes.js, and the phone's own copy of it) equals a whole read.
 * What keeps it:
 *
 * - The reader opts in. With no `since` in the query these functions are not
 *   reached and the answer is what it always was. Every phone in a store, the
 *   desktop app's start check and the scripts read that one, for good.
 * - A `rev` names one viewer's view and this run of the board. Anything else
 *   (a restart, another viewer's, a guest whose buildings changed, a view
 *   forgotten, a number from ahead) is answered whole. Nothing is guessed.
 * - What was removed is said. `order` is the whole list of names as it now
 *   stands, so a name missing from it is gone; `gone` names fields.
 * - Each view is one copy with a number on every piece: when it last changed.
 *   Not a copy per rev: a reader that missed ten polls is sent every piece
 *   numbered after its own, whatever happened between.
 *
 * Clock fields (CLOCKS) move on every read and nobody acts on them, so they
 * are not a change by themselves; they travel with the piece they are in when
 * something else in it changes. `now` is on every answer.
 *
 * ORCH_CHANGES=off answers everybody whole, with no `rev` and no capability,
 * which every reader takes for an older board: the way back, if this goes
 * wrong after a release, is the desktop app setting that on its board.
 */
import { randomBytes } from 'node:crypto';

export const CHANGES_ON = process.env.ORCH_CHANGES !== 'off';

const drop = (names) => (k, v) => (names.has(k) ? undefined : v);
/** Top-level field -> the keys in it that are clocks. `now` at the top is never a field. */
const CLOCKS = {
  queue: drop(new Set(['waiting_seconds'])),
  hosts: drop(new Set(['last_seen', 'folders_at'])),
  guests: drop(new Set(['last_seen', 'seen_at'])),
  server: drop(new Set(['now', 'uptime_seconds'])),
  sessions: drop(new Set(['last_seen'])),
};
/** Views kept: the owner's windows share one, so do his phones, and each guest has its own. */
const VIEWS_MAX = 24;

/**
 * One payload's changes. `lists` names the keyed lists inside each entry of
 * `channels`: { desks: 'agent' } on the floor, { agents, retired_agents } on
 * the board.
 */
export function makeChanges({ lists }) {
  const epoch = randomBytes(4).toString('hex');
  const views = new Map();   // view key -> view, least lately used first
  let made = 0;

  const viewFor = (key) => {
    let v = views.get(key);
    if (v) views.delete(key);
    else v = { id: ++made, n: 0, top: fields(), channels: keyed() };
    views.set(key, v);
    while (views.size > VIEWS_MAX) views.delete(views.keys().next().value);
    return v;
  };

  /**
   * The answer for a reader of `key`'s view that says it holds `since`
   * ('' is "nothing yet, and I can take changes"). `body` is the whole read,
   * as plain data; it is not kept, only its text.
   */
  function answer(key, since, body) {
    const v = viewFor(key);
    const n = v.n + 1;
    let moved = false;
    const own = {};
    for (const [k, val] of Object.entries(body)) if (k !== 'now' && k !== 'channels') own[k] = val;
    moved = noteFields(v.top, own, n, CLOCKS) || moved;
    moved = noteList(v.channels, body.channels, 'channel', n, (held, c, born) => {
      if (born) { held.own = fields(); held.lists = {}; for (const l of Object.keys(lists)) held.lists[l] = keyed(); }
      const mine = {};
      for (const [k, val] of Object.entries(c)) if (k !== 'channel' && !lists[k]) mine[k] = val;
      let m = noteFields(held.own, mine, n);
      for (const [l, id] of Object.entries(lists)) {
        m = noteList(held.lists[l], c[l] ?? [], id, n, (h, item, isNew) => {
          const s = JSON.stringify(item);
          if (!isNew && h.s === s) return false;
          h.s = s; h.at = n;
          return true;
        }) || m;
      }
      return m;
    }) || moved;
    if (moved) v.n = n;

    const rev = `${epoch}.${v.id}.${v.n}`;
    const from = heldBy(v, since);
    if (from == null) return { ...body, rev };

    const out = { rev, since, ...('now' in body ? { now: body.now } : body.server?.now ? { now: body.server.now } : {}) };
    if (from === v.n) return out;
    const top = since_(v.top, own, from);
    if (top.set) out.set = top.set;
    if (top.gone) out.gone = top.gone;
    const ch = {};
    if (v.channels.orderAt > from) ch.order = v.channels.order;
    const changed = [];
    for (const c of body.channels) {
      const h = v.channels.items.get(c.channel);
      const isNew = h.born > from;
      const entry = { channel: c.channel };
      if (isNew) entry.new = true;
      const f = since_(h.own, c, from);
      if (f.set) entry.set = f.set;
      if (f.gone && !isNew) entry.gone = f.gone;
      for (const [l, id] of Object.entries(lists)) {
        const held = h.lists[l];
        const part = {};
        if (held.orderAt > from) part.order = held.order;
        const rows = (c[l] ?? []).filter((x) => held.items.get(x[id]).at > from);
        if (rows.length) part.changed = rows;
        if (part.order || part.changed) entry[l] = part;
      }
      if (Object.keys(entry).length > 1) changed.push(entry);
    }
    if (changed.length) ch.changed = changed;
    if (ch.order || ch.changed) out.channels = ch;
    return out;
  }

  /** The number a reader holds in this view, or null when it has to be sent everything. */
  function heldBy(v, since) {
    const [e, id, n, more] = String(since ?? '').split('.');
    if (e !== epoch || more !== undefined || Number(id) !== v.id || !/^\d{1,15}$/.test(n ?? '')) return null;
    return Number(n) <= v.n ? Number(n) : null;
  }

  return { answer, views };
}

const fields = () => ({ at: new Map(), gone: new Map() });
const keyed = () => ({ order: null, orderText: null, orderAt: 0, items: new Map() });

/** Note each field's text, numbered `n` where it moved. True when anything did. */
function noteFields(held, now, n, clocks = null) {
  let moved = false;
  for (const [k, val] of Object.entries(now)) {
    const s = JSON.stringify(val, clocks?.[k]);
    const was = held.at.get(k);
    if (s === undefined || was?.s === s) { if (s === undefined) { if (was) { held.at.delete(k); held.gone.set(k, n); moved = true; } } continue; }
    held.at.set(k, { s, at: n });
    held.gone.delete(k);
    moved = true;
  }
  for (const k of [...held.at.keys()]) {
    if (k in now) continue;
    held.at.delete(k);
    held.gone.set(k, n);
    moved = true;
  }
  return moved;
}

/** Note a list kept by name: its order, and each item through `each(held, item, isNew)`. */
function noteList(held, list, id, n, each) {
  let moved = false;
  const order = list.map((x) => x[id]);
  const text = JSON.stringify(order);
  if (held.orderText !== text) {
    held.order = order; held.orderText = text; held.orderAt = n;
    moved = true;
    const names = new Set(order);
    for (const k of [...held.items.keys()]) if (!names.has(k)) held.items.delete(k);
  }
  for (const item of list) {
    let h = held.items.get(item[id]);
    const isNew = !h;
    if (isNew) { h = { born: n, at: n }; held.items.set(item[id], h); }
    moved = each(h, item, isNew) || isNew || moved;
  }
  return moved;
}

/** The fields numbered after `from`, with their values, and the ones that went after it. */
function since_(held, now, from) {
  const out = {};
  for (const [k, f] of held.at) if (f.at > from) (out.set ??= {})[k] = now[k];
  for (const [k, at] of held.gone) if (at > from) (out.gone ??= []).push(k);
  return out;
}
