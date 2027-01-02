/**
 * Boards an old release left, opened by today's code (OR-144).
 *
 * Every other suite opens a new database, so what openDb (src/db.js) does to a
 * customer's own rows ran on nothing. test/fixtures/boards/<version>.sql is a
 * real board's database as that release wrote it (make.sh there). Each is
 * opened twice, as two starts of an updated board, and then:
 *   - every row the old board held is still there as it was, but for the
 *     changes named in CHANGES, which are the ones a release meant to make;
 *   - what was added since is empty, or at its default;
 *   - its tables have the columns a new board's have, and the store opens on it;
 *   - the second start changes nothing.
 *
 * A red here after a change to src/db.js is either a change meant for old rows,
 * which then goes in CHANGES with its version, or harm to somebody's board.
 */
import '../src/node-floor.js';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import { openDb, makeStore } from '../src/db.js';

const HERE = fileURLToPath(new URL('./fixtures/boards/', import.meta.url));
const DIR = mkdtempSync(join(tmpdir(), 'orch-old-boards-'));
let red = 0;
const ok = (yes, what, detail = '') => { console.log(`  ${yes ? '✓' : '✗'} ${what}${yes ? '' : `\n      ${detail}`}`); if (!yes) red += 1; };
const older = (a, b) => { const [x, y] = [a, b].map((v) => v.split('.').map(Number)); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] < y[i]; return false; };
const ended = /^the desk's Claude Code ended \(/;
const onPurpose = /^the desk's Claude Code ended \((SIGTERM|code 143)\)/;
const standing = (r) => ({ ...r, awaiting_kind: null, awaiting_message: null, awaiting_since: null, ...('awaiting_code' in r ? { awaiting_code: null } : {}) });

/**
 * What an update means to change in rows that are there, oldest first:
 * [the release that did it, the table, what becomes of a row (null: it goes), why].
 */
const CHANGES = [
  ['0.17.1', 'turns', (r) => (r.role === 'error' && onPurpose.test(r.text) ? null : r), 'an end somebody asked for is taken out of the conversation'],
  ['0.17.1', 'turns', (r) => (r.role === 'error' && ended.test(r.text) ? { ...r, role: 'context', tool_name: 'host', ...('code' in r ? { code: 'agent_exited' } : {}) } : r), 'any other end is a quiet line'],
  ['0.17.1', 'agent_sessions', (r) => (r.awaiting_kind === 'error' && ended.test(r.awaiting_message) ? standing(r) : r), 'and no desk stands on one'],
  ['0.19.7', 'agent_sessions', (r, was) => (r.awaiting_kind === 'error' && was.turns.some((t) => t.channel === r.channel && t.agent === r.agent && ['user', 'assistant'].includes(t.role) && t.created_at > r.awaiting_since) ? standing(r) : r), 'nor on an error it went on from'],
  ['0.17.11', 'personas', (r) => (r.agent === 'never-seated' ? null : r), 'a refused take leaves no desk'],
  ['0.20.0', 'agent_profile', (r) => ({ ...r, gender: { m: 'male', f: 'female' }[r.gender] ?? r.gender }), "the wizard's m and f are written out"],
];
/** Rows an update writes of its own: [the release, the table, how one is known, how many]. */
const WRITES = [['0.17.11', 'admin_events', (r) => r.action === 'desk.take.refused' && r.actor === 'the board' && r.target === 'never-seated', 1]];

const tablesOf = (db) => db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map((r) => r.name);
const columnsOf = (db, t) => db.prepare(`PRAGMA table_info("${t}")`).all();
const read = (db) => Object.fromEntries(tablesOf(db).map((t) => [t, db.prepare(`SELECT * FROM "${t}" ORDER BY rowid`).all()]));
const shapeOf = (db) => Object.fromEntries(tablesOf(db).map((t) => [t, columnsOf(db, t).map((c) => `${c.name} ${c.type}${c.notnull ? ' NOT NULL' : ''}${c.dflt_value === null ? '' : ` DEFAULT ${c.dflt_value}`}`).sort()]));
const quiet = (fn) => { const { log, warn } = console; console.log = () => {}; console.warn = () => {}; try { return fn(); } finally { Object.assign(console, { log, warn }); } };
/** One start of an updated board on the file: what it reads as afterwards. */
const start = (path) => quiet(() => { const db = openDb(path); try { makeStore(db); return { rows: read(db), shape: shapeOf(db) }; } finally { db.close(); } });
/** The first row that differs, in words short enough to read. */
const differs = (want, got) => {
  const i = Array.from({ length: Math.max(want.length, got.length) }, (_, k) => k).find((k) => JSON.stringify(want[k]) !== JSON.stringify(got[k]));
  return i === undefined ? null : `row ${i + 1} of ${want.length}: want ${JSON.stringify(want[i])?.slice(0, 300)}\n      got  ${JSON.stringify(got[i])?.slice(0, 300)}`;
};

