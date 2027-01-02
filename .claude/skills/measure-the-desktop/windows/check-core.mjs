#!/usr/bin/env node
// Check a core commit on Windows: the suites that run here, then a real
// meeting reopened by two real desks (haiku, hidden). About 2.5 minutes, and
// about 10 with --all, which adds the nine other suites that run here: the one
// to use on a release's final commit.
//
//   node .claude\skills\measure-the-desktop\windows\check-core.mjs [commit] [--all] [--no-probe] [--keep] [--patch <file>] [--only <suite>[,<suite>]]
//
// --only   just those suites (a test/<name>.mjs: floor, claude, addons, …), and
//          no probe: QA's "test:floor only", or a red rerun alone.
//
// The commit (origin/develop by default, `git fetch` first) is unpacked into
// %TEMP%, never checked out here: this clone is the operator's. Exit 0 = no
// red beyond KNOWN, which are the rows that cannot pass on win32. Not run:
// test:host, test:seats, test:update, test:agent (they need a Mac or Linux).
// The add-on suites run here (0.20), two of them under host-preload.mjs.
// core-windows, 2026-12-13, from the 0.19.2 round, where it was typed by hand.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

if (process.platform !== 'win32') { console.error('This is the Windows check; on a Mac run the suites themselves.'); process.exit(2); }
const argv = process.argv.slice(2), flag = (f) => argv.includes(f);
const patch = flag('--patch') ? resolve(argv[argv.indexOf('--patch') + 1]) : null;
const ONLY = flag('--only') ? argv[argv.indexOf('--only') + 1].split(',').map((x) => x.trim().replace(/^test:/, '')).filter(Boolean) : null;
const ref = argv.find((a, i) => !a.startsWith('--') && !['--patch', '--only'].includes(argv[i - 1])) ?? 'origin/develop';
// Rows of test:claude that want a POSIX path or a POSIX signal.
const KNOWN = ['a path that is not on disk is never used', 'and a query that fails falls back to Documents', 'and so does one that times out  (got', 'and a PowerShell its timeout ended falls back', 'elsewhere it is Documents under the home', "and the window runs Claude Code on the conversation, in the desk's folder", "Open in Claude types the whole path of the Claude Code found on the host's PATH", "by the whole path of the Claude Code on the host's PATH", "a host that keeps Claude Code's settings elsewhere says where to the terminal's Claude Code (OR-139)", 'one that stops when asked has its time to tidy up',
  // The add-on suites' rows with no Windows equivalent: a POSIX mode alone, a store made unwritable by chmod, and a text file taken as Node (X_OK is only "it exists" on Windows).
  'in a file only its owner can read (mode 600', 'a file found wider is tightened at the next write', "the person's alone to read", 'in folders only the person can open', 'a store that cannot be written to: addon_host_failed', 'nor with one that cannot be run'];

