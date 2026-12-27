#!/usr/bin/env node
/**
 * The floor stays where it was scrolled to while things happen on it
 * (costmo, 0.20.0: "the screen jumps back to the top. It is nearly
 * impossible to interact with agents that are below the fold in a busy
 * room"), on a throwaway server with seed-meeting.mjs's floor and host.
 *
 *   run-check-scroll.sh <dir>       # the whole fixture; see there
 *
 * The rooms are rebuilt on every turn, message and state change, and the
 * control that had the keyboard focus is focused again. That focus scrolled
 * the page to the control. So each case presses something a person presses,
 * scrolls down with the wheel, makes one thing happen, waits until the rooms
 * were really rebuilt, and reads scrollY. The focus must also still be on the
 * control, which is why the page focuses it at all (the next Space).
 *
 * Then the page's other focuses that come on the board's word and not on a
 * press: a Send answered late, a message handed back, the Needs you window's
 * rows, an id being edited on the board view, and Settings' buildings. Each
 * threw the page back too. About a minute.
 */
import { createRequire } from 'node:module';
import { open, attach } from './drive.mjs';

const base = process.argv[2] ?? 'http://localhost:8969';
const dbPath = process.argv[3];
const shots = process.argv[4] ?? '/tmp';
await import('../../../src/node-floor.js').catch((e) => { if (e?.code !== 'ERR_MODULE_NOT_FOUND') throw e; });
const db = new (createRequire(new URL('../../../package.json', import.meta.url))('better-sqlite3'))(dbPath);
db.pragma('busy_timeout = 4000');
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

let n = 0;
const happen = {
  'a turn': () => fetch(`${base}/api/host/events`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-orchestratinator-key': 'k' },
    body: JSON.stringify({ host_id: 'h1', events: [{ type: 'turn', channel: 'lab', agent: 'bo', session_id: 'sess-bo', role: 'assistant', text: `turn ${++n}`, at: new Date().toISOString(), uuid: `scroll${n}` }] }) }),
  'a message': () => db.prepare(`INSERT INTO messages (channel, from_agent, to_agent, body) VALUES ('lab', 'cy', 'jo', ?)`).run(JSON.stringify(`mail ${++n}`)),
  'a state change': () => db.prepare(`UPDATE hosted_desks SET state = CASE state WHEN 'idle' THEN 'working' ELSE 'idle' END, updated_at = datetime('now') WHERE channel = 'lab' AND agent = 'hal'`).run(),
};

