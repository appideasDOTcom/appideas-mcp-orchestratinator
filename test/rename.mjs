/**
 * Renaming an id (0.18.4, src/rename.js): a floor's or an agent's, from the
 * board view. A real board, a hand-rolled host registration and agents over
 * the real MCP endpoint. What a row reads as "asked of the host" is the
 * host's work queue (the `rename` item, then the desk's quiet line). Nothing
 * here runs a Claude Code: the host's half is test:host and test:seats.
 *
 * The rows say what costmo's ruling and site-designer's SPEC (C) mean on the
 * board: records move at once, the old id is an alias for good (MCP calls,
 * hooks, host events and heartbeats, page routes, message addressing), no
 * process is stopped and nobody is woken, and each renamed desk is told once
 * its Claude Code runs.
 */
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { mkdirSync, rmSync, readFileSync } from 'node:fs';
import { swapName, makeRenamer } from '../src/rename.js';

const PROTOCOL = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).protocol;
const PORT = Number(process.env.RENAME_TEST_PORT ?? 8905);
mkdirSync('./data', { recursive: true });
const DB_PATH = `./data/rename-${process.pid}.db`;
const HOST = `http://localhost:${PORT}`;
const KEY = 'rename-secret';

let failures = 0;
const assert = (cond, msg) => { if (cond) console.log(`  ✓ ${msg}`); else { failures++; console.log(`  ✗ ${msg}`); } };
const eq = (a, b, msg) => {
  const ok = JSON.stringify(a) === JSON.stringify(b);
  if (ok) console.log(`  ✓ ${msg}`); else { failures++; console.log(`  ✗ ${msg}\n      got      ${JSON.stringify(a)}\n      expected ${JSON.stringify(b)}`); }
};
const rmDb = (p) => { for (const ext of ['', '-wal', '-shm']) { try { rmSync(p + ext); } catch { /* none */ } } };

console.log('\nswapName: names in a stored value, never a folder');
eq(swapName({ agent: 'bo', folder: 'bo', present: ['bo', 'cy'], since: { bo: 3 } }, 'bo', 'ava'),
  { agent: 'ava', folder: 'bo', present: ['ava', 'cy'], since: { ava: 3 } }, 'agent, lists and keys move; a folder named like its agent stays');

console.log('\n"Renaming…" past its minute: a failure stays until that desk is renamed (0.19.8, QA #90 T4)');
{
  const { default: Database } = await import('better-sqlite3');
  const mem = new Database(':memory:');
  try {
    const rn = makeRenamer(mem, () => {});
    const later = Date.now() + 61_000;
    rn.renamingStart('f|a2', { kind: 'agent', channel: 'f', agent: 'a2', from: 'a', hosts: new Set(['h']), owed: { h: 1 } });
    rn.renamingFailed('h', 'f', 'a2', 'could not write');
    rn.renamingStart('f|b2', { kind: 'agent', channel: 'f', agent: 'b2', from: 'b', hosts: new Set(['h']), owed: { h: 1 } });
    eq(rn.renamingList(later).map((x) => [x.agent, x.error]), [['a2', 'could not write']], 'an agent\'s failed rename is still said after a minute; one only pending is not');
    rn.renamingDone('h', 'f', 'a2');
    eq(rn.renamingList(later), [], '…and goes once its host says renamed for that desk');
    rn.renamingStart('g|', { kind: 'channel', channel: 'g', from: 'g0', hosts: new Set(['h']), owed: { h: 2 } });
    rn.renamingFailed('h', 'g', 'x', 'no');
    rn.renamingDone('h', 'g', 'y');
    eq(rn.renamingList(later).map((x) => [x.kind, x.error]), [['channel', 'no']], 'a floor one of whose desks failed is still said after a minute, its other desk done');
    rn.renamingDone('h', 'g', 'x');
    eq(rn.renamingList(later), [], '…until that desk is renamed too');
    rn.renamingStart('f|c2', { kind: 'agent', channel: 'f', agent: 'c2', from: 'c', hosts: new Set(['h']), owed: { h: 1 } });
    rn.renamingFailed('h', 'f', 'c2', 'no');
    rn.renamingStart('f|c3', { kind: 'agent', channel: 'f', agent: 'c3', from: 'c2', hosts: new Set(['h']), owed: { h: 1 } });
    eq(rn.renamingList().map((x) => [x.agent, x.error]), [['c3', null]], 'a later rename of the same desk replaces what the failed one said');
  } finally { mem.close(); }
}

