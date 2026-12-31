#!/usr/bin/env node
/**
 * Does the board still answer what contract board.mobile promises a phone?
 * Run through check.sh, which resets the scratch board to its seed first,
 * then drives every route the contract lists through the relayed-owner hop
 * (as a phone's requests arrive) and asserts the fields and codes a shipped
 * phone reads. Exit 0 with every row green, 1 otherwise.
 *
 * Why it exists: a phone cannot be told to upgrade (board.mobile,
 * "versioning"), so a field renamed in /api/floor or a code changed on a
 * route breaks every installed phone in silence. The suites test the board's
 * own page, which moves with the board; this tests the promise. Run it after
 * any change to src/floor.js, src/web.js, src/relay.js or host/ that touches
 * a route the contract lists (CLAUDE.md, Conventions table).
 *
 * The stand-in Claude Code resumes any id, including one never written, so
 * the re-take row reads the session id rather than waiting for the exit a
 * real Claude Code makes ("No conversation found"); test:host holds the
 * argv side of it.
 */
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { realpathSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { mail, mcpCall } from './mcp.mjs';

// board.mjs's own rule, so MOBILE_SCRATCH_DIR points both at a second board.
const FIX = process.env.MOBILE_SCRATCH_DIR
  ? join(realpathSync(dirname(process.env.MOBILE_SCRATCH_DIR)), process.env.MOBILE_SCRATCH_DIR.split('/').pop())
  : join(realpathSync(tmpdir()), 'orch-mobile-scratch');
const st = JSON.parse(readFileSync(join(FIX, 'state.json'), 'utf8'));
const H = `http://127.0.0.1:${st.hop}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const ok = (cond, what, detail = '') => { console.log(`  ${cond ? '✓' : '✗'} ${what}${!cond && detail ? ` — ${detail}` : ''}`); if (!cond) fails++; };
const call = async (method, path, body) => {
  const r = await fetch(H + path, { method, headers: body ? { 'content-type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
  let j = null; try { j = await r.json(); } catch { /* no body */ }
  return { status: r.status, ...(j ?? {}) };
};
// With SINCE=1 the same rows are read the way a 0.19.2 phone reads: only what
// changed, merged into the copy held, and after every read the whole payload
// is fetched beside it and the two compared (src/ui/changes.js, the page's own
// reader). A row that passes without it and fails with it is a wrong merge.
const reader = process.env.SINCE ? await (async () => {
  await import('../../../src/ui/changes.js');
  return globalThis.boardChanges.boardReader('/api/floor', { check: () => true });
})() : null;
const floor = () => (reader ? reader.read((url) => call('GET', url)) : call('GET', '/api/floor'));
const deskOf = (f, c, a) => f.channels.find((x) => x.channel === c)?.desks.find((d) => d.agent === a) ?? null;
const until = async (fn, ms = 15000) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) return null; await sleep(250); } };
// A New session (or an earlier one) is refused while the agent is in a turn,
// by the board or, a moment later, by its computer: and an agent that has just
// left a meeting answers the note that says so. So this asks again until the
// agent is there. On a quiet Mac the first ask met that answer every time, and
// the rows after it read an agent that never moved (2026-12-13).
const moveTo = async (channel, agent, want) => {
  const id = async () => deskOf(await floor(), channel, agent)?.hosted?.session_id ?? null;
  const was = await id();
  const there = (x) => (want ? x === want : x && x !== was && !String(x).startsWith('host:'));
  for (const end = Date.now() + 45000; Date.now() < end;) {
    const a = await call('POST', '/api/floor/reopen', { channel, agent, ...(want ? { session_id: want } : {}) });
    if (a.status === 200 && await until(async () => there(await id()), 5000)) return true;
    await sleep(500);
  }
  return false;
};
const has = (o, keys) => keys.every((k) => o && Object.hasOwn(o, k));
// Who wrote a turn (contract v28, OR-162): `by`, on every turn of every route
// a phone reads, and of the kind its other fields say. A person's `name` may
// be null (a board with no name for them) and `you` is always a boolean.
// A person's message has `words` there, what they typed with no "From"
// line and no files' list, and so has another agent's send_file; a bell has
// none, and nor has the row's own agent's line or the board's. The row's own agent is the kind alone: agent and floor are
// there only when the writer is not this row's own agent (send_file), which
// is what keeps a page of turns from growing by a fifth.
const byFits = (t, channel, agent) => {
  const b = t?.by;
  if (!b) return false;
  if (t.role === 'context' || t.role === 'error') return b.kind === 'board' && !('words' in b);
  if (t.role !== 'user') return b.kind === 'agent' && Object.keys(b).join() === 'kind';
  if (t.nudge === 'floor' || t.nudge === 'autopilot') return b.kind === 'board';
  if (t.from_agent) return b.kind === 'agent' && b.agent === t.from_agent && b.floor === t.from_floor && typeof b.words === 'string' && !/^From [^\n]{1,80}:\n\n/.test(b.words);
  if (!(b.kind === 'person' && has(b, ['name', 'you']) && typeof b.you === 'boolean' && (b.name === null || typeof b.name === 'string'))) return false;
  return t.nudge ? !('words' in b) : typeof b.words === 'string' && !/^From [^\n]{1,80}:\n\n/.test(b.words) && !/(?:^|\n\n)Attached (?:by [^\n:]{1,80}|from the floor):\n- /.test(b.words);
};

console.log('\nversioning');
const health = await call('GET', '/health');
ok(health.mobile_api === 1, '/health says mobile_api 1', JSON.stringify(health.mobile_api));
let f = await floor();
ok(f.mobile_api === 1, '/api/floor says mobile_api 1');

console.log('\nfloor');
ok(has(f, ['now', 'viewer', 'buildings', 'channels', 'queue', 'hosts', 'totals']), 'the top-level fields a phone reads are there');
ok(f.viewer?.remote === true && f.viewer?.role === 'owner', 'the hop reads as the relayed owner', JSON.stringify(f.viewer));
ok(f.buildings.every((b) => has(b, ['id', 'name', 'default'])), 'buildings carry id, name, default');
ok(f.channels.every((c) => has(c, ['channel', 'archived', 'building', 'live', 'awaiting', 'desks'])), 'channels carry what a floor row reads');
const DESK = ['agent', 'persona', 'seat', 'live', 'mine', 'hosted', 'working', 'stop', 'nudge', 'permission', 'delivery', 'session', 'last_turn', 'last_message', 'signin'];
const allDesks = f.channels.flatMap((c) => c.desks);
ok(allDesks.length >= 4 && allDesks.every((d) => has(d, DESK)), 'every desk carries the fields board.mobile lists', DESK.filter((k) => !allDesks.every((d) => has(d, [k]))).join(', '));
ok(allDesks.every((d) => has(d.hosted, ['host', 'host_id', 'live', 'state', 'window_open', 'held', 'session_id'])), 'desk.hosted carries its listed fields');
ok(allDesks.every((d) => has(d.session, ['session_id', 'awaiting_kind', 'awaiting_message', 'awaiting_since'])), 'desk.session carries its listed fields');
ok(f.queue.length === 2 && f.queue.every((q) => has(q, ['channel', 'agent', 'persona', 'kind', 'message', 'since', 'waiting_seconds', 'request_id'])), 'queue holds the two seeded prompts with their fields', JSON.stringify(f.queue.map((q) => q.agent)));
{
  const lasts = f.channels.flatMap((c) => c.desks.filter((d) => d.last_turn).map((d) => [c.channel, d.agent, d.last_turn]));
  ok(lasts.length >= 1 && lasts.every(([c, a, t]) => byFits(t, c, a)), "a desk's last_turn says who wrote it: by {kind:'person', name, you} | {kind:'agent'} (its own agent: no id, no floor) | {kind:'board'} (contract v28)", JSON.stringify(lasts.find(([c, a, t]) => !byFits(t, c, a)) ?? lasts.length));
}

console.log('\nmeetings (seeded: a standing room of frontend, backend and designer on web-team)');
ok(Array.isArray(health.capabilities) && health.capabilities.includes('meetings'), "/health lists the 'meetings' capability", JSON.stringify(health.capabilities));
ok(health.capabilities?.includes('meeting_seconds') && f.capabilities?.includes('meeting_seconds'), "and 'meeting_seconds': second: true is taken here", JSON.stringify(health.capabilities));
ok(Array.isArray(f.capabilities) && f.capabilities.includes('meetings'), "/api/floor lists the 'meetings' capability");
const room = (f.meetings ?? []).find((m) => m.id === st.meeting);
ok(room && has(room, ['id', 'channel', 'agents', 'held', 'standing', 'shown', 'members', 'asking', 'working', 'since', 'preview']), 'a meeting carries the fields board.mobile.meetings lists', JSON.stringify(room));
ok(room?.standing === true && room.shown === false && room.channel === 'web-team' && room.members?.length === 3 && room.members.every((x) => has(x, ['agent', 'persona', 'absent'])), 'the seeded meeting stands (made as a phone makes it), with no window showing it, on its floor, its three members named');
ok(room?.held === false && !(f.meetings_held ?? []).some((x) => x.id === st.meeting), "and it is not 'held': that is what the desktop app opens by itself (task 377)", JSON.stringify({ held: room?.held, meetings_held: f.meetings_held }));
ok(room?.asking?.includes('backend') && room.working?.includes('frontend'), 'it says who of them is asking and who is working', JSON.stringify({ asking: room?.asking, working: room?.working }));
ok(['frontend', 'backend', 'designer'].every((a) => deskOf(f, 'web-team', a)?.meeting === st.meeting) && deskOf(f, 'docs-team', 'ops')?.meeting === null, 'each desk names the meeting it is in, or null');
ok(f.queue.find((q) => q.agent === 'backend')?.meeting === st.meeting && f.queue.find((q) => q.agent === 'writer')?.meeting === null, 'a queue entry names the meeting its desk is in, or null');
let r;
// Issue #74 (contract v12, board.mobile.meetings v9): a member whose own
// Claude Code is asking takes a room message, held until the answer.
ok(!!deskOf(f, 'web-team', 'backend')?.permission?.host_ask, 'the fixture: backend\'s prompt is its own Claude Code\'s (host_ask)');
r = await call('POST', '/api/floor/meeting/send', { id: st.meeting, text: 'held for the answer', to: ['backend'] });
ok(r.status === 200 && JSON.stringify(r.send?.results) === '[{"agent":"backend","ok":true,"held":"asking"}]', "a room message to a member that is asking is taken: held: 'asking'", JSON.stringify(r.send?.results ?? r));
let mt = await call('GET', `/api/floor/meeting/turns?id=${st.meeting}`);
ok(has(mt, ['id', 'channel', 'count', 'rows', 'sends', 'partials']) && mt.rows.every((t) => has(t, ['id', 'agent', 'persona', 'role', 'text', 'created_at'])), "the meeting's turns name each row's desk");
const hello = mt.sends?.find((x) => /Good morning/.test(x.text));
ok(hello && has(hello, ['id', 'text', 'to', 'results', 'from', 'at']) && hello.to.length === 3 && hello.results.every((y) => y.ok), 'a room message to everyone is one send, to three desks, each reached', JSON.stringify(hello));
ok(mt.rows.filter((t) => t.send === hello?.id).length === 3, "and its three desks' copies carry its send id", JSON.stringify(mt.rows.filter((t) => t.role === 'user').map((t) => [t.agent, t.send ?? null])));
ok(mt.rows.length > 0 && mt.rows.every((t) => byFits(t, 'web-team', t.agent)), "every row of the meeting's turns says who wrote it (by, contract v28)", JSON.stringify(mt.rows.find((t) => !byFits(t, 'web-team', t.agent)) ?? null));
ok(mt.rows.filter((t) => t.send === hello?.id).every((t) => t.by?.kind === 'person' && t.by.you === true && t.by.name === (f.owner ?? null)), "a room message's copies are a person's, the asker's own (you: true), named as the board names its owner", JSON.stringify(mt.rows.filter((t) => t.send === hello?.id).map((t) => t.by)));
ok(mt.rows.some((t) => t.role === 'assistant' && JSON.stringify(t.by) === '{"kind":"agent"}' && typeof t.agent === 'string'), "and an agent's reply there is its own agent's: the kind alone, beside the row's agent", JSON.stringify(mt.rows.filter((t) => t.role === 'assistant').map((t) => [t.agent, t.by])));
ok(room?.preview === null || byFits(room.preview, 'web-team', room.preview.agent), "the meeting's preview on /api/floor says who wrote it too", JSON.stringify(room?.preview ?? null));
ok(mt.rows.filter((t) => t.send === hello?.id).every((t) => t.by?.words === hello?.text), "each copy carries the words that were typed, in by.words", JSON.stringify(mt.rows.filter((t) => t.send === hello?.id).map((t) => t.by?.words ?? null)));
ok(mt.sends.length > 0 && mt.sends.every((x) => x.by?.kind === 'person' && Object.keys(x.by).join() === 'kind,name,you' && typeof x.by.you === 'boolean' && (x.by.name === null || typeof x.by.name === 'string')), "every send says who sent it: by {kind:'person', name, you}, with no words of its own (its text is them)", JSON.stringify(mt.sends.map((x) => x.by ?? null)));
ok(JSON.stringify(hello?.by) === JSON.stringify({ kind: 'person', name: hello?.from ?? f.owner ?? null, you: true }), "a send the asker made is theirs (you: true), by the name it kept or else the one the board has for its owner", JSON.stringify([hello?.from, hello?.by, f.owner ?? null]));
r = await call('POST', '/api/floor/meeting/send', { id: st.meeting, text: 'room check', to: ['designer'] });
ok(r.status === 200 && r.ok && r.send?.to?.length === 1 && r.send.results?.[0]?.agent === 'designer' && r.send.results[0].ok, 'a room message narrowed to one desk is taken, and says it reached it', JSON.stringify(r));
{
  const listed = (await call('GET', `/api/floor/meeting/turns?id=${st.meeting}`)).sends?.find((x) => x.id === r.send?.id);
  ok(r.send?.by?.kind === 'person' && r.send.by.you === true && JSON.stringify(r.send.by) === JSON.stringify(listed?.by), "the answer's send says who sent it, the asker's own (you: true), as sends[] then does", JSON.stringify([r.send?.by ?? null, listed?.by ?? null]));
}
const copy = await until(async () => (await call('GET', `/api/floor/meeting/turns?id=${st.meeting}&since=${mt.rows.at(-1)?.id ?? 0}`)).rows?.find((t) => t.agent === 'designer' && t.role === 'user' && t.send === r.send?.id));
ok(!!copy, "its copy on that desk carries the send's id, tailed with since=");
const echo = await until(async () => (await call('GET', `/api/floor/meeting/turns?id=${st.meeting}&since=${copy?.id ?? 0}`)).rows?.find((t) => t.agent === 'designer' && /ECHO:room check/.test(t.text)));
ok(!!echo, 'and the reply follows it in the meeting');
mt = await call('GET', `/api/floor/meeting/turns?id=${st.meeting}&limit=2`);
const back = await call('GET', `/api/floor/meeting/turns?id=${st.meeting}&limit=2&before=${mt.rows[0]?.id}`);
ok(mt.rows.length === 2 && back.rows.length > 0 && back.rows.every((t) => t.id < mt.rows[0].id), "before= pages back through the meeting's turns");
r = await call('POST', '/api/floor/meeting/send', { id: st.meeting, text: 'hi', to: ['ops'] });
ok(r.status === 400 && r.code === 'not_in_meeting', 'a room message to a desk not in it is 400 not_in_meeting', JSON.stringify(r));
r = await call('POST', '/api/floor/meeting/send', { id: st.meeting, text: '/model' });
ok(r.status === 400 && r.code === 'picker', 'a bare /model to a room is 400 picker');
r = await call('GET', '/api/floor/meeting/turns?id=9999');
ok(r.status === 404 && r.code === 'no_room', 'a meeting that is not there is 404 no_room');

console.log('\none agent in two meetings (seeded: backend-2, a second session of backend, in a second meeting)');
const copy2 = deskOf(f, 'web-team', st.second);
const orig = deskOf(f, 'web-team', 'backend');
ok(st.second === 'backend-2' && copy2 && JSON.stringify(copy2.twin) === JSON.stringify({ of: 'backend', n: 2, meeting: true }), 'the second session is a desk of its own, and twin says whose it is, its number, and that it is a meeting\'s', JSON.stringify(copy2?.twin));
ok(copy2 && ['persona', 'gender', 'shirt', 'hair', 'skin'].every((k) => copy2[k] === orig[k]), 'it carries its agent\'s name and look', JSON.stringify(copy2 && [copy2.persona, copy2.shirt, orig.shirt]));
ok(copy2?.meeting === st.meeting2 && orig?.meeting === st.meeting, 'each of the two names its own meeting');
const room2 = (f.meetings ?? []).find((m) => m.id === st.meeting2);
ok(JSON.stringify(room2?.members?.map((x) => [x.agent, x.of, x.n, x.starting])) === JSON.stringify([['backend-2', 'backend', 2, false]]), 'the second meeting lists it as a second session of backend, started', JSON.stringify(room2?.members));
ok(room.members.every((x) => has(x, ['of', 'n', 'starting']) && x.of === null && x.n === null && x.starting === false), 'an ordinary member carries of, n and starting too, as nobody\'s');
const mt2 = await call('GET', `/api/floor/meeting/turns?id=${st.meeting2}`);
ok(Array.isArray(mt2.notes) && mt2.notes.length === 0, "a meeting's turns carry notes, empty when the board has nothing to say");
ok(mt2.rows.some((t) => t.agent === 'backend-2' && t.role === 'user' && Number.isInteger(t.send)) && mt2.rows.some((t) => t.agent === 'backend-2' && /ECHO:A second meeting/.test(t.text)), 'a room message reaches the second session, and its reply is in the meeting', JSON.stringify(mt2.rows.map((t) => [t.agent, t.role])));
ok(!mt2.rows.some((t) => t.agent === 'backend'), "and nothing of the agent's first conversation is in the second meeting");
ok(mt2.rows.every((t) => byFits(t, 'web-team', t.agent)) && mt2.rows.some((t) => JSON.stringify(t.by) === '{"kind":"agent"}' && t.agent === 'backend-2'), "a second session's rows say who wrote them: its own lines are the kind alone, and the row's agent is its own id", JSON.stringify(mt2.rows.map((t) => [t.agent, t.by])));
const own2 = await call('GET', `/api/floor/turns?channel=web-team&agent=${st.second}&limit=5`);
ok(own2.rows?.length > 0, 'its own conversation is read like any desk\'s');

console.log('\nprompts');
const perm = deskOf(f, 'web-team', 'backend')?.permission;
ok(has(perm, ['request_id', 'tool', 'summary', 'message', 'via', 'at', 'more', 'options', 'choices']), 'a permission carries its listed fields');
ok(perm?.choices?.approve === 1 && perm?.choices?.deny === 3 && perm?.choices?.extras?.[0]?.n === 2, 'choices names Yes, No and the extra row', JSON.stringify(perm?.choices));
const form = deskOf(f, 'docs-team', 'writer')?.permission;
ok(form?.tool === 'AskUserQuestion' && form.questions?.length === 2 && form.questions.every((q) => has(q, ['question', 'tab_title', 'kind', 'options'])), 'a form carries questions with their fields');
ok(form?.questions?.[0]?.options?.some((o) => o.other === true), 'each question has its free-text row (other:true)');
const otherN = form.questions[1].options.find((o) => o.other).n;
r = await call('POST', '/api/floor/answer', { channel: 'docs-team', agent: 'writer', request_id: form.request_id, answers: [{ choose: [2] }, {}] });
ok(r.status === 400 && r.code === 'unanswered' && r.question === 1, 'a form short an answer is 400 unanswered naming the question', JSON.stringify(r));
r = await call('POST', '/api/floor/answer', { channel: 'docs-team', agent: 'writer', request_id: form.request_id, answers: [{ choose: [2] }, { choose: [otherN], text: 'Sunday' }] });
ok(r.status === 200 && r.ok, 'a whole form with typed words on the other row is taken', JSON.stringify(r));
r = await call('POST', '/api/floor/permission', { channel: 'web-team', agent: 'backend', request_id: 'nope', decision: 'allow' });
ok(r.status === 409 && r.code === 'stale_request', 'an answer to a closed prompt is 409 stale_request');
r = await call('POST', '/api/floor/permission', { channel: 'web-team', agent: 'backend', request_id: perm.request_id, decision: 'deny', reason: 'not now' });
ok(r.status === 200 && r.ok, 'a deny with a reason is taken');
const denied = await until(async () => (await call('GET', '/api/floor/turns?channel=web-team&agent=backend&limit=5')).rows?.find((t) => /DENIED:not now/.test(t.text)));
ok(!!denied, 'and the reason reaches the agent');

console.log('\nconversation');
const page = await call('GET', '/api/floor/turns?channel=web-team&agent=backend&limit=2');
ok(page.rows?.length === 2 && has(page, ['rows', 'count', 'since', 'before', 'partial']), 'turns answer with rows, count, since, before, partial');
ok(page.rows.every((t) => has(t, ['id', 'session_id', 'role', 'text', 'tool_name', 'via', 'created_at'])), 'each turn carries its listed fields');
{
  const all = (await call('GET', '/api/floor/turns?channel=web-team&agent=backend&limit=50')).rows ?? [];
  ok(all.length > 0 && all.every((t) => byFits(t, 'web-team', 'backend')), 'each turn says who wrote it (by, contract v28)', JSON.stringify(all.find((t) => !byFits(t, 'web-team', 'backend')) ?? null));
  ok(all.some((t) => t.role === 'user' && !t.nudge && t.by?.kind === 'person' && t.by.you === true) && all.some((t) => t.role === 'assistant' && JSON.stringify(t.by) === '{"kind":"agent"}'),
    "a message the asker sent is a person's with you: true, and the agent's reply is its own agent's, the kind alone", JSON.stringify(all.map((t) => [t.role, t.by])));
}
ok(page.rows[0].id < page.rows[1].id, 'rows are oldest first');
const older = await call('GET', `/api/floor/turns?channel=web-team&agent=backend&limit=2&before=${page.rows[0].id}`);
ok(older.before === page.rows[0].id && older.rows.length > 0 && older.rows.every((t) => t.id < page.rows[0].id), 'before=<oldest id> pages back');
const tail = await call('GET', `/api/floor/turns?channel=web-team&agent=backend&since=${page.rows[1].id}`);
ok(Array.isArray(tail.rows) && tail.rows.every((t) => t.id > page.rows[1].id), 'since=<newest id> tails');

console.log('\nstream');
const ac = new AbortController();
const events = [];
const desks = encodeURIComponent(JSON.stringify([['docs-team', 'ops']]));
const streaming = fetch(`${H}/api/floor/stream?desks=${desks}`, { signal: ac.signal }).then(async (res) => {
  ok(String(res.headers.get('content-type')).startsWith('text/event-stream'), 'the stream is server-sent events');
  const reader = res.body.getReader(); const dec = new TextDecoder(); let buf = '';
  for (;;) { const { value, done } = await reader.read(); if (done) break; buf += dec.decode(value); let i; while ((i = buf.indexOf('\n\n')) >= 0) { const chunk = buf.slice(0, i); buf = buf.slice(i + 2); const d = chunk.split('\n').find((l) => l.startsWith('data: ')); if (d) events.push(JSON.parse(d.slice(6))); } }
}).catch(() => {});
await sleep(500);
r = await call('POST', '/api/floor/chat', { channel: 'docs-team', agent: 'ops', text: 'contract check' });
ok(r.status === 200 && r.ok, 'chat is taken');
const turnEv = await until(async () => events.find((e) => e.type === 'turn' && /ECHO:contract check/.test(e.turn?.text ?? '')), 10000);
ok(!!turnEv && turnEv.channel === 'docs-team' && turnEv.agent === 'ops', 'the reply arrives on the stream as a turn naming its desk');
ok(JSON.stringify(turnEv?.turn?.by) === JSON.stringify({ kind: 'agent' }), "and saying who wrote it: by {kind:'agent'}, the event's own agent (contract v28)", JSON.stringify(turnEv?.turn?.by ?? null));
{
  const sentEv = events.find((e) => e.type === 'turn' && e.turn?.role === 'user' && e.turn.text === 'contract check');
  ok(sentEv?.turn?.by?.kind === 'person' && sentEv.turn.by.you === true, "the message itself arrives as a person's, the asker's own (you: true)", JSON.stringify(sentEv?.turn?.by ?? null));
  ok(sentEv?.turn?.by?.words === 'contract check', "with the words that were typed in by.words", JSON.stringify(sentEv?.turn?.by ?? null));
}
ok(events.some((e) => e.type === 'state' && e.state === 'working') && events.some((e) => e.type === 'state' && e.state === 'idle'), 'state events say working, then idle');
ac.abort(); await streaming;

console.log('\nact');
r = await call('POST', '/api/floor/chat', { channel: 'web-team', agent: 'frontend', text: 'while you work' });
const queued = await until(async () => deskOf(await floor(), 'web-team', 'frontend')?.delivery);
ok(queued?.state === 'queued' && queued.held === false, 'a message to a working desk reads delivery queued', JSON.stringify(queued));
r = await call('POST', '/api/floor/interrupt', { channel: 'web-team', agent: 'frontend' });
ok(r.status === 200 && r.ok, 'stop is taken on a working desk');
r = await until(async () => { const x = await call('POST', '/api/floor/interrupt', { channel: 'docs-team', agent: 'ops' }); return x.status === 409 ? x : null; }, 5000);
ok(r?.code === 'not_working', 'stop on an idle desk is 409 not_working');
r = await call('POST', '/api/floor/open', { channel: 'docs-team', agent: 'ops' });
ok(r.status === 200 && r.ok, 'open is taken');
r = await call('POST', '/api/floor/claude', { channel: 'docs-team', agent: 'ops' });
ok(r.status === 409 && r.code === 'relay_local_only', 'a screen-only route is 409 relay_local_only');
r = await call('POST', '/api/floor/chat', { channel: 'web-team', agent: 'ghost', text: 'x' });
ok(r.status === 409 && r.code === 'not_hosted', 'a message to no desk is 409 not_hosted');

console.log('\nmeetings: make, change, end');
r = await call('POST', '/api/floor/meeting', { channel: 'web-team', agents: ['designer'], hold: true });
ok(r.status === 409 && r.code === 'in_meeting' && r.agents?.includes('designer'), 'a desk already in a meeting is 409 in_meeting to a caller with no room window', JSON.stringify(r));
r = await call('POST', '/api/floor/meeting/participants', { id: st.meeting, remove: ['designer'] });
ok(r.status === 200 && r.ok, 'a desk is taken out of a meeting');
ok(deskOf(await floor(), 'web-team', 'designer')?.meeting === null, 'and then names no meeting');
r = await call('POST', '/api/floor/meeting', { channel: 'web-team', agents: ['designer'], hold: true });
const made = r.room?.id;
ok(r.status === 200 && r.ok && Number.isInteger(made), 'a meeting is made from a floor and its desks', JSON.stringify(r));
ok((await floor()).meetings.find((m) => m.id === made)?.standing === true, 'and is listed standing');
r = await call('POST', '/api/floor/meeting/end', { id: made, window: 'a-desktop-window' });
ok(r.status === 200 && r.ended === false && (await floor()).meetings.some((m) => m.id === made), 'a desktop window closing on it does not end it');
r = await call('POST', '/api/floor/meeting/participants', { id: made, add: ['ops'] });
ok(r.status === 400 && r.code === 'not_on_floor' && JSON.stringify(r.agents) === '["ops"]', "a desk from another floor is 400 not_on_floor, naming it in agents (board.mobile.errors)", JSON.stringify(r));
r = await call('POST', '/api/floor/meeting/end', { id: made, final: true });
ok(r.status === 200 && r.ok && r.ended === true, 'End meeting is taken');
const after = await floor();
ok(!after.meetings.some((m) => m.id === made) && deskOf(after, 'web-team', 'designer')?.meeting === null, 'an ended meeting leaves the list, and its desks name none');
r = await call('POST', '/api/floor/meeting/send', { id: made, text: 'hi' });
ok(r.status === 409 && r.code === 'meeting_ended', 'a message to an ended meeting is 409 meeting_ended');

// board.mobile.meetings, "a meeting's lead" (0.17.14). The seeded room
// holds frontend and backend now (designer was taken out above).
console.log("\nmeetings: a lead");
ok(health.capabilities?.includes('meeting_lead') && f.capabilities?.includes('meeting_lead'), "/health and /api/floor list 'meeting_lead'", JSON.stringify(health.capabilities));
// The member's notice is on the live stream (where a phone leaves it out
// by its tool_name) and on no route a person reads its conversation from
// (board.mobile v26, #14333): watched from before the lead is set.
const leadAc = new AbortController();
const leadEvents = [];
const leadStream = fetch(`${H}/api/floor/stream?desks=${encodeURIComponent(JSON.stringify([['web-team', 'frontend']]))}`, { signal: leadAc.signal }).then(async (res) => {
  const reader = res.body.getReader(); const dec = new TextDecoder(); let buf = '';
  for (;;) { const { value, done } = await reader.read(); if (done) break; buf += dec.decode(value); let i; while ((i = buf.indexOf('\n\n')) >= 0) { const chunk = buf.slice(0, i); buf = buf.slice(i + 2); const d = chunk.split('\n').find((l) => l.startsWith('data: ')); if (d) leadEvents.push(JSON.parse(d.slice(6))); } }
}).catch(() => {});
await sleep(500);
let lroom = (await floor()).meetings.find((m) => m.id === st.meeting);
ok(lroom && Object.hasOwn(lroom, 'lead') && lroom.lead === null, 'a meeting carries lead, null with none', JSON.stringify(lroom?.lead));
r = await call('POST', '/api/floor/meeting/lead', { id: st.meeting, agent: 'backend' });
ok(r.status === 200 && r.ok === true && r.id === st.meeting && r.lead?.agent === 'backend' && typeof r.lead?.persona === 'string' && Number.isInteger(r.rev), 'a present member is made the lead: 200 {ok, id, lead: {agent, persona}, rev}', JSON.stringify(r));
lroom = (await floor()).meetings.find((m) => m.id === st.meeting);
ok(lroom?.lead?.agent === 'backend' && typeof lroom.lead.persona === 'string', 'and /api/floor reads it on the meeting', JSON.stringify(lroom?.lead));
let lnotes = (await call('GET', `/api/floor/meeting/turns?id=${st.meeting}`)).notes ?? [];
ok(lnotes.some((n) => n.code === 'lead_set' && n.agent === 'backend' && typeof n.text === 'string'), "the room's notes say it (lead_set)", JSON.stringify(lnotes.map((n) => n.code)));
// Since 0.20.7 (OR-222) a member's notice takes no turn of its own: it
// rides in front of the member's next message, so one is sent.
await call('POST', '/api/floor/chat', { channel: 'web-team', agent: 'frontend', text: 'A word to the member, after the lead was set.' });
const told = await until(async () => leadEvents.find((e) => e.type === 'turn' && e.turn?.role === 'context' && e.turn?.tool_name === 'meeting-lead')?.turn, 20000);
leadAc.abort(); await leadStream;
ok(!!told && told.system?.label === 'meeting lead', "the member is told, as a context turn tool_name 'meeting-lead' (system.label 'meeting lead') on the stream, for a phone to leave out", JSON.stringify(told ? { tool_name: told.tool_name, system: told.system } : null));
ok(!((await call('GET', `/api/floor/meeting/turns?id=${st.meeting}`)).rows ?? []).some((t) => ['meeting-lead', 'meeting-room'].includes(t.tool_name)) && !((await call('GET', '/api/floor/turns?channel=web-team&agent=frontend&limit=200')).rows ?? []).some((t) => ['meeting-lead', 'meeting-room'].includes(t.tool_name)), 'and neither /api/floor/meeting/turns nor /api/floor/turns serves it (v26)');
r = await call('POST', '/api/floor/meeting/lead', { id: st.meeting, agent: 'frontend' });
ok(r.status === 200 && r.lead?.agent === 'frontend', 'the lead is changed by naming another member', JSON.stringify(r));
r = await call('POST', '/api/floor/meeting/lead', { id: st.meeting, agent: 'designer' });
ok(r.status === 400 && r.code === 'not_in_meeting' && JSON.stringify(r.agents) === '["designer"]', 'an agent not in the meeting is 400 not_in_meeting, naming it in agents', JSON.stringify(r));
r = await call('POST', '/api/floor/meeting/lead', { id: st.meeting, agent: 7 });
ok(r.status === 400 && r.code === 'bad_agent', 'an agent that is not a name is 400 bad_agent', JSON.stringify(r));
r = await call('POST', '/api/floor/meeting/lead', { id: st.meeting, agent: null });
ok(r.status === 200 && r.ok === true && r.lead === null, 'agent: null leaves the meeting with no lead', JSON.stringify(r));
lroom = (await floor()).meetings.find((m) => m.id === st.meeting);
lnotes = (await call('GET', `/api/floor/meeting/turns?id=${st.meeting}`)).notes ?? [];
ok(lroom?.lead === null && lnotes.some((n) => n.code === 'lead_off'), "and it reads null, with a lead_off note", JSON.stringify([lroom?.lead, lnotes.map((n) => n.code)]));
r = await call('POST', '/api/floor/meeting/lead', { id: made, agent: 'designer' });
ok(r.status === 409 && r.code === 'meeting_ended', 'a lead for an ended meeting is 409 meeting_ended', JSON.stringify(r));

console.log('\na second meeting, made from the phone');
r = await call('POST', '/api/floor/meeting', { channel: 'web-team', agents: ['frontend'], hold: true });
ok(r.status === 409 && r.code === 'in_meeting', 'without second, a desk already in a meeting is still 409 in_meeting');
r = await call('POST', '/api/floor/meeting', { channel: 'web-team', agents: ['frontend', 'designer'], hold: true, second: true });
const third = r.room?.id;
ok(r.status === 200 && JSON.stringify(r.second) === JSON.stringify([{ agent: 'frontend-2', of: 'frontend' }]), 'with second: true it is made, and the answer says which members are second sessions and whose', JSON.stringify(r.second ?? r));
ok(JSON.stringify(r.room?.participants?.map((p) => [p.agent, p.base ?? null])) === JSON.stringify([['frontend-2', 'frontend'], ['designer', null]]), 'the second session joins in the named desk\'s place; a desk in no meeting joins as itself');
// Said to the room at once, before its computer has it (task 387).
const early = await call('POST', '/api/floor/meeting/send', { id: third, text: 'said while it started' });
const eRes = early.send?.results?.find((x) => x.agent === 'frontend-2');
ok(early.status === 200 && eRes?.ok === true, 'a room message sent while it is starting is taken for it, not refused', JSON.stringify(early.send?.results ?? early));
const started = await until(async () => (await floor()).meetings.find((m) => m.id === third)?.members?.find((x) => x.agent === 'frontend-2')?.starting === false, 20000);
ok(!!started, 'it reads starting until its computer has started it');
const lateCopy = await until(async () => (await call('GET', `/api/floor/meeting/turns?id=${third}`)).rows?.find((t) => t.agent === 'frontend-2' && t.role === 'user' && t.send === early.send?.id), 20000);
ok(!!lateCopy, 'and reaches it once it has started, as a copy of that same message, with nothing sent again');
ok(!!await until(async () => (await call('GET', `/api/floor/meeting/turns?id=${third}`)).rows?.find((t) => t.agent === 'frontend-2' && /ECHO:said while it started/.test(t.text))), 'which it answers');
r = await call('POST', '/api/floor/meeting/send', { id: third, text: 'second room check', to: ['frontend-2'] });
ok(r.status === 200 && r.send?.results?.[0]?.ok === true, 'and then takes a room message', JSON.stringify(r.send?.results ?? r));
ok(!!await until(async () => (await call('GET', `/api/floor/meeting/turns?id=${third}`)).rows?.find((t) => t.agent === 'frontend-2' && /ECHO:second room check/.test(t.text))), 'and answers in that meeting');
r = await call('POST', '/api/floor/meeting/end', { id: third, final: true });
ok(r.status === 200 && r.ended === true, 'End meeting is taken');
// The board leaves a new session alone for its first 30 s, then closes it.
const left = await until(async () => !deskOf(await floor(), 'web-team', 'frontend-2')?.hosted?.live, 60000);
ok(!!left, 'the meeting ended, its second session closes and leaves the team (within a minute)');
ok(deskOf(await floor(), 'web-team', 'frontend')?.hosted?.live === true, "and the agent's own desk is as it was");

// 0.19.2: reopened, its second session is started again for it.
r = await call('POST', '/api/floor/meeting/resume', { id: third });
const again = r.results?.find((x) => x.agent === 'frontend-2' || x.base === 'frontend');
ok(r.status === 200 && again?.ok === true && again.state === 'second', "reopened, the second session is answered state: 'second'", JSON.stringify(r));
ok(!!await until(async () => { const m = (await floor()).meetings.find((x) => x.id === third); return m && m.members?.some((x) => x.of === 'frontend' && x.starting === false); }, 30000), 'and it is started again, in the meeting', JSON.stringify((await floor()).meetings.find((x) => x.id === third)?.members));
r = await call('POST', '/api/floor/meeting/send', { id: third, text: 'reopened second room' });
ok(!!await until(async () => (await call('GET', `/api/floor/meeting/turns?id=${third}`)).rows?.find((t) => t.agent !== 'designer' && /ECHO:reopened second room/.test(t.text)), 20000), 'and it answers there', JSON.stringify(r.send?.results ?? r));
await call('POST', '/api/floor/meeting/end', { id: third, final: true });

console.log('\nadd and remove');
const fo = await call('GET', '/api/floor/folders');
const host = fo.hosts?.[0];
ok(has(host, ['host_id', 'name', 'live', 'roots', 'folders']) && host.folders.every((x) => has(x, ['path', 'name', 'bound', 'other_board'])), 'folders lists the host with its roots and folders');
const parent = `${host.roots[0]}/clients`;
await call('POST', '/api/floor/browse', { host_id: host.host_id, path: parent });
const listing = await until(async () => { const x = await call('GET', `/api/floor/browse?host_id=${host.host_id}&path=${encodeURIComponent(parent)}`); return x.at ? x : null; }, 8000);
ok(listing && has(listing, ['path', 'parent', 'self', 'entries']) && listing.entries.some((e) => e.name === 'acme-portal'), 'browse lists one level, its entries named');
const path = listing.entries.find((e) => e.name === 'acme-portal').path;
r = await call('POST', '/api/floor/desk', { host_id: host.host_id, path, channel: 'client-team', agent: 'portal', persona: 'Polly' });
ok(r.status === 200 && r.mode === 'take', 'a take of a listed folder is accepted', JSON.stringify(r));
const seated = await until(async () => { const t = (await call('GET', `/api/floor/take?host_id=${host.host_id}&channel=client-team&agent=portal`)).take; return t && t.state !== 'asked' ? t : null; }, 30000);
ok(seated?.state === 'seated', 'and take reads seated', JSON.stringify(seated));
const spare = host.folders.find((x) => x.name === 'mobile-app');
r = await call('POST', '/api/floor/desk', { host_id: host.host_id, path: spare?.path, channel: 'docs-team', agent: 'ops' });
ok(r.status === 409 && r.code === 'desk_taken' && /infra$/.test(r.path ?? '') && r.host === host.name, 'a name that already works in another folder is 409 desk_taken, with that folder and computer as fields (board.mobile.errors)', JSON.stringify(r));
r = await call('POST', '/api/floor/desk', { host_id: host.host_id, path: '/etc', channel: 'x', agent: 'y' });
ok(r.status === 409 && r.code === 'unknown_folder', 'a folder the host never showed is 409 unknown_folder');
r = await call('POST', '/api/floor/desk', { host_id: host.host_id, path, channel: 'client team', agent: 'P!' });
ok(r.status === 400 && r.code === 'bad_name', 'a bad name is 400 bad_name');
// A real conversation id, not the host's placeholder (`host:…`) that a desk
// carries until its process names one: compared against a placeholder, the
// row below passed with the re-take fix taken out (its first mutant run).
const realId = (d) => { const s = d?.hosted?.session_id; return s && !String(s).startsWith('host:') ? s : null; };
const firstSid = await until(async () => realId(deskOf(await floor(), 'client-team', 'portal')));
ok(!!firstSid, 'the fixture: the take named a real conversation', String(firstSid));
r = await call('POST', '/api/floor/desk/leave', { channel: 'client-team', agent: 'portal' });
ok(r.status === 200 && r.ok, 'leave is taken');
const gone = await until(async () => { const d = deskOf(await floor(), 'client-team', 'portal'); return d && !d.live && !d.hosted?.live ? d : null; });
ok(!!gone, 'and the desk then reads not drawn (!live && !hosted.live)');
await call('POST', '/api/floor/browse', { host_id: host.host_id, path: parent });
await until(async () => (await call('GET', `/api/floor/browse?host_id=${host.host_id}&path=${encodeURIComponent(parent)}`)).at, 8000);
r = await call('POST', '/api/floor/desk', { host_id: host.host_id, path, channel: 'client-team', agent: 'portal' });
await until(async () => (await call('GET', `/api/floor/take?host_id=${host.host_id}&channel=client-team&agent=portal`)).take?.state === 'seated', 30000);
const secondSid = await until(async () => { const d = deskOf(await floor(), 'client-team', 'portal'); const id = d?.hosted?.live ? realId(d) : null; return id && id !== firstSid ? id : null; });
ok(!!secondSid, 'taken again after a leave nobody spoke before, it is on a new conversation (the 0.17.0 re-take fix)', `${firstSid} → ${secondSid}`);
await call('POST', '/api/floor/desk/leave', { channel: 'client-team', agent: 'portal' });

// Nudges (board.mobile, "nudges", task 416): who needs one is the board's to
// say, and one route nudges an agent, a team's due agents, or a meeting's.
console.log('\nnudges');
{
  let g = await floor();
  const ch = (c) => g.channels.find((x) => x.channel === c);
  ok(g.capabilities.includes('nudges'), "the board names the 'nudges' capability", JSON.stringify(g.capabilities));
  ok(g.channels.flatMap((c) => c.desks).every((d) => has(d.nudge, ['ok', 'waiting', 'due', 'nudged_at'])) && g.channels.every((c) => Number.isInteger(c.nudges)) && g.meetings.every((m) => Array.isArray(m.nudges)),
    'every desk.nudge carries waiting, due and nudged_at; every floor a count; every meeting a list');
  ok(g.channels.every((c) => c.nudges === 0) && g.meetings.every((m) => m.nudges.length === 0), 'nobody is due before anyone has mail');
  // The rows above have moved the seed about, so who is where is read here:
  // an agent in the standing meeting the board would nudge, and one asking.
  const member = g.meetings.find((m) => m.id === st.meeting)?.agents.find((a) => deskOf(g, 'web-team', a)?.nudge.ok);
  ok(!!member, 'the fixture: an agent in the standing meeting that the board would nudge', JSON.stringify(g.meetings.find((m) => m.id === st.meeting)?.agents));
  await call('POST', '/api/floor/chat', { channel: 'docs-team', agent: 'writer', text: 'ASK' });
  const asker = await until(async () => (deskOf(await floor(), 'docs-team', 'writer')?.nudge?.code === 'asking' ? 'writer' : null));
  ok(!!asker, 'the fixture: an agent that is asking');
  r = await call('POST', '/api/floor/nudge', { channel: 'docs-team' });
  ok(r.status === 200 && r.ok && r.none === true && r.nudged.length === 0, 'nudge all where nobody is due sends nothing and says none', JSON.stringify(r));
  await mail(st, 'docs-team', 'ops');
  await mail(st, 'web-team', member);
  await mail(st, 'docs-team', 'writer');
  g = await floor();
  const ops = deskOf(g, 'docs-team', 'ops');
  ok(ops.nudge.waiting === 1 && ops.nudge.due === true && ops.nudge.nudged_at === null && ch('docs-team').nudges === 1, 'an agent with an unread message is due, and its floor counts it', JSON.stringify(ops.nudge));
  const room = g.meetings.find((m) => m.id === st.meeting);
  ok(JSON.stringify(room.nudges) === JSON.stringify([member]) && ch('web-team').nudges === 0, 'a due agent in a meeting is named on the meeting and not counted on its floor', JSON.stringify([room.nudges, ch('web-team').nudges]));
  const wr = deskOf(g, 'docs-team', 'writer').nudge;
  ok(wr.waiting === 1 && wr.due === false && wr.ok === false && wr.code === 'asking', 'an agent that is asking has its mail waiting and is not due', JSON.stringify(wr));
  r = await call('POST', '/api/floor/nudge', { channel: 'docs-team' });
  ok(r.status === 200 && r.ok && JSON.stringify(r.nudged) === '["ops"]' && r.results[0].ok && typeof r.results[0].started === 'boolean', 'nudge all on a floor nudges its due agents, answered per agent with started', JSON.stringify(r));
  const word = await until(async () => ((await call('GET', '/api/floor/turns?channel=docs-team&agent=ops&limit=6')).rows ?? []).find((t) => t.role === 'user' && t.text === 'nudge'));
  ok(word?.nudge === 'operator', "the nudge arrives in the agent's conversation as a user turn marked nudge: 'operator'", JSON.stringify(word));
  ok(word?.by?.kind === 'person' && word.by.you === true, "and by a person, the asker (by, contract v28): a bell somebody pressed is theirs", JSON.stringify(word?.by ?? null));
  ok(((await call('GET', '/api/floor/turns?channel=docs-team&agent=ops&limit=20')).rows ?? []).filter((t) => t.text !== 'nudge').every((t) => t.nudge === undefined), 'and no other turn carries the mark');
  g = await floor();
  ok(deskOf(g, 'docs-team', 'ops').nudge.due === false && typeof deskOf(g, 'docs-team', 'ops').nudge.nudged_at === 'string' && deskOf(g, 'docs-team', 'ops').nudge.waiting === 1 && ch('docs-team').nudges === 0,
    'just nudged, it still has its mail and is not due again: nudged_at says when', JSON.stringify(deskOf(g, 'docs-team', 'ops').nudge));
  r = await call('POST', '/api/floor/nudge', { channel: 'docs-team' });
  ok(r.none === true, 'so a second tap sends nothing');
  r = await call('POST', '/api/floor/nudge', { id: st.meeting });
  ok(r.status === 200 && JSON.stringify(r.nudged) === JSON.stringify([member]) && Number.isInteger(r.send), 'nudge all in a meeting nudges its due agents, as a room message', JSON.stringify(r));
  r = await call('POST', '/api/floor/nudge', { channel: 'docs-team', agent: 'ops' });
  ok(r.status === 200 && JSON.stringify(r.nudged) === '["ops"]', 'the one-agent nudge sends, due or not');
  r = await call('POST', '/api/floor/nudge', { channel: 'docs-team', agent: 'writer' });
  ok(r.status === 409 && r.code === 'asking', 'an agent that is asking takes no nudge: 409 asking', JSON.stringify(r));
  r = await call('POST', '/api/floor/nudge', { channel: 'no-such-team' });
  ok(r.status === 404 && r.code === 'no_floor', 'a floor the board does not have is 404 no_floor');
  await mcpCall(st, 'docs-team', 'ops', 'poll_messages', {});
  const read = deskOf(await floor(), 'docs-team', 'ops').nudge;
  ok(read.waiting === 0 && read.due === false && read.nudged_at === null, 'once the agent has read its mail, nothing is waiting', JSON.stringify(read));
  await mcpCall(st, 'web-team', member, 'poll_messages', {});
  await mcpCall(st, 'docs-team', 'writer', 'poll_messages', {});
}

// The composer's tools for a phone (board.mobile: attachments, model and
// effort, sessions, saved prompts; costmo's second list, 2026-12-01).
console.log('\nattachments, model and effort, sessions, saved prompts');
{
  const up = async (name, body) => { const x = await fetch(`${H}/api/floor/upload?name=${encodeURIComponent(name)}&type=text/plain`, { method: 'POST', headers: { 'content-type': 'text/plain' }, body }); return { status: x.status, ...(await x.json()) }; };
  let g = await floor();
  ok(['attachments', 'models'].every((c) => g.capabilities.includes(c)) && g.models.every((m) => has(m, ['value', 'label'])) && g.efforts.includes('high') && g.hosts.every((h) => typeof h.uploads === 'boolean' || h.uploads == null),
    'the floor names the capabilities, the models and the effort levels', JSON.stringify([g.models, g.efforts]));
  const f1 = await up('phone note.txt', 'hello from a phone\n');
  ok(f1.status === 200 && f1.ok && has(f1, ['id', 'name', 'type', 'size']) && f1.size === 19, 'an upload through the hop answers its id, name, type and size', JSON.stringify(f1));
  r = await call('POST', '/api/floor/chat', { channel: 'docs-team', agent: 'ops', text: 'see the note', files: [f1.id] });
  ok(r.status === 200 && r.files === 1, 'a message names the staged file', JSON.stringify(r));
  const sent = await until(async () => ((await call('GET', '/api/floor/turns?channel=docs-team&agent=ops&limit=6')).rows ?? []).find((t) => t.role === 'user' && t.words === 'see the note'));
  ok(sent?.attached?.length === 1 && sent.attached[0].name === 'phone note.txt' && typeof sent.attached[0].path === 'string', 'and arrives as a user turn with words and attached [{name, path}]', JSON.stringify(sent));
  r = await call('POST', '/api/floor/chat', { channel: 'docs-team', agent: 'ops', text: '/model sonnet', files: [f1.id] });
  ok(r.status === 400 && r.code === 'command_files', 'a command cannot carry files: 400 command_files');
  r = await call('POST', '/api/floor/chat', { channel: 'docs-team', agent: 'ops', text: 'x', files: ['nope'] });
  ok(r.status === 400 || r.status === 410, 'an id the board does not hold is refused', JSON.stringify(r));
  const member = g.meetings.find((m) => m.id === st.meeting)?.agents.find((a) => deskOf(g, 'web-team', a)?.nudge.ok);
  const f2 = await up('room.txt', 'for the room\n');
  r = await call('POST', '/api/floor/meeting/send', { id: st.meeting, text: 'for the room', to: [member], files: [f2.id] });
  ok(r.status === 200 && r.send?.results?.[0]?.ok, 'a room message carries files too', JSON.stringify(r));
  const copy = await until(async () => ((await call('GET', `/api/floor/meeting/turns?id=${st.meeting}&limit=30`)).rows ?? []).find((t) => t.role === 'user' && t.words === 'for the room' && t.send === r.send.id));
  ok(copy?.attached?.[0]?.name === 'room.txt', 'and its copy is folded under the message, with its file', JSON.stringify(copy));
  r = await call('POST', '/api/floor/upload/discard', { ids: [f1.id, f2.id] });
  ok(r.status === 200 && r.ok, 'files taken out before a send are discarded by id');

  // Send keys (board.mobile, "send keys", capability send_keys; 0.19.6).
  ok(health.capabilities?.includes('send_keys') && g.capabilities.includes('send_keys'), "/health and /api/floor list 'send_keys'", JSON.stringify(health.capabilities));
  const key = `check-${Date.now()}`;
  const k1 = await call('POST', '/api/floor/chat', { channel: 'docs-team', agent: 'ops', text: 'keyed once', key });
  const k2 = await call('POST', '/api/floor/chat', { channel: 'docs-team', agent: 'ops', text: 'keyed once', key });
  ok(k1.status === 200 && k1.ok && !('repeat' in k1) && k2.status === 200 && k2.repeat === true && k2.host === k1.host, 'a message sent again with its key is answered as the first was, with repeat: true', JSON.stringify([k1, k2]));
  await until(async () => ((await call('GET', '/api/floor/turns?channel=docs-team&agent=ops&limit=12')).rows ?? []).find((t) => /ECHO:keyed once/.test(t.text)));
  await sleep(1500);
  const kt = ((await call('GET', '/api/floor/turns?channel=docs-team&agent=ops&limit=20')).rows ?? []).filter((t) => t.role === 'user' && (t.words ?? t.text) === 'keyed once');
  ok(kt.length === 1, 'and the agent is given it once', JSON.stringify(kt.map((t) => t.id)));
  r = await call('POST', '/api/floor/chat', { channel: 'docs-team', agent: 'ops', text: 'bad key', key: 7 });
  ok(r.status === 400 && r.code === 'bad_key', 'a key that is not a string of 1 to 80 characters is 400 bad_key', JSON.stringify(r));
  const kr1 = await call('POST', '/api/floor/meeting/send', { id: st.meeting, text: 'keyed to the room', to: [member], key });
  const kr2 = await call('POST', '/api/floor/meeting/send', { id: st.meeting, text: 'keyed to the room', to: [member], key });
  ok(kr1.status === 200 && kr1.ok && kr2.repeat === true && kr2.send?.id === kr1.send?.id, 'a room message sent again with its key is the first send, same id', JSON.stringify([kr1.send?.id, kr2.send?.id, kr2.repeat]));

  r = await call('POST', '/api/floor/chat', { channel: 'docs-team', agent: 'ops', text: '/effort high' });
  ok(r.status === 200 && r.ok, 'an effort change is a chat of /effort <level>');
  const eff = await until(async () => { const d = deskOf(await floor(), 'docs-team', 'ops'); return d?.session?.effort === 'high' ? d : null; });
  ok(!!eff && has(eff.session, ['model', 'effort', 'model_requested', 'effort_requested']), 'and the desk then reads the effort, with what is asked for beside what is confirmed', JSON.stringify(eff?.session));
  r = await call('POST', '/api/floor/chat', { channel: 'docs-team', agent: 'ops', text: '/effort bogus' });
  ok(r.status === 400 && r.code === 'bad_effort', 'a level that is not one is 400 bad_effort');
  r = await call('POST', '/api/floor/chat', { channel: 'docs-team', agent: 'ops', text: '/model' });
  ok(r.status === 400, 'a bare /model is refused', JSON.stringify(r));

  r = await call('POST', '/api/floor/sessions', { channel: 'docs-team', agent: 'ops' });
  ok(r.status === 200 && r.ok, 'the session list is asked of the computer');
  const list = await until(async () => { const x = await call('GET', '/api/floor/sessions?channel=docs-team&agent=ops'); return x.at && x.rows?.length ? x : null; });
  ok(!!list && list.rows.every((x) => has(x, ['id', 'title', 'last_at', 'spoken', 'live', 'known'])) && list.rows.some((x) => x.id === list.current), 'and read back: rows with id, title, last_at, spoken, live, known, and which is current', JSON.stringify(list?.rows?.[0]));
  await until(async () => !deskOf(await floor(), 'docs-team', 'ops')?.working);
  r = await call('POST', '/api/floor/reopen', { channel: 'docs-team', agent: 'ops', session_id: null });
  ok(r.status === 200 && r.ok && r.session_id === null, 'a new session is a reopen with session_id null', JSON.stringify(r));
  const fresh = await until(async () => { const d = deskOf(await floor(), 'docs-team', 'ops'); const id = d?.hosted?.session_id; return id && id !== list.current && !String(id).startsWith('host:') ? id : null; });
  ok(!!fresh, 'and the desk is then on a new conversation');
  r = await call('POST', '/api/floor/reopen', { channel: 'docs-team', agent: 'ops', session_id: list.current });
  ok(r.status === 200 && r.ok, 'an earlier session is reopened by its id');
  ok(!!(await until(async () => (deskOf(await floor(), 'docs-team', 'ops')?.hosted?.session_id === list.current ? true : null), 5000)) || await moveTo('docs-team', 'ops', list.current), 'and the desk is back on it');
  r = await call('POST', '/api/floor/reopen', { channel: 'docs-team', agent: 'ops', session_id: 'not an id' });
  ok(r.status === 400 && r.code === 'bad_session', 'what is not a session id is 400 bad_session');

  r = await call('POST', '/api/admin/prompt/create', { title: 'Status', content: 'Where are you on your current task?' });
  ok(r.status === 200 && r.ok && Number.isInteger(r.id), 'a saved prompt is created', JSON.stringify(r));
  const pid = r.id;
  r = await call('GET', '/api/prompts');
  ok(r.prompts?.some((p) => p.id === pid && has(p, ['id', 'title', 'content', 'updated_at'])), 'and listed with id, title, content, updated_at');
  r = await call('POST', '/api/admin/prompt/create', { title: 'status', content: 'again' });
  ok(r.status === 400, 'a second prompt of the same title, whatever its case, is refused', JSON.stringify(r));
  r = await call('POST', '/api/admin/prompt/update', { id: pid, title: 'Status check', content: 'Where are you?' });
  ok(r.status === 200 && r.title === 'Status check', 'it is renamed and rewritten by id');
  r = await call('POST', '/api/admin/prompt/delete', { id: pid });
  ok(r.status === 200 && r.ok && !(await call('GET', '/api/prompts')).prompts.some((p) => p.id === pid), 'and deleted');
}

// Needs you (board.mobile, "needs"; costmo, 2026-12-01): one list the board
// makes, typed, oldest first, and Mark as read on its rows. An error row and
// its dismissal are held in test:floor, where an error can be said.
console.log('\nneeds you');
{
  let g = await floor();
  ok(g.capabilities.includes('needs') && g.capabilities.includes('needs_read'), "the board names the 'needs' and 'needs_read' capabilities", JSON.stringify(g.capabilities));
  ok(Array.isArray(g.needs) && Array.isArray(g.queue), 'needs[] is beside queue[], which stays');
  const member = g.meetings.find((m) => m.id === st.meeting)?.agents.find((a) => deskOf(g, 'web-team', a)?.nudge.ok);
  await mail(st, 'docs-team', 'ops', 'postie', 'the first thing waiting for ops');
  await mail(st, 'docs-team', 'ops', 'postie', 'a second thing');
  await mail(st, 'web-team', member);
  g = await floor();
  const row = (c, a, t) => g.needs.find((n) => n.channel === c && n.agent === a && (!t || n.type === t)) ?? null;
  ok(g.needs.every((n) => has(n, ['key', 'type', 'channel', 'agent', 'persona', 'building', 'meeting', 'since', 'text']) && ['nudge', 'permission', 'question', 'error'].includes(n.type)),
    'every item carries key, type, channel, agent, persona, building, meeting, since and text, and is one of the four types', JSON.stringify(g.needs.map((n) => n.type)));
  ok(g.needs.every((n, i) => i === 0 || Date.parse(g.needs[i - 1].since) <= Date.parse(n.since)), 'oldest first');
  ok(g.queue.every((q) => g.needs.some((n) => n.channel === q.channel && n.agent === q.agent && n.type !== 'nudge')), 'everything in queue[] has its item');
  const q = row('docs-team', 'writer', 'question');
  ok(!!q && typeof q.text === 'string' && q.text.length > 0 && typeof q.request_id === 'string' && q.tool === 'AskUserQuestion' && Number.isInteger(q.more) && q.answerable === true, "a standing form is a 'question' item with its first question, request_id, tool, more and answerable", JSON.stringify(q));
  // board.mobile v15 (0.17.5): every standing prompt says whether this
  // viewer may answer it. The relayed owner's own desks: all answerable.
  {
    const asking = g.channels.flatMap((c) => c.desks.filter((d) => d.permission));
    ok(asking.length > 0 && asking.every((d) => d.permission.answerable === true && d.permission.answer_by === null), 'every standing prompt on the owner\'s own desks says answerable: true, answer_by: null', JSON.stringify(asking.map((d) => [d.agent, d.permission.answerable, d.permission.answer_by])));
    ok(g.channels.every((c) => c.desks.every((d) => d.answered === null || (typeof d.answered?.by === 'string' && typeof d.answered?.request_id === 'string'))), 'desk.answered is null or {request_id, by, at}');
  }
  const n = row('docs-team', 'ops', 'nudge');
  ok(!!n && n.text === 'the first thing waiting for ops' && n.what === 'message' && n.from === 'postie' && n.unread === 2 && n.tasks === 0 && n.waiting === 2 && n.due === true && n.nudged_at === null && Number.isInteger(n.up_to) && typeof n.opens === 'boolean' && n.meeting === null,
    "an agent with mail is a 'nudge' item: the oldest message's words and sender, counts, due, nudged_at, up_to", JSON.stringify(n));
  ok(row('web-team', member, 'nudge')?.meeting === st.meeting, 'an item names the meeting its agent is in');
  r = await call('POST', '/api/floor/nudge', { keys: [n.key, q.key, 'n:nobody'] });
  ok(r.status === 200 && JSON.stringify(r.nudged) === '["ops"]' && r.results.length === 1 && r.results[0].key === n.key && r.results[0].channel === 'docs-team', 'nudge by keys nudges the nudge rows named and nothing else', JSON.stringify(r));
  g = await floor();
  const n2 = row('docs-team', 'ops', 'nudge');
  ok(!!n2 && n2.key === n.key && n2.due === false && typeof n2.nudged_at === 'string', 'a just-nudged item stays on the list under the same key, not due', JSON.stringify(n2));
  r = await call('POST', '/api/floor/needs/read', { keys: [n.key, q.key, 'n:nobody'] });
  ok(r.status === 200 && r.ok && r.read.length === 1 && r.read[0].key === n.key && r.read[0].type === 'nudge' && r.read[0].agent === 'ops' && r.read[0].cleared === 2 && r.read[0].unread === 0 && r.cleared === 2
    && JSON.stringify(r.skipped.map((x) => x.code).sort()) === '["gone","not_readable"]', 'Mark as read by keys clears a nudge row\'s mail, says how many for whom, and skips a prompt (not_readable) and a key that is no row (gone)', JSON.stringify(r));
  g = await floor();
  ok(!row('docs-team', 'ops', 'nudge') && deskOf(g, 'docs-team', 'ops').nudge.waiting === 0 && !!row('docs-team', 'writer', 'question'), 'the row is gone, the agent has nothing waiting, and the prompt still stands');
  r = await call('POST', '/api/floor/needs/read', { channel: 'web-team' });
  ok(r.status === 200 && r.none === true, "Mark as read on a team leaves a meeting's rows to the meeting", JSON.stringify(r));
  r = await call('POST', '/api/floor/needs/read', { id: st.meeting });
  ok(r.status === 200 && r.read.length === 1 && r.read[0].agent === member && r.read[0].cleared === 1, 'Mark as read in a meeting clears its rows', JSON.stringify(r));
  r = await call('POST', '/api/floor/needs/read', {});
  ok(r.status === 400, 'a body that names nothing is 400');
  r = await call('POST', '/api/floor/needs/read', { channel: 'no-such-team' });
  ok(r.status === 404 && r.code === 'no_floor', 'a team the board does not have is 404 no_floor');
}

// A Claude Code that ended by itself is not an error (costmo, 2026-12-01;
// board.mobile.errors, "an agent whose Claude Code ended"). The stand-in ends
// on DIE with code 3: the desk reads as not running, with one quiet line.
// Last, because it ends ops's process. What an errored agent carries
// (awaiting_code) is held in test:floor, where a host's error can be said.
console.log('\nan agent whose Claude Code ended');
ok(allDesks.every((d) => has(d.session, ['awaiting_code'])) && allDesks.every((d) => d.session.awaiting_kind === 'error' || d.session.awaiting_code === null), 'desk.session carries awaiting_code, null on a desk with no error');
{
  const mark = Math.max(0, ...((await call('GET', '/api/floor/turns?channel=docs-team&agent=ops&limit=5')).rows ?? []).map((t) => t.id));
  await call('POST', '/api/floor/chat', { channel: 'docs-team', agent: 'ops', text: 'DIE' });
  const line = await until(async () => ((await call('GET', '/api/floor/turns?channel=docs-team&agent=ops&limit=10')).rows ?? []).find((t) => t.id > mark && t.code === 'agent_exited') ?? null);
  ok(line?.role === 'context' && line?.tool_name === 'host', "its conversation gets one quiet line: role context, label host, code agent_exited", JSON.stringify(line));
  ok(line?.by?.kind === 'board', "which nobody wrote: by {kind:'board'} (contract v28)", JSON.stringify(line?.by ?? null));
  const f2 = await floor();
  const d2 = deskOf(f2, 'docs-team', 'ops');
  ok((d2?.session?.awaiting_kind ?? null) === null && d2?.session?.awaiting_code === null && !f2.queue.some((q) => q.agent === 'ops'), 'the desk is in no error state and not in the queue', JSON.stringify(d2?.session));
  ok(d2?.hosted?.live === true && d2?.hosted?.window_open === false && d2?.working === false && d2?.nudge?.ok === true && d2?.nudge?.opens === true, "it reads as not running (the phone's stopped), and a message or a nudge starts it", JSON.stringify([d2?.hosted?.window_open, d2?.nudge]));
  await call('POST', '/api/floor/chat', { channel: 'docs-team', agent: 'ops', text: 'back again' });
  const back = await until(async () => { const d = deskOf(await floor(), 'docs-team', 'ops'); return d?.hosted?.window_open ? d : null; });
  ok(!!back && (back.session?.awaiting_kind ?? null) === null, 'the next message starts it again');
}

// Auto-nudge (contract board.autopilot, issue #71): the fields a phone
// draws, the one route's three scopes, and the board's own nudge reaching a
// real host's desk and coming back marked. The guards' counts are
// test:autopilot's; a real pause takes three unread nudges.
console.log('\nauto-nudge');
{
  const auto = (body) => call('POST', '/api/floor/autopilot', body);
  let g = await floor();
  const ch = (c) => g.channels.find((x) => x.channel === c);
  ok(g.capabilities.includes('autopilot'), "the board names the 'autopilot' capability", JSON.stringify(g.capabilities));
  ok(JSON.stringify(g.autopilot.periods) === '[60,300,900,1800,3600]' && g.autopilot.default === 300, 'the intervals offered and the default are said once', JSON.stringify(g.autopilot));
  // board.autopilot v4 (0.17.5): the away setting, Never (0) by default; read only, no control on a phone.
  ok(g.autopilot.away_hours === 0, 'the away setting is said beside them: Never, the default', JSON.stringify(g.autopilot));
  ok(g.channels.flatMap((c) => c.desks).every((d) => has(d.autopilot, ['on', 'since', 'period', 'paused', 'last_at', 'sent'])) && g.channels.every((c) => has(c.autopilot, ['on', 'paused', 'of'])) && g.meetings.every((m) => has(m.autopilot, ['on', 'paused', 'of'])),
    'every agent, team and meeting carries its autopilot fields, off included');
  await call('POST', '/api/floor/chat', { channel: 'docs-team', agent: 'ops', text: 'settle' });
  await until(async () => { const d = deskOf(await floor(), 'docs-team', 'ops'); return d?.hosted?.window_open && !d.working ? d : null; });
  await mail(st, 'docs-team', 'ops');
  let r = await auto({ channel: 'docs-team', agent: 'ops', on: true, period: 60 });
  ok(r.status === 200 && r.ok && JSON.stringify(r.changed) === '["ops"]' && r.results[0].on === true && r.results[0].period === 60 && r.results[0].paused === null, 'one agent on, with its interval, answered per agent', JSON.stringify(r));
  g = await floor();
  const ops = deskOf(g, 'docs-team', 'ops');
  // 0.17.3 (costmo, 2026-12-02): Autopilot does not change Needs you; a
  // press reaches the agent ahead of the board's interval. 0.17.2 read it
  // as needing nobody, and his phone's Needs you was blank.
  ok(ops.autopilot.on && ops.nudge.waiting >= 1 && ops.nudge.due === true && ops.nudge.in_all === true && g.needs.some((n) => n.type === 'nudge' && n.agent === 'ops') && ch('docs-team').nudges >= 1 && ch('docs-team').nudge_all === ch('docs-team').nudges,
    'an agent on Autopilot with mail is due, on Needs you and counted, as one that is off (contract v12)', JSON.stringify([ops.autopilot, ops.nudge]));
  const mark = await until(async () => ((await call('GET', '/api/floor/turns?channel=docs-team&agent=ops&limit=10')).rows ?? []).find((t) => t.nudge === 'autopilot') ?? null, 20000);
  ok(mark?.role === 'user' && /^nudge — auto-nudge: /.test(mark.text), "the board nudges it itself, and the turn is marked nudge: 'autopilot'", JSON.stringify(mark));
  ok(mark?.by?.kind === 'board', "and by {kind:'board'}: no person typed it (contract v28)", JSON.stringify(mark?.by ?? null));
  ok(typeof deskOf(await floor(), 'docs-team', 'ops').autopilot.last_at === 'string' && deskOf(await floor(), 'docs-team', 'ops').autopilot.sent === 1, 'its last_at and sent say so');
  g = await floor();
  ok(deskOf(g, 'docs-team', 'ops').nudge.due === true && g.needs.some((n) => n.type === 'nudge' && n.agent === 'ops'), 'and just after Autopilot nudged it, it is still due and on Needs you: only the operator\'s own nudge starts the quiet time', JSON.stringify(deskOf(g, 'docs-team', 'ops').nudge));
  r = await auto({ channel: 'docs-team', agent: 'ops', period: 1800 });
  ok(r.results[0].period === 1800 && r.results[0].on === true, 'period alone changes the interval');
  r = await auto({ channel: 'web-team', on: true });
  g = await floor();
  ok(r.ok && r.changed.length === ch('web-team').autopilot.of && ch('web-team').autopilot.on === ch('web-team').autopilot.of, 'a whole team on in one call; its count is n of n', JSON.stringify([r.changed, ch('web-team').autopilot]));
  r = await auto({ channel: 'web-team', on: false, agents: ['designer', 'nobody'] });
  ok(JSON.stringify(r.changed) === '["designer"]' && r.results[1].code === 'not_on_floor', 'select members; one not on the team is said per agent', JSON.stringify(r));
  const room = g.meetings.find((m) => m.channel === 'web-team' && m.autopilot.of > 1);
  r = await auto({ id: room.id, on: false });
  g = await floor();
  ok(r.ok && g.meetings.find((m) => m.id === room.id).autopilot.on.length === 0, 'a meeting, everyone in it, by its id', JSON.stringify(r));
  const codes = [(await auto({})).code, (await auto({ channel: 'docs-team', agent: 'ops', period: 7 })).code, (await auto({ channel: 'no-such', on: true })).code, (await auto({ id: 999999, on: true })).code];
  ok(JSON.stringify(codes) === '["bad_request","bad_period","no_floor","no_room"]', 'refusals carry their codes', JSON.stringify(codes));
  await auto({ channel: 'web-team', on: false }); await auto({ channel: 'docs-team', on: false });
  await call('POST', '/api/floor/needs/read', { channel: 'docs-team' });
}

console.log('\n0.17.3: system lines and Nudge all (contract v12)');
{
  const g = await floor();
  ok(g.capabilities.includes('system_lines') && g.capabilities.includes('nudge_all'), "the board names 'system_lines' and 'nudge_all'", JSON.stringify(g.capabilities));
  ok(g.channels.every((c) => Number.isInteger(c.nudge_all)) && g.meetings.every((m) => Array.isArray(m.nudge_all)) && g.channels.flatMap((c) => c.desks).every((d) => typeof d.nudge?.in_all === 'boolean' && d.nudge.in_all === d.nudge.due),
    'every floor carries nudge_all, every meeting its list, every desk in_all (the same as due)');
  const ctx = [];
  const unsigned = [];
  let read = 0;
  for (const c of g.channels) for (const d of c.desks) {
    for (const t of (await call('GET', `/api/floor/turns?channel=${encodeURIComponent(c.channel)}&agent=${encodeURIComponent(d.agent)}&limit=200`)).rows ?? []) {
      read++;
      if (t.role === 'context') ctx.push(t);
      if (!byFits(t, c.channel, d.agent)) unsigned.push([c.channel, d.agent, t.id, t.role, t.by ?? null]);
    }
  }
  ok(read > 0 && unsigned.length === 0, `every turn the board holds by now, of every agent (${read}), says who wrote it, of the kind its role and marks say (by, contract v28)`, JSON.stringify(unsigned.slice(0, 3)));
  ok(ctx.length > 0, 'the fixture: the board holds context turns (meeting notices, host lines)', String(ctx.length));
  ok(ctx.every((t) => has(t.system, ['label', 'status', 'summary', 'body', 'note', 'file', 'usage', 'line']) && t.system.line && !/<\/?[A-Za-z][\w-]*>/.test(t.system.line)),
    'every context turn carries system, with a line that holds no tag', JSON.stringify(ctx.filter((t) => !t.system?.line || /</.test(t.system.line)).slice(0, 2)));
  ok(((await call('GET', '/api/floor/turns?channel=docs-team&agent=ops&limit=50')).rows ?? []).filter((t) => t.role !== 'context').every((t) => t.system === undefined), 'and no other turn does');
}

// board.mobile, "several agents at once" (0.17.15, contract v19): New
// session and model/effort for a team's or a meeting's checked agents, one
// call each, answered per agent. On the real host's stand-in desks, so a
// new session is a real reopen and the desk's session_id moves (the phone's
// cue to start its conversation fresh, costmo's ruling).
console.log('\nseveral agents at once');
{
  const g = await floor();
  ok(g.capabilities.includes('bulk_session') && g.capabilities.includes('bulk_model'), "the board names 'bulk_session' and 'bulk_model'", JSON.stringify(g.capabilities));
  const settled = ((await call('GET', '/api/floor/turns?channel=docs-team&agent=ops&limit=20')).rows ?? []).filter((t) => /ECHO:settle/.test(t.text)).length;
  await call('POST', '/api/floor/chat', { channel: 'docs-team', agent: 'ops', text: 'settle' });
  // Its answer first: until the message is taken, the desk still reads idle.
  await until(async () => ((await call('GET', '/api/floor/turns?channel=docs-team&agent=ops&limit=20')).rows ?? []).filter((t) => /ECHO:settle/.test(t.text)).length > settled);
  const idle = await until(async () => { const d = deskOf(await floor(), 'docs-team', 'ops'); return d?.hosted?.window_open && !d.working && d.session?.session_id ? d : null; });
  ok(!!idle, 'the fixture: ops is running and idle on a conversation', JSON.stringify(idle?.session?.session_id));
  let r = await call('POST', '/api/floor/desks/model', { channel: 'docs-team', agents: ['ops', 'nobody'], effort: 'low' });
  ok(r.status === 200 && r.ok === true && r.results[0].agent === 'ops' && r.results[0].ok === true && r.results[0].effort === 'low' && r.results[1].code === 'not_on_floor',
    'an effort for two agents: one set, one not on the team, said per agent', JSON.stringify(r));
  const before = idle?.session?.session_id;
  r = await call('POST', '/api/floor/desks/new', { channel: 'docs-team', agents: ['ops', 'nobody'] });
  ok(r.status === 200 && r.ok === true && r.results[0].ok === true && r.results[1].code === 'not_on_floor', 'a new session for two agents, answered per agent', JSON.stringify(r));
  const moved = await until(async () => { const s = deskOf(await floor(), 'docs-team', 'ops')?.session?.session_id; return s && s !== before ? s : null; }, 30000);
  ok(!!moved, "and the agent's session_id moves to the new conversation", JSON.stringify([before, moved]));
  const room = (await floor()).meetings[0];
  r = await call('POST', '/api/floor/desks/new', { id: room.id, agents: ['not-a-member'] });
  ok(r.status === 200 && r.results[0].code === 'not_in_meeting', "by a meeting's id, an agent not in it is not_in_meeting", JSON.stringify(r));
  const codes = [
    (await call('POST', '/api/floor/desks/new', {})).code,
    (await call('POST', '/api/floor/desks/new', { channel: 'docs-team', agents: [] })).code,
    (await call('POST', '/api/floor/desks/new', { channel: 'no-such', agents: ['ops'] })).code,
    (await call('POST', '/api/floor/desks/model', { channel: 'docs-team', agents: ['ops'] })).code,
    (await call('POST', '/api/floor/desks/model', { channel: 'docs-team', agents: ['ops'], effort: 'loudest' })).code,
    (await call('POST', '/api/floor/desks/model', { channel: 'docs-team', agents: ['ops'], model: 'two words' })).code,
  ];
  ok(JSON.stringify(codes) === '["bad_request","bad_agents","no_floor","bad_request","bad_effort","bad_model"]', 'refusals carry their codes', JSON.stringify(codes));
}

console.log('\nreopen a recent meeting (0.19.2)');
{
  const g = await floor();
  ok(g.capabilities.includes('meeting_resume'), "the board names 'meeting_resume'", JSON.stringify(g.capabilities));
  const C = 'docs-team';
  const at = async (a) => deskOf(await floor(), C, a);
  const idle = (a, not = null) => until(async () => { const d = await at(a); return d && !d.working && !d.permission && d.hosted?.session_id && d.hosted.session_id !== not && !String(d.hosted.session_id).startsWith('host:') ? d : null; }, 30000);
  const sayTo = async (a, text) => { const x = await call('POST', '/api/floor/chat', { channel: C, agent: a, text }); await until(async () => ((await call('GET', `/api/floor/turns?channel=${C}&agent=${a}&limit=40`)).rows ?? []).some((t) => t.role === 'assistant' && t.text?.includes(text))); return x; };
  const w0 = await at('writer');
  if (w0?.permission) await call('POST', '/api/floor/answer', { channel: C, agent: 'writer', request_id: w0.permission.request_id, answers: [{ choose: [1] }, { choose: [1] }] });
  await idle('writer');
  await sayTo('ops', 'before the meeting'); await sayTo('writer', 'before the meeting');
  const ops0 = (await idle('ops')).hosted.session_id; const wr0 = (await idle('writer')).hosted.session_id;
  let r = await call('POST', '/api/floor/meeting', { channel: C, agents: ['ops', 'writer'], hold: true });
  const id = r.room.id;
  const turnsOf = async () => ((await call('GET', `/api/floor/meeting/turns?id=${id}&limit=200`)).rows ?? []).map((t) => t.text).join('\n');
  const recent = async () => ((await call('GET', '/api/floor/meetings')).rows ?? []).find((x) => x.id === id);
  ok((await recent())?.resume === null, 'a meeting that is running has nothing to reopen: resume is null');
  await call('POST', '/api/floor/meeting/send', { id, text: 'said in the meeting' });
  await until(async () => (await turnsOf()).split('ECHO:said in the meeting').length > 2);
  await call('POST', '/api/floor/meeting/end', { id, final: true });
  await sleep(2200);
  await sayTo('ops', 'said at its desk afterwards'); await idle('ops');
  const movedOps = await moveTo(C, 'ops');
  const ops1 = (await idle('ops', ops0))?.hosted.session_id;
  ok(movedOps && ops1 && ops1 !== ops0, 'the fixture: the meeting has ended and ops is on another conversation', JSON.stringify([ops0, ops1]));
  let row = await recent();
  ok(row?.resume?.ok === true && JSON.stringify(row.resume.results.map((x) => [x.agent, x.ok, x.state])) === '[["ops",true,"reopening"],["writer",true,"joined"]]' && row.resume.results.every((x) => has(x, ['agent', 'persona', 'ok', 'state'])),
    'GET /api/floor/meetings says what reopening it would do, agent by agent', JSON.stringify(row?.resume));
  r = await call('POST', '/api/floor/meeting/resume', { id });
  ok(r.status === 200 && r.ok === true && JSON.stringify(r.results.map((x) => [x.agent, x.ok, x.state])) === '[["ops",true,"reopening"],["writer",true,"joined"]]' && r.room?.id === id && r.room.ended_at === null,
    'POST /api/floor/meeting/resume reopens it, answered agent by agent', JSON.stringify(r));
  const m0 = (await floor()).meetings.find((x) => x.id === id);
  ok(m0?.standing === true && m0.shown === false && m0.held === false && m0.agents.length === 2, 'it runs again as a phone made it: standing, no window opening by itself', JSON.stringify(m0));
  ok(m0?.members.find((x) => x.agent === 'ops')?.starting === true && m0.members.find((x) => x.agent === 'writer')?.starting === false, 'an agent whose conversation is being reopened is starting', JSON.stringify(m0?.members));
  r = await call('POST', '/api/floor/meeting/send', { id, text: 'back in the meeting' });
  ok(r.send?.results.find((x) => x.agent === 'ops')?.held === 'starting' && r.send.results.find((x) => x.agent === 'writer')?.ok === true && !r.send.results.find((x) => x.agent === 'writer').held, "and a message to it is taken, held: 'starting'", JSON.stringify(r.send?.results ?? r));
  const back = await until(async () => { const f9 = await floor(); const m = f9.meetings.find((x) => x.id === id); return deskOf(f9, C, 'ops')?.hosted?.session_id === ops0 && m?.members.find((x) => x.agent === 'ops')?.starting === false ? m : null; }, 30000);
  ok(!!back && (await at('writer')).hosted.session_id === wr0, 'ops is back on the conversation it had in the meeting, and writer never left its own', JSON.stringify([(await at('ops'))?.hosted?.session_id, ops0]));
  const got = await until(async () => { const t = await turnsOf(); return t.split('ECHO:back in the meeting').length > 2 ? t : null; }, 30000);
  ok(!!got, 'the held message reached ops there', await turnsOf());
  ok(got?.includes('said in the meeting') && !got.includes('said at its desk afterwards'), 'the meeting shows what was said in it, and not what ops said at its desk in between', got);
  r = await call('POST', '/api/floor/meeting/resume', { id });
  ok(r.status === 200 && r.ok === true && r.already === true, 'reopening one that is running answers already: true, and changes nothing', JSON.stringify(r));

  // One busy, one gone; and nobody at all.
  await idle('ops'); await idle('writer');
  await call('POST', '/api/floor/meeting/end', { id, final: true });
  ok(await moveTo(C, 'ops'), 'the fixture: ops is on a new conversation');
  await idle('ops', ops0);
  await call('POST', '/api/floor/chat', { channel: C, agent: 'ops', text: 'SLOW 60000' });
  await until(async () => (await at('ops'))?.working);
  r = await call('POST', '/api/floor/meeting/resume', { id });
  const o = r.results?.find((x) => x.agent === 'ops');
  ok(r.status === 200 && r.ok === true && o?.ok === false && o.code === 'working' && o.gone === false && /finishes/.test(o.error), 'an agent in the middle of a turn on another conversation is said, and the others are back', JSON.stringify(r));
  ok((await at('ops'))?.working === true, 'and its turn is not cut off');
  const m1 = (await floor()).meetings.find((x) => x.id === id);
  ok(m1?.members.find((x) => x.agent === 'ops')?.absent === true && JSON.stringify(m1.agents) === '["writer"]', 'it is kept as absent, for the next time', JSON.stringify(m1?.members));
  await call('POST', '/api/floor/interrupt', { channel: C, agent: 'ops' });
  await idle('ops');
  await call('POST', '/api/floor/meeting/end', { id, final: true });
  const transcript = execFileSync('find', [join(FIX, 'home', '.claude', 'projects'), '-name', `${ops0}.jsonl`], { encoding: 'utf8' }).trim();
  rmSync(transcript);
  const opsNow = (await at('ops')).hosted.session_id;
  r = await call('POST', '/api/floor/meeting/resume', { id });
  ok(r.results?.find((x) => x.agent === 'ops')?.state === 'reopening', 'the fixture: the board cannot know that the conversation is gone from the disk', JSON.stringify(r));
  const note = await until(async () => ((await call('GET', `/api/floor/meeting/turns?id=${id}`)).notes ?? []).find((n) => n.code === 'not_resumed'), 30000);
  const m2 = (await floor()).meetings.find((x) => x.id === id);
  ok(note?.agent === 'ops' && /gone from its folder/.test(note.text) && !m2?.members.some((x) => x.agent === 'ops'), 'a conversation gone from its folder: a not_resumed note, and the agent is out of the meeting', JSON.stringify([note, m2?.members]));
  ok((await at('ops')).hosted.session_id === opsNow, 'and it is left on the conversation it was on', JSON.stringify([(await at('ops')).hosted.session_id, opsNow]));
  await call('POST', '/api/floor/meeting/end', { id, final: true });
  ok(await moveTo(C, 'writer'), 'the fixture: writer is on a new conversation');
  await idle('writer', wr0);
  await call('POST', '/api/floor/chat', { channel: C, agent: 'writer', text: 'SLOW 60000' });
  await until(async () => (await at('writer'))?.working);
  row = await recent();
  r = await call('POST', '/api/floor/meeting/resume', { id });
  ok(row?.resume?.ok === false && r.status === 409 && r.code === 'nobody_back' && r.results?.[0]?.code === 'working' && !(await floor()).meetings.some((x) => x.id === id), 'with nobody able to come back it is refused, nobody_back, with each reason, and stays ended', JSON.stringify(r));
  await call('POST', '/api/floor/interrupt', { channel: C, agent: 'writer' });
  await idle('writer');
  ok((await call('POST', '/api/floor/meeting/resume', { id: 99999 })).code === 'no_room', 'and a meeting the board no longer has is no_room');
}

console.log('\nrenamed ids (0.18.4, board v26)');
// An id renamed on the board view (costmo's ruling: the identity, not the
// persona). A phone renames nothing; what it relies on is renamed[] and every
// old id it still holds landing on the new one, a meeting named by its id
// alone included (mobile-dev's BREAK on 0.18.4: a stale room's send was
// refused not_in_meeting and its Remove removed nobody).
{
  let g = await floor();
  const persona = deskOf(g, 'docs-team', 'ops')?.persona;
  let r = await call('POST', '/api/floor/meeting', { channel: 'docs-team', agents: ['ops', 'writer'], hold: true });
  const mid = r.room?.id ?? r.id;
  ok(r.status === 200 && mid != null, 'the fixture: a meeting of ops and writer on docs-team', JSON.stringify(r));
  r = await call('POST', '/api/admin/rename/agent', { channel: 'docs-team', agent: 'ops', to: 'ops-lead' });
  ok(r.status === 200, 'ops renamed ops-lead (the board view\'s route)', JSON.stringify(r));
  g = await floor();
  const ent = (g.renamed ?? []).find((x) => x.kind === 'agent' && x.from === 'ops');
  ok(ent && ent.channel === 'docs-team' && ent.to === 'ops-lead' && typeof ent.at === 'string', "renamed[] carries {kind: 'agent', channel, from, to, at}", JSON.stringify(g.renamed));
  ok(!!deskOf(g, 'docs-team', 'ops-lead') && !deskOf(g, 'docs-team', 'ops') && deskOf(g, 'docs-team', 'ops-lead').persona === persona, 'the desk is ops-lead now, ops is gone, and its persona is unchanged', JSON.stringify(persona));
  ok((g.meetings ?? []).find((m) => m.id === mid)?.agents?.includes('ops-lead'), 'the meeting names ops-lead');
  const t0 = await call('GET', '/api/floor/turns?channel=docs-team&agent=ops-lead&limit=50');
  const t1 = await call('GET', '/api/floor/turns?channel=docs-team&agent=ops&limit=50');
  ok(t1.status === 200 && JSON.stringify(t1.rows?.map((x) => x.id)) === JSON.stringify(t0.rows?.map((x) => x.id)), 'turns asked by the old id are the new id\'s', JSON.stringify([t0.rows?.length, t1.rows?.length]));
  r = await call('POST', '/api/floor/chat', { channel: 'docs-team', agent: 'ops', text: 'from a stale screen' });
  ok(r.status === 200, 'a chat to the old id is taken', JSON.stringify(r));
  r = await call('POST', '/api/floor/meeting/send', { id: mid, text: 'from a stale room', to: ['ops'] });
  ok(r.status === 200 && JSON.stringify(r.send?.to) === '["ops-lead"]', "a meeting send to: ['ops'] goes to ops-lead", JSON.stringify(r.send ?? r));
  r = await call('POST', '/api/floor/meeting/lead', { id: mid, agent: 'ops' });
  ok(r.status === 200 && r.lead?.agent === 'ops-lead', 'a lead named by the old id is ops-lead', JSON.stringify(r));
  r = await call('POST', '/api/floor/meeting/participants', { id: mid, remove: ['ops'] });
  g = await floor();
  ok(r.status === 200 && !(g.meetings ?? []).find((m) => m.id === mid)?.agents?.includes('ops-lead'), "a Remove of ['ops'] takes ops-lead out", JSON.stringify((g.meetings ?? []).find((m) => m.id === mid)?.agents));
  r = await call('POST', '/api/admin/rename/floor', { channel: 'docs-team', to: 'docs-hub' });
  ok(r.status === 200, 'docs-team renamed docs-hub', JSON.stringify(r));
  g = await floor();
  const fe = (g.renamed ?? []).find((x) => x.kind === 'channel' && x.from === 'docs-team');
  ok(fe && fe.channel === null && fe.to === 'docs-hub', "a team's entry is {kind: 'channel', channel: null, from, to, at}", JSON.stringify(fe));
  ok((g.renamed ?? []).find((x) => x.kind === 'agent' && x.from === 'ops')?.channel === 'docs-hub', "an agent's entry names its team's current id", JSON.stringify(g.renamed));
  // Two reads, one after the other, of an agent that is still answering the
  // room's note: its answer landed between them in 2 runs of 4 (2026-12-21,
  // [47,48]). So both are read again until they agree.
  let t2, t3;
  const sameTurns = () => t2.status === 200 && t2.rows?.length > 0 && JSON.stringify(t2.rows.map((x) => x.id)) === JSON.stringify(t3.rows?.map((x) => x.id));
  await until(async () => {
    t2 = await call('GET', '/api/floor/turns?channel=docs-team&agent=ops&limit=50');
    t3 = await call('GET', '/api/floor/turns?channel=docs-hub&agent=ops-lead&limit=50');
    return sameTurns();
  }, 5000);
  ok(sameTurns(), 'turns asked by both old ids are docs-hub/ops-lead\'s', JSON.stringify([t2.rows?.length, t3.rows?.length]));
  ok(t2.rows?.some((x) => x.by?.kind === 'agent') && t2.rows.every((x) => byFits(x, 'docs-hub', 'ops-lead')), "and asked by the old ids, each line says who wrote it as it does by the new ones", JSON.stringify(t2.rows?.find((x) => !byFits(x, 'docs-hub', 'ops-lead')) ?? null));
  await call('POST', '/api/floor/meeting/end', { id: mid, final: true });
}

if (reader) ok(reader.stats.compared > 50 && reader.stats.differed.length === 0, `read as changes only, every merged payload was the whole one (${reader.stats.changes} changes, ${reader.stats.compared} compared)`, JSON.stringify(reader.stats.differed.slice(0, 5)));
console.log(fails ? `\nboard.mobile: ${fails} row(s) red` : '\nboard.mobile: every row green');
process.exit(fails ? 1 : 0);
