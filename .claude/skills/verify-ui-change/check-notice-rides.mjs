#!/usr/bin/env node
/**
 * A room's notice in front of the person's message (OR-222), on a seeded
 * desk (seed-desk.mjs) whose host says `before`.
 *
 *   PORT=8937 CDP=9287 .claude/skills/verify-ui-change/run-check-notice-rides.sh "$PWD"
 *
 * The board no longer sends "You are now in a meeting room …" as a turn of
 * its own: it rides in front of the desk's next message, as `before` on the
 * chat work, and the host sends it as a block of its own. site-designer's
 * rule for the screen (board message 21996): the person sees only the words
 * they typed, and their pending row finds its recorded turn by those words,
 * the notice in front making no difference. A desk in a room has its chat
 * in the room's window, so the notice of entering is read there, and the
 * way back in the desk's own panel. Here the check is the host: it
 * takes the chat work and files it as a real host's reader does, each block
 * that is wholly one tag a context line, the rest the person's turn. So a
 * board that joined the notice to the words would be seen, as a real host
 * would show it. About 20 s.
 */
import { open } from './drive.mjs';

const base = process.argv[2] ?? 'http://localhost:8937';
const CH = process.argv[3] ?? 'lab';
const AG = process.argv[4] ?? 'bo';
const KEY = process.argv[5] ?? 'k';
const HOSTID = process.argv[6] ?? 'h1';
const SID = `sess-${AG}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let bad = 0;
const ok = (cond, label, seen) => { console.log(`  ${cond ? '✓' : '✗'} ${label}${!cond && seen !== undefined ? `  (saw ${JSON.stringify(seen)})` : ''}`); if (!cond) bad++; };
const stopped = (e) => { bad++; console.log(`  ✗ the check stopped on: ${String(e?.message ?? e).split('\n')[0]}`); console.log(`FAIL · ${bad} of the notice-rides checks`); process.exit(1); };
process.on('uncaughtException', stopped);
process.on('unhandledRejection', stopped);

const post = (path, body) => fetch(`${base}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then(async (r) => ({ status: r.status, body: await r.json().catch(() => ({})) }));
const hostEvents = (events) => fetch(`${base}/api/host/events`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-orchestratinator-key': KEY }, body: JSON.stringify({ host_id: HOSTID, events }) }).then((r) => r.json());
const work = () => fetch(`${base}/api/host/work?host_id=${HOSTID}&wait=0`, { headers: { 'x-orchestratinator-key': KEY } }).then((r) => r.json()).then((b) => b.work ?? []);
const deskNow = async () => (await (await fetch(`${base}/api/floor`)).json()).channels.find((c) => c.channel === CH)?.desks.find((d) => d.agent === AG);
const served = async () => ((await (await fetch(`${base}/api/floor/turns?channel=${CH}&agent=${AG}&limit=500`)).json()).rows ?? []);
// What a host's reader files for one chat work (readTranscript's block rule,
// host/claude.js): the notes and the words are blocks; a block that is
// wholly one tag is a context line labeled by it, anything else the person's.
let n = 0;
const filedAs = (payload) => [...(payload.before ?? []), payload.text].map((block) => {
  const tag = /^<([A-Za-z][\w-]*)>[\s\S]*<\/\1>$/.exec(String(block).trim())?.[1] ?? null;
  return { type: 'turn', channel: CH, agent: AG, session_id: SID, at: new Date().toISOString(), uuid: `rides-${++n}`, ...(tag ? { role: 'context', tool_name: tag } : { role: 'user' }), text: block };
});

await work();
const NOTE = /You are now in a meeting room|You have left the meeting room|<meeting-room>/;
const say = (page, text) => page.evalJs(`(() => { const ta = document.querySelector('#p-text'); ta.value = ${JSON.stringify(text)}; ta.dispatchEvent(new Event('input', { bubbles: true })); ta.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); })()`);
const pendings = (page) => page.evalJs(`[...document.querySelectorAll('.t-pending')].map((p) => ({ body: p.querySelector('.t-body')?.textContent ?? '', note: p.querySelector('.t-who')?.textContent ?? '' }))`);
const count = (page, k) => page.waitFor(`document.querySelectorAll('.t-pending').length === ${k}`, { timeout: 8000 }).catch(() => {});
const bodies = (page) => page.evalJs(`[...document.querySelectorAll('.t-body')].map((x) => x.textContent ?? '')`);
const text = (page) => page.evalJs(`document.body.innerText`);
const chatWork = async () => { for (const end = Date.now() + 6000; Date.now() < end;) { const w = (await work()).filter((x) => x.kind === 'chat'); if (w.length) return w; await sleep(200); } return []; };

console.log('\nin the room\'s window: the first message to the room carries the notice of entering');
const m = await open({ base: `${base}/?meeting=new&channel=${CH}&agents=${AG}` });
await m.resize(900, 900);
await m.waitFor(`!!document.querySelector('#p-text')`);
await sleep(2200);
await fetch(`${base}/api/floor`);
ok((await work()).filter((w) => w.kind === 'chat').length === 0, 'a desk put in a room is sent nothing for it: the notice takes no turn of its own');
const WORDS = 'Rideword: only these words are mine.';
await say(m, WORDS);
const w = await chatWork();
console.log('==', JSON.stringify(w.map((x) => ({ text: x.payload.text, before: (x.payload.before ?? []).map((t) => t.slice(0, 44)) }))));
ok(w.length === 1 && (w[0].payload.before ?? []).length === 1 && NOTE.test(w[0].payload.before[0]), 'the board hands the host the notice with the message', w.map((x) => x.payload));
ok(w[0]?.payload.text === WORDS, 'beside the words, which are the person\'s own', w[0]?.payload.text);
let b = await pendings(m);
console.log('== pending in the room before its turn', JSON.stringify(b));
await hostEvents(filedAs(w[0].payload));
await m.waitFor(`[...document.querySelectorAll('.t-body')].filter((x) => x.textContent === ${JSON.stringify(WORDS)}).length === 1 && !document.querySelector('.t-pending')`, { timeout: 8000 }).catch(() => {});
b = await pendings(m);
let drawn = await bodies(m);
ok(b.length === 0 && drawn.filter((t) => t === WORDS).length === 1, 'the message finds its recorded turn and is drawn once, as the words typed', { b, drawn: drawn.slice(-4) });
ok(!drawn.some((t) => NOTE.test(t)) && !NOTE.test(await text(m)), 'and the notice is nowhere in the room\'s window', drawn.filter((t) => NOTE.test(t)));
await sleep(1500);
ok(!/not recorded|not delivered/.test(await text(m)), 'nothing reads "not recorded — send again"');
let rows = await served();
ok(rows.filter((r) => r.role === 'user' && r.text === WORDS).length === 1 && !rows.some((r) => NOTE.test(r.text ?? '')), 'the rows a phone is served hold the words once and no notice', rows.filter((r) => NOTE.test(r.text ?? '')).map((r) => r.role));
ok(!NOTE.test(JSON.stringify(await deskNow())), 'nor does the desk on /api/floor');
const room = ((await (await fetch(`${base}/api/floor`)).json()).meetings ?? []).find((x) => (x.agents ?? x.participants ?? []).some((a) => (a.agent ?? a) === AG));
await post('/api/floor/meeting/end', { id: room?.id, final: true });
await m.close?.();

console.log('\nin the desk\'s own panel: the next message carries the way back');
const page = await open({ base, view: 'floor' });
await page.resize(1500, 1000);
await page.evalJs(`window.floorOpenDesk(${JSON.stringify(CH)}, ${JSON.stringify(AG)})`);
await page.waitFor(`document.querySelector('#floor-panel')?.dataset.agent === ${JSON.stringify(AG)} && !!document.querySelector('#p-text')`);
ok((await work()).filter((x) => x.kind === 'chat').length === 0, 'End meeting sends the desk nothing either');
const BACK = 'Second words, after the room.';
await say(page, BACK);
await count(page, 1);
b = await pendings(page);
ok(b.length === 1 && b[0].body === BACK, 'the fixture: the message is drawn as sent, waiting for its turn', b);
const w2 = await chatWork();
ok(w2.length === 1 && /back on the floor/.test(w2[0].payload.before?.[0] ?? '') && w2[0].payload.text === BACK, 'the board hands the host "you have left" with it, beside the words', w2.map((x) => x.payload));
await hostEvents(filedAs(w2[0].payload));
await count(page, 0);
b = await pendings(page);
ok(b.length === 0, 'the pending row finds its recorded turn, the notice in front making no difference', b);
drawn = await page.evalJs(`[...document.querySelectorAll('#p-turns .t-body')].map((x) => x.textContent ?? '')`);
ok(drawn.filter((t) => t === BACK).length === 1 && !drawn.some((t) => NOTE.test(t)) && !NOTE.test(await text(page)), 'the message is drawn once, as the words typed, and the notice is nowhere on the page: not in the chat, not on the desk', drawn.slice(-4));
await sleep(1500);
ok((await pendings(page)).length === 0 && !/not recorded/.test(await text(page)), 'and nothing reads "not recorded — send again"');
rows = await served();
ok(rows.filter((r) => r.role === 'user' && r.text === BACK).length === 1 && !rows.some((r) => NOTE.test(r.text ?? '')), 'the rows a phone is served hold the words once and no notice');

await page.close?.();
console.log(bad ? `FAIL · ${bad} of the notice-rides checks` : 'PASS · every notice-rides check');
process.exit(bad ? 1 : 0);
