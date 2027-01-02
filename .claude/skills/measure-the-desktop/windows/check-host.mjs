#!/usr/bin/env node
// test:host on Windows, which the suite was not written for: chosen sections
// of it (about 40 s), or all of it up to the row Windows stops it at.
//
//   node .claude\skills\measure-the-desktop\windows\check-host.mjs [commit] [--patch <file>]
//        [--sections "<title>|<title>…"] [--whole] [--against <commit>] [--against-patch <file>] [--keep]
//
// --sections   titles as test/host.mjs prints them (a beginning is enough).
//              The default five are the host's work line: attachments, a file
//              that will not come, work in hand at a stop, a batch killed.
//              A section runs after the suite's first rows, on their host and
//              desk. One that needs an earlier section brings it (NEEDS, below),
//              and one half of a block brings the other half; both are named.
//              One that still stops on a name says which section makes it.
// --whole      the whole suite. About 40 rows are red there on any version
//              (the other slash, POSIX modes), and it stops in "releasing a
//              folder from another instance", about 450 rows in, so read it
//              only with --against, and the later sections with --sections.
// --against    the same test file over that commit's host/ and src/, and only
//              the rows that differ. A row new in this commit must be red there.
// --against-patch <file>   the other side with this patch on it: the same
//              commit's, or --against's. So one run reads a tree with a fix
//              and the same tree with the fix taken out, or two rounds of one
//              diff. The test file is always the first side's.
// --keep       the copies kept, with host-win.log. Each run has its own (the
//              pid is in the name), so a second run never deletes the first's.
//
// The commit (origin/develop by default; `git fetch` first) is unpacked into
// %TEMP%, never checked out here. Exit 0: with --against, nothing red that is
// green on the other; without, nothing red. Never start the suite by hand:
// host-preload.mjs says what it did to a screen.
// core-windows, 2026-12-16, from the 0.19.4 round.
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

if (process.platform !== 'win32') { console.error('This is the Windows check; on a Mac run npm run test:host.'); process.exit(2); }
const argv = process.argv.slice(2), flag = (f) => argv.includes(f), value = (f) => (flag(f) ? argv[argv.indexOf(f) + 1] : null);
const VALUED = ['--patch', '--sections', '--against', '--against-patch'];
const ref = argv.find((a, i) => !a.startsWith('--') && !VALUED.includes(argv[i - 1])) ?? 'origin/develop';
const patch = value('--patch') ? resolve(value('--patch')) : null, otherPatch = value('--against-patch') ? resolve(value('--against-patch')) : null, against = value('--against') ?? (otherPatch ? ref : null);
const SECTIONS = (value('--sections') ?? 'a message with files attached|an attachment that takes longer|a file that will not come|work in hand when the host stops|work finished in the middle of a batch').split('|').map((s) => s.trim()).filter(Boolean);
// What a section needs of ones before it, in the suite's order: a name they
// make that is not lifted (a `let`, a conversation), or what they leave on the
// desk. Cut without it, a section reads red or stops on any version (OR-188).
const ASKS = 'what Claude Code asks: a permission', FLOOR = 'a message from the floor', PICKER = 'the folder picker and moving a desk', DIALOG = "the host's own folder dialog", OUT = 'Claude Code signed out on this machine';
const NEEDS = [
  ['what Claude Code asks: a question', [ASKS]], ['commands', [FLOOR, ASKS]], ['what a conversation is called', [FLOOR]],
  ['a reconnect the board asks for', [ASKS, 'commands']], ['a stop', [ASKS, 'commands']],
  ["when the desk's Claude Code ends", [FLOOR, 'a message while the desk is working', ASKS, 'what Claude Code asks: a question', 'commands', 'a stop', 'a message with files attached']],
  ['a conversation running as a background session', ["when the desk's Claude Code ends"]], ['handing the conversation to another app', [FLOOR, ASKS]],
  ['releasing a folder from another instance', [PICKER]], ['reading a conversation whole', [FLOOR, 'the session picker and reopening']],
  ['a desk nobody has spoken to', [FLOOR]],
  ['the dialog the parent process shows', ['reading a conversation whole', DIALOG]],
  ['work in hand when the host stops', ['reading a conversation whole']], // the conversation its two searches find
  ['hearing the desk while', ['reading the conversation back', 'when the host is gone']], [OUT, [FLOOR]], ['an old "Not logged in"', [OUT]],
  ['when the host is gone', [FLOOR]], ['the host reads the sign-in', [FLOOR, OUT]], ['a sign-in the floor opened', [FLOOR, OUT]],
  ['where the shared secret comes from', ['which board this host serves']], ['what the host log says', ['which board this host serves']]];
