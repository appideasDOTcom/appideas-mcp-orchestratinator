// 0.17.8's push summary (contract board.push) on a real Claude Code (QA task
// 466 item 3). Run through push-probe.sh, which stands up the scratch board
// and this tree's host, and tears them down.
//   node push-probe.mjs <repo> <board> <host id> <folder> <state.json>
// Every /api/push/summary body is printed raw, because the point of one row
// is that no body carries anybody's words: the prompts, the command, the
// question and the mail each carry a marker word, and no body may hold one.
const [REPO, BOARD, HOST, FOLDER, STATE] = process.argv.slice(2);
const { dirname, join } = await import('node:path');
const { readFileSync, readdirSync } = await import('node:fs');
const { homedir } = await import('node:os');
const { mail } = await import(join(REPO, '.claude/skills/mobile-scratch-board/mcp.mjs'));
const st = JSON.parse(readFileSync(STATE, 'utf8'));
const { createRequire } = await import('node:module');
const Sqlite = createRequire(join(REPO, 'package.json'))('better-sqlite3');
const db = new Sqlite(join(dirname(STATE), 'board.db'), { readonly: true, fileMustExist: true });
// The board's own record of the desk, as ingestHookEvent reads it for hostAsks.
const hostRow = () => db.prepare("SELECT h.window_id, x.last_seen FROM hosted_desks h LEFT JOIN hosts x ON x.host_id = h.host_id WHERE h.channel = ? AND h.agent = ?").get(CH, AGENT) ?? null;
const CH = 'pp', AGENT = FOLDER.split('/').filter(Boolean).at(-1);
const MARKERS = ['ZEBRA', 'QUOKKA', 'PLATYPUS', 'Crimson', 'Cobalt', 'colour'];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const t0 = Date.now(); const log = (...a) => console.log(`+${((Date.now() - t0) / 1000).toFixed(1)}s`, ...a);
const req = (path, body) => fetch(`${BOARD}${path}`, body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const J = async (r) => ({ s: r.status, b: await r.json().catch(() => null) });
const until = async (fn, ms = 60_000, every = 400) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) return null; await sleep(every); } };
const floor = async () => (await J(await req('/api/floor'))).b;
const desk = async () => ((await floor())?.channels?.find((c) => c.channel === CH)?.desks ?? []).find((d) => d.agent === AGENT) ?? null;
const rows = async () => ((await (await req(`/api/floor/turns?channel=${CH}&agent=${AGENT}&limit=500`)).json()).rows ?? []).sort((a, b) => a.id - b.id);
const lastId = async () => Math.max(0, ...(await rows()).map((r) => r.id));
const chat = async (text) => J(await req('/api/floor/chat', { channel: CH, agent: AGENT, text }));
const idle = (ms = 120_000) => until(async () => { const d = await desk(); return d && !d.working && !d.permission ? d : null; }, ms);
let fails = 0;
const row = (ok, what, saw = '') => { if (!ok) fails++; console.log(`  ${ok ? '✓' : '✗'} ${what}${saw !== '' ? `  — ${String(saw).replace(/\s+/g, ' ').slice(0, 500)}` : ''}`); };
const asking = async (kind) => {
  const p = await until(async () => { const p = (await desk())?.permission; return p?.request_id && (kind === 'q' ? p.questions?.length : !p.questions?.length) ? p : null; }, 150_000, 100);
  log('asked, board row:', JSON.stringify(hostRow()));
  // What stands behind the host's ask, a moment later: the plugin's own
  // PermissionRequest hook fires in the desk's process too, and on a desk
  // whose Claude Code the host runs it must raise nothing (hostAsks).
  await sleep(1500);
  const d = await desk();
  log('asking:', JSON.stringify({ request_id: d?.permission?.request_id, more: d?.permission?.more, row: hostRow() }));
  return p;
};
const optN = (p, label) => p.questions[0].options.find((o) => (o.label ?? o.text ?? '').startsWith(label))?.n;

