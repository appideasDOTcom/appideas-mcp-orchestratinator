// 0.17.6 items 1 and 2 on a real Claude Code desk. Run it through
// sessions-probe.sh, which stands up the scratch board and host.
//   1a  a run_in_background Bash: desk.waiting {kind: background, label} on
//       /api/floor while it runs, after the turn ended; null once it ends
//   1b  a foreground `sleep 18`: the desk reads working throughout, and
//       desk.waiting stays null, since working outranks waiting (waitingShown,
//       costmo 2026-12-04; QA's L1 on #79). The host's own {kind: command}
//       from ~10 s in is test:host's to hold, not /api/floor's
//   2   a second session of the agent in the same folder (dev-2): each is
//       sent the <other-sessions> notice (a context line in its
//       conversation), each says hello to the other on the board; then the
//       second leaves and the first is told it is alone
// Each phase prints a RESULT line; read them, there is no verdict.
// node sessions-probe.mjs <board> <host id> <folder> <state.json {port,key}>
import { readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
const [BOARD, HOST, FOLDER] = process.argv.slice(2);
const CH = 'sp';
const AGENT = FOLDER.split('/').filter(Boolean).at(-1);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const t0 = Date.now();
const ts = () => `+${((Date.now() - t0) / 1000).toFixed(1)}s`;
const log = (...a) => console.log(ts(), ...a);
const json = (path, body) => fetch(`${BOARD}${path}`, body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const until = async (fn, ms = 60_000, every = 500) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) return null; await sleep(every); } };
const deskOf = async (agent) => ((await (await json('/api/floor')).json()).channels.find((c) => c.channel === CH)?.desks ?? []).find((d) => d.agent === agent) ?? null;
const rows = async (agent = AGENT) => ((await (await json(`/api/floor/turns?channel=${CH}&agent=${agent}&limit=500`)).json()).rows ?? []).sort((a, b) => a.id - b.id);
const lastId = async (agent = AGENT) => Math.max(0, ...(await rows(agent)).map((r) => r.id));
const chat = async (text, agent = AGENT) => { const r = await json('/api/floor/chat', { channel: CH, agent, text }); return { status: r.status, body: await r.json().catch(() => ({})) }; };
const idle = (agent = AGENT, ms = 180_000) => until(async () => { const d = await deskOf(agent); return d && !d.working && d.hosted?.window_open ? d : null; }, ms);
const said = async (agent, re, mark) => (await rows(agent)).find((r) => r.id > mark && r.role === 'assistant' && re.test(r.text ?? ''));

log(`board ${BOARD} host ${HOST} desk ${CH}/${AGENT}`);
log('browse', (await json('/api/floor/browse', { host_id: HOST, path: dirname(FOLDER) })).status);
await sleep(2000);
const took = await json('/api/floor/desk', { host_id: HOST, path: FOLDER, channel: CH, agent: AGENT });
log('take', took.status);
log('live', !!(await until(async () => (await deskOf(AGENT))?.hosted?.live, 60_000)));
let mark = await lastId();
await chat('Call the orchestratinator whoami tool once, then reply with exactly: READY');
log('replied READY', !!(await until(() => said(AGENT, /READY/, mark), 180_000)));
await idle();

// Watch desk.waiting for `ms`, printing each change.
async function watchWaiting(agent, ms) {
  const seen = [];
  let was = 'unset';
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const d = await deskOf(agent);
    const w = `${JSON.stringify(d?.waiting ?? null)} ${String(d?.working)}`;
    if (w !== was) { was = w; seen.push({ at: ts(), waiting: d?.waiting ?? null, working: d?.working }); log('waiting', w, 'working', d?.working); }
    await sleep(400);
  }
  return seen;
}

console.log('\n== 1a: a background job');
mark = await lastId();
await chat('Use the Bash tool with run_in_background set to true to run exactly: sleep 30 . Then end your turn at once with the one word STARTED. Do not wait for it and do not check on it.');
const a = await watchWaiting(AGENT, 50_000);
const bg = a.find((x) => x.waiting?.kind === 'background');
log(`1a RESULT: background seen ${!!bg}${bg ? ` (label "${bg.waiting.label}", working ${bg.working})` : ''}; last ${JSON.stringify(a.at(-1)?.waiting ?? null)}`);
await idle();

