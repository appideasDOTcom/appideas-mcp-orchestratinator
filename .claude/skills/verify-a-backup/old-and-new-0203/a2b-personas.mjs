// A2b: why the skill's script reads two reds on this file (on 0.20.2 and 0.20.3 alike): what its own read of /api/floor writes.
import { readFileSync } from 'node:fs';
import { board, eq, fails, P } from './lib.mjs';
const [tree, port] = process.argv.slice(2);
const b = board(tree, Number(port), `${P}/A/personas-${tree}`);
console.log(tree, (await b.start()).version);
try {
  const doc = JSON.parse(readFileSync(`${P}/A/backup-0.20.2.json`, 'utf8'));
  await b.post('/api/admin/backup/restore', { confirm: 'RESTORE', backup: doc });
  const n = async () => { const t = (await b.get('/api/admin/backup')).body.tables; return [t.personas.length, t.agent_profile.length]; };
  const first = await n();
  await b.get('/api/state'); const afterState = await n();
  await b.get('/api/floor'); const afterFloor = await n();
  const t = (await b.get('/api/admin/backup')).body.tables;
  const has = (rows, r) => rows.some((x) => Object.entries(r).every(([k, v]) => x[k] === v));
  eq([first, afterState, afterFloor, doc.tables.personas.every((r) => has(t.personas, r)), doc.tables.agent_profile.every((r) => has(t.agent_profile, r))], [[2, 1], [2, 1], [4, 2], true, true], 'restored: 2 personas and 1 profile, as the file; after GET /api/state the same; after GET /api/floor 4 and 2 (the floor names the two desks that had none), and every row of the file is still there value for value');
} finally { await b.stop(); }
process.exit(fails() ? 1 : 0);
