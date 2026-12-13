#!/usr/bin/env node
/**
 * Only what changed, on the real page (0.19.2; src/changes.js,
 * src/ui/changes.js). run-check-changes.sh starts a board with
 * seed-meeting.mjs's floor and restarts it when this asks (the control file).
 *
 * 1. A floor window at rest: what it asks for, and how much comes back. The
 *    activity log is not read while it is not shown.
 * 2. What changes on the board is drawn: a message, a new floor, an agent
 *    hidden, a floor deleted. Read off the page, not off the reader.
 * 3. The board restarted under an open page.
 * 4. With `orch.changesCheck` on (every poll is followed by a whole read and
 *    the two compared), over a minute of things happening: never a difference.
 * 5. The rows view reads its log from the switch on.
 */
import { open } from './drive.mjs';
import { writeFileSync } from 'node:fs';

const base = process.argv[2];
const ctl = process.argv[3];
const BUSY_S = Number(process.env.BUSY_S ?? 45);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0; let total = 0;
const ok = (c, m, x = '') => { total++; console.log(`  ${c ? '✓' : '✗'} ${m}${c || !x ? '' : `  (${x})`}`); if (!c) fails++; };
const stopped = (e) => { total++; fails++; console.log(`  ✗ the check stopped on: ${String(e?.message ?? e).split('\n')[0]}`); console.log(`\nFAIL · ${fails} of ${total} red`); process.exit(1); };
process.on('uncaughtException', stopped);
process.on('unhandledRejection', stopped);
const until = async (p, js, what, ms = 15000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await p.evalJs(js)) return Date.now() - t; await sleep(100); } throw new Error(`timed out waiting for ${what}`); };
const KEY = { 'content-type': 'application/json', 'x-orchestratinator-key': 'k' };
const post = (path, body) => fetch(`${base}${path}`, { method: 'POST', headers: KEY, body: JSON.stringify(body) }).then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) }));
const tool = async (channel, agent, name, args) => {
  const h = { ...KEY, accept: 'application/json, text/event-stream', 'x-channel': channel, 'x-agent': agent };
  const init = await fetch(`${base}/mcp`, { method: 'POST', headers: h, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'c', version: '1' } } }) });
  await init.text();
  return (await fetch(`${base}/mcp`, { method: 'POST', headers: { ...h, 'mcp-session-id': init.headers.get('mcp-session-id') }, body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name, arguments: args } }) })).text();
};
const say = (channel, agent, body, to) => tool(channel, agent, 'send_message', { body, ...(to ? { to } : {}) });

const p = await open({ base, view: 'floor', floor: 'lab' });
await p.resize(1280, 900);
await until(p, `!!document.querySelector('svg.room[data-channel="lab"] .desk[data-agent="bo"]')`, 'the floor');
await sleep(3000);

console.log('a floor window at rest');
// decodedBodySize, so a cached or compressed answer is not read as small.
const asked = () => p.evalJs(`JSON.stringify(performance.getEntriesByType('resource').filter((e) => /\\/api\\//.test(e.name)).map((e) => [new URL(e.name).pathname + new URL(e.name).search.replace(/since=[^&]+/, 'since=<rev>'), e.decodedBodySize]))`).then(JSON.parse);
await p.evalJs('performance.setResourceTimingBufferSize(5000); performance.clearResourceTimings()');
await sleep(12000);
const rest = await asked();
const of = (re) => rest.filter(([u]) => re.test(u));
const sum = (rows) => rows.reduce((n, [, b]) => n + b, 0);
const wholeFloor = (await (await fetch(`${base}/api/floor`)).text()).length; const wholeState = (await (await fetch(`${base}/api/state`)).text()).length;
ok(of(/^\/api\/floor\?/).length >= 4 && of(/^\/api\/state\?/).length >= 3, 'it polls both as often as it did', JSON.stringify(rest.map(([u]) => u).slice(0, 6)));
ok(of(/^\/api\/floor(\?since=)?$/).length === 0 && of(/^\/api\/state(\?since=)?$/).length === 0, 'and asks only for what changed', JSON.stringify(rest.filter(([u]) => /api\/(floor|state)(\?since=)?$/.test(u))));
const was = of(/^\/api\/floor\?/).length * wholeFloor + of(/^\/api\/state\?/).length * wholeState;
const now = sum(of(/^\/api\/(floor|state)\?/));
ok(now < was * 0.1, `${now} bytes for the two in 12 s, where whole reads were ${was}`, String(now));
ok(of(/activity\?limit=200/).length === 0, 'the activity log is not read by a window that does not show it', JSON.stringify(of(/activity/)));

