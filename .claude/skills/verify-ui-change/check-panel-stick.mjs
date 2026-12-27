#!/usr/bin/env node
/**
 * A desk's chat stays in the window however far the floor is scrolled
 * (costmo, 0.20.0: a desk pressed below the fold opened its chat off the top
 * of the window), on a throwaway server with seed-meeting.mjs's floor and
 * host, and a tenth desk, `typist`, holding seed-form.mjs's question form.
 *
 *   run-check-panel-stick.sh <dir>       # the whole fixture; see there
 *
 * At 1280x700 and 1440x900, without a meeting on the floor and with one: a
 * desk below the fold is pressed where a person sees it, and the panel is
 * read there, at the floor's end and in its middle. Its top is under the
 * floor's head, its bottom in the window, and its box and Send (or the
 * form's own Submit) are what the pointer would press. Under 900px, in a
 * popout and in a meeting's window nothing sticks. About fifty seconds.
 */
import { open, attach } from './drive.mjs';

const base = process.argv[2] ?? 'http://localhost:8970';
const shots = process.argv[3] ?? '/tmp';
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

const R = 'svg.room[data-channel="lab"]';
const page = await open({ base, view: 'floor', floor: 'lab' });
await page.resize(1280, 700);
await page.waitFor(`document.querySelectorAll('${R} .desk').length === 10`, { timeout: 15000 });
const wheel = async (d) => { await page.cmd('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 200, y: 450, deltaX: 0, deltaY: d }); await sleep(350); };

/** Press a desk on a part of it nothing else covers, as a person does: its own hit area, in the window. */
async function pressDesk(agent) {
  const p = JSON.parse(await page.evalJs(`(() => {
    const h = document.querySelector('${R} .desk[data-agent="${agent}"] .deskHit'); const r = h.getBoundingClientRect();
    for (let y = r.top + 4; y < r.bottom; y += 6) for (let x = r.left + 4; x < r.right; x += 6) if (document.elementFromPoint(x, y) === h) return JSON.stringify({ x, y });
    return 'null'; })()`));
  if (!p) throw new Error(`no part of ${agent}'s desk is in the window to press`);
  await page.press(p);
  await page.waitFor(`document.getElementById('floor-panel')?.dataset.agent === '${agent}'`, { timeout: 8000 });
  await sleep(500);
}
/** The panel against the window and the head, and whether each control is what a pointer would press at its middle. */
const read = async (controls) => JSON.parse(await page.evalJs(`(() => {
  const p = document.getElementById('floor-panel'); const r = p.getBoundingClientRect();
  const head = document.querySelector('#floor > .panel-head').getBoundingClientRect();
  const hit = (s) => { const e = p.querySelector(s); if (!e) return 'none'; const b = e.getBoundingClientRect(); const at = document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2); return at === e || e.contains(at); };
  return JSON.stringify({ y: Math.round(scrollY), top: Math.round(r.top), bottom: Math.round(r.bottom), head: Math.round(head.bottom), win: innerHeight, hit: ${JSON.stringify(controls)}.map(hit) });
})()`));
function inWindow(where, g) {
  ok(g.top >= g.head && g.bottom <= g.win, `${where}: the panel is between the floor's head and the window's end`, JSON.stringify(g));
  ok(g.hit.every((h) => h === true), '  and what it is answered with can be pressed', JSON.stringify(g.hit));
}

const CHAT = ['#p-text', '[data-act="send"]'];
const FORM = ['.p-ask .btn.primary', ...CHAT];
async function round(name) {
  for (const [w, h] of [[1280, 700], [1440, 900]]) {
    await page.resize(w, h);
    await sleep(300);
    for (const [agent, controls, what] of [['jo', CHAT, 'a chat'], ['typist', FORM, 'a question form']]) {
      console.log(`\n${name}, ${w}x${h}, ${what}`);
      await wheel(5000);
      await pressDesk(agent);
      const g = await read(controls);
      ok(g.y > 100, 'the page is scrolled', JSON.stringify(g));
      inWindow('where it was pressed', g);
      await page.shot(`${shots}/${name.replace(/\W+/g, '-')}-${w}-${agent}.png`, null, { scale: 1 });
      await wheel(5000);
      inWindow('at the floor\'s end', await read(controls));
      await wheel(-Math.round(g.y / 2));
      inWindow('in its middle', await read(controls));
    }
  }
}

// A conversation long enough to fill the panel to its limit.
await fetch(`${base}/api/host/events`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-orchestratinator-key': 'k' },
  body: JSON.stringify({ host_id: 'h1', events: Array.from({ length: 30 }, (_, i) => ({ type: 'turn', channel: 'lab', agent: 'jo', session_id: 'sess-jo', role: 'assistant', text: `line ${i} of a long conversation`, at: new Date().toISOString(), uuid: `long${i}` })) }) });
await round('no meeting');

// So short a window that the panel's usual 74% of it would end below it.
console.log('\nno meeting, 1280x420, a chat');
await page.resize(1280, 420);
await wheel(-5000);
await wheel(400);
await page.click(`${R} .desk[data-agent="jo"] .deskHit`);
await page.waitFor(`document.getElementById('floor-panel')?.dataset.agent === 'jo'`);
await sleep(400);
inWindow('scrolled', await read(CHAT));

await page.resize(1280, 700);
await wheel(-5000);
await page.click(`${R} [data-act="select-room"]`);
await page.waitFor(`!!document.querySelector('${R}.selecting')`);
for (const a of ['bo', 'cy', 'dee', 'fay']) { await page.click(`${R} .desk[data-agent="${a}"] .deskHit`); await sleep(100); }
await page.waitFor(`document.querySelector('${R} [data-act="sel-meeting"]')?.getAttribute('aria-disabled') === 'false'`);
await page.press(`${R} [data-act="sel-meeting"]`);
const room = await attach((u) => /[?&]meeting=/.test(u));
await page.waitFor(`/^\\d+$/.test(document.querySelector('${R} .meetBox')?.dataset.meeting ?? '')`, { timeout: 12000 });
await page.front();
await round('a meeting on the floor');

console.log('\nwhere nothing sticks');
const place = (p) => p.evalJs(`getComputedStyle(document.getElementById('floor-panel')).position`);
ok(await place(room) === 'static', 'a meeting\'s window');
await page.resize(860, 700);
await sleep(300);
ok(await place(page) === 'static', 'under 900px');
const pop = await open({ base: `${base}/?popout=1&channel=lab&agent=jo`, ready: `!!document.getElementById('p-text')` });
ok(await place(pop) === 'static', 'a popout');

console.log(`\n${fails ? 'FAIL' : 'PASS'} · ${fails ? `${fails} of ${total} red` : `${total} of ${total}`}`);
process.exit(fails ? 1 : 0);
