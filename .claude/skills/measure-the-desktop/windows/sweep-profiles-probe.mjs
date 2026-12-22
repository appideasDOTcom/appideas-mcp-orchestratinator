#!/usr/bin/env node
// Does verify-ui-change/drive.mjs's sweepProfiles take away an old orch-cdp
// profile no process names, and keep one a running process names? Plants a
// two-day-old pair in tmpdir, holds one with a Node child that names it, runs
// the file's own sweep and removes what it planted (its child by its handle).
//   node sweep-profiles-probe.mjs <drive.mjs>   -> {"gone_removed":true,"live_kept":true}
// core-windows, 0.19.11: before the fix both read false/true on Windows.
import fs from 'node:fs'; import { join } from 'node:path'; import { tmpdir } from 'node:os'; import { spawn, execFileSync } from 'node:child_process';
const file = process.argv[2]; const src = fs.readFileSync(file, 'utf8');
const grab = (name) => src.match(new RegExp(`function ${name}\\([\\s\\S]*?\\n}\\n`))[0];
const body = grab('sweepProfiles') + (src.includes('function runningCommands') ? grab('runningCommands') : '');
const { readdirSync, statSync, rmSync } = fs;
const sweep = new Function('readdirSync', 'statSync', 'rmSync', 'join', 'tmpdir', 'execFileSync', `${body}; return sweepProfiles;`)(readdirSync, statSync, rmSync, join, tmpdir, execFileSync);
const stamp = Date.now().toString(36), gone = join(tmpdir(), `orch-cdp-probe-gone-${stamp}`), live = join(tmpdir(), `orch-cdp-probe-live-${stamp}`);
for (const d of [gone, live]) { fs.mkdirSync(d); fs.writeFileSync(join(d, 'x'), 'x'); const t = new Date(Date.now() - 2 * 86400e3); fs.utimesSync(d, t, t); }
const holder = spawn(process.execPath, ['-e', 'setTimeout(()=>{},20000)', '--', `--user-data-dir=${live}`], { stdio: 'ignore', windowsHide: true });
await new Promise((r) => setTimeout(r, 1000));
sweep();
const out = { gone_removed: !fs.existsSync(gone), live_kept: fs.existsSync(live) };
holder.kill(); await new Promise((r) => setTimeout(r, 500));
for (const d of [gone, live]) fs.rmSync(d, { recursive: true, force: true });
console.log(JSON.stringify(out));
