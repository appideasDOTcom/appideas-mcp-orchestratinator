// Only what changed (0.19.2; contract board.mobile, "changes only"). The one
// promise: what a reader holds after merging equals a whole read. Held three
// ways: the board's half and the page's against each other over thousands of
// random boards; the two routes on a real server, for the owner, his phone
// and a guest; and the unread count kept between reads (src/unread.js)
// against the same count made from nothing.
//   npm run test:traffic
import './../src/node-floor.js';
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { createHmac } from 'node:crypto';
import { mkdirSync, rmSync } from 'node:fs';
import { makeChanges } from '../src/changes.js';
import '../src/ui/changes.js';

const { mergeChanges, firstDifference, boardReader, pageReader } = globalThis.boardChanges;
const PORT = Number(process.env.TRAFFIC_TEST_PORT ?? 8905);
const KEY = 'traffic-suite-key';
const SECRET = 'c'.repeat(64);
const DB = `./data/traffic-${process.pid}.db`;
const DB2 = `./data/traffic-unread-${process.pid}.db`;
const rmDb = () => { for (const d of [DB, DB2, `${DB2}-many.db`]) for (const e of ['', '-wal', '-shm']) rmSync(d + e, { force: true }); };

let failures = 0;
const assert = (cond, msg, extra = '') => { console.log(`  ${cond ? '✓' : '✗'} ${msg}${cond || !extra ? '' : `  (${extra})`}`); if (!cond) failures++; };
const eq = (a, b, msg) => { const ok = JSON.stringify(a) === JSON.stringify(b); assert(ok, ok ? msg : `${msg}\n      got  ${JSON.stringify(a)}\n      want ${JSON.stringify(b)}`); };
const wire = (x) => JSON.parse(JSON.stringify(x));

// A repeatable run: the seed is printed, and SEED=<n> plays it again.
const SEED = Number(process.env.SEED ?? (Date.now() % 1e9));
let seed = SEED;
const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor((seed / 2147483648) * n); };
const pick = (a) => a[rnd(a.length)];

mkdirSync('./data', { recursive: true });
rmDb();

console.log(`what is merged equals a whole read, over random boards (SEED=${SEED})`);
{
  const run = (lists, rounds) => {
    const c = makeChanges({ lists });
    const body = { now: 'T0', cast: ['x'], hosts: [{ host_id: 'h', last_seen: 1, live: true }], queue: [], channels: [] };
    const names = ['a', 'b', 'c', 'd', 'e', '__proto__', 'constructor'];
    const readers = Array.from({ length: 4 }, () => null);
    let wholes = 0; let parts = 0; let wrong = null; let altered = null;
    for (let i = 0; i < rounds && !wrong; i++) {
      for (let k = rnd(4); k > 0; k--) {
        const ch = pick(body.channels.length ? body.channels : [null]);
        const op = rnd(13);
        if (op === 0 && body.channels.length < 5) { const n = pick(names.filter((x) => !body.channels.some((y) => y.channel === x))); body.channels.splice(rnd(body.channels.length + 1), 0, { channel: n, title: rnd(2) ? null : `t${rnd(9)}`, ...Object.fromEntries(Object.keys(lists).map((l) => [l, []])) }); }
        else if (op === 1 && body.channels.length) body.channels.splice(rnd(body.channels.length), 1);
        else if (op === 2) body.channels.reverse();
        else if (op === 3) body[`f${rnd(4)}`] = { v: rnd(3) };
        else if (op === 4) delete body[`f${rnd(4)}`];
        else if (op === 5) body.hosts[0].last_seen += 1;
        else if (op === 6) body.hosts[0].live = !body.hosts[0].live;
        else if (ch && op === 7) ch[`o${rnd(3)}`] = rnd(5);
        else if (ch && op === 8) delete ch[`o${rnd(3)}`];
        else if (ch) {
          const l = ch[pick(Object.keys(lists))];
          if (op === 9) { const n = pick(names); if (!l.some((x) => x.agent === n)) l.splice(rnd(l.length + 1), 0, { agent: n, n: rnd(9) }); }
          else if (op === 10 && l.length) l.splice(rnd(l.length), 1);
          else if (op === 11) l.reverse();
          else if (l.length) { const d = pick(l); if (rnd(4)) d.n = rnd(9); else if ('z' in d) delete d.z; else d.z = { deep: [rnd(3)] }; }
        }
      }
      body.now = `T${i}`;
      const r = rnd(readers.length);
      const held = readers[r];
      const before = held && JSON.stringify(held);
      const ans = wire(c.answer('view', held?.rev ?? '', body));
      if ('since' in ans) { parts++; readers[r] = mergeChanges(held, ans); } else { wholes++; readers[r] = ans; }
      if (held && JSON.stringify(held) !== before) altered = i;
      const d = readers[r] ? firstDifference(readers[r], { ...wire(body), rev: readers[r].rev }) : 'the merge was refused';
      if (d || readers[r].now !== body.now) wrong = `round ${i}: ${d ?? 'now'}`;
    }
    return { wholes, parts, wrong, altered };
  };
  const floor = run({ desks: 'agent' }, 6000);
  assert(!floor.wrong && floor.parts > 5000 && floor.wholes <= 4, `/api/floor's shape: 6,000 reads by four readers, each behind by a different amount (${floor.parts} were changes, ${floor.wholes} whole)`, floor.wrong ?? '');
  assert(floor.altered == null, 'and what a reader held is never altered by a merge');
  const board = run({ agents: 'agent', retired_agents: 'agent' }, 6000);
  assert(!board.wrong && board.parts > 5000, '/api/state\'s shape, with its two lists in a floor', board.wrong ?? '');
}