const R = 'svg.room[data-channel="lab"]';
const page = await open({ base, view: 'floor', floor: 'lab' });
await page.resize(1280, 700);
await page.waitFor(`document.querySelectorAll('${R} .desk').length === 9`, { timeout: 10000 });
await page.evalJs(`(() => { window.__drawn = 0; new MutationObserver(() => window.__drawn++).observe(document.getElementById('floor-rooms'), { childList: true }); return true; })()`);
const wheel = async (d) => { await page.cmd('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 300, y: 400, deltaX: 0, deltaY: d }); await sleep(400); };
const at = async () => JSON.parse(await page.evalJs(`JSON.stringify({ y: Math.round(scrollY), fk: document.activeElement?.dataset?.fk ?? null, drawn: window.__drawn })`));

/** Scrolled to the end with the focus on `fk`, each thing happens and the page is read after the redraw it made. */
async function stays(name, fk, things = Object.keys(happen)) {
  await wheel(5000);
  const start = await at();
  ok(start.y > 200 && start.fk === fk, `${name}: scrolled down, the focus where it was pressed`, JSON.stringify(start));
  for (const what of things) {
    const before = await at();
    await happen[what]();
    await page.waitFor(`window.__drawn > ${before.drawn}`, { timeout: 8000 });
    await sleep(250);
    const after = await at();
    ok(after.y === before.y, `${what} leaves the page where it was`, `${before.y} → ${after.y}`);
    ok(after.fk === fk, '  and the focus on its control', `${fk} → ${after.fk}`);
    if (after.y !== before.y) await page.evalJs(`scrollTo(0, ${before.y})`);
  }
}

console.log('\nnothing pressed');
await stays('nothing', null);

console.log('\nSelect desks pressed at the top');
await wheel(-5000);
await page.press(`${R} [data-act="select-room"]`);
await page.waitFor(`!!document.querySelector('${R}.selecting')`);
await stays('Select desks', 'lab|select-room');

console.log('\na desk checked at the top');
await wheel(-5000);
await page.press(`${R} [data-fk="lab|sel|bo"]`);
await stays('a checkbox', 'lab|sel|bo');

console.log('\na meeting on the floor, its label pressed');
await wheel(-5000);
for (const a of ['cy', 'dee', 'fay']) { await page.click(`${R} .desk[data-agent="${a}"] .deskHit`); await sleep(100); }
await page.waitFor(`document.querySelector('${R} [data-act="sel-meeting"]')?.getAttribute('aria-disabled') === 'false'`);
await page.press(`${R} [data-act="sel-meeting"]`);
await page.waitFor(`/^\\d+$/.test(document.querySelector('${R} .meetBox')?.dataset.meeting ?? '')`, { timeout: 12000 });
await sleep(800);
const box = await page.evalJs(`document.querySelector('${R} .meetBox').dataset.meeting`);
await page.press(`${R} [data-act="meet-raise"]`);
await page.front();
await sleep(500);
await stays('the meeting\'s label', `lab|meet-raise|${box}`);
await page.shot(`${shots}/meeting-scrolled.png`, null, { scale: 1 });

// The presses that leave nothing of the room focused: a floor's tab, the
// head's two windows, a nameplate's card and a chat's Send.
await page.waitFor(`!document.querySelector('${R}.selecting')`);
/** Press a desk on a part of it nothing covers. */
async function pressDesk(agent) {
  const p = JSON.parse(await page.evalJs(`(() => { const h = document.querySelector('${R} .desk[data-agent="${agent}"] .deskHit'); const r = h.getBoundingClientRect();
    for (let y = r.top + 4; y < r.bottom; y += 6) for (let x = r.left + 4; x < r.right; x += 6) if (document.elementFromPoint(x, y) === h) return JSON.stringify({ x, y });
    return 'null'; })()`));
  await page.press(p);
  await page.waitFor(`document.getElementById('floor-panel')?.dataset.agent === '${agent}'`, { timeout: 8000 });
  await sleep(400);
}
const say = async (text) => { await page.press('#p-text'); await page.type(text); await page.press('#floor-panel [data-act="send"]'); };
const PRESSES = [
  ['a floor\'s tab', () => page.press('#floor-pick a.chip[data-floor="lab"]')],
  ['Needs you', () => page.press('#needs-btn')],
  ['Meetings', () => page.press('#meetings')],
  ['a nameplate\'s card', () => page.press(`${R} .desk[data-agent="gus"] .faceHit`)],
  ['a chat\'s Send', async () => { await wheel(5000); await pressDesk('gus'); await say('hello'); }],
];
for (const [name, press] of PRESSES) {
  console.log(`\n${name} pressed`);
  await wheel(-5000);
  await press();
  await sleep(600);
  await page.front();
  await stays(name, null, ['a turn']);
}

/** Read every 60 ms from `make` until `until` is true and a little after: did this page move? */
async function still(p, msg, make, until, moved = 'scrollY') {
  const y0 = await p.evalJs(`Math.round(${moved})`);
  await make();
  await p.waitFor(until, { timeout: 9000 });
  await sleep(300);
  const y1 = await p.evalJs(`Math.round(${moved})`);
  ok(y1 === y0, msg, `${y0} → ${y1}`);
}
const COUNT = `(() => { window.__focused = 0; for (const P of [HTMLElement.prototype, SVGElement.prototype]) { const real = P.focus; P.focus = function (...a) { real.apply(this, a); window.__focused++; }; } return true; })()`;

// Under 900px the chat is under the rooms, so the page can be scrolled away
// from it, with the panel sticking beside the rooms or not.
console.log('\na chat\'s Send answered late, the page scrolled on since');
await page.resize(860, 700);
await page.evalJs(COUNT);
await page.evalJs(`document.getElementById('floor-panel').scrollIntoView({ block: 'end' })`);
await sleep(300);
await page.evalJs(`(() => { const real = window.fetch; window.fetch = async (u, o) => { if (/api\\/floor\\/chat$/.test(String(u))) await new Promise((r) => { window.__let = r; }); return real(u, o); }; window.__real = real; return true; })()`);
await say('a slow one');
await page.waitFor('!!window.__let');
await page.evalJs('window.__focused = 0; document.activeElement.blur(); scrollTo(0, 0)');
await still(page, 'the box takes the focus back and the page stays at the top', () => page.evalJs('window.fetch = window.__real; window.__let(); true'), 'window.__focused > 0');
ok(await page.evalJs(`document.activeElement.id === 'p-text'`), '  and the focus is in the box');

console.log('\na message handed back to the box');
await page.evalJs(`document.getElementById('floor-panel').scrollIntoView({ block: 'end' })`);
await sleep(1500);
await say('words to hand back');
await page.waitFor(`!document.querySelector('#floor-panel [data-act="send"]').disabled && document.getElementById('p-text').value === ''`, { timeout: 8000 });
await page.evalJs('window.__focused = 0; document.activeElement.blur(); scrollTo(0, 0)');
await still(page, 'the words are back and the page stays at the top', () => fetch(`${base}/api/host/events`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-orchestratinator-key': 'k' },
  body: JSON.stringify({ host_id: 'h1', events: [{ type: 'error', channel: 'lab', agent: 'gus', code: 'busy', message: 'the window was busy' }] }) }), `/words to hand back/.test(document.getElementById('p-text').value)`);

console.log('\nthe Needs you window, a row pressed, then scrolled');
for (const a of ['bo', 'cy', 'dee', 'fay', 'hal', 'ivy']) db.prepare(`INSERT INTO messages (channel, from_agent, to_agent, body) VALUES ('lab', 'gus', ?, ?)`).run(a, JSON.stringify('for the list'));
const list = await attach((u) => /[?&]needs=1/.test(u));
await list.evalJs(`localStorage.setItem('orch.needsGrouping', 'none'); location.reload(); true`);
await list.resize(420, 200);
await sleep(600);
await list.waitFor(`document.documentElement.scrollHeight > innerHeight + 250`, { timeout: 9000 });
await list.evalJs(COUNT);
await list.evalJs(`document.querySelector('#listwin [data-lw="nudge"], #listwin [data-lw="open"]').focus({ preventScroll: true }); scrollTo(0, 9999); window.__focused = 0; true`);
await still(list, 'a redraw leaves the list where it was', () => happen['a message'](), 'window.__focused > 0');

console.log('\nan id being edited on the board view');
await page.evalJs(`localStorage.setItem('orch.view', 'board'); true`);
await page.goto(base);
await page.resize(1280, 420);
await page.front();
await page.waitFor(`!!document.querySelector('.idbox[data-key="a|lab|bo"] .pencil')`, { timeout: 9000 });
await page.evalJs(COUNT);
await page.click('.idbox[data-key="a|lab|bo"] .pencil');
await page.waitFor(`document.activeElement?.classList.contains('id-edit')`);
await page.evalJs('window.__focused = 0; scrollTo(0, 9999)');
await still(page, 'a redraw leaves the board where it was', () => happen['a message'](), 'window.__focused > 0');

console.log('\nSettings, a building\'s control pressed, then scrolled');
const set = await open({ base: `${base}/?settings=1`, ready: `!!document.querySelector('#set-buildings [data-set]')` });
await set.resize(700, 420);
await set.evalJs(COUNT);
await sleep(500);
await set.evalJs(`document.querySelector('#set-buildings [data-set]').focus({ preventScroll: true }); scrollTo(0, 9999); window.__focused = 0; true`);
await still(set, 'its own poll leaves the page where it was', async () => {}, 'window.__focused > 1');

console.log(`\n${fails ? 'FAIL' : 'PASS'} · ${fails ? `${fails} of ${total} red` : `${total} of ${total}`}`);
process.exit(fails ? 1 : 0);
