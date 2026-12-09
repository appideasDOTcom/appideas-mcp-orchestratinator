#!/usr/bin/env node
/**
 * Select desks' New session and Model… (0.17.15; costmo, 2026-12-08), on
 * seed-select.mjs's fixture and host: `alpha` with ann and bo (windows),
 * cy and gil (none), di (held by an editor) and ed (no host).
 *
 *   - the toolbar is three fixed rows (site-designer's spec): Nudge, Mark
 *     read, Hide; then Meeting room, New session, Model…; then the line.
 *     Every chip stands inside the band, none overlapping, at 600, 1100 and
 *     1900 wide, with every desk checked (the longest labels);
 *   - New session's count is on it before the press (no confirmation); a
 *     press closes the selection, the host is handed a reopen of nothing for
 *     each idle desk and nothing for the others, and the room's line names
 *     the skipped ones (an editor's, one with no host);
 *   - Model… opens a dialog of two selects on "—" (the desks differ), Apply
 *     disabled until one changes; Apply sends /model then /effort to each
 *     checked desk, closes the dialog and the selection.
 *
 *   run-check-bulk-session.sh <dir>
 *
 * Every assertion reads the page or what the host was handed (work.jsonl).
 */
import { readFileSync } from 'node:fs';
import { open } from './drive.mjs';

const base = process.argv[2] ?? 'http://localhost:8905';
const out = process.argv[3] ?? '/tmp';
const WORK = process.argv[4];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let fails = 0;
let rows = 0;
const ok = (cond, msg, extra = '') => { rows++; console.log(`  ${cond ? '✓' : '✗'} ${msg}${cond || !extra ? '' : `  (${extra})`}`); if (!cond) fails++; };
const stopped = (e) => { rows++; fails++; console.log(`  ✗ the check stopped on: ${String(e?.message ?? e).split('\n')[0]}`); console.log(`\nFAIL · ${fails} of ${rows} red`); process.exit(1); };
process.on('uncaughtException', stopped);
process.on('unhandledRejection', stopped);
const work = () => readFileSync(WORK, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
const until = async (fn, ms = 8000) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(150)) { const v = await fn(); if (v) return v; } return null; };

const page = await open({ base, view: 'floor', floor: 'alpha' });
const waited = (expr, opts) => page.waitFor(expr, opts).then(() => true, () => false);
await page.resize(1400, 900);
await page.waitFor("document.querySelectorAll('#floor-rooms svg.room').length === 1 && !!document.querySelector('svg.room[data-channel=\"alpha\"] .roomSel')");
await page.evalJs(`window.__errs = []; addEventListener('error', (e) => __errs.push(String(e.error?.stack ?? e.message))); addEventListener('unhandledrejection', (e) => __errs.push(String(e.reason?.stack ?? e.reason))); true`);

/** The toolbar as drawn: each chip's act, words, row and box in the band's own units. */
const bar = () => page.evalJs(`JSON.stringify((() => {
  const room = document.querySelector('svg.room[data-channel="alpha"]');
  const band = room?.querySelector('.selBar .selBand');
  if (!band) return null;
  const bb = band.getBBox();
  const chips = [...room.querySelectorAll('.selBar .selChip')].map((c) => {
    const t = c.transform.baseVal.consolidate()?.matrix;
    const r = c.querySelector('.selChipBox').getBBox();
    return { act: c.dataset.act, text: c.querySelector('.selChipText').textContent, disabled: c.getAttribute('aria-disabled') === 'true', x: +(t.e).toFixed(1), y: +(t.f).toFixed(1), right: +(t.e + r.width).toFixed(1) };
  });
  const sum = room.querySelector('.selBar .selSum');
  return { w: +bb.width.toFixed(1), h: +bb.height.toFixed(1), chips, sum: sum?.textContent ?? null, sumY: sum ? +sum.getAttribute('y') : null };
})())`).then(JSON.parse);
const fits = (b) => {
  const right = b.w - 12; // PAD - 6 from the right edge, as the line's room is drawn
  const overlap = b.chips.some((c, i) => b.chips.some((o, j) => j !== i && o.y === c.y && c.x < o.right && o.x < c.right));
  return b.chips.every((c) => c.x >= 0 && c.right <= right) && !overlap;
};

