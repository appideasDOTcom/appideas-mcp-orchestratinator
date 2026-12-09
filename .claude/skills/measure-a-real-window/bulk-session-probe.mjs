// Select desks' Model… then New session on a REAL Claude Code (0.17.15;
// SKILL.md, item 16). Run by bulk-session-probe.sh, which starts the board
// and a dev host from a copy of the tree whose saveDefaults writes a scratch
// file, so the /model and /effort this sends never reach the operator's
// ~/.claude/settings.json.
//
//   node bulk-session-probe.mjs <board> <host id> <folders root> <host log>
//
// What it reads, each a row:
//   - after a turn, Model… on two desks: both read not working within 8 s
//     (BREAK 1: set_model's own `<local-command-stdout>` echo, isReplay with
//     a uuid the host never sent, was read as a taken message and the desk
//     stood "working" until a turn that never came);
//   - then New session on both: each desk's session id moves (no "middle of
//     a turn" refusal);
//   - and each desk's thought bubble (last_message) is empty on its new
//     conversation.
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const [BOARD, HOST, ROOT, HOSTLOG] = process.argv.slice(2);
const CH = 'bulkprobe';
const A = ['ada', 'cy'];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const json = async (path, body) => {
  const r = await fetch(`${BOARD}${path}`, body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return { status: r.status, body: await r.json().catch(() => ({})) };
};
const until = async (fn, ms = 60_000, every = 500) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) return null; await sleep(every); } };
const desk = async (a) => ((await json('/api/floor')).body.channels?.find((c) => c.channel === CH)?.desks ?? []).find((d) => d.agent === a) ?? null;
const rows = async (a) => ((await json(`/api/floor/turns?channel=${CH}&agent=${a}&limit=500`)).body.rows ?? []);
const say = (...x) => console.log(new Date().toISOString(), ...x);
let fails = 0, n = 0;
const ok = (cond, what, got) => { n++; if (!cond) fails++; console.log(`  ${cond ? '✓' : '✗'} ${what}${cond ? '' : `  (${got})`}`); };

// Each folder's own settings pick haiku, so nothing is written anywhere else.
for (const a of A) { const f = join(ROOT, a); mkdirSync(join(f, '.claude'), { recursive: true }); writeFileSync(join(f, '.claude', 'settings.json'), JSON.stringify({ model: 'haiku' }) + '\n'); }
await json('/api/floor/browse', { host_id: HOST, path: ROOT }); await sleep(3000);
for (const a of A) say('take', a, (await json('/api/floor/desk', { host_id: HOST, path: join(ROOT, a), channel: CH, agent: a })).status);
for (const a of A) ok(!!(await until(async () => (await desk(a))?.hosted?.live ? true : null)), `the fixture: ${a} is seated`, 'never live');
for (const a of A) await json('/api/floor/chat', { channel: CH, agent: a, text: 'Reply with exactly: READY' });
for (const a of A) ok(!!(await until(async () => (await rows(a)).find((r) => r.role === 'assistant' && /READY/.test(r.text ?? '')), 120_000)), `the fixture: ${a} had a turn (BREAK 1 needs one before Model…)`, 'no READY');
for (const a of A) await until(async () => { const d = await desk(a); return d && !d.working ? true : null; }, 60_000);
await sleep(2000);
const before = Object.fromEntries(await Promise.all(A.map(async (a) => [a, (await desk(a))?.hosted?.session_id ?? null])));

const model = await json('/api/floor/desks/model', { channel: CH, agents: A, model: 'sonnet', effort: 'high' });
say('model', JSON.stringify(model.body));
const idle = await until(async () => { const ds = await Promise.all(A.map(desk)); return ds.every((d) => d && !d.working) ? ds : null; }, 8000);
ok(!!idle, 'after Model…, no desk is left working (BREAK 1: the local command\'s echo is not a message taken)', JSON.stringify((await Promise.all(A.map(desk))).map((d) => [d?.agent, d?.working])));
await sleep(2000);

const fresh = await json('/api/floor/desks/new', { channel: CH, agents: A });
say('new', JSON.stringify(fresh.body));
ok((fresh.body.results ?? []).every((r) => r.ok), 'New session is taken for every desk, none refused as working', JSON.stringify(fresh.body.results));
const moved = await until(async () => { const ds = await Promise.all(A.map(desk)); return ds.every((d) => d?.hosted?.session_id && d.hosted.session_id !== before[d.agent]) ? ds : null; }, 30_000);
ok(!!moved, 'each desk is on a new conversation', JSON.stringify((await Promise.all(A.map(desk))).map((d) => [d?.agent, before[d?.agent], d?.hosted?.session_id])));
ok(!!moved && moved.every((d) => !d.last_message), 'and its thought bubble is empty there', JSON.stringify((moved ?? []).map((d) => [d.agent, d.last_message?.text])));

console.log('\n-- host log, the two desks:');
console.log(readFileSync(HOSTLOG, 'utf8').split('\n').filter((l) => /ada|cy/.test(l)).slice(-20).join('\n'));
console.log(`\n${fails ? `FAIL · ${fails} of ${n} red` : `PASS · ${n} ✓`}`);
process.exit(fails ? 1 : 0);