// Every body the probe reads, raw, for the words row at the end.
const bodies = [];
let lastPrinted = null;
const summary = async (q = '', label = 'summary') => {
  const r = await req(`/api/push/summary${q}`);
  const text = await r.text();
  bodies.push({ label, text });
  // Printed when it differs from the last one printed: a wait loop reads the same body many times.
  if (text !== lastPrinted) console.log(`    [${label}] ${r.status} ${text}`);
  lastPrinted = text;
  return { s: r.status, b: JSON.parse(text) };
};
const items = (b) => (b?.operators ?? []).flatMap((o) => o.items.map((i) => ({ ...i, op: o.op }))).filter((i) => i.agent === AGENT);
const ITEM_KEYS = new Set(['key', 'kind', 'channel', 'building', 'meeting', 'agent', 'persona', 'tool', 'what', 'since', 'autopilot', 'op']);
const PERM = (tag) => `Use the Bash tool to run exactly this command: echo QUOKKA-${tag} . Then reply with its output and nothing else.`;
const ASK = (tag) => `Use the AskUserQuestion tool exactly once to ask me one single-select question, "Pick a colour (ZEBRA-${tag})", with exactly two options labelled Crimson and Cobalt. Do not use any other tool. After I answer, reply with exactly one line: PICKED-${tag} <the label I chose>.`;

log('browse', (await req('/api/floor/browse', { host_id: HOST, path: dirname(FOLDER) })).status);
await sleep(2000);
log('take', JSON.stringify(await J(await req('/api/floor/desk', { host_id: HOST, path: FOLDER, channel: CH, agent: AGENT }))));
row(!!(await until(async () => (await desk())?.hosted?.live, 60_000)), 'desk seated and live');
let mark = await lastId();
await chat('Reply with exactly: READY');
row(!!(await until(async () => (await rows()).find((r) => r.id > mark && r.role === 'assistant' && /READY/.test(r.text ?? '')), 180_000)), 'READY from a real Claude Code');
await idle();
const s0 = await summary('', 'idle');
row(s0.s === 200 && items(s0.b).length === 0, 'an idle desk with nothing waiting: no item', JSON.stringify(items(s0.b)));
const rev0 = s0.b.rev;

console.log('\n== 1. a permission → its item; allowed from the floor → gone, rev moves');
mark = await lastId();
await chat(PERM('ONE'));
let p = await asking('p');
row(!!p, 'the desk stands on a Bash permission', p ? p.request_id : 'none in 150 s');
if (p) {
  const got = await until(async () => { const s = await summary('', 'permission standing'); return items(s.b).find((i) => i.kind === 'permission') ? s : null; }, 10_000, 500);
  const it = got && items(got.b).find((i) => i.kind === 'permission');
  row(!!it, 'a permission item for the desk', JSON.stringify(it));
  row(it?.op === 'owner' && it?.tool === 'Bash' && it?.channel === CH, 'its operator is the owner, its tool is Bash, its floor named', JSON.stringify({ op: it?.op, tool: it?.tool, channel: it?.channel }));
  row(it && Object.keys(it).every((k) => ITEM_KEYS.has(k)), 'the item carries only who, where, what kind and the tool', it ? Object.keys(it).join(',') : '');
  const revP = got?.b.rev;
  // The service's long poll, held on the standing state; the answer lands while it waits.
  const held = req(`/api/push/summary?since=${revP}&wait=20`).then(J);
  const heldAt = Date.now();
  await sleep(500);
  const a = await J(await req('/api/floor/permission', { channel: CH, agent: AGENT, request_id: p.request_id, decision: 'allow' }));
  row(a.s === 200, 'allowed from the floor', `${a.s}`);
  const h = await held;
  bodies.push({ label: 'long poll after allow', text: JSON.stringify(h.b) });
  console.log(`    [long poll after allow] ${h.s} ${JSON.stringify(h.b)}`);
  row(h.s === 200 && h.b.rev !== revP && !items(h.b).some((i) => i.kind === 'permission'), 'the held long poll answers on the change: rev moved, no permission item', `after ${Date.now() - heldAt} ms, rev ${revP} → ${h.b?.rev}`);
  row(h.b?.rev === rev0, 'and the rev is the idle state\'s again (rev names the state: the same state is the same rev)', `${h.b?.rev} vs idle ${rev0}`);
  row(!!(await until(async () => (await rows()).find((x) => x.id > mark && x.role === 'assistant' && /QUOKKA-ONE/.test(x.text ?? '')), 120_000)), 'the command ran');
  await idle();
}

