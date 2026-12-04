#!/usr/bin/env node
/**
 * Shots of the Needs you and Meetings windows (0.17.7) and the floor's head,
 * at the widths site-designer reviews them at, light and dark, for a design
 * review. It drives nothing: point it at a board with something on it (the
 * mobile scratch board's hop, seeded as mobile-scratch-board's SKILL.md says).
 *
 *   ORCH_CDP_PORT=9331 node --experimental-websocket shot-listwin.mjs <base> <out-dir> [floor]
 *
 * <base> is the board as the page is served (a hop for a relayed owner);
 * [floor] is the floor whose head is shot (default web-team, the seed's).
 * Prints each window's title and its first words, then writes
 * <kind>-<width>-<scheme>.png into <out-dir>.
 */
import { open } from './drive.mjs';

const [base, out, floorName = 'web-team'] = process.argv.slice(2);
if (!base || !out) { console.error('usage: shot-listwin.mjs <base> <out-dir> [floor]'); process.exit(2); }
const shots = [
  ['needs', 1100, 720, 'light'], ['needs', 1100, 720, 'dark'], ['needs', 420, 800, 'light'], ['needs', 800, 720, 'light'], ['needs', 1900, 700, 'light'],
  ['meetings', 440, 640, 'light'], ['meetings', 440, 640, 'dark'], ['floor', 1300, 600, 'light'], ['floor', 1300, 600, 'dark'],
];
for (const [kind, w, h, scheme] of shots) {
  const p = await open({ base: kind === 'floor' ? `${base}/?floor=${encodeURIComponent(floorName)}` : `${base}/?${kind}=1`, ready: `document.readyState === 'complete'` });
  await p.resize(w, h, { dpr: 1 });
  await p.scheme(scheme);
  // Two polls, so the payload is drawn and the earlier list has been read.
  await new Promise((r) => setTimeout(r, 3500));
  const said = await p.evalJs(`JSON.stringify([document.title, (document.getElementById('listwin')?.innerText ?? document.querySelector('.panel-floor .panel-head')?.innerText ?? '').replace(/\\s+/g, ' ').slice(0, 160)])`);
  console.log(kind, w, scheme, said);
  await p.shot(`${out}/${kind}-${w}-${scheme}.png`, kind === 'floor' ? '.panel-floor .panel-head' : null, { scale: 1, full: kind !== 'floor' });
  await p.close();
}
process.exit(0);
