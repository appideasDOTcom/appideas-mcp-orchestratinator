#!/usr/bin/env node
/**
 * A meeting on a shared floor (0.16.3; costmo, 2026-11-29), on the page,
 * with an owner and a guest each in a browser of their own: two relay-hop
 * stand-ins on two origins, so neither side shares the other's Web Locks,
 * BroadcastChannel or SharedWorker, as two apps on two computers do not.
 *
 *   run-check-meeting-shared.sh <dir>       # the whole fixture; see there
 *
 * His three rulings, each a row here:
 * - the other side's floor draws the meeting's box with the same desks, and
 *   a click on it opens a room window there on the same meeting, nothing
 *   unasked;
 * - closing one side's window is that side leaving; the meeting goes on;
 * - End meeting, from either side, ends it for both.
 * And "either side should be able to add and remove agents": a Remove in
 * one window and an Add in the other reach both windows and both floors.
 * Both directions: a meeting the owner starts, then one the guest starts.
 * Last, a desk out in a popout on the owner's side while the guest's window
 * is open on the room: the owner's window does not mark it absent (`others`
 * on /open; 0.16.3's QA Info 2).
 */
import { open, attach, targets } from './drive.mjs';

const [ownerBase, guestBase, direct, shots] = process.argv.slice(2);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
let total = 0;
const ok = (cond, msg, extra = '') => { total++; console.log(`  ${cond ? '✓' : '✗'} ${msg}${cond || !extra ? '' : `  (${extra})`}`); if (!cond) fails++; };
const stopped = (e) => { total++; fails++; console.log(`  ✗ the check stopped on: ${String(e?.message ?? e).split('\n')[0]}`); console.log(`\nFAIL · ${fails} of ${total} red`); process.exit(1); };
process.on('uncaughtException', stopped);
process.on('unhandledRejection', stopped);
const until = (page, expr, what, timeout = 10000) => page.waitFor(expr, { timeout })
  .catch(async () => { throw new Error(`${what} — not in ${timeout / 1000} s; body: ${String(await page.evalJs(`document.body.innerText.slice(0, 300)`)).replace(/\s+/g, ' ')}`); });
const soon = (page, expr, timeout = 10000) => page.waitFor(expr, { timeout }).then(() => true, () => false);
const parts = (page) => page.evalJs(`JSON.stringify([...document.querySelectorAll('.m-part')].map((n) => n.dataset.forAgent))`).then(JSON.parse);
const hostOf = (base) => new URL(base).host;
const isRoom = (base) => (u) => u.includes(hostOf(base)) && /[?&]meeting=\d+/.test(u);
// Who a floor boxes, per meeting: { id: [agents] }, read off the desks drawn inside each box.
const boxes = (page) => page.evalJs(`JSON.stringify((() => {
  const out = {};
  for (const g of document.querySelectorAll('svg.room[data-channel="beta"] .meetBox')) {
    const r = g.querySelector('.meetFrame').getBoundingClientRect();
    const inside = [...document.querySelectorAll('svg.room[data-channel="beta"] .desk[data-agent]')].filter((d) => {
      const b = d.getBoundingClientRect(); const cx = b.left + b.width / 2; const cy = b.top + b.height / 2;
      return cx > r.left && cx < r.right && cy > r.top && cy < r.bottom;
    }).map((d) => d.dataset.agent).sort();
    out[g.dataset.meeting] = inside;
  }
  return out;
})())`).then(JSON.parse);
// In front first, every time: each side's pages open over the other's, and
// Chrome 159.0.8154.107 never answers a mouse press on a page behind another
// (red twice at the 0.19.4 gate; the build before it answered).
const press = async (page, ...a) => { await page.front(); return page.press(...a); };
const startMeeting = async (page) => {
  await page.click('svg.room[data-channel="beta"] [data-act="select-room"]');
  await until(page, `!!document.querySelector('svg.room.selecting')`, 'select desks is on');
  for (const a of ['fay', 'gwen']) { await page.click(`svg.room.selecting .desk[data-agent="${a}"] .deskHit`); await sleep(200); }
  await press(page, 'svg.room.selecting [data-act="sel-meeting"]');
};
const meetingsOnBoard = () => fetch(`${direct}/api/floor`).then((r) => r.json()).then((j) => j.meetings ?? []);

