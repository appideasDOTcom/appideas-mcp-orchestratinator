#!/usr/bin/env node
/**
 * The panel's "Open in… ▾" control (costmo, 0.18.6): one trigger where the
 * separate "Open in VS Code" / "Open in Claude" / "Open on the floor" links
 * stood, with the places open to the desk now in its menu.
 *
 *   run-check-open-in.sh <dir>     # server, a seed-desk.mjs desk, Chrome, the check
 *
 * What it reads: one control in the strip and none of the old links; the
 * menu shut until the trigger is pressed, then open over the composer and
 * inside the panel, focus on its first place; the arrows walk it; Escape
 * shuts it back onto the trigger; a click elsewhere shuts it; a place that
 * becomes available joins the menu while the trigger stays where it was;
 * and a pick sends the same request the link did, the trigger spinning.
 */
import { open } from './drive.mjs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const require = createRequire(`${REPO}/package.json`);
const Database = require('better-sqlite3');

const base = process.argv[2] ?? 'http://localhost:8935';
const shots = process.argv[3] ?? '/tmp';
const DB = process.argv[4];
const CH = 'lab';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let fails = 0;
let rows = 0;
const ok = (cond, msg, extra = '') => {
  rows++;
  console.log(`  ${cond ? '✓' : '✗'} ${msg}${cond || !extra ? '' : `  (${extra})`}`);
  if (!cond) fails++;
};
const J = (page, js) => page.evalJs(`JSON.stringify(${js})`).then(JSON.parse);
const shown = (page) => J(page, `[...document.querySelectorAll('#floor-panel .p-links > [data-act]')].filter((b) => !b.classList.contains('hidden')).map((b) => b.dataset.act)`);
const items = (page) => J(page, `[...document.querySelectorAll('#floor-panel .p-openmenu .pm-item')].filter((b) => !b.classList.contains('hidden')).map((b) => b.dataset.act + ':' + b.textContent.trim())`);
const menuOpen = (page) => J(page, `(() => { const m = document.querySelector('#floor-panel .p-openmenu'); return !!m && !m.classList.contains('hidden') && m.getBoundingClientRect().height > 0; })()`);
const focusAct = (page) => J(page, `document.activeElement?.dataset?.act ?? document.activeElement?.tagName ?? null`);
const rect = (page, sel) => J(page, `document.querySelector(${JSON.stringify(sel)})?.getBoundingClientRect() ?? null`);

const page = await open({ base, view: 'floor', floor: CH });
await page.resize(1400, 900);
await page.click('#floor-rooms .desk[data-agent="bo"] .deskHit');
await page.waitFor(`document.querySelector('#floor-panel')?.dataset.agent === 'bo'`);
await page.waitFor(`!document.querySelector('#floor-panel [data-act="open-in"]')?.classList.contains('hidden')`);

// One control, none of the old links.
const strip = await shown(page);
ok(JSON.stringify(strip) === '["open-in"]', 'the strip holds one control, "Open in…", and none of the separate links', JSON.stringify(strip));
const label = await J(page, `document.querySelector('#floor-panel [data-act="open-in"]').textContent.trim()`);
ok(label === 'Open in…', 'the trigger reads "Open in…"', JSON.stringify(label));
ok(await J(page, `!!document.querySelector('#floor-panel [data-act="open-in"] svg.openinChev')`), 'with a chevron after it');
ok(await J(page, `document.querySelector('#floor-panel [data-act="open-in"]').getAttribute('aria-haspopup') === 'menu'`), 'it is a menu button (aria-haspopup="menu")');
ok(!(await menuOpen(page)), 'the menu is shut until the trigger is pressed');
const offered = await items(page);
ok(JSON.stringify(offered) === '["handback:VS Code","claude:Claude"]', 'a desk with its Claude Code running offers VS Code and Claude, not the floor', JSON.stringify(offered));

// Open it.
const trigBefore = await rect(page, '#floor-panel [data-act="open-in"]');
await page.click('#floor-panel [data-act="open-in"]');
await sleep(150);
ok(await menuOpen(page), 'pressed, the menu opens');
ok(await J(page, `document.querySelector('#floor-panel [data-act="open-in"]').getAttribute('aria-expanded') === 'true'`), 'aria-expanded says so');
ok((await focusAct(page)) === 'handback', 'focus is on its first place', await focusAct(page));
const m = await rect(page, '#floor-panel .p-openmenu');
const p = await rect(page, '#floor-panel');
ok(m && p && m.top >= p.top && m.bottom <= p.bottom && m.left >= p.left && m.right <= p.right, 'the menu is wholly inside the panel (the panel clips)', JSON.stringify({ m, p }));
ok(m && trigBefore && m.bottom <= trigBefore.top + 1, 'it opens upward, above the trigger', JSON.stringify({ m, trigBefore }));
await page.shot(`${shots}/open-in-menu.png`, '#floor-panel');

