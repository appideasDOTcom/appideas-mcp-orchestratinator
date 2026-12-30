// host-preload.mjs, and then the add-on suites' own HOME as USERPROFILE.
// host-preload takes HOME only when it names "host-fixture"; test:addon-both's
// fixture is data/addon-both-<pid>, so its hosts would read WIN_SUITE_HOME's
// ~/.claude.json and not the one the suite wrote. Either is safe; this is right.
// The same for the seats suite, and the update suite's "#!/usr/bin/env node"
// stand-ins (docker, claude) run as node (OR-205).
// core-windows, 0.20 add-ons round.
import cp from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { promisify } from 'node:util';
import { closeSync, openSync, readSync } from 'node:fs';
const kit = process.env.WIN_KIT;
if (!kit) throw new Error('WIN_KIT is not set: start this through run-host-suite.mjs');
await import(new URL(`file:///${kit.replace(/\\/g, '/')}/host-preload.mjs`).href);
if (/[\\/](addon-both|seats-fixture)-\d+[\\/]home$/.test(process.env.HOME ?? '')) process.env.USERPROFILE = process.env.HOME;
const nodeScript = (f) => {
  if (!/orch-update-\d+[\\/]bin[\\/](docker|claude)$/.test(String(f))) return false;
  try { const h = openSync(f, 'r'), b = Buffer.alloc(20); readSync(h, b, 0, 20, 0); closeSync(h); return b.toString().startsWith('#!/usr/bin/env node'); } catch { return false; }
};
const { spawn, execFile } = cp;
cp.spawn = (f, a, o) => (nodeScript(f) ? spawn(process.execPath, [f, ...(a ?? [])], { windowsHide: true, ...o }) : spawn(f, a, o));
cp.execFile = (f, a, ...rest) => (nodeScript(f) ? execFile(process.execPath, [f, ...(a ?? [])], ...rest) : execFile(f, a, ...rest));
cp.execFile[promisify.custom] = (f, a, o) => new Promise((res, rej) => {
  cp.execFile(f, a, o, (e, stdout, stderr) => (e ? rej(Object.assign(e, { stdout, stderr })) : res({ stdout, stderr })));
});
syncBuiltinESMExports();
