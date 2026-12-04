// Autopilot on a real Claude Code desk: what the board's auto-nudge does to a
// real `claude -p` (QA's #435 in the 0.17.2 round, items 2 and 4). Run it
// through autopilot-probe.sh, which stands up the scratch board and host.
//   4a  off, one unread message: nothing is sent (75 s)
//   4b  on (every 1 min), nothing waiting: nothing is sent (80 s)
//   2   mail mid-turn: ONE auto-nudge between tool calls, the turn intact;
//       more mail after it draws no second one; at the turn's end the
//       after-spell rule sends one at once; then quiet (80 s)
// It prints each phase's RESULT line and the spell's turns in order; read
// them, there is no verdict. 2026-12-02 reading: 0, 0, 1 mid-turn (1 tool
// call before, 8 after), 1 after, then quiet.
// node probe.mjs <board> <host id> <folder> <state.json {port,key}>
import { mcpCall, mail } from '../mobile-scratch-board/mcp.mjs';
import { readFileSync } from 'node:fs';
import { dirname } from 'node:path';
const [BOARD, HOST, FOLDER, STATE] = process.argv.slice(2);
const st = JSON.parse(readFileSync(STATE, 'utf8'));
const CH = 'ap';
const AGENT = FOLDER.split('/').filter(Boolean).at(-1);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const t0 = Date.now();
const ts = () => `+${((Date.now() - t0) / 1000).toFixed(1)}s`;
const log = (...a) => console.log(ts(), ...a);
const json = (path, body) => fetch(`${BOARD}${path}`, body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const until = async (fn, ms = 60_000, every = 500) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) return null; await sleep(every); } };
const desk = async () => ((await (await json('/api/floor')).json()).channels.find((c) => c.channel === CH)?.desks ?? []).find((d) => d.agent === AGENT) ?? null;
const rows = async () => ((await (await json(`/api/floor/turns?channel=${CH}&agent=${AGENT}&limit=500`)).json()).rows ?? []).sort((a, b) => a.id - b.id);
const lastId = async () => Math.max(0, ...(await rows()).map((r) => r.id));
const chat = async (text) => { const r = await json('/api/floor/chat', { channel: CH, agent: AGENT, text }); return { status: r.status, body: await r.json().catch(() => ({})) }; };
const idle = (ms = 120_000) => until(async () => { const d = await desk(); return d && !d.working ? d : null; }, ms);
const autos = async (mark = 0) => (await rows()).filter((r) => r.id > mark && r.nudge === 'autopilot');
const userTurns = async (mark) => (await rows()).filter((r) => r.id > mark && r.role === 'user');
const brief = (r) => `#${r.id} ${r.role}${r.tool_name ? `/${r.tool_name}` : ''}${r.nudge ? ` nudge=${r.nudge}` : ''} ${r.created_at ?? ''} ${String(r.text ?? '').replace(/\s+/g, ' ').slice(0, 90)}`;
const setAuto = async (on) => { const r = await json('/api/floor/autopilot', { channel: CH, agent: AGENT, on, period: 60 }); return [r.status, await r.json()]; };

log(`board ${BOARD} host ${HOST} desk ${CH}/${AGENT}`);
log('browse', (await json('/api/floor/browse', { host_id: HOST, path: dirname(FOLDER) })).status);
await sleep(2000);
const took = await json('/api/floor/desk', { host_id: HOST, path: FOLDER, channel: CH, agent: AGENT });
log('take', took.status, JSON.stringify(await took.json().catch(() => ({}))));
log('live', !!(await until(async () => (await desk())?.hosted?.live, 60_000)));
// First message: starts the process, and the agent connects to the board (so it has an agents row and can be mailed).
let mark = await lastId();
log('chat', JSON.stringify(await chat('Call the orchestratinator whoami tool once, then reply with exactly: READY')));
log('replied READY', !!(await until(async () => (await rows()).find((r) => r.id > mark && r.role === 'assistant' && /READY/.test(r.text ?? '')), 180_000)));
let d = await idle();
log('idle; window_open', d?.hosted?.window_open, 'held', d?.hosted?.held, 'autopilot', JSON.stringify(d?.autopilot));

// ---- item 4a: autopilot OFF, mail waiting, nothing is sent
console.log('\n== 4a: Autopilot off, one unread message, 75 s');
mark = await lastId();
await mail(st, CH, AGENT, 'postie', 'PROBE-A: a note for you, no action needed.');
await sleep(3000);
d = await desk();
log('unread', d?.board?.unread, 'nudge.due', d?.nudge?.due ?? d?.nudge, 'autopilot.on', d?.autopilot?.on);
await sleep(72_000);
const offUser = await userTurns(mark);
log(`4a RESULT: user turns sent to the desk in 75 s with Autopilot off: ${offUser.length}; turns of any kind: ${(await rows()).filter((r) => r.id > mark).length}`);
offUser.forEach((r) => log('  ', brief(r)));