console.log('\nthe answer\'s shape');
{
  const c = makeChanges({ lists: { desks: 'agent' } });
  const b = (over = {}) => ({ now: 'n', hosts: [{ host_id: 'h', last_seen: 1 }], queue: [{ agent: 'a', waiting_seconds: 3 }], channels: [{ channel: 'x', awaiting: 0, desks: [{ agent: 'a', n: 1 }, { agent: 'b', n: 1 }] }, { channel: 'y', desks: [] }], ...over });
  const whole = c.answer('v', '', b());
  eq(whole, { ...b(), rev: whole.rev }, 'since empty: today\'s body, and a rev');
  eq(c.answer('v', whole.rev, b({ now: 'n2', hosts: [{ host_id: 'h', last_seen: 99 }], queue: [{ agent: 'a', waiting_seconds: 9 }] })), { rev: whole.rev, since: whole.rev, now: 'n2' }, 'nothing changed but clocks: rev, since and now alone');
  const b2 = b(); b2.channels[0].desks[1].n = 2; b2.channels[0].awaiting = 1;
  const one = c.answer('v', whole.rev, b2);
  eq(one.channels, { changed: [{ channel: 'x', set: { awaiting: 1 }, desks: { changed: [{ agent: 'b', n: 2 }] } }] }, 'one desk changed: that desk whole, its floor\'s own changed field, and nothing else');
  assert(one.rev !== whole.rev && one.since === whole.rev, 'the rev moved, and the answer says what it is counted from');
  const b3 = b2; b3.channels = [b3.channels[0]]; b3.channels[0].desks = [b3.channels[0].desks[1]]; delete b3.channels[0].awaiting;
  eq(c.answer('v', one.rev, b3).channels, { order: ['x'], changed: [{ channel: 'x', gone: ['awaiting'], desks: { order: ['b'] } }] }, 'what went is said: a floor and a desk by the order as it now stands, a field by name');
  eq(c.answer('v', whole.rev, b3).channels.changed[0].desks, { order: ['b'], changed: [{ agent: 'b', n: 2 }] }, 'and a reader further behind is sent everything since its own rev');
  const again = b(); const back = c.answer('v', one.rev, again);
  assert(back.channels.changed.find((x) => x.channel === 'y')?.new === true, 'a floor that went and came back is sent as new, so nothing it had before stays on it');
  for (const [since, why] of [['nonsense', 'a rev nobody made'], [`${back.rev.split('.').slice(0, 2).join('.')}.9999`, 'a rev from ahead'], [whole.rev.replace(/^./, (x) => (x === 'a' ? 'b' : 'a')), 'another run of the board\'s'], [`${back.rev}.1`, 'one with more on it']]) {
    assert(!('since' in c.answer('v', since, again)), `${why}: everything, never a guess`);
  }
  assert(!('since' in c.answer('another', back.rev, again)), 'another viewer\'s rev: everything');
  // With a number this view has reached: its own number is then no defence,
  // only the view's name and the run's are (QA, 0.19.2: without these rows
  // both guards came out with the suite red by a TypeError or not at all).
  {
    const grown = (run, key) => { let a = run.answer(key, '', b()); for (let i = 2; i < 6; i++) { const x = b(); x.channels[0].desks[0].n = i; a = run.answer(key, a.rev, x); } return a; };
    const num = (rev) => Number(rev.split('.')[2]);
    const run = makeChanges({ lists: { desks: 'agent' } });
    const low = run.answer('mine', '', b()); const high = grown(run, 'theirs');
    const last = b(); last.channels[0].desks[0].n = 5;
    const got = run.answer('theirs', low.rev, last);
    eq([num(low.rev) < num(high.rev), 'since' in got, got.channels], [true, false, last.channels], 'another view\'s rev with a number this view is past: everything');
    const next = makeChanges({ lists: { desks: 'agent' } });
    const now = grown(next, 'mine');
    const after = next.answer('mine', low.rev, last);
    eq([low.rev.split('.')[1] === now.rev.split('.')[1], num(low.rev) < num(now.rev), 'since' in after, after.channels], [true, true, false, last.channels], 'a rev from before a restart, its view\'s name the same and its number one the new run is past: everything');
  }
  for (let i = 0; i < 40; i++) c.answer(`g${i}`, '', b());
  assert(c.views.size <= 24 && !('since' in c.answer('v', back.rev, again)), 'views are bounded, and one that was forgotten is read whole');
}