// A poll redraws the panel; the menu and its focus stay.
await sleep(2600);
ok(await menuOpen(page), 'the menu stays open across a poll');
ok((await focusAct(page)) === 'handback', 'and so does the focus', await focusAct(page));

// Keys.
await page.key('ArrowDown');
ok((await focusAct(page)) === 'claude', 'ArrowDown moves to the next place', await focusAct(page));
await page.key('ArrowDown');
ok((await focusAct(page)) === 'handback', 'and wraps round', await focusAct(page));
await page.key('ArrowUp');
ok((await focusAct(page)) === 'claude', 'ArrowUp goes back', await focusAct(page));
await page.key('Escape');
await sleep(100);
ok(!(await menuOpen(page)), 'Escape shuts it');
ok((await focusAct(page)) === 'open-in', 'back on the trigger', await focusAct(page));
ok(await J(page, `document.querySelector('#floor-panel')?.dataset.agent === 'bo'`), 'and the panel is still open (one Escape, one thing)');

// A click elsewhere shuts it.
await page.click('#floor-panel [data-act="open-in"]');
await sleep(100);
ok(await menuOpen(page), 'pressed again, it opens');
await page.click('#floor-panel [data-act="open-in"]');
await sleep(100);
ok(!(await menuOpen(page)), 'a second press shuts it (a toggle)');
await page.click('#floor-panel [data-act="open-in"]');
await sleep(100);
await page.click('#p-turns');
await sleep(100);
ok(!(await menuOpen(page)), 'a click elsewhere in the panel shuts it');

// Tab leaves the menu, so it shuts it (F4, 0.19.8), and focus goes on to
// what follows the trigger, not into the hidden menu nor out to the page.
for (const shift of [false, true]) {
  await page.click('#floor-panel [data-act="open-in"]');
  await sleep(100);
  ok(await menuOpen(page) && (await focusAct(page)) === 'handback', `opened for ${shift ? 'Shift+Tab' : 'Tab'}, focus on its first place`, await focusAct(page));
  await page.key('Tab', shift ? { shift: true } : undefined);
  await sleep(100);
  const after = await J(page, `(() => { const a = document.activeElement; return { menu: !!a?.closest?.('.p-openmenu'), tag: a?.tagName ?? null, act: a?.dataset?.act ?? a?.id ?? null }; })()`);
  ok(!(await menuOpen(page)), `${shift ? 'Shift+Tab' : 'Tab'} shuts it`);
  ok(await J(page, `document.querySelector('#floor-panel [data-act="open-in"]').getAttribute('aria-expanded') === 'false'`), 'and aria-expanded says so');
  ok(!after.menu && after.tag !== 'BODY' && after.act !== 'open-in', 'focus moves on past the trigger, not into the shut menu nor out to the page', JSON.stringify(after));
}

// The desk's Claude Code ends: the floor joins the menu, the trigger stays put.
const db = new Database(DB);
db.prepare(`UPDATE hosted_desks SET window_id = NULL WHERE channel = ? AND agent = 'bo'`).run(CH);
await page.waitFor(`[...document.querySelectorAll('#floor-panel .p-openmenu .pm-item')].some((b) => b.dataset.act === 'openhere' && !b.classList.contains('hidden'))`, { timeout: 8000 }).catch(() => {});
const offered2 = await items(page);
ok(JSON.stringify(offered2) === '["openhere:The floor","handback:VS Code","claude:Claude"]', 'with no Claude Code running, the floor joins the menu', JSON.stringify(offered2));
const strip2 = await shown(page);
ok(JSON.stringify(strip2) === '["open-in"]', 'and the strip is still the one control', JSON.stringify(strip2));
const trigAfter = await rect(page, '#floor-panel [data-act="open-in"]');
ok(trigBefore && trigAfter && Math.abs(trigBefore.left - trigAfter.left) < 1 && Math.abs(trigBefore.top - trigAfter.top) < 1, 'the trigger has not moved', JSON.stringify({ trigBefore, trigAfter }));

