#!/usr/bin/env node
/**
 * A board-sized database in a scratch file, through this tree's own schema
 * (openDb + makeStore), to time a query before changing it and to prove the
 * change answers the same. Written for 0.17.3's big-board items (QA's reviews
 * of #72 and #73), which it measured:
 *   - /api/floor/turns paging back: `(@before IS NULL OR id < @before)` kept
 *     SQLite off the index's id range: 15.65 ms -> 0.08 ms a page.
 *   - the oldest unread for Needs you: a second scan per poll, 188 ms in the
 *     worst case (agents with nothing for them since cursor 0) -> 0.2 ms by id.
 *
 *   node .claude/skills/measure-live-data/bench-big-board.mjs [messages=300000] [agents=40]
 *
 * Node 24 first (CLAUDE.md, Tests). Prints the timings of the store calls
 * named below, each averaged over five runs, and deletes its file. To time
 * another query: add it at the end, built from `store` (the board's own
 * statements) so it measures what ships. Compare two shapes on the same rows
 * and check the answers are equal, not only the times: the first cut of the
 * oldest-unread change was faster and wrong (a broadcast is the oldest
 * unread of many agents, and a Map keyed by message id kept one).
 */
import { rmSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import '../../../src/node-floor.js';
import { openDb, makeStore } from '../../../src/db.js';
import { oldestWaiting } from '../../../src/floor.js';

const N = Number(process.argv[2] ?? 300000);
const A = Number(process.argv[3] ?? 40);
const dir = join(process.env.TMPDIR ?? tmpdir(), `bench-big-board-${process.pid}`);
mkdirSync(dir, { recursive: true });
const file = join(dir, 'b.db');
const db = openDb(file);
const store = makeStore(db);
const agents = Array.from({ length: A }, (_, i) => `a${i}`);
for (const a of agents) db.prepare('INSERT INTO agents (channel, agent, poll_cursor) VALUES (?, ?, 0)').run('c', a);
const msg = db.prepare("INSERT INTO messages (channel, from_agent, to_agent, body, created_at) VALUES ('c', ?, ?, ?, datetime('now'))");
const turn = db.prepare("INSERT INTO turns (channel, agent, session_id, role, text, created_at) VALUES ('c', ?, 's', 'assistant', ?, datetime('now'))");
db.transaction(() => {
  for (let i = 0; i < N; i++) {
    msg.run(`a${i % A}`, i % 3 ? null : `a${(i + 1) % A}`, JSON.stringify(`m${i}`));
    turn.run(i % 10 ? 'big' : 'other', 'x'.repeat(40));
  }
})();
const time = (what, f) => { const t = performance.now(); let r; for (let i = 0; i < 5; i++) r = f(); console.log(`${what}: ${((performance.now() - t) / 5).toFixed(2)} ms`); return r; };

console.log(`${N} messages and turns, ${A} agents, everyone's cursor at 0`);
const unread = time('unreadCounts', () => store.unreadCounts());
const out = { channels: [{ channel: 'c', desks: unread.map((u) => ({ agent: u.agent, board: { unread: u.unread, unread_min_id: u.unread_min_id } })) }] };
const byScan = time('oldestWaiting by scan (0.17.2)', () => oldestWaiting(store));
const byId = time('oldestWaiting by id (0.17.3)', () => oldestWaiting(store, out));
console.log('same answers:', byScan.size === byId.size && [...byScan].every(([k, v]) => JSON.stringify(v.message) === JSON.stringify(byId.get(k)?.message)));
const mid = Math.floor(N / 2);
time(`recentTurns before=${mid}`, () => store.recentTurns('c', 'big', { before: mid, limit: 80 }));
time('recentTurns newest', () => store.recentTurns('c', 'big', { limit: 80 }));

db.close();
rmSync(dir, { recursive: true, force: true });
