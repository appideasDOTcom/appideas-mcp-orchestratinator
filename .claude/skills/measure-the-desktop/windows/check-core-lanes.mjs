#!/usr/bin/env node
// check-core.mjs --all on Windows, its suites in four lanes side by side: about
// 7 minutes with the real-agent probe, 6 without, where one lane takes 15.
//
//   node .claude\skills\measure-the-desktop\windows\check-core-lanes.mjs [commit] [--patch <file>] [--no-probe]
//
// Two suites on one port are never in two lanes, and it stops before it starts if they are: floor and admin share 8897
// (side by side, floor read the other's board and was red with a 401), auth
// and board-log 8898, traffic and rename 8905. A new suite goes in a lane here
// and in check-core's own list. Each lane's folder is kept, a log a suite.
// Exit 0 = every lane passed. core-windows, 0.20.7, 2026-12-30.
import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

if (process.platform !== 'win32') { console.error('This is the Windows check; on a Mac run the suites themselves.'); process.exit(2); }
const args = process.argv.slice(2), check = join(dirname(fileURLToPath(import.meta.url)), 'check-core.mjs');
const LANES = [[], ['--only', 'floor,admin'], ['--only', 'service,autopilot'], ['--only', 'auth,board-log,old-boards,markdown,plugin']];
// The port each suite takes when it is told none, read from the suites beside this file.
const FIRST = ['traffic', 'smoke', 'rename', 'claude', 'addons', 'addon-signin', 'addon-host', 'addon-both'], TESTS = join(dirname(check), '..', '..', '..', '..', 'test'), taken = new Map();
LANES.forEach((lane, i) => (lane[1]?.split(',') ?? FIRST).forEach((name) => {
  const file = join(TESTS, `${name}.mjs`), port = existsSync(file) && /_PORT \?\? (\d+)/.exec(readFileSync(file, 'utf8'))?.[1];
  if (!port) return;
  if (taken.has(port) && taken.get(port).i !== i) { console.error(`${name} and ${taken.get(port).name} both use port ${port}: put them in one lane`); process.exit(2); }
  taken.set(port, { i, name });
}));
const started = Date.now();
const codes = await Promise.all(LANES.map((lane) => new Promise((done) => {
  const p = spawn(process.execPath, [check, ...args, ...lane, '--keep'], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  for (const s of [p.stdout, p.stderr]) s.on('data', (d) => { out += d; });
  p.on('close', (code) => { console.log(`--- ${lane[1] ?? 'traffic, smoke, rename, claude, the add-on suites, the probe'} (${Math.round((Date.now() - started) / 1000)} s)\n${out.trim()}\n`); done(code); });
})));
const bad = codes.filter((c) => c !== 0).length;
console.log(bad ? `RED: ${bad} of ${LANES.length} lanes. Run a red suite again alone (--only) before believing it.` : `PASS: all ${LANES.length} lanes`);
process.exit(bad ? 1 : 0);