console.log('\nthe page\'s reader');
{
  const c = makeChanges({ lists: { desks: 'agent' } });
  let body = { now: '1', channels: [{ channel: 'x', desks: [{ agent: 'a', n: 1 }] }] };
  const asked = [];
  const board = async (url) => { const s = new URL(url, 'http://x').searchParams.get('since'); asked.push(s); return wire(s == null ? body : c.answer('v', s, body)); };
  let t = 0; const warned = [];
  const r = boardReader('./api/floor', { now: () => t, log: { warn: (w) => warned.push(w) } });
  const first = await r.read(board);
  first.channels[0].desks[0].n = 'scribbled';
  body = { now: '2', channels: [{ channel: 'x', desks: [{ agent: 'a', n: 1 }, { agent: 'b', n: 1 }] }] };
  eq((await r.read(board)).channels, body.channels, 'a page that alters what it was handed does not alter what the next read is merged into');
  eq([asked[0], /\.\d+$/.test(asked[1]), r.stats.whole, r.stats.changes], ['', true, 1, 1], 'the first read asks for everything, the next for what changed');
  t = 5 * 60_000;
  await r.read(board);
  eq([asked[2], warned.length], ['', 0], 'five minutes on it reads everything again, and says nothing when the two agree');
  r.held().channels[0].desks[0].n = 'wrong'; t = 10 * 60_000;
  eq((await r.read(board)).channels, body.channels, 'a copy gone wrong mends itself then');
  assert(warned.length === 1 && /channels\.0\.desks\.0\.n/.test(warned[0]), 'and the console says where it was wrong', warned.join());
  // Two reads in the air at once (a poll and a dialog's own).
  body = { now: '3', channels: [{ channel: 'x', desks: [{ agent: 'a', n: 3 }] }] };
  const gates = [];
  const slow = async (url) => { const a = await board(url); await new Promise((ok) => gates.push(ok)); return a; };
  const older = r.read(slow); await sleep(5);
  body = { now: '4', channels: [{ channel: 'x', desks: [{ agent: 'a', n: 4 }] }] };
  const newer = r.read(slow); await sleep(5);
  gates[1](); const n2 = await newer; gates[0](); const o2 = await older;
  eq([n2.channels[0].desks[0].n, o2.channels[0].desks[0].n, r.held().channels[0].desks[0].n], [4, 3, 4], 'two reads at once: each gets its own answer, and the older one landing last does not replace the newer');
  // A board from before, and one that went back to being it.
  eq([mergeChanges({ rev: 'e.1.4', channels: [] }, { since: 'e.1.3', rev: 'e.1.5', set: { totals: 1 } }), mergeChanges(null, { since: '', rev: 'e.1.5' })], [null, null], 'changes to a copy this window doesn\'t hold are refused, so it asks for everything');
  const old = boardReader('./api/floor', { now: () => t });
  const before = []; const oldBoard = async (u) => { before.push(u); return { now: 'x', channels: [] }; };
  await old.read(oldBoard); await old.read(oldBoard);
  eq([before, old.stats.whole], [['./api/floor?since=', './api/floor?since='], 2], 'a board with no rev is read whole every time');
  await r.read(oldBoard);
  eq(r.held(), null, 'and a board that stops sending one is read as that from then on');
  const bad = boardReader('./api/floor', {});
  await bad.read(board);
  let n = 0;
  eq((await bad.read(async (u) => { n += 1; return n === 1 ? { rev: 'q', since: 'not what I hold' } : board(u); })).channels, body.channels, 'an answer that does not fit what is held: everything is asked for at once');
  let threw = null; try { await bad.read(async () => { throw new Error('down'); }); } catch (e) { threw = e.message; }
  eq([threw, (await bad.read(board)).channels[0].desks[0].n], ['down', 4], 'a read that fails fails as the caller\'s own, and the next carries on');
}