const HERE = dirname(fileURLToPath(import.meta.url)), PORT = process.env.HOST_TEST_PORT ?? '8996';
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(ORCH_|CLAUDE|NODE_OPTIONS$)/i.test(k)));
// The suite starts `sleep`, which only Git's folder has: without it a run from PowerShell ended at row 175.
const PATHKEY = Object.keys(env).find((k) => /^path$/i.test(k)) ?? 'PATH';
env[PATHKEY] = `${env[PATHKEY]};${join(process.env.ProgramFiles ?? 'C:/Program Files', 'Git', 'usr', 'bin')}`;
const run = (file, args, opts = {}) => spawnSync(file, args, { encoding: 'utf8', env, windowsHide: true, maxBuffer: 64 * 1024 * 1024, ...opts });
const must = (what, r) => { if (r.status !== 0) { console.error(`${what} failed: ${r.error?.message ?? (r.stderr || r.stdout).trim().slice(-600)}`); process.exit(2); } return r.stdout.trim(); };
const clone = must('git', run('git', ['rev-parse', '--show-toplevel']));

// Up to two minutes: an older host's stand-in sign-in runs its whole 60 s and holds its folder.
const gone = (dir) => rmSync(dir, { recursive: true, force: true, maxRetries: 15, retryDelay: 1000 });

