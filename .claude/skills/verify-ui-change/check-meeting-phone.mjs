#!/usr/bin/env node
/**
 * A meeting made on a phone, seen from the desktop (task 377; costmo,
 * 2026-11-30, by dialog: "(b)"). A phone makes a meeting with `hold: true`
 * and no room window (contract board.mobile.meetings). His ruling: such a
 * meeting never opens a room window on the computer by itself; it stands as
 * an "In a meeting" box on the floor and opens on a click. And a window
 * opened on it that way is the desktop looking in: closing it leaves the
 * meeting on, because the phone is still driving it. End meeting ends it.
 *
 *   run-check-meeting-phone.sh <dir>       # the whole fixture; see there
 *
 * The floor here is the desktop app's (its user-agent token), with popups
 * allowed, because that is the one page that opens a held meeting's room
 * with no click (check-meeting-held's last rows): the strictest place to
 * see that this one stays shut. The meeting is made by a plain POST, as the
 * phone's arrives; the page code is not what changed (the board's payload
 * is), so every row reads what the page does with that payload.
 */
import { open, attach, targets } from './drive.mjs';

const base = process.argv[2] ?? 'http://localhost:8967';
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
const openWindows = async () => (await targets()).filter(isMeeting);
const post = (path, body) => fetch(`${base}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then((r) => r.json());
const floorNow = async () => (await fetch(`${base}/api/floor`)).json();
const listed = async (id) => (await floorNow()).meetings.find((m) => m.id === id) ?? null;
const record = async (id) => (await (await fetch(`${base}/api/floor/meetings`)).json()).rows.find((r) => r.id === id) ?? null;
const until = async (fn, ms = 8000) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(150)) { const v = await fn(); if (v) return v; } return null; };
const waited = (page, expr, msg, opts = {}) => page.waitFor(expr, { timeout: 8000, ...opts }).then(() => { ok(true, msg); return true; }, (e) => { ok(false, msg, e.message.split('\n')[0]); return false; });
const boxOn = (id) => `!!document.querySelector('svg.room[data-channel="lab"] .meetBox[data-meeting="${id}"]')`;

console.log('\na meeting made as a phone makes it');
const made = await post('/api/floor/meeting', { channel: 'lab', agents: ['bo', 'cy'], hold: true });
const id = made.room?.id;
ok(Number.isInteger(id), 'the board makes it, with no room window', JSON.stringify(made).slice(0, 200));
let f = await floorNow();
let m = f.meetings.find((x) => x.id === id);
ok(m?.standing === true && m.shown === false, 'the board lists it as standing, with no window showing it', JSON.stringify(m));
ok(!(f.meetings_held ?? []).some((x) => x.id === id) && m?.held === false, 'and not as held: held is what the app\'s floor opens by itself', JSON.stringify({ held: m?.held, held_other: m?.held_other, meetings_held: f.meetings_held }));

console.log('\nthe desktop app\'s floor, loading with it');
const UA = `Object.defineProperty(navigator, 'userAgent', { value: navigator.userAgent + ' Electron/45.2.3 OrchestratinatorDesktop/0.17.0', configurable: true })`;
const floor = await open({ base, view: 'floor', floor: 'lab' });
await floor.beforeLoad(UA);
await floor.goto(`${base}/?floor=lab`);
await floor.resize(1280, 1500);
await floor.waitFor(`document.querySelectorAll('svg.room[data-channel="lab"] .desk').length === 9`, { timeout: 10000 });
ok(await floor.evalJs(`/OrchestratinatorDesktop/.test(navigator.userAgent)`), 'the fixture: this floor is the app\'s');
await waited(floor, boxOn(id), 'its box stands on the floor');
// Well past HELD_OPEN_AFTER_MS (1.5 s) and two polls: the app's floor has
// had every chance to open it.
await sleep(6000);
ok((await openWindows()).length === 0, 'and no room window opened by itself', JSON.stringify(await openWindows()));
ok(await floor.evalJs(boxOn(id)), 'the box still stands');
await floor.click('svg.room[data-channel="lab"] .desk[data-agent="bo"] .deskHit');
await waited(floor, `!!document.querySelector('#floor-panel [data-act="open-held"]')`, 'Bo\'s panel offers "Open the meeting room"');
ok(/still on, with no window open for it/.test(await floor.evalJs(`document.querySelector('#floor-panel .p-out-why')?.textContent ?? ''`)), 'and says the meeting is on with no window open for it');

console.log('\n"In a meeting", pressed, opens the room');
await floor.press(`svg.room .meetBox[data-meeting="${id}"] .meetLabel`);
const room = await attach((u) => isMeeting(u) && u.includes(`meeting=${id}`), { timeout: 8000 });
await waited(room, `document.querySelectorAll('.m-part').length === 2`, 'the room opens on a click, with both desks');
ok(!!await until(async () => (await listed(id))?.shown === true), 'and the board says a window shows it');
await sleep(2500);
ok(await floor.evalJs(boxOn(id)), 'the box stood throughout');

console.log('\nclosing that window leaves the meeting on (the phone is still driving it)');
await room.evalJs('window.close(), 1').catch(() => {});
// Sampled from the close on: the box must not leave the floor and come
// back (it did, for about two seconds, before takeGone knew a standing
// meeting's window closing is not its end).
const samples = [];
const sampling = (async () => { for (const end = Date.now() + 9000; Date.now() < end; await sleep(200)) samples.push(await floor.evalJs(boxOn(id))); })();
ok(!!await until(async () => !(await openWindows()).length), 'the room\'s window closed');
ok(!!await until(async () => (await listed(id))?.shown === false), 'the board says no window shows it again');
ok((await record(id))?.ended_at === null, 'and the meeting did not end', JSON.stringify((await record(id))?.ended_at));
ok(JSON.stringify((await listed(id))?.agents) === '["bo","cy"]', 'both desks are still in it');
await sampling;
ok(samples.length >= 20 && samples.every(Boolean), 'its box never left the floor in the nine seconds after the close', `${samples.filter((x) => !x).length} of ${samples.length} samples without it`);
ok((await openWindows()).length === 0, 'and the app\'s floor does not open it again by itself', JSON.stringify(await openWindows()));

console.log('\nEnd meeting on its box ends it');
await floor.press(`svg.room .meetBox[data-meeting="${id}"] .meetEnd`);
ok(!!await until(async () => !!(await record(id))?.ended_at), 'the board ends it, with no window to ask');
await waited(floor, `!(${boxOn(id)})`, 'and the box goes');
ok(!(await listed(id)), 'it is off the board\'s open meetings');

console.log(`\n${fails ? 'FAIL' : 'PASS'} · ${fails ? `${fails} of ${total} red` : `${total} ✓`}`);
process.exit(fails ? 1 : 0);
