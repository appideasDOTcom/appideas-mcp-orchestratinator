// A message that begins with "/" and is not a command, on a real Claude Code
// desk (OR-227): is the person's turn on the floor, and did the agent get it?
// Run it through slash-path-probe.sh. For each message it prints the chat's
// answer, then every row the floor filed after it. Read them; no verdict.
// 2026-12-29 reading (2.1.358, Haiku): "/Users/x/y.txt …", "/tmp is a folder
// …", "/etc/hosts" and "/nosuchcommandxyz hello …" each filed one user turn
// with the words and were answered (the bare path was read with Read). So a
// leading "/" that is not a command Claude Code has is the person's words.
// node slash-path-probe.mjs <board> <host id> <folder> <state.json>
import { dirname } from 'node:path';
const [BOARD, HOST, FOLDER] = process.argv.slice(2);
const CH = 'ap';
const AGENT = FOLDER.split('/').filter(Boolean).at(-1);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const t0 = Date.now();
const log = (...a) => console.log(`+${((Date.now() - t0) / 1000).toFixed(1)}s`, ...a);
const json = (path, body) => fetch(`${BOARD}${path}`, body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const until = async (fn, ms = 60_000, every = 500) => { const end = Date.now() + ms; for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() > end) return null; await sleep(every); } };
const desk = async () => ((await (await json('/api/floor')).json()).channels.find((c) => c.channel === CH)?.desks ?? []).find((d) => d.agent === AGENT) ?? null;
const rows = async () => ((await (await json(`/api/floor/turns?channel=${CH}&agent=${AGENT}&limit=500`)).json()).rows ?? []).sort((a, b) => a.id - b.id);
const lastId = async () => Math.max(0, ...(await rows()).map((r) => r.id));
const idle = (ms = 120_000) => until(async () => { const d = await desk(); return d && !d.working ? d : null; }, ms);
const brief = (r) => `#${r.id} ${r.role}${r.tool_name ? `/${r.tool_name}` : ''} ${JSON.stringify(String(r.text ?? '').replace(/\s+/g, ' ').slice(0, 160))}`;

log(`board ${BOARD} host ${HOST} desk ${CH}/${AGENT}`);
log('browse', (await json('/api/floor/browse', { host_id: HOST, path: dirname(FOLDER) })).status);
await sleep(2000);
log('take', (await json('/api/floor/desk', { host_id: HOST, path: FOLDER, channel: CH, agent: AGENT })).status);
log('live', !!(await until(async () => (await desk())?.hosted?.live)));
let mark = await lastId();
log('first chat', (await json('/api/floor/chat', { channel: CH, agent: AGENT, text: 'Reply with exactly: READY' })).status);
log('replied READY', !!(await until(async () => (await rows()).find((r) => r.id > mark && r.role === 'assistant' && /READY/.test(r.text ?? '')), 180_000)));
await idle();

const SAY = (process.env.PROBE_SAY ? JSON.parse(process.env.PROBE_SAY) : [
  ['A', '/Users/x/y.txt does not exist; do not look for it. Reply with exactly: GOT-A'],
  ['B', '/tmp is a folder; do not look in it. Reply with exactly: GOT-B'],
  ['C', '/etc/hosts'],
  ['D', '/nosuchcommandxyz hello. Reply with exactly: GOT-D'],
]);
for (const [name, text] of SAY) {
  console.log(`\n== ${name}: ${JSON.stringify(text)}`);
  mark = await lastId();
  const r = await json('/api/floor/chat', { channel: CH, agent: AGENT, text });
  log('chat', r.status, JSON.stringify(await r.json().catch(() => ({}))).slice(0, 300));
  await until(async () => (await rows()).some((x) => x.id > mark && x.role === 'assistant'), 60_000);
  await sleep(3000); await idle(90_000); await sleep(2000);
  const after = (await rows()).filter((x) => x.id > mark);
  const d = await desk();
  log(`${name} RESULT: user turns ${after.filter((x) => x.role === 'user').length}; assistant turns ${after.filter((x) => x.role === 'assistant').length}; rows ${after.length}; desk state ${d?.hosted?.state} error ${JSON.stringify(d?.session?.awaiting_kind ?? null)}`);
  after.forEach((x) => console.log('   ', brief(x)));
}
log('leave', (await json('/api/floor/desk/leave', { channel: CH, agent: AGENT })).status);
await sleep(5000);
