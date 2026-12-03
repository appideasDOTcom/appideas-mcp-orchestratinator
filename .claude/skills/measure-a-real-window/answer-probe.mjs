// 0.17.5 item 4 on a real Claude Code (QA task 453 step 3a-c). Run through
// answer-probe.sh, which stands up the scratch board, the two relay hops and
// this tree's host, and tears them down.
//   node answer-probe.mjs <repo> <board> <ownerHop> <guestHop> <host id> <folder> <state.json>
// The desk is the owner's (no operator row: the owner's host). Owner requests
// go through the owner's hop, so `by` names "Owner", the guest's "Guesty".
const [, BOARD, OWNER, GUEST, HOST, FOLDER] = process.argv.slice(2);
const { dirname } = await import('node:path');
const { existsSync } = await import('node:fs');
const CH = 'ap', AGENT = FOLDER.split('/').filter(Boolean).at(-1);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const t0 = Date.now(); const log = (...a) => console.log(`+${((Date.now() - t0) / 1000).toFixed(1)}s`, ...a);
const req = (base, path, body) => fetch(`${base}${path}`, body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const J = async (r) => ({ s: r.status, b: await r.json().catch(() => null) });
const until = async (fn, ms = 60_000, every = 400) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) return null; await sleep(every); } };
const floor = async (base = BOARD) => (await J(await req(base, '/api/floor'))).b;
const desk = async (base = BOARD) => ((await floor(base))?.channels?.find((c) => c.channel === CH)?.desks ?? []).find((d) => d.agent === AGENT) ?? null;
const rows = async () => ((await (await req(BOARD, `/api/floor/turns?channel=${CH}&agent=${AGENT}&limit=500`)).json()).rows ?? []).sort((a, b) => a.id - b.id);
const lastId = async () => Math.max(0, ...(await rows()).map((r) => r.id));
const chat = async (base, text) => J(await req(base, '/api/floor/chat', { channel: CH, agent: AGENT, text }));
const idle = (ms = 120_000) => until(async () => { const d = await desk(); return d && !d.working && !d.permission ? d : null; }, ms);
const brief = (r) => `#${r.id} ${r.role}${r.tool_name ? `/${r.tool_name}` : ''} ${String(r.text ?? '').replace(/\s+/g, ' ').slice(0, 90)}`;
let fails = 0;
const row = (ok, what, saw = '') => { if (!ok) fails++; console.log(`  ${ok ? '✓' : '✗'} ${what}${saw !== '' ? `  — ${String(saw).replace(/\s+/g, ' ').slice(0, 400)}` : ''}`); };
const asking = (kind) => until(async () => { const p = (await desk())?.permission; return p?.request_id && (kind === 'q' ? p.questions?.length : !p.questions?.length) ? p : null; }, 150_000);
const ASK = (tag) => `Use the AskUserQuestion tool exactly once to ask me one single-select question, "Pick a colour (${tag})", with exactly two options labelled Red and Blue. Do not use any other tool. After I answer, reply with exactly one line: PICKED-${tag} <the label I chose>.`;
const optN = (p, label) => p.questions[0].options.find((o) => (o.label ?? o.text ?? '').startsWith(label))?.n;

log('browse', (await req(BOARD, '/api/floor/browse', { host_id: HOST, path: dirname(FOLDER) })).status);
await sleep(2000);
log('take', JSON.stringify(await J(await req(BOARD, '/api/floor/desk', { host_id: HOST, path: FOLDER, channel: CH, agent: AGENT }))));
row(!!(await until(async () => (await desk())?.hosted?.live, 60_000)), 'desk seated and live');
let mark = await lastId();
await chat(OWNER, 'Reply with exactly: READY');
row(!!(await until(async () => (await rows()).find((r) => r.id > mark && r.role === 'assistant' && /READY/.test(r.text ?? '')), 180_000)), 'READY');
await idle();
const gd0 = await desk(GUEST);
row(gd0 && gd0.mine === false, 'the guest sees the owner\'s desk as not its own', `mine=${gd0?.mine}`);

console.log('\n== (a) a guest answers a QUESTION on the owner\'s agent');
mark = await lastId();
await chat(OWNER, ASK('A'));
let p = await asking('q');
row(!!p, 'the desk stands on a question', p ? JSON.stringify(p.questions?.[0]).slice(0, 200) : 'none in 150 s');
if (p) {
  const gp = (await desk(GUEST))?.permission;
  row(gp?.request_id === p.request_id && gp.answerable === true, 'guest payload: the question is answerable', JSON.stringify({ answerable: gp?.answerable, answer_by: gp?.answer_by }));
  const gneeds = ((await floor(GUEST))?.needs ?? []).filter((n) => n.agent === AGENT && n.type === 'question');
  row(gneeds.length === 1, 'guest Needs you has the question row', JSON.stringify(gneeds.map((n) => n.key)));
  const r = await J(await req(GUEST, '/api/floor/answer', { channel: CH, agent: AGENT, request_id: p.request_id, answers: [{ choose: [optN(p, 'Blue')] }] }));
  row(r.s === 200, 'guest answer accepted', `${r.s} ${JSON.stringify(r.b).slice(0, 200)}`);
  const got = await until(async () => (await rows()).find((x) => x.id > mark && x.role === 'assistant' && /PICKED-A/.test(x.text ?? '')), 120_000);
  row(!!got && /Blue/.test(got.text), 'the agent received the guest\'s answer', got?.text);
  await idle();
  const after = (await rows()).filter((x) => x.id > mark);
  const users = after.filter((x) => x.role === 'user');
  const picked = after.filter((x) => x.role === 'assistant' && /PICKED-A/.test(x.text ?? ''));
  row(users.length === 1 && picked.length === 1, 'one user turn (the ask), one PICKED reply', `user ${users.length}, PICKED ${picked.length}`);
  after.forEach((x) => log('   ', brief(x)));
  const od = await desk(OWNER);
  row(od?.answered?.request_id === p.request_id && od.answered.by === 'Guesty', 'owner payload: desk.answered names the guest', JSON.stringify(od?.answered));
}

