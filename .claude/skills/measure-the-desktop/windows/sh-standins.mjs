// Runs a suite's "#!/bin/sh" stand-ins on Windows, where nothing reads a
// script's first line: a file that begins so is started under Git's sh. A
// preload, so neither the suite nor the product changes:
//
//   NODE_OPTIONS="--import=file:///C:/…/sh-standins.mjs" node test/claude.mjs
//
// Only spawn and execFile, which is what host/claude.js starts things with.
// It is a way to read a row on the PC before the Mac does, never in place of
// the Mac's run. Measured 2026-12-12 on test:claude: 144 green, 6 red that want a POSIX path.
import cp from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { promisify } from 'node:util';
import { openSync, readSync, closeSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const SH = process.env.ORCH_SH || 'C:/Program Files/Git/usr/bin/sh.exe';
const isSh = (file) => {
  try {
    const fd = openSync(file, 'r'), b = Buffer.alloc(9);
    try { readSync(fd, b, 0, 9, 0); } finally { closeSync(fd); }
    return b.toString() === '#!/bin/sh';
  } catch { return false; }
};
// A stand-in started by a bare name ("open") is found on PATH, whose folders
// a suite may have joined with ':' (a drive's own colon kept); Windows itself would want an extension.
const standIn = (file, o) => {
  if (/[\\/]/.test(file)) return isSh(file) ? file : null;
  const path = String(o?.env?.PATH ?? process.env.PATH ?? '');
  for (const dir of path.split(/;|(?<!(?:^|[;:])[A-Za-z]):/)) if (dir && isSh(join(dir, file))) return join(dir, file);
  return null;
};
if (process.platform === 'win32') {
  if (!existsSync(SH)) throw new Error(`no sh at ${SH}: set ORCH_SH to Git's sh.exe`);
  const { spawn, execFile } = cp;
  cp.spawn = (f, a, o) => { const s = standIn(f, o); return s ? spawn(SH, [s, ...(a ?? [])], o) : spawn(f, a, o); };
  cp.execFile = (f, a, ...rest) => { const s = standIn(f, rest[0]); return s ? execFile(SH, [s, ...(a ?? [])], ...rest) : execFile(f, a, ...rest); };
  // host/claude.js uses promisify(execFile), whose { stdout, stderr } comes
  // from this symbol and not from the function.
  cp.execFile[promisify.custom] = (f, a, o) => new Promise((res, rej) => {
    cp.execFile(f, a, o, (e, stdout, stderr) => (e ? rej(Object.assign(e, { stdout, stderr })) : res({ stdout, stderr })));
  });
  syncBuiltinESMExports();
}