console.log('\n== 1b: a long foreground command');
mark = await lastId();
await chat('Use the Bash tool (not in the background) to run exactly: sleep 18 . Then reply with the one word DONE.');
const b = await watchWaiting(AGENT, 35_000);
const ran = b.filter((x) => x.working);
log(`1b RESULT: working seen ${ran.length > 0}${ran.length ? ` from ${ran[0].at}` : ''}; a wait shown while working ${b.some((x) => x.working && x.waiting)}; last ${JSON.stringify(b.at(-1)?.waiting ?? null)} working ${b.at(-1)?.working}`);
await idle();

console.log('\n== 2: a second session in the same folder');
const tw = await json('/api/floor/desk/twin', { channel: CH, agent: AGENT });
const twin = (await tw.json().catch(() => ({}))).agent;
log('twin', tw.status, twin);
log('twin running', !!(await until(async () => (await deskOf(twin))?.hosted?.window_open, 90_000)));
// The notice is for the agent alone: `/api/floor/turns` hides it from a page
// (AGENTS_ONLY_TAGS, in v0.19.12 already), so through the route this row read
// NONE in 0.20.0 with all three notices filed. It is read in the board's own
// database, read-only, beside the state file the script names.
const DB = `${dirname(process.argv[5])}/board.db`;
const notices = (agent) => {
  const db = new DatabaseSync(DB, { readOnly: true });
  try { return db.prepare("SELECT id, text FROM turns WHERE channel = ? AND agent = ? AND role = 'context' AND tool_name = 'other-sessions' ORDER BY id").all(CH, agent); } catch { return []; } finally { db.close(); }
};
const notice = (agent) => until(async () => notices(agent)[0], 120_000, 1000);
const [n1, n2] = await Promise.all([notice(AGENT), notice(twin)]);
log('notice to', AGENT, n1 ? `#${n1.id} ${n1.text.slice(0, 160)}…` : 'NONE');
log('notice to', twin, n2 ? `#${n2.id} ${n2.text.slice(0, 160)}…` : 'NONE');
const hellos = await until(async () => {
  const r = await (await json(`/api/activity?limit=100&channel=${CH}`)).json();
  const m = (r.rows ?? []).filter((x) => x.kind === 'message');
  // A board message from each session (the activity row's actor is its
  // sender). One from only one of them is not a hello each way.
  const between = m.filter((x) => [AGENT, twin].includes(x.actor));
  return new Set(between.map((x) => x.actor)).size === 2 ? between : null;
}, 150_000, 2000);
const senders = hellos ? [...new Set(hellos.map((x) => x.actor))] : [];
log(`2 RESULT: notices ${!!n1}/${!!n2}; board messages from the two sessions: ${hellos?.length ?? 0} (from ${senders.join(' and ') || 'neither, or one only'})`);
// Which messaging tool each reached for (Claude Code has a SendMessage of its own).
for (const a of [AGENT, twin]) log('  tools', a, (await rows(a)).filter((r) => r.role === 'tool' && /send_?message/i.test(r.tool_name ?? '')).map((r) => r.tool_name).join(', ') || 'none');
(hellos ?? []).slice(0, 6).forEach((x) => log('  msg', x.actor, '→', x.target ?? '', String(x.detail ?? x.summary ?? '').slice(0, 140)));
await idle(AGENT); await idle(twin);
console.log('\n== 2b: the second session leaves');
const lv = await json('/api/floor/desk/leave', { channel: CH, agent: twin });
log('leave', lv.status);
const alone = await until(async () => notices(AGENT).find((r) => /only one/.test(r.text ?? '')), 90_000, 1000);
log(`2b RESULT: alone notice ${alone ? `#${alone.id} ${alone.text.slice(0, 140)}` : 'NONE'}`);
