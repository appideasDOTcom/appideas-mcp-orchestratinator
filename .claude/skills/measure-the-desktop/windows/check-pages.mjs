#!/usr/bin/env node
// Page checks that have a run-check-<name>.sh (verify-ui-change), on Windows,
// side by side, each in a headless Chrome of its own that nobody sees.
//
//   node .claude\skills\measure-the-desktop\windows\check-pages.mjs <commit> <name>[,<name>…] [--patch <file>] [--port <n>] [--cdp <n>] [--keep]
//
//   … check-pages.mjs origin/develop meeting,meeting-add,plate-fit --patch C:\…\round.diff
//
// The commit is unpacked into %TEMP% (never checked out here), the patch put
// on it, and check-addons-win-adapt.mjs changes that copy only: Chrome's path,
// imports by a drive letter, ending Chrome by its own pid. Four run at a time
// on 12 processors; test:floor can run beside them. Each has 40 ports from
// --port (9300) and one from --cdp (9461); a runner refuses a taken one.
// Exit 0 = every check ran to its end with no red. A red, or --keep, keeps
// the folder: a log a check, with the shots' folder in its last line. A red
// off by 15 px, or 5 in the board's three columns, is Windows' scrollbar: run
// it again with ORCH_CHROME_ARGS=--hide-scrollbars.
// The checks with no runner (reading, rebuilt…, update): check-page.mjs.
// Run here so far: addons and board-rename (both green only with the
// scrollbars hidden), attach-meeting, guest, held, meeting, meeting-add, meeting-box,
// meeting-held, meeting-lead, meeting-shared, plate-fit, room-asking. Another
// may want a change in the adapt script. addons is ten to sixteen
// minutes, most of it `board`: start it in the background, or name its parts (PARTS=setup,box in the
// environment), and do not take its silence for a hang.
// core-windows, 0.20.8, 2026-12-30.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

if (process.platform !== 'win32') { console.error('This is the Windows way; on a Mac run run-check-<name>.sh (verify-ui-change).'); process.exit(2); }
const argv = process.argv.slice(2), value = (f, d = null) => (argv.includes(f) ? argv[argv.indexOf(f) + 1] : d);
const [ref, names] = argv.filter((a, i) => !a.startsWith('--') && !['--patch', '--port', '--cdp'].includes(argv[i - 1]));
if (!ref || !names) { console.error('check-pages.mjs <commit> <name>[,<name>…] [--patch <file>]'); process.exit(2); }
const checks = [...new Set(names.split(',').map((n) => n.trim()).filter(Boolean))], patch = value('--patch'), PORT = Number(value('--port', 9300)), CDP = Number(value('--cdp', 9461));
const BASH = join(process.env.ProgramFiles ?? 'C:/Program Files', 'Git', 'bin', 'bash.exe');
if (!existsSync(BASH)) { console.error(`no Git Bash at ${BASH}`); process.exit(2); }
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k === 'ORCH_CHROME_ARGS' || !/^(ORCH_|CLAUDE|NODE_OPTIONS$)/i.test(k)));
const must = (what, file, args, opts = {}) => { const r = spawnSync(file, args, { encoding: 'utf8', env, windowsHide: true, maxBuffer: 64 * 1024 * 1024, ...opts }); if (r.status !== 0) { console.error(`${what} failed: ${r.error?.message ?? (r.stderr || r.stdout).trim().slice(-600)}`); process.exit(2); } return r.stdout.trim(); };

const clone = must('git', 'git', ['rev-parse', '--show-toplevel']), sha = must(`commit ${ref}`, 'git', ['-C', clone, 'rev-parse', '--verify', `${ref}^{commit}`]);
const root = join(tmpdir(), `orch-pages-${process.pid}`), tree = join(root, 'tree'), tar = join(root, 'tree.tar'); mkdirSync(tree, { recursive: true });
must('git archive', 'git', ['-c', 'core.autocrlf=false', '-C', clone, 'archive', '--format=tar', '-o', tar, sha]);
must('tar', join(process.env.SystemRoot, 'System32', 'tar.exe'), ['-xf', tar, '-C', tree]); rmSync(tar);
if (patch) { must('git init', 'git', ['init', '-q'], { cwd: tree }); must('the patch', 'git', ['-c', 'core.autocrlf=false', 'apply', resolve(patch)], { cwd: tree }); }
const skill = join(tree, '.claude', 'skills', 'verify-ui-change'), none = checks.filter((c) => !existsSync(join(skill, `run-check-${c}.sh`)));
if (none.length) { console.error(`no run-check-${none.join('.sh, run-check-')}.sh in ${ref}`); rmSync(root, { recursive: true, force: true }); process.exit(2); }
must('npm ci', process.execPath, [join(dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js'), 'ci', '--ignore-scripts', '--no-audit', '--no-fund'], { cwd: tree });
must('the Windows changes', process.execPath, [join(dirname(fileURLToPath(import.meta.url)), 'addons', 'check-addons-win-adapt.mjs'), tree]);
console.log(`core ${sha}${patch ? ` + ${patch}` : ''}\n${process.platform}, Node ${process.version}, ${root}`);

let bad = 0, next = 0;
const one = (name, i) => new Promise((done) => {
  const at = Date.now(), p = spawn(BASH, [`.claude/skills/verify-ui-change/run-check-${name}.sh`, '.'], { cwd: tree, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...env, TMPDIR: root.replaceAll('\\', '/'), PORT: String(PORT + i * 40), CDP: String(CDP + i) } });
  let out = ''; for (const s of [p.stdout, p.stderr]) s.on('data', (d) => { out += d; });
  p.on('close', (code) => {
    writeFileSync(join(root, `${name}.log`), out);
    const rows = out.split('\n').filter((l) => /^\s*[✓✗] /.test(l)), red = rows.filter((l) => /^\s*✗/.test(l)), ok = code === 0 && rows.length > 0 && !red.length;
    if (!ok) bad++;
    console.log(`${ok ? 'ok  ' : 'RED '} ${name}: ${rows.length - red.length} of ${rows.length}, ${Math.round((Date.now() - at) / 1000)} s${ok || red.length ? '' : ` — exit ${code}: ${out.trim().split('\n').slice(-4).join(' | ').slice(0, 400)}`}`);
    for (const l of red) console.log(`      ${l.trim().slice(0, 300)}`);
    done();
  });
});
await Promise.all(Array.from({ length: Math.min(4, checks.length) }, async () => { while (next < checks.length) { const i = next++; await one(checks[i], i); } }));
if (bad || argv.includes('--keep')) console.log(`kept: ${root}`); else rmSync(root, { recursive: true, force: true, maxRetries: 15, retryDelay: 500 });
console.log(bad ? `RED in ${bad} of ${checks.length}` : 'PASS'); process.exit(bad ? 1 : 0);