// The owner's page shows one building at a time, and beta is in Shared.
const shared = (await fetch(`${direct}/api/buildings`).then((r) => r.json())).buildings.find((b) => b.name === 'Shared')?.id;
const O = await open({ base: `${ownerBase}/?building=${shared}&floor=beta`, view: 'floor', floor: 'beta' });
const G = await open({ base: `${guestBase}/?floor=beta`, view: 'floor', floor: 'beta' });
for (const p of [O, G]) { await p.resize(1500, 1000); await until(p, `!!document.querySelector('svg.room[data-channel="beta"] .desk[data-agent="gwen"]')`, 'beta is drawn with gwen'); }

console.log('\nthe owner starts a meeting: the guest\'s floor boxes it');
await startMeeting(O);
const oRoom = await attach(isRoom(ownerBase));
// Every touch the owner's window sends from here on: each must name the
// window, or past MEETING_LIVE_SECONDS the board counts it gone and the
// other side's close ends the meeting (read at "that side leaves").
await oRoom.evalJs(`(() => { window.__touches = []; const f = window.fetch; window.fetch = (u, o) => { if (String(u).includes('meeting/touch')) window.__touches.push(JSON.parse(o?.body ?? '{}')); return f(u, o); }; return 1; })()`);
await oRoom.resize(760, 980);
await until(oRoom, `document.querySelectorAll('.m-part').length === 2`, 'the owner\'s room has both desks', 12000);
const id1 = Number(new URLSearchParams(await oRoom.evalJs('location.search')).get('meeting'));
ok(JSON.stringify(await parts(oRoom)) === '["fay","gwen"]', 'the owner\'s room window holds Fay and Gwen', JSON.stringify(await parts(oRoom)));
const gBoxed = await soon(G, `!!document.querySelector('svg.room[data-channel="beta"] .meetBox[data-meeting="${id1}"]')`, 12000);
ok(gBoxed && JSON.stringify((await boxes(G))[id1]) === '["fay","gwen"]', 'the guest\'s floor draws the meeting\'s box, with the same two desks in it, with no window of its own', JSON.stringify(await boxes(G)));
ok(JSON.stringify((await boxes(O))[id1]) === '["fay","gwen"]', 'and the owner\'s floor draws the same box', JSON.stringify(await boxes(O)));
ok((await targets()).filter(isRoom(guestBase)).length === 0, 'no room window was opened on the guest\'s side unasked');
await G.shot(`${shots}/shared-guest-floor-boxed.png`, null, { scale: 1 });
await G.click('svg.room[data-channel="beta"] .desk[data-agent="fay"] .deskHit');
await until(G, `document.getElementById('floor-panel')?.dataset.agent === 'fay'`, 'Fay\'s panel opens on the guest\'s floor');
const why = await G.evalJs(`document.querySelector('#floor-panel .p-out-why')?.textContent ?? ''`);
ok(/open in another window/.test(why) && await G.evalJs(`!!document.querySelector('#floor-panel [data-act="open-held"]') && !document.querySelector('#floor-panel #p-text')`),
  'Fay\'s panel there says the meeting is open in another window, offers Open the meeting room, and no message box', why);

console.log('\nthe guest opens the room from the box: two windows on one meeting');
await press(G, `svg.room .meetBox[data-meeting="${id1}"] .meetLabel`);
const gRoom = await attach(isRoom(guestBase));
await gRoom.resize(760, 980);
await until(gRoom, `document.querySelectorAll('.m-part').length === 2`, 'the guest\'s room has both desks', 12000);
ok(Number(new URLSearchParams(await gRoom.evalJs('location.search')).get('meeting')) === id1 && JSON.stringify(await parts(gRoom)) === '["fay","gwen"]',
  'a click on "In a meeting" opens a room window on the guest\'s side, on the same meeting, with the same desks');
await sleep(2500);
ok(Object.keys(await boxes(G)).length === 1 && Object.keys(await boxes(O)).length === 1, 'each floor still draws one box for it', `${JSON.stringify(await boxes(O))} · ${JSON.stringify(await boxes(G))}`);
ok(await oRoom.evalJs(`document.querySelectorAll('.m-part').length === 2 && !/has ended/.test(document.body.innerText)`), 'and the owner\'s window carries on beside it');

