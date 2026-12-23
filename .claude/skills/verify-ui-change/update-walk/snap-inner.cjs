const Database = require('better-sqlite3'); const crypto = require('crypto');
const db = new Database(process.env.DB_PATH || '/data/orchestratinator.db', { readonly: true });
const out = {};
for (const { name } of db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all()) {
  const rows = db.prepare(`SELECT * FROM "${name}" ORDER BY rowid`).all();
  out[name] = { n: rows.length, sha: crypto.createHash('sha256').update(JSON.stringify(rows)).digest('hex').slice(0, 12), cols: rows[0] ? Object.keys(rows[0]).length : 0 };
}
out['(user_version)'] = db.pragma('user_version', { simple: true });
console.log(JSON.stringify(out, null, 1));