console.log('\nthe toolbar: three fixed rows');
await page.click('svg.room[data-channel="alpha"] .roomSel');
await page.waitFor("!!document.querySelector('svg.room[data-channel=\"alpha\"].selecting')");
await page.click('svg.room[data-channel="alpha"] .selAll');
await sleep(300);
let b = await bar();
const rowOf = (y) => b.chips.filter((c) => c.y === y).map((c) => c.act);
ok(JSON.stringify(rowOf(6)) === '["sel-nudge","sel-read","sel-hide"]', 'row 1 is the desks\' mail: Nudge, Mark read, Hide', JSON.stringify(b?.chips));
ok(JSON.stringify(rowOf(33)) === '["sel-meeting","sel-session","sel-model"]', 'row 2 is the desks\' sessions: Meeting room, New session, Model…', JSON.stringify(b?.chips));
ok(b.h === 79 && b.sumY === 70, 'and the line of what was done is a row of its own under them', JSON.stringify([b.h, b.sumY]));
const sess = b.chips.find((c) => c.act === 'sel-session');
const model = b.chips.find((c) => c.act === 'sel-model');
ok(sess?.text === 'New session · 4' && !sess.disabled, 'New session carries its count before the press: ann, bo, cy and gil (di is open in another app, ed has no host)', JSON.stringify(sess));
ok(model?.text === 'Model…' && !model.disabled, 'Model… is live with desks checked', JSON.stringify(model));
for (const [w, h] of [[600, 800], [1100, 800], [1900, 1000]]) {
  await page.resize(w, h);
  await sleep(400);
  b = await bar();
  ok(fits(b), `at ${w} wide every chip stands inside the band and none overlaps another (the longest labels: every desk checked)`, JSON.stringify(b.chips.map((c) => [c.act, c.x, c.right, c.y])));
}
await page.resize(1400, 900);
await sleep(300);
await page.shot(`${out}/bulk-toolbar.png`, '#floor-rooms').catch(() => {});

console.log('\nNew session');
const focusedOn = () => page.evalJs(`(() => { const a = document.activeElement; return a?.dataset?.act === 'select-room' && a.closest('svg.room')?.dataset.channel === 'alpha' ? 'select-room' : (a?.tagName ?? 'none'); })()`);
await page.click('svg.room[data-channel="alpha"] .selAll'); // uncheck all
await sleep(200);
for (const a of ['ann', 'bo', 'cy', 'di', 'ed']) await page.click(`svg.room[data-channel="alpha"] .desk[data-agent="${a}"] .deskHit`);
await sleep(300);
b = await bar();
ok(b.chips.find((c) => c.act === 'sel-session')?.text === 'New session · 3', 'five checked, three it can start', JSON.stringify(b.chips.find((c) => c.act === 'sel-session')));
let w0 = work().length;
const bub0 = JSON.parse(await page.evalJs(`JSON.stringify(Object.fromEntries(['ann', 'bo', 'cy'].map((a) => [a, document.querySelector(\`svg.room[data-channel="alpha"] .desk[data-agent="\${a}"] .bubble\`)?.textContent ?? null])))`));
ok(bub0.ann === 'ann ready' && bub0.bo === 'bo ready' && bub0.cy === 'cy ready', 'the fixture: each desk\'s bubble shows its line before the press', JSON.stringify(bub0));
await page.click('svg.room[data-channel="alpha"] [data-act="sel-session"]');
ok(await waited("!document.querySelector('svg.room.selecting')", { timeout: 6000 }), 'the press runs at once, nothing asks first, and the selection closes');
// QA's #86 Low 3: focus does not drop to the page's body when the selection
// closes; it lands on the room's own select desks, the control that opened it.
ok((await until(async () => ((await focusedOn()) === 'select-room' ? true : null), 3000)) === true, 'focus lands on the room\'s select desks, not the page body (QA\'s #86 Low 3)', await focusedOn());
const line = () => page.evalJs(`JSON.stringify((() => { const g = document.querySelector('svg.room[data-channel="alpha"] .missBar'); return g ? { text: g.querySelector('.missText')?.textContent ?? '', quiet: g.classList.contains('quiet') } : null; })())`).then(JSON.parse);
// Read before the host answers (the seed's host takes 1.2 s an item).
const l0 = await until(async () => { const v = await line(); return v?.text ? v : null; }, 3000, 50);
const handed = await until(async () => { const w = work().slice(w0).filter((x) => x.kind === 'reopen'); return w.length >= 3 ? w : null; });
ok(!!handed && JSON.stringify(handed.map((x) => x.agent).sort()) === '["ann","bo","cy"]' && handed.every((x) => x.payload?.session_id === null), 'the host is handed a reopen of nothing (a new conversation) for ann, bo and cy', JSON.stringify(work().slice(w0)));
await sleep(800);
ok(!work().slice(w0).some((x) => ['di', 'ed'].includes(x.agent)), 'and nothing for di or ed');
ok(/^Starting on 3/.test(l0?.text ?? '') && /Di: open in another app/.test(l0?.text ?? '') && /Ed: not reachable/.test(l0?.text ?? '') && l0?.quiet === true,
  'at once, the line says the three are starting (the board taking it is not the new session) and names the two skipped by name, quietly', JSON.stringify(l0));