function unpack(commit, withPatch, name) {
  const sha = must(`commit ${commit}`, run('git', ['-C', clone, 'rev-parse', '--verify', `${commit}^{commit}`]));
  // One folder a run: named by the commit alone, a second run deleted the
  // log the first had kept (0.19.12, two QA reruns of one commit).
  const dir = join(tmpdir(), `orch-host-${name}-${sha.slice(0, 8)}-${process.pid}`), tar = `${dir}.tar`;
  gone(dir); mkdirSync(dir, { recursive: true });
  must('git archive', run('git', ['-c', 'core.autocrlf=false', '-C', clone, 'archive', '--format=tar', '-o', tar, sha]));
  must('tar', run(join(process.env.SystemRoot, 'System32', 'tar.exe'), ['-xf', tar, '-C', dir])); rmSync(tar);
  if (withPatch) { must('git init', run('git', ['init', '-q'], { cwd: dir })); must('the patch', run('git', ['-c', 'core.autocrlf=false', 'apply', withPatch], { cwd: dir })); }
  must('npm ci', run(process.execPath, [join(dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js'), 'ci', '--ignore-scripts', '--no-audit', '--no-fund'], { cwd: dir }));
  mkdirSync(join(dir, 'data'), { recursive: true });
  console.log(`${name}: core ${sha}${withPatch ? ` + ${withPatch}` : ''}, ${dir}`);
  return dir;
}

/** Which section of the suite makes a name; set by the cut. */
let madeIn = () => null;

/** The suite's text with what Windows needs changed, whole or cut to SECTIONS. Every change is named if its place is gone. */
function forWindows(text) {
  let s = text;
  const sub = (a, b) => { if (!s.includes(a)) { console.error(`test/host.mjs no longer has: ${a}\nchange forWindows() in check-host.mjs to match`); process.exit(2); } s = s.replace(a, () => b); };
  // One kind of slash, so the rows' own paths compare.
  sub('const FIX = resolve(`./data/host-fixture-${process.pid}`);', "const FIX = resolve(`./data/host-fixture-${process.pid}`).replaceAll('\\\\', '/');");
  sub('.filter(Boolean).map((l) => JSON.parse(l)) : []);', ".filter(Boolean).map((l) => JSON.parse(l)).map((r) => (typeof r.text === 'string' ? { ...r, text: r.text.replaceAll('\\\\', '/') } : r)) : []);");
  sub('s && s.cwd === dir &&', "s && String(s.cwd).replaceAll('\\\\', '/') === dir &&");
  // No SIGTERM to catch there: a host is stopped by message, as the app and
  // the supervisor stop it. A plain kill would never run its stop.
  sub("...(ipc ? ['ipc'] : [])],", "'ipc'],");
  sub("  h.log = '';\n", "  h.log = '';\n  const kill0 = h.kill.bind(h);\n  h.kill = (sig) => { if (sig === 'SIGTERM' && h.connected) { try { h.send({ type: 'stop' }); return true; } catch { /* gone */ } } return kill0(sig); };\n");
  // No ps: the stand-ins left running are read from Windows.
  sub("try { out = execFileSync('ps', ['-Ao', 'pid=,command='], { encoding: 'utf8' }); } catch { return []; }",
    "try { out = execFileSync('powershell', ['-NoProfile', '-Command', \"ConvertTo-Json -Compress @(Get-CimInstance Win32_Process -Filter \\\"Name='node.exe'\\\" | Select-Object @{n='pid';e={$_.ProcessId}},@{n='cmd';e={[string]$_.CommandLine}})\"], { encoding: 'utf8', windowsHide: true }); } catch { return []; }\n  return JSON.parse(out).filter((p) => p.cmd.replaceAll('\\\\', '/').includes(STAND_IN) && / -p( |$)/.test(p.cmd)).map((p) => p.pid);");
  // A name the other commit's host does not export is undefined there, not the end of the run.
  let n = 0;
  s = s.replace(/^import \{ (.+) \} from '(\.\.\/(?:host|src)\/[^']+)';$/gm, (_, names, from) => `import * as WIN${++n} from '${from}'; const { ${names.replaceAll(' as ', ': ')} } = WIN${n};`);
  // These rows spell the host's own paths with /, and Node writes \ there: both sides are read with one slash.
  const ho = s.indexOf("console.log('\\n  which file keeps a host\\'s handoffs');");
  if (ho >= 0 && !s.slice(ho, ho + 1500).includes("join(gdir, 'b1.handed.json')")) { const to = s.indexOf("\n  console.log('\\n  ", ho); s = s.slice(0, ho) + s.slice(ho, to).replace(/\beq\(/g, 'eqPath(') + s.slice(to);
    sub('const rmDb = ', "const slash = (v) => JSON.parse(JSON.stringify(v ?? null).replaceAll('\\\\\\\\', '/'));\nconst eqPath = (a, b, m) => eq(slash(a), slash(b), m);\nconst rmDb = "); }
  // A section that gives its host a NODE_OPTIONS of its own keeps the preload this checker runs on.
  s = s.replaceAll('NODE_OPTIONS: `--import ${pathToFileURL(', 'NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? \'\'} --import ${pathToFileURL(');
  // The stand-in files a folder under the name Windows gives it, and rows look
  // it up there. The supervisor's rows give it an environment of their own:
  // without the preload in it, it writes its log in the run's home and not
  // where they read, and its lock is a pipe here, never a .sock file.
  s = s.replace(/const (BK|BI|REAL) = (realpathSync\(FIX\) \+ '[^']+');/g, 'const $1 = resolve($2);')
    .replace(/symlinkSync\(REAL, (\w+)\);/, "symlinkSync(REAL, $1, 'junction');") // a folder link that needs no right
    .replace(/const supLock = .+;/, "const supLock = '\\\\\\\\.\\\\pipe\\\\orch-sup-' + process.pid;")
    .replace('({ PATH: process.env.PATH, HOME: supHome,', "({ PATH: process.env.PATH, NODE_OPTIONS: process.env.NODE_OPTIONS, WIN_SUITE_HOME: process.env.WIN_SUITE_HOME, WIN_SUITE_REFUSED: process.env.WIN_SUITE_REFUSED, HOME: supHome,");
  if (flag('--whole')) {
    // A symbolic link needs a right this account has not (EPERM): its two rows are left out, said as NO-LINK.
    sub('    ln(real, link);\n', "    let linked = true; try { ln(real, link); } catch (e) { linked = false; console.log('NO-LINK ' + e.code); }\n    if (linked) {\n");
    sub("its target holds the new entry with its mode kept');\n", "its target holds the new entry with its mode kept');\n    }\n");
    return s;
  }
  // No mkfifo: four long pbkdf2 hold Node's four file workers instead.
  if (s.includes("execFileSync('mkfifo', ['${dir}/pipe']);")) {
    const at = s.indexOf("execFileSync('mkfifo', ['${dir}/pipe']);"), from = s.lastIndexOf("if (process.platform !== 'win32') {", at);
    s = `${s.slice(0, from)}{${s.slice(from + "if (process.platform !== 'win32') {".length)}`
      .replace("execFileSync('mkfifo', ['${dir}/pipe']);", "const { pbkdf2 } = await import('node:crypto');")
      .replace("fs.open('${dir}/pipe', 'r', () => {});", "pbkdf2('a', 'b', 2e9, 64, 'sha512', () => {});");
  }
  const titles = [...s.matchAll(/^ +console\.log\('\\n *(.+)'\);$/gm)].map((m) => ({ at: m.index, title: m[1].replaceAll("\\'", "'") }));
  const end = s.lastIndexOf('} catch (err) {\n  console.error(err);\n  failures++;');
  const cut = (i, j = i) => s.slice(titles[i].at, Math.min(titles[j + 1]?.at ?? end, end));
  const whole = (text) => { try { new (async () => {}).constructor(text.replaceAll('import.meta', '({})')); return true; } catch { return false; } };
  // Two titles can stand in one block of the suite: a cut that does not parse takes its neighbours until it does.
  const block = (i) => { for (let more = 0; more < 4; more++) for (let back = 0; back <= more; back++) { const a = i - back, b = a + more; if (a >= 0 && b < titles.length && whole(cut(a, b))) return Array.from({ length: more + 1 }, (_, k) => a + k); } return [i]; };
  const chosen = [], asked = new Set();
  const take = (want, by = null) => {
    const i = titles.findIndex((t) => t.title.startsWith(want));
    if (i < 0 && by) return; // an older commit without it
    if (i < 0) { console.error(`no section "${want}" in this commit's test/host.mjs. It has:\n  ${titles.map((t) => t.title).join('\n  ')}`); process.exit(2); }
    if (chosen.includes(i)) return;
    const all = block(i);
    for (const k of all) for (const [who, needs] of NEEDS) if (titles[k].title.startsWith(who)) for (const n of needs) take(n, want);
    for (const k of all) if (!chosen.includes(k)) chosen.push(k);
  };
  for (const want of SECTIONS) { take(want); asked.add(titles.findIndex((t) => t.title.startsWith(want))); }
  chosen.sort((x, y) => x - y); // the suite's own order, whatever order they were asked in
  const brought = chosen.filter((i) => !asked.has(i));
  if (brought.length) console.log(`with the sections those need: ${brought.map((i) => titles[i].title).join(' | ')}`);
  const parts = chosen.map((i) => cut(i));
  madeIn = (name) => titles.find((_, i) => new RegExp(`^  +(?:const|let|function|async function) (?:\\{[^}]*\\b)?${name}\\b`, 'm').test(cut(i)))?.title;
  // A section lifted alone can use a helper another section defines, which
  // the cut leaves out: from 0.19.12 "work in hand when the host stops"
  // calls dialogLog(), pickAt() and twoSearches() of "the host's own folder
  // dialog", and the default five died there with a ReferenceError after 50
  // rows. Each `const name = …` at a section's top level (two spaces in), on
  // one line or running to its own `  };` or `  });`, that a lifted part uses
  // and does not define is put before the parts, with the ones it uses in
  // turn. A `function` declaration or a `let` is not lifted. A folder's name
  // (`${FIX}/…`) is, with the folder made if the suite makes it: the section
  // that names it can be one that stops here at /bin/sh.
  const kept = s.slice(0, titles[0].at) + parts.join('\n');
  const helpers = [];
  for (const m of s.slice(titles[0].at, end).matchAll(/^  const (\w+) = (?:.+;|.*[{(]\n(?:(?:    .*)?\n)*?  [})]\)?;)$/gm)) if (!parts.some((p) => p.includes(m[0]))) helpers.push({ name: m[1], line: m[0] + (m[0].includes('= `${FIX}/') && s.includes(`\n  mkdirSync(${m[1]}, { recursive: true });`) ? `\n  mkdirSync(${m[1]}, { recursive: true });` : '') });
  const folder = (name) => helpers.some((h) => h.name === name && h.line.startsWith(`  const ${name} = \`\${FIX}/`));
  const uses = (text, name) => new RegExp(`(^|[^\\w.$])${name}${folder(name) ? '\\b' : '\\('}`).test(text) && !new RegExp(`(const|let|function) ${name}\\b`).test(text);
  const lifted = [];
  for (let more = true; more;) {
    more = false;
    const text = kept + lifted.map((h) => h.line).join('\n');
    for (const h of helpers) if (!lifted.includes(h) && !lifted.some((x) => x.name === h.name) && uses(text, h.name)) { lifted.push(h); more = true; }
  }
  if (lifted.length) console.log(`the sections use helpers from sections not chosen, put before them: ${lifted.map((h) => h.name).join(', ')}`);
  return s.slice(0, titles[0].at) + lifted.map((h) => h.line).join('\n') + (lifted.length ? '\n' : '') + parts.join('\n') + s.slice(end);
}

function suite(dir, name) {
  const t = Date.now(), preload = join(dir, 'host-preload.mjs'), refused = join(dir, 'refused.log');
  copyFileSync(join(HERE, 'host-preload.mjs'), preload);
  const r = run(process.execPath, ['test/host-win.mjs'], { cwd: dir, timeout: 20 * 60e3, env: { ...env, HOST_TEST_PORT: PORT, WIN_SUITE_HOME: join(dir, 'home'), WIN_SUITE_REFUSED: refused, NODE_OPTIONS: `--import=${pathToFileURL(preload)}` } });
  const out = `${r.stdout}\n${r.stderr}`; writeFileSync(join(dir, 'host-win.log'), out);
  const rows = out.split('\n').filter((l) => /^ +[✓✗] /.test(l)).map((l) => ({ ok: l.includes('✓'), text: l.trim().slice(2) }));
  // Ended only when the suite's own count is the rows': a section that
  // throws (a file symlink without the privilege, 0.19.8) still prints
  // "host: 1 failed" with no ✗ row, and that read as PASS.
  const red = rows.filter((x) => !x.ok).length, end = /^host: (all passed|(\d+) failed)/m.exec(out);
  const ended = !!end && (end[1] === 'all passed' ? red === 0 : Number(end[2]) === red);
  console.log(`${name}: ${rows.length - red} passed, ${red} failed, ${((Date.now() - t) / 1000).toFixed(0)} s${ended ? '' : `, and it did not reach its end (exit ${r.status ?? r.signal})`}`);
  for (const n of new Set([...out.matchAll(/ReferenceError: (\w+) is not defined/g)].map((m) => m[1]))) { const at = madeIn(n); if (at) console.log(`  it stopped on ${n}, which "${at}" makes: pass that section too, and add it to NEEDS`); }
  return { rows, red, ended };
}
// A row's words without what a run measured, so two runs compare.
const key = (t) => t.replace(/  \(got .*/, '').replace(/ — .*/, '').replace(/\d+/g, 'N');

const dir = unpack(ref, patch, 'this'), text = forWindows(readFileSync(join(dir, 'test', 'host.mjs'), 'utf8'));
writeFileSync(join(dir, 'test', 'host-win.mjs'), text);
const a = suite(dir, 'this');
let bad = 0, other = null;
if (against) {
  other = unpack(against, otherPatch, 'other');
  writeFileSync(join(other, 'test', 'host-win.mjs'), text);
  // signIn takes a stand-in claude only since 0.19.5. Before it, the row would ask for the real one.
  const au = join(other, 'host', 'auth.js'), was0 = readFileSync(au, 'utf8');
  const a1 = 'signIn({ timeoutMs = SIGNIN_TIMEOUT_MS } = {})', a2 = "spawn(CLAUDE, ['auth', 'login']";
  if (was0.includes(a1) && was0.includes(a2)) {
    writeFileSync(au, was0.replace(a1, 'signIn({ timeoutMs = SIGNIN_TIMEOUT_MS, claude = CLAUDE } = {})').replace(a2, "spawn(claude, ['auth', 'login']"));
    console.log('other: its signIn takes the stand-in claude, and nothing else of it is changed');
  }
  const b = suite(other, 'other'), was = new Map(b.rows.map((x) => [key(x.text), x.ok])), now = new Map(a.rows.map((x) => [key(x.text), x.ok]));
  for (const x of a.rows) if (!x.ok && was.get(key(x.text)) !== false) { bad++; console.log(`RED here only:  ${x.text.slice(0, 260)}`); }
  for (const x of b.rows) if (!x.ok && now.get(key(x.text)) === true) console.log(`red there only: ${x.text.slice(0, 260)}`);
} else { bad = a.red; for (const x of a.rows) if (!x.ok) console.log(`RED  ${x.text.slice(0, 300)}`); }
if (!a.rows.length || (!a.ended && !flag('--whole'))) bad++;
const log = join(dir, 'refused.log');
if (existsSync(log)) console.log(`not started, because it could show a window: ${[...new Set(readFileSync(log, 'utf8').split('\n').filter(Boolean).map((l) => l.split(' ')[0]))].join(', ')}`);
if (bad || flag('--keep')) console.log(`kept: ${dir} (host-win.log)`);
console.log(bad ? `RED: ${bad}` : a.ended && !/Error: spawn|ReferenceError|TypeError/.test(readFileSync(join(dir, 'host-win.log'), 'utf8')) ? 'PASS' : 'NOTHING NEW RED, BUT IT STOPPED PARTWAY: say how many rows ran, never "passed"');
if (!bad && !flag('--keep')) for (const d of [dir, other]) if (d) gone(d);
process.exit(bad ? 1 : 0);
