#!/usr/bin/env node
/**
 * What the floor files when a desk's REAL Claude Code ends, three ways (task
 * 430, 0.17.1 round, 2026-12-02, on 2.1.332). Run by desk-exit-probe.sh, which
 * stands up the scratch board, the dev host and the folder, and tears them
 * down; this file is the driver alone.
 *
 *   node desk-exit-probe.mjs <board> <host id> <folder> <host log> take|term|kill|midkill|mark|show <mark>|talk <word>
 *
 * The rule it holds (costmo, 2026-12-01, CLAUDE.md "What is fixed by a
 * normal interaction is not an error"): ended on purpose (SIGTERM, or the
 * host's own stop) files nothing; ended otherwise (SIGKILL) files one quiet
 * `host` context line, code agent_exited; neither raises a state, a queue
 * entry or a needs[] row; and the next message starts it again.
 *
 * The desk's pid is read from the host's log ("Claude Code started (pid N)"):
 * /api/floor does not carry it. `hosted.window` there is the desk's name, and
 * `proc:<pid>` is the host's windowMark, kept on the board's row only.
 */
import { readFileSync } from 'node:fs';
import { execSync } from 'node:child_process';

const [BOARD, HOST, FOLDER, LOG, PHASE, ARG] = process.argv.slice(2);
const CH = 'probe', AGENT = FOLDER?.split('/').filter(Boolean).at(-1);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const j = async (p, b) => (await fetch(BOARD + p, b === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) })).json().catch(() => ({}));
const until = async (fn, ms = 90_000) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) return null; await sleep(500); } };
const floor = () => j('/api/floor');
const desk = async () => ((await floor()).channels?.find((c) => c.channel === CH)?.desks ?? []).find((d) => d.agent === AGENT) ?? null;
const rows = async () => (await j(`/api/floor/turns?channel=${CH}&agent=${AGENT}&limit=500`)).rows ?? [];
const lastId = async () => Math.max(0, ...(await rows()).map((r) => r.id));
const since = async (m) => (await rows()).filter((r) => r.id > m);
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const startedRe = new RegExp(`${CH}/${AGENT}: Claude Code started \\(pid (\\d+)\\)`, 'g');
const pidOf = () => { const m = [...readFileSync(LOG, 'utf8').matchAll(startedRe)].at(-1); const pid = m ? Number(m[1]) : null; return pid && alive(pid) ? pid : null; };
let fails = 0;
const row = (ok, what, saw = '') => { if (!ok) fails++; console.log(`  ${ok ? '✓' : '✗'} ${what}${saw ? `  — ${String(saw).slice(0, 220)}` : ''}`); };

const talk = async (word) => {
  const m = await lastId();
  await j('/api/floor/chat', { channel: CH, agent: AGENT, text: `Reply with exactly: ${word}` });
  const got = await until(async () => (await since(m)).find((t) => t.role === 'assistant' && t.text?.includes(word)));
  await until(async () => !(await desk())?.working, 30_000);
  return !!got;
};
const quiet = async (label, mark, { line }) => {
  const f = await floor(); const d = await desk();
  const turns = (await since(mark)).map((r) => ({ role: r.role, tool: r.tool_name, code: r.code ?? null, text: (r.text ?? '').slice(0, 100) }));
  if (line) row(turns.length === 1 && turns[0].role === 'context' && turns[0].tool === 'host' && turns[0].code === 'agent_exited', `${label}: exactly one quiet host line, agent_exited`, JSON.stringify(turns));
  else row(turns.length === 0, `${label}: nothing filed`, JSON.stringify(turns));
  row(!d?.session?.awaiting_kind, `${label}: no state on the desk`, `awaiting=${d?.session?.awaiting_kind} code=${d?.session?.awaiting_code}`);
  row(!(f.needs ?? []).length && !(f.queue ?? []).length, `${label}: needs[] and queue[] empty`, JSON.stringify({ needs: f.needs, queue: f.queue }));
};

