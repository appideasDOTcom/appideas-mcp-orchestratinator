// A3: a 0.20.3 board with a reader, spans (one open) and stored values; exported; restored on a fresh 0.20.3 board.
import Database from '/private/tmp/or5-core-proof/new/node_modules/better-sqlite3/lib/index.js';
import { board, makeHost, assert, eq, fails, save, sleep, CLOCK, filesOf, compare, P } from './lib.mjs';
const [PA, PB] = process.argv.slice(2).map(Number);
const a = board('new', PA, `${P}/A/new-board-source`, { ORCH_WORK_SWEEP_MS: '150' });
const c = board('new', PB, `${P}/A/new-board-fresh`, { ORCH_WORK_SWEEP_MS: '150' });
const sqlOf = (b) => (text) => { const d = new Database(b.db, { readonly: true }); try { return d.prepare(text).all(); } finally { d.close(); } };
let doc;
console.log('source board', (await a.start()).version);
try {
  for (const [ch, ag] of [['alpha', 'dev'], ['beta', 'dev']]) await a.tool(ch, ag, 'send_message', { body: `hello from ${ag} on ${ch}` });
  const H = makeHost(a, 'bench', 2, { name: 'Bench Mac' });
  H.desks = [{ channel: 'alpha', agent: 'dev', cwd: '/w/alpha' }, { channel: 'beta', agent: 'dev', cwd: '/w/beta' }];
  await H.register({ turns: true }); H.run();
  const f = await a.give(filesOf(CLOCK));
  const add = await a.post('/api/addons/add', { host_id: 'bench', file: f.body?.file, floors: ['alpha'] });
  eq([add.status, add.body?.can], [200, ['read.work', 'store', 'save']], 'a reader is added on the source board');
  const state = (ch, s, more = {}) => H.send([{ type: 'state', channel: ch, agent: 'dev', state: s, ...more }]);
  await state('alpha', 'working');
  await H.send([{ type: 'ask', channel: 'alpha', agent: 'dev', session_id: 's-1', request_id: 'r-1', kind: 'permission', tool: 'Bash', summary: 'ls', options: [{ n: 1, text: 'Yes' }] }]);
  await sleep(120);
  await H.send([{ type: 'ask', channel: 'alpha', agent: 'dev', session_id: 's-1', request_id: 'r-1', gone: true }]);
  await state('alpha', 'idle', { usage: { tokens_in: 53096, tokens_out: 153, cost_usd: 0.0032626900000000004, model: 'claude-proof-model' } });
  await state('beta', 'working'); await sleep(60); await state('beta', 'idle');
  await state('alpha', 'working');   // left open
  for (const [key, value] of [['theme', 'light'], ['columns', { a: [1, 2, 3], b: 'ünï "q"' }], ['count', 42]]) eq((await a.post('/api/addons/store', { id: 'clock', op: 'set', key, value })).status, 200, `store set ${key}`);
  const sql = sqlOf(a);
  const before = sql('SELECT * FROM work_spans ORDER BY id');
  eq([before.length, before.filter((r) => r.ended_at === null).length, sql('SELECT COUNT(*) AS n FROM addon_store')[0].n], [5, 1, 3], 'the source has five spans, one open, and three stored values');
  doc = (await a.get('/api/admin/backup')).body;
  save(`${P}/A/backup-0.20.3.json`, JSON.stringify(doc));
  console.log('  exported counts', JSON.stringify(doc.counts));
  eq([doc.tables.work_spans?.length, doc.tables.work_spans?.filter((r) => r.ended_at === null).length, doc.tables.addon_store?.map((r) => [r.addon_id, r.key, r.value]).sort((x, y) => (x[1] < y[1] ? -1 : 1)), doc.server?.version], [5, 1, [['clock', 'columns', '{"a":[1,2,3],"b":"ünï \\"q\\""}'], ['clock', 'count', '42'], ['clock', 'theme', '"light"']], '0.20.3'], 'the 0.20.3 file carries the record (the open span open) and the store');
  await H.stop();
} finally { await a.stop(); }
console.log('fresh board', (await c.start()).version);
try {
  const sql = sqlOf(c);
  eq([sql('SELECT COUNT(*) AS n FROM work_spans')[0].n, sql('SELECT COUNT(*) AS n FROM addon_store')[0].n, (await c.get('/api/addons')).body.addons], [0, 0, []], 'the fresh board has no span, no stored value and no add-on');
  const rs = await c.post('/api/admin/backup/restore', { confirm: 'RESTORE', backup: doc });
  save(`${P}/A/a3-restore-answer.json`, rs.body);
  eq([rs.status, rs.body?.ok, rs.body?.tables?.work_spans, rs.body?.tables?.addon_store, rs.body?.tables?.addons], [200, true, { removed: 0, inserted: 5 }, { removed: 0, inserted: 3 }, { removed: 0, inserted: 1 }], 'the restore is taken: 5 spans, 3 stored values and the add-on inserted');
  for (const n of rs.body.notes ?? []) console.log(`  note: ${n}`);
  for (const [t, r] of Object.entries(rs.body.tables ?? {})) if (r.ignored_columns?.length) console.log(`  note: ${t} columns set aside: ${r.ignored_columns.join(', ')}`);
  const back = (await c.get('/api/admin/backup')).body;
  save(`${P}/A/a3-reexport.json`, JSON.stringify(back));
  // Every table but work_spans value for value; work_spans apart from the one span the file left open.
  const open = doc.tables.work_spans.findIndex((r) => r.ended_at === null);
  const closedDoc = { ...doc, tables: { ...doc.tables, work_spans: doc.tables.work_spans.filter((_, i) => i !== open) } };
  const closedBack = { ...back, tables: { ...back.tables, work_spans: back.tables.work_spans.filter((_, i) => i !== open) } };
  compare(closedDoc, closedBack, rs.body, 're-export');
  const was = doc.tables.work_spans[open]; const now = back.tables.work_spans[open];
  console.log(`  the open span, file:  ${JSON.stringify(was)}\n  the open span, board: ${JSON.stringify(now)}`);
  const rest = (r) => { const { ended_at, cut, ...o } = r; return o; };
  eq([back.tables.work_spans.length, JSON.stringify(rest(now)) === JSON.stringify(rest(was)), was.cut, now.cut, now.ended_at !== null && now.ended_at >= now.started_at, back.tables.work_spans.filter((r) => r.ended_at === null).length], [5, true, 0, 1, true, 0], 'the span the file left open is closed as cut, its end not before its start, the rest of it as filed; none is open');
  eq(sql('SELECT addon_id, key, value FROM addon_store ORDER BY key'), [{ addon_id: 'clock', key: 'columns', value: '{"a":[1,2,3],"b":"ünï \\"q\\""}' }, { addon_id: 'clock', key: 'count', value: '42' }, { addon_id: 'clock', key: 'theme', value: '"light"' }], 'the store is in the fresh board\'s database as it was kept');
  const got = await c.post('/api/addons/store', { id: 'clock', op: 'get', key: 'columns' });
  const keys = await c.post('/api/addons/store', { id: 'clock', op: 'keys' });
  eq([got.status, got.body, keys.body], [200, { value: { a: [1, 2, 3], b: 'ünï "q"' } }, { keys: ['columns', 'count', 'theme'] }], 'and POST /api/addons/store gives the add-on its values back');
  const read = await c.get(`/api/addons/read?${new URLSearchParams({ id: 'clock', what: 'work', from: new Date(Date.now() - 3600_000).toISOString(), to: new Date(Date.now() + 60_000).toISOString() })}`);
  save(`${P}/A/a3-read.json`, read.body);
  eq([read.status, read.body?.rows?.map((r) => [r.floor, r.kind, r.ask, r.end === null ? 'open' : 'closed', r.cut, r.tokens_in ?? null, r.model ?? null])], [200, [['alpha', 'working', null, 'closed', false, null, null], ['alpha', 'waiting', 'permission', 'closed', false, null, null], ['alpha', 'working', null, 'closed', false, 53096, 'claude-proof-model'], ['alpha', 'working', null, 'closed', true, null, null]]], 'GET /api/addons/read on the fresh board gives the add-on its floor\'s four spans, the figures on the turn\'s last, the last one cut');
  // The record is kept on from there: the reader came with the file.
  const H = makeHost(c, 'bench', 2, { name: 'Bench Mac' });
  H.desks = [{ channel: 'alpha', agent: 'dev', cwd: '/w/alpha' }];
  await H.register({ turns: true });
  await H.send([{ type: 'state', channel: 'alpha', agent: 'dev', state: 'working' }]);
  await H.send([{ type: 'state', channel: 'alpha', agent: 'dev', state: 'idle' }]);
  eq(sql('SELECT COUNT(*) AS n FROM work_spans')[0].n, 6, 'and a turn after the restore is recorded (the reader came with the file): six spans');
} finally { await c.stop(); }
console.log(fails() ? `FAIL ${fails()}` : 'PASS', new Date().toISOString());
process.exit(fails() ? 1 : 0);
