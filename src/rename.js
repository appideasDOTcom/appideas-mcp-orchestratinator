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

  /** Whether a floor id is in use: any row of any table a floor is filed in. */
  function floorTaken(channel) {
    return CHANNEL_TABLES.some((t) => has(t, 'channel = ?', [channel]));
  }
  /** Whether an agent id is in use on a floor: any row keyed by it there. */
  function agentTaken(channel, agent) {
    return AGENT_TABLES.some((t) => has(t, 'channel = ? AND agent = ?', [channel, agent]))
      || has('desk_twins', 'channel = ? AND base = ?', [channel, agent]);
  }

  function rewriteLayouts(from, to) {
    for (const r of db.prepare(`SELECT key, value FROM settings WHERE key LIKE ? ESCAPE '\\'`).all(LAYOUT_PREFIX.replace(/[\\%_]/g, (c) => `\\${c}`) + '%')) {
      const v = swapJson(r.value, from, to);
      if (v !== r.value) db.prepare('UPDATE settings SET value = ? WHERE key = ?').run(v, r.key);
    }
  }

  /**
   * A floor's id, `from` to `to`. Refused, with nothing changed, when `to` is
   * not an id, is in use, or `from` is not a floor here.
   */
  const renameFloor = db.transaction((from, to, by = 'operator') => {
    if (!ID_RE.test(to)) return { error: 'bad_name' };
    if (from === to) return { error: 'same' };
    if (!floorTaken(from)) return { error: 'no_floor' };
    if (floorTaken(to)) return { error: 'taken' };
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
    if (!agentTaken(channel, from)) return { error: 'no_agent' };
    if (agentTaken(channel, to)) return { error: 'taken' };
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
    if (entry.hosts.size) renaming.set(key, { ...entry, at: Date.now(), error: null });
    else renaming.delete(key);
  }
  function settle(match, hostId, error) {
    for (const [k, r] of renaming) {
      if (!match(r)) continue;
      if (error) { r.error = error; r.hosts.delete(hostId); r.at = Date.now(); continue; }
      r.hosts.delete(hostId);
      if (!r.hosts.size && !r.error) renaming.delete(k);
    }
  }
  // A floor's entry waits on every host on it, and each says `renamed` once
  // per desk; a host is done with the floor when all its desks are, which
  // the count of its desks still owed says.
  function renamingDone(hostId, channel, agent) {
    settle((r) => r.channel === channel && (r.kind === 'channel' || r.agent === agent) && (r.kind !== 'channel' || --r.owed[hostId] <= 0), hostId, null);
  }
  function renamingFailed(hostId, channel, agent, message) {
    settle((r) => r.channel === channel && (r.kind === 'channel' || r.agent === agent), hostId, message || 'the host could not rewrite the binding');
  }
  /** What is still being applied, each said for RENAMING_SHOWN_MS at most (a host offline catches up when it is back). */
  function renamingList(nowMs = Date.now()) {
    const out = [];
    for (const [k, r] of renaming) {
      if (nowMs - r.at > RENAMING_SHOWN_MS) { renaming.delete(k); continue; }
      out.push({ kind: r.kind, channel: r.channel, agent: r.agent ?? null, from: r.from, error: r.error, pending: r.hosts.size });
    }
    return out;
  }

  const addNotice = (channel, agent, text) => db.prepare('INSERT INTO rename_notices (channel, agent, text) VALUES (?, ?, ?)').run(channel, agent, text).changes;
  const listNotices = () => db.prepare('SELECT rowid AS id, channel, agent, text FROM rename_notices ORDER BY rowid').all();
  const dropNotice = (id) => db.prepare('DELETE FROM rename_notices WHERE rowid = ?').run(id).changes;

  return { resolveAlias, hasAliases, listAliases, dropAlias, floorTaken, agentTaken, renameFloor, renameAgent,
    renamingStart, renamingDone, renamingFailed, renamingList, addNotice, listNotices, dropNotice };
}
