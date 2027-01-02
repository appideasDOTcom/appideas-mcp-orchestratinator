// Floor mutants on ONE section of test/floor.mjs (0.19.2's QA round): 20 to 60 s
// each where the whole suite takes 200 s, so a dozen is ten minutes.
//
//   node .claude/skills/mutate-in-a-copy/section-mutants.mjs "<words of the section's heading>" ["<another's>"…] <list.json> \
//     [--only <text in the entry's name>] [--port 8985] [--logs <dir>] [--control-only]
//
// The list is a suite list ([name, suite, file, from, to]); only its "floor"
// entries run. It works in a fresh copy outside the repo and leaves it there,
// named at the end, to delete. An unmutated control runs first: if that is not
// green, the section leans on rows before it: name the section it leans on
// first, as host-cut.mjs pick does for test/host.mjs. They run in the order given.
// A mutant green here is green for this section's rows only.
import { readFileSync, writeFileSync, mkdirSync, mkdtempSync, symlinkSync } from 'node:fs';
import { execSync, spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(`--${n}`); return i < 0 ? d : args.splice(i, 2)[1]; };
const flag = (n) => { const i = args.indexOf(`--${n}`); return i < 0 ? false : !!args.splice(i, 1); };
const [only, port] = [opt('only', ''), opt('port', '8985')]; const controlOnly = flag('control-only');
const copy = mkdtempSync(join(tmpdir(), 'section-mutants.')); const logs = resolve(opt('logs', join(copy, 'logs')));
const list = args.pop(); const headings = args; if (!headings.length || !list) { console.error('usage: section-mutants.mjs "<section heading>" ["<section heading>"…] <list.json> [--only t] [--port n] [--logs dir]'); process.exit(2); }
// A scratch copy's node_modules is itself a link, which .gitignore's
// "node_modules/" does not match: it was listed, copied, and the symlinkSync
// below then stopped on EEXIST (OR-207's helper, 2026-12-30).
execSync(`git ls-files -co --exclude-standard | grep -v -e '^docs/images' -e '^node_modules$' | tar -cf - -T - | tar -xf - -C "${copy}"`, { shell: '/bin/bash' });
symlinkSync(resolve('node_modules'), join(copy, 'node_modules')); mkdirSync(join(copy, 'data'), { recursive: true }); mkdirSync(logs, { recursive: true });
const s = readFileSync(join(copy, 'test/floor.mjs'), 'utf8').split('\n');
// A heading stands at the suite's own level, or first in a block of its own
// (`  {`), which is then the section, braces and all.
const head = (l) => /^ +console\.log\('\\n/.test(l); const words = (l) => l.replaceAll("\\'", "'");
const t = s.findIndex((l) => l.startsWith('try {')); const e = s.findIndex((l, i) => i > t && l.startsWith('} catch (err) {'));
const range = (heading) => {
  const at = s.findIndex((l) => head(l) && words(l).includes(heading)); if (at < 0) { console.error(`no section heading in test/floor.mjs holds "${heading}"`); process.exit(2); }
  if (!s[at].startsWith('  console')) { let a = at; while (!/^  \S.*\{$|^  \{$/.test(s[a])) a--; return [a, s.findIndex((l, i) => i > at && l.startsWith('  }')) + 1]; }
  const b = s.findIndex((l, i) => i > at && l.startsWith('  console') && head(l)); return [at, b < 0 || b > e ? e : b];
};
const ranges = headings.map(range);
writeFileSync(join(copy, 'test/one-section.mjs'), [...s.slice(0, t + 1), "  if (!(await waitHealthy())) throw new Error('never healthy');", ...ranges.flatMap(([a, b]) => s.slice(a, b)), ...s.slice(e)].join('\n'));
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('ORCH_'))); env.FLOOR_TEST_PORT = port; env.ORCH_ADDONS_LIST = process.env.ORCH_ADDONS_LIST || 'off';
const run = (tag) => {
  const t0 = Date.now(); const r = spawnSync(process.execPath, ['test/one-section.mjs'], { cwd: copy, env, encoding: 'utf8', timeout: 600_000 }); const o = r.stdout + r.stderr;
  writeFileSync(join(logs, `${tag}.log`), o); const rows = o.split('\n'); const red = rows.filter((l) => /^\s+✗/.test(l)); const ok = rows.filter((l) => /^\s+✓/.test(l)).length;
  console.log(`${red.length || !ok ? `RED ${red.length}` : 'green'} · ${ok} ok · ${Math.round((Date.now() - t0) / 1000)} s`); for (const x of red.slice(0, 5)) console.log('    ' + x.trim().slice(0, 190)); return !red.length && ok > 0;
};
console.log(`${ranges.map(([a, b]) => `section at line ${a + 1}, ${b - a} lines`).join('\n')}\n-- control, nothing mutated`);
if (!run('control')) { console.log(`${headings.length > 1 ? 'these sections do' : 'the section does'} not stand alone (see ${logs}/control.log)`); process.exit(3); }
let survived = 0; let n = 0;
if (!controlOnly) for (const [what, suite, file, from, to] of JSON.parse(readFileSync(list, 'utf8'))) {
  if (suite !== 'floor' || !what.includes(only)) continue; n += 1; const p = join(copy, file); const was = readFileSync(p, 'utf8');
  console.log(`-- ${what}`); if (was.split(from).length !== 2) { console.log('NOT APPLIED: its text is not there exactly once'); survived += 1; continue; }
  writeFileSync(p, was.split(from).join(to)); if (run(`m${n}`)) survived += 1; writeFileSync(p, was);
}
console.log(`${n} mutants, ${survived} not caught · copy to delete: ${copy}`); process.exit(survived ? 1 : 0);
