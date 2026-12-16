#!/usr/bin/env node
/**
 * Keeps CLAUDE.md small, and proves a split of it lost nothing.
 *
 *   node scripts/notes-check.mjs [repo]                 is CLAUDE.md in order?
 *   node scripts/notes-check.mjs [repo] --proof <old>   is every line of <old>
 *                                                       still in it or a note?
 *
 * CLAUDE.md is sent with every request of every session in its folder, so its
 * size is paid for all day (docs/agents/keeping-claude-md-small.md). It grew
 * from 117 KB to 518 KB in five weeks with nobody deciding that it should,
 * which is why a number is checked and not only a habit written down.
 * test/smoke.mjs runs the first form on this repo. Other repos run it from
 * here with their own folder as the argument; it has no dependencies.
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

export const MAX_BYTES = 50_000;
const NOTES = 'docs/agents';

const walk = (dir) => (existsSync(dir) ? readdirSync(dir) : []).flatMap((n) => {
  const p = join(dir, n);
  return statSync(p).isDirectory() ? walk(p) : p.endsWith('.md') ? [p] : [];
});

/** What is wrong with a repo's CLAUDE.md and its notes, in words. Empty is good. */
export function notesProblems(repo, max = MAX_BYTES) {
  const text = readFileSync(join(repo, 'CLAUDE.md'), 'utf8');
  const dir = join(repo, NOTES);
  const notes = walk(dir).map((p) => relative(dir, p).split(sep).join('/')); // a note is named with /, on Windows too
  const out = [];
  const size = Buffer.byteLength(text);
  if (size > max) out.push(`CLAUDE.md is ${size} bytes, over ${max}: move what not every session needs into ${NOTES}/`);
  // A note is named `x.md`, `rounds/x.md` or `docs/agents/x.md`, in backticks or a link.
  const named = [...text.matchAll(/[`(]((?:[\w.-]+\/)*[\w.-]+\.md)[`)]/g)].map((m) => m[1]);
  const has = (n) => notes.includes(n.replace(`${NOTES}/`, ''));
  for (const n of new Set(named)) {
    // Only a path that says where it is: a bare `x.md` may be any repo's. A
    // misspelt bare name still shows, as the real note being named nowhere.
    if (!/^(docs\/agents|rounds)\//.test(n)) continue;
    if (!has(n)) out.push(`CLAUDE.md names ${n}, which is not there`);
  }
  // A round's record is found by its version; any other note has to be in the index.
  for (const n of notes) {
    if (!n.startsWith('rounds/') && !named.some((x) => x.replace(`${NOTES}/`, '') === n)) out.push(`${NOTES}/${n} is not named in CLAUDE.md, so nobody will open it`);
  }
  return out;
}

/** Lines of the old file that are in neither CLAUDE.md nor a note. A link's ../ is not a difference. */
export function lostLines(repo, oldText) {
  const norm = (l) => l.replace(/\]\((?:\.\.\/)+/g, '](').trimEnd();
  const left = new Map();
  for (const p of [join(repo, 'CLAUDE.md'), ...walk(join(repo, NOTES))]) {
    for (const l of readFileSync(p, 'utf8').split('\n')) left.set(norm(l), (left.get(norm(l)) || 0) + 1);
  }
  const lost = [];
  oldText.split('\n').forEach((l, i) => {
    const k = norm(l);
    if (!k) return;
    const n = left.get(k) || 0;
    if (n) left.set(k, n - 1);
    else lost.push(`${i + 1}: ${l}`);
  });
  return lost;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const args = process.argv.slice(2);
  const at = args.indexOf('--proof');
  const old = at >= 0 ? args.splice(at, 2)[1] : null;
  if (at >= 0 && !old) { console.error('--proof needs the old file'); process.exit(2); }
  const repo = resolve(args[0] || '.');
  const bad = old
    ? lostLines(repo, readFileSync(old, 'utf8')).map((l) => `not found anywhere: ${l}`)
    : notesProblems(repo);
  bad.forEach((b) => console.log(b));
  const size = statSync(join(repo, 'CLAUDE.md')).size;
  console.log(bad.length ? `${bad.length} to look at` : `ok — CLAUDE.md is ${size} bytes${old ? ', and no line of the old file is lost' : ''}`);
  process.exit(bad.length ? 1 : 0);
}
