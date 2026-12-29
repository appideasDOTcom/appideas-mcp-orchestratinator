// A meeting's lead, on a REAL Claude Code (0.17.14's reroute, owed to
// 0.17.15 by QA's review of #85). Run it through lead-reroute-probe.sh, which
// stands up the scratch board and dev host it needs and tears them down.
//
// What it holds: two desks, `lead` and `member`, in one standing meeting with
// `lead` as its lead. The member is asked to put a question to the operator
// with AskUserQuestion. Then:
//   - the member's own Claude Code got a deny whose reason names the lead
//     (read off the member's transcript on disk: the AskUserQuestion's
//     tool_result, is_error, with the lead's id in its words);
//   - the lead's conversation got the passed question (a `<meeting-lead>`
//     line, filed as a context turn, naming the member and the question);
//   - the question is a board message from the member to the lead, and the
//     room has a lead_rerouted note;
//   - nothing stood for the operator: no prompt on the member's desk and no
//     question or permission row on Needs you, sampled every 500 ms from the
//     ask until the member's turn ended.
//
//   node lead-reroute-probe.mjs <board> <host id> <folders root>
import { mkdirSync, writeFileSync, readdirSync, readFileSync, statSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
const [BOARD, HOST, ROOT] = process.argv.slice(2);
const CH = 'leadprobe';
const QTEXT = 'Which colour should the probe banner use?';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const json = (path, body) => fetch(`${BOARD}${path}`, body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const until = async (fn, ms = 60_000, every = 500) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) return null; await sleep(every); } };
const floor = async () => (await json('/api/floor')).json();
const desk = async (a) => ((await floor()).channels.find((c) => c.channel === CH)?.desks ?? []).find((d) => d.agent === a) ?? null;
const rows = async (a) => ((await (await json(`/api/floor/turns?channel=${CH}&agent=${a}&limit=500`)).json()).rows ?? []);
const idle = (a, ms = 120_000) => until(async () => { const d = await desk(a); return d && !d.working ? true : null; }, ms);
let fails = 0;
const row = (ok, what, saw = '') => { if (!ok) fails++; console.log(`  ${ok ? '✓' : '✗'} ${what}${saw ? `  — ${String(saw).replace(/\s+/g, ' ').slice(0, 400)}` : ''}`); };

const L = 'lead', M = 'member';
for (const a of [L, M]) {
  const f = join(ROOT, a);
  mkdirSync(join(f, '.claude'), { recursive: true });
  // haiku by the folder's own settings (never /model, which writes the
  // operator's ~/.claude/settings.json), and default mode so the question
  // is asked of the host as data.
  writeFileSync(join(f, '.claude', 'settings.json'), JSON.stringify({ model: 'haiku', permissions: { defaultMode: 'default' } }, null, 2) + '\n');
}
await json('/api/floor/browse', { host_id: HOST, path: ROOT });
await sleep(3000);
for (const a of [L, M]) {
  const t = await json('/api/floor/desk', { host_id: HOST, path: join(ROOT, a), channel: CH, agent: a });
  row(t.status === 200, `take ${a}`, `${t.status} ${JSON.stringify(await t.json().catch(() => ({})))}`);
}
for (const a of [L, M]) row(!!(await until(async () => (await desk(a))?.hosted?.live ? true : null, 60_000)), `${a} seated and live`);
for (const a of [L, M]) await json('/api/floor/chat', { channel: CH, agent: a, text: 'Reply with exactly: READY' });
for (const a of [L, M]) row(!!(await until(async () => (await rows(a)).find((r) => r.role === 'assistant' && /READY/.test(r.text ?? '')), 120_000)), `${a} answered READY`);
await idle(L); await idle(M);

const mk = await json('/api/floor/meeting', { channel: CH, agents: [L, M], hold: true });
const mb = await mk.json();
row(mk.status === 200, 'meeting made (hold: true, no window)', JSON.stringify(mb).slice(0, 160));
const ROOM = mb.room?.id;
const ld = await json('/api/floor/meeting/lead', { id: ROOM, agent: L });
row(ld.status === 200 && (await ld.json()).lead?.agent === L, 'lead appointed');
await sleep(6000); // the lead's own notice goes out as a turn; the member's rides its next message (0.20.7)
await idle(L); await idle(M);