const server = spawn('node', ['src/server.js'], {
  env: { ...process.env, PORT: String(PORT), DB_PATH, ORCH_AUTH_TOKEN: KEY, ORCH_AUTH_MODE: 'enforce', ORCH_FLOOR_TICK_MS: '250', ORCH_WAKE_SPACING_MS: '0' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let log = '';
server.stdout.on('data', (d) => { log += d; });
server.stderr.on('data', (d) => { log += d; });
const stop = () => { try { server.kill('SIGKILL'); } catch { /* gone */ } rmDb(DB_PATH); };

async function waitHealthy() {
  for (let i = 0; i < 100; i++) { try { if ((await fetch(`${HOST}/health`)).ok) return true; } catch { /* retry */ } await sleep(100); }
  return false;
}
const HK = { 'content-type': 'application/json', 'x-orchestratinator-key': KEY };
const op = (path, body) => fetch(`${HOST}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  .then(async (r) => ({ status: r.status, body: await r.json().catch(() => ({})) }));
const J = (x) => JSON.stringify(x);
const fl = () => fetch(`${HOST}/api/floor`).then((r) => r.json());
const state = () => fetch(`${HOST}/api/state`).then((r) => r.json());
const desk = (f, ch, a) => f.channels.find((c) => c.channel === ch)?.desks.find((d) => d.agent === a) ?? null;

const register = (hostId, desks, { renames = true } = {}) => fetch(`${HOST}/api/host/register`, {
  method: 'POST', headers: HK, body: JSON.stringify({ host_id: hostId, name: hostId, protocol: PROTOCOL, renames, desks }),
}).then((r) => r.json());
const hostEvents = (hostId, events) => fetch(`${HOST}/api/host/events`, { method: 'POST', headers: HK, body: JSON.stringify({ host_id: hostId, events }) }).then((r) => r.json());
const work = async (hostId) => (await fetch(`${HOST}/api/host/work?host_id=${hostId}&wait=0`, { headers: HK }).then((r) => r.json())).work ?? [];

/** A tool call over the real MCP endpoint, on a session kept per (channel, agent) so a row can reuse one opened before a rename. */
const sessions = new Map();
async function mcp(channel, agent, tool, args = {}, { fresh = false } = {}) {
  const h = { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'X-Channel': channel, 'X-Agent': agent, 'x-orchestratinator-key': KEY };
  let sid = fresh ? null : sessions.get(`${channel}|${agent}`);
  if (!sid) {
    const init = await fetch(`${HOST}/mcp`, { method: 'POST', headers: h, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'rename-test', version: '0' } } }) });
    await init.text();
    sid = init.headers.get('mcp-session-id');
    await fetch(`${HOST}/mcp`, { method: 'POST', headers: { ...h, 'mcp-session-id': sid }, body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) }).then((r) => r.text());
    if (!fresh) sessions.set(`${channel}|${agent}`, sid);
  }
  const r = await fetch(`${HOST}/mcp`, { method: 'POST', headers: { ...h, 'mcp-session-id': sid }, body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: tool, arguments: args } }) });
  const text = await r.text();
  const data = text.includes('data:') ? text.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5)).join('') : text;
  const body = JSON.parse(data);
  // A newer connection under the same names supersedes this one (the
  // board's rule for a client that opens a session a turn): open another.
  if (!body.result && !fresh && sessions.has(`${channel}|${agent}`)) { sessions.delete(`${channel}|${agent}`); return mcp(channel, agent, tool, args); }
  if (body.result?.isError) return { error: body.result.content?.[0]?.text };
  return JSON.parse(body.result.content[0].text);
}

try {
  if (!(await waitHealthy())) throw new Error(`server never healthy\n${log}`);

  // The fixture: floor `lab` with bo (hosted, running), cy (hosted, stopped)
  // on h1, and dee (MCP only); floor `ops` with eve on h-old, a host from
  // before renames.
  await register('h1', [
    { channel: 'lab', agent: 'bo', cwd: '/repo/bo', session_id: 'sdk-bo', window: 'proc:11', window_open: '1' },
    { channel: 'lab', agent: 'cy', cwd: '/repo/cy', session_id: 'sdk-cy' },
  ]);
  await register('h-old', [{ channel: 'ops', agent: 'eve', cwd: '/repo/eve' }], { renames: false });
  await hostEvents('h1', [{ type: 'session', channel: 'lab', agent: 'bo', session_id: 'sdk-bo' }]);
  await mcp('lab', 'bo', 'whoami');
  await mcp('lab', 'cy', 'whoami');
  await mcp('lab', 'dee', 'whoami');
  await mcp('ops', 'eve', 'whoami');
  await mcp('lab', 'cy', 'send_message', { to: 'bo', body: 'before the rename' });
  const t = await mcp('lab', 'cy', 'open_task', { title: 'for bo', assignee: 'bo' });
  await work('h1');

  console.log('\nrefusals: nothing changes');
  eq((await op('/api/admin/rename/agent', { channel: 'lab', agent: 'bo', to: 'cy' })).body.code, 'taken', 'an id already on the floor is refused (taken)');
  eq((await op('/api/admin/rename/agent', { channel: 'lab', agent: 'bo', to: 'Has space' })).body.code, 'bad_name', 'a name that is not an id is refused (bad_name)');
  eq((await op('/api/admin/rename/agent', { channel: 'lab', agent: 'nobody', to: 'x' })).status, 404, 'an agent that is not here is 404');
  const old = await op('/api/admin/rename/agent', { channel: 'ops', agent: 'eve', to: 'eva' });
  eq([old.status, old.body.code], [409, 'old_host'], 'a desk on a host from before renames is refused in words (old_host)');
  assert(/before renames/.test(old.body.error ?? ''), `…and says why ("${old.body.error}")`);
  eq((await op('/api/admin/rename/floor', { channel: 'lab', to: 'ops' })).body.code, 'taken', 'a floor id in use is refused');
  assert(desk(await fl(), 'lab', 'bo'), 'bo is still bo after the refusals');

  console.log('\nan agent renamed: records, alias, the host asked, the desk told');
  const r = await op('/api/admin/rename/agent', { channel: 'lab', agent: 'bo', to: 'ava' });
  eq([r.status, r.body.agent, r.body.from, r.body.renaming], [200, 'ava', 'bo', true], 'renamed, with the host still to follow');
  let f = await fl();
  assert(desk(f, 'lab', 'ava') && !desk(f, 'lab', 'bo'), 'the floor has ava and no bo');
  eq(desk(f, 'lab', 'ava')?.hosted?.host_id, 'h1', 'ava is still hosted on h1, its process untouched');
  eq((f.renamed ?? []).map((x) => [x.kind, x.channel, x.from, x.to]), [['agent', 'lab', 'bo', 'ava']], '/api/floor says the rename (renamed[])');
  const items = await work('h1');
  const ren = items.find((i) => i.kind === 'rename');
  eq(ren && [ren.channel, ren.agent, ren.payload?.to], ['lab', 'bo', { channel: 'lab', agent: 'ava' }], 'the host is asked to rename, under the OLD names it knows');
  const told = items.find((i) => i.kind === 'chat' && /<board-rename>/.test(i.payload?.text ?? ''));
  eq(told && [told.agent, told.payload.notice], ['ava', true], 'ava, running, is told in one quiet line, after the rename item');
  assert(items.indexOf(ren) < items.indexOf(told), 'the rename item comes before the line');
  assert(/You are now ava \(was bo\)/.test(told?.payload?.text ?? ''), 'the line says the new id and the old (SPEC C5)');
  eq(items.filter((i) => i.kind === 'chat' && i.agent === 'cy').length, 0, 'nobody else is woken for it');
  let s = await state();
  eq((s.renaming ?? []).map((x) => [x.kind, x.agent, x.from, x.pending]), [['agent', 'ava', 'bo', 1]], '/api/state: "Renaming…" until the host says it is done');
  await hostEvents('h1', [{ type: 'renamed', channel: 'lab', agent: 'ava', from: { channel: 'lab', agent: 'bo' } }]);
  s = await state();
  eq(s.renaming ?? [], [], '…and gone once the host says renamed');
  // Presence is counted from the connection's own names (sessions[] in the
  // server), which the rename moves; a tool call would read the alias anyway,
  // so this is read before any call is made under the old name.
  eq((s.sessions ?? []).filter((x) => x.channel === 'lab' && (x.agent === 'bo' || x.agent === 'ava')).map((x) => x.agent), ['ava'], 'the session opened as bo is counted as ava\'s at once (presence follows)');

  console.log('\nthe old id still works, everywhere a name comes in');
  const who = await mcp('lab', 'bo', 'whoami');
  eq(who.agent, 'ava', 'a session opened before the rename speaks as ava (its context moved)');
  const fresh = await mcp('lab', 'bo', 'whoami', {}, { fresh: true });
  eq(fresh.agent, 'ava', 'a new connection with the old X-Agent header is ava (the alias)');
  const inbox = await mcp('lab', 'bo', 'poll_messages', { since: 0 });
  assert((inbox.messages ?? []).some((m) => m.body === 'before the rename'), 'mail sent to bo before the rename is ava\'s');
  await mcp('lab', 'cy', 'send_message', { to: 'bo', body: 'after the rename' });
  const after = await mcp('lab', 'ava', 'poll_messages', { since: 0 });
  const m2 = (after.messages ?? []).find((m) => m.body === 'after the rename');
  eq(m2?.to, 'ava', 'a message written to bo after the rename goes to ava');
  const tasks = await mcp('lab', 'ava', 'list_tasks', { status: 'open' });
  eq((tasks.tasks ?? []).find((x) => x.id === t.id)?.assignee, 'ava', 'bo\'s task is assigned to ava');
  await register('h1', [
    { channel: 'lab', agent: 'bo', cwd: '/repo/bo', session_id: 'sdk-bo', window: 'proc:11', window_open: '1' },
    { channel: 'lab', agent: 'cy', cwd: '/repo/cy', session_id: 'sdk-cy' },
  ]);
  f = await fl();
  assert(!desk(f, 'lab', 'bo') && desk(f, 'lab', 'ava'), 'a heartbeat still under the old name files ava, never a second desk bo');
  const ing = await fetch(`${HOST}/api/ingest`, { method: 'POST', headers: HK, body: JSON.stringify({ channel: 'lab', agent: 'bo', session_id: 'sdk-bo', hook_event_name: 'Stop' }) }).then((x) => x.json());
  assert(ing.ok, 'a hook under the old name is taken');
  f = await fl();
  assert(!desk(f, 'lab', 'bo'), '…and seats nothing called bo');
  const turnsOld = await fetch(`${HOST}/api/floor/turns?channel=lab&agent=bo`).then((x) => x.json());
  const turnsNew = await fetch(`${HOST}/api/floor/turns?channel=lab&agent=ava`).then((x) => x.json());
  eq(JSON.stringify(turnsOld.turns ?? turnsOld), JSON.stringify(turnsNew.turns ?? turnsNew), 'a page or phone route naming bo reads ava (the turns)');
  // A host that has not followed the rename yet reports under the old names,
  // in events as in its registration.
  const late = await hostEvents('h1', [
    { type: 'turn_state', channel: 'lab', agent: 'bo', session_id: 'sdk-bo', state: 'working' },
    { type: 'turn', channel: 'lab', agent: 'bo', session_id: 'sdk-bo', role: 'assistant', text: 'said under the old name', uuid: 'late-1', at: new Date().toISOString() },
  ]);
  const lateRows = (await fetch(`${HOST}/api/floor/turns?channel=lab&agent=ava`).then((x) => x.json())).rows ?? [];
  eq([late.applied, desk(await fl(), 'lab', 'ava')?.hosted?.state, lateRows.some((x) => x.text === 'said under the old name')], [2, 'working', true],
    'a host\'s events under the old names land on ava: her state and her turn');
  await hostEvents('h1', [{ type: 'turn_state', channel: 'lab', agent: 'bo', session_id: 'sdk-bo', state: 'idle' }]);

  console.log('\nan agent no host runs: told by mail');
  const rd = await op('/api/admin/rename/agent', { channel: 'lab', agent: 'dee', to: 'dot' });
  eq([rd.status, rd.body.renaming], [200, false], 'renamed with nothing for a host to do');
  const mail = await mcp('lab', 'dee', 'poll_messages', { since: 0 });
  assert((mail.messages ?? []).some((m) => /You are now dot \(was dee\)/.test(m.body) && /X-Agent/.test(m.body)), 'dot gets the line as a message, naming its .mcp.json header');

  console.log('\na stopped desk is told only when its Claude Code runs');
  const rc = await op('/api/admin/rename/agent', { channel: 'lab', agent: 'cy', to: 'cal' });
  eq(rc.status, 200, 'cy renamed cal');
  let w = await work('h1');
  eq(w.filter((i) => i.kind === 'chat').length, 0, 'nothing is sent to it while it is stopped (a rename wakes nobody)');
  await hostEvents('h1', [{ type: 'renamed', channel: 'lab', agent: 'cal', from: { channel: 'lab', agent: 'cy' } }]);
  await register('h1', [
    { channel: 'lab', agent: 'ava', cwd: '/repo/bo', session_id: 'sdk-bo', window: 'proc:11', window_open: '1' },
    { channel: 'lab', agent: 'cal', cwd: '/repo/cy', session_id: 'sdk-cy', window: 'proc:12', window_open: '1' },
  ]);
  let line = null;
  for (let i = 0; i < 20 && !line; i++) { await sleep(150); line = (await work('h1')).find((x) => x.kind === 'chat' && x.agent === 'cal' && /<board-rename>/.test(x.payload?.text ?? '')); }
  assert(line, 'once it runs, cal is told, on the board\'s own look');
  assert(/messages to cy still reach you/.test(line?.payload?.text ?? ''), '…that messages to cy still reach it, nobody having taken cy');
  await sleep(600);
  eq((await work('h1')).filter((x) => x.kind === 'chat' && x.agent === 'cal').length, 0, '…once');

  console.log('\na floor renamed: every desk on it follows');
  const rf = await op('/api/admin/rename/floor', { channel: 'lab', to: 'design' });
  eq([rf.status, rf.body.channel, rf.body.desks], [200, 'design', 2], 'lab renamed design, two hosted desks on it');
  f = await fl();
  assert(desk(f, 'design', 'ava') && desk(f, 'design', 'cal') && !f.channels.some((c) => c.channel === 'lab'), 'the floor is design with its desks, and lab is gone');
  w = await work('h1');
  eq(w.filter((i) => i.kind === 'rename').map((i) => [i.channel, i.agent, i.payload.to.channel, i.payload.to.agent]).sort(),
    [['lab', 'ava', 'design', 'ava'], ['lab', 'cal', 'design', 'cal']], 'one rename item a desk, under the old floor');
  const who2 = await mcp('lab', 'bo', 'whoami');
  eq([who2.channel, who2.agent], ['design', 'ava'], 'the oldest session (lab/bo) is design/ava: aliases chain');
  const who3 = await mcp('lab', 'bo', 'whoami', {}, { fresh: true });
  eq([who3.channel, who3.agent], ['design', 'ava'], 'a new connection as lab/bo is design/ava');
  eq((f.renamed ?? []).map((x) => [x.kind, x.channel, x.from, x.to]).sort(),
    [['agent', 'design', 'bo', 'ava'], ['agent', 'design', 'cy', 'cal'], ['agent', 'design', 'dee', 'dot'], ['channel', null, 'lab', 'design']], 'renamed[] carries the floor and its agents\' aliases on the new floor');
  s = await state();
  eq((s.renaming ?? []).map((x) => [x.kind, x.channel, x.pending]), [['channel', 'design', 1]], 'the floor reads "Renaming…" while its host has desks to do');
  await hostEvents('h1', [{ type: 'renamed', channel: 'design', agent: 'ava', from: { channel: 'lab', agent: 'ava' } }]);
  eq((await state()).renaming.length, 1, 'one desk done of two: still renaming');
  await hostEvents('h1', [{ type: 'renamed', channel: 'design', agent: 'cal', from: { channel: 'lab', agent: 'cal' } }]);
  eq((await state()).renaming, [], 'both done: finished');

  console.log('\na name taken again is nobody\'s alias');
  const back = await op('/api/admin/rename/agent', { channel: 'design', agent: 'ava', to: 'bo' });
  eq(back.status, 200, 'ava renamed back to bo: a rename undoes a rename');
  const whoBack = await mcp('design', 'ava', 'whoami', {}, { fresh: true });
  eq(whoBack.agent, 'bo', 'ava (the name between) now means bo');
  const whoBo = await mcp('design', 'bo', 'whoami', {}, { fresh: true });
  eq(whoBo.agent, 'bo', 'bo means bo, not an alias of anything');
  await hostEvents('h1', [{ type: 'renamed', channel: 'design', agent: 'bo', from: { channel: 'design', agent: 'ava' } }]);
  f = await fl();
  eq((f.renamed ?? []).filter((x) => x.from === x.to).length, 0, 'renaming back leaves no alias of a name to itself');
  assert(!(f.renamed ?? []).some((x) => x.kind === 'agent' && x.channel === 'design' && x.from === 'bo'), 'bo is nobody\'s old name any more');

  console.log('\nanother id\'s old name, and a name in other capitals, are taken (0.19.8, QA #90 F4 and F6)');
  // cy is cal's old id; dot has no host, so nothing but the board refuses.
  const steal = await op('/api/admin/rename/agent', { channel: 'design', agent: 'dot', to: 'cy' });
  eq([steal.status, steal.body.code, steal.body.error], [409, 'name_used_before', 'cy is cal\'s old name.'], 'dot renamed to cy, cal\'s old id, is refused, naming whose old name it is (0.19.9, Q3: not "in use" with nobody of that name to be seen)');
  eq((await mcp('design', 'cy', 'whoami', {}, { fresh: true })).agent, 'cal', '…and cy still reaches cal');
  eq((await op('/api/admin/rename/agent', { channel: 'design', agent: 'dot', to: 'CY' })).body.code, 'name_used_before', 'so is CY, the old id in other capitals');
  eq((await op('/api/admin/rename/agent', { channel: 'design', agent: 'dot', to: 'BO' })).body.code, 'taken', 'dot renamed BO beside bo is refused as taken');
  await mcp('spare', 'sp', 'whoami');
  const labOld = (await op('/api/admin/rename/floor', { channel: 'spare', to: 'lab' })).body;
  eq([labOld.code, labOld.error], ['name_used_before', 'lab is design\'s old name.'], 'a floor renamed to lab, design\'s old id, is refused, naming whose (Q3)');
  eq((await op('/api/admin/rename/floor', { channel: 'spare', to: 'Design' })).body.code, 'taken', 'and one renamed Design beside design');
  eq([(await mcp('lab', 'bo', 'whoami', {}, { fresh: true })).channel, desk(await fl(), 'design', 'dot') ? 'dot' : null], ['design', 'dot'], 'nothing refused changed anything: lab is still design, dot still dot');
  eq((await op('/api/admin/rename/agent', { channel: 'spare', agent: 'sp', to: 'SP' })).status, 200, 'an agent may change its own capitals');

  console.log('\na failure from the host is said on the row');
  await op('/api/admin/rename/agent', { channel: 'design', agent: 'cal', to: 'cam' });
  await hostEvents('h1', [{ type: 'error', channel: 'design', agent: 'cam', code: 'rename_failed', message: 'could not write ~/.claude.json' }]);
  s = await state();
  eq((s.renaming ?? []).map((x) => [x.agent, x.error]), [['cam', 'could not write ~/.claude.json']], 'the host\'s words reach the board view\'s row');
  f = await fl();
  assert(desk(f, 'design', 'cam') && desk(f, 'design', 'cam').session?.awaiting_kind !== 'error', 'the desk does not stand as an error (rename_failed passes)');

  console.log('\na floor renamed twice: its first name follows');
  const rs = await op('/api/admin/rename/floor', { channel: 'design', to: 'studio' });
  eq(rs.status, 200, 'design renamed studio');
  const whoLab = await mcp('lab', 'bo', 'whoami', {}, { fresh: true });
  eq([whoLab.channel, whoLab.agent], ['studio', 'bo'], 'a new connection as lab/bo (two floor names ago) is studio/bo: the aliases chain');
  f = await fl();
  eq((f.renamed ?? []).filter((x) => x.kind === 'channel').map((x) => [x.from, x.to]).sort(), [['design', 'studio'], ['lab', 'studio']], 'renamed[]: both old floor names point at studio');

  console.log('\na meeting named by its id reads an old agent id as the new one');
  // A room left open across a rename still names its desks by their old ids
  // (mobile-dev's check on the scratch board, 10392: send refused
  // not_in_meeting, lead refused, and Remove answered ok removing nobody).
  f = await fl();
  const two = (f.channels.find((c) => c.channel === 'studio')?.desks ?? []).map((d) => d.agent).slice(0, 2);
  const mk = await op('/api/floor/meeting', { channel: 'studio', agents: two, hold: true });
  eq(mk.status, 200, `a meeting of ${two.join(' and ')} on studio`);
  const mid = mk.body.room?.id ?? mk.body.id;
  const [was] = two;
  eq((await op('/api/admin/rename/agent', { channel: 'studio', agent: was, to: `${was}-r` })).status, 200, `${was} renamed ${was}-r`);
  const sent = await op('/api/floor/meeting/send', { id: mid, text: 'hello', to: [was] });
  assert(sent.status === 200 && J(sent.body.send?.to) === J([`${was}-r`]) && (sent.body.send?.results ?? []).some((r) => r.agent === `${was}-r` && r.ok), `a send to [${was}] goes to ${was}-r, not refused not_in_meeting`);
  const led = await op('/api/floor/meeting/lead', { id: mid, agent: was });
  assert(led.status === 200 && led.body.lead?.agent === `${was}-r`, `the lead named ${was} is ${was}-r`);
  const rm = await op('/api/floor/meeting/participants', { id: mid, remove: [was] });
  f = await fl();
  const m = (f.meetings ?? []).find((x) => String(x.id) === String(mid));
  assert(rm.status === 200 && m && !(m.agents ?? []).includes(`${was}-r`), `Remove of [${was}] takes ${was}-r out of the meeting`);

  console.log('\nthe stream\'s several-desk form reads an old id (QA, #90 F3)');
  {
    const ac = new AbortController();
    const r = await fetch(`${HOST}/api/floor/stream?desks=${encodeURIComponent(J([['lab', 'bo']]))}`, { signal: ac.signal });
    const reader = r.body.getReader();
    let text = '';
    // Something to stream: a hook on the desk, under its old names.
    setTimeout(() => fetch(`${HOST}/api/ingest`, { method: 'POST', headers: HK, body: J({ channel: 'lab', agent: 'bo', session_id: 'sdk-bo', hook_event_name: 'UserPromptSubmit', prompt: 'stream check' }) }).catch(() => {}), 300);
    const until = Date.now() + 3000;
    while (Date.now() < until && !/"agent":"bo-r"/.test(text)) {
      const { value, done } = await Promise.race([reader.read(), sleep(3000).then(() => ({ done: true }))]);
      if (done) break;
      text += Buffer.from(value).toString();
    }
    ac.abort();
    assert(r.status === 200 && /"channel":"studio","agent":"bo-r"/.test(text), `desks=[["lab","bo"]] streams studio/bo-r (two renames on), its desk tagged under the names it has now (${JSON.stringify(text.slice(0, 200))})`);
  }

  console.log('\na name typed in Take a desk or New team: an alias is dropped only when the route takes it (QA, #90 F1)');
  const refusedTake = await op('/api/floor/desk', { host_id: 'no-such-host', path: '/repo/zed', channel: 'lab', agent: 'zed' });
  eq([refusedTake.status, refusedTake.body.code], [409, 'no_host'], 'the fixture: a take onto lab (studio\'s old id) with no host is refused');
  let whoL = await mcp('lab', 'bo', 'whoami', {}, { fresh: true });
  eq([whoL.channel, whoL.agent], ['studio', 'bo-r'], 'a refused take keeps the floor\'s alias: lab/bo is still studio/bo-r');
  const refusedAgent = await op('/api/floor/desk', { host_id: 'no-such-host', path: '/repo/zed', channel: 'studio', agent: 'cal' });
  eq(refusedAgent.status, 409, 'the fixture: a take of cal (cam\'s old id) with no host is refused');
  eq((await mcp('studio', 'cal', 'whoami', {}, { fresh: true })).agent, 'cam', 'a refused take keeps the agent\'s alias: cal is still cam');
  const refusedTeam = await op('/api/floor/team', { title: 'lab', channel: 'lab', host_id: 'no-such-host', agents: [{ name: 'Zed', agent: 'zed' }] });
  eq([refusedTeam.status, refusedTeam.body.code], [409, 'no_host'], 'the fixture: a New team named lab with no host is refused');
  whoL = await mcp('lab', 'bo', 'whoami', {}, { fresh: true });
  eq([whoL.channel, (await fl()).channels.some((c) => c.channel === 'lab')], ['studio', false], 'a refused New team keeps the alias and makes no floor lab');

  // The takes that go through.
  await register('h1', [
    { channel: 'lab', agent: 'ava', cwd: '/repo/bo', session_id: 'sdk-bo', window: 'proc:11', window_open: '1' },
    { channel: 'lab', agent: 'cal', cwd: '/repo/cy', session_id: 'sdk-cy', window: 'proc:12', window_open: '1' },
  ]).then(() => fetch(`${HOST}/api/host/register`, { method: 'POST', headers: HK, body: J({ host_id: 'h1', name: 'h1', protocol: PROTOCOL, renames: true, reconnect: true, roots: ['/repo'], folders: [{ path: '/repo/fresh', name: 'fresh', depth: 1, bound: null }], desks: [
    { channel: 'lab', agent: 'ava', cwd: '/repo/bo', session_id: 'sdk-bo', window: 'proc:11', window_open: '1' },
    { channel: 'lab', agent: 'cal', cwd: '/repo/cy', session_id: 'sdk-cy', window: 'proc:12', window_open: '1' },
  ] }) }));
  const tookAgent = await op('/api/floor/desk', { host_id: 'h1', path: '/repo/fresh', channel: 'studio', agent: 'cal' });
  eq([tookAgent.status, tookAgent.body.mode, tookAgent.body.agent], [200, 'take', 'cal'], 'the fixture: a take of the name cal on studio goes through');
  eq((await mcp('studio', 'cal', 'whoami', {}, { fresh: true })).agent, 'cal', 'a take that goes through drops the agent\'s alias: cal is cal');
  eq((await mcp('studio', 'cy', 'whoami', {}, { fresh: true })).agent, 'cam', 'and only that one: cy is still cam');
  // The renamed desk's Claude Code still speaks as cal, which is the new
  // desk's name now (0.19.9, R2): its host is asked to reconnect its tools
  // as the names it has, ahead of the bind of the new cal.
  const tookWork = await work('h1');
  const renew = tookWork.filter((i) => i.kind === 'reconnect' && i.payload?.names === true);
  eq(renew.map((i) => [i.channel, i.agent]), [['studio', 'cam']], 'a take of cal asks cam\'s host to reconnect cam\'s tools as its new names (reconnect, names)');
  const bindAt = tookWork.findIndex((i) => i.kind === 'bind' && i.agent === 'cal');
  assert(bindAt >= 0 && tookWork.indexOf(renew[0]) < bindAt, '…queued before the host is asked to bind the new cal');
  // What a host says on the desk after a reconnect (Desk.reconnect, as
  // every release to v0.19.8 wrote it). h1 says no build here, so it is not
  // a host from before 0.19.9, and its line is said as ever (0.19.10 K5).
  const LOST = 'the desk\'s tools had lost the board, so the host reconnected them to orchestratinator';
  const hostLines = async (channel, agent) => ((await fetch(`${HOST}/api/floor/turns?channel=${channel}&agent=${agent}&limit=200`).then((r) => r.json())).rows ?? []).filter((t) => t.role === 'context' && t.text === LOST).length;
  // On cam, the desk the board has just asked to reconnect as its names.
  await hostEvents('h1', [{ type: 'turn', channel: 'studio', agent: 'cam', role: 'context', text: LOST, tool_name: 'host', at: new Date().toISOString() }]);
  eq(await hostLines('studio', 'cam'), 1, 'a host from 0.19.9 on: what it says after a reconnect is said on the desk, whatever asked for it');

  console.log('\na take the host refuses puts the old name back (0.19.8, QA #90 F1b)');
  // Read off renamed[], not by a call as the name: a call as dee now would
  // make dee an agent with a row of its own, which an alias may not hide.
  const aliasOf = async (kind, channel, from) => ((await fl()).renamed ?? []).find((x) => x.kind === kind && (kind === 'channel' || x.channel === channel) && x.from === from)?.to ?? null;
  const tookDee = await op('/api/floor/desk', { host_id: 'h1', path: '/repo/fresh', channel: 'studio', agent: 'dee' });
  eq([tookDee.status, await aliasOf('agent', 'studio', 'dee')], [200, null], 'the fixture: a take of dee (dot\'s old id) goes through, and dee is nobody\'s old name');
  eq((await work('h1')).filter((i) => i.kind === 'reconnect' && i.payload?.names === true).length, 0, 'dot, which no host runs, asks no host to reconnect anything');
  await hostEvents('h1', [{ type: 'error', channel: 'studio', agent: 'dee', code: 'bind_failed', message: 'could not bind (rename test)', taking: { channel: 'studio', agent: 'dee' } }]);
  eq((await mcp('studio', 'dee', 'whoami', {}, { fresh: true })).agent, 'dot', 'the host refuses it: dee is dot\'s old name again');
  assert(!desk(await fl(), 'studio', 'dee'), '…and no desk dee is left on the floor');
  // h1 as the last release's host (0.19.10 K5): it does not read `names`,
  // runs its plain reconnect, and says the tools had lost the board.
  await fetch(`${HOST}/api/host/register`, { method: 'POST', headers: HK, body: J({ host_id: 'h1', name: 'h1', protocol: PROTOCOL, renames: true, reconnect: true, build: { version: '0.19.8' }, roots: ['/repo'], folders: [{ path: '/repo/fresh', name: 'fresh', depth: 1, bound: null }], desks: [
    // Its desks by the names they have now: lab/cal is the take's new desk.
    { channel: 'studio', agent: 'bo-r', cwd: '/repo/bo', session_id: 'sdk-bo', window: 'proc:11', window_open: '1' },
    { channel: 'studio', agent: 'cam', cwd: '/repo/cy', session_id: 'sdk-cy', window: 'proc:12', window_open: '1' },
  ] }) });
  const tookDesign = await op('/api/floor/desk', { host_id: 'h1', path: '/repo/fresh', channel: 'design', agent: 'zed' });
  eq([tookDesign.status, await aliasOf('channel', null, 'design')], [200, null], 'the fixture: a take onto design (studio\'s old id) goes through, and design is nobody\'s old name');
  {
    const runs = (await fl()).channels.find((c) => c.channel === 'studio')?.desks.filter((d) => d.hosted?.host_id === 'h1' && d.hosted?.live).map((d) => d.agent).sort() ?? [];
    const asked = (await work('h1')).filter((i) => i.kind === 'reconnect' && i.payload?.names === true).map((i) => [i.channel, i.agent]);
    eq([runs.length > 0, asked.sort()], [true, runs.map((a) => ['studio', a])], 'a floor\'s old id taken: every desk h1 runs on studio is asked to reconnect as its new names');
    const was = await hostLines('studio', runs[0]);
    await hostEvents('h1', [{ type: 'turn', channel: 'studio', agent: runs[0], role: 'context', text: LOST, tool_name: 'host', at: new Date().toISOString() }]);
    eq(await hostLines('studio', runs[0]), was, 'a host from before 0.19.9, asked to reconnect a renamed desk: its "the tools had lost the board" is not said, since they had not');
    await hostEvents('h1', [{ type: 'turn', channel: 'studio', agent: runs[0], role: 'context', text: LOST, tool_name: 'host', at: new Date().toISOString() }]);
    eq(await hostLines('studio', runs[0]), was + 1, 'once: the next reconnect it says is said');
    // The desk now run by another host (h9 registers it) within the window:
    // that host's line is said (0.19.10 L1). What is left out is h1's line;
    // another host's turn on a desk h1 still runs never gets this far.
    assert(runs.length > 1, `the fixture: h1 runs a second desk on studio (${runs})`);
    const wasB = await hostLines('studio', runs[1]);
    const nine = await fetch(`${HOST}/api/host/register`, { method: 'POST', headers: HK, body: J({ host_id: 'h9', name: 'h9', protocol: PROTOCOL, renames: true, reconnect: true, build: { version: '0.19.8' }, roots: ['/repo9'], folders: [], desks: [
      { channel: 'studio', agent: runs[1], cwd: '/repo9/b', session_id: 'sdk-h9', window: 'proc:91', window_open: '1' },
    ] }) });
    eq([nine.status, (await fl()).channels.find((c) => c.channel === 'studio')?.desks.find((d) => d.agent === runs[1])?.hosted?.host_id], [200, 'h9'], `the fixture: h9 now runs ${runs[1]}`);
    await hostEvents('h9', [{ type: 'turn', channel: 'studio', agent: runs[1], role: 'context', text: LOST, tool_name: 'host', at: new Date().toISOString() }]);
    eq(await hostLines('studio', runs[1]), wasB + 1, 'the line from the host that runs the desk now, not the one the board asked to reconnect it, is said');
    // 0.19.11 (QA's list, K5): the window itself, on a clock the row sets.
    const { oldRenewLeftOut, OLD_RENEW_MS } = await import('../src/floor.js');
    const t0 = 1_000_000;
    const ask = { host_id: 'h1', until: t0 + OLD_RENEW_MS };
    const at = (now, hostId = 'h1', text = LOST, toolName = 'host') => oldRenewLeftOut(ask, { hostId, toolName, text, now }).leftOut;
    eq([OLD_RENEW_MS, at(t0 + 1000), at(t0 + OLD_RENEW_MS), at(t0 + OLD_RENEW_MS + 1)], [30_000, true, true, false],
      'the old host\'s line is left out for 30 s after the ask, and said once the window has passed');
    eq([at(t0 + 1000, 'h9'), at(t0 + 1000, 'h1', 'something else the host said'), at(t0 + 1000, 'h1', LOST, 'compact'), oldRenewLeftOut(null, { hostId: 'h1', toolName: 'host', text: LOST, now: t0 }).matched], [false, false, false, false],
      'and only that line, from the host asked, while an ask stands');
  }
  await hostEvents('h1', [{ type: 'error', channel: 'design', agent: 'zed', code: 'bind_failed', message: 'could not bind (rename test)', taking: { channel: 'design', agent: 'zed' } }]);
  eq((await mcp('design', 'bo', 'whoami', {}, { fresh: true })).channel, 'studio', 'the host refuses it: design is studio\'s old name again');
  // h1 as a host from 0.19.9 on that says its version (0.19.10 L1): it reads
  // `names`, so what it says after the reconnect is said.
  await fetch(`${HOST}/api/host/register`, { method: 'POST', headers: HK, body: J({ host_id: 'h1', name: 'h1', protocol: PROTOCOL, renames: true, reconnect: true, build: { version: '0.19.10' }, roots: ['/repo'], folders: [{ path: '/repo/fresh', name: 'fresh', depth: 1, bound: null }], desks: [
    { channel: 'studio', agent: 'bo-r', cwd: '/repo/bo', session_id: 'sdk-bo', window: 'proc:11', window_open: '1' },
    { channel: 'studio', agent: 'cam', cwd: '/repo/cy', session_id: 'sdk-cy', window: 'proc:12', window_open: '1' },
  ] }) });
  {
    const again = await op('/api/floor/desk', { host_id: 'h1', path: '/repo/fresh', channel: 'design', agent: 'zed' });
    eq(again.status, 200, 'the fixture: a take onto design again, h1 saying 0.19.10');
    const asked = (await work('h1')).filter((i) => i.kind === 'reconnect' && i.payload?.names === true).map((i) => i.agent);
    assert(asked.length > 0, `the fixture: h1 is asked to reconnect a desk as its new names (${asked})`);
    const was = await hostLines('studio', asked[0]);
    await hostEvents('h1', [{ type: 'turn', channel: 'studio', agent: asked[0], role: 'context', text: LOST, tool_name: 'host', at: new Date().toISOString() }]);
    eq(await hostLines('studio', asked[0]), was + 1, 'a host saying 0.19.10, asked to reconnect a renamed desk: its line is said');
    await hostEvents('h1', [{ type: 'error', channel: 'design', agent: 'zed', code: 'bind_failed', message: 'could not bind (rename test)', taking: { channel: 'design', agent: 'zed' } }]);
    eq((await mcp('design', 'bo', 'whoami', {}, { fresh: true })).channel, 'studio', 'the fixture: refused again, design is studio\'s old name');
  }
  const team = await op('/api/floor/team', { title: 'lab' });
  eq([team.status, team.body.channel], [200, 'lab'], 'the fixture: a New team named lab goes through, as floor lab');
  whoL = await mcp('lab', 'bo', 'whoami', {}, { fresh: true });
  eq(whoL.channel, 'lab', 'a New team that goes through drops the floor\'s alias: lab is lab');
  eq((await mcp('design', 'bo', 'whoami', {}, { fresh: true })).channel, 'studio', 'and only that one: design is still studio');

  console.log('\na New desk here typed onto an old id, refused: the old id is put back (0.19.10, core-pi on K2)');
  {
    await fetch(`${HOST}/api/host/register`, { method: 'POST', headers: HK, body: J({ host_id: 'h4', name: 'h4', protocol: PROTOCOL, renames: true, seats: true, roots: ['/repo4'],
      folders: [{ path: '/repo4/bo', name: 'bo', depth: 1, bound: { channel: 'studio', agent: 'bo-r', scope: 'local' } }], desks: [] }) });
    eq(await aliasOf('channel', null, 'design'), 'studio', 'the fixture: design is studio\'s old name');
    const seat = await op('/api/floor/desk', { host_id: 'h4', path: '/repo4/bo', channel: 'design', agent: 'bo-r', seat: true });
    eq([seat.status, seat.body.mode, await aliasOf('channel', null, 'design')], [200, 'seat', null], 'the fixture: a New desk here onto design goes through, and design is nobody\'s old name');
    await hostEvents('h4', [{ type: 'error', channel: 'design', agent: seat.body.agent, code: 'seat_refused', message: 'refused: /repo4/bo does not exist', taking: { channel: 'design', agent: seat.body.agent } }]);
    eq(await aliasOf('channel', null, 'design'), 'studio', 'the host refuses it: design is studio\'s old name again');
    assert(!(await fl()).channels.some((c) => c.channel === 'design' && c.desks?.some((d) => d.agent === seat.body.agent)), '…and the desk it drew on design is not left there');
  }

  console.log('\na move to a new floor typed as an old id: the same rule (QA, #90 F1c)');
  const refusedMove = await op('/api/floor/desk/move', { channel: 'studio', agent: 'dot', to: 'design' });
  eq([refusedMove.status, refusedMove.body.code], [409, 'no_host'], 'the fixture: a move of dot (no host runs it) to design (studio\'s old id) is refused');
  eq((await mcp('design', 'bo', 'whoami', {}, { fresh: true })).channel, 'studio', 'a refused move keeps the floor\'s alias: design is still studio');
  const moved = await op('/api/floor/desk/move', { channel: 'studio', agent: 'cam', to: 'design' });
  eq([moved.status, moved.body.mode, moved.body.channel], [200, 'move', 'design'], 'the fixture: cam moved to a new floor design goes through');
  eq((await mcp('design', 'cam', 'whoami', {}, { fresh: true })).channel, 'design', 'a move that goes through drops the floor\'s alias: design is design');

  console.log('\na name typed in other capitals in Take a desk or New team (0.19.8, QA #90 F6)');
  await fetch(`${HOST}/api/host/register`, { method: 'POST', headers: HK, body: J({ host_id: 'h2', name: 'h2', protocol: PROTOCOL, renames: true, roots: ['/repo2'], folders: [{ path: '/repo2/one', name: 'one', depth: 1, bound: null }], desks: [] }) });
  const caps = await op('/api/floor/desk', { host_id: 'h2', path: '/repo2/one', channel: 'STUDIO', agent: 'DOT' });
  eq([caps.status, caps.body.channel, caps.body.agent], [200, 'studio', 'dot'], 'a take typed STUDIO / DOT is studio / dot, the names the board has');
  assert(!(await fl()).channels.some((c) => c.channel === 'STUDIO'), '…and makes no floor STUDIO');
  eq((await op('/api/admin/rename/floor', { channel: 'spare', to: 'Spare' })).status, 200, 'a floor may change its own capitals (the fixture: Spare)');
  const capTeam = await op('/api/floor/team', { title: 'spare' });
  eq([capTeam.status, capTeam.body.channel], [200, 'spare-2'], 'a New team named spare beside Spare is spare-2');

  console.log('\na take that moves the renamed desk itself onto its old name (0.19.9, R2)');
  const h3 = (agent) => fetch(`${HOST}/api/host/register`, { method: 'POST', headers: HK, body: J({ host_id: 'h3', name: 'h3', protocol: PROTOCOL, renames: true, reconnect: true, roots: ['/repo3'], folders: [{ path: '/repo3/pat', name: 'pat', depth: 1, bound: { channel: 'solo', agent } }], desks: [{ channel: 'solo', agent, cwd: '/repo3/pat', session_id: 'sdk-pat', window: 'proc:31', window_open: '1' }] }) });
  await h3('pat');
  eq((await op('/api/admin/rename/agent', { channel: 'solo', agent: 'pat', to: 'patty' })).status, 200, 'the fixture: pat renamed patty');
  await hostEvents('h3', [{ type: 'renamed', channel: 'solo', agent: 'patty', from: { channel: 'solo', agent: 'pat' } }]);
  await h3('patty');
  await work('h3');
  const home = await op('/api/floor/desk', { host_id: 'h3', path: '/repo3/pat', channel: 'solo', agent: 'pat' });
  const homeWork = await work('h3');
  eq([home.status, home.body.mode, (await fl()).renamed?.some((x) => x.channel === 'solo' && x.from === 'pat') ?? false, homeWork.some((i) => i.kind === 'bind' && i.agent === 'pat')],
    [200, 'move', false, true], 'the fixture: patty\'s own folder taken as pat is a move, which drops the alias and asks the host to bind');
  eq(homeWork.filter((i) => i.kind === 'reconnect' && i.payload?.names === true).length, 0, 'the desk the take moves is not asked to reconnect: the take ends it anyway');
  console.log('\nthe old name taken before the renamed desk is told (0.19.10, K1)');
  {
    const h4 = (desks) => fetch(`${HOST}/api/host/register`, { method: 'POST', headers: HK, body: J({ host_id: 'h4', name: 'h4', protocol: PROTOCOL, renames: true, reconnect: true, roots: ['/repo4'], folders: [{ path: '/repo4/kim', name: 'kim', depth: 1, bound: { channel: 'quad', agent: 'kit' } }, { path: '/repo4/new', name: 'new', depth: 1, bound: null }], desks }) });
    await h4([{ channel: 'quad', agent: 'kim', cwd: '/repo4/kim', session_id: 'sdk-kim' }]);
    eq((await op('/api/admin/rename/agent', { channel: 'quad', agent: 'kim', to: 'kit' })).status, 200, 'the fixture: kim, stopped, renamed kit (its line waits for its Claude Code)');
    await hostEvents('h4', [{ type: 'renamed', channel: 'quad', agent: 'kit', from: { channel: 'quad', agent: 'kim' } }]);
    await work('h4');
    const tookKim = await op('/api/floor/desk', { host_id: 'h4', path: '/repo4/new', channel: 'quad', agent: 'kim' });
    eq([tookKim.status, tookKim.body.agent], [200, 'kim'], 'the fixture: another folder taken as kim, kit\'s old name');
    await h4([{ channel: 'quad', agent: 'kit', cwd: '/repo4/kim', session_id: 'sdk-kim', window: 'proc:41', window_open: '1' }]);
    let said = null;
    for (let i = 0; i < 20 && !said; i++) { await sleep(150); said = (await work('h4')).find((x) => x.kind === 'chat' && x.agent === 'kit' && /<board-rename>/.test(x.payload?.text ?? '')); }
    const text = said?.payload?.text ?? '';
    assert(/You are now kit \(was kim\)/.test(text), 'once kit runs it is told its rename');
    assert(!/still reach you/.test(text) && /Update your docs to the new name\./.test(text), `…without "messages to kim still reach you", which a take made false ("${text}")`);
  }

  console.log('\na desk renamed twice before it runs is told once, its newest name (0.19.10, K1)');
  {
    const h5 = (desks) => fetch(`${HOST}/api/host/register`, { method: 'POST', headers: HK, body: J({ host_id: 'h5', name: 'h5', protocol: PROTOCOL, renames: true, reconnect: true, roots: ['/repo5'], folders: [{ path: '/repo5/lee', name: 'lee', depth: 1, bound: null }], desks }) });
    await h5([{ channel: 'quint', agent: 'lee', cwd: '/repo5/lee', session_id: 'sdk-lee' }]);
    eq((await op('/api/admin/rename/agent', { channel: 'quint', agent: 'lee', to: 'lex' })).status, 200, 'the fixture: lee, stopped, renamed lex');
    await hostEvents('h5', [{ type: 'renamed', channel: 'quint', agent: 'lex', from: { channel: 'quint', agent: 'lee' } }]);
    await h5([{ channel: 'quint', agent: 'lex', cwd: '/repo5/lee', session_id: 'sdk-lee' }]);
    eq((await op('/api/admin/rename/agent', { channel: 'quint', agent: 'lex', to: 'lux' })).status, 200, '…and, still stopped, lex renamed lux');
    await hostEvents('h5', [{ type: 'renamed', channel: 'quint', agent: 'lux', from: { channel: 'quint', agent: 'lex' } }]);
    await work('h5');
    await h5([{ channel: 'quint', agent: 'lux', cwd: '/repo5/lee', session_id: 'sdk-lee', window: 'proc:51', window_open: '1' }]);
    let lines = [];
    for (let i = 0; i < 20 && !lines.length; i++) { await sleep(150); lines = (await work('h5')).filter((x) => x.kind === 'chat' && x.agent === 'lux' && /<board-rename>/.test(x.payload?.text ?? '')); }
    await sleep(600);
    lines.push(...(await work('h5')).filter((x) => x.kind === 'chat' && x.agent === 'lux' && /<board-rename>/.test(x.payload?.text ?? '')));
    eq(lines.map((x) => /You are now (\w+) \(was (\w+)\)/.exec(x.payload.text)?.slice(1)), [['lux', 'lex']], 'once it runs, lux hears one line, "You are now lux (was lex)", and never "You are now lex"');
  }

  console.log('\na floor renamed keeps its Teams layout readable (0.19.8, QA #90 T3)');
  await mcp('cols', 'c1', 'whoami');
  await mcp('lay', 'l1', 'whoami');
  const tl = () => fetch(`${HOST}/api/floor/teams-layout?building=`).then((x) => x.json());
  const put = await op('/api/floor/teams-layout', { building: '', cols: 2, columns: [['cols', 'lay'], ['zz']], folded: ['lay'] });
  eq(put.status, 200, 'the fixture: a layout with a team named cols, lay folded, and zz, a floor gone');
  eq((await op('/api/admin/rename/floor', { channel: 'cols', to: 'tally' })).status, 200, 'the fixture: the floor cols renamed tally');
  eq((await tl()).layout, { cols: 2, columns: [['tally', 'lay'], ['zz']], folded: ['lay'] }, 'the layout reads back with tally in cols\'s place, its own fields as they were');
  eq((await op('/api/admin/rename/floor', { channel: 'lay', to: 'zz' })).status, 200, 'the fixture: lay renamed zz, an id the layout still names');
  eq((await tl()).layout, { cols: 2, columns: [['tally', 'zz'], []], folded: ['zz'] }, 'the layout reads back with zz in lay\'s place and fold, and the stale zz gone');
} catch (err) {
  failures++;
  console.log(`  ✗ ${err.stack ?? err}`);
} finally {
  stop();
}
if (failures) { console.log(`\nFAIL ❌ — ${failures} failure(s)\n${log.split('\n').slice(-30).join('\n')}`); process.exit(1); }
console.log('\nPASS ✅');
