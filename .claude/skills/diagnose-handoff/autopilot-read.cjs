#!/usr/bin/env node
/**
 * "Did Autopilot nudge this agent, and why not again?" read off a board's
 * database, read-only. Built the evening costmo asked it of mobile-dev
 * (2026-12-02, 0.17.3): the answer was one mid-turn nudge, two minutes into a
 * turn that then ran 16 minutes, which is the rule (one nudge a working
 * spell, the next at the turn's end). Reading this took one command.
 *
 *   node .claude/skills/diagnose-handoff/autopilot-read.cjs <agent> [since] [db]
 *
 * <since>: a UTC time 'YYYY-MM-DD HH:MM:SS' (default: two hours ago).
 * [db]: the board's file (default: the desktop app's board on this Mac). The
 * Docker board's database is in its container's volume: read it there with
 * `docker compose exec` (CLAUDE.md, "The host").
 *
 * Prints the agent's desk_autopilot row, every user / context / error turn
 * since (an auto-nudge is the user turn beginning "nudge — auto-nudge:"),
 * and a count of its assistant, tool and thinking turns since with the
 * first and last time: a run of tool turns with no user turn between is one
 * working spell, which takes one auto-nudge at most.
 *
 * Then its Autopilot audit rows since (autopilot.on / off / pause / resume,
 * with who and why), and the operator's own acts on the board in that time
 * (an answered prompt, a read, a hide), because "why did it not wake" is
 * nearly always a pause and what did, or did not, lift it. 2026-12-03: every
 * agent paused `away` at 14:01:31, costmo's answer at 14:42 resumed nobody,
 * and his bell at 14:43 resumed one; the rows said so in one read.
 *
 * Its unread count and `working` are the board's live view, not the
 * database's: read them with curl -s <board>/api/floor (desk.nudge,
 * desk.working, desk.autopilot).
 */
const path = require('path');
const [agent, sinceArg, dbArg] = process.argv.slice(2);
if (!agent) { console.error('usage: autopilot-read.cjs <agent> [since] [db]'); process.exit(1); }
const Database = require(path.join(__dirname, '../../../node_modules/better-sqlite3'));
const dbPath = dbArg ?? path.join(process.env.HOME, 'Library/Application Support/Orchestratinator/board/orchestratinator.db');
const db = new Database(dbPath, { readonly: true, fileMustExist: true });
const since = sinceArg ?? new Date(Date.now() - 2 * 3600_000).toISOString().replace('T', ' ').slice(0, 19);

console.log(`board ${dbPath}\nagent ${agent}, since ${since} UTC\n`);
for (const r of db.prepare('SELECT * FROM desk_autopilot WHERE agent = ?').all(agent)) {
  console.log('desk_autopilot', { ...r, last: r.last_ms ? new Date(r.last_ms).toISOString() : null });
}
console.log('\nuser / context / error turns:');
for (const r of db.prepare("SELECT created_at, role, tool_name, substr(text, 1, 100) AS t FROM turns WHERE agent = ? AND created_at > ? AND role IN ('user', 'context', 'error') ORDER BY id").all(agent, since)) {
  console.log(`  ${r.created_at}  ${r.role}${r.tool_name ? `/${r.tool_name}` : ''}  ${String(r.t).replace(/\n/g, ' ')}`);
}
console.log('\nworking turns:');
for (const r of db.prepare("SELECT role, count(*) AS n, min(created_at) AS first, max(created_at) AS last FROM turns WHERE agent = ? AND created_at > ? AND role IN ('assistant', 'tool', 'thinking') GROUP BY role").all(agent, since)) {
  console.log(`  ${r.role}: ${r.n}, ${r.first} → ${r.last}`);
}
console.log('\nAutopilot audit rows (this agent), and the operator\'s acts on the board, since:');
for (const r of db.prepare("SELECT created_at, action, actor, target, substr(detail, 1, 90) AS d FROM admin_events WHERE created_at > ? AND ((action LIKE 'autopilot.%' AND target = ?) OR (actor NOT IN ('the board', '(server)') AND action NOT LIKE 'autopilot.%')) ORDER BY id").all(since, agent)) {
  console.log(`  ${r.created_at}  ${r.action}  ${r.actor}${r.target ? ` → ${r.target}` : ''}  ${String(r.d ?? '').replace(/\n/g, ' ')}`);
}
