/**
 * Renaming an identity: a floor's id (the channel) or an agent's id on one
 * floor (0.18.4; costmo, 2026-12-10, by dialog: "Identity", over the display
 * name the board could already change).
 *
 * The id is what messages route by and what each folder's binding carries
 * (X-Channel / X-Agent), so a rename is three things, and only the first is
 * here:
 *   1. every record the board keeps under the old id moves to the new one, in
 *      one transaction (`renameFloor`, `renameAgent`);
 *   2. the old id stays an ALIAS for good (`id_aliases`): a name that comes in
 *      under it (a running Claude Code's MCP calls, which keep the headers they
 *      started with; a hook; a host's event or heartbeat; a page or phone
 *      request already in flight; another agent writing to the old name) is
 *      read as the new one (`resolveAlias`, applied ahead of every route by
 *      `aliasMiddleware` in src/server.js);
 *   3. each host that runs a desk the rename touches rewrites the folder's
 *      binding to the new names (`rename` work, host/index.js), with no
 *      process stopped: that is why (2) exists. The quiet way was the point
 *      of his brief ("hide the technicalities … reasonably quiet"), and
 *      restarting every Claude Code on a floor at its turn's end was the
 *      loud way.
 *
 * Nothing in admin_events is rewritten but its channel: a row says what was
 * done, under the name it was done to, and the floor's own feed must still
 * list it after the floor is renamed.
 */

/** Every table with a `channel` column the board files a floor's things under. */
export const CHANNEL_TABLES = [
  'messages', 'tasks', 'contracts', 'contract_history', 'agents', 'channel_flags', 'desk_flags',
  'agent_sessions', 'turns', 'personas', 'hosted_desks', 'meeting_rooms', 'desk_twins',
  'room_told', 'session_told', 'desk_operators', 'desk_autopilot', 'meeting_held', 'rename_notices',
  'work_spans',
];
/**
 * Every table keyed by (channel, agent).
 *
 * Not host_outbox, in either list, on purpose: work already queued for a
 * host under the old names reaches it before the `rename` item does (the
 * outbox is handed out in order), so the host still knows the desk by those
 * names when it reads them. Moved, they would name a desk the host has not
 * heard of yet, and be dropped as "work for a desk this host doesn't have".
 */
export const AGENT_TABLES = [
  'agents', 'desk_operators', 'desk_flags', 'desk_autopilot', 'agent_sessions', 'turns', 'personas',
  'hosted_desks', 'room_told', 'session_told', 'desk_twins', 'meeting_held', 'rename_notices',
  'work_spans',
];
/** Where an operator's Teams layout is kept (settings keys; src/floor.js). */
export const LAYOUT_PREFIX = 'teams.layout.';

/** An id a rename may give: the take-a-desk rule (NAME_RE in src/floor.js). */
export const ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

/**
 * Swap one name for another inside a stored JSON value: a string equal to it,
 * any array's items, an object's keys, and the values of the keys that hold
 * agent names. Other string values are left alone on purpose: a meeting's
 * participant carries the folder it was bound to, and a folder named like its
 * agent (most are) must not be renamed with it (how a move is recognised).
 */
const NAME_KEYS = new Set(['agent', 'lead', 'base', 'to_agent', 'to', 'of']);
export function swapName(v, from, to) {
  if (v === from) return to;
  if (Array.isArray(v)) return v.map((x) => swapName(x, from, to));
  if (v && typeof v === 'object') {
    const out = {};
    for (const [k, x] of Object.entries(v)) {
      const key = k === from ? to : k;
      out[key] = typeof x === 'string' ? (NAME_KEYS.has(k) && x === from ? to : x) : swapName(x, from, to);
    }
    return out;
  }
  return v;
}

function swapJson(text, from, to) {
  if (text == null) return text;
  try { return JSON.stringify(swapName(JSON.parse(text), from, to)); } catch { return text; }
}