console.log('\nunread, kept between reads, equals the same count made from nothing');
{
  const { openDb, makeStore } = await import('../src/db.js');
  const db = openDb(DB2);
  const store = makeStore(db);
  const WHO = `FROM agents a %JOIN messages m ON m.channel = a.channel AND m.id > a.poll_cursor
    AND (m.to_agent = a.agent OR (m.to_agent IS NULL AND m.from_agent != a.agent AND (m.audience IS NULL OR instr(m.audience, ',' || a.agent || ',') > 0)))`;
  const counts = db.prepare(`SELECT a.channel, a.agent, COUNT(m.id) AS unread, MAX(m.id) AS unread_max_id, MIN(m.id) AS unread_min_id ${WHO.replace('%', 'LEFT ')} GROUP BY a.channel, a.agent`);
  const msgs = db.prepare(`SELECT a.channel, a.agent, m.id, m.from_agent AS "from", m.to_agent AS "to", m.body, m.created_at ${WHO.replace('%', '')} WHERE a.retired_at IS NULL ORDER BY a.channel, a.agent, m.id DESC LIMIT 2000`);
  const A = ['a', 'b', 'c', 'd']; const C = ['x', 'y', 'z'];
  for (const c of C) for (const a of A) store.touchAgent?.(c, a, 'connect');
  for (const c of C) for (const a of A) db.prepare('INSERT OR IGNORE INTO agents (channel, agent) VALUES (?, ?)').run(c, a);
  const ins = db.prepare('INSERT INTO messages (channel, from_agent, to_agent, body, audience) VALUES (?, ?, ?, ?, ?)');
  const other = new db.constructor(DB2);
  let wrong = null; let hits = 0;
  for (let i = 0; i < 1500 && !wrong; i++) {
    const c = pick(C); const a = pick(A); const id = db.prepare('SELECT id FROM messages ORDER BY random() LIMIT 1').get()?.id ?? 0;
    const op = rnd(14);
    if (op < 4) ins.run(c, a, pick([null, null, ...A]), `"m${i}"`, pick([null, null, ',a,b,']));
    else if (op === 4) store.pollMessages ? db.prepare('UPDATE agents SET poll_cursor = MAX(poll_cursor, ?) WHERE channel = ? AND agent = ?').run(id, c, a) : 0;
    else if (op === 5) db.prepare('UPDATE agents SET poll_cursor = ? WHERE channel = ? AND agent = ?').run(rnd(id + 1), c, a);
    else if (op === 6) store.reassignMessage(db.prepare('SELECT channel FROM messages WHERE id = ?').get(id)?.channel ?? c, id, pick([null, ...A]));
    else if (op === 7 && !rnd(4)) db.prepare('DELETE FROM messages WHERE channel = ? AND id % 7 = 0').run(c);
    else if (op === 8) db.prepare('UPDATE agents SET retired_at = ? WHERE channel = ? AND agent = ?').run(pick([null, '2026-01-01']), c, a);
    else if (op === 9) { try { db.transaction(() => { ins.run(c, a, null, '"never"', null); store.unreadCounts(); throw new Error('back'); })(); } catch { /* rolled back */ } }
    else if (op === 10) other.prepare('INSERT INTO messages (channel, from_agent, body) VALUES (?, ?, ?)').run(c, a, '"another connection"');
    else if (op === 11 && !rnd(6)) { db.prepare('UPDATE messages SET channel = ? WHERE channel = ?').run(c, pick(C)); }
    else if (op === 12 && !rnd(6)) { db.prepare('DELETE FROM agents WHERE channel = ? AND agent = ?').run(c, a); }
    else if (op === 13) db.prepare('INSERT OR IGNORE INTO agents (channel, agent) VALUES (?, ?)').run(c, a);
    else hits += 1;
    if (JSON.stringify(store.unreadCounts()) !== JSON.stringify(counts.all())) wrong = `counts, step ${i}, op ${op}`;
    else if (JSON.stringify(store.unreadMessages()) !== JSON.stringify(msgs.all())) wrong = `messages, step ${i}, op ${op}`;
  }
  assert(!wrong, '1,500 steps of sends, reads, reassigns, deletes, renames, retirements, a rollback and another connection: the same rows every time', wrong ?? '');
  ins.run('x', 'a', null, '"last"', null);
  store.unreadCounts();
  db.prepare('UPDATE agents SET last_seen = datetime(\'now\')').run();
  eq(db.prepare('SELECT count(*) AS n FROM unread_dirty').get().n, 0, 'an agent seen again counts nothing again: only a message, a cursor or a retirement does');
  // The activity feed keeps its pages the same way.
  const newest = () => store.activity({ limit: 5 })[0]?.detail;
  newest();
  other.prepare('INSERT INTO messages (channel, from_agent, body) VALUES (?, ?, ?)').run('x', 'a', '"from another connection"');
  eq(newest(), '"from another connection"', 'the activity page sees another connection\'s write');
  eq(db.prepare("SELECT count(*) AS n FROM sqlite_master WHERE name LIKE 'unread_%'").get().n, 0, 'and nothing is added to the database file');
  other.close(); db.close();
}

