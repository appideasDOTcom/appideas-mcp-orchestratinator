#!/usr/bin/env node
/**
 * Auto-nudge on the page (issue #71; site-designer's brief v0.2; contract
 * board.autopilot): the team's control and its list, the bell in a ring,
 * the card's switch, the interval's menu, a pause and Resume, the quiet
 * line in a conversation, and what the window reports to the desktop app.
 *
 *   run-check-autopilot.sh <dir>       # the whole fixture; see there
 *
 * On seed-select.mjs's floor and host: alpha has bo (four unread, a
 * window), ann (a window, nothing waiting), cy and gil (no window), di
 * (held by an editor) and ed (three unread, no host: nobody's to switch).
 * The board's rules are test:autopilot's; this is the page.
 */
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { readFileSync } from 'node:fs';
import { open } from './drive.mjs';

await import('../../../src/node-floor.js').catch((e) => { if (e?.code !== 'ERR_MODULE_NOT_FOUND') throw e; });
const REPO = resolve(fileURLToPath(new URL('../../..', import.meta.url)));
const Database = createRequire(`${REPO}/package.json`)('better-sqlite3');

const base = process.argv[2] ?? 'http://localhost:8957';
const SHOTS = process.argv[3];
const DB = process.argv[4];
const WORK = process.argv[6];
let fails = 0;
let total = 0;
const ok = (cond, msg, extra = '') => { total++; console.log(`  ${cond ? '✓' : '✗'} ${msg}${cond || !extra ? '' : `  (${extra})`}`); if (!cond) fails++; };
const stopped = (e) => { total++; fails++; console.log(`  ✗ the check stopped on: ${String(e?.message ?? e).split('\n')[0]}`); console.log(`\nFAIL · ${fails} of ${total} red`); process.exit(1); };
process.on('uncaughtException', stopped);
process.on('unhandledRejection', stopped);
const db = new Database(DB);
const work = () => readFileSync(WORK, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
const autoTo = (agent) => work().filter((w) => w.kind === 'chat' && w.agent === agent && String(w.payload?.text ?? '').startsWith('nudge — auto-nudge: ')).length;
const fl = () => fetch(`${base}/api/floor`).then((r) => r.json());
const desk = async (a) => (await fl()).channels.find((c) => c.channel === 'alpha').desks.find((d) => d.agent === a);
const js = (p, expr) => p.evalJs(`JSON.stringify(${expr})`).then(JSON.parse);
const until = (p, expr, what, timeout = 12000) => p.waitFor(expr, { timeout }).catch(() => { throw new Error(`${what} — not in ${timeout / 1000} s`); });
const head = (p) => js(p, `(() => { const t = document.querySelector('#floor-rooms .roomAuto[data-channel="alpha"]'); return t ? { text: t.childNodes[0].textContent, cls: t.getAttribute('class') } : null; })()`);
const bell = (p, a) => js(p, `(() => { const b = document.querySelector('#floor-rooms .bell[data-agent="${a}"]'); const r = b?.querySelector('.bellAuto'); return b ? { cls: b.getAttribute('class'), ring: !!r, dashed: !!r?.getAttribute('stroke-dasharray'), tip: b.querySelector('title').textContent } : null; })()`);
const rows = (p) => js(p, `[...document.querySelectorAll('#dlg-body .an-rows .an-row')].map((r) => ({ agent: r.dataset.id.slice(4), off: r.classList.contains('an-off'), on: r.querySelector('.an-sw')?.checked ?? null, resume: !!r.querySelector('.an-resume'), line: r.querySelector('.an-period') ? r.querySelector('.an-period').selectedOptions[0].textContent + r.querySelector('.an-rest').textContent : (r.querySelector('.an-line')?.innerText.replace(/\\s+/g, ' ').trim() ?? ''), period: r.querySelector('.an-period')?.selectedOptions[0]?.textContent ?? null }))`);
const onBoard = async (fn, what, timeout = 12000) => { const end = Date.now() + timeout; while (!(await fn())) { if (Date.now() > end) throw new Error(`${what} — not in ${timeout / 1000} s`); await new Promise((x) => setTimeout(x, 150)); } };
const everyone = (p) => js(p, `(() => { const e = document.querySelector('#an-sw-everyone'); return e ? (e.indeterminate ? 'mixed' : e.checked ? 'on' : 'off') : null; })()`);

console.log('\na team: the header\'s control and the list');
const p = await open({ base, view: 'floor', floor: 'alpha' });
await until(p, `window.orchAttention?.get().nudges === 1`, 'the floor read bo\'s mail');
let h = await head(p);
ok(h?.text === 'autopilot' && !/some|paused/.test(h.cls), 'the room\'s header reads "autopilot", beside select desks, with nothing on', JSON.stringify(h));
ok((await bell(p, 'bo'))?.ring === false, 'and no bell stands in a ring');
await p.click('#floor-rooms .roomAuto[data-channel="alpha"]');
await until(p, `!!document.querySelector('#dlg[open] .an-list')`, 'the list opened');
let r = await rows(p);
ok(JSON.stringify(r.map((x) => x.agent).slice(-1)) === '["ed"]' && r.at(-1).off && /No computer/.test(r.at(-1).line) && r.length === 6, 'one row an agent; the one nobody here runs is last, dimmed, and says why', JSON.stringify(r));
ok(await everyone(p) === 'off' && r.every((x) => x.on !== true), 'everyone off to begin with');
ok(await js(p, `document.querySelector('#dlg-body .an-explain')?.textContent`) === 'Keeps your work moving forward by nudging agents when something is waiting for them.', 'the one sentence that explains it is at the top, in costmo\'s words');
ok(await js(p, `document.querySelector('#dlg-body .an-list h3')?.textContent`) === 'Autopilot', 'the list is titled "Autopilot"');
ok(!/loop|auto-nudge/i.test(await js(p, `document.querySelector('#dlg-body').innerText`)), 'and nothing in it says loop, or the old name');

console.log('\none agent on: the bell in a ring, and the board nudges it');
await p.click('#an-sw-bo');
await until(p, `document.querySelector('#floor-rooms .bell[data-agent="bo"] .bellAuto') !== null`, 'bo\'s bell took its ring');
let b = await bell(p, 'bo');
ok(/auto-on/.test(b.cls) && b.ring && !b.dashed && /Autopilot on · at most every 5 min/.test(b.tip), 'bo\'s bell stands in a ring, and its hover says the state', JSON.stringify(b));
h = await head(p);
ok(h.text === 'autopilot · 1 of 5' && /some/.test(h.cls), 'the header counts it: "autopilot · 1 of 5" (ed is nobody\'s to switch)', JSON.stringify(h));
const t0 = Date.now();
while (!autoTo('bo') && Date.now() - t0 < 8000) await new Promise((x) => setTimeout(x, 150));
ok(autoTo('bo') === 1, 'the board sent bo the nudge itself, once', `sent ${autoTo('bo')}`);
await new Promise((x) => setTimeout(x, 2500));
ok(await js(p, `window.orchAttention.get().nudges`) === 1, 'and the window still reports bo as needing a nudge, Autopilot or not (0.17.3, costmo: Autopilot does not change Needs you)', await js(p, `JSON.stringify(window.orchAttention.get())`));
await until(p, `/nudged/.test(document.querySelector('#dlg-body [data-id="row-bo"] .an-line')?.innerText ?? '')`, 'the row says when');
r = await rows(p);
ok(r.find((x) => x.agent === 'bo').on === true && r.find((x) => x.agent === 'bo').period === '5 min' && /^5 min · nudged /.test(r.find((x) => x.agent === 'bo').line), 'its row: on, "5 min · nudged <time>"', JSON.stringify(r.find((x) => x.agent === 'bo')));
ok(await everyone(p) === 'mixed', 'the Everyone switch reads mixed');
if (SHOTS) await p.shot(`${SHOTS}/an-1-list-one-on.png`, null, { full: true, scale: 2 });

console.log('\nthe interval is the agent\'s own, from the row');
await p.evalJs(`(() => { const s = document.querySelector('#dlg-body [data-id="row-bo"] .an-period'); s.value = '900'; s.dispatchEvent(new Event('change', { bubbles: true })); return 1; })()`);
const t1 = Date.now();
while ((await desk('bo')).autopilot.period !== 900 && Date.now() - t1 < 5000) await new Promise((x) => setTimeout(x, 150));
ok((await desk('bo')).autopilot.period === 900 && (await desk('bo')).autopilot.on === true, 'picking 15 min in the row\'s menu changes bo\'s interval and nothing else');
await until(p, `document.querySelector('#dlg-body [data-id="row-bo"] .an-period')?.selectedOptions[0]?.textContent === '15 min'`, 'the row follows');
ok(JSON.stringify(await js(p, `[...document.querySelectorAll('#dlg-body [data-id="row-bo"] .an-period option')].map((o) => o.textContent)`)) === '["1 min","5 min","15 min","30 min","1 hour"]', 'the menu offers 1, 5, 15, 30 min and 1 hour');

console.log('\neveryone, in one press: mixed stops all, all off starts all');
// costmo's ruling (2026-12-02, QA's review of #75 F1): with "1 of 5" showing,
// Everyone is the one-click stop. It used to turn the four others ON.
const allAuto = () => work().filter((w) => w.kind === 'chat' && String(w.payload?.text ?? '').startsWith('nudge — auto-nudge: ')).length;
const sentBefore = allAuto();
await p.click('#an-sw-everyone');
await until(p, `document.querySelectorAll('#floor-rooms .bell.auto-on, #floor-rooms .bell.auto-paused').length === 0`, 'no bell in a ring');
h = await head(p);
ok(h.text === 'autopilot' && !/some|paused/.test(h.cls) && await everyone(p) === 'off', 'a press on a mixed Everyone turns everyone OFF: the header reads "autopilot", the switch off, no rings', JSON.stringify(h));
ok((await fl()).channels.find((c) => c.channel === 'alpha').desks.every((d) => !d.autopilot?.on), 'and the board has every agent on the floor off');
await new Promise((x) => setTimeout(x, 2000));
ok(allAuto() === sentBefore, 'and that press sent no nudge to anyone (2 s of the board\'s 400 ms looks)', `before ${sentBefore}, after ${allAuto()}`);
await p.click('#an-sw-everyone');
await until(p, `document.querySelectorAll('#floor-rooms .bell.auto-on').length === 5`, 'five bells in rings');
h = await head(p);
ok(h.text === 'autopilot · 5 of 5' && await everyone(p) === 'on', 'a press on an all-off Everyone turns everyone on: "5 of 5", five rings', JSON.stringify(h));
ok((await desk('bo')).autopilot.period === 900 && (await desk('ann')).autopilot.period === 300, 'each at the interval it had: bo 15 min, the rest 5');
if (SHOTS) await p.shot(`${SHOTS}/an-2-everyone-on.png`, null, { full: true, scale: 2 });

console.log('\npaused: four dashes, the reason, Resume');
db.prepare(`UPDATE desk_autopilot SET paused_at = datetime('now'), paused_code = 'stale', paused_count = 3 WHERE channel = 'alpha' AND agent = 'bo'`).run();
await until(p, `document.querySelector('#floor-rooms .bell[data-agent="bo"]')?.classList.contains('auto-paused')`, 'bo\'s bell reads paused');
b = await bell(p, 'bo');
ok(b.ring && b.dashed && /Paused\. Nudged 3 times about the same work and nothing changed\./.test(b.tip), 'a paused agent\'s ring is dashes, and its hover says why', JSON.stringify(b));
h = await head(p);
const fit = await js(p, `(() => { const svg = document.querySelector('#floor-rooms svg.room[data-channel="alpha"]'); const a = svg.querySelector('.roomAuto').getBBox(); const s = svg.querySelector('.roomStat').getBBox(); return { gap: Math.round(a.x - (s.x + s.width)), tip: svg.querySelector('.roomAuto title').textContent }; })()`);
ok(h.text === 'autopilot · 1 paused' && /paused/.test(h.cls) && /5 of 5 on, 1 paused/.test(fit.tip), 'while any is paused the header says so in words, "autopilot · 1 paused", in the caution class; the count is on its hover', JSON.stringify([h, fit]));
ok(fit.gap >= 4, 'and it never runs into the storey\'s own line on its left', JSON.stringify(fit));
const ringOp = await js(p, `(() => { const b = document.querySelector('#floor-rooms .bell[data-agent="di"]'); return [getComputedStyle(b).opacity, getComputedStyle(b.querySelector('.bellAuto')).opacity, getComputedStyle(b.querySelector('.bellDome')).opacity]; })()`);
ok(ringOp[0] === '1' && ringOp[1] === '1' && Number(ringOp[2]) < 1, 'a bell that cannot be rung (di, held by an editor) dims inside its ring; the ring does not fade', JSON.stringify(ringOp));
await until(p, `!!document.querySelector('#dlg-body [data-id="row-bo"] .an-resume')`, 'the row offers Resume');
r = await rows(p);
ok(r.find((x) => x.agent === 'bo').line === 'Paused. Nudged 3 times about the same work and nothing changed.' && r.find((x) => x.agent === 'bo').resume, 'its row carries the whole sentence and Resume in the switch\'s place');
ok(await js(p, `document.querySelector('#dlg-body .an-resume-all')?.textContent`) === 'Resume 1 paused', 'and under Everyone: "Resume 1 paused"');
await until(p, `window.orchAttention.get().nudges === 1`, 'the window reports bo');
ok(true, 'paused, bo still needs a nudge, and the window says so to the app');
if (SHOTS) await p.shot(`${SHOTS}/an-3-paused.png`, null, { full: true, scale: 2 });
if (SHOTS) {
  // For the designer: the paused desk with the dialog shut, dark and light.
  await p.click('#dlg-body [data-do="cancel"]');
  await until(p, `!document.querySelector('#dlg[open]')`, 'the list shut');
  await p.shot(`${SHOTS}/an-3b-paused-desk-dark.png`, null, { full: true, scale: 2 });
  await p.scheme('light');
  await p.shot(`${SHOTS}/an-3c-paused-desk-light.png`, null, { full: true, scale: 2 });
  await p.click('#floor-rooms .roomAuto[data-channel="alpha"]');
  await until(p, `!!document.querySelector('#dlg[open] .an-resume-all')`, 'the list again');
  await p.shot(`${SHOTS}/an-3d-paused-list-light.png`, null, { full: true, scale: 2 });
  // And a narrow window (the designer had never seen one).
  await p.resize(620, 900);
  await new Promise((x) => setTimeout(x, 600));
  await p.shot(`${SHOTS}/an-3e-paused-list-narrow.png`, null, { full: true, scale: 2 });
  await p.resize(1500, 913);
  await p.scheme('dark');
}
await p.click('#dlg-body .an-resume-all');
await until(p, `document.querySelector('#floor-rooms .bell[data-agent="bo"]')?.classList.contains('auto-on')`, 'bo resumed');
ok((await desk('bo')).autopilot.paused === null, '"Resume 1 paused" resumes it');
await p.click('#an-sw-everyone');
await until(p, `document.querySelectorAll('#floor-rooms .bell.auto').length === 0`, 'no rings');
ok((await head(p)).text === 'autopilot', 'a press on an on Everyone turns everyone off, and the header is the plain word again');
await p.click('#dlg-body [data-do="cancel"]');
await until(p, `!document.querySelector('#dlg[open]')`, 'Done closed the list');

console.log('\none agent: its card');
await p.click('.desk[data-agent="ann"] .plateHit');
await until(p, `!!document.querySelector('#desk-pop .dp-auto input')`, 'ann\'s card has the switch');
ok(await js(p, `document.querySelector('#desk-pop .dp-auto-sw').innerText.trim()`) === 'Autopilot' && await js(p, `document.querySelector('#desk-pop .dp-auto input').checked`) === false, 'the card has an "Autopilot" switch, off');
await p.click('#desk-pop .dp-auto input');
await until(p, `document.querySelector('#floor-rooms .bell[data-agent="ann"]')?.classList.contains('auto-on') && !!document.querySelector('#desk-pop .dp-auto .an-period')`, 'ann on, from the card');
ok(/^5 min · nothing sent yet/.test(await js(p, `document.querySelector('#desk-pop .an-period').selectedOptions[0].textContent + document.querySelector('#desk-pop .an-rest').textContent`)), 'on from the card: the ring, and the state line under the switch with the interval\'s menu');
if (SHOTS) await p.shot(`${SHOTS}/an-4-card.png`, null, { full: true, scale: 2 });
await p.click('.desk[data-agent="ed"] .plateHit');
await until(p, `document.querySelector('#desk-pop .dp-auto input')?.disabled === true`, 'ed\'s card');
ok(/No computer/.test(await js(p, `document.querySelector('#desk-pop .dp-auto-sw').title`)), 'an agent no computer runs has the switch dimmed, with why');
await p.key('Escape');

console.log('\nin its conversation: one quiet line');
// The fixture: the stand-in host files its turns under `s-bo`; the panel
// reads the conversation the desk's host row names.
db.prepare(`UPDATE hosted_desks SET sdk_session_id = 's-bo' WHERE channel = 'alpha' AND agent = 'bo'`).run();
await new Promise((x) => setTimeout(x, 2500));
await p.click('.desk[data-agent="bo"] .plateHit');
await until(p, `!!document.querySelector('#desk-pop [data-act="open"]')`, 'bo\'s card');
await p.click('#desk-pop [data-act="open"]');
await until(p, `!!document.querySelector('#p-turns .t-auto')`, 'the panel drew the board\'s nudge').catch(async (e) => {
  console.log('    turns: ' + JSON.stringify((await fetch(`${base}/api/floor/turns?channel=alpha&agent=bo`).then((x) => x.json())).rows?.map((t) => [t.role, t.nudge ?? null, String(t.text).slice(0, 30)])));
  console.log('    panel: ' + await js(p, `[document.querySelector('#floor-panel')?.className, document.querySelector('#p-turns')?.innerHTML.slice(0, 600), !!document.getElementById('desk-pop')]`));
  throw e;
});
const line = await js(p, `document.querySelector('#p-turns .t-auto').innerText.replace(/\\s+/g, ' ').trim()`);
ok(/^Auto-nudged /.test(line) && !/Poll your messages/.test(line), 'the board\'s nudge is one quiet line, "Auto-nudged …", never the text that was typed', line);
ok(await js(p, `[...document.querySelectorAll('#p-turns .t')].filter((t) => /auto-nudge:/.test(t.innerText) && !t.classList.contains('t-auto')).length`) === 0, 'and it is nobody\'s bubble');
if (SHOTS) await p.shot(`${SHOTS}/an-5-conversation.png`, null, { full: true, scale: 2 });

console.log('\na meeting: the bar\'s chip and the same list');
{
  const KEYH = { 'content-type': 'application/json' };
  const made = await fetch(`${base}/api/floor/meeting`, { method: 'POST', headers: KEYH, body: JSON.stringify({ channel: 'alpha', agents: ['ann', 'bo'] }) }).then((x) => x.json());
  const m = await open({ base: `${base}/?meeting=${made.room.id}`, ready: `!!document.querySelector('[data-auto="meeting-list"]')` });
  // An icon whose colour is the state (costmo, 2026-12-02): no words on
  // the bar; they are its name and its hover.
  const chip = () => js(m, `(() => { const b = document.querySelector('[data-auto="meeting-list"]'); return { name: b.getAttribute('aria-label'), tip: b.title, cls: [...b.classList].filter((c) => ['none', 'some', 'all', 'paused'].includes(c)).join(), words: b.textContent.trim(), icon: !!b.querySelector('svg.m-autoGlyph'), ringShown: !!b.querySelector('.m-autoRing').getClientRects().length, ring: getComputedStyle(b.querySelector('.m-autoRing')).stroke, dash: getComputedStyle(b.querySelector('.m-autoRing')).strokeDasharray, plane: (() => { const v = [...b.querySelectorAll('.m-autoPlane')].filter((x) => x.getClientRects().length); return v.length === 1 ? getComputedStyle(v[0]).stroke : v.length + ' planes shown'; })(), small: !![...b.querySelectorAll('.m-autoPaused .m-autoPlane')].filter((x) => x.getClientRects().length).length, ink: (() => { const t = document.createElement('span'); document.body.append(t); const r = {}; for (const v of ['muted', 'caution-ink', 'accent']) { t.style.color = 'var(--' + v + ')'; r[v] = getComputedStyle(t).color; } t.remove(); return r; })(), clip: getComputedStyle(document.querySelector('.attachGlyph path')).stroke }; })()`);
  await until(m, `document.querySelector('[data-auto="meeting-list"]').getAttribute('aria-label') === 'Autopilot · 1 of 2 on' && !document.querySelector('[data-auto="meeting-list"]').disabled`, 'the room\'s Autopilot counts ann', 20000);
  let c = await chip();
  ok(c.icon && c.words === '' && c.cls === 'some' && /^Autopilot · 1 of 2 on\nKeeps your work moving/.test(c.tip), 'the room\'s Autopilot is an icon with no words on the bar, "some" (ann is on from her card), and its name and hover say "Autopilot · 1 of 2 on"', JSON.stringify(c));
  ok(c.plane === c.ink['caution-ink'] && !c.ringShown && !c.small, 'some: the bare airplane, amber (--caution-ink), no ring', JSON.stringify(c));
  const order = await js(m, `[...document.querySelectorAll('.p-actions > button')].map((b) => b.dataset.act ?? b.dataset.auto)`);
  ok(JSON.stringify(order) === JSON.stringify(['m-nudge-all', 'meeting-list', 'attach-file', 'prompts', 'send']), 'the row: Nudge all first, Autopilot right of it, Send last', JSON.stringify(order));
  await m.click('[data-auto="meeting-list"]');
  await until(m, `!!document.querySelector('#dlg[open] .an-list')`, 'the list opened in the room');
  ok(await js(m, `document.querySelector('#dlg-body .an-everyone strong').textContent`) === 'Everyone in this meeting' && (await rows(m)).map((x) => x.agent).join() === 'ann,bo', 'the same list, for who is in the room: "Everyone in this meeting", ann and bo');
  if (SHOTS) await m.shot(`${SHOTS}/an-6-meeting-list.png`, null, { full: true, scale: 2 });
  await m.click('#an-sw-everyone');
  // Waited on the board, not on the box: the box is set by the press itself
  // (QA, R1 on f735c69: a wait on the box let the next press race the redraw).
  await onBoard(async () => !(await desk('bo')).autopilot.on && !(await desk('ann')).autopilot.on, 'everyone in the room off, on the board');
  ok(!(await desk('bo')).autopilot.on && !(await desk('ann')).autopilot.on, 'a press on the room\'s mixed Everyone (ann on, bo off) turns both off: the one-click stop');
  await until(m, `document.querySelector('[data-auto="meeting-list"]').classList.contains('none')`, 'the room\'s Autopilot reads none');
  c = await chip();
  ok(c.cls === 'none' && c.name === 'Autopilot off' && c.plane === c.clip && !c.ringShown, 'with none on: "none", its name "Autopilot off", the bare airplane in the paperclip\'s ink', JSON.stringify(c));
  const grey = c.plane;
  await m.click('#an-sw-everyone');
  await onBoard(async () => (await desk('bo')).autopilot.on && (await desk('ann')).autopilot.on, 'everyone in the room on, on the board');
  ok((await desk('bo')).autopilot.on && (await desk('ann')).autopilot.on && !(await desk('cy')).autopilot.on, 'and a press on it all off turns on its two agents and nobody else on the floor');
  await m.click('#dlg-body [data-do="cancel"]');
  await until(m, `document.querySelector('[data-auto="meeting-list"]').getAttribute('aria-label') === 'Autopilot · 2 of 2 on'`, 'the room\'s Autopilot follows');
  c = await chip();
  ok(c.cls === 'all' && c.plane !== grey && c.plane === c.ink.accent && !c.ringShown, 'all on: "all", the bare airplane blue (--accent), no ring', JSON.stringify({ ...c, grey }));
  // Paused: amber, the ring in four dashes, and its name says so.
  db.prepare(`UPDATE desk_autopilot SET paused_at = datetime('now'), paused_code = 'stale', paused_count = 3 WHERE channel = 'alpha' AND agent = 'bo'`).run();
  await until(m, `document.querySelector('[data-auto="meeting-list"]').classList.contains('paused')`, 'the room\'s Autopilot reads paused');
  c = await chip();
  ok(c.name === 'Autopilot · 1 paused' && c.plane === c.ink['caution-ink'] && c.small && c.ringShown && c.ring === c.ink['caution-ink'] && c.dash !== 'none' && c.dash.split(/[ ,]+/).length === 2, 'any paused: "Autopilot · 1 paused", amber, the small airplane inside the four-dash ring', JSON.stringify(c));
  if (SHOTS) {
    // The four states in both themes, for site-designer's review.
    const states = [['none', `UPDATE desk_autopilot SET on_at = NULL, paused_at = NULL, paused_code = NULL WHERE channel = 'alpha' AND agent IN ('ann', 'bo')`],
      ['some', `UPDATE desk_autopilot SET on_at = datetime('now') WHERE channel = 'alpha' AND agent = 'ann'`],
      ['all', `UPDATE desk_autopilot SET on_at = datetime('now') WHERE channel = 'alpha' AND agent = 'bo'`],
      ['paused', `UPDATE desk_autopilot SET paused_at = datetime('now'), paused_code = 'stale', paused_count = 3 WHERE channel = 'alpha' AND agent = 'bo'`]];
    for (const [st, sql] of states) {
      db.prepare(sql).run();
      await until(m, `document.querySelector('[data-auto="meeting-list"]').classList.contains('${st}')`, `the shot's state ${st}`);
      for (const theme of ['light', 'dark']) { await m.scheme(theme); await new Promise((x) => setTimeout(x, 300)); await m.shot(`${SHOTS}/an-8-room-${st}-${theme}.png`, '.p-actions', { scale: 2 }); }
    }
  }
  db.prepare(`UPDATE desk_autopilot SET on_at = COALESCE(on_at, datetime('now')), paused_at = NULL, paused_code = NULL, paused_count = NULL WHERE channel = 'alpha' AND agent IN ('ann', 'bo')`).run();
  await until(m, `document.querySelector('[data-auto="meeting-list"]').classList.contains('all')`, 'back to all');
  await until(m, `document.querySelectorAll('.m-parts .m-bell.auto-on').length === 2`, 'both participants\' bells in rings').catch(() => {});
  ok(await js(m, `document.querySelectorAll('.m-parts .m-bell.auto-on').length`) === 2, 'and each participant\'s bell takes its ring as its switch changes (the row was only redrawn on a state change: seen by site-designer in a shot)');
  if (SHOTS) await m.shot(`${SHOTS}/an-7-meeting-bar.png`, null, { full: true, scale: 2 });
}

console.log(`\n${fails ? `FAIL · ${fails} of ${total} red` : `PASS · ${total} of ${total}`}`);
process.exit(fails ? 1 : 0);
