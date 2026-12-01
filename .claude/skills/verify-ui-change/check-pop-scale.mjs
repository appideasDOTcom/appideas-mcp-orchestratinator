#!/usr/bin/env node
/**
 * A popout's desk holds its size while two floor windows of different widths
 * are open (costmo, 2026-11-29: a detached desk "flashing slightly larger,
 * then smaller" in the desktop app).
 *
 * Every floor window measured its desk size at each draw (its 2 s poll) and
 * wrote it to localStorage['orch.deskScale'] when the stored value was not
 * its own. With two floor windows of different widths, each rewrote the
 * other's value at every poll, and each write is a `storage` event that
 * redraws the popout's desk at the new size: the desk flipped between the
 * two on the windows' poll timing. Now a floor window writes only when its
 * own measurement changes (it opened, or was resized), so the last floor
 * window opened or resized sets the size and nothing flips.
 *
 *   run-check-pop-scale.sh <dir>     # the fixture, the check, and cleanup
 */
import { open, attach } from './drive.mjs';

const base = process.argv[2] ?? 'http://localhost:8934';
const CH = 'lab';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const ok = (cond, msg, extra = '') => {
  console.log(`  ${cond ? '✓' : '✗'} ${msg}${cond || !extra ? '' : `  (${extra})`}`);
  if (!cond) fails++;
};
const deskW = (pop) => pop.evalJs(`document.querySelector('.p-deskslot svg.popdesk')?.style.width ?? ''`);
const roomW = (page) => page.evalJs(`Math.round(document.querySelector('#floor-rooms svg.room')?.getBoundingClientRect().width ?? 0)`);
/** The widths the popout's desk was drawn at, sampled every 100 ms, and how often it changed. */
async function sample(pop, ms) {
  const seen = [];
  let changes = 0;
  for (const until = Date.now() + ms; Date.now() < until;) {
    const w = await deskW(pop);
    if (seen.length && seen[seen.length - 1] !== w) changes++;
    seen.push(w);
    await sleep(100);
  }
  return { changes, widths: [...new Set(seen)] };
}

const a = await open({ base, view: 'floor', floor: CH });
await a.resize(1500, 1000);
await a.click(`#floor-rooms .desk[data-agent="bo"] .deskHit`);
await a.waitFor(`document.querySelector('#floor-panel')?.dataset.agent === 'bo'`);
await a.press('#floor-panel [data-act="detach"]');
const pop = await attach((u) => u.includes('popout=1') && u.includes('agent=bo'));
await pop.waitFor(`document.querySelector('.p-deskslot svg.popdesk')?.style.width`);
await pop.resize(440, 980);
await sleep(1500);

console.log('\none floor window: the desk holds');
const one = await sample(pop, 5000);
ok(one.changes === 0, `no change in 5 s (${one.widths.join(', ')})`, `${one.changes} changes`);

console.log('\na second floor window, narrower');
const b = await open({ base, view: 'floor', floor: CH });
await b.resize(800, 1000);
await sleep(2500);
const wa = await roomW(a), wb = await roomW(b);
ok(wa > 0 && wb > 0 && wa !== wb, `the fixture: the two windows draw rooms of different widths (${wa}px, ${wb}px)`);
const two = await sample(pop, 12000);
ok(two.changes === 0, `the popout's desk holds its size over 12 s of both windows polling (${two.widths.join(', ')})`, `${two.changes} changes`);

console.log('\nresizing a floor window still resizes the popout’s desk');
const before = await deskW(pop);
await a.evalJs(`window.__resized = 0; addEventListener('resize', () => window.__resized++); 1`);
await a.resize(1400, 1000);
// A headless tab behind another gets no `resize` from the emulated metrics
// (measured: 0 events), so the check sends the one a real window sends. What
// the page does with it is the page's own handler.
await a.evalJs(`window.__resized || dispatchEvent(new Event('resize')); 1`);
await sleep(2500);
const rz = await a.evalJs(`window.__resized`);
ok(rz > 0, `the fixture: the floor window had a resize event (${rz}; room ${await roomW(a)}px, stored ${await a.evalJs(`localStorage.getItem('orch.deskScale')`)})`);
const after = await deskW(pop);
ok(after !== before, `the desk followed the window resized (${before} → ${after})`);
const settled = await sample(pop, 6000);
ok(settled.changes === 0, `and holds there (${settled.widths.join(', ')})`, `${settled.changes} changes`);

for (const p of [pop, b, a]) { try { await p.close(); } catch { /* gone */ } }
console.log(fails ? `\n${fails} ✗ · FAIL` : '\nPASS');
process.exit(fails ? 1 : 0);