const settled = await until(async () => { const v = await line(); return v && !/starting/i.test(v.text) ? v : null; }, 15000);
ok(/^New session on 2/.test(settled?.text ?? '') && /Bo is working/.test(settled?.text ?? '') && settled?.quiet === true,
  'then each is settled by its host: two moved to a new conversation, and bo, refused by its host as mid-turn, is said as working, still quietly (desktop-dev\'s BREAK 2)', JSON.stringify(settled));
await page.shot(`${out}/bulk-session-line.png`, '#floor-rooms').catch(() => {});
// The thought bubble is the conversation the desk is on (costmo,
// 2026-12-08: "We can remove the thought bubble on a new session"): ann and
// cy, on new conversations, draw none; bo, skipped, keeps its own line.
const bubbles = () => page.evalJs(`JSON.stringify(Object.fromEntries(['ann', 'bo', 'cy'].map((a) => [a, document.querySelector(\`svg.room[data-channel="alpha"] .desk[data-agent="\${a}"] .bubble\`)?.textContent ?? null])))`).then(JSON.parse);
const bub = await until(async () => { const v = await bubbles(); return v.ann === null && v.cy === null ? v : null; }, 8000);
ok(!!bub && bub.bo === 'bo ready', 'on a new session the desk\'s thought bubble is gone; the desk left on its conversation keeps its line', JSON.stringify(await bubbles()));