console.log('\n== 2. a question → its item; answered → gone');
mark = await lastId();
await chat(ASK('TWO'));
p = await asking('q');
row(!!p, 'the desk stands on a question', p?.request_id ?? 'none in 150 s');
if (p) {
  const got = await until(async () => { const s = await summary('', 'question standing'); return items(s.b).find((i) => i.kind === 'question') ? s : null; }, 10_000, 500);
  const it = got && items(got.b).find((i) => i.kind === 'question');
  row(!!it && it.op === 'owner' && !('tool' in it), 'a question item, the owner\'s, with no tool and no words', JSON.stringify(it));
  const a = await J(await req('/api/floor/answer', { channel: CH, agent: AGENT, request_id: p.request_id, answers: [{ choose: [optN(p, 'Cobalt')] }] }));
  row(a.s === 200, 'answered from the floor', `${a.s} ${JSON.stringify(a.b).slice(0, 120)}`);
  const gone = await until(async () => { const s = await summary('', 'after answer'); return items(s.b).some((i) => i.kind === 'question') ? null : s; }, 10_000, 500);
  row(!!gone && gone.b.rev !== got.b.rev, 'the question item is gone and the rev moved', gone ? `${got.b.rev} → ${gone.b.rev}` : 'still there after 10 s');
  row(!!(await until(async () => (await rows()).find((x) => x.id > mark && x.role === 'assistant' && /PICKED-TWO/.test(x.text ?? '')), 120_000)), 'the agent got the answer');
  await idle();
}

console.log('\n== 3. mail on an idle desk → a nudge item; marked read → gone');
const m = await mail(st, CH, AGENT, 'postie', 'PLATYPUS mail body: please look at the ZEBRA file');
log('mail', JSON.stringify(m).slice(0, 160));
const gotN = await until(async () => { const s = await summary('', 'mail waiting'); return items(s.b).find((i) => i.kind === 'nudge') ? s : null; }, 15_000, 500);
const n = gotN && items(gotN.b).find((i) => i.kind === 'nudge');
row(!!n && n.what === 'message' && n.autopilot === false, 'a nudge item, what: message, not Autopilot', JSON.stringify(n));
if (n) {
  const r = await J(await req('/api/floor/needs/read', { keys: [n.key] }));
  row(r.s === 200 && r.b?.read?.length === 1, 'marked read through Needs you', `${r.s} ${JSON.stringify(r.b).slice(0, 160)}`);
  const gone = await until(async () => { const s = await summary('', 'after mark read'); return items(s.b).some((i) => i.kind === 'nudge') ? null : s; }, 10_000, 500);
  row(!!gone, 'the nudge item is gone', gone ? `rev ${gone.b.rev}` : 'still there');
}

