/**
 * The activity feed, kept until something in it changes (0.19.2).
 *
 * A floor window read it every 2 s for its envelopes and, until this, every
 * window read 200 rows of it every 2.5 s for a log it was not showing. On a
 * copy of costmo's board one read is 55 to 75 ms whatever the limit: it sorts
 * every message, task, contract version and operator action by time. Those
 * four tables are written a few times a minute.
 *
 * The same way as src/unread.js, and for the same reasons: TEMP triggers say
 * when a table it is made of changed, so no writer can be forgotten and
 * nothing is added to the database file; `data_version` covers another
 * connection; inside a transaction nothing is kept.
 */
const perDb = new WeakMap();
const TABLES = ['messages', 'tasks', 'contract_history', 'admin_events'];
/** Pages kept: the two limits the pages poll, a filter or two, and a reader paging back. */
const PAGES_MAX = 12;

export function feedOf(db, read) {
  const had = perDb.get(db);
  if (had) return had;
  db.exec(`CREATE TEMP TABLE IF NOT EXISTS feed_moved (n INTEGER NOT NULL);
    INSERT INTO feed_moved (n) SELECT 0 WHERE NOT EXISTS (SELECT 1 FROM feed_moved);
    ${TABLES.flatMap((t) => ['INSERT', 'UPDATE', 'DELETE'].map((on) => `CREATE TEMP TRIGGER IF NOT EXISTS feed_${t}_${on.toLowerCase()} AFTER ${on} ON main.${t} WHEN (SELECT n FROM feed_moved) = 0 BEGIN UPDATE feed_moved SET n = 1; END;`)).join('\n')}`);
  const moved = db.prepare('SELECT n FROM feed_moved');
  const settled = db.prepare('UPDATE feed_moved SET n = 0');
  const pages = new Map();
  let version = null;
  const page = ({ channel = null, limit = 200, offset = 0 } = {}) => {
    if (db.inTransaction) return read({ channel, limit, offset });
    const v = db.pragma('data_version', { simple: true });
    const dirty = moved.get().n;
    if (dirty) settled.run();
    if (dirty || v !== version) { pages.clear(); version = v; }
    const key = JSON.stringify([channel, limit, offset]);
    let rows = pages.get(key);
    if (!rows) {
      rows = read({ channel, limit, offset });
      pages.set(key, rows);
      if (pages.size > PAGES_MAX) pages.delete(pages.keys().next().value);
    }
    return rows;
  };
  perDb.set(db, page);
  return page;
}
