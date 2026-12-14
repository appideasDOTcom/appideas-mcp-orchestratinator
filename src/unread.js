/**
 * What every agent has not read, kept between reads (0.19.2).
 *
 * The count is in both payloads the pages poll (/api/floor, /api/state), and
 * on a copy of costmo's board it was 100 of the 144 ms a /api/floor build
 * took: every agent's unread is counted from its cursor, so an agent that
 * left months ago has its whole channel scanned again on every poll of every
 * window. Nothing changes the answer but a message or a cursor, and both are
 * rare beside the polls.
 *
 * So the answer is kept by channel, and a channel is counted again only once
 * something it is made of has changed. What says so is SQLite, not the
 * callers: TEMP triggers on `messages` and `agents`, so a writer nobody
 * thought of (a rename, a purge, a restore) cannot leave an old count
 * standing. TEMP, so they live on this connection and nothing is added to the
 * database file: an older version opens it as before. A write by another
 * connection fires no trigger here, so `data_version`, which moves when one
 * commits, drops everything kept.
 *
 * Inside a transaction nothing is kept or read: one that rolls back would
 * leave a count of rows that never were.
 *
 * ORCH_UNREAD_CACHE=off counts everything every time, as before 0.19.2.
 */
const perDb = new WeakMap();

const COUNTS =
  `SELECT a.channel, a.agent, COUNT(m.id) AS unread, MAX(m.id) AS unread_max_id, MIN(m.id) AS unread_min_id
     FROM agents a
     LEFT JOIN messages m
       ON m.channel = a.channel AND m.id > a.poll_cursor
      AND (m.to_agent = a.agent OR (m.to_agent IS NULL AND m.from_agent != a.agent AND (m.audience IS NULL OR instr(m.audience, ',' || a.agent || ',') > 0)))`;
const MESSAGES =
  `SELECT a.channel, a.agent, m.id, m.from_agent AS "from", m.to_agent AS "to",
          m.body, m.created_at
     FROM agents a
     JOIN messages m
       ON m.channel = a.channel AND m.id > a.poll_cursor
      AND (m.to_agent = a.agent OR (m.to_agent IS NULL AND m.from_agent != a.agent AND (m.audience IS NULL OR instr(m.audience, ',' || a.agent || ',') > 0)))
    WHERE a.retired_at IS NULL`;
/** The most rows `messages()` answers: a channel nobody has polled for a week is not a whole history in every poll. */
const MESSAGES_MAX = 2000;

export function unreadOf(db) {
  const had = perDb.get(db);
  if (had) return had;

  const all = {
    counts: db.prepare(`${COUNTS} GROUP BY a.channel, a.agent`),
    messages: db.prepare(`${MESSAGES} ORDER BY a.channel, a.agent, m.id DESC LIMIT ${MESSAGES_MAX}`),
  };
  let out;
  if (process.env.ORCH_UNREAD_CACHE === 'off') {
    out = { counts: () => all.counts.all(), messages: () => all.messages.all() };
    perDb.set(db, out);
    return out;
  }

  // Not INSERT OR IGNORE: a statement's own conflict clause replaces a
  // trigger's, so an OR ABORT outside would make the second mark an error.
  const mark = (row) => `INSERT INTO unread_dirty (channel) SELECT ${row}.channel WHERE NOT EXISTS (SELECT 1 FROM unread_dirty WHERE channel = ${row}.channel);`;
  db.exec(`
    CREATE TEMP TABLE IF NOT EXISTS unread_dirty (channel TEXT PRIMARY KEY);
    CREATE TEMP TRIGGER IF NOT EXISTS unread_m_ins AFTER INSERT ON main.messages BEGIN ${mark('NEW')} END;
    CREATE TEMP TRIGGER IF NOT EXISTS unread_m_del AFTER DELETE ON main.messages BEGIN ${mark('OLD')} END;
    CREATE TEMP TRIGGER IF NOT EXISTS unread_m_upd AFTER UPDATE ON main.messages BEGIN ${mark('OLD')} ${mark('NEW')} END;
    CREATE TEMP TRIGGER IF NOT EXISTS unread_a_ins AFTER INSERT ON main.agents BEGIN ${mark('NEW')} END;
    CREATE TEMP TRIGGER IF NOT EXISTS unread_a_del AFTER DELETE ON main.agents BEGIN ${mark('OLD')} END;
    CREATE TEMP TRIGGER IF NOT EXISTS unread_a_upd AFTER UPDATE OF channel, agent, poll_cursor, retired_at ON main.agents
      WHEN OLD.channel IS NOT NEW.channel OR OLD.agent IS NOT NEW.agent OR OLD.poll_cursor IS NOT NEW.poll_cursor OR OLD.retired_at IS NOT NEW.retired_at
      BEGIN ${mark('OLD')} ${mark('NEW')} END;
  `);
  const q = {
    dirty: db.prepare('SELECT channel FROM unread_dirty'),
    clean: db.prepare('DELETE FROM unread_dirty'),
    channels: db.prepare('SELECT DISTINCT channel FROM agents'),
    counts: db.prepare(`${COUNTS} WHERE a.channel = ? GROUP BY a.channel, a.agent`),
    messages: db.prepare(`${MESSAGES} AND a.channel = ? ORDER BY a.agent, m.id DESC LIMIT ${MESSAGES_MAX}`),
  };
  // Per channel: its rows, or undefined where they have to be read. A channel
  // in no map has not been read yet (or has no agents, which is cheap).
  const kept = { counts: new Map(), messages: new Map() };
  let version = null;
  let channels = null;
  const settle = () => {
    const v = db.pragma('data_version', { simple: true });
    const dirty = q.dirty.all();
    if (v !== version) {
      version = v;
      kept.counts.clear(); kept.messages.clear(); channels = null;
    } else if (dirty.length) {
      for (const { channel } of dirty) { kept.counts.delete(channel); kept.messages.delete(channel); }
      channels = null;
    }
    if (dirty.length) q.clean.run();
    channels ??= q.channels.all().map((r) => r.channel).sort();
  };
  /**
   * `max`: no channel is read once that many rows are in hand, and what is
   * kept for the channels after it is let go. The whole answer stops there, so
   * they are in no answer; read and kept anyway, thirty floors nobody polls
   * were 60,000 message bodies in memory for 2,000 answered (QA, 0.19.2).
   */
  const read = (what, max = Infinity) => {
    if (db.inTransaction) return all[what].all();
    settle();
    const rows = [];
    for (const c of channels) {
      if (rows.length >= max) { kept[what].delete(c); continue; }
      let own = kept[what].get(c);
      if (!own) { own = q[what].all(c); kept[what].set(c, own); }
      for (const r of own) rows.push(r);
    }
    return rows;
  };
  out = {
    counts: () => read('counts'),
    messages: () => { const rows = read('messages', MESSAGES_MAX); return rows.length > MESSAGES_MAX ? rows.slice(0, MESSAGES_MAX) : rows; },
    /** How many message rows are kept: for the suite, which holds it near MESSAGES_MAX. */
    heldMessages: () => [...kept.messages.values()].reduce((n, r) => n + r.length, 0),
  };
  perDb.set(db, out);
  return out;
}