console.log('\nunread messages, past the most that are answered');
{
  // Floors nobody polls: thirty of them held 60,000 message bodies for an
  // answer of 2,000 (QA, 0.19.2). The answer is the old query's, and no floor
  // after the last row answered is read or kept.
  const { openDb } = await import('../src/db.js');
  const { unreadOf } = await import('../src/unread.js');
  const DB3 = `${DB2}-many.db`;
  const db = openDb(DB3);
  const old = db.prepare(`SELECT a.channel, a.agent, m.id, m.from_agent AS "from", m.to_agent AS "to", m.body, m.created_at
     FROM agents a JOIN messages m ON m.channel = a.channel AND m.id > a.poll_cursor
      AND (m.to_agent = a.agent OR (m.to_agent IS NULL AND m.from_agent != a.agent AND (m.audience IS NULL OR instr(m.audience, ',' || a.agent || ',') > 0)))
    WHERE a.retired_at IS NULL ORDER BY a.channel, a.agent, m.id DESC LIMIT 2000`);
  const ins = db.prepare('INSERT INTO messages (channel, from_agent, body) VALUES (?, ?, ?)');
  const F = ['f1', 'f2', 'f3', 'f4', 'f5', 'f6'];
  db.transaction(() => { for (const f of F) { db.prepare('INSERT INTO agents (channel, agent) VALUES (?, ?)').run(f, 'left'); for (let i = 0; i < 900; i++) ins.run(f, 'x', `"${f} ${i}"`); } })();
  const u = unreadOf(db);
  const same = () => JSON.stringify(u.messages()) === JSON.stringify(old.all());
  eq([same(), u.messages().length, u.heldMessages()], [true, 2000, 2700], 'six floors of 900 unread: the 2,000 the old query answers, with three floors read and not six');
  ins.run('f6', 'x', '"past the end"');
  const past = [same(), u.heldMessages()];
  db.prepare("UPDATE agents SET poll_cursor = 1000000 WHERE channel IN ('f1', 'f2')").run();
  const moved = [same(), u.messages()[0].channel, u.heldMessages()];
  db.prepare("UPDATE agents SET poll_cursor = 0 WHERE channel IN ('f1', 'f2')").run();
  eq([past, moved, same(), u.heldMessages()], [[true, 2700], [true, 'f3', 2700], true, 2700], 'and as the floors ahead are read and fill again: the same rows, and never more kept than that');
  db.prepare("UPDATE agents SET poll_cursor = 1000000 WHERE channel IN ('f1', 'f2', 'f3', 'f4')").run();
  eq([same(), u.messages().at(0).body, u.messages().length], [true, '"f5 899"', 1801], 'a floor that was past the end is read whole once it isn\'t, with what was said to it meanwhile');
  db.close();
}

