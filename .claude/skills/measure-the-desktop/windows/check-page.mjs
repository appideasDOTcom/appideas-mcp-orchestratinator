#!/usr/bin/env node
// A page check (verify-ui-change) on Windows, in a headless Chrome nobody
// sees: the quiet-machine reading when the Mac is loaded, and the same check
// over an older version beside it.
//
//   node .claude\skills\measure-the-desktop\windows\check-page.mjs <check> [commit]
//        [--against <commit>] [--only <parts>] [--times <n>] [--patch <file>] [--keep]
//
//   … check-page.mjs rebuilt-begun v0.19.5 --against v0.19.4 --only outage,relayed --times 4
//
// Only the checks that start their own board from a folder: reading, rebuilt,
// rebuilt-begun, rebuilt-windows, update. The others want a board and a seed
// that a run-check-<name>.sh starts: check-pages.mjs, beside this file.
//
// --against  runs the other version in turn with this one, each with its own
//            copy of the check, so a slow minute falls on both.
// --only     the check's own ONLY, for the parts you need.
//
// A commit (origin/develop by default; `git fetch` first) is unpacked into
// %TEMP%, never checked out. Three things in the copies are the Mac's and are
// changed, each named if its place is gone: Chrome's path, an import by a
// path with a drive letter, and pkill. Exit 0: every run of this commit green.
// core-windows, 2026-12-17, from the 0.19.5 release.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

if (process.platform !== 'win32') { console.error('This is the Windows way; on a Mac run the check itself (verify-ui-change).'); process.exit(2); }
const CAN = ['reading', 'rebuilt', 'rebuilt-begun', 'rebuilt-windows', 'update'];
const argv = process.argv.slice(2), flag = (f) => argv.includes(f), value = (f) => (flag(f) ? argv[argv.indexOf(f) + 1] : null);
const [check, ref = 'origin/develop'] = argv.filter((a, i) => !a.startsWith('--') && !['--against', '--only', '--times', '--patch'].includes(argv[i - 1]));
if (!CAN.includes(check)) { console.error(`which check? one of: ${CAN.join(', ')}`); process.exit(2); }
const CHROME = [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA].filter(Boolean).map((d) => join(d, 'Google', 'Chrome', 'Application', 'chrome.exe')).find(existsSync);
if (!CHROME) { console.error('Chrome is not installed where Windows puts it'); process.exit(2); }
const ROOT = join(tmpdir(), `orch-page-${process.pid}`); mkdirSync(ROOT, { recursive: true });
// TEMP inside the folder: Chrome's profile and the check's own files go there, and Chrome is found by it.
const env = { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(ORCH_|CLAUDE|NODE_OPTIONS$|ONLY$|TE?MP$)/i.test(k))), TEMP: ROOT, TMP: ROOT, ...(value('--only') ? { ONLY: value('--only') } : {}) };
const run = (file, args, opts = {}) => spawnSync(file, args, { encoding: 'utf8', env, windowsHide: true, maxBuffer: 64 * 1024 * 1024, ...opts });
const must = (what, r) => { if (r.status !== 0) { console.error(`${what} failed: ${r.error?.message ?? (r.stderr || r.stdout).trim().slice(-600)}`); process.exit(2); } return r.stdout.trim(); };
const clone = must('git', run('git', ['rev-parse', '--show-toplevel']));
const stopChrome = (match) => `Get-CimInstance Win32_Process -Filter "Name='chrome.exe'" | Where-Object { $_.CommandLine -match '${match}' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }`;

function ready(commit, patch) {
  const sha = must(`commit ${commit}`, run('git', ['-C', clone, 'rev-parse', '--verify', `${commit}^{commit}`])), dir = join(ROOT, sha.slice(0, 8) + (patch ? '-patched' : '')), tar = `${dir}.tar`;
  mkdirSync(join(dir, 'data'), { recursive: true });
  must('git archive', run('git', ['-c', 'core.autocrlf=false', '-C', clone, 'archive', '--format=tar', '-o', tar, sha]));
  must('tar', run(join(process.env.SystemRoot, 'System32', 'tar.exe'), ['-xf', tar, '-C', dir])); rmSync(tar);
  if (patch) { must('git init', run('git', ['init', '-q'], { cwd: dir })); must('the patch', run('git', ['-c', 'core.autocrlf=false', 'apply', resolve(patch)], { cwd: dir })); }
  must('npm ci', run(process.execPath, [join(dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js'), 'ci', '--ignore-scripts', '--no-audit', '--no-fund'], { cwd: dir }));
  const skill = join(dir, '.claude', 'skills', 'verify-ui-change'), file = join(skill, `check-${check}.mjs`);
  if (!existsSync(file)) { console.error(`${commit} has no check-${check}.mjs`); process.exit(2); }
  const change = (f, a, b, may = false) => { const s = readFileSync(f, 'utf8'); if (!s.includes(a)) { if (may) return; console.error(`${f} no longer has: ${a}\nchange ready() in check-page.mjs to match`); process.exit(2); } writeFileSync(f, s.replaceAll(a, () => b)); };
  change(join(skill, 'drive.mjs'), "'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'", JSON.stringify(CHROME));
  change(file, 'await import(`${DIR}/', "await import(`file:///${DIR.replaceAll('\\\\', '/')}/");
  change(file, "spawn('pkill', ['-f', `remote-debugging-port=${CDP}( |$)`]", `spawn('powershell', ['-NoProfile', '-Command', ${JSON.stringify(stopChrome('remote-debugging-port=CDPPORT( |$)'))}.replace('CDPPORT', String(CDP))]`, true);
  console.log(`${commit}: core ${sha}${patch ? ` + ${patch}` : ''}`);
  return { dir, file, name: commit, red: 0 };
}

const trees = [ready(ref, value('--patch')), ...(value('--against') ? [ready(value('--against'), null)] : [])];
const last = new Map();
for (let i = 1; i <= (Number(value('--times')) || 1); i++) for (const t of trees) {
  const at = Date.now(), r = run(process.execPath, ['--experimental-websocket', t.file, t.dir], { cwd: t.dir, timeout: 20 * 60e3 });
  const out = `${r.stdout}\n${r.stderr}`, rows = out.split('\n').filter((l) => /^[✓✗] /.test(l)), red = rows.filter((l) => l.startsWith('✗'));
  // "No rows" is not a pass: the check did not run.
  const ok = r.status === 0 && rows.length > 0 && !red.length; if (!ok) t.red++;
  last.set(t.name, join(ROOT, `${t.dir.split('\\').pop()}-${i}.log`)); writeFileSync(last.get(t.name), out);
  console.log(`${t.name} run ${i}: ${rows.length - red.length} of ${rows.length}, ${((Date.now() - at) / 1000).toFixed(0)} s${ok ? '' : rows.length ? '' : ` — it did not run: ${out.trim().slice(0, 300)}`}`);
  for (const l of red) console.log(`  ${l.slice(0, 220)}`);
}
run('powershell', ['-NoProfile', '-Command', stopChrome(`orch-page-${process.pid}`)]);
const bad = trees[0].red > 0;
if (bad || flag('--keep')) console.log(`kept: ${ROOT}`); else rmSync(ROOT, { recursive: true, force: true, maxRetries: 15, retryDelay: 1000 });
console.log(bad ? `RED in ${trees[0].red}` : 'PASS');
process.exit(bad ? 1 : 0);