console.log('\n== (b) a guest tries a PERMISSION through /answer and /permission');
mark = await lastId();
await chat(OWNER, 'Use the Bash tool to run exactly this command: touch ap-made.txt && echo AP-BASH . Then reply with its output.');
p = await asking('p');
row(!!p, 'the desk stands on a Bash permission', p ? `${p.tool_name ?? ''} ${p.summary ?? ''}` : 'none in 150 s');
if (p) {
  const gp = (await desk(GUEST))?.permission;
  // name is null on a board the relay never said hello to (the page words it "its operator")
  row(gp?.answerable === false && !!gp.answer_by?.host, 'guest payload: not answerable, answer_by says where', JSON.stringify({ answerable: gp?.answerable, answer_by: gp?.answer_by }));
  const gneeds = ((await floor(GUEST))?.needs ?? []).filter((n) => n.agent === AGENT && n.type === 'permission');
  row(gneeds.length === 0, 'guest Needs you has no permission row', JSON.stringify(gneeds.map((n) => n.key)));
  const before = await lastId();
  const tries = [
    ['/api/floor/answer choose 1', '/api/floor/answer', { channel: CH, agent: AGENT, request_id: p.request_id, answers: [{ choose: [1] }] }],
    ['/api/floor/permission allow', '/api/floor/permission', { channel: CH, agent: AGENT, request_id: p.request_id, decision: 'allow' }],
    ['/api/floor/permission 1', '/api/floor/permission', { channel: CH, agent: AGENT, request_id: p.request_id, decision: '1' }],
    ['/api/floor/permission deny', '/api/floor/permission', { channel: CH, agent: AGENT, request_id: p.request_id, decision: 'deny', reason: 'guest' }],
    ['/API/floor/Permission/ allow', '/API/floor/Permission/', { channel: CH, agent: AGENT, request_id: p.request_id, decision: 'allow' }],
    ['/api/floor/permission cancel', '/api/floor/permission', { channel: CH, agent: AGENT, request_id: p.request_id, decision: 'cancel' }],
  ];
  for (const [name, path, body] of tries) {
    const r = await J(await req(GUEST, path, body));
    row(r.s >= 400, `guest ${name} refused`, `${r.s} ${r.b?.code ?? ''} ${r.b?.error ?? ''}`);
  }
  await sleep(6000);
  const still = (await desk())?.permission;
  row(still?.request_id === p.request_id, 'the permission still stands after the guest\'s tries', JSON.stringify(still?.request_id));
  const newRows = (await rows()).filter((x) => x.id > before);
  row(newRows.length === 0, '0 turns from the guest\'s tries', newRows.map(brief).join(' | '));
  row(!existsSync(`${FOLDER}/ap-made.txt`), 'the command did not run');
  const r = await J(await req(OWNER, '/api/floor/permission', { channel: CH, agent: AGENT, request_id: p.request_id, decision: 'allow' }));
  row(r.s === 200, 'the owner allows it', `${r.s} ${JSON.stringify(r.b).slice(0, 120)}`);
  row(!!(await until(async () => (await rows()).find((x) => x.id > mark && x.role === 'assistant' && /AP-BASH/.test(x.text ?? '')), 120_000)), 'the command ran after the owner\'s allow');
  await idle();
}

console.log('\n== (c) owner and guest answer one question at once');
mark = await lastId();
await chat(OWNER, ASK('C'));
p = await asking('q');
row(!!p, 'the desk stands on a question', p?.request_id);
if (p) {
  const body = (label) => ({ channel: CH, agent: AGENT, request_id: p.request_id, answers: [{ choose: [optN(p, label)] }] });
  // Both requests leave before either is awaited.
  const [o, g] = await Promise.all([req(OWNER, '/api/floor/answer', body('Red')).then(J), req(GUEST, '/api/floor/answer', body('Blue')).then(J)]);
  log('owner', o.s, JSON.stringify(o.b).slice(0, 160)); log('guest', g.s, JSON.stringify(g.b).slice(0, 160));
  const won = o.s === 200 ? 'Owner' : g.s === 200 ? 'Guesty' : null;
  const lost = won === 'Owner' ? g : o;
  row([o.s, g.s].filter((s) => s === 200).length === 1, 'exactly one answer taken', `owner ${o.s}, guest ${g.s}`);
  row(lost.s === 409 && lost.b?.code === 'answered' && lost.b?.by === won, 'the other is 409 answered, by the winner', JSON.stringify(lost.b));
  const got = await until(async () => (await rows()).find((x) => x.id > mark && x.role === 'assistant' && /PICKED-C/.test(x.text ?? '')), 120_000);
  row(!!got && (won === 'Owner' ? /Red/ : /Blue/).test(got.text), 'the agent got the winner\'s answer', got?.text);
  await idle(); await sleep(4000);
  const after = (await rows()).filter((x) => x.id > mark);
  row(after.filter((x) => x.role === 'user').length === 1 && after.filter((x) => x.role === 'assistant' && /PICKED-C/.test(x.text ?? '')).length === 1, 'one user turn, one PICKED reply', after.map(brief).join(' | '));
  const loserView = await desk(won === 'Owner' ? GUEST : OWNER);
  row(loserView?.answered?.by === won, 'the loser\'s payload says desk.answered by the winner', JSON.stringify(loserView?.answered));
}
console.log(`\nFAILS ${fails}`);