console.log('\na Remove in one window, an Add in the other');
await oRoom.click('.m-part[data-for-agent="gwen"] [data-act="m-remove"]');
const gFollowed = await soon(gRoom, `document.querySelectorAll('.m-part').length === 1 && !!document.querySelector('.m-part[data-for-agent="fay"]')`, 10000);
ok(gFollowed, 'the owner takes Gwen out: the guest\'s window drops Gwen too', JSON.stringify(await parts(gRoom)));
ok(/Gwen was taken out of the room from another window or a phone/.test(await gRoom.evalJs(`document.querySelector('#p-turns').innerText`)), 'and says why, in its transcript');
ok(await soon(G, `(() => { const b = document.querySelector('svg.room[data-channel="beta"] .meetBox[data-meeting="${id1}"]'); return !!b; })()`) && JSON.stringify((await boxes(G))[id1]) === '["fay"]',
  'the guest\'s floor boxes Fay alone now', JSON.stringify(await boxes(G)));
await until(gRoom, `[...document.querySelectorAll('.m-add option')].some((o) => o.value === 'gwen')`, 'the guest\'s Add offers Gwen');
// What the window sends for its Add: its own change, never its whole list,
// which would undo whatever the other window did since it last read the
// record. The race itself is too narrow to stage; the request is not.
await gRoom.evalJs(`(() => { window.__saves = []; const f = window.fetch; window.fetch = (u, o) => { if (String(u).includes('meeting/participants')) window.__saves.push(JSON.parse(o?.body ?? '{}')); return f(u, o); }; return 1; })()`);
await gRoom.evalJs(`(() => { const s = document.querySelector('.m-add'); s.value = 'gwen'; s.dispatchEvent(new Event('change', { bubbles: true })); return 1; })()`);
const oFollowed = await soon(oRoom, `!!document.querySelector('.m-part[data-for-agent="gwen"]')`, 10000);
ok(oFollowed && JSON.stringify(await parts(oRoom)) === '["fay","gwen"]', 'the guest adds Gwen back: the owner\'s window has Gwen again', JSON.stringify(await parts(oRoom)));
ok(/Gwen was added to the room from another window or a phone/.test(await oRoom.evalJs(`document.querySelector('#p-turns').innerText`)), 'and says so');
const saves = JSON.parse(await gRoom.evalJs(`JSON.stringify(window.__saves)`));
ok(saves.length >= 1 && saves.every((b) => !('agents' in b) && Array.isArray(b.add) && Array.isArray(b.remove) && typeof b.window === 'string') && saves.some((b) => b.add.includes('gwen')),
  'the guest\'s window saved its Add as its own change (add: gwen), named itself, and sent no whole list', JSON.stringify(saves));
ok(await soon(O, `true`) && JSON.stringify((await boxes(O))[id1]) === '["fay","gwen"]', 'the owner\'s floor boxes both again', JSON.stringify(await boxes(O)));
ok(JSON.stringify((await meetingsOnBoard()).find((x) => x.id === id1)?.agents) === '["fay","gwen"]', 'and the board\'s record is the same two');
await oRoom.shot(`${shots}/shared-owner-room.png`, null, { scale: 1 });
await gRoom.shot(`${shots}/shared-guest-room.png`, null, { scale: 1 });

console.log('\nthe guest closes its window: that side leaves');
// The window touches every 30 s; this waits for one if the walk was quicker.
await soon(oRoom, `window.__touches.length > 0`, 35000);
const touches = JSON.parse(await oRoom.evalJs(`JSON.stringify(window.__touches)`));
ok(touches.length > 0 && touches.every((b) => b.id === id1 && typeof b.window === 'string' && b.window.length > 0), 'the owner\'s window names itself on every touch, which is what keeps it counted as open', JSON.stringify(touches));
await gRoom.close();
await sleep(4000);
ok(await oRoom.evalJs(`document.querySelectorAll('.m-part').length === 2 && !/has ended/.test(document.body.innerText)`), 'the owner\'s window carries on, with both desks');
ok(!!(await meetingsOnBoard()).find((x) => x.id === id1), 'the meeting is still open on the board');
// A desk this browser's window let go of is not kept for its meeting for
// LEFT_HERE_MS (6 s), so a poll from before the board heard the close cannot
// box an ended meeting; after that the guest's floor boxes it from the board.
await soon(G, `!!document.querySelector('svg.room[data-channel="beta"] .meetBox[data-meeting="${id1}"]')`, 12000);
ok(JSON.stringify((await boxes(G))[id1]) === '["fay","gwen"]', 'and the guest\'s floor boxes it again, from the board', JSON.stringify(await boxes(G)));

