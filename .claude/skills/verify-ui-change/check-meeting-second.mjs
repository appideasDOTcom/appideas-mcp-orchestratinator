#!/usr/bin/env node
/**
 * A second session made from a phone, seen in a desktop room window (tasks
 * 385 and 387; contract board.mobile.meetings, "not measured" until this).
 * The phone puts an agent who is already in one meeting into another with
 * `second: true`, and the board makes the second session and settles it. A
 * room window open on that meeting made none of it: it follows the board's
 * record (meetingFollowRecord). What must hold: the window takes the new
 * session in as a participant and does not write it out of the record
 * while its computer is still starting it; and one that never starts
 * leaves the window when the board takes it out.
 *
 *   run-check-meeting-second.sh <dir>     # the whole fixture; see there
 *
 * seed-sessions.mjs is the floor and the host (it seats a second desk
 * 500 ms after it is asked, or refuses the ones `seatFail` names). The
 * phone is plain POSTs, as its requests reach the board.
 */
import { writeFileSync } from 'node:fs';
import { open, attach, targets } from './drive.mjs';

const base = process.argv[2] ?? 'http://localhost:8968';
const ctlPath = process.argv[6];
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

const isMeeting = (u) => u.includes('meeting=');
const post = (path, body) => fetch(`${base}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then(async (r) => ({ status: r.status, ...(await r.json()) }));
const floorNow = async () => (await fetch(`${base}/api/floor`)).json();
const listed = async (id) => (await floorNow()).meetings.find((m) => m.id === id) ?? null;
const turnsOf = async (id) => (await fetch(`${base}/api/floor/meeting/turns?id=${id}`)).json();
const record = async (id) => (await (await fetch(`${base}/api/floor/meetings`)).json()).rows.find((r) => r.id === id) ?? null;
const until = async (fn, ms = 10000) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(150)) { const v = await fn(); if (v) return v; } return null; };
const waited = (page, expr, msg, opts = {}) => page.waitFor(expr, { timeout: 10000, ...opts }).then(() => { ok(true, msg); return true; }, (e) => { ok(false, msg, e.message.split('\n')[0]); return false; });
const boxOn = (id) => `!!document.querySelector('svg.room[data-channel="lab"] .meetBox[data-meeting="${id}"]')`;
const partsOf = (page) => page.evalJs(`JSON.stringify([...document.querySelectorAll('.m-part')].map((n) => n.dataset.forAgent))`).then(JSON.parse);
const notesOf = (page) => page.evalJs(`JSON.stringify([...document.querySelectorAll('.m-note')].map((n) => n.textContent.trim()))`).then(JSON.parse);

const floor = await open({ base, view: 'floor', floor: 'lab' });
await floor.resize(1280, 1500);
await floor.waitFor(`document.querySelectorAll('svg.room[data-channel="lab"] .desk').length === 3`, { timeout: 10000 });

console.log('\ntwo meetings made on a phone, and a room window opened on one');
const A = (await post('/api/floor/meeting', { channel: 'lab', agents: ['qa', 'dev'], hold: true })).room;
const C = (await post('/api/floor/meeting', { channel: 'lab', agents: ['ops'], hold: true })).room;
ok(Number.isInteger(A?.id) && Number.isInteger(C?.id), 'the fixture: qa and dev in one meeting, ops in another');
await waited(floor, `${boxOn(A.id)} && ${boxOn(C.id)}`, 'both stand as boxes on the floor');
await floor.press(`svg.room .meetBox[data-meeting="${A.id}"] .meetLabel`);
const room = await attach((u) => isMeeting(u) && u.includes(`meeting=${A.id}`), { timeout: 10000 });
await waited(room, `document.querySelectorAll('.m-part').length === 2`, 'a click opens the first one\'s room, with its two desks');

console.log('\nthe phone adds ops, who is in the other meeting, with second: true');
let r = await post('/api/floor/meeting/participants', { id: A.id, add: ['ops'], second: true });
const two = r.second?.[0]?.agent;
ok(r.status === 200 && r.second?.[0]?.of === 'ops' && !!two, 'the board makes a second session of ops for this meeting', JSON.stringify(r.second ?? r));
const early = await post('/api/floor/meeting/send', { id: A.id, text: 'said from the phone while it started', to: [two] });
ok(early.send?.results?.[0]?.ok === true, 'and takes a message for it from the phone at once', JSON.stringify(early.send?.results));
ok(!!await until(async () => (await listed(A.id))?.members?.find((x) => x.agent === two)?.starting === false), 'its computer starts it');
await waited(room, `[...document.querySelectorAll('.m-part')].some((n) => n.dataset.forAgent === '${two}')`, 'the open room window takes it in as a participant, unasked', { timeout: 15000 });
ok(JSON.stringify((await partsOf(room)).sort()) === JSON.stringify(['dev', 'qa', two].sort()), 'beside the two it had', JSON.stringify(await partsOf(room)));
await sleep(6000);
const rec = (await record(A.id))?.participants?.find((p) => p.agent === two);
ok(!!rec && !rec.absent, 'and six seconds on the record still has it, present: the window did not write it out', JSON.stringify(rec));
ok((await listed(C.id))?.agents?.join() === 'ops' && (await listed(A.id))?.agents?.includes(two), 'ops itself is still in its own meeting, and its second session in this one');
ok(!!await until(async () => (await turnsOf(A.id)).rows?.find((t) => t.agent === two && /heard: said from the phone while it started/.test(t.text))), 'what the phone said while it started reached it, and it answered');
await waited(room, `[...document.querySelectorAll('.turns .t, .m-turns .t, .t')].some((n) => /said from the phone while it started/.test(n.textContent))`, 'and the room window shows that message', { timeout: 10000 });
ok((await notesOf(room)).some((x) => /^Ops was added to the room from another window or a phone\.$/.test(x)), 'with a note saying it was added from elsewhere, by its agent\'s name', JSON.stringify(await notesOf(room)));

console.log('\none that never starts, with the window open');
r = await post('/api/floor/meeting/participants', { id: A.id, remove: [two] });
ok(!!await until(async () => !(await partsOf(room)).includes(two), 15000), 'taken out from the phone, it leaves the window');
ok(!!await until(async () => !(await floorNow()).channels.find((c) => c.channel === 'lab').desks.find((d) => d.agent === two)?.hosted?.live, 60000), 'and its session closes (the board leaves a new one alone for its first 30 s)');
writeFileSync(ctlPath, JSON.stringify({ seatFail: ['ops-2', 'ops-3', 'ops-4'] }));
await sleep(600);
r = await post('/api/floor/meeting/participants', { id: A.id, add: ['ops'], second: true });
const bad = r.second?.[0]?.agent;
ok(r.status === 200 && !!bad, 'the phone adds ops again; this time its computer will refuse the second session', JSON.stringify(r.second ?? r));
const note = await until(async () => (await turnsOf(A.id)).notes?.find((n) => n.agent === bad && n.code === 'second_not_started'), 15000);
ok(!!note && /the fixture said to refuse/.test(note.text), 'the board takes it back out, with a note saying why', JSON.stringify(note));
ok(!(await listed(A.id))?.agents?.includes(bad), 'it is out of the meeting');
await sleep(5000);
ok(JSON.stringify((await partsOf(room)).sort()) === JSON.stringify(['dev', 'qa']), 'and the window is back to its two desks', JSON.stringify(await partsOf(room)));
ok(JSON.stringify((await record(A.id))?.participants?.map((p) => [p.agent, !!p.absent]).sort()) === JSON.stringify([['dev', false], ['qa', false]]), 'with the record as it was before: nobody marked absent, nobody dropped', JSON.stringify((await record(A.id))?.participants?.map((p) => [p.agent, !!p.absent])));
const last = (await notesOf(room)).at(-1) ?? '';
ok(/^A second session of Ops did not start, so it is not in this room: .*the fixture said to refuse/.test(last), 'and its last note says a second session of Ops did not start, and why, in the computer\'s words', last);
ok(!(await notesOf(room)).some((x) => /ops-\d/.test(x.replace(/refuse ops-\d/, ''))), 'never by an id the person has not seen', JSON.stringify(await notesOf(room)));
writeFileSync(ctlPath, '{}');

console.log('\nEnd, from the phone');
await post('/api/floor/meeting/end', { id: A.id, final: true });
await post('/api/floor/meeting/end', { id: C.id, final: true });
await waited(floor, `!(${boxOn(A.id)}) && !(${boxOn(C.id)})`, 'both boxes go from the floor', { timeout: 15000 });
ok(!!await until(async () => !(await targets()).some(isMeeting) || /ended/i.test(await room.evalJs('document.body.textContent').catch(() => 'ended')), 15000), 'and the room window closes or says the meeting has ended');

console.log(`\n${fails ? 'FAIL' : 'PASS'} · ${fails ? `${fails} of ${total} red` : `${total} ✓`}`);
process.exit(fails ? 1 : 0);
