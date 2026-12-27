// B2: the two runs' answers, field by field. Every path that differs is printed.
import { readFileSync } from 'node:fs';
const P = '/private/tmp/or5-core-proof/B';
const j = (f) => JSON.parse(readFileSync(f, 'utf8'));
const diffs = (a, b, at = '', out = []) => {
  if (a && b && typeof a === 'object' && typeof b === 'object') { for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) diffs(a[k], b[k], `${at}.${k}`, out); return out; }
  if (JSON.stringify(a) !== JSON.stringify(b)) out.push(`${at}: 0.20.2 ${JSON.stringify(a)?.slice(0, 200)} | 0.20.3 ${JSON.stringify(b)?.slice(0, 200)}`);
  return out;
};
const byId = (rows) => Object.fromEntries(rows.map((r) => [r.id, r]));
for (const f of ['addons.json', 'addons-after-turn.json']) {
  const o = j(`${P}/old/${f}`); const n = j(`${P}/new/${f}`);
  console.log(`\n${f}: rows`);
  for (const d of diffs(byId(o.addons), byId(n.addons))) console.log('  ', d);
  console.log(`${f}: the rest of the answer`);
  for (const d of diffs({ ...o, addons: null }, { ...n, addons: null })) console.log('  ', d);
}
console.log('\nGET /api/addons/list');
for (const d of diffs(byId(j(`${P}/old/list-answer.json`).list), byId(j(`${P}/new/list-answer.json`).list))) console.log('  ', d);
console.log('\nPOST /api/addons/add answers');
for (const d of diffs(j(`${P}/old/add-answers.json`), j(`${P}/new/add-answers.json`))) console.log('  ', d);
console.log('\nsummary.json');
for (const d of diffs(j(`${P}/old/summary.json`), j(`${P}/new/summary.json`))) console.log('  ', d);
const s = j(`${P}/new/summary.json`);
console.log('\n0.20.3 summary:', JSON.stringify({ ...s, list_hits: s.list_hits.length, host_files: s.host_files.length }));
console.log('host files (0.20.3):', s.host_files.join(' '));
console.log('list hits (0.20.3):', s.list_hits.join(' | '));