console.log('\nwhat happens on the board is drawn');
await say('lab', 'ada', 'please look at this', 'bo');
const pill = `document.querySelector('svg.room[data-channel="lab"] .desk[data-agent="bo"]')?.textContent.includes('✉')`;
ok(await until(p, pill, 'bo\'s mail', 8000).then(() => true), 'a message to bo: its desk shows the mail');
await say('attic', 'zoe', 'a floor nobody had');
await until(p, `!!document.querySelector('#floor-pick [data-floor="attic"], #floor-pick [href*="attic"]') || /attic/.test(document.getElementById('floor-pick')?.textContent ?? '')`, 'the new floor in the picker', 8000);
ok(true, 'a floor that is new is in the picker');
await post('/api/admin/desk/hide', { channel: 'lab', agent: 'bo' });
await until(p, `!document.querySelector('svg.room[data-channel="lab"] .desk[data-agent="bo"]')`, 'bo hidden', 8000);
await post('/api/admin/desk/show', { channel: 'lab', agent: 'bo' });
await until(p, `!!document.querySelector('svg.room[data-channel="lab"] .desk[data-agent="bo"]')`, 'bo back', 8000);
ok(true, 'a desk hidden goes, and shown again comes back');
await post('/api/admin/channel/delete', { channel: 'attic', confirm: 'attic' });
await until(p, `!/attic/.test(document.getElementById('floor-pick')?.textContent ?? '')`, 'the floor gone from the picker', 8000);
ok((await p.evalJs(`window.floorReader.stats.whole`)) === 1, 'a floor that was deleted goes, and all of it took one whole read, the first', String(await p.evalJs(`JSON.stringify(window.floorReader.stats)`)));

console.log('\nthe board restarted under an open page');
writeFileSync(ctl, 'restart');
await sleep(1500);
for (let i = 0; i < 60; i++) { try { if ((await fetch(`${base}/health`)).ok) break; } catch { /* not yet */ } await sleep(250); }
await until(p, `window.floorReader.stats.whole === 2`, 'a whole read from the new board', 20000);
await say('lab', 'ada', 'after the restart', 'bo');
await until(p, `/\\b2\\b/.test([...document.querySelectorAll('svg.room[data-channel="lab"] .desk[data-agent="bo"] text')].map((t) => t.textContent).join(' ')) || ${pill}`, 'bo\'s mail after it', 20000);
await sleep(4500);
const st = JSON.parse(await p.evalJs(`JSON.stringify([window.floorReader.stats, window.stateReader.stats])`));
ok(st[0].whole === 2 && st[1].whole === 2, 'everything once from the new board, on both, and changes again after it', JSON.stringify(st));

console.log(`\nevery poll checked against a whole read, for ${BUSY_S} s of work`);
await p.evalJs(`localStorage.setItem('orch.changesCheck', '1')`);
const end = Date.now() + BUSY_S * 1000;
for (let i = 0; Date.now() < end; i++) {
  await say(i % 3 ? 'lab' : `f${i % 5}`, ['ada', 'bo', 'cy'][i % 3], `line ${i}`, i % 2 ? 'bo' : null);
  if (i % 4 === 1) await tool('lab', 'bo', 'poll_messages', {});
  if (i % 5 === 2) await post('/api/admin/channel/archive', { channel: 'f0' });
  if (i % 5 === 4) await post('/api/admin/channel/unarchive', { channel: 'f0' });
  if (i % 7 === 3) await tool('lab', 'cy', 'open_task', { title: `t${i}`, assignee: 'bo' });
  if (i % 7 === 5) await tool('lab', 'cy', 'set_status', { status: 'working', detail: `step ${i}` });
  if (i % 9 === 8) await post('/api/admin/channel/delete', { channel: 'f3', confirm: 'f3' });
  await sleep(350);
}
await sleep(2500);
const ch = JSON.parse(await p.evalJs(`JSON.stringify([window.floorReader.stats, window.stateReader.stats])`));
ok(ch[0].compared > 5 && ch[1].compared > 5, `the two were the same moment often enough to compare: ${ch[0].compared} and ${ch[1].compared} times`, JSON.stringify(ch));
ok(!ch[0].differed.length && !ch[1].differed.length, 'and the merged copy was the whole read every time', JSON.stringify([ch[0].differed, ch[1].differed]));
await p.evalJs(`localStorage.removeItem('orch.changesCheck')`);

console.log('\nthe rows view');
await p.evalJs('performance.clearResourceTimings()');
await p.click('#view-switch .chip[data-view="board"]');
ok(await until(p, `document.querySelectorAll('#log-body tr').length > 5`, 'the log', 6000).then(() => true), 'the activity log is there from the switch on');
await say('lab', 'ada', 'a line for the log');
ok(await until(p, `/a line for the log/.test(document.getElementById('log-body').textContent)`, 'the new line', 8000).then(() => true), 'and follows what happens');
await sleep(6000);
const log = (await asked()).filter(([u]) => /activity\?limit=200/.test(u));
ok(log.filter(([, b]) => b < 100).length >= 1, 'a page of it that has not moved is two fields', JSON.stringify(log));

console.log(`\n${fails ? 'FAIL' : 'PASS'} · ${fails ? `${fails} of ${total} red` : `${total} of ${total}`}`);
process.exit(fails ? 1 : 0);
