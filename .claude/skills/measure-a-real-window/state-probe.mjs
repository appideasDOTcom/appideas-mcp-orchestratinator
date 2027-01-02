// A desk's turn state on a real Claude Code (0.17.7's QA round). Run it
// through state-probe.sh, which stands up the scratch board, the logging
// proxy (state-proxy.mjs) and a dev host whose Claude Code is the
// crash-loop wrapper (crashloop-claude.sh). Each phase prints a RESULT
// line; read them, there is no verdict.
//   A   L2: a Bash permission stands 15 s. The host says no waiting:command
//       while it stands, and the wait counts from the answer (~10 s after).
//   D1  a long turn with no tool (an essay): /api/floor `working` sampled
//       against the host's own turn span. A registration once reset it to
//       idle (69 of 75 reads idle before the fix, 0 after).
//   D2  the same with the board restarted mid-turn (23 of 27, then 0).
//   B1  working outranks waiting: a long foreground command reads working,
//       desk.waiting null, while the host says `command`.
//   B2  a background job after the turn: waiting:background, not working.
//   C   L4: a second session that crash-loops stands agent_crashloop, is
//       not started again by notices, and its sibling is told nothing of it.
// From A on, prompts are allowed at once (Claude Code asks for `node -e`
// even with Bash(node:*) allowed, and refuses a bare foreground `sleep`).
// node state-probe.mjs <board> <host id> <folder> <events log> <scratch> <repo> <port> <key>
import { readFileSync, existsSync, writeFileSync, unlinkSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { dirname } from 'node:path';
const [BOARD, HOST, FOLDER, EVLOG, ST, REPO, PORT, KEY] = process.argv.slice(2);
const CH = 'sp';
const AGENT = FOLDER.split('/').filter(Boolean).at(-1);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const t0 = Date.now();
const ts = () => `+${((Date.now() - t0) / 1000).toFixed(1)}s`;
const log = (...a) => console.log(ts(), ...a);
const json = (path, body) => fetch(`${BOARD}${path}`, body === undefined ? { signal: AbortSignal.timeout(5000) } : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(5000) });
const until = async (fn, ms = 60_000, every = 400) => { const end = Date.now() + ms; for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() > end) return null; await sleep(every); } };
const floor = async () => (await json('/api/floor')).json();
const deskOf = async (agent = AGENT) => ((await floor()).channels.find((c) => c.channel === CH)?.desks ?? []).find((d) => d.agent === agent) ?? null;
const rows = async (agent = AGENT) => ((await (await json(`/api/floor/turns?channel=${CH}&agent=${agent}&limit=500`)).json()).rows ?? []).sort((a, b) => a.id - b.id);
const lastId = async (agent = AGENT) => Math.max(0, ...(await rows(agent)).map((r) => r.id));
const chat = async (text, agent = AGENT) => { const r = await json('/api/floor/chat', { channel: CH, agent, text }); return { status: r.status, body: await r.json().catch(() => ({})) }; };
const said = async (re, mark, agent = AGENT) => (await rows(agent)).find((r) => r.id > mark && r.role === 'assistant' && re.test(r.text ?? ''));
const events = (since, agent = AGENT) => (existsSync(EVLOG) ? readFileSync(EVLOG, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []).filter((e) => e.t >= since && (!agent || e.agent === agent));
const iso = () => new Date().toISOString();
const sec = (a, b) => ((Date.parse(b) - Date.parse(a)) / 1000).toFixed(1);
const idle = () => until(async () => { const d = await deskOf(); return d && !d.working && !d.permission && d.hosted?.window_open ? d : null; }, 240_000);
let allowing = false;
const allower = async () => { while (allowing) { try { const d = await deskOf(); if (d?.permission?.request_id) { const r = await json('/api/floor/permission', { channel: CH, agent: AGENT, request_id: d.permission.request_id, decision: 'allow' }); log('auto-allowed', d.permission.summary ?? d.permission.tool, r.status); } } catch { /* next look */ } await sleep(700); } };

async function sample(ms, stop) {
  const out = [];
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try {
      const d = await deskOf();
      const r = (await rows()).at(-1);
      out.push({ at: iso(), working: !!d?.working, waiting: d?.waiting?.kind ?? null, last: r?.role, hs: d?.hosted?.state });
    } catch { out.push({ at: iso(), down: true }); }
    if (stop && (await stop().catch(() => false))) break;
    await sleep(500);
  }
  return out;
}
const span = (since) => {
  const ev = events(since).filter((e) => e.type === 'state');
  const w = ev.find((e) => e.state === 'working');
  const i = w && ev.find((e) => e.state === 'idle' && e.t > w.t);
  return { from: w?.t, to: i?.t };
};
const inTurn = (s, sp) => s.filter((x) => !x.down && sp.from && x.at > sp.from && (!sp.to || x.at < sp.to));

