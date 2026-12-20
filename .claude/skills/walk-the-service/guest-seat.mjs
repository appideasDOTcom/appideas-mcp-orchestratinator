// The walk behind guest-seat.sh (start it there). G1 end to end: a guest's host
// on an owner's board, real Claude Code.
// node guest-seat.mjs <owner board> <guest's own board> <guest hop> <state dir>
// with WALK_REPO (for the protocol number) and WALK_KEY (the owner board's).
const [O, G, HOP, ST] = process.argv.slice(2);
const CH = 'ap', GH = 'op_guest~walk';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const t0 = Date.now(); const log = (...a) => console.log(`+${((Date.now() - t0) / 1000).toFixed(1)}s`, ...a);
const req = async (b, p, body) => { const r = await fetch(`${b}${p}`, body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }); return { s: r.status, b: await r.json().catch(() => null) }; };
const until = async (fn, ms = 90_000) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) return null; await sleep(500); } };
const desk = async (b, ch, a) => (await req(b, '/api/floor')).b?.channels?.find((c) => c.channel === ch)?.desks.find((d) => d.agent === a) ?? null;
const rows = async (b, ch, a) => (await req(b, `/api/floor/turns?channel=${ch}&agent=${a}&limit=200`)).b?.rows ?? [];
let fails = 0; const row = (ok, what, got) => { if (!ok) fails++; log(`MEASURED ${ok ? 'PASS' : 'FAIL'}: ${what}${got === undefined ? '' : `  [${JSON.stringify(got)}]`}`); };
const say = async (b, ch, a, text, want, via = b) => {
  const mark = Math.max(0, ...(await rows(b, ch, a)).map((r) => r.id));
  const sent = await req(via, '/api/floor/chat', { channel: ch, agent: a, text });
  const got = await until(async () => (await rows(b, ch, a)).find((r) => r.id > mark && ((r.role === 'assistant' && want.test(r.text ?? '')) || r.role === 'error')), 150_000);
  return { s: sent.s, role: got?.role, text: String(got?.text ?? '').replace(/\s+/g, ' ').slice(0, 120) };
};
const ready = 'Reply with exactly: READY';
const who = 'Call the orchestratinator whoami tool once, then reply with exactly: I AM <channel>/<agent> using its answer.';

// The guest's own desks, on the guest's own board (bound by local scope already).
for (const a of ['solo', 'pal', 'odev']) if (!await until(async () => (await desk(G, 'gteam', a))?.hosted?.live)) throw new Error(`guest's own ${a} never hosted`);
const own = await say(G, 'gteam', 'solo', ready, /READY/);
row(own.role === 'assistant', "the guest's own desk gteam/solo answers on the guest's own board", own);
await until(async () => !(await desk(G, 'gteam', 'solo'))?.working);
const before = (await desk(G, 'gteam', 'solo')).hosted;

// The owner's desk, and an offline desk of the owner's called odev.
const { readFileSync } = await import('node:fs');
const protocol = JSON.parse(readFileSync(`${process.env.WALK_REPO}/package.json`, 'utf8')).protocol;
const key = process.env.WALK_KEY;
const gone = await fetch(`${O}/api/host/register`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-orchestratinator-key': key }, body: JSON.stringify({ host_id: 'walk-gone', name: 'Old Mac', protocol, desks: [{ channel: CH, agent: 'odev', cwd: '/gone/odev', session_id: 's-gone' }] }) });
const goneBody = await gone.json().catch(() => null);
if (gone.status !== 200) throw new Error(`the offline desk was not registered: ${gone.status} ${JSON.stringify(goneBody)}`);
const had = await desk(O, CH, 'odev');
row(had?.hosted?.host_id === 'walk-gone', "the fixture: the owner has a desk ap/odev on another computer", [gone.status, had?.hosted?.host_id ?? null]);
await until(async () => (await req(O, '/api/floor')).b?.hosts?.find((h) => h.host_id === 'walk-owner'));
log('owner takes solo', JSON.stringify((await req(O, '/api/floor/desk', { host_id: 'walk-owner', path: `${ST}/owner/solo`, channel: CH, agent: 'solo' })).b));
if (!await until(async () => (await desk(O, CH, 'solo'))?.hosted?.live)) throw new Error("owner's solo never hosted");
const o = await say(O, CH, 'solo', ready, /READY/);
row(o.role === 'assistant', "the owner's desk ap/solo answers", o);

const bound = await req(O, '/api/floor/desk', { host_id: 'walk-owner', path: `${ST}/owner/bound`, channel: CH, agent: 'bound', seat: true });
row(bound.s === 409 && bound.b?.code === 'other_board', 'the owner is refused a seat on a folder bound to another board', [bound.s, bound.b?.code]);

if (!await until(async () => (await req(HOP, '/api/floor/folders')).b?.hosts?.find((h) => h.host_id === GH && h.folders?.length >= 3))) throw new Error('the guest host never listed its folders on the owner board');
const take = async (a, extra) => req(HOP, '/api/floor/desk', { host_id: GH, path: `${ST}/guest/${a}`, channel: CH, agent: a, ...extra });
const noSeat = await take('pal', {});
row(noSeat.s === 409 && noSeat.b?.code === 'other_board', 'without a seat, the guest is told the folder is bound elsewhere and nothing is released', [noSeat.s, noSeat.b?.code]);
const named = {};
for (const [a, want] of [['solo', 'solo-2'], ['pal', 'pal'], ['odev', 'odev-2']]) {
  const r = await take(a, { seat: true });
  named[a] = r.b?.agent;
  row(r.s === 200 && r.b?.mode === 'seat' && r.b?.agent === want, `the guest seats the folder's ${a} as ${want}`, [r.s, r.b?.mode, r.b?.agent, r.b?.code]);
}
for (const [a, seat] of Object.entries(named)) {
  const up = await until(async () => { const d = await desk(O, CH, seat); return d?.hosted?.live && d.hosted.host_id === GH ? d : null; }, 60_000);
  row(!!up, `${seat} is on the owner's floor, run by the guest's host`, up ? [up.hosted.host, up.hosted.state] : null);
}
for (const seat of [named.solo, named.odev]) {
  const r = await say(O, CH, seat, who, new RegExp(`I AM ${CH}/${seat}(?![-\\w])`, 'i'), HOP);
  row(r.role === 'assistant', `${seat}'s real Claude Code reaches the owner's board as ${seat} (whoami, asked by the guest)`, r);
}
// The guest's own board, with the seat's Claude Code still running in that folder.
const seen = new Set();
for (let i = 0; i < 24; i++) { const h = (await desk(G, 'gteam', 'solo'))?.hosted; seen.add(JSON.stringify([h?.held ?? null, h?.session_id === before.session_id])); await sleep(500); }
const seatUp = (await desk(O, CH, named.solo))?.hosted;
row(seatUp?.live && seatUp.window_open, "the seat's Claude Code is running while the guest's own desk is watched", [seatUp?.state, !!seatUp?.window_open]);
row([...seen].every((x) => x === '["floor",true]' || x === '[null,true]'), "for 12 s the guest's own desk is never held elsewhere and stays on its own conversation", [...seen]);
const again = await say(G, 'gteam', 'solo', ready, /READY/);
row(again.role === 'assistant', "and it answers a message on the guest's own board meanwhile", again);
const last = (await desk(G, 'gteam', 'solo'))?.hosted;
row(last?.session_id === before.session_id, 'on the same conversation as before the seat', [last?.held, last?.session_id === before.session_id]);
console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