console.log('\nEnd meeting from the guest\'s floor ends it for both');
await press(G, `svg.room .meetBox[data-meeting="${id1}"] [data-act="meet-end"]`);
const ended = await soon(oRoom, `/This meeting has ended/.test(document.body.innerText)`, 12000);
ok(ended, 'the owner\'s window says the meeting has ended', String(await oRoom.evalJs(`document.body.innerText.slice(0, 200)`)).replace(/\s+/g, ' '));
ok(await soon(O, `!document.querySelector('svg.room[data-channel="beta"] .meetBox')`, 10000), 'the owner\'s floor drops the box');
ok(await soon(G, `!document.querySelector('svg.room[data-channel="beta"] .meetBox')`, 10000), 'and so does the guest\'s');
ok(!(await meetingsOnBoard()).find((x) => x.id === id1), 'and the board has it ended');
await oRoom.shot(`${shots}/shared-owner-ended.png`, null, { scale: 1 });
await oRoom.close();

console.log('\nthe guest starts a meeting: the owner\'s floor boxes it, and the owner ends it');
await sleep(1500);
await startMeeting(G);
const gRoom2 = await attach(isRoom(guestBase));
await until(gRoom2, `document.querySelectorAll('.m-part').length === 2`, 'the guest\'s room has both desks', 12000);
const id2 = Number(new URLSearchParams(await gRoom2.evalJs('location.search')).get('meeting'));
const oBoxed = await soon(O, `!!document.querySelector('svg.room[data-channel="beta"] .meetBox[data-meeting="${id2}"]')`, 12000);
ok(oBoxed && JSON.stringify((await boxes(O))[id2]) === '["fay","gwen"]', 'a meeting the guest starts is boxed on the owner\'s floor, with both desks', JSON.stringify(await boxes(O)));
await press(O, `svg.room .meetBox[data-meeting="${id2}"] [data-act="meet-end"]`);
ok(await soon(gRoom2, `/This meeting has ended/.test(document.body.innerText)`, 12000), 'End meeting on the owner\'s floor: the guest\'s window says it has ended');
ok(await soon(G, `!document.querySelector('svg.room[data-channel="beta"] .meetBox')`, 10000) && await soon(O, `!document.querySelector('svg.room[data-channel="beta"] .meetBox')`, 10000),
  'and both floors drop the box');
await gRoom2.close();

// 0.16.3's QA Info 2: a desk the owner's browser cannot take, because it is
// out in a popout of its own there, while the guest's window is open on the
// room. The owner's /open reads `others: 1`, so the owner's window says it
// once and does not mark it absent; marked absent, its save would take Gwen
// out of the record and the guest's window would follow and drop her.
console.log('\nGwen out in a popout on the owner\'s side: the owner opens the guest\'s meeting');
await sleep(1500);
await O.click('svg.room[data-channel="beta"] .desk[data-agent="gwen"] .deskHit');
await until(O, `document.getElementById('floor-panel')?.dataset.agent === 'gwen' && !!document.querySelector('#floor-panel [data-act="detach"]')`, 'Gwen\'s panel opens on the owner\'s floor, with its detach button');
await press(O, '#floor-panel [data-act="detach"]');
const oPop = await attach((u) => u.includes(hostOf(ownerBase)) && u.includes('popout=1') && u.includes('agent=gwen'));
await until(oPop, `document.querySelector('#floor-panel')?.dataset.agent === 'gwen'`, 'Gwen\'s popout opens on the owner\'s side');
await startMeeting(G);
const gRoom3 = await attach(isRoom(guestBase));
await until(gRoom3, `document.querySelectorAll('.m-part').length === 2`, 'the guest\'s room has both desks', 12000);
const id3 = Number(new URLSearchParams(await gRoom3.evalJs('location.search')).get('meeting'));
await until(O, `!!document.querySelector('svg.room[data-channel="beta"] .meetBox[data-meeting="${id3}"] .meetLabel')`, 'the owner\'s floor boxes the guest\'s meeting', 12000);
await press(O, `svg.room .meetBox[data-meeting="${id3}"] .meetLabel`);
const oRoom3 = await attach(isRoom(ownerBase));
await until(oRoom3, `/is in a window already/.test(document.querySelector('#p-turns')?.innerText ?? '')`, 'the owner\'s room says Gwen is in a window already', 15000);
await sleep(4000);
const missed = String(await oRoom3.evalJs(`document.querySelector('#p-turns').innerText`));
ok(JSON.stringify(await parts(oRoom3)) === '["fay"]' && /Gwen is in a window already/.test(missed) && !/stays in this room for the next Resume/.test(missed),
  'the owner\'s window takes Fay, says Gwen is in a window already, and does not keep her as absent', `${JSON.stringify(await parts(oRoom3))} · ${missed.replace(/\s+/g, ' ').slice(0, 300)}`);
