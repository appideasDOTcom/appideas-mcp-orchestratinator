// A usage limit's restart message on a real Claude Code desk, across a board
// restart (OR-6). Run it through limit-restart-probe.sh. A real limit cannot
// be made, so the reset is written into the scratch board's own database the
// way a limit leaves it (agent_sessions.awaiting_until, three minutes ago);
// everything after that is the board's and the agent's own doing.
//   1  Autopilot on: the restart message is sent, once
//   2  the board is ended as soon as that row is seen, the reset is put back
//      (the agent's turn had emptied it), and the board is started again on
//      the same database; 90 s more: still one.
// It does not tell the fix from its absence: with the write of limit_done_ms
// taken out of src/floor.js it also read 1 and 1, because a real agent's turn
// has begun and empties the reset again before the new board's first look.
// The row that is red without the fix is test/autopilot.mjs's (a desk that
// takes no turn). What this shows is that the fix costs a real desk nothing.
// It prints RESULT lines and the kept values; read them, there is no verdict.
// 2026-12-29 readings (2.1.358), three runs: 1 before the restart, 1 after it.
// node limit-restart-probe.mjs <board> <host id> <folder> <state.json {port,key,db,repo,pidfile,log}>
import { readFileSync, writeFileSync, openSync } from 'node:fs';
import { dirname } from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
const [BOARD, HOST, FOLDER, STATE] = process.argv.slice(2);
const st = JSON.parse(readFileSync(STATE, 'utf8'));
const CH = 'ap';
const AGENT = FOLDER.split('/').filter(Boolean).at(-1);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const t0 = Date.now();
const log = (...a) => console.log(`+${((Date.now() - t0) / 1000).toFixed(1)}s`, ...a);
const json = (path, body) => fetch(`${BOARD}${path}`, body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const until = async (fn, ms = 60_000, every = 500) => { const end = Date.now() + ms; for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() > end) return null; await sleep(every); } };
const desk = async () => ((await (await json('/api/floor')).json()).channels.find((c) => c.channel === CH)?.desks ?? []).find((d) => d.agent === AGENT) ?? null;
const rows = async () => ((await (await json(`/api/floor/turns?channel=${CH}&agent=${AGENT}&limit=500`)).json()).rows ?? []).sort((a, b) => a.id - b.id);
const restarts = async () => (await rows()).filter((r) => r.nudge === 'autopilot' && /usage limit that ended your last turn has reset/.test(r.text ?? ''));
const sql = (q) => execFileSync('sqlite3', [st.db, q], { encoding: 'utf8' }).trim();
const kept = () => `limit_done_ms=${sql(`SELECT COALESCE(limit_done_ms,'null') FROM desk_autopilot WHERE channel='${CH}' AND agent='${AGENT}'`)} awaiting_until=${sql(`SELECT COALESCE(MAX(awaiting_until),'null') FROM agent_sessions WHERE channel='${CH}' AND agent='${AGENT}'`)}`;

log(`board ${BOARD} host ${HOST} desk ${CH}/${AGENT}`);
log('browse', (await json('/api/floor/browse', { host_id: HOST, path: dirname(FOLDER) })).status);
await sleep(2000);
log('take', (await json('/api/floor/desk', { host_id: HOST, path: FOLDER, channel: CH, agent: AGENT })).status);
log('live', !!(await until(async () => (await desk())?.hosted?.live)));
log('chat', (await json('/api/floor/chat', { channel: CH, agent: AGENT, text: 'Reply with exactly: READY' })).status);
log('replied READY', !!(await until(async () => (await rows()).find((r) => r.role === 'assistant' && /READY/.test(r.text ?? '')), 180_000)));
await until(async () => { const d = await desk(); return d && !d.working; }, 120_000);

const reset = new Date(Date.now() - 180_000).toISOString();
sql(`UPDATE agent_sessions SET awaiting_until='${reset}' WHERE channel='${CH}' AND agent='${AGENT}' AND ended_at IS NULL`);
log('reset written', reset, '; the floor reads limit_resets_at', (await desk())?.session?.limit_resets_at);
log('on', (await json('/api/floor/autopilot', { channel: CH, agent: AGENT, on: true, period: 60 })).status);
const first = await until(async () => (await restarts())[0], 90_000, 150);
log(`1 RESULT: the restart message ${first ? `was sent, row #${first.id}` : 'was NOT sent within 90 s'}; ${kept()}`);

process.kill(Number(readFileSync(st.pidfile, 'utf8')), 'SIGKILL');
log('board ended (SIGKILL) as soon as the row was seen');
await sleep(1500);
// The agent's turn has begun by now, and its start emptied the reset. A board
// that ended before it heard of that start still holds the reset, so it is
// put back as it was: that board is the one a second message would come from.
sql(`UPDATE agent_sessions SET awaiting_until='${reset}' WHERE channel='${CH}' AND agent='${AGENT}' AND ended_at IS NULL`);
log(`the reset put back as the ended board would have held it; ${kept()}`);
const out = openSync(st.log, 'a');
const b = spawn(process.execPath, ['src/server.js'], { cwd: st.repo, detached: true, stdio: ['ignore', out, out], env: { ...process.env, ORCH_ADDONS_LIST: process.env.ORCH_ADDONS_LIST || 'off', PORT: String(st.port), DB_PATH: st.db, ORCH_AUTH_TOKEN: st.key, ORCH_WAKE_SPACING_MS: '0' } });
b.unref(); writeFileSync(st.pidfile, String(b.pid));
log('board started again', !!(await until(async () => (await fetch(`${BOARD}/health`)).ok, 30_000)), `; ${kept()}`);
log('host back', !!(await until(async () => (await desk())?.hosted?.live, 60_000)));
for (const at of [30, 60, 90]) { await sleep(30_000); const d = await desk(); log(`${at} s after: restart messages ${(await restarts()).length}; working ${d?.working}; limit_resets_at ${d?.session?.limit_resets_at ?? null}; ${kept()}`); }
const all = await restarts();
log(`2 RESULT: restart messages in all, across the board's restart: ${all.length}`);
(await rows()).slice(-8).forEach((r) => console.log('   ', `#${r.id} ${r.role}${r.nudge ? ` nudge=${r.nudge}` : ''} ${String(r.text ?? '').replace(/\s+/g, ' ').slice(0, 100)}`));
log('off', (await json('/api/floor/autopilot', { channel: CH, agent: AGENT, on: false })).status);
await until(async () => { const d = await desk(); return d && !d.working; }, 120_000);
log('leave', (await json('/api/floor/desk/leave', { channel: CH, agent: AGENT })).status);
await sleep(5000);