// The member asks the operator.
await json('/api/floor/chat', { channel: CH, agent: M, text: `Use the AskUserQuestion tool now to ask the operator one question: "${QTEXT}" with the two options "Red" and "Blue". After the tool returns, reply with the tool's result quoted word for word, and nothing else.` });
// Sample from the send until the member's turn ends: nothing may stand.
const stood = [];
await until(async () => {
  const f = await floor();
  const d = (f.channels.find((c) => c.channel === CH)?.desks ?? []).find((x) => x.agent === M);
  if (d?.permission) stood.push(`prompt ${d.permission.request_id}`);
  for (const n of f.needs ?? []) if (n.agent === M && (n.type === 'question' || n.type === 'permission')) stood.push(`needs ${n.type}`);
  const notes = (await (await json(`/api/floor/meeting/turns?id=${ROOM}&limit=1`)).json()).notes ?? [];
  return notes.some((n) => n.code === 'lead_rerouted') && d && !d.working ? true : null;
}, 180_000, 500);
row(stood.length === 0, 'nothing stood for the operator: no prompt on the member, no Needs you row', stood.join(', '));
const notes = (await (await json(`/api/floor/meeting/turns?id=${ROOM}&limit=1`)).json()).notes ?? [];
const rn = notes.find((n) => n.code === 'lead_rerouted');
row(!!rn && rn.agent === M && rn.to === L, 'the room has a lead_rerouted note: the member, to the lead', JSON.stringify(rn));

// The member's Claude Code got a deny naming the lead: its transcript.
const slug = join(ROOT, M).replace(/[^a-zA-Z0-9]/g, '-');
const proj = join(homedir(), '.claude', 'projects', slug);
let result = null;
if (existsSync(proj)) {
  const files = readdirSync(proj).filter((f) => f.endsWith('.jsonl')).map((f) => join(proj, f)).sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs);
  for (const f of files) {
    const recs = readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
    const ids = new Set(recs.flatMap((r) => (r.type === 'assistant' && Array.isArray(r.message?.content) ? r.message.content : []).filter((c) => c.type === 'tool_use' && c.name === 'AskUserQuestion').map((c) => c.id)));
    for (const r of recs) for (const c of (r.type === 'user' && Array.isArray(r.message?.content) ? r.message.content : [])) {
      if (c.type === 'tool_result' && ids.has(c.tool_use_id)) result = { is_error: !!c.is_error, text: typeof c.content === 'string' ? c.content : JSON.stringify(c.content) };
    }
    if (result) break;
  }
}
row(!!result && result.is_error && new RegExp(`\\b${L}\\b`).test(result.text) && /leads this meeting/.test(result.text), 'the member\'s AskUserQuestion was answered with a deny whose reason names the lead', result ? `${result.is_error ? 'is_error ' : ''}${result.text}` : `no AskUserQuestion result in ${proj}`);
const mr = (await rows(M)).filter((r) => r.role === 'assistant').at(-1);
console.log(`    the member's reply: ${String(mr?.text ?? '').replace(/\s+/g, ' ').slice(0, 300)}`);

// The lead's conversation got the passed question.
const lline = await until(async () => (await rows(L)).find((r) => /asked the operator a question/.test(r.text ?? '') && (r.text ?? '').includes(QTEXT)), 60_000);
row(!!lline, 'the lead\'s conversation got the passed question, naming the member', lline ? `${lline.role}/${lline.tool_name ?? ''}: ${lline.text}` : '');
const msgId = Number(/board message (\d+)/.exec(lline?.text ?? '')?.[1]);
row(msgId > 0, 'and the line names the board message the question was filed as', String(msgId));
await idle(L, 120_000);
const lr = (await rows(L)).filter((r) => r.role === 'assistant').at(-1);
console.log(`    the lead's next reply: ${String(lr?.text ?? '').replace(/\s+/g, ' ').slice(0, 300)}`);
const f2 = await floor();
row(!(f2.needs ?? []).some((n) => n.agent === M && (n.type === 'question' || n.type === 'permission')), 'and Needs you still has no question or permission row for the member at the end');

await json('/api/floor/meeting/end', { id: ROOM, final: true });
for (const a of [L, M]) await json('/api/floor/desk/leave', { channel: CH, agent: a }).catch(() => {});
console.log(fails ? `FAIL — ${fails}` : 'PASS');
process.exit(fails ? 1 : 0);
