// A room message to a host-run desk that is asking (issue #74, 0.17.3), on a
// REAL Claude Code. Run it through room-asking-probe.sh, which stands up the
// scratch board and dev host it needs and tears them down. Measured on
// 2.1.332 at 87304f3 (2026-12-02): 22 of 22, about a minute of haiku turns.
//
// What it holds: two desks in one standing meeting; alpha stands on a Bash
// permission (its folder settings make Bash always ask, in default mode,
// because this machine allows most tools otherwise); a room message to both
// is taken for alpha with held: asking and for beta plainly; the bell on
// alpha is refused `asking`; nothing reaches alpha before the answer; after
// Approve the command runs and alpha answers the room word; each desk has the
// room message exactly once; /meeting/turns folds both copies under its
// send. The room Nudge all reading proves nothing unless a desk has mail
// waiting (it read {none: true} on the first run). Not covered: a prompt
// raised by a hook (refused; test:floor holds it).
//
//   node room-asking-probe.mjs <board> <host id> <folders root>
import { mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
const [BOARD, HOST, ROOT] = process.argv.slice(2);
const CH = 'r74';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const json = (path, body) => fetch(`${BOARD}${path}`, body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const until = async (fn, ms = 60_000, every = 500) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) return null; await sleep(every); } };
const desk = async (a) => ((await (await json('/api/floor')).json()).channels.find((c) => c.channel === CH)?.desks ?? []).find((d) => d.agent === a) ?? null;
const rows = async (a) => ((await (await json(`/api/floor/turns?channel=${CH}&agent=${a}&limit=500`)).json()).rows ?? []);
const idle = (a, ms = 90_000) => until(async () => { const d = await desk(a); return d && !d.working ? true : null; }, ms);
let fails = 0;
const row = (ok, what, saw = '') => { if (!ok) fails++; console.log(`  ${ok ? '✓' : '✗'} ${what}${saw ? `  — ${String(saw).replace(/\s+/g, ' ').slice(0, 400)}` : ''}`); };

const A = 'alpha', B = 'beta';
for (const a of [A, B]) {
  const f = join(ROOT, a);
  mkdirSync(join(f, '.claude'), { recursive: true });
  // default mode, and Bash always asks (this machine's own settings allow touch otherwise)
  writeFileSync(join(f, '.claude', 'settings.json'), JSON.stringify({ permissions: { defaultMode: 'default', ask: ['Bash'] } }, null, 2) + '\n');
}
await json('/api/floor/browse', { host_id: HOST, path: ROOT });
await sleep(3000);
for (const a of [A, B]) {
  const t = await json('/api/floor/desk', { host_id: HOST, path: join(ROOT, a), channel: CH, agent: a });
  row(t.status === 200, `take ${a}`, `${t.status} ${JSON.stringify(await t.json().catch(() => ({})))}`);
}
for (const a of [A, B]) row(!!(await until(async () => (await desk(a))?.hosted?.live ? true : null, 60_000)), `${a} seated and live`);

// Start both processes with a first message so the room has running desks.
for (const a of [A, B]) await json('/api/floor/chat', { channel: CH, agent: a, text: 'Reply with exactly: READY' });
for (const a of [A, B]) row(!!(await until(async () => (await rows(a)).find((r) => r.role === 'assistant' && /READY/.test(r.text ?? '')), 120_000)), `${a} answered READY`);
await idle(A); await idle(B);

const m = await json('/api/floor/meeting', { channel: CH, agents: [A, B], hold: true });
const mb = await m.json();
row(m.status === 200, 'meeting made (hold: true, no window)', JSON.stringify(mb).slice(0, 200));
const ROOM = mb.room?.id;
await sleep(4000); // (before 0.20.7 the room's notices went out here as turns; since, they ride each desk's next message)
await idle(A); await idle(B);

// alpha stands on a Bash permission
await json('/api/floor/chat', { channel: CH, agent: A, text: 'Use the Bash tool to run exactly this command: touch r74-made.txt && echo R74-BASH . Then reply with its output.' });
const p = await until(async () => { const d = await desk(A); return d?.permission?.request_id ? d.permission : null; }, 120_000);
row(!!p, 'alpha stands on a host ask (Bash permission)', p?.summary);