log(`board ${BOARD} host ${HOST} desk ${CH}/${AGENT}`);
await json('/api/floor/browse', { host_id: HOST, path: dirname(FOLDER) });
await sleep(2000);
log('take', (await json('/api/floor/desk', { host_id: HOST, path: FOLDER, channel: CH, agent: AGENT })).status);
log('live', !!(await until(async () => (await deskOf())?.hosted?.live, 60_000)));
let mark = await lastId();
await chat('Reply with exactly: READY');
log('READY', !!(await until(() => said(/READY/, mark), 180_000)));
await idle();

console.log('\n== A: L2, a Bash permission standing 15 s');
let since = iso();
mark = await lastId();
await chat("Use the Bash tool (not in the background) to run exactly this command: perl -e 'sleep 20; print qq(PERL-OK\\n)' . Then reply with the one word DONE.");
const p = await until(async () => (await deskOf())?.permission, 120_000);
log('permission', p ? `${p.request_id} ${JSON.stringify(p.summary ?? '').slice(0, 100)}` : 'NONE');
if (p) {
  const askedAt = iso();
  await sleep(15_000);
  const during = events(askedAt).filter((e) => e.type === 'waiting');
  const ans = await json('/api/floor/permission', { channel: CH, agent: AGENT, request_id: p.request_id, decision: 'allow' });
  const allowedAt = iso();
  log('allow', ans.status);
  const done = await until(() => said(/DONE/, mark), 120_000);
  const after = events(allowedAt).filter((e) => e.type === 'waiting');
  const firstCmd = after.find((e) => e.waiting?.kind === 'command');
  log(`A RESULT: while it stood (15 s) ${during.filter((e) => e.waiting?.kind === 'command').length} waiting:command from the host; after allow, first waiting:command ${firstCmd ? `${sec(allowedAt, firstCmd.t)} s on, since ${sec(allowedAt, firstCmd.waiting.since)} s from the allow, label "${firstCmd.waiting.label}"` : 'NONE'}; DONE ${!!done}`);
}
await idle();
allowing = true;
allower();

const ESSAY = 'Without using any tool, write an essay of about 2500 words on the history of tea, in plain paragraphs. End it with the line ESSAY-END.';
const judge = (name, s, sp) => {
  const t = inTurn(s, sp);
  const idleIn = t.filter((x) => !x.working);
  log(`${name} RESULT: turn ${sp.from?.slice(11, 19)}→${sp.to?.slice(11, 19) ?? 'open'}; ${t.length} reads in it, ${idleIn.length} NOT working${idleIn[0] ? ` (first ${sec(sp.from, idleIn[0].at)} s in, last row ${idleIn[0].last}, hosted.state ${idleIn[0].hs})` : ''}`);
};
console.log('\n== D1: a long turn with no tool');
since = iso(); mark = await lastId();
await chat(ESSAY);
judge('D1', await sample(150_000, async () => !!(await said(/ESSAY-END/, mark)) && !(await deskOf())?.working), span(since));
await idle();