const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(ORCH_|CLAUDE)/i.test(k)));
const run = (file, args, opts = {}) => spawnSync(file, args, { encoding: 'utf8', env, windowsHide: true, maxBuffer: 64 * 1024 * 1024, ...opts });
const must = (what, r) => { if (r.status !== 0) { console.error(`${what} failed: ${r.error?.message ?? (r.stderr || r.stdout).trim().slice(-600)}`); process.exit(2); } return r.stdout.trim(); };
const clone = must('git', run('git', ['rev-parse', '--show-toplevel']));
const sha = must(`commit ${ref}`, run('git', ['-C', clone, 'rev-parse', '--verify', `${ref}^{commit}`]));
// One folder a run (the pid in its name), so a second run keeps the first's kept logs.
const dir = join(tmpdir(), `orch-check-${sha.slice(0, 8)}-${process.pid}`), tar = `${dir}.tar`;
rmSync(dir, { recursive: true, force: true }); mkdirSync(dir, { recursive: true });
// The committed line endings: a PC with core.autocrlf=true would write CRLF,
// which the suites that read source by pattern (test:service) do not match.
must('git archive', run('git', ['-c', 'core.autocrlf=false', '-C', clone, 'archive', '--format=tar', '-o', tar, sha]));
// System32's tar: Git Bash's reads "C:" as another machine's name.
must('tar', run(join(process.env.SystemRoot, 'System32', 'tar.exe'), ['-xf', tar, '-C', dir])); rmSync(tar);
// The patch's own line endings: with core.autocrlf=true (Git for Windows sets
// it for the whole system) `git apply` wrote CRLF into the files it touched.
if (patch) { must('git init', run('git', ['init', '-q'], { cwd: dir })); must('the patch', run('git', ['-c', 'core.autocrlf=false', 'apply', patch], { cwd: dir })); }
// npm is a .cmd, which Node will not start without a shell: its script is run instead.
must('npm ci', run(process.execPath, [join(dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js'), 'ci', '--ignore-scripts', '--no-audit', '--no-fund'], { cwd: dir }));
console.log(`core ${sha}${patch ? ` + ${patch}` : ''}\n${process.platform}, Node ${process.version}, ${dir}`);

let bad = 0;
// With --only, a suite not named is not run; the first word of its name is its file.
const picked = (name) => !ONLY || ONLY.includes(name.split(' ')[0]);
const suite = (name, args, extra = {}) => {
  if (!picked(name)) return '';
  const t = Date.now(), r = run(process.execPath, args, { cwd: dir, timeout: 15 * 60e3, ...extra, env: { ...env, ...extra.env } });
  const out = `${r.stdout}\n${r.stderr}`; writeFileSync(join(dir, `${name.replace(/\W+/g, '-')}.log`), out);
  const reds = out.split('\n').filter((l) => l.includes('✗')), news = reds.filter((l) => !KNOWN.some((k) => l.includes(k)));
  const green = out.split('\n').filter((l) => l.includes('✓')).length;
  // No row at all, or an exit in red that no row explains, is a red too.
  const broke = !green || (r.status !== 0 && !reds.length);
  bad += news.length + (broke ? 1 : 0);
  console.log(`${news.length || broke ? 'RED ' : 'ok  '} ${name}: ${green} passed, ${reds.length} failed${reds.length ? ` (${reds.length - news.length} known on Windows)` : ''}, ${((Date.now() - t) / 1000).toFixed(1)} s${/SEED=(\d+)/.test(out) ? `, seed ${RegExp.$1}` : ''}${broke ? `, exit ${r.status ?? r.signal}: see the log` : ''}`);
  for (const l of news) console.log(`      ${l.trim().slice(0, 300)}`);
  return out;
};
const test = (f) => existsSync(join(dir, 'test', f));
if (ONLY) { const none = ONLY.filter((s) => !test(`${s}.mjs`)); if (none.length) { console.error(`no test/${none.join('.mjs, test/')}.mjs in this commit`); rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 }); process.exit(2); } }
if (test('traffic.mjs')) for (let i = 1; i <= 3; i++) suite(`traffic ${i}`, ['test/traffic.mjs']);
suite('smoke', ['test/smoke.mjs']);
if (test('rename.mjs')) suite('rename', ['test/rename.mjs']);
// Its "#!/bin/sh" stand-ins need the preload. Before 0.19.11 its join rows
// hold '/one.jsonl', which no Windows path ends in, and the suite stops there:
// changed in this copy only. From 0.19.11 the stat compares with slashes, and
// the swap would stop it instead, so a commit with that is left alone.
const src = readFileSync(join(dir, 'test', 'claude.mjs'), 'utf8');
writeFileSync(join(dir, 'test', 'claude-win.mjs'), src.includes("String(p).replaceAll(") ? src : src.replaceAll("hold('/one.jsonl')", "hold(String.fromCharCode(92) + 'one.jsonl')"));
suite('claude', ['test/claude-win.mjs'], { env: { NODE_OPTIONS: `--import=${pathToFileURL(join(dir, '.claude', 'skills', 'measure-the-desktop', 'windows', 'sh-standins.mjs'))}` } });

// Add-ons (0.20). The two that start hosts set HOME, which Node on Windows
// does not read (USERPROFILE): host-preload, as check-host runs test:host,
// keeps them out of the person's ~/.claude.json and off the screen, and
// Git's sleep is on PATH. Each with ORCH_ADDONS_LIST off besides its own.
const safeHome = join(tmpdir(), `orch-check-home-${sha.slice(0, 8)}-${process.pid}`);
const PATHKEY = Object.keys(env).find((k) => /^path$/i.test(k)) ?? 'PATH';
const hosted = { NODE_OPTIONS: `--import=${pathToFileURL(join(dir, '.claude', 'skills', 'measure-the-desktop', 'windows', 'host-preload.mjs'))}`, WIN_SUITE_HOME: safeHome, [PATHKEY]: `${env[PATHKEY]};${join(process.env.ProgramFiles ?? 'C:/Program Files', 'Git', 'usr', 'bin')}` };
for (const [s, more] of [['addons', {}], ['addon-signin', {}], ['addon-host', hosted], ['addon-both', hosted]]) if (test(`${s}.mjs`)) suite(s, [`test/${s}.mjs`], { env: { ORCH_ADDONS_LIST: 'off', ...more } });
rmSync(safeHome, { recursive: true, force: true });

if (flag('--all') || ONLY) {
  // What test:service does on Windows is the suite's own since 0.19.11 (its
  // link, its hosts file): the three swaps for them printed "no longer has"
  // at every run and are gone. One thing is still changed in this copy only,
  // and said if the suite no longer has it.
  const swaps = [
    ['rmSync(`${dbPath}${ext}`, { force: true });', '{ try { rmSync(`${dbPath}${ext}`, { force: true }); } catch {} }'],
  ];
  let svc = readFileSync(join(dir, 'test', 'service.mjs'), 'utf8');
  for (const [a, b] of swaps) { if (svc.includes(a)) svc = svc.replaceAll(a, () => b); else console.log(`      test:service no longer has: ${a}`); }
  writeFileSync(join(dir, 'test', 'service-win.mjs'), svc);
  for (const s of ['floor', 'service', 'autopilot', 'admin', 'auth', 'board-log', 'old-boards', 'markdown', 'plugin']) if (test(`${s}.mjs`) && (flag('--all') || picked(s))) suite(s, [`test/${s === 'service' ? 'service-win' : s}.mjs`]);
}

const probe = join('.claude', 'skills', 'measure-a-real-window', 'meeting-resume-probe.mjs');
if (!flag('--no-probe') && !ONLY && existsSync(join(dir, probe))) {
  suite('a meeting reopened on a real Claude Code', [probe, '8994']);
  const log = join(tmpdir(), 'meeting-resume-probe', 'host.log');
  const odd = existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter((l) => /still on |had not ended|uncaught/i.test(l)) : [];
  console.log(odd.length ? `      the host's log: ${odd.join('\n      ')}` : '      the host\'s log has no stall and no uncaught error');
  // What it leaves in Claude Code's own files. ~/.claude.json is written only
  // if nobody has written it since it was read: every session here uses it.
  const mine = /meeting-resume-probe/, cfg = join(homedir(), '.claude.json'), projects = join(homedir(), '.claude', 'projects');
  let left = 1;
  for (let i = 0; i < 5 && left; i++) {
    const raw = readFileSync(cfg, 'utf8'), o = JSON.parse(raw), keys = Object.keys(o.projects ?? {}).filter((k) => mine.test(k));
    if (!(left = keys.length)) break;
    for (const k of keys) delete o.projects[k];
    writeFileSync(`${cfg}.check-core`, JSON.stringify(o, null, 2));
    if (readFileSync(cfg, 'utf8') === raw) { renameSync(`${cfg}.check-core`, cfg); left = 0; } else rmSync(`${cfg}.check-core`);
  }
  for (const d of readdirSync(projects).filter((d) => mine.test(d))) rmSync(join(projects, d), { recursive: true, force: true });
  if (!bad) rmSync(join(tmpdir(), 'meeting-resume-probe'), { recursive: true, force: true });
  console.log(left ? `      NOT cleaned: ${left} folder entries in ${cfg}` : '      its folders are out of Claude Code\'s files');
}
if (bad || flag('--keep')) console.log(`kept: ${dir} (a log a suite)`); else rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
console.log(bad ? `RED: ${bad} beyond the known ones` : 'PASS');
process.exit(bad ? 1 : 0);
