#!/usr/bin/env node
/**
 * Take a desk opened from a floor keeps that floor when a folder is chosen
 * (costmo, 2026-11-16, 0.12.8). On a throwaway server with seed-desk.mjs's
 * desk on `lab` and answering-host.mjs, whose answers file binds one folder
 * on another floor (`elsewhere`, as `cy`).
 *
 *   run-check-take-floor.sh <dir>       # the whole fixture; see there
 *
 * Standing on a floor: the form opens on it, a folder bound elsewhere
 * leaves it there and the dialog becomes a move to it, and a floor picked
 * by hand survives the next folder. From all floors: a bound folder still
 * proposes its own floor. The rule itself is in test/floor.mjs
 * (takeListing); this is the dialog a person reads.
 *
 * And the Agent field (2026-12-07, item A): what was typed stays whatever
 * folder is chosen after it, an untyped field is the folder's (its agent,
 * or an id from its name), the field is never locked (a bound folder under
 * another agent is a move), and whatever is typed becomes an id on blur
 * (idFrom), "!!!" being the one error, said on the field. Mutants:
 * mutants-take-agent.page.json beside this file.
 *
 * And from all floors, a take onto a new floor lands on that floor (0.18.5):
 * `?floor=` names it and the desk's panel is open there. Its mutant is in
 * mutants-0-18-5-small.page.json.
 *
 * A folder is chosen with browseTo(), the function a row's click calls:
 * this host has a folder dialog of its own, so the page draws no rows to
 * click. That is the one step here a person does differently.
 */
import { open } from './drive.mjs';
import { faceFor, shirtForSeat } from '../../../src/palette.js';

const base = process.argv[2] ?? 'http://localhost:8947';
const shots = process.argv[3] ?? '/tmp';
const BOUND = '/repo/deep/nest/bound-here';

let fails = 0;
let total = 0;
const ok = (cond, msg, extra = '') => { total++; console.log(`  ${cond ? '✓' : '✗'} ${msg}${cond || !extra ? '' : `  (${extra})`}`); if (!cond) fails++; };
const stopped = (e) => { total++; fails++; console.log(`  ✗ the check stopped on: ${String(e?.message ?? e).split('\n')[0]}`); console.log(`\nFAIL · ${fails} of ${total} red`); process.exit(1); };
process.on('uncaughtException', stopped);
process.on('unhandledRejection', stopped);

const read = (page) => page.evalJs(`JSON.stringify({
  floor: document.querySelector('#desk-channel')?.value ?? null,
  floors: [...document.querySelectorAll('#desk-channel option')].map((o) => o.value),
  agent: document.querySelector('#desk-agent')?.value ?? null,
  locked: document.querySelector('#desk-agent')?.readOnly ?? null,
  button: document.querySelector('#dlg [data-do="desk-take"]')?.textContent ?? null,
  text: document.querySelector('#dlg')?.innerText ?? '',
})`).then(JSON.parse);
const takeFrom = async (floor) => {
  const page = await open({ base, view: 'floor', floor });
  await page.waitFor(`document.querySelectorAll('svg.room .desk').length >= 1`);
  await page.click('#take-desk');
  await page.waitFor(`!!document.querySelector('dialog[open] #desk-channel')`, { timeout: 10000 });
  // And for its host: until the host list has answered the form names no
  // host, and choosing a folder asks nobody. A person waits for the same
  // thing, the Choose folder button. The first cut chose at once and
  // passed or stopped by how long the step before it happened to take.
  await page.waitFor(`(() => { const b = document.querySelector('#dlg [data-do="desk-pick"]'); return !!b && !b.disabled; })()`, { timeout: 10000 });
  return page;
};
const choose = async (page, path, agent) => {
  await page.evalJs(`browseTo(${JSON.stringify(path)}), 1`);
  // The folder's own listing in hand, not the last one's: with a typed name
  // the agent is already what it will be, and the old path can hold the
  // new folder's name (/repo/deep in /repo/deep/nest/bound-here).
  await page.waitFor(`ui.deskForm?.listing?.path === ${JSON.stringify(path)} && !ui.deskForm.waiting`, { timeout: 10000 }).catch(() => {});
  // What the dialog holds when the folder never arrives is the finding, so it is said.
  await page.waitFor(`document.querySelector('#desk-agent')?.value === ${JSON.stringify(agent)} && /${path.split('/').at(-1)}/.test(document.querySelector('#dlg')?.innerText ?? '')`, { timeout: 10000 })
    .catch(async () => { const f = await read(page); throw new Error(`${path} was not listed in 10 s: agent "${f.agent}", floor "${f.floor}", dialog: ${f.text.replace(/\s+/g, ' ').slice(0, 300)}`); });
};

