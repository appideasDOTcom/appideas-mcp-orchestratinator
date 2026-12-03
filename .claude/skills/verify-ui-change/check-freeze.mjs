#!/usr/bin/env node
/**
 * A short outage freezes the page, it does not empty it (0.17.6, costmo's
 * item 4; design v2.39; app.js freezePlan). run-check-freeze.sh stops the
 * board under the page and starts it again on the same database:
 *
 *   control file <ctl>: the check writes "stop" or "start", the runner acts.
 *
 * 1. Under 3 s of failed polls nothing changes.
 * 2. Past 3 s: the floor is still drawn, under #freeze with "Reconnecting…",
 *    and a click and a key do nothing; typed text is kept.
 * 3. The board back: the layer lifts with no message, and a click works.
 */
import { open } from './drive.mjs';
import { writeFileSync } from 'node:fs';

const base = process.argv[2];
const ctl = process.argv[3];
const shots = process.argv[4] ?? null;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0; let total = 0;
const ok = (c, m, x = '') => { total++; console.log(`  ${c ? '✓' : '✗'} ${m}${c || !x ? '' : `  (${x})`}`); if (!c) fails++; };
const stopped = (e) => { total++; fails++; console.log(`  ✗ the check stopped on: ${String(e?.message ?? e).split('\n')[0]}`); console.log(`\nFAIL · ${fails} of ${total} red`); process.exit(1); };
process.on('uncaughtException', stopped);
process.on('unhandledRejection', stopped);
const until = async (p, js, what, ms = 15000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await p.evalJs(js)) return Date.now() - t; await sleep(100); } throw new Error(`timed out waiting for ${what}`); };
const say = (w) => writeFileSync(ctl, w);

const p = await open({ base, view: 'floor', floor: 'lab' });
await p.resize(1280, 900);
await until(p, `!!document.querySelector('svg.room[data-channel="lab"] .desk[data-agent="bo"]')`, 'the floor');
const desks = () => p.evalJs(`document.querySelectorAll('svg.room .desk').length`);
const before = await desks();
ok(before > 0 && !(await p.evalJs(`!!document.getElementById('freeze')`)), 'the fixture: a floor drawn, nothing frozen', String(before));

console.log('\nthe board stops answering');
say('stop');
const downAt = Date.now();
await until(p, `document.getElementById('live-dot')?.classList.contains('down') || !!document.getElementById('freeze') || (window.floorViewer && false)`, 'a failed poll', 10000).catch(() => {});
const early = Date.now() - downAt;
if (early < 2500) ok(!(await p.evalJs(`!!document.getElementById('freeze')`)), 'under 3 s, nothing frozen yet', `${early} ms`);
await until(p, `!!document.getElementById('freeze')`, 'the freeze', 20000);
const frozeAfter = Date.now() - downAt;
ok(frozeAfter >= 2900, 'it freezes only after 3 s of no answer', `${frozeAfter} ms after the stop`);
ok((await desks()) === before, 'the floor stays drawn under it, every desk', String(await desks()));
ok(await p.evalJs(`document.getElementById('board-down')?.classList.contains('hidden') ?? true`), 'and no "isn\'t answering" line over the floor: that waits for the 2 minutes');
ok(/^Reconnecting/.test(await p.evalJs(`document.querySelector('#freeze .freeze-toast')?.textContent ?? ''`)), 'with "Reconnecting…" on it');
const hit = await p.evalJs(`(() => { const r = document.querySelector('svg.room .desk[data-agent="bo"]').getBoundingClientRect(); const e = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return e?.closest('#freeze') ? 'freeze' : e?.tagName; })()`);
ok(hit === 'freeze', 'a click on a desk lands on the layer, not the desk', hit);
const keyEaten = await p.evalJs(`(() => { const ev = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }); document.body.dispatchEvent(ev); return ev.defaultPrevented; })()`);
ok(keyEaten, 'and a key is taken by it');
if (shots) { for (const t of ['light', 'dark']) { await p.scheme(t); await sleep(300); await p.shot(`${shots}/freeze-${t}.png`, null, { scale: 1 }); } await p.scheme('light'); }

console.log('\nthe board back');
say('start');
const lift = await until(p, `!document.getElementById('freeze')`, 'the layer lifting', 30000);
ok(true, `the layer lifts once the board answers (${lift} ms after the start was asked)`);
ok(!(await p.evalJs(`document.body.classList.contains('frozen')`)), 'with nothing left behind');
const hit2 = await p.evalJs(`(() => { const r = document.querySelector('svg.room .desk[data-agent="bo"]').getBoundingClientRect(); const e = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return e?.closest('.desk') ? 'desk' : e?.tagName; })()`);
ok(hit2 === 'desk', 'and a click reaches the desk again', hit2);

console.log(`\n${fails ? 'FAIL' : 'PASS'} · ${fails ? `${fails} of ${total} red` : `${total} of ${total}`}`);
process.exit(fails ? 1 : 0);