export function makeRenamer(db, logAdmin) {
  db.exec(`CREATE TABLE IF NOT EXISTS id_aliases (
    kind    TEXT NOT NULL,              -- 'channel' | 'agent'
    channel TEXT NOT NULL DEFAULT '',   -- the floor an agent alias is on ('' for a floor's)
    old     TEXT NOT NULL,
    new     TEXT NOT NULL,
    at      TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (kind, channel, old)
  )`);
  // A line a renamed desk is still owed (0.18.4): said into its conversation
  // the next time its Claude Code runs, never by starting one (a rename wakes
  // nobody). On disk because the desktop app restarts its board at every
  // launch. Moves with a later rename of the same desk.
  db.exec(`CREATE TABLE IF NOT EXISTS rename_notices (
    channel TEXT NOT NULL,
    agent   TEXT NOT NULL,
    text    TEXT NOT NULL,
    at      TEXT NOT NULL DEFAULT (datetime('now'))
  )`);

  // The aliases, in memory: read on every request that names a desk, so not
  // a query each time. Rebuilt after every write here.
  let floors = new Map();
  let agents = new Map();
  function load() {
    floors = new Map(); agents = new Map();
    for (const r of db.prepare('SELECT kind, channel, old, new FROM id_aliases').all()) {
      if (r.kind === 'channel') floors.set(r.old, r.new);
      else agents.set(`${r.channel}|${r.old}`, r.new);
    }
  }
  load();

  /** The names a request means, the old ones read as their new ones. */
  function resolveAlias(channel, agent) {
    if (!floors.size && !agents.size) return { channel, agent };
    const c = channel != null && floors.has(channel) ? floors.get(channel) : channel;
    const a = agent != null && agents.has(`${c}|${agent}`) ? agents.get(`${c}|${agent}`) : agent;
    return { channel: c, agent: a };
  }
  const hasAliases = () => floors.size > 0 || agents.size > 0;

  /** Every alias, for pages that follow a rename (their addresses name ids). */
  const listAliases = () => db.prepare('SELECT kind, channel, old, new, at FROM id_aliases ORDER BY at').all();

  /** A name made real again (a take, a new floor) is nobody's alias any more. */
  function dropAlias(channel, agent = null) {
    const n = agent == null
      ? db.prepare(`DELETE FROM id_aliases WHERE kind = 'channel' AND old = ?`).run(channel).changes
      : db.prepare(`DELETE FROM id_aliases WHERE kind = 'agent' AND channel = ? AND old = ?`).run(channel, agent).changes;
    if (n) load();
    return n;
  }

  const has = (table, where, args) => !!db.prepare(`SELECT 1 FROM ${table} WHERE ${where} LIMIT 1`).get(...args);

  /** Whether a floor id is in use exactly as written: any row of any table a floor is filed in. */
  function floorHeld(channel) {
    return CHANNEL_TABLES.some((t) => has(t, 'channel = ?', [channel]));
  }
  /** Whether an agent id is in use on a floor exactly as written: any row keyed by it there. */
  function agentHeld(channel, agent) {
    return AGENT_TABLES.some((t) => has(t, 'channel = ? AND agent = ?', [channel, agent]))
      || has('desk_twins', 'channel = ? AND base = ?', [channel, agent]);
  }
  /**
   * Whether a floor id is taken, in any capitals (0.19.8): `Lab` beside `lab`
   * read as two floors to the board and as one to a person, and a name
   * typed either way reached whichever the board matched exactly. `except`
   * is the floor being renamed, so a floor may change its own capitals.
   */
  function floorTaken(channel, except = null) {
    return CHANNEL_TABLES.some((t) => has(t, 'channel = ? COLLATE NOCASE AND channel IS NOT ?', [channel, except]));
  }
  /** Whether an agent id is taken on a floor, in any capitals; `except` as for a floor. */
  function agentTaken(channel, agent, except = null) {
    return AGENT_TABLES.some((t) => has(t, 'channel = ? AND agent = ? COLLATE NOCASE AND agent IS NOT ?', [channel, agent, except]))
      || has('desk_twins', 'channel = ? AND base = ? COLLATE NOCASE AND base IS NOT ?', [channel, agent, except]);
  }
  /**
   * Whether `to` is still another live id's old name (0.19.8, QA's #90 F4):
   * renaming cy to bo, where bo is b3's old id, took the alias over, and
   * every Claude Code still speaking as bo became cy's with nothing said.
   * An alias of the one being renamed is its own old name, which a rename
   * may take back ("a rename undoes a rename"); one whose id is gone from
   * the floor holds nothing up.
   */
  function aliasOfAnother(kind, channel, to, from) {
    const rows = db.prepare(`SELECT new FROM id_aliases WHERE kind = ? AND channel = ? AND old = ? COLLATE NOCASE`).all(kind, channel, to);
    // The id it now stands for, so the refusal can name it (0.19.9, Q3).
    return rows.find((r) => r.new !== from && (kind === 'channel' ? floorHeld(r.new) : agentHeld(channel, r.new)))?.new ?? null;
  }

  /**
   * A floor's id moved inside the stored Teams layouts: in `columns` and
   * `folded` only, which is where a layout keeps ids (src/teams-layout.js).
   * swapName did this before, and renamed a key too: a team named `cols`,
   * `columns` or `folded` renamed the layout's own field, and the board read
   * the row back as no layout. And an id already standing for `to` (a floor
   * of that name gone since, its place kept) gives way to the renamed one,
   * which keeps its own place and fold: two of one id read as "stands in two
   * places", and the board read that as no layout too (QA's #90 T3).
   */
  function rewriteLayouts(from, to) {
    for (const r of db.prepare(`SELECT key, value FROM settings WHERE key LIKE ? ESCAPE '\\'`).all(LAYOUT_PREFIX.replace(/[\\%_]/g, (c) => `\\${c}`) + '%')) {
      let v;
      try { v = JSON.parse(r.value); } catch { continue; }
      if (!v || typeof v !== 'object' || !Array.isArray(v.columns)) continue;
      const folded = Array.isArray(v.folded) ? v.folded : [];
      if (!v.columns.some((c) => Array.isArray(c) && c.includes(from)) && !folded.includes(from)) continue;
      const one = (list) => list.filter((x) => x !== to).map((x) => (x === from ? to : x));
      const next = { ...v, columns: v.columns.map((c) => (Array.isArray(c) ? one(c) : c)), folded: Array.isArray(v.folded) ? one(v.folded) : v.folded };
      db.prepare('UPDATE settings SET value = ? WHERE key = ?').run(JSON.stringify(next), r.key);
    }
  }

  /**
   * A floor's id, `from` to `to`. Refused, with nothing changed, when `to` is
   * not an id, is in use, or `from` is not a floor here.
   */
  const renameFloor = db.transaction((from, to, by = 'operator') => {
    if (!ID_RE.test(to)) return { error: 'bad_name' };
    if (from === to) return { error: 'same' };
    if (!floorHeld(from)) return { error: 'no_floor' };
    if (floorTaken(to, from)) return { error: 'taken' };
    const floorHolder = aliasOfAnother('channel', '', to, from);
    if (floorHolder) return { error: 'name_used_before', holder: floorHolder };
    for (const t of CHANNEL_TABLES) db.prepare(`UPDATE ${t} SET channel = ? WHERE channel = ?`).run(to, from);
    db.prepare('UPDATE admin_events SET channel = ? WHERE channel = ?').run(to, from);
    rewriteLayouts(from, to);
    // Aliases: this floor's old name, a name it had before that, and every
    // agent alias filed on it, all follow to the new name. The new name is
    // nobody's alias any more.
    db.prepare(`DELETE FROM id_aliases WHERE kind = 'channel' AND old = ?`).run(to);
    db.prepare(`UPDATE id_aliases SET new = ? WHERE kind = 'channel' AND new = ?`).run(to, from);
    db.prepare(`INSERT INTO id_aliases (kind, channel, old, new) VALUES ('channel', '', ?, ?)
                ON CONFLICT(kind, channel, old) DO UPDATE SET new = excluded.new, at = datetime('now')`).run(from, to);
    db.prepare(`UPDATE id_aliases SET channel = ? WHERE kind = 'agent' AND channel = ?`).run(to, from);
    logAdmin(to, 'floor.rename', { actor: by, target: to, detail: `renamed from ${from} to ${to}` });
    load();
    return { ok: true, channel: to, from };
  });

  /**
   * An agent's id on one floor, `from` to `to`. Its desk, its mail (sent,
   * received and contained by a meeting), its tasks, its conversation, its
   * meetings and its seat all follow. Its face follows too: a profile is kept
   * by agent id for every floor, so it is copied to the new id, and the old
   * id's is left for the floors it is still on.
   */
  const renameAgent = db.transaction((channel, from, to, by = 'operator') => {
    if (!ID_RE.test(to)) return { error: 'bad_name' };
    if (from === to) return { error: 'same' };
    if (!agentHeld(channel, from)) return { error: 'no_agent' };
    if (agentTaken(channel, to, from)) return { error: 'taken' };
    const holder = aliasOfAnother('agent', channel, to, from);
    if (holder) return { error: 'name_used_before', holder };
    const run = (sql, ...a) => db.prepare(sql).run(...a);
    for (const t of AGENT_TABLES) run(`UPDATE ${t} SET agent = ? WHERE channel = ? AND agent = ?`, to, channel, from);
    run('UPDATE desk_twins SET base = ? WHERE channel = ? AND base = ?', to, channel, from);
    run('UPDATE messages SET from_agent = ? WHERE channel = ? AND from_agent = ?', to, channel, from);
    run('UPDATE messages SET to_agent = ? WHERE channel = ? AND to_agent = ?', to, channel, from);
    run(`UPDATE messages SET audience = REPLACE(audience, ?, ?) WHERE channel = ? AND instr(audience, ?) > 0`, `,${from},`, `,${to},`, channel, `,${from},`);
    for (const col of ['created_by', 'assignee', 'claimed_by']) run(`UPDATE tasks SET ${col} = ? WHERE channel = ? AND ${col} = ?`, to, channel, from);
    run('UPDATE room_told SET lead = ? WHERE channel = ? AND lead = ?', to, channel, from);
    for (const r of db.prepare('SELECT agent, waits FROM room_told WHERE channel = ? AND waits IS NOT NULL').all(channel)) {
      const w = String(r.waits).split(',').map((x) => (x === from ? to : x === `~${from}` ? `~${to}` : x)).join(',');
      if (w !== r.waits) run('UPDATE room_told SET waits = ? WHERE channel = ? AND agent = ?', w, channel, r.agent);
    }
    const rooms = db.prepare('SELECT id, participants, lead FROM meeting_rooms WHERE channel = ?').all(channel);
    for (const r of rooms) {
      run('UPDATE meeting_rooms SET participants = ?, lead = ? WHERE id = ?', swapJson(r.participants, from, to), r.lead === from ? to : r.lead, r.id);
      run('UPDATE meeting_notes SET agent = ? WHERE meeting_id = ? AND agent = ?', to, r.id, from);
      run('UPDATE meeting_notes SET base = ? WHERE meeting_id = ? AND base = ?', to, r.id, from);
      run('UPDATE meeting_notes SET to_agent = ? WHERE meeting_id = ? AND to_agent = ?', to, r.id, from);
      for (const s of db.prepare('SELECT id, recipients, results FROM meeting_sends WHERE meeting_id = ?').all(r.id)) {
        run('UPDATE meeting_sends SET recipients = ?, results = ? WHERE id = ?', swapJson(s.recipients, from, to), swapJson(s.results, from, to), s.id);
      }
    }
    const prof = db.prepare('SELECT * FROM agent_profile WHERE agent = ?').get(from);
    if (prof && !db.prepare('SELECT 1 FROM agent_profile WHERE agent = ?').get(to)) {
      const cols = Object.keys(prof).filter((k) => k !== 'agent');
      run(`INSERT INTO agent_profile (agent${cols.map((c) => `, ${c}`).join('')}) VALUES (?${cols.map(() => ', ?').join('')})`, to, ...cols.map((c) => prof[c]));
    }
    db.prepare(`DELETE FROM id_aliases WHERE kind = 'agent' AND channel = ? AND old = ?`).run(channel, to);
    db.prepare(`UPDATE id_aliases SET new = ? WHERE kind = 'agent' AND channel = ? AND new = ?`).run(to, channel, from);
    db.prepare(`INSERT INTO id_aliases (kind, channel, old, new) VALUES ('agent', ?, ?, ?)
                ON CONFLICT(kind, channel, old) DO UPDATE SET new = excluded.new, at = datetime('now')`).run(channel, from, to);
    logAdmin(channel, 'agent.rename', { actor: by, target: to, detail: `renamed from ${from} to ${to}` });
    load();
    return { ok: true, channel, agent: to, from };
  });

  // What is still being applied, in memory: a rename whose hosts have not yet
  // said they rewrote the binding. key -> { kind, channel, agent, from, hosts:
  // Set, at, error }. The key is the new id's (`channel|agent`, or
  // `channel|` for a floor). Read by the board view's row ("Renaming…").
  const renaming = new Map();
  const RENAMING_SHOWN_MS = 60_000;
  function renamingStart(key, entry) {
    // An earlier entry for the names being renamed is that rename's, and
    // what it said is about names this one replaces.
    if (entry.kind === 'channel') { for (const [k, r] of renaming) if (r.channel === entry.from) renaming.delete(k); }
    else renaming.delete(`${entry.channel}|${entry.from}`);
    if (entry.hosts.size) renaming.set(key, { ...entry, at: Date.now(), error: null, failed: new Set() });
    else renaming.delete(key);
  }
  const hits = (r, channel, agent) => r.channel === channel && (r.kind === 'channel' || r.agent === agent);
  // A floor's entry waits on every host on it, and each says `renamed` once
  // per desk; a host is done with the floor when all its desks are, which
  // the count of its desks still owed says. A `renamed` for a desk that
  // failed before is that desk renamed after all: its failure is over.
  function renamingDone(hostId, channel, agent) {
    for (const [k, r] of renaming) {
      if (!hits(r, channel, agent)) continue;
      if (r.failed.delete(agent) && !r.failed.size) r.error = null;
      if (r.kind !== 'channel' || --r.owed[hostId] <= 0) r.hosts.delete(hostId);
      if (!r.hosts.size && !r.error) renaming.delete(k);
    }
  }
  function renamingFailed(hostId, channel, agent, message) {
    for (const r of renaming.values()) {
      if (!hits(r, channel, agent)) continue;
      r.error = message || 'the host could not rewrite the binding';
      r.failed.add(agent);
      r.hosts.delete(hostId);
      r.at = Date.now();
    }
  }
  /**
   * What is still being applied, each said for RENAMING_SHOWN_MS at most (a
   * host offline catches up when it is back). One a host failed stays until
   * a later `renamed` for that desk (0.19.8, QA's #90 T4): gone after a
   * minute, nothing on the board view said its folder still had the old
   * names. The map is in memory, so a board restarted forgets it.
   */
  function renamingList(nowMs = Date.now()) {
    const out = [];
    for (const [k, r] of renaming) {
      if (!r.error && nowMs - r.at > RENAMING_SHOWN_MS) { renaming.delete(k); continue; }
      out.push({ kind: r.kind, channel: r.channel, agent: r.agent ?? null, from: r.from, error: r.error, pending: r.hosts.size });
    }
    return out;
  }

  /**
   * An old name put back as the alias it was (0.19.8, QA's #90 F1b): a take
   * the host refused after the board had taken the name (claimName in
   * src/floor.js) left it nobody's, and every Claude Code still speaking as
   * it no longer reached the renamed desk. `dropped` is what claimName
   * dropped: { channel, agent (null for a floor), to }. Put back only while
   * nothing holds the old name and its id is still in use; `to` is read
   * through the aliases, for a rename since.
   */
  function addAlias({ channel, agent = null, to }) {
    if (agent == null) {
      const now = floors.get(to) ?? to;
      if (floors.has(channel) || floorHeld(channel) || now === channel || !floorHeld(now)) return 0;
      db.prepare(`INSERT INTO id_aliases (kind, channel, old, new) VALUES ('channel', '', ?, ?) ON CONFLICT(kind, channel, old) DO NOTHING`).run(channel, now);
    } else {
      const now = agents.get(`${channel}|${to}`) ?? to;
      if (agents.has(`${channel}|${agent}`) || agentHeld(channel, agent) || now === agent || !agentHeld(channel, now)) return 0;
      db.prepare(`INSERT INTO id_aliases (kind, channel, old, new) VALUES ('agent', ?, ?, ?) ON CONFLICT(kind, channel, old) DO NOTHING`).run(channel, agent, now);
    }
    load();
    return 1;
  }

  const addNotice = (channel, agent, text) => db.prepare('INSERT INTO rename_notices (channel, agent, text) VALUES (?, ?, ?)').run(channel, agent, text).changes;
  const listNotices = () => db.prepare('SELECT rowid AS id, channel, agent, text FROM rename_notices ORDER BY rowid').all();
  const dropNotice = (id) => db.prepare('DELETE FROM rename_notices WHERE rowid = ?').run(id).changes;
  const setNotice = (id, text) => db.prepare('UPDATE rename_notices SET text = ? WHERE rowid = ?').run(text, id).changes;

  return { resolveAlias, hasAliases, listAliases, dropAlias, addAlias, floorTaken, agentTaken, renameFloor, renameAgent,
    renamingStart, renamingDone, renamingFailed, renamingList, addNotice, listNotices, dropNotice, setNotice };
}