// A conversation VS Code cannot open (it began on the floor; the host says
// so with an `editor` event, 0.18.6): VS Code leaves the menu, and comes back
// when the host says yes.
const hostEv = (events) => fetch(`${base}/api/host/events`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-orchestratinator-key': 'k' }, body: JSON.stringify({ host_id: 'h1', events: events.map((e) => ({ channel: CH, agent: 'bo', ...e })) }) });
await hostEv([{ type: 'editor', session_id: 'sess-bo', opens: false }]);
await page.waitFor(`[...document.querySelectorAll('#floor-panel .p-openmenu .pm-item')].every((b) => b.dataset.act !== 'handback' || b.classList.contains('hidden'))`, { timeout: 8000 }).catch(() => {});
const noVsc = await items(page);
ok(JSON.stringify(noVsc) === '["openhere:The floor","claude:Claude"]', 'a conversation VS Code cannot open: the menu does not offer VS Code', JSON.stringify(noVsc));
const trigNoVsc = await rect(page, '#floor-panel [data-act="open-in"]');
ok(trigBefore && trigNoVsc && Math.abs(trigBefore.left - trigNoVsc.left) < 1 && Math.abs(trigBefore.top - trigNoVsc.top) < 1, 'and the trigger stays where it was', JSON.stringify({ trigBefore, trigNoVsc }));
// The board refusing VS Code (F3, 0.19.8): the item is pressed while the
// board still says no (a click that crossed the redraw), so the refusal is
// the board's own. The trigger flashes the short label; the whole sentence,
// what to do included, is the line beneath.
const outBefore = db.prepare(`SELECT COUNT(*) n FROM host_outbox WHERE kind = 'handback' AND agent = 'bo'`).get().n;
await page.evalJs(`document.querySelector('#floor-panel .p-openmenu [data-act="handback"]').click()`);
await page.waitFor(`document.querySelector('#floor-panel [data-act="open-in"]')?.classList.contains('flashed')`, { timeout: 5000 }).catch(() => {});
const refused = await J(page, `(() => { const b = document.querySelector('#floor-panel [data-act="open-in"]'); const n = document.querySelector('#floor-panel .p-tmux'); return { trig: b.textContent.trim(), note: n?.textContent ?? null, shown: !!n && !n.classList.contains('hidden') && n.getBoundingClientRect().height > 0 }; })()`);
ok(db.prepare(`SELECT COUNT(*) n FROM host_outbox WHERE kind = 'handback' AND agent = 'bo'`).get().n === outBefore, 'the fixture: the board refused the handback, nothing went to the host');
ok(refused.trig === "couldn't move it", 'a refused VS Code flashes the short label on the trigger', JSON.stringify(refused.trig));
ok(refused.shown && /Open it in Claude instead\.$/.test(refused.note ?? ''), 'and the board\'s whole sentence, what to do included, is the line beneath', JSON.stringify(refused));
await page.shot(`${shots}/open-in-refused.png`, '#floor-panel');
await sleep(2800);
await hostEv([{ type: 'editor', session_id: 'sess-bo', opens: true }]);
await page.waitFor(`[...document.querySelectorAll('#floor-panel .p-openmenu .pm-item')].some((b) => b.dataset.act === 'handback' && !b.classList.contains('hidden'))`, { timeout: 8000 }).catch(() => {});
ok(JSON.stringify(await items(page)) === '["openhere:The floor","handback:VS Code","claude:Claude"]', 'the host saying yes puts it back', JSON.stringify(await items(page)));

// Claude: what comes back is said on the trigger, the menu being shut, and
// the trigger is itself again after.
const trigText = () => J(page, `(() => { const b = document.querySelector('#floor-panel [data-act="open-in"]'); return { text: b.textContent.trim(), flashed: b.classList.contains('flashed'), chev: !!b.querySelector('svg.openinChev') }; })()`);
const cBefore = db.prepare(`SELECT COUNT(*) n FROM host_outbox WHERE kind = 'claude' AND agent = 'bo'`).get().n;
await page.click('#floor-panel [data-act="open-in"]');
await sleep(100);
await page.click('#floor-panel .p-openmenu [data-act="claude"]');
await sleep(700);
const cAfter = db.prepare(`SELECT COUNT(*) n FROM host_outbox WHERE kind = 'claude' AND agent = 'bo'`).get().n;
if (cAfter === cBefore + 1) {
  // Accepted: the terminal "takes" it when another process holds the conversation.
  db.prepare(`UPDATE hosted_desks SET outside_pid = 4242 WHERE channel = ? AND agent = 'bo'`).run(CH);
  await page.waitFor(`document.querySelector('#floor-panel [data-act="open-in"]')?.classList.contains('flashed')`, { timeout: 8000 }).catch(() => {});
  const f = await trigText();
  ok(f.flashed && f.text === 'handed to the terminal', 'picking Claude, the handoff is said on the trigger', JSON.stringify(f));
  db.prepare(`UPDATE hosted_desks SET outside_pid = NULL WHERE channel = ? AND agent = 'bo'`).run(CH);
} else {
  const f = await trigText();
  ok(f.flashed && f.text === 'could not open a terminal', 'picking Claude, the board\'s refusal is said on the trigger', JSON.stringify(f));
}
await sleep(3000);
const back = await trigText();
ok(!back.flashed && back.text === 'Open in…' && back.chev, 'and after it the trigger reads "Open in…" with its chevron again', JSON.stringify(back));
await page.waitFor(`[...document.querySelectorAll('#floor-panel .p-openmenu .pm-item')].some((b) => b.dataset.act === 'openhere' && !b.classList.contains('hidden'))`, { timeout: 8000 }).catch(() => {});

// Nothing to offer (no host runs the desk): no trigger, and no strip. Then
// the desk is put back as it was.
const row = db.prepare(`SELECT * FROM hosted_desks WHERE channel = ? AND agent = 'bo'`).get(CH);
db.prepare(`DELETE FROM hosted_desks WHERE channel = ? AND agent = 'bo'`).run(CH);
await page.waitFor(`document.querySelector('#floor-panel [data-act="open-in"]')?.classList.contains('hidden')`, { timeout: 8000 }).catch(() => {});
ok(await J(page, `document.querySelector('#floor-panel [data-act="open-in"]').classList.contains('hidden')`), 'with nowhere to open it, the trigger is not drawn');
ok(await J(page, `document.querySelector('#floor-panel .p-links').classList.contains('hidden')`), 'and the strip goes with it');
{
  const cols = Object.keys(row);
  db.prepare(`INSERT INTO hosted_desks (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`).run(...cols.map((c) => row[c]));
}
await page.waitFor(`!document.querySelector('#floor-panel [data-act="open-in"]')?.classList.contains('hidden')`, { timeout: 8000 }).catch(() => {});
ok(await J(page, `!document.querySelector('#floor-panel [data-act="open-in"]').classList.contains('hidden')`), 'and it is back when a host runs the desk again');

// A pick sends what the link sent.
const before = db.prepare(`SELECT COUNT(*) n FROM host_outbox WHERE kind = 'handback' AND agent = 'bo'`).get().n;
await page.click('#floor-panel [data-act="open-in"]');
await sleep(100);
await page.click('#floor-panel .p-openmenu [data-act="handback"]');
await sleep(600);
const after = db.prepare(`SELECT COUNT(*) n FROM host_outbox WHERE kind = 'handback' AND agent = 'bo'`).get().n;
ok(after === before + 1, 'picking VS Code asks the host for the handback, as the link did', `${before} → ${after}`);
ok(!(await menuOpen(page)), 'the menu shuts on a pick');
const busy = await J(page, `(() => { const b = document.querySelector('#floor-panel [data-act="open-in"]'); return { busy: b.dataset.busy ?? null, spin: !!b.querySelector('.pspin'), label: b.getAttribute('aria-label') }; })()`);
ok(busy.busy === 'handback' && busy.spin, 'the trigger spins while VS Code is on its way', JSON.stringify(busy));
ok(busy.label === 'Open in VS Code — waiting', 'its name says which', JSON.stringify(busy.label));
await page.click('#floor-panel [data-act="open-in"]');
await sleep(100);
ok(!(await menuOpen(page)), 'and does not open the menu meanwhile');

// Handed to VS Code with nothing on disk for it to open (nobody had spoken to
// the desk; 0.19.9, F5): no editor will ever hold it, and the trigger spun for
// the whole 90 s with Sessions hidden. The desk's Claude Code ending is not
// enough alone (an editor is still on its way then); the host's handed_empty
// on its holder report settles it.
const spinning = () => J(page, `(() => { const b = document.querySelector('#floor-panel [data-act="open-in"]'); return { busy: b.dataset.busy ?? null, spin: !!b.querySelector('.pspin'), text: b.textContent.trim() }; })()`);
await hostEv([{ type: 'holder', holder: null, window: null, window_open: null, holders: 0 }]);
await sleep(2800);
const stillOn = await spinning();
ok(stillOn.busy === 'handback' && stillOn.spin, 'the desk\'s Claude Code ended for VS Code: still spinning, an editor is on its way', JSON.stringify(stillOn));
await hostEv([{ type: 'holder', holder: null, window: null, window_open: null, holders: 0, handed_empty: true }]);
await page.waitFor(`!document.querySelector('#floor-panel [data-act="open-in"]')?.dataset.busy`, { timeout: 8000 }).catch(() => {});
const settled = await spinning();
ok(!settled.busy && !settled.spin && settled.text === 'Open in…', 'the host saying there was nothing to hand over settles it at once, with no failure said', JSON.stringify(settled));
ok(await J(page, `!document.querySelector('#floor-panel [data-act="sessions"]')?.classList.contains('hidden')`), 'and Sessions is back');

await page.close();
db.close();
console.log(fails ? `\n${fails} ✗ · FAIL` : `\nPASS · ${rows} of ${rows}`);
process.exit(fails ? 1 : 0);