// A folder chosen and its listing in hand, whatever the agent field then
// holds: for the rows that read the field, so a wrong value is that row's red.
const chooseOnly = (page, path) => page.evalJs(`browseTo(${JSON.stringify(path)}), 1`)
  .then(() => page.waitFor(`ui.deskForm?.listing?.path === ${JSON.stringify(path)} && !ui.deskForm.waiting`, { timeout: 10000 }));

console.log('\nTake a desk, standing on a floor');
let page = await takeFrom('lab');
let f = await read(page);
ok(f.floor === 'lab' && f.button === 'Take desk', 'the form opens on the floor being looked at', JSON.stringify([f.floor, f.button]));
await choose(page, BOUND, 'cy');
f = await read(page);
ok(f.agent === 'cy' && /is cy on elsewhere/.test(f.text), 'the fixture: the folder chosen is bound as cy on another floor, and the dialog says so', f.text.match(/[^\n]* is cy on [^\n]*/)?.[0] ?? f.text.slice(0, 200));
ok(f.floor === 'lab', 'the floor is still the one being looked at: choosing a folder did not change it', f.floor);
ok(f.button === 'Move to lab' && /Move cy to lab/.test(f.text), 'so the dialog is a move to this floor, and says so before anything is pressed', f.button);
await page.shot(`${shots}/take-from-floor.png`, '#dlg', { scale: 1 });
// Neither this floor nor the bound folder's: the old rule put the folder's
// floor in the form, and a pick that happened to be that floor passed the
// row below on the old code (seen when this check was first run red).
const other = f.floors.find((v) => v && v !== 'lab' && v !== 'elsewhere');
ok(!!other, 'the fixture: the form offers a floor that is neither this one nor the folder\'s', JSON.stringify(f.floors));
await page.evalJs(`(() => { const s = document.querySelector('#desk-channel'); s.value = ${JSON.stringify(other)}; s.dispatchEvent(new Event('change', { bubbles: true })); return 1; })()`);
await page.waitFor(`document.querySelector('#desk-channel')?.value === ${JSON.stringify(other)}`);
await choose(page, '/repo/deep', 'deep');
f = await read(page);
ok(f.floor === other, 'a floor picked by hand in the dialog is kept when another folder is chosen after it', `${other} → ${f.floor}`);
await choose(page, BOUND, 'cy');
f = await read(page);
ok(f.floor === other, 'a bound one included', `${other} → ${f.floor}`);
await page.close();