// ---- clear the mail, then 4b: autopilot ON with nothing waiting
mark = await lastId();
await chat('Call the orchestratinator poll_messages tool once (no arguments), then reply with exactly: READ');
await until(async () => (await rows()).find((r) => r.id > mark && r.role === 'assistant' && /READ/.test(r.text ?? '')), 180_000);
d = await idle();
log('mail read; unread', d?.board?.unread, 'tasks', d?.board?.assigned_open);
console.log('\n== 4b: Autopilot on (every 1 min), nothing waiting, 80 s');
log('on', JSON.stringify(await setAuto(true)));
mark = await lastId();
await sleep(80_000);
d = await desk();
const onIdle = await userTurns(mark);
log(`4b RESULT: user turns in 80 s with Autopilot on and nothing waiting: ${onIdle.length}; autopilot.sent ${d?.autopilot?.sent}; turns of any kind ${(await rows()).filter((r) => r.id > mark).length}`);
onIdle.forEach((r) => log('  ', brief(r)));

// ---- item 2: one mid-turn nudge, none after, then idle -> normal
console.log('\n== 2: working agent gets ONE nudge between tool calls');
mark = await lastId();
await chat('Run the Bash command `sleep 12` five times, as five separate tool calls, one after another. After the fifth, reply with one line saying how many sleeps you ran and anything else you did.');
log('working', !!(await until(async () => (await desk())?.working, 60_000)));
log('first tool', !!(await until(async () => (await rows()).find((r) => r.id > mark && r.role === 'tool'), 60_000)));
await mail(st, CH, AGENT, 'postie', 'PROBE-B: please reply "ack B" to postie on the board.');
log('mail B sent');
const first = await until(async () => (await autos(mark))[0], 60_000);
log('auto-nudge #1', first ? brief(first) : 'NONE within 60 s', 'desk working:', (await desk())?.working);
// What the board reads in the seconds after the nudge lands (0.17.6: the
// mid-turn working:false of 2026-12-02, explained by these samples): the
// desk's working, its host's state, its last turn's role.
for (let i = 0; i < 12; i++) {
  const d = await desk();
  const last = (await rows()).at(-1);
  log('sample', `working=${d?.working} hosted.state=${d?.hosted?.state} last=${last?.role}${last?.tool_name ? `/${last.tool_name}` : ''}${last?.nudge ? ` nudge=${last.nudge}` : ''}`);
  await sleep(350);
}
const stillWorking = (await desk())?.working;
await mail(st, CH, AGENT, 'postie', 'PROBE-C: and reply "ack C" to postie too.');
log('mail C sent while working =', stillWorking);
const end = await idle(300_000);
log('turn ended; idle', !!end, 'autopilot.sent', end?.autopilot?.sent);
const during = await autos(mark);
log(`2 RESULT: auto-nudges during the working spell: ${during.length}`);
const spell = (await rows()).filter((r) => r.id > mark);
console.log('-- the spell, in order:');
spell.forEach((r) => console.log('   ', brief(r)));
const tools = spell.filter((r) => r.role === 'tool');
const sleeps = tools.filter((r) => /sleep/.test(r.text ?? '')).length;
const broken = spell.filter((r) => r.role === 'error' || /interrupted/.test(r.tool_name ?? ''));
log(`sleep calls ${sleeps}; tool rows ${tools.length}; error/interrupted rows ${broken.length}`);
if (first) {
  const before = tools.filter((r) => r.id < first.id).length;
  const after = tools.filter((r) => r.id > first.id).length;
  log(`the nudge stands after ${before} tool rows and before ${after}`);
}
console.log('\n== after the spell: idle, 80 s');
const markIdle = await lastId();
await sleep(80_000);
d = await desk();
const afterIdle = await autos(markIdle);
log(`AFTER RESULT: auto-nudges in 80 s idle: ${afterIdle.length}; unread ${d?.board?.unread}; tasks ${d?.board?.assigned_open}; autopilot ${JSON.stringify(d?.autopilot)}`);
afterIdle.forEach((r) => log('  ', brief(r)));
// board replies from the agent
const box = await mcpCall(st, CH, 'postie', 'poll_messages', { since: 0 });
log('postie received:', (box.messages ?? []).filter((m) => m.from === AGENT).map((m) => JSON.stringify(m.body).slice(0, 80)).join(' | ') || 'nothing');

console.log('\n== teardown');
log('off', JSON.stringify((await setAuto(false))[0]));
await idle();
const lv = await json('/api/floor/desk/leave', { channel: CH, agent: AGENT });
log('leave', lv.status);
await sleep(5000);