console.log('\n== D2: the same, with the board restarted mid-turn');
since = iso(); mark = await lastId();
await chat(ESSAY);
await until(async () => (await deskOf())?.working, 30_000);
await sleep(4000);
process.kill(Number(readFileSync(`${ST}/board.pid`, 'utf8')), 'SIGTERM');
await sleep(1500);
// Detached, so it outlives this script; its pid goes where the runner's
// teardown reads it, or it would stay up after the run (it did once).
const board = spawn(process.execPath, ['src/server.js'], { cwd: REPO, env: { ...process.env, ORCH_ADDONS_LIST: process.env.ORCH_ADDONS_LIST || 'off', PORT, DB_PATH: `${ST}/board.db`, ORCH_AUTH_TOKEN: KEY, ORCH_WAKE_SPACING_MS: '0' }, stdio: 'ignore', detached: true });
board.unref();
writeFileSync(`${ST}/board.pid`, String(board.pid));
log('board restarted', board.pid);
judge('D2', await sample(150_000, async () => !!(await said(/ESSAY-END/, mark)) && !(await deskOf())?.working), span(since));
await idle();

console.log('\n== B1: a long foreground command inside the turn');
since = iso(); mark = await lastId();
await chat(`Use the Bash tool (not in the background) to run exactly: node -e "setTimeout(()=>console.log('NODE-OK'),25000)" . Then reply with the one word FINISHED.`);
const b1 = await sample(90_000, async () => !!(await said(/FINISHED/, mark)) && !(await deskOf())?.working);
const t1 = inTurn(b1, span(since));
log(`B1 RESULT: host said ${JSON.stringify(events(since).filter((e) => e.type === 'waiting').map((e) => e.waiting?.kind ?? null))}; ${t1.length} reads in the turn, ${t1.filter((x) => x.waiting).length} with desk.waiting set, ${t1.filter((x) => !x.working).length} not working`);
await idle();

console.log('\n== B2: a background job after the turn');
since = iso();
await chat('Use the Bash tool with run_in_background set to true to run exactly: sleep 30 . Then end your turn at once with the one word STARTED. Do not wait for it and do not check on it.');
const b2 = await sample(55_000);
const sp2 = span(since);
const after = b2.filter((x) => sp2.to && x.at > sp2.to);
log(`B2 RESULT: after the turn ${after.filter((x) => !x.working && x.waiting === 'background').length} of ${after.length} reads waiting:background and not working; ${inTurn(b2, sp2).filter((x) => x.waiting).length} with waiting set during it`);
await idle();
allowing = false;

console.log('\n== C: L4, a second session that crash-loops');
writeFileSync(`${ST}/crash.flag`, '1');
since = iso();
const mainMark = await lastId();
const tw = await json('/api/floor/desk/twin', { channel: CH, agent: AGENT });
const twin = (await tw.json().catch(() => ({}))).agent;
log('twin', tw.status, twin);
await sleep(15_000);
for (let i = 1; i <= 2; i++) { log(`message to the twin #${i}`, JSON.stringify(await chat('Reply with exactly: TWIN', twin)).slice(0, 120)); await sleep(12_000); }
const seatStarts = () => readFileSync(`${ST}/starts.log`, 'utf8').split('\n').filter((l) => /seat start/.test(l)).length;
const before = seatStarts();
await sleep(75_000);
const notices = (await rows()).filter((r) => r.id > mainMark && r.role === 'context' && r.tool_name === 'other-sessions');
log(`C RESULT: seat starts ${before}, then ${seatStarts() - before} more in 75 s; host errors ${JSON.stringify(events(since, twin).filter((e) => e.type === 'error').map((e) => `${e.t.slice(11, 19)} ${e.code}`))}; other-sessions lines to ${AGENT}: ${notices.length}`);
unlinkSync(`${ST}/crash.flag`);