// The Agent field (the design owner's spec and costmo's ruling,
// 2026-12-07): what was typed stays, an untyped field is the folder's, the
// field is never locked, and whatever is typed becomes an id on blur.
console.log('\nTake a desk, the Agent field');
const typeInto = async (page, sel, text) => {
  await page.evalJs(`(() => { const i = document.querySelector(${JSON.stringify(sel)}); i.focus(); i.select(); return 1; })()`);
  await page.type(text);
  await page.key('Tab');
};
page = await takeFrom('lab');
await choose(page, BOUND, 'cy');
f = await read(page);
ok(f.agent === 'cy' && f.locked === false, 'nothing typed, a bound folder fills in the agent it belongs to, and the field is not locked', JSON.stringify([f.agent, f.locked]));
await typeInto(page, '#desk-agent', 'Human Resources');
await page.waitFor(`document.querySelector('#desk-agent')?.value === 'human-resources'`, { timeout: 5000 }).catch(() => {});
f = await read(page);
ok(f.agent === 'human-resources', 'typed "Human Resources" and left, the field shows human-resources', f.agent);
ok(f.button === 'Move to lab as human-resources' && /Move cy to lab as human-resources/.test(f.text), 'a bound folder under another agent is a move, said by the title and the button', JSON.stringify([f.button, f.text.match(/Move cy[^\n]*/)?.[0]]));
await chooseOnly(page, '/repo/deep');
f = await read(page);
ok(f.agent === 'human-resources', 'a name typed before another folder is chosen stays: an unbound folder', f.agent);
await chooseOnly(page, BOUND);
f = await read(page);
ok(f.agent === 'human-resources', 'and a bound one', f.agent);
await page.shot(`${shots}/take-typed-name.png`, '#dlg', { scale: 1 });
await typeInto(page, '#desk-agent', '!!!');
await page.waitFor(`!!document.querySelector('#desk-agent-why')`, { timeout: 5000 }).catch(() => {});
const bad = await page.evalJs(`JSON.stringify({ v: document.querySelector('#desk-agent')?.value, why: document.querySelector('#desk-agent-why')?.textContent ?? null, go: document.querySelector('#dlg [data-do="desk-take"]')?.disabled })`).then(JSON.parse);
ok(bad.v === '!!!' && !!bad.why && bad.go === true, 'text that makes no id is said on the field, and Take stays disabled', JSON.stringify(bad));
await page.shot(`${shots}/take-bad-name.png`, '#dlg', { scale: 1 });
await page.close();
page = await takeFrom('lab');
await choose(page, '/repo/deep', 'deep');
ok((await read(page)).agent === 'deep', 'nothing typed, an unbound folder fills in an id made from its name');
await page.evalJs(`(() => { const s = document.querySelector('#desk-channel'); s.value = '__new__'; s.dispatchEvent(new Event('change', { bubbles: true })); return 1; })()`);
await page.waitFor(`!!document.querySelector('#desk-new-channel')`, { timeout: 5000 });
await typeInto(page, '#desk-new-channel', 'Research & Decisions');
await page.waitFor(`document.querySelector('#desk-new-channel')?.value === 'research-and-decisions'`, { timeout: 5000 }).catch(() => {});
ok((await page.evalJs(`document.querySelector('#desk-new-channel')?.value`)) === 'research-and-decisions', 'a new floor\'s name typed "Research & Decisions" and left shows research-and-decisions');
await page.close();

// A desk taken onto a new floor named in another script (QA's 0.17.13 I9:
// no page row took one). The page makes no id from "Отдел" or "Аналитик",
// sends the words, and follows the ids the board names: the page lands on
// that floor, where the desk wears the typed name.
console.log('\nTake a desk onto a new floor named in another script');
page = await takeFrom('lab');
await choose(page, '/repo/deep', 'deep');
await page.evalJs(`(() => { const s = document.querySelector('#desk-channel'); s.value = '__new__'; s.dispatchEvent(new Event('change', { bubbles: true })); return 1; })()`);
await page.waitFor(`!!document.querySelector('#desk-new-channel')`, { timeout: 5000 });
await typeInto(page, '#desk-new-channel', 'Отдел');
await typeInto(page, '#desk-agent', 'Аналитик');
// What the page opens once the host has seated it, read off the call itself.
await page.evalJs(`(() => { const o = window.floorOpenDesk; window.__opened = []; window.floorOpenDesk = (...a) => { window.__opened.push(a.slice(0, 2)); return o?.(...a); }; return 1; })()`);
await page.evalJs(`document.querySelector('#dlg [data-do="desk-take"]')?.click(), 1`);
await page.waitFor(`window.__opened.length > 0`, { timeout: 15000 }).catch(() => {});
const fl = await fetch(`${base}/api/floor`, { headers: { 'x-orchestratinator-key': 'k' } }).then((r) => r.json());
const made = fl.channels.find((c) => c.title === 'Отдел');
const deskThere = made?.desks.find((d) => d.persona === 'Аналитик');
ok(!!made && /^team(-\d+)?$/.test(made.channel) && !!deskThere && /^agent(-\d+)?$/.test(deskThere.agent), 'the board names the floor and the desk by their fallback ids, titled and named as typed', JSON.stringify([made?.channel, deskThere?.agent, deskThere?.persona]));
const opened = await page.evalJs('JSON.stringify(window.__opened)').then(JSON.parse);
ok(JSON.stringify(opened) === JSON.stringify([[made?.channel, deskThere?.agent]]), 'and the page opens that desk by the board\'s ids', JSON.stringify(opened));
await page.close();

