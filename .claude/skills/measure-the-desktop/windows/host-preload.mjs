// What keeps a host suite off the operator's screen and out of their files on
// Windows. Loaded by check-host.mjs into the suite, its board and its hosts
// (NODE_OPTIONS=--import=…); never run a host suite there without it:
//   - Node's home on Windows is USERPROFILE, not the HOME the suite sets, so
//     without this every host reads and writes the operator's ~/.claude.json.
//   - The host ignores ORCH_TERMINAL on Windows, so the "Open in Claude" rows
//     open a real Windows Terminal (2026-12-16, four minutes on the screen).
// A "#!/bin/sh … exec node x.cjs" stand-in is started as node itself, so its
// pid is the one the host holds; any other sh stand-in runs under Git's sh.
// Only programs with no window may start; every other name reads as not
// installed and is written to WIN_SUITE_REFUSED. `sleep` is allowed because
// the suite starts one and dies without it.
import cp from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { promisify } from 'node:util';
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { delimiter, join } from 'node:path';

const safe = process.env.WIN_SUITE_HOME;
if (!safe) throw new Error('WIN_SUITE_HOME is not set: start this through check-host.mjs');
const SH = process.env.ORCH_SH || 'C:/Program Files/Git/usr/bin/sh.exe';
// test:addon-both's fixture is data/addon-both-<pid>: its HOME too.
process.env.USERPROFILE = /host-fixture|[\\/]addon-both-\d+[\\/]home$/.test(process.env.HOME ?? '') ? process.env.HOME : safe;
mkdirSync(process.env.USERPROFILE, { recursive: true });

const QUIET = new Set(['node', 'taskkill', 'where', 'ps', 'git', 'sleep']);
const shows = (f, a) => {
  const n = String(f).split(/[\\/]/).pop().toLowerCase().replace(/\.exe$/, '');
  // host/deskjob.js's helper is the one PowerShell with no window that is
  // sent encoded: it is let through by its own class name (0.19.9 P18).
  if (n === 'powershell' && deskJob(a)) return false;
  // The suite's own claude.cmd stand-in, which host/plan.js starts through
  // cmd.exe with no window (0.19.9): only one inside the suite's fixture.
  if (n === 'cmd' && (a ?? [])[0] === '/d' && /host-fixture[^"]*[\\/]npm-only[\\/]bin[\\/]claude\.cmd/i.test(String((a ?? [])[3] ?? ''))) return false;
  // A name holding a NUL byte starts nothing: Node refuses it at once, and
  // that refusal is what the suite's row reads (0.19.9).
  if (String(f).includes('\0')) return false;
  if (n === 'powershell') return (a ?? []).some((x) => /EncodedCommand|-STA|Dialog|Forms/i.test(String(x)));
  return !QUIET.has(n);
};
const deskJob = (a) => { const i = (a ?? []).indexOf('-EncodedCommand'); if (i < 0) return false; try { const t = Buffer.from(String(a[i + 1]), 'base64').toString('utf16le'); return /public static class OrchDeskJob/.test(t) && !/Forms|Dialog|PresentationFramework/.test(t); } catch { return false; } };
const allowed = (f, a) => {
  if (!shows(f, a)) return f;
  if (process.env.WIN_SUITE_REFUSED) try { appendFileSync(process.env.WIN_SUITE_REFUSED, `${f} ${(a ?? []).join(' ').slice(0, 120)}\n`); } catch { /* only a record */ }
  return 'C:/refused/not-here.exe';
};
const standIn = (f, a, o) => {
  let p = /[\\/]/.test(f) ? f : null;
  if (!p) for (const d of String(o?.env?.PATH ?? process.env.PATH ?? '').split(delimiter)) if (d && existsSync(join(d, f))) { p = join(d, f); break; }
  let t = '';
  try { if (p && !/\.(exe|cmd|bat)$/i.test(p)) t = readFileSync(p, 'utf8'); } catch { /* not a script */ }
  if (!t.startsWith('#!/bin/sh')) return null;
  const m = /^#!\/bin\/sh\nexec ("(?:[^"\\]|\\.)*") ("(?:[^"\\]|\\.)*") "\$@"\n$/.exec(t);
  return m ? [JSON.parse(m[1]), [JSON.parse(m[2]), ...(a ?? [])]] : [SH, [p, ...(a ?? [])]];
};
const { spawn, execFile } = cp;
cp.spawn = (f, a, o) => {
  const s = standIn(f, a, o);
  if (s) return spawn(s[0], s[1], { windowsHide: true, ...o });
  return Array.isArray(a) ? spawn(allowed(f, a), a, { windowsHide: true, ...o }) : spawn(allowed(f), a, o);
};
cp.execFile = (f, a, ...rest) => { const s = standIn(f, a, rest[0]); return s ? execFile(s[0], s[1], ...rest) : execFile(allowed(f, a), a, ...rest); };
cp.execFile[promisify.custom] = (f, a, o) => new Promise((res, rej) => {
  cp.execFile(f, a, o, (e, stdout, stderr) => (e ? rej(Object.assign(e, { stdout, stderr })) : res({ stdout, stderr })));
});
syncBuiltinESMExports();
