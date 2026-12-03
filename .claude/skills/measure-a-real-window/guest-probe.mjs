// Guest nudge on a real Claude Code (task 446 items 2 and 3). Scratch board + tree host + real claude -p desk on haiku.
// node guest-probe.mjs <repo> <board> <ownerHop> <guestHop> <host id> <folder> <state.json>
const [REPO, BOARD, OWNER, GUEST, HOST, FOLDER, STATE] = process.argv.slice(2);
const { mail } = await import(`${REPO}/.claude/skills/mobile-scratch-board/mcp.mjs`);
const { readFileSync } = await import('node:fs');
const { dirname } = await import('node:path');
const st = JSON.parse(readFileSync(STATE, 'utf8'));
const CH = 'ap', AGENT = FOLDER.split('/').filter(Boolean).at(-1);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const t0 = Date.now(); const log = (...a) => console.log(`+${((Date.now() - t0) / 1000).toFixed(1)}s`, ...a);
const req = (base, path, body) => fetch(`${base}${path}`, body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const J = async (r) => ({ s: r.status, b: await r.json().catch(() => null) });
const until = async (fn, ms = 60_000, every = 500) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) return null; await sleep(every); } };
const floor = async (base = BOARD) => (await J(await req(base, '/api/floor'))).b;
const desk = async (base = BOARD) => ((await floor(base))?.channels?.find((c) => c.channel === CH)?.desks ?? []).find((d) => d.agent === AGENT) ?? null;
const rows = async () => ((await (await req(BOARD, `/api/floor/turns?channel=${CH}&agent=${AGENT}&limit=500`)).json()).rows ?? []).sort((a, b) => a.id - b.id);
const lastId = async () => Math.max(0, ...(await rows()).map((r) => r.id));
const chat = async (base, text) => J(await req(base, '/api/floor/chat', { channel: CH, agent: AGENT, text }));
const idle = (ms = 120_000) => until(async () => { const d = await desk(); return d && !d.working ? d : null; }, ms);
const brief = (r) => `#${r.id} ${r.role}${r.tool_name ? `/${r.tool_name}` : ''}${r.nudge ? ` nudge=${r.nudge}` : ''}${r.from ? ` from=${JSON.stringify(r.from)}` : ''} ${String(r.text ?? '').replace(/\s+/g, ' ').slice(0, 80)}`;

log('browse', (await req(BOARD, '/api/floor/browse', { host_id: HOST, path: dirname(FOLDER) })).status);
await sleep(2000);
log('take', JSON.stringify(await J(await req(BOARD, '/api/floor/desk', { host_id: HOST, path: FOLDER, channel: CH, agent: AGENT }))));
log('live', !!(await until(async () => (await desk())?.hosted?.live, 60_000)));
let mark = await lastId();
log('chat', JSON.stringify(await chat(BOARD, 'Call the orchestratinator whoami tool once, then reply with exactly: READY')));
log('READY', !!(await until(async () => (await rows()).find((r) => r.id > mark && r.role === 'assistant' && /READY/.test(r.text ?? '')), 180_000)));
let d = await idle(); log('idle; window_open', d?.hosted?.window_open);

console.log('\n== item 3a: a guest payload has no guests key, by any spelling');
for (const p of ['/api/floor', '/API/floor', '/api/floor/', '//api//floor', '/api/Floor//', '/Api/FLOOR/']) {
  const r = await J(await req(GUEST, p)); log(`guest GET ${p}: ${r.s} guests key: ${r.b && Object.hasOwn(r.b, 'guests')} channels: ${r.b?.channels?.length}`);
}
const ownerGuests = async () => ((await floor(BOARD))?.guests ?? []).map((g) => `${g.op}:${g.state}`);
log('owner (local) guests', JSON.stringify(await ownerGuests()), '| owner via hop', JSON.stringify(((await floor(OWNER))?.guests ?? []).map((g) => g.op)));