console.log('\nModel…');
await page.click('svg.room[data-channel="alpha"] .roomSel');
await page.waitFor("!!document.querySelector('svg.room.selecting')");
for (const a of ['ann', 'bo']) await page.click(`svg.room[data-channel="alpha"] .desk[data-agent="${a}"] .deskHit`);
await sleep(300);
await page.click('svg.room[data-channel="alpha"] [data-act="sel-model"]');
ok(await waited("!!document.querySelector('#dlg[open] .mp-pick')", { timeout: 4000 }), 'Model… opens its dialog');
const dlg = () => page.evalJs(`JSON.stringify((() => { const d = document.querySelector('#dlg .mp-pick'); return d ? { title: d.querySelector('h3')?.textContent, model: d.querySelector('#mp-model').value, effort: d.querySelector('#mp-effort').value, modelFirst: d.querySelector('#mp-model').options[0].textContent, models: [...d.querySelector('#mp-model').options].map((o) => o.textContent), efforts: [...d.querySelector('#mp-effort').options].map((o) => o.textContent), apply: d.querySelector('#mp-apply').disabled, applyTitle: d.querySelector('#mp-apply').title, words: d.textContent.replace(/\\s+/g, ' ').trim() } : null; })())`).then(JSON.parse);
let d = await dlg();
ok(d?.title === 'Model & effort' && d.model === '' && d.effort === '' && d.modelFirst === '—', 'two selects on "—": the desks share no model yet', JSON.stringify(d));
ok(JSON.stringify(d?.models) === '["—","Fable","Opus","Sonnet","Haiku"]' && JSON.stringify(d?.efforts) === '["—","low","medium","high","xhigh","max"]', 'the board\'s models and efforts', JSON.stringify([d?.models, d?.efforts]));
ok(d?.apply === true && /default for new sessions/.test(d?.applyTitle ?? '') && !/default/.test(d?.words ?? ''), 'Apply disabled until something changes; what it saves is its title, not a line on the dialog', JSON.stringify(d));
await page.evalJs(`(() => { const s = document.querySelector('#mp-model'); s.value = 'opus'; s.dispatchEvent(new Event('change', { bubbles: true })); return 1; })()`);
d = await dlg();
ok(d?.apply === false, 'a model chosen: Apply is live');
await page.evalJs(`(() => { const s = document.querySelector('#mp-model'); s.value = ''; s.dispatchEvent(new Event('change', { bubbles: true })); return 1; })()`);
ok((await dlg())?.apply === true, 'and back to "—", nothing to apply');
await page.evalJs(`(() => { for (const [id, v] of [['#mp-model', 'opus'], ['#mp-effort', 'high']]) { const s = document.querySelector(id); s.value = v; s.dispatchEvent(new Event('change', { bubbles: true })); } return 1; })()`);
await page.shot(`${out}/bulk-model-dialog.png`).catch(() => {});
await page.evalJs(`(() => { const d = document.querySelector('#dlg'); const s = document.querySelector('#mp-model'); window.__mpBox = { dlgW: Math.round(d.getBoundingClientRect().width), selW: Math.round(s.getBoundingClientRect().width), selClass: s.classList.contains('input') }; return 1; })()`);
w0 = work().length;
await page.click('#mp-apply');
ok(await waited("!document.querySelector('#dlg[open] .mp-pick')", { timeout: 6000 }), 'Apply closes the dialog');
ok(await waited("!document.querySelector('svg.room.selecting')", { timeout: 6000 }), 'and the selection');
ok((await until(async () => ((await focusedOn()) === 'select-room' ? true : null), 3000)) === true, 'and focus lands on the room\'s select desks after Apply, not the page body', await focusedOn());
const sent = await until(async () => { const w = work().slice(w0).filter((x) => x.kind === 'chat'); return w.length >= 4 ? w : null; }, 15000);
ok(!!sent && JSON.stringify(sent.map((x) => `${x.agent}:${x.payload?.text}`)) === '["ann:/model opus","ann:/effort high","bo:/model opus","bo:/effort high"]', 'each desk is sent the model, then the effort', JSON.stringify(work().slice(w0).map((x) => `${x.agent}:${x.payload?.text}`)));
const ml = await until(async () => { const v = await line(); return v && /on 2$/.test(v.text) ? v : null; }, 8000);
ok(ml?.text === 'Opus · high on 2' && ml.quiet === true, 'reaching every desk, it says so on the room in one quiet line (site-designer: nothing else on screen says it worked)', JSON.stringify(await line()));
const box = JSON.parse(await page.evalJs(`JSON.stringify(window.__mpBox ?? null)`));
ok(!!box && box.dlgW < 360 && box.selW >= 120 && box.selW < 200 && box.selClass === true, 'the dialog was sized to its content: selects of their own width (at least 120), the app\'s input style', JSON.stringify(box));
// A second Model… on the same desks opens on what they share now (the host
// said each desk's model and effort), and Apply sends only what changed.
await page.click('svg.room[data-channel="alpha"] .roomSel');
await page.waitFor("!!document.querySelector('svg.room.selecting')", { timeout: 4000 });
for (const a of ['ann', 'bo']) await page.click(`svg.room[data-channel="alpha"] .desk[data-agent="${a}"] .deskHit`);
await sleep(300);
// This time with keys, as QA's #86 Low 3 measured it: focus on the chip,
// Enter, then Enter on Apply. A mouse click leaves focus where it was (on
// select desks), so the dialog's own close put it back there either way.
await page.evalJs(`(() => { document.querySelector('svg.room[data-channel="alpha"] [data-act="sel-model"]').focus(); return 1; })()`);
await page.key('Enter', { text: '\r' });
await waited("!!document.querySelector('#dlg[open] .mp-pick')", { timeout: 4000 });
d = await dlg();
ok(d?.model === 'opus' && d?.effort === 'high', 'a second Model… opens on the model and effort every desk shares (opened from the keyboard)', JSON.stringify(d));
await page.evalJs(`(() => { const s = document.querySelector('#mp-effort'); s.value = 'low'; s.dispatchEvent(new Event('change', { bubbles: true })); document.querySelector('#mp-apply').focus(); return 1; })()`);
w0 = work().length;
await page.key('Enter', { text: '\r' });
ok((await until(async () => ((await focusedOn()) === 'select-room' ? true : null), 3000)) === true, 'Enter on Apply leaves focus on the room\'s select desks, not the page body (QA\'s #86 Low 3, with keys)', await focusedOn());
const sent2 = await until(async () => { const w = work().slice(w0).filter((x) => x.kind === 'chat'); return w.length >= 2 ? w : null; }, 15000);
await sleep(1500);
ok(!!sent2 && JSON.stringify(work().slice(w0).filter((x) => x.kind === 'chat').map((x) => `${x.agent}:${x.payload?.text}`)) === '["ann:/effort low","bo:/effort low"]', 'only what changed is sent: the effort, not the model again', JSON.stringify(work().slice(w0).map((x) => `${x.agent}:${x.payload?.text}`)));
const errs = JSON.parse(await page.evalJs('JSON.stringify(window.__errs)'));
ok(!errs.length, 'no page errors', JSON.stringify(errs));

console.log(`\n${fails ? `FAIL · ${fails} of ${rows} red` : `PASS · ${rows} ✓`}`);
process.exit(fails ? 1 : 0);
