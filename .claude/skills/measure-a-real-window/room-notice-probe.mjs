// Do real agents answer the board's meeting-room notices with words, though
// each ends "This note needs no reply"? (OR-222.) Run it through
// room-notice-probe.sh. Three desks; each round makes a standing meeting
// (three "you are in a room" notices), names a Lead (three lead notices) and
// ends it (three "you have left" notices). After each step it counts, per
// desk, the assistant rows with words the floor filed, and prints them.
// Read the RESULT lines; no verdict.
// 2026-12-29 readings (2.1.358), 18 notices a run, desks that answered with
// words: the released words ("This note needs no reply.") 18 of 18 on Haiku
// and 18 of 18 on Sonnet. Three longer closings were tried in copies:
//   "…: end your turn with no words at all, not even an acknowledgement."
//       Haiku 8
//   "… Whatever you write in answer to it is shown to the operator as a
//    message from you, so write nothing: no acknowledgement, no summary, no
//    "standing by". End your turn with no text."      Haiku 2, Sonnet 18
//   "… An empty response is the correct one here: … output no text at all
//    (…) and end your turn."                          Haiku 5, Sonnet 18
// So Haiku can end a turn with no text and mostly does when told why; Sonnet
// never did, it only got shorter ("Noted.", "Understood."). No wording was
// put in the tree. Opus was not run. PROBE_MODEL picks the folders' model
// (project settings, never /model); PROBE_ROUNDS the rounds (default 2).
// Since 0.20.7 the notice takes no turn of its own: it rides in front of the
// desk's next message (queueChat in src/floor.js). So a step files no notice
// and no desk has a turn to answer in, except the lead's own notice at the
// `lead` step, which is still a turn (it ends "Do not start working …"):
// that one is counted apart. After `enter` and after `leave` each desk is
// asked where it is, which is the message the notice rides, and the answer
// is printed. 2026-12-29 on the tree (2.1.358), Haiku and Sonnet alike:
// answered with words 0 of 12 steps' desks, every notice rode its question
// (12 of 12), every desk said where it was, and the lead's own notice was
// answered both times (2 of 2).
// node room-notice-probe.mjs <board> <host id> <folders root> <board.db>
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
const [BOARD, HOST, ROOT, DB] = process.argv.slice(2);
const CH = 'rn';
const MODEL = process.env.PROBE_MODEL || 'haiku';
const ROUNDS = Number(process.env.PROBE_ROUNDS) || 2;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const t0 = Date.now();
const log = (...a) => console.log(`+${((Date.now() - t0) / 1000).toFixed(1)}s`, ...a);
const json = (path, body) => fetch(`${BOARD}${path}`, body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const until = async (fn, ms = 60_000, every = 500) => { const end = Date.now() + ms; for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() > end) return null; await sleep(every); } };
const desk = async (a) => ((await (await json('/api/floor')).json()).channels.find((c) => c.channel === CH)?.desks ?? []).find((d) => d.agent === a) ?? null;
const rows = async (a) => ((await (await json(`/api/floor/turns?channel=${CH}&agent=${a}&limit=500`)).json()).rows ?? []).sort((x, y) => x.id - y.id);
const idle = (a, ms = 120_000) => until(async () => { const d = await desk(a); return d && !d.working ? true : null; }, ms);
const sql = (q) => execFileSync('sqlite3', [DB, q], { encoding: 'utf8' }).trim();
const notices = () => Number(sql(`SELECT COUNT(*) FROM turns WHERE channel='${CH}' AND role='context' AND tool_name IN ('meeting-room','meeting-lead')`));
const AG = ['alpha', 'beta', 'gamma'];
for (const a of AG) {
  mkdirSync(join(ROOT, a, '.claude'), { recursive: true });
  writeFileSync(join(ROOT, a, '.claude', 'settings.json'), JSON.stringify({ model: MODEL, permissions: { allow: ['mcp__orchestratinator'] } }) + '\n');
}
log(`board ${BOARD} model ${MODEL} rounds ${ROUNDS}`);
await json('/api/floor/browse', { host_id: HOST, path: ROOT });
await sleep(3000);
for (const a of AG) log('take', a, (await json('/api/floor/desk', { host_id: HOST, path: join(ROOT, a), channel: CH, agent: a })).status);
for (const a of AG) await until(async () => (await desk(a))?.hosted?.live ? true : null);
for (const a of AG) await json('/api/floor/chat', { channel: CH, agent: a, text: 'Reply with exactly: READY' });
for (const a of AG) log(a, 'READY', !!(await until(async () => (await rows(a)).find((r) => r.role === 'assistant' && /READY/.test(r.text ?? '')), 180_000)));
for (const a of AG) await idle(a);