if (PHASE === 'take') {
  await j('/api/floor/browse', { host_id: HOST, path: FOLDER.replace(/\/[^/]+$/, '') }); await sleep(1500);
  const took = await j('/api/floor/desk', { host_id: HOST, path: FOLDER, channel: CH, agent: AGENT });
  row(took.ok === true, 'Take a desk on the scratch folder', JSON.stringify(took));
  row(!!(await until(async () => (await desk())?.hosted?.live)), 'the desk is seated');
  row(await talk('PROBE-ONE'), 'a real Claude Code started and replied');
}
if (PHASE === 'term' || PHASE === 'kill') {
  if (!pidOf()) await talk(`PROBE-${PHASE.toUpperCase()}-START`);
  const pid = pidOf(); const mark = await lastId();
  console.log(`  ${PHASE === 'term' ? 'SIGTERM' : 'SIGKILL'} to ${pid}: ${execSync(`ps -o command= -p ${pid}`).toString().trim().slice(0, 90)}`);
  process.kill(pid, PHASE === 'term' ? 'SIGTERM' : 'SIGKILL');
  await until(async () => !pidOf(), 30_000); await sleep(4000);
  await quiet(PHASE === 'term' ? 'SIGTERM (on purpose)' : 'SIGKILL (not on purpose)', mark, { line: PHASE === 'kill' });
  row(await talk(`PROBE-AFTER-${PHASE.toUpperCase()}`), `${PHASE}: the next message starts it again`);
}
// A SIGKILL in the middle of a turn (0.19.11, mobile-dev 15863): what the
// floor files on the message whose turn was cut, on the desk and in
// needs[]. Printed as read, then the one rule every end holds: the next
// message starts it again. The phone shows `exited` or `not_taken` on the
// lost message's turn as an error on purpose, so that is said, not failed.
if (PHASE === 'midkill') {
  if (!pidOf()) await talk('PROBE-MIDKILL-START');
  const mark = await lastId();
  // No tool, and long: a tool's quick answer can end the turn before the
  // board reads it as working (the first run, 2026-12-21, killed it after
  // `seq 1 600` had run, which still filed no reply).
  await j('/api/floor/chat', { channel: CH, agent: AGENT, text: 'Without using any tools, write a story of about 1500 words about a lighthouse keeper.' });
  const busy = await until(async () => (await desk())?.working, 60_000);
  await sleep(2000);
  const pid = pidOf();
  row(!!busy && !!pid && !!(await desk())?.working, 'the turn is running when it is killed', `working=${(await desk())?.working} pid=${pid}`);
  console.log(`  SIGKILL mid-turn to ${pid}`);
  if (pid) process.kill(pid, 'SIGKILL');
  await until(async () => !pidOf(), 30_000); await sleep(5000);
  const f = await floor(); const d = await desk();
  const turns = (await since(mark)).map((r) => ({ role: r.role, tool: r.tool_name, code: r.code ?? null, passing: r.passing ?? null, text: (r.text ?? '').slice(0, 80) }));
  console.log(`  filed: ${JSON.stringify(turns.filter((t) => t.role !== 'assistant' && t.role !== 'thinking'))}`);
  console.log(`  desk: working=${d?.working} awaiting=${d?.session?.awaiting_kind ?? null} code=${d?.session?.awaiting_code ?? null} delivery=${JSON.stringify(d?.delivery ?? null)}`);
  console.log(`  needs: ${JSON.stringify((f.needs ?? []).map((n) => ({ type: n.type, agent: n.agent, code: n.code ?? null })))}  queue: ${JSON.stringify(f.queue ?? [])}`);
  row(await talk('PROBE-AFTER-MIDKILL'), 'midkill: the next message starts it again');
}
if (PHASE === 'mark') console.log(await lastId());
if (PHASE === 'show') await quiet('the host stopped and restarted (an app quit)', Number(ARG), { line: false });
if (PHASE === 'talk') row(await talk(ARG), `${ARG}: the next message starts it again`);
process.exit(fails ? 1 : 0);
