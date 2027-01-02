#!/bin/bash
# Run one section of test/host.mjs, or a section's mutants, in a copy of the
# repo: the suite's set-up, the section, its clean-up. About 30 s a run where
# the whole suite takes eight minutes.
#
#   host-section.sh "<first words the section prints>"                 the section as it is
#   host-section.sh "<first words>" <mutants-*.suite.json>             each mutant of the list
#
# Only for a section that starts a host and desks of its own (its own root):
# one that uses the desk `free` as an earlier section left it goes red here.
# The whole suite is still what says the change is right.
set -eu
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
WORDS="$1"; LIST="${2:-}"
[ -z "$LIST" ] || LIST="$(cd "$(dirname "$LIST")" && pwd)/$(basename "$LIST")"
COPY="$("$HERE/copy-repo.sh" "${TMPDIR:-/tmp}/orch-host-section-$$")"
trap 'rm -rf "$COPY"' EXIT
. "$HERE/../../../scripts/node-floor.sh" 2>/dev/null
cd "$COPY"
node - "$WORDS" "$LIST" <<'JS'
const fs = require('node:fs'); const { spawnSync } = require('node:child_process');
const [words, list] = process.argv.slice(2);
const t = fs.readFileSync('test/host.mjs', 'utf8');
// A heading is written with two spaces before its words or with none.
const said = words.replaceAll("'", "\\'");
const from = [`  console.log('\\n  ${said}`, `\n  console.log('\\n${said}`].map((h) => t.indexOf(h)).find((i) => i >= 0) ?? -1;
if (from < 0) { console.error(`no section prints "${words}"`); process.exit(2); }
const rest = t.slice(from + 10);
const next = rest.search(/\n  console\.log\('\\n/);
const end = next < 0 ? t.lastIndexOf('\n} catch (err) {') : from + 10 + next;
const start = t.indexOf("  console.log('\\n  local scope');");
// A comment that opens the next section is cut with it.
let body = t.slice(from, end); const c = body.lastIndexOf('\n  /* '); if (c > 0 && body.indexOf('*/', c) > 0 && !/\n  [^ *]/.test(body.slice(body.indexOf('*/', c) + 2))) body = body.slice(0, c);
fs.writeFileSync('test/host-section.mjs', `${t.slice(0, start)}${body}\n${t.slice(t.lastIndexOf('\n} catch (err) {') + 1)}`);
const run = () => { const r = spawnSync('node', ['test/host-section.mjs'], { encoding: 'utf8', env: { ...process.env, HOST_TEST_PORT: process.env.HOST_TEST_PORT ?? '8931' }, timeout: 240000 }); return { out: r.stdout, red: r.stdout.split('\n').filter((l) => /^\s*✗/.test(l)), ok: r.stdout.split('\n').filter((l) => /^\s*✓/.test(l)).length, code: r.status, err: r.stderr }; };
const base = run();
console.log(`as it is: ${base.ok} passed, ${base.red.length} failed, exit ${base.code}`); if (base.code !== 0) { console.log(base.red.join('\n') || base.err.slice(-1500)); process.exit(1); }
if (list) {
  let missed = 0;
  for (const [name, , file, was, now] of JSON.parse(fs.readFileSync(list, 'utf8'))) {
    const src = fs.readFileSync(file, 'utf8');
    if (src.split(was).length !== 2) { console.log(`DOES NOT APPLY  ${name}`); missed++; continue; }
    fs.writeFileSync(file, src.replace(was, () => now)); const r = run(); fs.writeFileSync(file, src);
    if (r.code === 0) missed++;
    console.log(`${r.code === 0 ? 'SURVIVED' : 'caught  '}  ${name}${r.red[0] ? `\n            ${r.red[0].trim().slice(0, 150)}` : ''}`);
  }
  process.exit(missed ? 1 : 0);
}
JS