try {
  const fresh = start(join(DIR, 'new.db')).shape;
  const versions = readdirSync(HERE).map((f) => /^(\d+\.\d+\.\d+)\.sql$/.exec(f)?.[1]).filter(Boolean).sort((a, b) => (older(a, b) ? -1 : 1));
  ok(versions.length >= 3, `the boards kept: ${versions.join(', ')}`);

  const shown = new Set(); // the changes some kept board had a row for
  for (const v of versions) {
    console.log(`\na board ${v} left, opened by this version`);
    const path = join(DIR, `${v}.db`);
    const old = new Database(path);
    old.exec(readFileSync(join(HERE, `${v}.sql`), 'utf8'));
    const was = read(old);
    old.close();
    const full = ['messages', 'tasks', 'contracts', 'contract_history', 'saved_prompts', 'turns', 'agent_sessions', 'agent_profile', 'personas', 'hosts', 'hosted_desks', 'buildings', 'meeting_rooms', 'desk_flags'];
    ok(full.every((t) => was[t]?.length), 'it holds what people keep: messages, tasks, contracts, prompts, conversations, desks, meetings', full.filter((t) => !was[t]?.length).join(', '));

    let now;
    try { now = start(path); } catch (err) { ok(false, 'it opens', err.message); continue; }
    const due = CHANGES.filter(([since]) => older(v, since));
    for (const c of due) if (was[c[1]].some((r) => JSON.stringify(c[2](r, was)) !== JSON.stringify(r))) shown.add(c);
    const wrong = [];
    let kept = 0;
    for (const [t, rows] of Object.entries(was)) {
      if (!now.rows[t]) { wrong.push(`${t}: the table is gone`); continue; }
      const want = due.filter(([, of]) => of === t).reduce((rs, [, , change]) => rs.map((r) => change(r, was)).filter(Boolean), rows);
      const mine = WRITES.filter(([since, of]) => of === t && older(v, since));
      const got = now.rows[t].filter((r) => !mine.some(([, , is]) => is(r)));
      const cols = columnsOfRow(rows);
      const d = differs(want, got.map((r) => only(r, cols)));
      if (d) wrong.push(`${t}, ${d}`);
      kept += got.length;
      for (const [since, , is, n] of mine) if (now.rows[t].filter(is).length !== n) wrong.push(`${t}: ${since} writes ${n} row, found ${now.rows[t].filter(is).length}`);
    }
    ok(!wrong.length, `every row is as it was, but for those changes (${kept} rows in ${Object.keys(was).length} tables)`, wrong.join('\n      '));

    const filled = Object.entries(now.rows).filter(([t, rows]) => !was[t] && rows.length).map(([t]) => t);
    for (const [t, rows] of Object.entries(was)) {
      const before = new Set(columnsOfRow(rows));
      if (!rows.length || !now.rows[t]?.length) continue;
      for (const c of columnsNow(now, t).filter((x) => !before.has(x.name))) {
        const odd = now.rows[t].filter((r) => String(r[c.name] ?? null) !== String(c.dflt) && !(t === 'turns' && r.code === 'agent_exited'));
        if (odd.length) filled.push(`${t}.${c.name}`);
      }
    }
    ok(!filled.length, 'what was added since is empty, or at its default', filled.join(', '));
    const shape = Object.keys(fresh).filter((t) => JSON.stringify(now.shape[t]) !== JSON.stringify(fresh[t]));
    ok(!shape.length, `its tables have a new board's columns, and the store opens on it (${Object.keys(fresh).length} tables)`, shape.map((t) => `${t}: new ${JSON.stringify(fresh[t]?.filter((c) => !now.shape[t]?.includes(c)))}, this ${JSON.stringify(now.shape[t]?.filter((c) => !fresh[t].includes(c)))}`).join('\n      '));
    const again = start(path);
    const moved = Object.keys(now.rows).filter((t) => JSON.stringify(now.rows[t]) !== JSON.stringify(again.rows[t]));
    ok(!moved.length, 'and a second start changes nothing', moved.map((t) => `${t}, ${differs(now.rows[t], again.rows[t] ?? [])}`).join('\n      '));
  }

  console.log('\nthe changes an update means to make');
  for (const c of CHANGES) ok(shown.has(c), `${c[0]}, ${c[1]}: ${c[3]}`, 'no kept board has a row it changes, so nothing here proves it');
} finally {
  rmSync(DIR, { recursive: true, force: true });
}
console.log(red ? `\n✗ ${red} red` : '\nold boards: every row green');
process.exit(red ? 1 : 0);

function columnsOfRow(rows) { return rows.length ? Object.keys(rows[0]) : []; }
function only(r, cols) { return Object.fromEntries(cols.map((c) => [c, r[c]])); }
function columnsNow(now, t) { return now.shape[t].map((s) => { const [name] = s.split(' '); const m = / DEFAULT (.*)$/.exec(s); return { name, dflt: m ? m[1].replace(/^'(.*)'$/, '$1') : null }; }); }