console.log('\nTake a desk, from all floors');
page = await takeFrom('');
await choose(page, BOUND, 'cy');
f = await read(page);
ok(f.floor === 'elsewhere' && f.button === 'Bring onto the floor', 'with no floor being looked at, a bound folder still proposes its own, as it always did', JSON.stringify([f.floor, f.button]));
await page.shot(`${shots}/take-from-all.png`, '#dlg', { scale: 1 });
await page.close();

// From all floors, a take onto a floor named in the dialog lands on that
// floor (0.18.5; since 0.17.14 or before the page stayed on all floors:
// floorOpenDesk was called without `follow`, and a floor the payload did
// not have yet was dropped by render()).
console.log('\nTake a desk onto a new floor, from all floors');
page = await takeFrom('');
await choose(page, '/repo/deep', 'deep');
await page.evalJs(`(() => { const s = document.querySelector('#desk-channel'); s.value = '__new__'; s.dispatchEvent(new Event('change', { bubbles: true })); return 1; })()`);
await page.waitFor(`!!document.querySelector('#desk-new-channel')`, { timeout: 5000 });
await typeInto(page, '#desk-new-channel', 'Landing Floor');
await page.waitFor(`document.querySelector('#desk-new-channel')?.value === 'landing-floor'`, { timeout: 5000 }).catch(() => {});
await page.evalJs(`document.querySelector('#dlg [data-do="desk-take"]')?.click(), 1`);
await page.waitFor(`new URLSearchParams(location.search).get('floor') === 'landing-floor'`, { timeout: 15000 }).catch(() => {});
await page.waitFor(`document.getElementById('floor-panel')?.dataset?.channel === 'landing-floor'`, { timeout: 5000 }).catch(() => {});
const landed = await page.evalJs(`JSON.stringify({ floor: new URLSearchParams(location.search).get('floor'), stored: localStorage.getItem('orch.floor'), panel: (document.getElementById('floor-panel')?.dataset?.channel ?? '') + '/' + (document.getElementById('floor-panel')?.dataset?.agent ?? '') })`).then(JSON.parse);
ok(landed.floor === 'landing-floor' && landed.stored === 'landing-floor', 'the page lands on the new floor: ?floor= names it', JSON.stringify(landed));
ok(landed.panel === 'landing-floor/deep', 'and the taken desk\'s panel is open there', landed.panel);
// Its first desk, so it comes with a face (0.20.0, costmo 2026-12-26): the
// wizard's avatar, hair and skin, on the shirt of its seat. The dialog, the
// route and the drawing in one. Read inside the wait: a poll redraws the room.
const drawn = `(() => {
  const g = document.querySelector('.desk[data-channel="landing-floor"][data-agent="newcomer"] .person');
  if (!g) return false;
  window.__face = { hair: g.querySelectorAll('.hair').length, back: g.firstElementChild.nextElementSibling.classList.contains('hair'), colours: ['--shirt', '--hair', '--skin'].map((k) => g.style.getPropertyValue(k)) };
  return true;
})()`;
await page.close();
page = await takeFrom('landing-floor');
await chooseOnly(page, '/repo/deep/nest');
await typeInto(page, '#desk-agent', 'newcomer');
await page.evalJs(`document.querySelector('#dlg [data-do="desk-take"]')?.click(), 1`);
await page.waitFor(drawn, { timeout: 15000 }).catch(() => {});
const face = JSON.parse(await page.evalJs(`JSON.stringify(window.__face ?? null)`));
const want = faceFor(1);
ok(face?.hair === 2 && face.back === true, 'an agent\'s first desk, taken in the dialog, is drawn with an avatar: the second seat\'s, long hair before and behind', JSON.stringify(face));
ok(JSON.stringify(face?.colours) === JSON.stringify([shirtForSeat(1), want.hair, want.skin]), 'in the wizard\'s hair and skin tone for that seat, and the seat\'s own shirt', JSON.stringify([face?.colours, want]));
await page.shot(`${shots}/take-first-face.png`, 'svg.room', { scale: 2 });
await page.close();

console.log(fails ? `\nFAIL · ${fails} of ${total} red` : `\nPASS · ${total} of ${total}`);
process.exit(fails ? 1 : 0);