const rec3 = (await meetingsOnBoard()).find((x) => x.id === id3);
ok(JSON.stringify(rec3?.agents) === '["fay","gwen"]', 'the board\'s record still has Fay and Gwen in the room', JSON.stringify(rec3));
const gText3 = String(await gRoom3.evalJs(`document.querySelector('#p-turns').innerText`));
ok(JSON.stringify(await parts(gRoom3)) === '["fay","gwen"]' && !/Gwen was taken out of the room/.test(gText3),
  'and the guest\'s window still holds Gwen, with no line taking her out', `${JSON.stringify(await parts(gRoom3))} · ${gText3.replace(/\s+/g, ' ').slice(-300)}`);
ok(JSON.stringify((await boxes(G))[id3]) === '["fay","gwen"]', 'the guest\'s floor still boxes both', JSON.stringify(await boxes(G)));
await oRoom3.shot(`${shots}/shared-owner-room-gwen-popped.png`, null, { scale: 1 });
await press(G, `svg.room .meetBox[data-meeting="${id3}"] [data-act="meet-end"]`);
await soon(gRoom3, `/This meeting has ended/.test(document.body.innerText)`, 12000);
for (const p of [oRoom3, gRoom3, oPop]) await p.close().catch(() => {});

// Add offers an agent that is in another meeting only to its own operator
// (OR-231): the board makes a second session for nobody else. One meeting,
// a window on each side, and Fay in another with no window.
console.log('\nFay, the owner\'s, in another meeting: whose Add offers her');
await soon(O, `!document.querySelector('svg.room[data-channel="beta"] .meetBox')`, 12000);
const other = (await fetch(`${direct}/api/floor/meeting`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ channel: 'beta', agents: ['fay'], hold: true }) }).then((r) => r.json())).room;
const gRoom4 = await open({ base: `${guestBase}/?meeting=new&channel=beta&agents=gwen` });
await until(gRoom4, `document.querySelectorAll('.m-part').length === 1 && /[?&]meeting=\\d+$/.test(location.search)`, 'the guest\'s room has Gwen', 12000);
const id4 = Number(new URLSearchParams(await gRoom4.evalJs('location.search')).get('meeting'));
const oRoom4 = await open({ base: `${ownerBase}/?meeting=${id4}` });
await until(oRoom4, `document.querySelectorAll('.m-part').length === 1`, 'the owner\'s window on it has Gwen', 12000);
const adds = (p) => p.evalJs(`JSON.stringify([...document.querySelectorAll('.m-add option')].filter((o) => o.value).map((o) => o.textContent))`).then(JSON.parse);
ok(await soon(oRoom4, `[...document.querySelectorAll('.m-add option')].some((o) => o.value === 'fay' && / · /.test(o.textContent))`), 'the owner\'s window offers Fay, as a new session or with why not', JSON.stringify(await adds(oRoom4)));
await sleep(2500);
ok(!!other?.id && !(await adds(gRoom4)).some((t) => /fay/.test(t)), 'the guest\'s window does not', JSON.stringify(await adds(gRoom4)));
for (const m of [other?.id, id4]) await fetch(`${direct}/api/floor/meeting/end`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: m, final: true }) });
for (const p of [oRoom4, gRoom4]) await p.close().catch(() => {});

console.log(`\n${fails ? 'FAIL' : 'PASS'} · ${fails ? `${fails} of ${total} red` : `${total} of ${total}`}`);
process.exit(fails ? 1 : 0);