console.log('\n== item 2: guest nudges the owner\'s idle agent with mail');
await mail(st, CH, AGENT, 'postie', 'PROBE: a note for you. Reply on the board to postie with one word: SEEN.');
await sleep(3000);
const gd = await desk(GUEST);
const gneeds = ((await floor(GUEST))?.needs ?? []).filter((n) => n.agent === AGENT || n.key?.includes(`/${AGENT}:`));
log('guest sees desk: mine', gd?.mine, 'nudge', JSON.stringify(gd?.nudge), 'needs rows', JSON.stringify(gneeds.map((n) => [n.type, n.key, n.due])));
mark = await lastId();
log('guest bell', JSON.stringify(await J(await req(GUEST, '/api/floor/nudge', { channel: CH, agent: AGENT }))));
log('delivered', !!(await until(async () => (await rows()).find((r) => r.id > mark && r.role === 'user'), 60_000)));
await sleep(3000);
log('guest nudge-all on the floor right after', JSON.stringify(await J(await req(GUEST, '/api/floor/nudge', { channel: CH }))));
await idle(180_000); await sleep(20_000);
const after = (await rows()).filter((r) => r.id > mark);
const users = after.filter((r) => r.role === 'user');
log(`RESULT 2: user turns after the guest's bell: ${users.length} (want 1); turns of any kind ${after.length}`);
after.forEach((r) => log('  ', brief(r)));
const d2 = await desk(GUEST); log('after: unread', d2?.board?.unread, 'nudge', JSON.stringify(d2?.nudge));

console.log('\n== item 2b: what stays the agent\'s own operator\'s (guest via hop)');
const tries = [
  ['POST /api/floor/interrupt', '/api/floor/interrupt', { channel: CH, agent: AGENT }],
  ['POST /api/floor/permission', '/api/floor/permission', { channel: CH, agent: AGENT, choice: 1 }],
  ['POST /api/floor/answer', '/api/floor/answer', { channel: CH, agent: AGENT, answers: {} }],
  ['POST /api/floor/chat /model haiku', '/api/floor/chat', { channel: CH, agent: AGENT, text: '/model haiku' }],
  ['POST /api/floor/chat /effort low', '/api/floor/chat', { channel: CH, agent: AGENT, text: '/effort low' }],
  ['POST /api/floor/chat /clear', '/api/floor/chat', { channel: CH, agent: AGENT, text: '/clear' }],
  ['POST /api/floor/chat /compact', '/api/floor/chat', { channel: CH, agent: AGENT, text: '/compact' }],
  ['POST /api/floor/autopilot on', '/api/floor/autopilot', { channel: CH, agent: AGENT, on: true, period: 60 }],
  ['POST /API/floor/Interrupt/', '/API/floor/Interrupt/', { channel: CH, agent: AGENT }],
];
mark = await lastId();
for (const [name, p, body] of tries) { const r = await J(await req(GUEST, p, body)); log(`${name}: ${r.s} ${r.b?.code ?? ''} ${r.s === 200 ? JSON.stringify(r.b).slice(0, 120) : ''}`); }
await sleep(5000);
log('turns sent to the desk by those:', (await rows()).filter((r) => r.id > mark && r.role === 'user').length);

console.log('\n== item 3b: revoke and disconnect leave the owner\'s list at once');
await J(await req(GUEST, '/api/floor')); log('before revoke', JSON.stringify(await ownerGuests()));
let r = await J(await req(OWNER, '/api/relay/access', { op: 'op_guest', buildings: [] })); log('revoke', r.s, JSON.stringify(r.b).slice(0, 160));
log('right after revoke', JSON.stringify(await ownerGuests())); await sleep(3000); log('3 s after', JSON.stringify(await ownerGuests()));
await J(await req(GUEST, '/api/floor')); log('guest heard again', JSON.stringify(await ownerGuests()));
r = await J(await req(OWNER, '/api/relay/access', { op: 'op_guest', buildings: [], paused: true })); log('disconnect (paused)', r.s);
log('right after disconnect', JSON.stringify(await ownerGuests()));
