/**
 * Several sections of test/host.mjs as one short suite, for a mutant whose
 * section leans on earlier ones (host-section.sh takes one section alone).
 * Writes test/host-cut.mjs in <tree>, a copy outside the repo.
 *
 *   node host-cut.mjs <tree> pick "<heading>" ["<heading>"…]   those sections, in the order given
 *   node host-cut.mjs <tree> until "<heading>"                 everything up to that section's end
 *   cd <tree> && HOST_TEST_PORT=8931 node test/host-cut.mjs
 *
 * Read the unmutated cut first, its count as well as its reds: a section left
 * out can stop the cut before the row (170 rows where 394 were due), and the
 * mutant then reads as survived (0.19.12, twice). Known needs: "where the
 * shared secret comes from" wants "which board this host serves"; the two
 * folder dialog sections want "the folder picker and moving a desk". A cut
 * without the first sections has a red or two of its own
 * ("with no window open yet…"): compare with them, and run the whole suite once.
 */
import { readFileSync, writeFileSync } from 'node:fs';
const [tree, mode, ...heads] = process.argv.slice(2);
const l = readFileSync(tree + '/test/host.mjs', 'utf8').split('\n');
const head = (x) => /^  console\.log\('\\n/.test(x);
const end = l.findIndex((x) => x.startsWith('} catch (err) {'));
const range = (h) => { const a = l.findIndex((x) => head(x) && x.includes(h)); if (a < 0) throw new Error('no section ' + h); let b = l.findIndex((x, i) => i > a && head(x)); if (b < 0 || b > end) b = end; return [a, b]; };
const trim = (rows) => { let i = rows.length - 1; while (i > 0 && !rows[i].trim()) i--; if (/\*\/\s*$/.test(rows[i])) { let j = i; while (!/^\s*\/\*/.test(rows[j])) j--; return rows.slice(0, j); } while (i > 0 && /^  \/\//.test(rows[i])) i--; return rows.slice(0, i + 1); };
let out;
if (mode === 'until') { const [, b] = range(heads[0]); out = [...trim(l.slice(0, b)), ...l.slice(end)]; }
else { const start = l.findIndex((x) => head(x) && x.includes('local scope')); out = [...l.slice(0, start), ...heads.flatMap((h) => trim(l.slice(...range(h)))), ...l.slice(end)]; }
writeFileSync(tree + '/test/host-cut.mjs', out.join('\n'));