let sent = 0, answered = 0, leads = 0;
const ask = async (what, words) => {
  const marks = Object.fromEntries(await Promise.all(AG.map(async (a) => [a, Math.max(0, ...(await rows(a)).map((r) => r.id))])));
  const before = notices();
  for (const a of AG) await json('/api/floor/chat', { channel: CH, agent: a, text: words });
  await sleep(6000);
  for (const a of AG) await idle(a);
  await sleep(3000);
  for (const a of AG) await idle(a);
  for (const a of AG) {
    const after = (await rows(a)).filter((x) => x.id > marks[a]);
    console.log(`    ${a}: user rows ${JSON.stringify(after.filter((x) => x.role === 'user').map((x) => x.text))} — ${JSON.stringify(after.filter((x) => x.role === 'assistant').map((x) => String(x.text).replace(/\s+/g, ' ').slice(0, 140)).join(' | '))}`);
  }
  log(`${what} RESULT: notices that rode the question ${notices() - before} of ${AG.length}`);
};
const step = async (what, act, lead = null) => {
  const marks = Object.fromEntries(await Promise.all(AG.map(async (a) => [a, Math.max(0, ...(await rows(a)).map((r) => r.id))])));
  const before = notices();
  const r = await act();
  await sleep(6000);
  for (const a of AG) await idle(a);
  await sleep(3000);
  for (const a of AG) await idle(a);
  const got = notices() - before;
  let words = 0;
  for (const a of AG) {
    const after = (await rows(a)).filter((x) => x.id > marks[a]);
    const said = after.filter((x) => x.role === 'assistant' && String(x.text ?? '').trim());
    const tools = after.filter((x) => x.role === 'tool').length;
    if (said.length && a === lead) { leads++; console.log(`    (${a} is the lead: its own notice is a turn)`); } else if (said.length) words++;
    console.log(`    ${a}: ${said.length ? 'WORDS' : 'silent'}${tools ? `, ${tools} tool rows` : ''}${said.length ? ` — ${JSON.stringify(said.map((x) => String(x.text).replace(/\s+/g, ' ').slice(0, 140)).join(' | '))}` : ''}`);
  }
  sent += got; answered += words;
  log(`${what} RESULT: notices filed ${got}; desks that answered with words ${words} of ${AG.length} (act ${r})`);
};
let ROOM = null;
for (let i = 1; i <= ROUNDS; i++) {
  console.log(`\n== round ${i}`);
  await step('enter', async () => { const m = await json('/api/floor/meeting', { channel: CH, agents: AG, hold: true }); ROOM = (await m.json()).room?.id; return m.status; });
  await ask('in the room', 'Are you in a meeting room right now, and if so with whom? One sentence.');
  await step('lead', async () => (await json('/api/floor/meeting/lead', { id: ROOM, agent: 'alpha' })).status, 'alpha');
  await step('leave', async () => (await json('/api/floor/meeting/end', { id: ROOM, final: true })).status);
  await ask('back on the floor', 'Are you in a meeting room right now? One sentence.');
}
log(`TOTAL RESULT (${MODEL}): notices filed as turns of their own ${sent}; answered with words ${answered}; the lead's own notice answered ${leads}`);
for (const a of AG) log('leave', a, (await json('/api/floor/desk/leave', { channel: CH, agent: a })).status);
await sleep(5000);