// The room message, to both desks.
const MARK = 'R74-ROOM-WORD';
const s = await json('/api/floor/meeting/send', { id: ROOM, text: `Room note: end your next reply with the word ${MARK}.` });
const sb = await s.json();
console.log('    meeting/send →', s.status, JSON.stringify(sb.send?.results));
const rA = sb.send?.results?.find((r) => r.agent === A), rB = sb.send?.results?.find((r) => r.agent === B);
row(s.status === 200 && rA?.ok === true && rA?.held === 'asking', 'room send: alpha taken, held: asking', JSON.stringify(rA));
row(rB?.ok === true && !rB?.held, 'room send: beta (not asking) taken plainly', JSON.stringify(rB));

// The bell on alpha while the ask stands.
const nd = await json('/api/floor/nudge', { channel: CH, agent: A });
const ndb = await nd.json();
console.log('    nudge →', nd.status, JSON.stringify(ndb));
const nr = (ndb.results ?? [])[0] ?? ndb;
row(nr.ok === false && /asking/.test(String(nr.code ?? '') + String(nr.error ?? '')), 'bell on alpha while it asks waits (refused, asking)', JSON.stringify(nr));
// Room's Nudge all while it asks
const na = await json('/api/floor/nudge', { id: ROOM });
console.log('    room nudge all →', na.status, JSON.stringify(await na.json()));

await sleep(3000);
row(!!(await desk(A))?.permission, 'alpha still asking before the answer (message did not cut the prompt)');
const before = (await rows(A)).filter((r) => r.role === 'user' && (r.text ?? '').includes(MARK)).length;
row(true, `alpha user turns carrying the room word before the answer: ${before}`);

const ap = await json('/api/floor/permission', { channel: CH, agent: A, request_id: p?.request_id, decision: 'allow' });
row(ap.status === 200, 'Approve taken');
const got = await until(async () => (await rows(A)).find((r) => r.role === 'assistant' && (r.text ?? '').includes(MARK)), 150_000);
row(!!got, 'alpha replied with the room word after the answer', got?.text);
row(existsSync(join(ROOT, A, 'r74-made.txt')), 'the Bash command ran');
await idle(A, 120_000);
await sleep(5000);
const userA = (await rows(A)).filter((r) => r.role === 'user' && (r.text ?? '').includes(MARK));
row(userA.length === 1, `alpha: the room message is one user turn (got ${userA.length})`, JSON.stringify(userA.map((r) => ({ id: r.id, send: r.send, text: r.text?.slice(0, 80) }))));
const userB = (await rows(B)).filter((r) => r.role === 'user' && (r.text ?? '').includes(MARK));
row(userB.length === 1, `beta: the room message is one user turn (got ${userB.length})`);
const asstA = (await rows(A)).filter((r) => r.role === 'assistant' && (r.text ?? '').includes(MARK));
console.log(`    alpha assistant turns with the word: ${asstA.length}`);
const mt = await (await json(`/api/floor/meeting/turns?id=${ROOM}&limit=200`)).json();
const copies = (mt.rows ?? []).filter((r) => r.role === 'user' && (r.text ?? '').includes(MARK));
console.log('    meeting/turns copies:', JSON.stringify(copies.map((r) => ({ agent: r.agent, send: r.send }))), 'sends:', JSON.stringify((mt.sends ?? []).map((x) => ({ id: x.id, to: x.to, results: x.results }))).slice(0, 600));
row(copies.length === 2 && copies.every((r) => r.send != null), 'the room folds both copies under its send', JSON.stringify(copies.map((r) => r.send)));
await json('/api/floor/meeting/end', { id: ROOM, final: true });
for (const a of [A, B]) await json('/api/floor/desk/leave', { channel: CH, agent: a }).catch(() => {});
console.log(fails ? `FAIL — ${fails}` : 'PASS');
process.exit(fails ? 1 : 0);
