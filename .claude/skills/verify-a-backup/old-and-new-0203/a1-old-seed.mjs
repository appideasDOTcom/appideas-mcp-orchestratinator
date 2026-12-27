// A1: a real 0.20.2 board (the v0.20.2 tree), seeded through its own routes, exported through GET /api/admin/backup.
import { board, makeHost, assert, eq, fails, save, sleep, PLAIN, filesOf, P } from './lib.mjs';
const PORT = Number(process.argv[2]);
const b = board('old', PORT, `${P}/A/old-board`);
const health = await b.start();
console.log('old board', JSON.stringify(health));
try {
  const said = [];
  const t = async (...a) => { const r = await b.tool(...a); said.push(r.slice(0, 200)); return r; };
  for (const [c, a] of [['alpha', 'dev'], ['alpha', 'qa'], ['beta', 'dev'], ['beta', 'writer']]) await t(c, a, 'send_message', { body: `hello from ${a} on ${c}` });
  await t('alpha', 'dev', 'send_message', { to: 'qa', body: 'a direct one, with "quotes", ünïcode and a\nline break' });
  await t('alpha', 'dev', 'set_status', { status: 'working', detail: 'seeding 0.20.2' });
  await t('alpha', 'dev', 'set_contract', { key: 'filters.sync_payload', body: '{"v":1}' });
  await t('alpha', 'dev', 'open_task', { title: 'Check the export', body: 'for OR-5', assignee: 'qa' });
  await t('beta', 'dev', 'open_task', { title: 'A second task', body: 'left open' });
  const list = await t('alpha', 'qa', 'list_tasks', { status: 'open' });
  const id = Number(/"id":\s*(\d+)/.exec(list.replace(/\\"/g, '"'))?.[1] ?? 1);
  await t('alpha', 'qa', 'claim_task', { id });
  await t('alpha', 'qa', 'complete_task', { id, note: 'done, with a note' });
  await t('alpha', 'qa', 'poll_messages', {});
  assert(!said.some((s) => /isError":true|"error"/.test(s)), 'every tool call was taken', said.filter((s) => /isError":true|"error"/.test(s)));
  // A computer with a desk on each floor, a turn, a prompt, an answer.
  const H = makeHost(b, 'bench', 2, { name: 'Bench Mac' });
  H.desks = [{ channel: 'alpha', agent: 'dev', cwd: '/w/alpha' }, { channel: 'beta', agent: 'dev', cwd: '/w/beta' }];
  eq((await H.register({ turns: true })).status, 200, 'a host registered with a desk on each of two floors');
  await H.send([{ type: 'state', channel: 'alpha', agent: 'dev', state: 'working' }]);
  await H.send([{ type: 'ask', channel: 'alpha', agent: 'dev', session_id: 's-old-1', request_id: 'o-1', kind: 'permission', tool: 'Bash', summary: 'ls', options: [{ n: 1, text: 'Yes' }] }]);
  await H.send([{ type: 'ask', channel: 'alpha', agent: 'dev', session_id: 's-old-1', request_id: 'o-1', gone: true }]);
  await H.send([{ type: 'state', channel: 'alpha', agent: 'dev', state: 'idle' }]);
  await H.send([{ type: 'state', channel: 'beta', agent: 'dev', state: 'working' }]);
  H.run();
  const f = await b.give(filesOf(PLAIN));
  eq([f.status, f.body?.id], [200, 'plain'], '0.20.2 reads an add-on folder (a view alone)');
  const add = await b.post('/api/addons/add', { host_id: 'bench', file: f.body.file, floors: 'all' });
  eq([add.status, add.body?.id, 'can' in (add.body ?? {})], [200, 'plain', false], '0.20.2 adds it through a stand-in host, and its row has no `can`');
  save(`${P}/A/old-addons-row.json`, (await b.get('/api/addons')).body);
  await sleep(500);
  await H.stop();
  const doc = (await b.get('/api/admin/backup')).body;
  save(`${P}/A/backup-0.20.2.json`, JSON.stringify(doc));
  console.log('exported', JSON.stringify({ keys: Object.keys(doc).filter((k) => k !== 'tables'), counts: doc.counts }));
  eq(['work_spans' in doc.tables, 'addon_store' in doc.tables, doc.tables.addons?.length], [false, false, 1], 'the 0.20.2 file has neither new table, and has the add-on row');
} finally { await b.stop(); }
console.log(fails() ? `FAIL ${fails()}` : 'PASS', new Date().toISOString());
process.exit(fails() ? 1 : 0);