console.log('\n== 4. a permission answered before the service\'s next look');
await idle();
const base = await summary('', 'before the fast one');
const revB = base.b.rev;
const held4 = req(`/api/push/summary?since=${revB}&wait=20`).then(J);
const held4At = Date.now();
mark = await lastId();
await chat(PERM('FAST'));
p = await asking('p');
const seenAt = Date.now();
row(!!p, 'the desk stands on a Bash permission', p?.request_id ?? 'none in 150 s');
if (p) {
  const a = await J(await req('/api/floor/permission', { channel: CH, agent: AGENT, request_id: p.request_id, decision: 'allow' }));
  row(a.s === 200, 'allowed at once from the floor', `${a.s}, ${Date.now() - seenAt} ms after the board showed it`);
  const h = await held4;
  bodies.push({ label: 'long poll across the fast one', text: JSON.stringify(h.b) });
  console.log(`    [long poll across the fast one] ${h.s} ${JSON.stringify(h.b)}`);
  const caught = h.b?.rev !== revB;
  // The board looks every PUSH_LOOK_MS (1.5 s). A prompt that stood and was
  // answered between two looks is never said; one a look landed on is said,
  // and the service's 10 s settle is what keeps that from becoming a push.
  log(`long poll returned after ${Date.now() - held4At} ms: ${caught ? 'a look landed while it stood, so the poll answered with it' : 'no look landed while it stood: the poll ran to its wait with the same state'}`);
  if (caught) row(items(h.b).some((i) => i.kind === 'permission'), 'reading (either is right): a look caught it, and the body is the standing permission', JSON.stringify(items(h.b)));
  else row(h.b?.rev === revB && items(h.b).length === 0, 'reading (either is right): never said; the poll ended at its wait on the idle rev, no item', h.b?.rev);
  const after = await until(async () => { const s = await summary('', 'after the fast one'); return items(s.b).length === 0 ? s : null; }, 10_000, 500);
  row(!!after && after.b.rev === revB, 'afterwards no item, and the rev is the state before it', after ? after.b.rev : 'an item still stands');
  await until(async () => (await rows()).find((x) => x.id > mark && x.role === 'assistant' && /QUOKKA-FAST/.test(x.text ?? '')), 120_000);
  await idle();
}

console.log('\n== 5. a desk that ends while asking → its item goes');
// Run 1's shape (2026-12-05): its end came about 100 s after the host
// started, past the host's first 60 s heartbeat. PUSH_PROBE_END_AFTER_S holds
// this case until that long after the probe began.
{ const at = Number(process.env.PUSH_PROBE_END_AFTER_S || 0) * 1000; if (Date.now() - t0 < at) { log(`waiting until +${at / 1000}s (PUSH_PROBE_END_AFTER_S)`); await sleep(at - (Date.now() - t0)); } }
mark = await lastId();
await chat(PERM('END'));
p = await asking('p');
row(!!p, 'the desk stands on a Bash permission', p?.request_id ?? 'none in 150 s');
if (p) {
  const got = await until(async () => { const s = await summary('', 'standing before the end'); return items(s.b).find((i) => i.kind === 'permission') ? s : null; }, 10_000, 500);
  row(!!got, 'its permission item stands');
  const d = await desk();
  let pid = Number(String(d?.hosted?.window_id ?? d?.hosted?.window ?? '').replace(/^proc:/, '')) || null;
  if (!pid) {
    const dir = join(homedir(), '.claude', 'sessions');
    for (const f of readdirSync(dir)) { try { const e = JSON.parse(readFileSync(join(dir, f), 'utf8')); if (e.cwd === FOLDER && e.entrypoint === 'sdk-cli') pid = e.pid; } catch { /* not one */ } }
  }
  row(!!pid, 'the desk\'s Claude Code pid', pid);
  if (pid) {
    const endAt = Date.now();
    try { process.kill(pid, 'SIGKILL'); } catch (e) { log('kill', e.message); }
    const gone = await until(async () => { const s = await summary('', 'after the end'); return items(s.b).some((i) => i.kind === 'permission') ? null : s; }, 30_000, 500);
    row(!!gone, 'the permission item is gone once the desk\'s Claude Code has ended (SIGKILL, no answer)', gone ? `after ${Date.now() - endAt} ms, rev ${gone.b.rev}` : 'still there after 30 s');
    const after = await desk();
    log('desk after the end', JSON.stringify({ permission: after?.permission ?? null, window_open: after?.hosted?.window_open, awaiting: after?.awaiting_kind ?? null }));
  }
}

console.log('\n== 6. presence: the desktop says he is at the desk');
const pr = await J(await req('/api/push/presence', { active: true }));
const sp = await summary('', 'present');
row(pr.s === 200 && sp.b.present?.active === true, 'present.active true after POST /api/push/presence', JSON.stringify(sp.b.present));

console.log('\n== 7. no body carries anybody\'s words');
const hits = bodies.flatMap((b) => MARKERS.filter((w) => b.text.includes(w)).map((w) => `${b.label}: ${w}`));
row(hits.length === 0, `none of ${bodies.length} bodies holds a marker word (${MARKERS.join(', ')})`, hits.join(' | '));
console.log(`\nFAILS ${fails}`);
