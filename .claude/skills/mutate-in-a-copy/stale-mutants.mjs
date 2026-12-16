#!/usr/bin/env node
/**
 * Every kept mutant list at once: how many entries no longer apply, and which
 * of them went stale since a commit (the round's base), with the old and new
 * text, so the round that moved a line points its own entries at it again.
 *
 *   node .claude/skills/mutate-in-a-copy/stale-mutants.mjs [<base commit>]
 *
 * Exit 1 when an entry that applied at <base commit> does not apply now. The
 * totals alone are not a failure: 141 older ones are owed (docs/backlog.md).
 * validate-mutants.mjs reads one list and names every entry in it.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';

const base = process.argv[2] ?? null;
const reader = (commit) => {
  const kept = new Map();
  return (f) => {
    if (!kept.has(f)) {
      try { kept.set(f, commit ? execFileSync('git', ['show', `${commit}:${f}`], { encoding: 'utf8', maxBuffer: 1e8, stdio: ['ignore', 'pipe', 'ignore'] }) : readFileSync(f, 'utf8')); } catch { kept.set(f, ''); }
    }
    return kept.get(f);
  };
};
if (base) execFileSync('git', ['rev-parse', '--verify', `${base}^{commit}`], { stdio: ['ignore', 'ignore', 'inherit'] });
const now = reader(null); const then = base ? reader(base) : null;
const times = (text, old) => text.split(old).length - 1;
let total = 0; let stale = 0; let fresh = 0; const lists = new Set();
for (const dir of ['.claude/skills/mutate-in-a-copy', '.claude/skills/verify-ui-change']) {
  for (const f of readdirSync(dir).filter((x) => /^mutants-.*\.json$/.test(x))) {
    for (const m of JSON.parse(readFileSync(`${dir}/${f}`, 'utf8'))) {
      const [name, file, oldText, newText] = m.length === 5 ? [m[0], m[2], m[3], m[4]] : m;
      total++;
      if (times(now(file), oldText) === 1) continue;
      stale++; lists.add(f);
      if (then && times(then(file), oldText) === 1) {
        fresh++;
        console.log(`since ${base}: ${f} · ${name}\n  ${file}\n  old ${JSON.stringify(oldText)}\n  new ${JSON.stringify(newText)}`);
      }
    }
  }
}
console.log(`${stale} of ${total} entries do not apply, in ${lists.size} lists${then ? `; ${fresh} of them since ${base}` : ''}`);
process.exit(fresh ? 1 : 0);
