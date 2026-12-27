// OR-5 M4: user turns per desk folder / per conversation per local day, transcripts of folders the board has as desks.
import { readdirSync, statSync, createReadStream, readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { join } from 'node:path';
import { homedir } from 'node:os';
const ROOT = join(homedir(), '.claude', 'projects');
const slugs = new Set(readFileSync('desk-cwds.txt', 'utf8').trim().split('\n').map((c) => c.replace(/[^a-zA-Z0-9]/g, '-')));
const day = (ts) => new Date(ts).toLocaleDateString('en-CA', { timeZone: 'America/Los_Angeles' });
const F = new Map(), S = new Map(), kinds = new Map(); let files = 0, bytes = 0;
const bump = (m, k) => m.set(k, (m.get(k) ?? 0) + 1);
for (const p of readdirSync(ROOT)) {
  if (!slugs.has(p)) continue;
  for (const f of readdirSync(join(ROOT, p)).filter((f) => f.endsWith('.jsonl'))) {
    const full = join(ROOT, p, f); files++; bytes += statSync(full).size;
    for await (const l of createInterface({ input: createReadStream(full), crlfDelay: Infinity })) {
      if (!l.includes('"type":"user"')) continue;
      let r; try { r = JSON.parse(l); } catch { continue; }
      if (r.type !== 'user' || r.isSidechain || !r.timestamp || r.isMeta || r.isCompactSummary) continue;
      const c = r.message?.content;
      const text = typeof c === 'string' ? c : Array.isArray(c) && !c.some((x) => x.type === 'tool_result') ? (c.find((x) => x.type === 'text')?.text ?? '') : '';
      if (!text.trim()) continue;
      const kind = /^<local-command|^<command-name|^<command-message/.test(text) ? 'slash/local command' : /^<task-notification/.test(text) ? 'task-notification' : /^\[Request interrupted/.test(text) ? 'interrupt marker' : /^<system-reminder/.test(text) ? 'system-reminder' : /^nudge/.test(text) ? 'nudge' : /^<meeting|^<channel|^<other-sessions/.test(text) ? 'board note' : 'said';
      bump(kinds, kind);
      if (kind === 'slash/local command' || kind === 'interrupt marker') continue;   // start no turn of their own
      const d = day(Date.parse(r.timestamp));
      bump(F, p + '|' + d); bump(S, f + '|' + d);
    }
  }
}
const pct = (a, p) => a[Math.min(a.length - 1, Math.floor(a.length * p))];
const stat = (m) => { const a = [...m.values()].sort((x, y) => x - y); const ds = [...new Set([...m.keys()].map((k) => k.split('|')[1]))].sort(); return { units: new Set([...m.keys()].map((k) => k.split('|')[0])).size, days: ds.length, first: ds[0], last: ds.at(-1), unitDays: a.length, turns: a.reduce((x, y) => x + y, 0), median: pct(a, 0.5), p90: pct(a, 0.9), p95: pct(a, 0.95), p99: pct(a, 0.99), max: a.at(-1), mean: +(a.reduce((x, y) => x + y, 0) / a.length).toFixed(1) }; };
console.log('files', files, 'MB', Math.round(bytes / 1e6));
console.log('kinds', JSON.stringify([...kinds]));
console.log('per FOLDER per day', JSON.stringify(stat(F)));
console.log('per CONVERSATION per day', JSON.stringify(stat(S)));
const per = new Map(); for (const [k, u] of F) { const [p, d] = k.split('|'); const e = per.get(p) ?? { n: 0, lo: d, hi: d, u: 0 }; e.n++; e.u += u; if (d < e.lo) e.lo = d; if (d > e.hi) e.hi = d; per.set(p, e); }
let ad = 0, cal = 0; const yr = [];
for (const [p, e] of per) { const c = Math.round((Date.parse(e.hi) - Date.parse(e.lo)) / 864e5) + 1; ad += e.n; cal += c; if (c >= 14) yr.push(Math.round(e.u / c * 365)); }
yr.sort((a, b) => a - b);
console.log('folders', per.size, 'active share of calendar days', (ad / cal).toFixed(3), ad, cal);
console.log('turns per folder per year, folders seen 14+ days:', yr.length, 'median', pct(yr, 0.5), 'p95', pct(yr, 0.95), 'max', yr.at(-1), 'mean', Math.round(yr.reduce((a, b) => a + b, 0) / yr.length));
