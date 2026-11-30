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
import { realpathSync } from 'node:fs';

const FIX = join(realpathSync(tmpdir()), 'orch-mobile-scratch');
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
const floor = () => call('GET', '/api/floor');
const deskOf = (f, c, a) => f.channels.find((x) => x.channel === c)?.desks.find((d) => d.agent === a) ?? null;
const until = async (fn, ms = 15000) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) return null; await sleep(250); } };
const has = (o, keys) => keys.every((k) => o && Object.hasOwn(o, k));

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

console.log('\nprompts');
const perm = deskOf(f, 'web-team', 'backend')?.permission;
ok(has(perm, ['request_id', 'tool', 'summary', 'message', 'via', 'at', 'more', 'options', 'choices']), 'a permission carries its listed fields');
ok(perm?.choices?.approve === 1 && perm?.choices?.deny === 3 && perm?.choices?.extras?.[0]?.n === 2, 'choices names Yes, No and the extra row', JSON.stringify(perm?.choices));
const form = deskOf(f, 'docs-team', 'writer')?.permission;
ok(form?.tool === 'AskUserQuestion' && form.questions?.length === 2 && form.questions.every((q) => has(q, ['question', 'tab_title', 'kind', 'options'])), 'a form carries questions with their fields');
ok(form?.questions?.[0]?.options?.some((o) => o.other === true), 'each question has its free-text row (other:true)');
const otherN = form.questions[1].options.find((o) => o.other).n;
let r = await call('POST', '/api/floor/answer', { channel: 'docs-team', agent: 'writer', request_id: form.request_id, answers: [{ choose: [2] }, {}] });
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

console.log(fails ? `\nboard.mobile: ${fails} row(s) red` : '\nboard.mobile: every row green');
process.exit(fails ? 1 : 0);