console.log('\nthe two routes, on a real board');
const start = (extra = {}) => spawn(process.execPath, ['src/server.js'], { env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1', DB_PATH: DB, ORCH_AUTH_TOKEN: KEY, ORCH_RELAY_SECRET: SECRET, ...extra }, stdio: ['ignore', 'ignore', 'inherit'] });
const up = async () => { for (let i = 0; i < 100; i++) { try { if ((await fetch(`${B}/health`)).ok) return true; } catch { /* not yet */ } await sleep(100); } return false; };
const down = async (p) => { const gone = new Promise((ok) => p.once('exit', ok)); p.kill('SIGTERM'); await Promise.race([gone, sleep(5000).then(() => p.kill('SIGKILL'))]); };
const B = `http://127.0.0.1:${PORT}`;
const signed = (over = {}) => {
  const raw = Buffer.from(JSON.stringify({ v: 1, op: 'op_chris', name: 'Chris', role: 'owner', origin: 'http://b.localhost', iat: Date.now(), ...over }), 'utf8').toString('base64url');
  return { 'x-orch-relay': raw, 'x-orch-relay-sig': createHmac('sha256', SECRET).update(raw, 'utf8').digest('hex') };
};
const get = async (path, headers = {}) => { const r = await fetch(`${B}${path}`, { headers }); const text = await r.text(); return { status: r.status, bytes: text.length, body: JSON.parse(text) }; };
const post = (path, body) => fetch(`${B}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-orchestratinator-key': KEY }, body: JSON.stringify(body) }).then((r) => r.json());
const say = async (channel, agent, body) => {
  const h = { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'x-orchestratinator-key': KEY, 'x-channel': channel, 'x-agent': agent };
  const init = await fetch(`${B}/mcp`, { method: 'POST', headers: h, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 't', version: '1' } } }) });
  const sid = init.headers.get('mcp-session-id'); await init.text();
  await (await fetch(`${B}/mcp`, { method: 'POST', headers: { ...h, 'mcp-session-id': sid }, body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'send_message', arguments: { body } } }) })).text();
};
let server = start();
try {
  assert(await up(), 'the board came up');
  for (const [c, a] of [['alpha', 'dev'], ['alpha', 'qa'], ['beta', 'dev']]) await say(c, a, `hello from ${a}`);
  await sleep(1100);
  for (const path of ['/api/floor', '/api/state']) {
    const plain = await get(path);
    assert(!('rev' in plain.body) && !('since' in plain.body), `${path} with no since: no rev, the answer every released phone and app reads`);
    const r = boardReader(path);
    const read = (headers = {}) => r.read((u) => get(u, headers).then((x) => { read.bytes = x.bytes; return x.body; }));
    const whole = await read();
    const w = { ...whole }; delete w.rev;
    eq([firstDifference(w, (await get(path)).body), Object.keys(w).sort()], [null, Object.keys(plain.body).sort()], `${path}?since= is the same answer with a rev`);
    await read();
    assert(read.bytes < 200 && r.stats.changes === 1, `nothing changed: ${read.bytes} bytes, not ${plain.bytes}`);
    await say('alpha', 'dev', 'something new');
    const merged = await read();
    eq([firstDifference({ ...merged, rev: 0 }, { ...(await get(path)).body, rev: 0 }), r.stats.whole], [null, 1], `a message: ${read.bytes} bytes, and what is merged is what the board has`);
    await say('gamma', 'dev', 'a new floor');
    eq((await read()).channels.map((c) => c.channel).includes('gamma'), true, 'a floor that is new arrives');
    await post('/api/admin/channel/delete', { channel: 'gamma', confirm: 'gamma' });
    const after = await read();
    eq([after.channels.map((c) => c.channel).sort(), r.stats.whole], [['alpha', 'beta'], 1], 'a floor that was deleted goes, still without a whole read');
  }
  // The activity feed: nothing to merge, a page either moved or did not.
  {
    const plain = (await get('/api/activity?limit=40')).body;
    assert(!('rev' in plain) && plain.rows.length > 3, 'the activity feed with no since is as it was');
    const read = pageReader(); let bytes = 0; let asks = 0;
    const g = (u) => get(u).then((x) => { bytes = x.bytes; asks += 1; return x.body; });
    const one = await read('/api/activity?limit=40', g);
    one.rows.length = 0;
    const two = await read('/api/activity?limit=40', g);
    eq([two.rows, bytes < 80], [plain.rows, true], `the same page again is two fields (${bytes} bytes), and the page has its rows`);
    await say('alpha', 'dev', 'one more line');
    const three = await read('/api/activity?limit=40', g);
    eq([three.rows.some((r) => r.detail === '"one more line"'), three.rows.length, three.rows], [true, two.rows.length + 1, (await get('/api/activity?limit=40')).body.rows], 'a new message: the page again, with it');
    eq((await read('/api/activity?limit=2', g)).rows.length, 2, 'another page is its own');
    eq((await read('/api/activity?limit=40', g)).rows.length, three.rows.length, 'and going back to the first asks for it whole');
    await post('/api/admin/channel/archive', { channel: 'alpha' }); await post('/api/admin/channel/unarchive', { channel: 'alpha' });
    assert((await read('/api/activity?limit=40', g)).rows.some((r) => r.kind.startsWith('admin.') && r.channel === 'alpha'), 'an operator\'s action reaches it as well');
    eq(await pageReader()('/api/activity?limit=1', async () => ({ rows: [1] })), { rows: [1] }, 'a board with no rev is read as it always was');
  }
  const caps = [(await get('/health')).body.capabilities, (await get('/api/floor')).body.capabilities];
  assert(caps.every((c) => c.includes('changes')), 'both say the capability: changes');

  // A guest: its own view, and what its card no longer opens.
  const [hq] = (await get('/api/buildings')).body.buildings;
  const lab = (await post('/api/admin/building/create', { name: 'Lab' })).id;
  await post('/api/admin/floor/building', { channel: 'beta', building: lab });
  // An answer that is changes has no list of floors: said as that, so a row reads red and the suite goes on.
  const floorsIn = (b) => (Array.isArray(b.channels) ? b.channels.map((c) => c.channel) : 'changes, not floors');
  const gail = (buildings) => signed({ op: 'op_gail', name: 'Gail', role: 'guest', buildings });
  for (const path of ['/api/floor', '/api/state']) {
    const g = boardReader(path);
    const both = await g.read((u) => get(u, gail([hq.id, lab])).then((x) => x.body));
    eq([...both.channels.map((c) => c.channel)].sort(), ['alpha', 'beta'], `${path}: a guest whose card opens both buildings has both floors`);
    const cut = await get(`${path}?since=${g.held().rev}`, gail([hq.id]));
    eq(['since' in cut.body, floorsIn(cut.body)], [false, ['alpha']], 'its card cut to one building: everything again, and the other floor is not in it');
    const own = await get(`${path}?since=`);
    const theft = await get(`${path}?since=${own.body.rev}`, gail([hq.id]));
    eq(['since' in theft.body, floorsIn(theft.body)], [false, ['alpha']], 'and the owner\'s rev in a guest\'s hands is answered with the guest\'s own view, whole');
    const back = await g.read((u) => get(u, gail([hq.id, lab])).then((x) => x.body));
    await post('/api/admin/floor/building', { channel: 'beta', building: hq.id });
    await post('/api/admin/floor/building', { channel: 'alpha', building: lab });
    const only = boardReader(path);
    await only.read((u) => get(u, gail([lab])).then((x) => x.body));
    await post('/api/admin/floor/building', { channel: 'alpha', building: hq.id });
    const moved = await only.read((u) => get(u, gail([lab])).then((x) => x.body));
    eq([moved.channels.map((c) => c.channel), only.stats.changes, !!back], [[], 1, true], 'a floor moved out of a guest\'s building goes from its page with the changes');
    await post('/api/admin/floor/building', { channel: 'beta', building: lab });
  }
  {
    const desk = (await get('/api/floor?since=')).body.rev;
    const phone = (await get('/api/floor?since=', signed())).body.rev;
    assert(desk.split('.')[1] !== phone.split('.')[1], 'the owner\'s phone and his window are two views: `viewer` differs in them');
    eq(Object.keys((await get(`/api/floor?since=${phone}`, signed())).body), ['rev', 'since', 'now'], 'and the phone\'s next read is three fields');
  }

  // A restart with a page open.
  const r = boardReader('/api/floor');
  const readIt = () => r.read((u) => get(u).then((x) => x.body));
  await readIt(); await readIt();
  const had = { ...r.stats };
  await down(server); server = start();
  assert(await up(), 'the board is started again');
  const again = await readIt();
  eq([had.whole, r.stats.whole, r.stats.changes - had.changes, firstDifference({ ...again, rev: 0 }, { ...(await get('/api/floor')).body, rev: 0 })], [1, 2, 0, null], 'a board that restarted sends everything once, and the page has it right');
  // The same, for a page whose number the new board has already passed: one
  // that slept through the restart, or any page on a board that is busy.
  {
    const num = (rev) => Number(rev.split('.')[2]);
    const slept = boardReader('/api/floor');
    await slept.read((u) => get(u).then((x) => x.body));
    const held = slept.held().rev;
    await down(server); server = start();
    assert(await up(), 'the board is started once more');
    let now = (await get('/api/floor?since=')).body.rev;
    for (let i = 0; i < 60 && num(now) <= num(held); i++) {
      await post(`/api/admin/channel/${i % 2 ? 'unarchive' : 'archive'}`, { channel: 'beta' });
      now = (await get(`/api/floor?since=${now}`)).body.rev;
    }
    const was = slept.stats.whole;
    const got = await slept.read((u) => get(u).then((x) => x.body));
    eq([num(now) > num(held), slept.stats.whole - was, firstDifference({ ...got, rev: 0 }, { ...(await get('/api/floor')).body, rev: 0 })], [true, 1, null], `a page holding number ${num(held)} of the old run, on a board already at ${num(now)}: everything once, and the page has it right`);
    await post('/api/admin/channel/unarchive', { channel: 'beta' });
    await readIt();
  }

  // The way back.
  await down(server); server = start({ ORCH_CHANGES: 'off' });
  assert(await up(), 'the board is started with changes turned off');
  const off = await get(`/api/floor?since=${r.held().rev}`); const offState = await get('/api/state?since=');
  assert(!('rev' in off.body) && !('since' in off.body) && !('rev' in offState.body) && off.body.channels.length > 0, 'it answers everybody whole, with no rev');
  assert(!off.body.capabilities.includes('changes') && !(await get('/health')).body.capabilities.includes('changes'), 'and does not say the capability');
  eq([(await readIt()).channels.length > 0, r.held()], [true, null], 'a page that was reading changes carries on as with an older board');
} catch (err) {
  console.error(err);
  failures++;
} finally {
  await down(server);
  rmDb();
}

console.log(failures ? `\nTRAFFIC FAIL ❌ — ${failures} failure(s)` : '\nTRAFFIC PASS ✅');
process.exit(failures ? 1 : 0);
