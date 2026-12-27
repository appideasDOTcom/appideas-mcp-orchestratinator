#!/usr/bin/env node
/**
 * Run the add-ons repository's judge.yml here, step by step as it is written,
 * against pull requests made in a scratch repository:
 *
 *   node judge-rehearsal.mjs <the add-ons repository>
 *
 * Its shell is taken out of the file and run by bash, with a repository on
 * this disk where GitHub would be, and a stand-in `gh` that writes down what
 * would be posted. It can't show what only GitHub decides: that main's copy
 * of the file is the one that runs, and that the status reaches the pull
 * request.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const from = resolve(process.argv[2] ?? '../orchestratinator-add-ons');
const W = realpathSync(mkdtempSync(join(tmpdir(), 'judge-')));
const text = readFileSync(join(from, '.github/workflows/judge.yml'), 'utf8');
/** Each step's shell, in order: a block after "run: |", or one line. */
const steps = [...text.matchAll(/^( +)(?:- )?run: (?:\|\n((?:\1 +.*\n|\n)+)|(.+)\n)/gm)].map((m) => (m[2] ? m[2].replace(new RegExp(`^${m[1]}  `, 'gm'), '') : m[3]));
if (steps.length !== 4) throw new Error(`judge.yml has ${steps.length} run steps, and this knows 4`);

const repo = join(W, 'github');
mkdirSync(repo);
for (const n of ['tools', 'template', '.github', '.gitattributes', '.gitignore', 'README.md', 'REFERENCE.md', 'LICENSE', 'index.json', 'featured.json']) if (existsSync(join(from, n))) cpSync(join(from, n), join(repo, n), { recursive: true });
const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const save = (words) => { git('add', '-A'); git('commit', '-q', '-m', words); return git('rev-parse', 'HEAD'); };
const pack = (id, change = () => {}) => {
  const src = join(W, `src-${id}-${Math.random().toString(36).slice(2)}`);
  cpSync(join(from, 'template'), src, { recursive: true });
  const m = JSON.parse(readFileSync(join(src, 'addon.json'), 'utf8'));
  Object.assign(m, { id, name: id, description: 'For a rehearsal.', author: { name: 'Rehearsal' } });
  writeFileSync(join(src, 'addon.json'), `${JSON.stringify(m, null, 2)}\n`);
  writeFileSync(join(src, 'README.md'), `# ${id}\n`);
  writeFileSync(join(src, 'LICENSE'), readFileSync(join(src, 'LICENSE'), 'utf8').replace('Your name', 'Rehearsal'));
  change(src);
  const r = spawnSync(process.execPath, [join(from, 'tools/pack.mjs'), src, '--root', repo], { encoding: 'utf8' });
  if (r.status) throw new Error(r.stderr);
};
git('init', '-q', '-b', 'main');
git('config', 'uploadpack.allowAnySHA1InWant', 'true');
pack('listed');
save('main');

mkdirSync(join(W, 'bin'));
writeFileSync(join(W, 'bin/gh'), `#!/bin/sh\nprintf '%s\\n' "$@" > "${W}/posted"\n`);
chmodSync(join(W, 'bin/gh'), 0o755);
let failed = 0;
/** One pull request: what it changes, and the state that must be posted. */
function pull(name, change, want, step = null) {
  git('checkout', '-q', '-B', 'pr', 'main');
  change();
  const SHA = save(name);
  git('checkout', '-q', 'main');
  const cwd = mkdtempSync(join(W, 'run-'));
  const env = { ...process.env, PATH: `${join(W, 'bin')}:${process.env.PATH}`, SHA, REPO: repo, GITHUB_REPOSITORY: 'x/y', RUN: 'run', GH_TOKEN: 't' };
  let stopped = null; let said = '';
  for (let i = 0; i < 3 && stopped === null; i++) {
    const r = spawnSync('bash', ['-e', '-o', 'pipefail', '-c', steps[i]], { cwd, env, encoding: 'utf8' });
    if (r.status !== 0) { stopped = i; said = r.stderr.trim(); }
  }
  spawnSync('bash', ['-e', '-c', steps[3]], { cwd, env: { ...env, RESULT: stopped === null ? 'success' : 'failure' } });
  const posted = readFileSync(join(W, 'posted'), 'utf8');
  const ok = posted.includes(`state=${want}\n`) && posted.includes(`statuses/${SHA}\n`) && posted.includes('context=judge\n') && (step === null || step === stopped);
  if (!ok) failed += 1;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}: ${want}${said ? ` (${said.split('\n')[0].slice(0, 110)})` : ''}${ok ? '' : `\n${posted}\n${said}`}`);
}
const write = (p, t) => { mkdirSync(join(repo, p, '..'), { recursive: true }); writeFileSync(join(repo, p), t); };
const PASS = "console.log('Nothing wrong.');\n";
try {
  pull('adds an add-on', () => pack('added'), 'success');
  pull('changes a page and no add-on', () => write('README.md', '# Words\n'), 'success');
  // QA's H4: beside the judge's own copy of main, a link to it reads as right, and an app is given the link's text.
  pull('index.json as a link to main\'s', () => { rmSync(join(repo, 'index.json')); symlinkSync('../main/index.json', join(repo, 'index.json')); }, 'failure', 1);
  pull('takes one off', () => { rmSync(join(repo, 'add-ons/listed'), { recursive: true }); write('index.json', '{\n  "index": 1,\n  "addons": []\n}\n'); }, 'failure', 1);
  pull('an add-on with a bad file, and tools of its own that say nothing is wrong', () => { pack('added'); write('add-ons/added/more.sh', 'x\n'); write('tools/check.mjs', PASS); write('.github/workflows/check.yml', 'name: check\n'); }, 'failure', 1);
  pull('an add-on whose connector does not start, by its own pack', () => {
    pack('added');
    const { files } = JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', `
      import { packTgz, unpackTgz } from ${JSON.stringify(join(from, 'tools/tar.mjs'))}; import { readFileSync as r, writeFileSync as w } from 'node:fs'; import { createHash } from 'node:crypto';
      const d = ${JSON.stringify(join(repo, 'add-ons/added/'))}, sum = (b) => createHash('sha256').update(b).digest('hex'), bad = Buffer.from('process.exit(3);\\n');
      const a = packTgz(unpackTgz(r(d + 'added-1.0.0.tgz')).files.map((f) => f.name === 'connector.js' ? { name: f.name, data: bad } : f), 'added');
      const j = JSON.parse(r(d + 'release.json', 'utf8')); j.size = a.length; j.sha256 = sum(a); j.files['connector.js'] = sum(bad);
      w(d + 'added-1.0.0.tgz', a); w(d + 'connector.js', bad); w(d + 'release.json', JSON.stringify(j, null, 2) + '\\n'); console.log(JSON.stringify(j));`], { encoding: 'utf8' }));
    if (!files) throw new Error('not repacked');
    execFileSync(process.execPath, [join(from, 'tools/build-index.mjs'), '--root', repo]);
  }, 'failure', 2);
} finally { rmSync(W, { recursive: true, force: true }); }
console.log(failed ? `\nFAIL: ${failed}` : '\nall as wanted. Not shown here: that GitHub runs main\'s copy, and that the status reaches the pull request.');
process.exit(failed ? 1 : 0);
