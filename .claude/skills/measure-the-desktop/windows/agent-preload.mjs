// test:agent's own stand-in (data/agent-fixture-*/…, "#!/usr/bin/env node") run as node: Windows does not read that line.
// From a scratch copy, ORCH_* and CLAUDE* unset: node --import=file:///<this file> test/agent.mjs      (core-windows, 0.20.7)
import cp from 'node:child_process'; import { syncBuiltinESMExports } from 'node:module'; import { readFileSync } from 'node:fs';
const mine = (f) => { if (!/agent-fixture-\d+/.test(String(f)) || /\.(exe|cmd)$/i.test(String(f))) return false; try { return readFileSync(f, 'utf8').startsWith('#!/usr/bin/env node'); } catch { return false; } };
const { spawn, execFile } = cp;
cp.spawn = (f, a, o) => (mine(f) ? spawn(process.execPath, [f, ...(a ?? [])], { windowsHide: true, ...o }) : spawn(f, a, o));
cp.execFile = (f, a, ...r) => (mine(f) ? execFile(process.execPath, [f, ...(a ?? [])], ...r) : execFile(f, a, ...r));
syncBuiltinESMExports();
