#!/usr/bin/env node
/**
 * A meeting room's typed message to a desk whose own Claude Code is asking
 * (issue #74; 0.17.3's fix, held by test:floor's messagePlan rows alone
 * until 0.17.4). On a throwaway server with seed-meeting.mjs's floor and
 * host, in a room of Bo, Cy and Dee:
 *   - Bo's Claude Code is asking (a host's ask, as the host's `ask` event
 *     makes it): a typed message goes to Bo too, Bo's line reads held, and
 *     it reaches Bo once, after the answer;
 *   - the room's Nudge all still waits for Bo's answer (the bell's word is
 *     the board's, not his): Bo is not nudged while it asks;
 *   - Dee's prompt was raised by a hook (no host_ask), which nothing holds
 *     a message behind: a typed message is still refused for Dee, in the
 *     board's words, and nothing is queued for Dee.
 *
 *   run-check-room-asking.sh <dir>       # the whole fixture; see there
 *
 * Mutants: mutants-room-asking.page.json (run-page-mutants.mjs). 3 of 4 red
 * beside a green control (2026-12-03, load ~100); the one that holds a
 * hook's prompt in messagePlan survives by design: the page then posts the
 * message and the chat route refuses it (askingWhy) in the same words.
 *
 * And on the floor (0.18.5): Bo, just spoken to while its prompt stands,
 * does not say "Thinking…" in its bubble; once the prompt is gone it does.
 * Its mutant is in mutants-0-18-5-small.page.json.
 *
 * Every assertion reads the page or what the host was handed (work.jsonl),
 * never the room's own idea of what it sent.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { open, attach } from './drive.mjs';

const base = process.argv[2] ?? 'http://localhost:9031';
const shots = process.argv[3] ?? '/tmp';
const WORK = process.argv[4];
const CTL = process.argv[5];
const KEY = 'k';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let fails = 0;
let total = 0;
const ok = (cond, msg, extra = '') => {
  total++;
  console.log(`  ${cond ? '✓' : '✗'} ${msg}${cond || !extra ? '' : `  (${extra})`}`);
  if (!cond) fails++;
};
const stopped = (e) => { total++; fails++; console.log(`  ✗ the check stopped on: ${String(e?.message ?? e).split('\n')[0]}`); console.log(`\nFAIL · ${fails} of ${total} red`); process.exit(1); };
process.on('uncaughtException', stopped);
process.on('unhandledRejection', stopped);
const work = () => readFileSync(WORK, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
const workSince = (n) => work().slice(n);
const chatsSince = (n) => workSince(n).filter((x) => x.kind === 'chat' && !/^<meeting-room>/.test(x.payload?.text ?? ''));
const ctl = (v) => writeFileSync(CTL, JSON.stringify(v));
const post = (path, body, headers = {}) => fetch(`${base}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) }).then((r) => r.json());
const hostEvents = (events) => post('/api/host/events', { host_id: 'h1', events }, { 'x-orchestratinator-key': KEY });
const deskNow = async (agent) => ((await (await fetch(`${base}/api/floor`)).json()).channels.find((c) => c.channel === 'lab')?.desks ?? []).find((d) => d.agent === agent) ?? null;
const until = async (fn, ms = 8000) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(150)) { const v = await fn(); if (v) return v; } return null; };
const isMeeting = (u) => u.includes('meeting=');
const say = async (page, words) => {
  await page.evalJs(`(() => { const t = document.querySelector('#p-text'); t.value = ${JSON.stringify(words)}; t.dispatchEvent(new Event('input', { bubbles: true })); return 1; })()`);
  await page.click('#floor-panel [data-act="send"]');
};
// A message's per-desk lines, by its words (the last one with those words).
const linesOf = (page, words) => page.evalJs(`JSON.stringify((() => {
  const all = [...document.querySelectorAll('#p-turns .m-msg')].filter((x) => x.querySelector('.t-body')?.textContent === ${JSON.stringify(words)});
  const n = all.at(-1);
  return n ? [...n.querySelectorAll('.m-deliv')].map((d) => d.textContent.trim()) : null;
})())`).then(JSON.parse);
const lineFor = async (page, words, who) => ((await linesOf(page, words)) ?? []).find((l) => l.startsWith(`${who} `)) ?? null;
const ask = (rid) => ({ type: 'ask', channel: 'lab', agent: 'bo', session_id: 'sess-bo', request_id: rid, kind: 'permission', tool: 'Write',
  tool_input: { file_path: 'notes.md' }, summary: 'Write: notes.md', options: [{ n: 1, text: 'Yes' }, { n: 3, text: 'No' }] });

console.log('\nthe fixture: Bo\'s own Claude Code asks, and a hook raised Dee\'s prompt');
await hostEvents([ask('ha-1')]);
await fetch(`${base}/api/ingest`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-orchestratinator-key': KEY },
  body: JSON.stringify({ channel: 'lab', agent: 'dee', session_id: 'sess-dee', hook_event_name: 'PermissionRequest', cwd: '/repo/dee', tool_name: 'Bash', tool_input: { command: 'rm -rf build' } }) });
const bo0 = await until(async () => { const d = await deskNow('bo'); return d?.permission?.host_ask && d.nudge?.code === 'asking' ? d : null; });
ok(!!bo0, 'the fixture: the board reads Bo as asking, a host\'s ask', JSON.stringify((await deskNow('bo'))?.nudge));
const dee0 = await until(async () => { const d = await deskNow('dee'); return d?.nudge?.code === 'asking' && !d.permission?.host_ask ? d : null; });
ok(!!dee0, 'the fixture: the board reads Dee as asking, a hook\'s prompt', JSON.stringify((await deskNow('dee'))?.permission));

const made = await post('/api/floor/meeting', { channel: 'lab', agents: ['bo', 'cy', 'dee'], hold: true });
const id = made.room?.id;
ok(Number.isInteger(id), 'the fixture: a meeting of Bo, Cy and Dee', JSON.stringify(made).slice(0, 160));
const floor = await open({ base, view: 'floor', floor: 'lab' });
await floor.resize(1400, 1000);
await floor.waitFor(`!!document.querySelector('svg.room[data-channel="lab"] .meetBox[data-meeting="${id}"]')`, { timeout: 10000 });
await floor.press(`svg.room .meetBox[data-meeting="${id}"] .meetLabel`);
const m = await attach((u) => isMeeting(u) && u.includes(`meeting=${id}`), { timeout: 8000 });
await m.resize?.(1200, 900);
await m.waitFor(`document.querySelectorAll('.m-part').length === 3`, { timeout: 10000 });
await m.waitFor(`!!document.querySelector('.m-alert[data-for-agent="bo"] .p-alert')`, { timeout: 10000 }).catch(() => {});
ok(await m.evalJs(`!!document.querySelector('.m-alert[data-for-agent="bo"] .p-alert')`), 'the fixture: Bo\'s prompt stands in the room');

console.log('\na typed message: held for Bo, refused for Dee, delivered to Cy');
ctl({ asking: ['bo'] });
let w0 = work().length;
const WORDS = 'room words while Bo is asking';
await say(m, WORDS);
const held = await until(async () => { const l = await lineFor(m, WORDS, 'Bo'); return l && /held — it reaches the desk once you answer/.test(l) ? l : null; }, 10000);
ok(!!held, 'Bo\'s line reads held: it reaches the desk once the prompt is answered', JSON.stringify(await linesOf(m, WORDS)));
ok(!/not sent/.test((await lineFor(m, WORDS, 'Bo')) ?? ''), 'not refused with the asking words', await lineFor(m, WORDS, 'Bo'));
const deeLine = await until(async () => { const l = await lineFor(m, WORDS, 'Dee'); return l && /not sent/.test(l) ? l : null; }, 6000);
ok(!!deeLine, 'Dee\'s line: not sent, in the board\'s words (a hook\'s prompt holds nothing)', JSON.stringify(await linesOf(m, WORDS)));
await until(async () => /delivered/.test((await lineFor(m, WORDS, 'Cy')) ?? ''), 10000);
ok(/delivered/.test((await lineFor(m, WORDS, 'Cy')) ?? ''), 'Cy\'s: delivered', await lineFor(m, WORDS, 'Cy'));
let sent = chatsSince(w0);
ok(JSON.stringify(sent.map((x) => x.agent).sort()) === '["bo","cy"]' && sent.every((x) => x.payload.text === WORDS), 'the host was handed the words for Bo and Cy, and nothing for Dee', JSON.stringify(sent.map((x) => [x.agent, x.payload.text])));
await m.shot(`${shots}/room-asking-held.png`, null, { scale: 1 }).catch(() => {});

// OR-226: the board kept one note a desk, so a second message held behind
// the same ask took the first one's note away, and the room followed the
// newest note for every message. Each message is followed by its own note
// (meetingFollow, by the send's own words). The host saying the first one
// again (taken, once the ask is answered) is how the row sees which note a
// line reads: the first's line changes, the second's does not.
console.log('\na second message while Bo still asks (OR-226)');
const WORDS2 = 'another thing for the room';
await say(m, WORDS2);
const held2 = await until(async () => /held — it reaches the desk once you answer/.test((await lineFor(m, WORDS2, 'Bo')) ?? ''), 10000);
ok(!!held2 && /held — it reaches the desk once you answer/.test((await lineFor(m, WORDS, 'Bo')) ?? ''), 'both messages read held on Bo\'s line, each under its own words',
  JSON.stringify([await lineFor(m, WORDS, 'Bo'), await lineFor(m, WORDS2, 'Bo')]));
await hostEvents([{ type: 'delivery', channel: 'lab', agent: 'bo', state: 'queued', held: true, text: WORDS }]);
const own = await until(async () => /queued — the window took it/.test((await lineFor(m, WORDS, 'Bo')) ?? ''), 6000);
ok(!!own && /held — it reaches the desk once you answer/.test((await lineFor(m, WORDS2, 'Bo')) ?? ''), 'the first one\'s note said again by its host changes the first one\'s line, with the second\'s note the desk\'s newest',
  JSON.stringify([await lineFor(m, WORDS, 'Bo'), await lineFor(m, WORDS2, 'Bo')]));

console.log('\nanswered: the held message reaches Bo, once');
await m.click('.m-alert[data-for-agent="bo"] [data-act="decide"][data-choice="allow"]');
const perm = await until(async () => workSince(w0).find((x) => x.kind === 'permission' && x.agent === 'bo'), 6000);
ok(!!perm, 'the fixture: the answer went to Bo\'s host', JSON.stringify(workSince(w0).map((x) => [x.kind, x.agent])));
ctl({});
const done = await until(async () => /delivered/.test((await lineFor(m, WORDS, 'Bo')) ?? ''), 10000);
ok(!!done, 'Bo\'s line then reads delivered', await lineFor(m, WORDS, 'Bo'));
ok(!!await until(async () => /delivered/.test((await lineFor(m, WORDS2, 'Bo')) ?? ''), 10000), 'and the second message\'s too', await lineFor(m, WORDS2, 'Bo'));
await sleep(1500);
const boChats = chatsSince(w0).filter((x) => x.agent === 'bo' && x.payload.text === WORDS).length;
ok(boChats === 1, 'and the words reached Bo\'s host once', String(boChats));
const drawn = await m.evalJs(`[...document.querySelectorAll('#p-turns .m-msg')].filter((x) => x.querySelector('.t-body')?.textContent === ${JSON.stringify(WORDS)}).length`);
ok(drawn === 1, 'drawn once in the room', String(drawn));

console.log('\nthe room\'s Nudge all waits for Bo\'s answer');
await hostEvents([ask('ha-2')]);
ok(!!await until(async () => (await deskNow('bo'))?.nudge?.code === 'asking'), 'the fixture: Bo asks again');
await m.waitFor(`!!document.querySelector('.m-alert[data-for-agent="bo"] .p-alert')`, { timeout: 8000 }).catch(() => {});
w0 = work().length;
await m.click('[data-act="m-nudge-all"]');
await sleep(2500);
const nudged = chatsSince(w0).filter((x) => x.payload.text === 'nudge').map((x) => x.agent);
ok(!nudged.includes('bo'), 'nothing is typed into Bo while it asks', JSON.stringify(nudged));
ok(nudged.includes('cy'), 'and Cy, with mail waiting, is nudged', JSON.stringify(nudged));
const boNudge = await lineFor(m, 'nudge', 'Bo');
ok(!boNudge || !/delivered|held/.test(boNudge), 'Bo\'s line on the nudge is not delivered or held', String(boNudge));

// 0.18.5: a desk just spoken to says "Thinking…" in its bubble, except
// while it asks the operator something: then it quotes its last words.
console.log('\nthe floor: Bo\'s thought bubble while it asks');
await hostEvents([{ type: 'turn', channel: 'lab', agent: 'bo', session_id: 'sess-bo', role: 'user', text: 'over to you, Bo', at: new Date().toISOString(), uuid: 'bubble-1' }]);
const spoken = await until(async () => { const d = await deskNow('bo'); return d?.heard && d.permission ? d : null; });
ok(!!spoken, 'the fixture: Bo has just been spoken to, and its prompt still stands', JSON.stringify({ heard: (await deskNow('bo'))?.heard, permission: !!(await deskNow('bo'))?.permission }));
const BO_DESK = 'svg.room[data-channel="lab"] .desk[data-agent="bo"]';
const bubble = () => floor.evalJs(`[...document.querySelectorAll('${BO_DESK} .bubbleText')].map((t) => t.textContent).join(' ')`);
await floor.front?.();
await floor.waitFor(`!!document.querySelector('${BO_DESK}.needs-you')`, { timeout: 8000 }).catch(() => {});
await sleep(2500);
const asking = await bubble();
ok(await floor.evalJs(`!!document.querySelector('${BO_DESK}.needs-you')`), 'the fixture: Bo\'s desk on the floor wears the red "!"');
ok(!/Thinking…/.test(asking), 'Bo\'s bubble does not say Thinking… while its prompt waits on the operator', asking);
await hostEvents([{ ...ask('ha-2'), gone: true }]);
await floor.waitFor(`/Thinking…/.test([...document.querySelectorAll('${BO_DESK} .bubbleText')].map((t) => t.textContent).join(' '))`, { timeout: 8000 }).catch(() => {});
const answered = await bubble();
ok(/Thinking…/.test(answered), 'and once the prompt is gone, it says Thinking… again (the message is still unanswered)', answered);

console.log(`\n${fails ? 'FAIL' : 'PASS'} · ${fails ? `${fails} of ${total} red` : `${total} ✓`}`);
process.exit(fails ? 1 : 0);
