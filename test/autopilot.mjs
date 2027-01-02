/**
 * Auto-nudge (issue #71, contract board.autopilot): a real board, a
 * hand-rolled host registration, agents' mail over the real MCP endpoint,
 * and the board's own look sending the nudge. The board's five-second look
 * runs every 250 ms here and an interval's second is 20 ms
 * (ORCH_FLOOR_TICK_MS, ORCH_AUTOPILOT_UNIT_MS), so "1 min" is 1.2 s.
 *
 * What a row reads as "sent" is the host's work queue: the chat item the
 * board enqueued, by its text. Nothing here runs a Claude Code.
 */
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { mkdirSync, rmSync, readFileSync, writeFileSync } from 'node:fs';
import { limitText, limitUntil, LIMIT_GRACE_MS, LIMIT_RESUME_MAX_MS } from '../src/floor.js';
import { autopilotDue, autopilotOf, autopilotReason, autoText, AUTO_PREFIX, AUTOPILOT_PERIODS, AUTOPILOT_DEFAULT_S, markAutopilot, markNudges, markNeeds, fromOf, operatorAct } from '../src/floor.js';

const PROTOCOL = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).protocol;
const PORT = Number(process.env.AUTOPILOT_TEST_PORT ?? 8904);
// A fresh clone has no data/ (QA, #75 F7: the lift died with ENOENT,
// masked inside npm test because earlier suites make it).
mkdirSync('./data', { recursive: true });
const DB_PATH = `./data/autopilot-${process.pid}.db`;
const HOST = `http://localhost:${PORT}`;
const KEY = 'autopilot-secret';
const CH = 'auto-ch';
const UNIT = 20;
const MIN = 60 * UNIT; // "1 min" on this board, in ms

let failures = 0;
const assert = (cond, msg) => { if (cond) console.log(`  ✓ ${msg}`); else { failures++; console.log(`  ✗ ${msg}`); } };
const eq = (a, b, msg) => {
  const ok = JSON.stringify(a) === JSON.stringify(b);
  if (ok) console.log(`  ✓ ${msg}`); else { failures++; console.log(`  ✗ ${msg}\n      got      ${JSON.stringify(a)}\n      expected ${JSON.stringify(b)}`); }
};
const rmDb = (p) => { for (const ext of ['', '-wal', '-shm']) { try { rmSync(p + ext); } catch { /* none */ } } };

const startServer = (more = {}) => spawn('node', ['src/server.js'], {
  env: {
    ...process.env, PORT: String(PORT), DB_PATH, ORCH_AUTH_TOKEN: KEY, ORCH_AUTH_MODE: 'enforce',
    ORCH_FLOOR_TICK_MS: '250', ORCH_AUTOPILOT_UNIT_MS: String(UNIT), ORCH_WAKE_SPACING_MS: '0', ORCH_AUTOPILOT_RUNAWAY: '5', ORCH_LIMIT_GRACE_MS: '300', ...more,
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});
async function waitHealthy() {
  for (let i = 0; i < 80; i++) { try { if ((await fetch(`${HOST}/health`)).ok) return true; } catch { /* retry */ } await sleep(100); }
  return false;
}
const HK = { 'content-type': 'application/json', 'x-orchestratinator-key': KEY };
const op = (path, body) => fetch(`${HOST}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  .then(async (r) => ({ status: r.status, body: await r.json().catch(() => ({})) }));
const auto = (body) => op('/api/floor/autopilot', body);
const fl = () => fetch(`${HOST}/api/floor`).then((r) => r.json());
const on = (f, a, ch = CH) => f.channels.find((c) => c.channel === ch)?.desks.find((d) => d.agent === a) ?? null;
const desks = (running) => ['ava', 'ben', 'cal', 'dot', 'eve'].map((agent) => ({
  channel: CH, agent, cwd: `/repo/${agent}`, session_id: `sdk-${agent}`,
  ...(running.includes(agent) ? { window: `proc:${agent}`, window_open: '1' } : {}),
}));
const register = (running = ['ava', 'ben', 'cal', 'eve']) => fetch(`${HOST}/api/host/register`, {
  method: 'POST', headers: HK, body: JSON.stringify({ host_id: 'h-auto', name: 'autobox', protocol: PROTOCOL, desks: desks(running) }),
}).then((r) => r.json());
const hostEvent = (e) => fetch(`${HOST}/api/host/events`, { method: 'POST', headers: HK, body: JSON.stringify({ host_id: 'h-auto', events: [e] }) }).then((r) => r.json());
const hook = (agent, event, extra = {}) => fetch(`${HOST}/api/ingest`, { method: 'POST', headers: HK, body: JSON.stringify({ channel: CH, agent, session_id: `sdk-${agent}`, hook_event_name: event, cwd: `/repo/${agent}`, ...extra }) });
const mcpCall = async (agent, tool, args = {}) => {
  const h = { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'X-Channel': CH, 'X-Agent': agent, 'x-orchestratinator-key': KEY };
  const init = await fetch(`${HOST}/mcp`, { method: 'POST', headers: h, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'autopilot-test', version: '0' } } }) });
  await init.text();
  const sid = init.headers.get('mcp-session-id');
  await fetch(`${HOST}/mcp`, { method: 'POST', headers: { ...h, 'mcp-session-id': sid }, body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) }).then((r) => r.text());
  const r = await fetch(`${HOST}/mcp`, { method: 'POST', headers: { ...h, 'mcp-session-id': sid }, body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: tool, arguments: args } }) });
  const text = await r.text();
  const data = text.includes('data:') ? text.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5)).join('') : text;
  return JSON.parse(JSON.parse(data).result.content[0].text);
};
/** Every auto-nudge the board has handed the host so far, by agent. */
const sent = new Map();
const woken = new Map();
const drain = async () => {
  const w = await fetch(`${HOST}/api/host/work?host_id=h-auto&wait=0`, { headers: HK }).then((r) => r.json());
  for (const i of w.work ?? []) {
    if (i.kind !== 'chat') continue;
    const k = String(i.payload?.text ?? '').startsWith(AUTO_PREFIX) ? i.agent : `other:${i.agent}`;
    sent.set(k, [...(sent.get(k) ?? []), i.payload.text]);
    if (i.payload?.woken) woken.set(i.agent, i.payload.text);
  }
};
const count = (a) => (sent.get(a) ?? []).length;
/** Wait until `fn` is true, looking at the queue as it goes. */
const until = async (fn, ms = 4000) => {
  const end = Date.now() + ms;
  for (;;) { await drain(); if (await fn()) return true; if (Date.now() > end) return false; await sleep(80); }
};
const mail = (to, body = `for ${to}`) => mcpCall('zed', 'send_message', { body, to });
const readAll = (a) => mcpCall(a, 'poll_messages', {});
const activity = (ch = CH) => fetch(`${HOST}/api/activity?limit=200&channel=${encodeURIComponent(ch)}`).then((r) => r.json()).then((b) => (b.events ?? b.rows ?? b.activity ?? b));

console.log('auto-nudge: the rule, pure');
{
  const d = (more = {}) => ({ agent: 'a', board: { unread: 1, assigned_open: 0, unread_max_id: 7 }, nudge: { ok: true }, hosted: { window_open: true, host_id: 'h' }, working: false, ...more });
  const row = (more = {}) => ({ period_s: 300, last_ms: null, sig: null, sig_count: 0, unattended: 0, ...more });
  const due = (dd, r, o = {}) => autopilotDue(dd, r, { nowMs: 1_000_000, unit: 1000, ...o });
  eq(due(d(), row()), { send: { unread: 1, tasks: 0 }, sig: '7|0' }, 'idle, running, mail waiting, never nudged: sent at once');
  eq(due(d({ board: { unread: 0, assigned_open: 0 } }), row()).wait, 'nothing waiting', 'nothing waiting is nothing sent');
  eq(due(d({ board: { unread: 0, assigned_open: 2, unread_max_id: 0 } }), row()).send, { unread: 0, tasks: 2 }, 'an unclaimed task is waiting too');
  eq(due(d({ board: { unread: 0, assigned_open: 0 } }), row({ sig: '7|0', sig_count: 2 })), { caughtUp: true }, 'an agent that read its mail starts the stale count again');
  eq([due(d({ nudge: { ok: false, code: 'asking' } }), row()).wait, due(d({ hosted: { window_open: false } }), row()).wait], ['asking', 'not running'],
    'never while it asks, and an agent with no Claude Code running is the wake\'s');
  // Working (costmo, 2026-12-02): one nudge for new work, no more until idle.
  eq(due(d({ working: true }), row({ last_ms: 1_000_000 - 1000 })), { send: { unread: 1, tasks: 0 }, sig: '7|0', busy: true }, 'a working agent with new work is nudged once, at once: not held to the interval, so a correction is not');
  eq([due(d({ working: true }), row(), { busySent: true }).wait, due(d({ working: true }), row({ sig: '7|0', last_ms: 1 })).wait, due(d({ working: true }), row({ last_ms: 5 }), { nudgedMs: 999_000 }).wait], ['working', 'working', 'working'],
    'and not again in that working spell, not for the work it was nudged for (what it is working on), nor right after a person rang its bell');
  eq(due(d({ working: true }), row({ unattended: 50 })), { pause: 'runaway', count: 50 }, 'the runaway guard holds for it too');
  eq([!!due(d({ board: { unread: 2, assigned_open: 0, unread_max_id: 9 } }), row({ sig: '7|0', last_ms: 1_000_000 - 1000 }), { lastWasBusy: true }).send, due(d(), row({ sig: '7|0', last_ms: 1_000_000 - 1000 }), { lastWasBusy: true }).wait],
    [true, 'interval'], 'after a working spell, work that came after the working nudge goes at once; the same work waits out the interval');
  eq([due(d({ hidden: true }), row()).off, due(d(), row(), { archived: true }).off, due(null, row()).off], ['its desk was hidden', 'its floor was archived', 'it left the floor'], 'hidden, archived or gone turns it off');
  eq([due(d(), row({ last_ms: 1_000_000 - 299_000 })).wait, !!due(d(), row({ last_ms: 1_000_000 - 300_000 })).send], ['interval', true], 'the interval is a floor between two nudges');
  eq(due(d({ board: { unread: 2, assigned_open: 0, unread_max_id: 9 } }), row({ last_ms: 1_000_000 - 60_000, sig: '7|0', sig_count: 1 })).wait, 'interval', 'new mail inside the interval waits out the rest of it');
  eq(due(d(), row({ last_ms: 1_000_000 - 60_000, period_s: 60 })).send?.unread, 1, 'and the interval is the agent\'s own');
  eq(due(d(), row(), { nudgedMs: 1_000_000 - 10_000 }).wait, 'interval', 'a bell rung by hand counts as a nudge for it');
  eq(due(d(), row({ last_ms: 1, sig: '7|0', sig_count: 3 })), { pause: 'stale', count: 3 }, 'nudged 3 times for the same work: paused, stale');
  eq(!!due(d({ board: { unread: 2, assigned_open: 0, unread_max_id: 8 } }), row({ last_ms: 1, sig: '7|0', sig_count: 3 })).send, true, 'new work is not stale');
  eq(due(d(), row({ last_ms: 1, unattended: 50 })), { pause: 'runaway', count: 50 }, '50 nudges without its operator: paused, runaway');
  // A usage limit (0.20.0, costmo: "autopilot should restart agents (and their
  // work) after the time limit has passed").
  {
    const NOW = 1_000_000;
    const lim = (ms, more = {}) => d({ session: { awaiting_kind: 'error', awaiting_code: 'api_error', limit_resets_at: new Date(ms).toISOString() }, ...more });
    const none = { board: { unread: 0, assigned_open: 0 } };
    eq([due(lim(NOW + 3_600_000), row()).wait, due(lim(NOW + 3_600_000, none), row()).wait, due(lim(NOW - LIMIT_GRACE_MS + 1000), row()).wait], ['limit', 'limit', 'limit'],
      'standing on a usage limit, nothing is sent until it has reset and the grace after it: with mail waiting, with none');
    eq(due(lim(NOW + 3_600_000), row({ last_ms: 1, sig: '7|0', sig_count: 3 })).wait, 'limit', 'and it is not paused as stale meanwhile');
    eq([due(lim(NOW - LIMIT_GRACE_MS), row({ last_ms: NOW - 1000 })), due(lim(NOW - LIMIT_GRACE_MS, none), row())],
      [{ send: { unread: 1, tasks: 0, limit: NOW - LIMIT_GRACE_MS }, sig: `limit|${NOW - LIMIT_GRACE_MS}` }, { send: { unread: 0, tasks: 0, limit: NOW - LIMIT_GRACE_MS }, sig: `limit|${NOW - LIMIT_GRACE_MS}` }],
      'once it has reset the agent is restarted: not held to the interval, and with no mail waiting too');
    eq(!!due(lim(NOW - LIMIT_GRACE_MS, { hosted: { window_open: false, host_id: 'h' } }), row()).send?.limit, true, 'with its Claude Code not running too: the message starts it');
    eq([due(lim(NOW - LIMIT_GRACE_MS, { working: true }), row()).wait, due(lim(NOW - LIMIT_GRACE_MS, { nudge: { ok: false, code: 'asking' } }), row()).wait, due(lim(NOW - LIMIT_GRACE_MS), row({ unattended: 50 }))],
      ['working', 'asking', { pause: 'runaway', count: 50 }], 'not while it works or asks, and the runaway guard holds');
    eq([due(lim(NOW - LIMIT_GRACE_MS, none), row(), { limitDone: NOW - LIMIT_GRACE_MS }).wait, due(lim(NOW - LIMIT_GRACE_MS), row({ last_ms: NOW - 1000 }), { limitDone: NOW - LIMIT_GRACE_MS }).wait],
      ['nothing waiting', 'interval'], 'restarted once for a reset: a limit that answers with the same reset is left to the rule as it was');
    eq(due(lim(NOW + 60_000, none), row(), { limitDone: NOW - LIMIT_GRACE_MS }).wait, 'limit', 'a limit with a new reset is waited out again');
    eq(due(lim(-LIMIT_RESUME_MAX_MS, none), row()).wait, 'nothing waiting', 'a limit that reset more than a day ago restarts nothing');
    eq(due(d({ session: { awaiting_kind: 'error', awaiting_code: 'api_error', limit_resets_at: null }, ...none }), row()).wait, 'nothing waiting', 'an error that is no limit is nothing to it');
    eq([due(d({ session: { awaiting_kind: null, limit_resets_at: new Date(NOW + 60_000).toISOString() } }), row()).wait, !!due(d({ session: { awaiting_kind: null, limit_resets_at: new Date(NOW - LIMIT_GRACE_MS).toISOString() }, ...none }), row()).send?.limit],
      ['limit', true], 'a limit whose Claude Code ended meanwhile (the app quit) is still waited out and restarted: the reset is kept without the error');
    eq([limitUntil({ resets_at: '2026-12-26T10:00:00.000Z' }), limitUntil({ resets_at: 'soon' }), limitUntil(null), limitUntil({ resets_at: 1798279200 })], ['2026-12-26T10:00:00.000Z', null, null, null], 'a host\'s word on the reset is kept only as a time that parses');
    // OR-31: Date.parse reads a time with no zone in the board's own zone.
    eq(['2026-12-27T03:00:00Z', '2026-12-27T04:00:00+01:00', '2026-12-27T04:00:00+0100', '2026-12-26T19:00:00.000-08:00'].map((t) => limitUntil({ resets_at: t })), Array(4).fill('2026-12-27T03:00:00.000Z'),
      'a reset said with Z or an offset is the same instant on a board in any zone');
    eq(['2026-12-27T03:00:00', '2026-12-27 03:00:00', '2026-12-27T03:00:00.000', 'Dec 27, 2026 03:00'].map((t) => limitUntil({ resets_at: t })), [null, null, null, null],
      'one that names no zone is not a reset: it would be read in the board\'s local zone');
    eq([fromOf({ role: 'user', text: limitText() }).nudge, limitText().startsWith('nudge — auto-nudge: the usage limit that ended your last turn has reset. Carry on with the work it interrupted. '), /may not be reading this conversation/.test(limitText()), /poll your messages and list your open tasks/.test(limitText())],
      ['autopilot', true, true, true], 'the restart is Autopilot\'s own nudge: the work first, then the mail');
  }
  // Who is the operator present (operatorSeen's rule, 0.17.4, QA's carry-over I5/I10).
  {
    const r = (method, path, relay = null) => ({ method, path, relay });
    eq([operatorAct(r('POST', '/api/floor/chat')), operatorAct(r('POST', '/api/admin/desk/show')), operatorAct(r('POST', '/api/floor/chat', { role: 'owner', op: null }))], [true, true, true], 'a POST to /api/floor or /api/admin is the operator: at the keyboard, or the owner relayed (a phone)');
    eq(operatorAct(r('POST', '/api/floor/chat', { role: 'guest', op: 'op_g' })), false, 'a guest\'s POST is not the board\'s operator present');
    eq([operatorAct(r('POST', '/api/floor/chat'), 200), operatorAct(r('POST', '/api/floor/chat'), 399), operatorAct(r('POST', '/api/floor/chat'), 400), operatorAct(r('POST', '/api/floor/chat'), 409)], [true, true, false, false], 'only one the board took: a 4xx is nobody\'s act');
    eq(['touch', 'hold', 'end', 'open'].map((x) => operatorAct(r('POST', `/api/floor/meeting/${x}`))), [false, false, false, false], 'not what a room window sends on its own clock or as it closes');
    eq([operatorAct(r('POST', '/api/floor/meeting/send')), operatorAct(r('GET', '/api/floor')), operatorAct(r('POST', '/api/host/events')), operatorAct(r('POST', '/api/ingest'))], [true, false, false, false], 'a room message is; a GET, a host and a hook are not');
    eq([operatorAct(r('POST', '/api/floor/teams-layout')), operatorAct(r('POST', '/api/floor/teams-layout', { role: 'owner', op: null }))], [false, false], 'nor the Teams view saving its layout (0.18.4): a page re-deals and saves it by itself when the window is resized');
  }
  eq([autopilotReason('stale', 3), autopilotReason('runaway', 50), autopilotReason('away', 8)], ['Paused. Nudged 3 times about the same work and nothing changed.', 'Paused after 50 nudges without you.', 'Paused. You were away for 8 hours.'], 'each pause has the board\'s sentence');
  eq(autopilotOf(null), { on: false, since: null, period: AUTOPILOT_DEFAULT_S, paused: null, last_at: null, sent: 0 }, 'an agent never switched reads off, at the default interval');
  eq([fromOf({ role: 'user', text: autoText({ unread: 2, tasks: 1 }) }).nudge, autoText({ unread: 2, tasks: 1 }).startsWith('nudge — auto-nudge: 2 unread messages, 1 task waiting for you on the board. ')], ['autopilot', true],
    'the board\'s nudge is marked as its own, and begins with the word agents know and what waits');
  assert(/may not be reading this conversation/.test(autoText({ unread: 1, tasks: 0 })) && /without asking here first/.test(autoText({ unread: 1, tasks: 0 })) && /Stop only for something that truly needs your operator/.test(autoText({ unread: 1, tasks: 0 })),
    'and it says nobody is here: act on what is yours, stop only for what needs the operator (a real agent, sent the bare words, read its mail and asked whether to reply)');
  const out = markAutopilot(markNeeds(markNudges({ channels: [{ channel: 'x', desks: [
    { agent: 'a', hosted: {}, board: { unread: 1 }, nudge: { ok: true }, autopilot: { on: true, paused: null } },
    { agent: 'b', hosted: {}, board: { unread: 1 }, nudge: { ok: true }, autopilot: { on: true, paused: { code: 'stale', count: 3 } } },
    { agent: 'c', hosted: {}, board: { unread: 1 }, nudge: { ok: true }, autopilot: { on: false } },
    { agent: 'g', hosted: {}, board: { unread: 1 }, nudge: { ok: true }, autopilot: { on: true, paused: null }, mine: false },
    { agent: 'n', hosted: null, board: { unread: 0 }, nudge: { ok: false }, autopilot: { on: false } },
  ] }], meetings: [{ id: 1, channel: 'x', agents: ['a', 'b', 'g'] }] })));
  eq(out.channels[0].desks.map((x) => x.nudge.due), [true, true, true, true, false], 'on, paused or off, an agent with something waiting is due (0.17.3, costmo: Autopilot does not change Needs you), another operator\'s too (nudges both ways, 2026-12-02); an unhosted one is not');
  eq(out.needs.map((n) => [n.agent, n.autopilot_paused?.code ?? null]), [['a', null], ['b', 'stale'], ['c', null], ['g', null]], 'Needs you has a row for an agent the board is nudging too, another operator\'s included, and a paused one\'s row says why');
  eq([out.channels[0].autopilot, out.meetings[0].autopilot, out.autopilot], [{ on: 2, paused: 1, of: 3 }, { on: ['a', 'b'], paused: ['b'], of: 2 }, { periods: AUTOPILOT_PERIODS, default: 300 }],
    'a team and a meeting count this viewer\'s own hosted agents; the intervals offered are said once');
}

console.log('\nauto-nudge: a seat that ends says so (QA, #75 F4)');
{
  mkdirSync('./data', { recursive: true });
  const { openDb, makeStore } = await import('../src/db.js');
  const p = `./data/autopilot-unseat-${process.pid}.db`;
  const st = makeStore(openDb(p));
  st.setAutopilot('lab', 'on-one', { on: true, by: 'operator' });
  st.setAutopilot('lab', 'off-one', { period: 900 });
  st.unseat('lab', 'on-one');
  st.unseat('lab', 'off-one');
  const rows = st.activity({ channel: 'lab' }).filter((r) => JSON.stringify(r).includes('autopilot.off'));
  eq([rows.length, JSON.stringify(rows[0] ?? {}).includes('on-one'), JSON.stringify(rows).includes('off-one'), st.autopilotOf('lab', 'on-one') ?? null],
    [1, true, false, null], 'a move or leave that ends a seat with Autopilot on writes autopilot.off to the activity feed; one that was off writes nothing; the row goes');
  rmDb(p);
}

console.log('\nauto-nudge: what the page decides (lifted from src/ui/floor.js)');
{
  const src = readFileSync('src/ui/floor.js', 'utf8');
  const A = '  /* ---------- auto-nudge: what the page decides ---------- */';
  const B = '  /* ---------- /auto-nudge: what the page decides ---------- */';
  assert(src.includes(A) && src.includes(B), 'the page keeps its decisions in one lifted section');
  const tmp = `./data/autopilot-page-${process.pid}.mjs`;
  writeFileSync(tmp, `${src.slice(src.indexOf(A), src.indexOf(B))}\nexport { autoActive, autoPeriodWords, autoPausedWords, autoLine, autoTitle, autoCount, autoRows, autoEveryonePress };`);
  let pg;
  try { pg = await import(new URL(tmp, `file://${process.cwd()}/`)); } finally { rmSync(tmp, { force: true }); }
  eq(AUTOPILOT_PERIODS.map(pg.autoPeriodWords), ['1 min', '5 min', '15 min', '30 min', '1 hour'], 'the intervals in an operator\'s words');
  eq([pg.autoPausedWords({ code: 'stale', count: 3 }), pg.autoPausedWords({ code: 'runaway', count: 50 }), pg.autoPausedWords({ code: 'away', count: 8 }), pg.autoPausedWords({ code: 'new_one', reason: 'Paused for a reason from later.' })],
    [autopilotReason('stale', 3), autopilotReason('runaway', 50), autopilotReason('away', 8), 'Paused for a reason from later.'], 'a pause is composed from its code and count, as the board says it; an unknown code shows the board\'s sentence');
  eq([pg.autoLine({ on: false }), pg.autoLine({ on: true, period: 300, last_at: null }), pg.autoLine({ on: true, period: 900, last_at: 'T' }, () => '2:14 pm'), pg.autoLine({ on: true, paused: { code: 'away', count: 8 } })],
    [null, { period: '5 min', rest: 'nothing sent yet' }, { period: '15 min', rest: 'nudged 2:14 pm' }, { paused: 'Paused. You were away for 8 hours.' }], 'the state line: nothing when off, the interval and when, or the pause');
  eq([pg.autoCount(0, 0, 6), pg.autoCount(3, 0, 6), pg.autoCount(3, 1, 6)], ['', '3 of 6', '1 paused'], 'a team\'s count: nothing when none is on, "n of m", and while any is paused that, in words (the short form, so it fits every storey and never rests on colour)');
  const mk = (agent, auto, more = {}) => ({ agent, hosted: {}, autopilot: auto, ...more });
  const st = pg.autoRows([mk('g', { on: true }, { mine: false }), mk('a', { on: true }), mk('n', { on: false }, { hosted: null }), mk('b', { on: true, paused: { code: 'stale' } }), mk('c', { on: false })]);
  eq([st.rows.map((r) => r.d.agent), st.can, st.everyone, st.paused, st.rows.slice(-2).map((r) => r.why)], [['a', 'b', 'c', 'g', 'n'], 3, 'mixed', 1, ['Only this agent’s own operator can switch its Autopilot', 'No computer on this board runs this agent']],
    'the list: the agents this viewer can switch first, the rest last with why; Everyone reads mixed');
  eq([pg.autoRows([mk('a', { on: true }), mk('b', { on: true })]).everyone, pg.autoRows([mk('a', { on: false })]).everyone, pg.autoRows([mk('g', { on: true }, { mine: false })]).everyone], ['on', 'off', 'off'], 'on when all it can switch are on, off when none is, and never on for another operator\'s agents alone');
  eq(['off', 'mixed', 'on'].map(pg.autoEveryonePress), [true, false, false], 'a press on Everyone: all off turns everyone on; mixed and all on turn everyone off (the one-click stop, costmo\'s ruling on #75 F1)');
  eq([pg.autoActive({ autopilot: { on: true, paused: null } }), pg.autoActive({ autopilot: { on: true, paused: {} } }), pg.autoActive({})], [true, false, false], 'the board is nudging an agent while its auto-nudge is on and not paused');
  // Since 0.17.4 (QA's C5) the page counts the board's own `due`, which
  // counts an agent on Autopilot (markNudges, above); and with no `due`, the
  // rule as before. Neither looks at autopilot.
  assert(/const deskNudgeable = \(d\) => \(typeof d\?\.nudge\?\.due === 'boolean' \? d\.nudge\.due : nudgeWaiting\(d\) > 0 && !!d\?\.nudge\?\.ok\);/.test(src), 'what the app\'s bell counts includes an agent the board is nudging (0.17.3: Autopilot changes no Needs you): the board\'s due, else waiting and ok');
  assert(/const waiting = desks\.filter\(\(d\) => nudgeWaiting\(d\) > 0\);/.test(src), 'and a meeting\'s Nudge all sends to it (0.17.3: a press is the operator asking for it now)');
}

rmDb(DB_PATH);
let server = startServer();
let log = '';
server.stderr.on('data', (c) => { log += c; });
try {
  assert(await waitHealthy(), 'the board is up');
  await register();
  for (const a of ['ava', 'ben', 'cal', 'dot', 'eve', 'zed']) await mcpCall(a, 'whoami');

  console.log('\nthe payload and the route');
  let f = await fl();
  assert(f.capabilities.includes('autopilot'), 'the board names the autopilot capability');
  eq([on(f, 'ava').autopilot, f.autopilot, f.channels.find((c) => c.channel === CH).autopilot], [{ on: false, since: null, period: 300, paused: null, last_at: null, sent: 0 }, { periods: [60, 300, 900, 1800, 3600], default: 300, away_hours: 0 }, { on: 0, paused: 0, of: 5 }],
    'every agent says its state, off at 5 min to begin with; a team counts its agents');
  eq([(await auto({})).status, (await auto({ channel: CH, agent: 'ava' })).body.code, (await auto({ channel: CH, agent: 'ava', period: 42 })).body.code, (await auto({ channel: 'nope', on: true })).body.code, (await auto({ id: 999999, on: true })).body.code, (await auto({ channel: CH, agent: 'nobody', on: true })).body.code],
    [400, 'bad_request', 'bad_period', 'no_floor', 'no_room', 'not_on_floor'], 'a request that names nothing, a wrong interval, or a floor, meeting or agent the board does not have is refused in a code');

  console.log('\none agent');
  await mail('ava'); await mail('ben');
  await sleep(900);
  await drain();
  eq([count('ava'), count('ben')], [0, 0], 'off: mail waits, and the board sends nothing');
  let r = await auto({ channel: CH, agent: 'ava', on: true, period: 60 });
  eq([r.status, r.body.changed, r.body.results[0].on, r.body.results[0].period], [200, ['ava'], true, 60], 'on, with its interval, answered for the agent');
  assert(await until(() => count('ava') === 1), 'on, idle, mail waiting: the board sends the nudge itself');
  eq(sent.get('ava')[0], autoText({ unread: 1, tasks: 0 }), 'in words that say what waits and what to do');
  f = await fl();
  eq([on(f, 'ava').nudge.due, on(f, 'ben').nudge.due, f.needs.filter((n) => n.type === 'nudge').map((n) => n.agent).sort(), on(f, 'ava').autopilot.sent, typeof on(f, 'ava').autopilot.last_at],
    [true, true, ['ava', 'ben'], 1, 'string'], 'Autopilot changes nobody\'s Needs you (0.17.3, costmo): an agent on it with mail waiting is due and on the list, as one that is off is, even just after Autopilot nudged it');
  await sleep(MIN * 0.5);
  await drain();
  eq(count('ava'), 1, 'not again inside its interval');
  assert(await until(() => count('ava') === 2, MIN * 2), 'again once the interval has passed and the mail is still unread');
  await mail('ava', 'more for ava');
  assert(await until(() => count('ava') === 3, MIN * 2), 'new mail is nudged for too, an interval on');
  await readAll('ava');
  const had = count('ava');
  await sleep(MIN * 1.6);
  await drain();
  eq(count('ava'), had, 'mail read: nothing waiting, nothing sent');

  console.log('\nidle, asking, running');
  await auto({ channel: CH, on: true, agents: ['cal', 'dot', 'eve'], period: 60 });
  await hostEvent({ type: 'state', channel: CH, agent: 'cal', state: 'working' });
  // The host's own ask: on a desk whose Claude Code the host runs, a hook
  // raises no prompt (hostAsks).
  const ASK = { type: 'ask', channel: CH, agent: 'eve', session_id: 'sdk-eve', request_id: 'ask-eve-1', kind: 'permission', tool: 'Bash', tool_input: { command: 'ls' }, summary: 'Bash: ls', options: [{ n: 1, text: 'Yes' }, { n: 2, text: 'No' }] };
  await hostEvent(ASK);
  await mail('cal'); await mail('dot'); await mail('eve');
  await sleep(MIN * 1.5);
  await drain();
  eq([count('cal'), count('dot'), count('eve')], [1, 0, 0], 'a working agent with new work is nudged once, mid-turn; never one with no Claude Code running, never one that asks');
  await mail('cal', 'a correction while it works');
  await sleep(MIN * 1.5);
  await drain();
  eq(count('cal'), 1, 'and new mail in the same working spell sends nothing more');
  await hostEvent({ type: 'state', channel: CH, agent: 'cal', state: 'idle' });
  assert(await until(() => count('cal') === 2, MIN * 0.5), 'its turn over with the correction still unread, it is nudged again at once, not an interval on (it was never nudged for that mail)');
  await hostEvent({ type: 'state', channel: CH, agent: 'cal', state: 'working' });
  await mail('cal', 'one more, in a new working spell');
  assert(await until(() => count('cal') === 3, MIN * 3), 'a new working spell takes one nudge for new work again');
  await hostEvent({ type: 'state', channel: CH, agent: 'cal', state: 'idle' });
  await hostEvent({ ...ASK, gone: true });
  assert(await until(() => count('eve') === 1), 'the question answered, that one is too');
  await readAll('cal'); await readAll('eve'); await readAll('dot');

  console.log('\nstale: nudged for the same work, nothing changed');
  await mail('ava', 'never read');
  assert(await until(() => count('ava') === had + 3, MIN * 6), 'three nudges for the same unread message');
  assert(await until(async () => !!on(await fl(), 'ava').autopilot.paused, MIN * 3), 'then it pauses itself');
  f = await fl();
  eq([on(f, 'ava').autopilot.paused.code, on(f, 'ava').autopilot.paused.count, on(f, 'ava').autopilot.paused.reason, on(f, 'ava').autopilot.on], ['stale', 3, 'Paused. Nudged 3 times about the same work and nothing changed.', true], 'paused, with its code, count and sentence; still on');
  const row = f.needs.find((n) => n.agent === 'ava');
  eq([on(f, 'ava').nudge.due || !!on(f, 'ava').nudge.nudged_at, row?.autopilot_paused?.code, f.channels.find((c) => c.channel === CH).autopilot.paused], [true, 'stale', 1], 'a paused agent needs you again: on Needs you with why, counted on its team');
  await sleep(MIN * 1.5);
  await drain();
  eq(count('ava'), had + 3, 'and paused, it is sent nothing more');
  r = await op('/api/floor/nudge', { channel: CH, agent: 'ava' });
  f = await fl();
  eq([r.status, on(f, 'ava').autopilot.paused, on(f, 'ava').autopilot.on], [200, null, true], 'its bell, rung by its operator, nudges it and resumes its auto-nudge: one action');
  await readAll('ava');
  // 0.17.5 (costmo, 2026-12-03: "an operator's message to an agent resumes
  // it from any pause"): any words from its operator, not only the bell's.
  await mail('ava', 'never read either');
  assert(await until(async () => on(await fl(), 'ava').autopilot.paused?.code === 'stale', MIN * 9), 'the fixture: paused stale again');
  r = await op('/api/floor/chat', { channel: CH, agent: 'ava', text: 'look at the board, please' });
  eq([r.status, on(await fl(), 'ava').autopilot.paused], [200, null], 'a message typed to it by its operator resumes it too, from stale');
  assert(JSON.stringify(await activity()).includes('resumed by a message'), 'said in the activity feed as a message');
  await readAll('ava');

  console.log('\na team and a meeting, in bulk');
  r = await auto({ channel: CH, on: false });
  eq([r.body.on, r.body.changed.sort(), (await fl()).channels.find((c) => c.channel === CH).autopilot], [false, ['ava', 'cal', 'dot', 'eve'], { on: 0, paused: 0, of: 5 }], 'a whole team off, in one call, saying who changed');
  r = await auto({ channel: CH, on: true });
  eq([r.body.changed.length, (await fl()).channels.find((c) => c.channel === CH).autopilot.on, on(await fl(), 'ava').autopilot.period, on(await fl(), 'ben').autopilot.period], [5, 5, 60, 300], 'a whole team on: each at the interval it last had, 5 min if never set');
  r = await auto({ channel: CH, on: false, agents: ['ben', 'dot', 'nobody'] });
  eq([r.body.changed, r.body.results.map((x) => x.code ?? null)], [['ben', 'dot'], [null, null, 'not_on_floor']], 'select members: the ones named, each answered');
  r = await auto({ channel: CH, agent: 'ben', period: 900 });
  eq([r.body.results[0].on, r.body.results[0].period, r.body.changed], [false, 900, ['ben']], 'the interval alone changes the interval and turns nothing on');
  const room = (await op('/api/floor/meeting', { channel: CH, agents: ['ben', 'cal'], hold: true })).body.room;
  r = await auto({ id: room.id, on: true });
  f = await fl();
  eq([r.body.changed, f.meetings.find((m) => m.id === room.id).autopilot], [['ben'], { on: ['ben', 'cal'], paused: [], of: 2 }], 'a meeting: everyone in it, and the meeting says who is on');
  r = await auto({ id: room.id, on: false, agents: ['cal', 'ava'] });
  eq([r.body.changed, r.body.results.map((x) => x.code ?? null)], [['cal'], [null, 'not_in_meeting']], 'select members of a meeting; an agent not in it is said');
  await op('/api/floor/meeting/end', { id: room.id, final: true });
  const acts = JSON.stringify(await activity());
  eq(['autopilot.on', 'autopilot.off', 'autopilot.pause', 'autopilot.resume', 'autopilot.period'].filter((k) => !acts.includes(k)), [], 'every on, off, pause, resume and interval change is in the activity feed');

  console.log('\nrunaway: nudges without the operator');
  await auto({ channel: CH, on: false });
  await auto({ channel: CH, agent: 'cal', on: true, period: 60 });
  const c0 = count('cal');
  for (let i = 1; i <= 5; i++) {
    await mail('cal', `round ${i}`);
    assert(await until(() => count('cal') === c0 + i, MIN * 3), `nudge ${i} for new work, nobody touching the floor`);
  }
  await mail('cal', 'round 6');
  assert(await until(async () => on(await fl(), 'cal').autopilot.paused?.code === 'runaway', MIN * 3), 'after its budget (5 on this board, 50 on a real one) it pauses itself: runaway');
  eq([on(await fl(), 'cal').autopilot.paused.count, count('cal')], [5, c0 + 5], 'with the count, and the sixth is not sent');
  // The operator coming back lifts runaway too (costmo, 2026-12-03, by
  // dialog: "Keep, lift on return"): any act, here one on another floor.
  eq((await op('/api/admin/desk/show', { channel: 'elsewhere', agent: 'nobody-here' })).status < 400, true, 'the fixture: an operator act the board takes, on another floor');
  eq(on(await fl(), 'cal').autopilot.paused, null, 'any act of the operator\'s resumes an agent paused runaway');
  assert(await until(() => count('cal') === c0 + 6, MIN * 3), 'and resumed, it is nudged again');
  for (let i = 2; i <= 5; i++) {
    await mail('cal', `again ${i}`);
    await until(() => count('cal') === c0 + 5 + i, MIN * 3);
  }
  await mail('cal', 'again 6');
  assert(await until(async () => on(await fl(), 'cal').autopilot.paused?.code === 'runaway', MIN * 3), 'the fixture: with nobody touching the floor again, it pauses runaway again after its budget');
  r = await auto({ channel: CH, on: true, paused_only: true });
  eq([r.body.changed, on(await fl(), 'ava').autopilot.on], [['cal'], false], '"Resume n paused" resumes the paused and turns on nobody that was off');
  const c1 = count('cal');
  assert(await until(() => count('cal') === c1 + 1, MIN * 3), 'and resumed, it is nudged again');
  await readAll('cal');

  console.log('\nNudge all reaches an agent on Autopilot (0.17.3)');
  // costmo, 2026-12-02: "When autopilot is on, I want for the nudge all
  // button to still function so that the operator can nudge without
  // waiting". Autopilot's own nudge just went out, so cal is inside the
  // quiet time; that quiet is Autopilot's, and keeps no press off it.
  for (const a of ['ava', 'ben', 'dot', 'eve']) await readAll(a);
  await mail('cal', 'for a press');
  const c2 = count('cal');
  assert(await until(() => count('cal') === c2 + 1, MIN * 3), 'the fixture: Autopilot nudges cal for its new mail, and nobody else on its floor has any');
  f = await fl();
  eq([on(f, 'cal').nudge.due, on(f, 'cal').nudge.in_all, f.needs.some((n) => n.agent === 'cal' && n.type === 'nudge'), f.channels.find((c) => c.channel === CH).nudges, f.channels.find((c) => c.channel === CH).nudge_all, f.capabilities.includes('nudge_all')],
    [true, true, true, 1, 1, true], 'just after Autopilot nudged it, an agent is still due and on Needs you, and a press on Nudge all reaches it (nudges and nudge_all agree)');
  const o0 = count('other:cal');
  r = await op('/api/floor/nudge', { channel: CH });
  await drain();
  eq([r.status, r.body.nudged, count('other:cal')], [200, ['cal'], o0 + 1], 'Nudge all on its floor sends to it at once, though Autopilot nudged it a moment ago');
  r = await op('/api/floor/nudge', { channel: CH });
  eq(r.body.none, true, 'a second press inside the quiet time after the operator\'s own nudge sends nothing, as for any agent');
  await readAll('cal');

  console.log('\nput away, restarted, away');
  await auto({ channel: CH, agent: 'ava', on: true });
  await op('/api/admin/desk/hide', { channel: CH, agent: 'ava' });
  assert(await until(async () => on(await fl(), 'ava').autopilot.on === false), 'a desk hidden turns its auto-nudge off');
  // A team's Everyone and its count leave a hidden desk out (QA, #75 F5:
  // it was turned on, then off at the next look, two feed rows a press).
  r = await auto({ channel: CH, on: true });
  f = await fl();
  eq([r.body.changed.includes('ava'), on(f, 'ava').autopilot.on, f.channels.find((c) => c.channel === CH).autopilot.of], [false, false, 4], 'a team-wide on leaves the hidden desk alone, and the team\'s count is of its drawn agents');
  await auto({ channel: CH, on: false });
  await auto({ channel: CH, agent: 'cal', on: true });
  await op('/api/admin/desk/show', { channel: CH, agent: 'ava' });
  // And a floor archived (QA, #75 F3: held by the pure rule alone).
  await auto({ channel: CH, agent: 'ava', on: true });
  await op('/api/admin/channel/archive', { channel: CH });
  assert(await until(async () => on(await fl(), 'ava').autopilot.on === false), 'a floor archived turns its agents\' auto-nudge off');
  await op('/api/admin/channel/unarchive', { channel: CH });
  await auto({ channel: CH, agent: 'cal', on: true }); // the archive turned cal's off too; the rows after read it on
  assert(JSON.stringify(await activity()).includes('turned off: its floor was archived'), 'and says so in the activity feed');
  await auto({ channel: CH, agent: 'eve', on: true, period: 1800 });
  server.kill('SIGTERM');
  await sleep(600);
  // An hour of the away setting is 4 s on this board (ORCH_AUTOPILOT_HOUR_MS).
  server = startServer({ ORCH_AUTOPILOT_HOUR_MS: '4000', ORCH_WAKE_AFTER_MS: '300' });
  server.stderr.on('data', (c) => { log += c; });
  assert(await waitHealthy(), 'the board restarted on the same database');
  await register();
  f = await fl();
  eq([on(f, 'eve').autopilot.on, on(f, 'eve').autopilot.period, on(f, 'cal').autopilot.on, on(f, 'ben').autopilot.period], [true, 1800, true, 900], 'on, off and each interval survive a restart of the board');
  // An asleep agent with work is the wake's to start, in auto-nudge's
  // words when its auto-nudge is on (dot), in the wake's own when off (ben).
  await register(['ava', 'cal', 'eve']);
  await auto({ channel: CH, agent: 'ben', on: false });
  await auto({ channel: CH, agent: 'dot', on: true });
  await mail('dot', 'while asleep'); await mail('ben', 'while asleep');
  assert(await until(() => woken.has('dot') && woken.has('ben'), 6000), 'the floor wakes both asleep agents for their mail');
  eq([woken.get('dot') === autoText({ unread: 1, tasks: 0 }), String(woken.get('ben')).startsWith('nudge — the floor woke you: ')], [true, true],
    'the one on auto-nudge is started with auto-nudge\'s words (the operator may not be reading); the other with the wake\'s own');
  f = await fl();
  eq([on(f, 'dot').autopilot.sent, typeof on(f, 'dot').autopilot.last_at, on(f, 'ben').autopilot.sent], [1, 'string', 0], 'and the start is on its record: sent 1, with when (the list says "nudged", not "nothing sent yet")');
  // Up and idle now, its mail still unread (dot's interval is 1.2 s here).
  await register(['ava', 'ben', 'cal', 'dot', 'eve']);
  await sleep(800);
  await drain();
  eq((sent.get('dot') ?? []).filter((x) => x === woken.get('dot')).length, 1, 'and that wake counts as its nudge: it is not nudged again inside its interval once it is up');
  // 0.17.5: the away pause is a board setting, Never by default (costmo,
  // 2026-12-03). Never: nothing pauses however long nobody is here.
  // The fixture: dot reads its mail, or it would be nudged through the waits
  // below and pause stale, which is not what these rows are about.
  await readAll('dot');
  f = await fl();
  eq([f.autopilot.away_hours, (await fetch(`${HOST}/api/state`).then((x) => x.json())).autopilot], [0, { away_hours: 0, stale: 3, runaway: 5 }], 'the away setting is Never to begin with, on /api/floor and on /api/state with the guards Settings\' help line names');
  await sleep(6000);
  f = await fl();
  eq(['cal', 'dot', 'eve'].map((a) => on(f, a).autopilot.on && on(f, a).autopilot.paused), [null, null, null], 'set to Never, nobody is paused after more than an "hour" with no operator');
  eq([(await op('/api/admin/autopilot', {})).body.code, (await op('/api/admin/autopilot', { away_hours: 49 })).body.code, (await op('/api/admin/autopilot', { away_hours: 1.5 })).body.code, (await op('/api/admin/autopilot', { away_hours: -1 })).body.code],
    ['bad_away_hours', 'bad_away_hours', 'bad_away_hours', 'bad_away_hours'], 'the setting takes a whole number of hours from 0 to 48, nothing else');
  // QA, 0.17.5 round (I8/I9): Number() took each of these as an hour count.
  {
    const odd = [true, [], '', ' 2 ', '0x2', '3', [2], false, null];
    const codes = [];
    for (const v of odd) codes.push((await op('/api/admin/autopilot', { away_hours: v })).body.code ?? null);
    eq(codes, odd.map(() => 'bad_away_hours'), 'a value that is not a JSON number is refused: true, [], "", " 2 ", "0x2", "3", [2], false, null');
    eq((await fl()).autopilot.away_hours, 0, 'and the setting is still Never after them');
    const top = await op('/api/admin/autopilot', { away_hours: 48 });
    eq([top.status, top.body.away_hours, (await fl()).autopilot.away_hours], [200, 48, 48], '48, the top of the range, is taken and read back as 48');
    eq((await op('/api/admin/autopilot', { away_hours: 0 })).body.away_hours, 0, 'the fixture: back to Never');
  }
  r = await op('/api/admin/autopilot', { away_hours: 1 });
  eq([r.status, r.body.away_hours, r.body.changed, (await fl()).autopilot.away_hours], [200, 1, true, 1], 'set to 1 hour, said back and on the payload');
  assert(JSON.stringify(await activity('(server)')).includes('pause when nobody is here for 1 hour'), 'and the change is in the activity feed');
  assert(await until(async () => on(await fl(), 'eve').autopilot.paused?.code === 'away', 9000), 'with nothing from an operator for the away time, every one that is on pauses: away');
  eq(on(await fl(), 'eve').autopilot.paused.reason, 'Paused. You were away for 1 hour.', 'in the board\'s sentence, with the setting\'s hours');
  // The operator coming back ends it (costmo, 2026-12-03: a morning of
  // resuming agents by hand). Any act the board takes from him.
  eq((await op('/api/admin/desk/show', { channel: CH, agent: 'nobody-here' })).status < 400, true, 'the fixture: an operator act the board takes (Show on a desk)');
  f = await fl();
  eq(['cal', 'dot', 'eve'].map((a) => on(f, a).autopilot.paused), [null, null, null], 'any act of the operator\'s resumes every agent paused away, with no Resume pressed');
  assert(JSON.stringify(await activity()).includes('resumed: you are back'), 'each resume is in the activity feed');
  assert(await until(async () => on(await fl(), 'eve').autopilot.paused?.code === 'away', 9000), 'the fixture: and with nothing after it, the team pauses again');
  r = await auto({ channel: CH, on: true, paused_only: true });
  eq(r.body.changed.sort(), ['cal', 'dot', 'eve'], 'and one call brings the team back');
  // Any act of the operator's counts, not a chat or the Autopilot route
  // alone (QA, #75 F6): here a Mark read on the board, midway through the
  // away time, keeps the team going past it.
  await sleep(2500);
  eq((await op('/api/admin/desk/show', { channel: CH, agent: 'nobody-here' })).status < 400, true, 'the fixture: an operator act the board takes (Show on a desk)');
  await sleep(2500);
  eq(on(await fl(), 'eve').autopilot.paused, null, 'any act the board takes from the operator holds the away pause off, past the time since the last Autopilot change');
  assert(await until(async () => on(await fl(), 'eve').autopilot.paused?.code === 'away', 9000), 'and with nothing after it, the team pauses as before');
  // A request the board refused is nobody's act (0.17.4, QA's carry-over):
  // a 4xx midway through the away time does not hold the pause off.
  r = await auto({ channel: CH, on: true, paused_only: true });
  eq(r.body.changed.sort(), ['cal', 'dot', 'eve'], 'the fixture: the team is back (the Autopilot route is the operator, so the away time starts again)');
  await sleep(2500);
  eq((await op('/api/floor/chat', { channel: CH })).status, 400, 'the fixture: a POST the board refuses (no agent named)');
  assert(await until(async () => on(await fl(), 'eve').autopilot.paused?.code === 'away', 2400), 'and the team pauses on the away time counted from the resume, not from the refused request');
  // An upgrade from 0.17.4 (or the setting written back to Never): agents
  // paused away under the old 8 h rule resume at the next look, with no
  // operator act. Written straight into the database, so no route counts.
  {
    const { default: Database } = await import('better-sqlite3');
    const db = new Database(DB_PATH);
    db.prepare("UPDATE settings SET value = '0' WHERE key = 'autopilot.away_hours'").run();
    db.close();
  }
  assert(await until(async () => { const g = await fl(); return ['cal', 'dot', 'eve'].every((a) => on(g, a).autopilot.on && !on(g, a).autopilot.paused); }, 3000), 'set to Never, an agent paused away is resumed at the next look, with nobody back');
  assert(JSON.stringify(await activity()).includes('resumed: Autopilot no longer pauses while you are away'), 'and says why in the activity feed');
  // QA, 0.17.5 round (I8): a stored value that is not a JSON number (a
  // string, as Number() took it) reads as Never on every payload.
  {
    const { default: Database } = await import('better-sqlite3');
    const db = new Database(DB_PATH);
    db.prepare(`UPDATE settings SET value = '"2"' WHERE key = 'autopilot.away_hours'`).run();
    db.close();
    eq([(await fl()).autopilot.away_hours, (await fetch(`${HOST}/api/state`).then((x) => x.json())).autopilot.away_hours], [0, 0], 'a stored "2" (a string) reads as Never on /api/floor and /api/state');
    const db2 = new Database(DB_PATH);
    db2.prepare("UPDATE settings SET value = '0' WHERE key = 'autopilot.away_hours'").run();
    db2.close();
  }

  console.log('\none host, two agents due: spaced, and shared (QA, #75 F2)');
  // The rest of the suite runs with the spacing at 0; here it is 2 s, and
  // each agent's interval (1.2 s) is shorter than it, so without the order
  // the first agent in the table could take every slot.
  server.kill('SIGTERM');
  await sleep(600);
  server = startServer({ ORCH_WAKE_SPACING_MS: '2000' });
  server.stderr.on('data', (c) => { log += c; });
  assert(await waitHealthy(), 'the board restarted with a 2 s spacing a host');
  await register(['ava', 'ben', 'cal', 'dot', 'eve']);
  await auto({ channel: CH, on: false });
  for (const a of ['ava', 'ben', 'cal', 'dot', 'eve']) await readAll(a);
  await drain();
  await auto({ channel: CH, agents: ['ava', 'cal'], on: true, period: 60 });
  // Who and when are the board's own: `last_ms` is the moment it judged the
  // spacing by, and a trigger keeps each one, since the next nudge writes over
  // it. Timed by this loop's looks, a first nudge seen late read as 1,775 ms at
  // a load of 90 (OR-146).
  const { default: Database } = await import('better-sqlite3');
  const book = new Database(DB_PATH);
  book.exec(`CREATE TABLE test_nudges (agent TEXT, at INTEGER);
    CREATE TRIGGER test_nudged AFTER UPDATE OF sent ON desk_autopilot WHEN NEW.sent > OLD.sent
    BEGIN INSERT INTO test_nudges VALUES (NEW.agent, NEW.last_ms); END`);
  await mail('ava', 'spaced'); await mail('cal', 'spaced');
  const nudges = () => book.prepare('SELECT agent, at FROM test_nudges ORDER BY rowid LIMIT 2').all();
  await until(() => nudges().length === 2, 20000);
  const [first, second] = nudges();
  eq([first?.agent, second?.agent].sort(), ['ava', 'cal'], 'the first two auto-nudges on one host go one to each agent due, not both to the first in the table');
  assert(second?.at - first?.at >= 2000, `and the second waits out the host's spacing (${second?.at - first?.at} ms apart, 2000 set)`);
  book.exec('DROP TRIGGER test_nudged; DROP TABLE test_nudges');
  book.close();

  console.log('\na usage limit: nothing sent until it resets, then the agent is restarted (0.20.0)');
  {
    await auto({ channel: CH, on: false });
    for (const a of ['ava', 'ben', 'cal', 'dot', 'eve']) await readAll(a);
    await drain();
    const limits = (a) => (sent.get(a) ?? []).filter((t) => t === limitText()).length;
    const hit = (a, ms) => hostEvent({ type: 'turn', channel: CH, agent: a, session_id: `sdk-${a}`, role: 'error', text: 'You\'ve hit your 5-hour limit · resets 7:10pm (America/Los_Angeles)', at: new Date().toISOString(), uuid: `lim-${a}-${ms}`, limit: { resets_at: new Date(Date.now() + ms).toISOString(), type: 'five_hour' } });
    await hook('eve', 'SessionStart'); await hook('cal', 'SessionStart');
    await auto({ channel: CH, agents: ['eve', 'cal'], on: true, period: 60 });
    const c0 = count('eve');
    await hit('eve', 3000);
    const until3 = Date.now() + 3000;
    await mail('eve', 'while eve waits out its limit');
    let fe = on(await fl(), 'eve');
    eq([fe.session?.awaiting_kind, fe.session?.awaiting_code, Math.abs(Date.parse(fe.session?.limit_resets_at) - until3) < 1500, (await fl()).needs.some((n) => n.agent === 'eve' && n.type === 'error')],
      ['error', 'api_error', true, true], 'the limit stands as the desk\'s error, coded api_error as before, with when it resets beside it, and on Needs you');
    await sleep(1800);
    await drain();
    eq([count('eve') - c0, on(await fl(), 'eve').autopilot.paused], [0, null], 'nothing is sent into the limit, mail waiting or not, and nothing is paused');
    const before = count('eve');
    eq(limits('eve'), 0, 'no restart before the reset');
    assert(await until(() => limits('eve') === 1, 6000), 'once the limit has reset, the board restarts the agent itself');
    assert(Date.now() >= until3, `and not before the reset (${Date.now() - until3} ms after it)`);
    eq(count('eve') - before >= 1, true, 'as one of Autopilot\'s nudges');
    // Past this board's 2 s between two sends to one host, or a loop is not seen.
    await sleep(4500);
    await drain();
    eq(limits('eve'), 1, 'once: a limit still standing on the same reset is not restarted on a loop');
    // With nothing waiting on the board: the work a limit cut is still restarted.
    await hit('cal', 600);
    eq(on(await fl(), 'cal').board.unread, 0, 'an agent with no mail waiting');
    assert(await until(() => limits('cal') === 1, 6000), 'is restarted after its limit too');
    await hostEvent({ type: 'state', channel: CH, agent: 'cal', state: 'working' });
    await hostEvent({ type: 'state', channel: CH, agent: 'cal', state: 'idle' });
    const fc = on(await fl(), 'cal');
    eq([fc.session?.awaiting_kind ?? null, fc.session?.limit_resets_at ?? null], [null, null], 'and the turn that starts ends the error and its reset');
    // The app quit on a limit (desktop-dev's walk of tree 1): every Claude
    // Code ends, the error goes with its session, and the reset is kept.
    await hit('eve', 1500);
    await hook('eve', 'SessionEnd');
    const fq = on(await fl(), 'eve');
    eq([fq.session?.awaiting_kind ?? null, typeof fq.session?.limit_resets_at], [null, 'string'], 'a Claude Code that ends on its limit leaves no error, and the reset stays');
    const l0 = limits('eve');
    assert(await until(() => limits('eve') === l0 + 1, 6000), 'and the agent is restarted after it all the same');
    await hostEvent({ type: 'state', channel: CH, agent: 'eve', state: 'working' });
    eq(on(await fl(), 'eve').session?.limit_resets_at ?? null, null, 'the turn that starts ends the reset on an ended conversation too');
    await hostEvent({ type: 'state', channel: CH, agent: 'eve', state: 'idle' });
    // The app opened again before the reset: the conversation is resumed
    // under its own id, and its Claude Code starting is no turn.
    await hit('cal', 1500);
    await hook('cal', 'SessionEnd');
    await hook('cal', 'SessionStart', { source: 'resume' });
    eq(typeof on(await fl(), 'cal').session?.limit_resets_at, 'string', 'the reset stays when the conversation is resumed before it');
    const l1 = limits('cal');
    assert(await until(() => limits('cal') === l1 + 1, 6000), 'and that agent is restarted after it');
    // Autopilot off: the board restarts nothing.
    await hit('ben', 400);
    await sleep(2000);
    await drain();
    eq(limits('ben'), 0, 'an agent whose Autopilot is off is not restarted');
    // No Claude Code running and mail waiting: the wake (wakeDue) started it
    // into the limit a minute on, and never again for that mail.
    server.kill('SIGTERM');
    await sleep(600);
    server = startServer({ ORCH_WAKE_AFTER_MS: '300' });
    server.stderr.on('data', (c) => { log += c; });
    assert(await waitHealthy(), 'the board restarted with a short wake');
    await register(['ava', 'cal']);
    for (const a of ['ava', 'ben', 'cal', 'dot', 'eve']) await readAll(a);
    await drain();
    await auto({ channel: CH, agent: 'cal', on: false });
    await hit('ben', 2500); await hit('eve', 2500);
    const until4 = Date.now() + 2500;
    await mail('ben', 'waits out the limit'); await mail('eve', 'waits out the limit');
    const all = (a) => count(a) + (sent.get(`other:${a}`) ?? []).length;
    const [b0, e0] = [all('ben'), all('eve')];
    while (Date.now() < until4 - 300) { await drain(); await sleep(80); }
    eq([all('ben') - b0, all('eve') - e0], [0, 0], 'an agent with no Claude Code running is not started into its limit for its mail, Autopilot off or on');
    assert(await until(() => all('eve') === e0 + 1, 4000) && sent.get('eve').at(-1) === limitText(), 'after the reset, the one on Autopilot is restarted for its work');
    await register(['ava', 'cal', 'eve']); await readAll('eve');
    assert(await until(() => all('ben') === b0 + 1, 4000), 'and the other is started for its mail');
    await register(['ava', 'cal', 'eve', 'ben']); await readAll('ben');
    await sleep(1500); await drain();
    eq([all('ben') - b0, all('eve') - e0], [1, 1], 'each once');
    // An older conversation nothing ever ended beside the limited one, which
    // ended with the app: the floor shows the older, and the reset is the
    // desk's (desktop-dev's walk of tree 4: started 72 s before its reset).
    await auto({ channel: CH, agent: 'ava', on: true, period: 60 }); await auto({ channel: CH, agent: 'dot', on: false });
    await register(['cal']);
    for (const a of ['ava', 'dot']) { await hook(a, 'SessionStart', { session_id: `old-${a}` }); await hook(a, 'SessionStart'); }
    await hit('ava', 2500); await hit('dot', 2500);
    const until5 = Date.now() + 2500;
    for (const a of ['ava', 'dot']) { await hook(a, 'SessionEnd'); await mail(a, 'waits out the limit'); }
    const [a0, d0] = [all('ava'), all('dot')];
    const fs = await fl();
    eq(['ava', 'dot'].map((a) => [on(fs, a).session?.session_id, typeof on(fs, a).session?.limit_resets_at]), [['old-ava', 'string'], ['old-dot', 'string']], 'an older conversation never ended is the one shown, and the desk still says when its limit resets');
    // A dismissal ends the limit on every conversation of the desk.
    await hook('cal', 'SessionStart', { session_id: 'old-cal' }); await hook('cal', 'SessionStart'); await hit('cal', 60_000);
    const resetOf = async (a) => typeof (on(await fl(), a).session?.limit_resets_at ?? null);
    await hook('cal', 'StopFailure', { error: 'rate_limit', last_assistant_message: 'You\'ve hit your 5-hour limit' });
    eq(await resetOf('cal'), 'string', 'the failure\'s own hook, landing after the transcript\'s record, leaves the reset');
    await hook('cal', 'SessionStart', { session_id: 'editor-1' }); await hook('cal', 'UserPromptSubmit', { session_id: 'editor-1', prompt: 'hello' });
    await hook('cal', 'SessionEnd', { session_id: 'editor-1', reason: 'clear' }); await hook('cal', 'SessionStart', { session_id: 'editor-2', source: 'clear' });
    await hook('cal', 'SessionEnd', { session_id: 'editor-2' });
    eq(await resetOf('cal'), 'string', 'an editor in its folder prompted, and cleared, leaves it too');
    // Another conversation newer than the limited one when it is dismissed.
    await sleep(1100); await hook('cal', 'UserPromptSubmit', { session_id: 'old-cal', prompt: 'hello' });
    const dkey = (await fl()).needs.find((n) => n.agent === 'cal' && n.type === 'error')?.key;
    await op('/api/floor/needs/read', { keys: [dkey] });
    eq([typeof dkey, on(await fl(), 'cal').session?.limit_resets_at ?? null], ['string', null], 'a limit dismissed is waited out no more');
    while (Date.now() < until5 - 300) { await drain(); await sleep(80); }
    eq([all('ava') - a0, all('dot') - d0], [0, 0], 'and neither is started into it, Autopilot on or off');
    assert(await until(() => all('ava') === a0 + 1, 4000) && sent.get('ava').at(-1) === limitText(), 'after the reset, the one on Autopilot is restarted for its work');
    await register(['cal', 'ava']); await readAll('ava');
    assert(await until(() => all('dot') === d0 + 1, 4000), 'and the other is started for its mail');
    // A conversation started fresh has no work a limit cut short.
    await register(['ava', 'ben', 'cal', 'dot', 'eve']);
    for (const a of ['ben', 'dot', 'eve']) { await hook(a, 'SessionStart'); await hostEvent({ type: 'state', channel: CH, agent: a, state: 'idle' }); await hit(a, 60_000); }
    const was = [await resetOf('ben'), await resetOf('dot'), await resetOf('eve')];
    const kept = await op('/api/floor/reopen', { channel: CH, agent: 'ben', session_id: '11111111-2222-4333-8444-555555555555' });
    const resumed = await resetOf('ben');
    const one = await op('/api/floor/reopen', { channel: CH, agent: 'ben' });
    const several = await op('/api/floor/desks/new', { channel: CH, agents: ['dot'] });
    await hook('eve', 'SessionEnd', { reason: 'clear' }); await hook('eve', 'SessionStart', { session_id: 'eve-cleared', source: 'clear' });
    eq([was, kept.status, resumed], [['string', 'string', 'string'], 200, 'string'], 'the fixture: three on a limit, and a conversation resumed from the floor keeps the reset');
    eq([one.status, await resetOf('ben')], [200, 'object'], 'New session on one agent ends it');
    eq([several.status, await resetOf('dot')], [200, 'object'], 'and on several');
    eq(await resetOf('eve'), 'object', 'and /clear');
  }

  console.log('\na usage limit: the restart is remembered on disk, and nothing of the board\'s is sent into one (OR-6, OR-88, OR-31)');
  {
    const limits = (a) => (sent.get(a) ?? []).filter((t) => t === limitText()).length;
    const other = (a) => (sent.get(`other:${a}`) ?? []).length;
    const hit = (a, ms, resets = new Date(Date.now() + ms).toISOString()) => hostEvent({ type: 'turn', channel: CH, agent: a, session_id: `sdk-${a}`, role: 'error', text: 'You\'ve hit your 5-hour limit · resets 7:10pm (America/Los_Angeles)', at: new Date().toISOString(), uuid: `lim2-${a}-${ms}-${Date.now()}`, limit: { resets_at: resets, type: 'five_hour' } });
    const resetOf = async (a) => typeof (on(await fl(), a).session?.limit_resets_at ?? null);
    const turnOf = (a) => hostEvent({ type: 'state', channel: CH, agent: a, state: 'working', at: new Date().toISOString() }).then(() => hostEvent({ type: 'state', channel: CH, agent: a, state: 'idle', at: new Date().toISOString() }));
    const all = ['ava', 'ben', 'cal', 'dot', 'eve'];
    const reboot = async (more = {}) => {
      server.kill('SIGTERM');
      await sleep(600);
      server = startServer(more);
      server.stderr.on('data', (c) => { log += c; });
      const up = await waitHealthy();
      await register(all);
      return up;
    };
    assert(await reboot(), 'the board restarted as it began');
    await auto({ channel: CH, on: false });
    for (const a of all) { await readAll(a); await hook(a, 'SessionStart'); await hit(a, -5000); await turnOf(a); }
    await drain();
    eq(await Promise.all(all.map(resetOf)), all.map(() => 'object'), 'the fixture: nobody on a limit (a turn that starts after the reset ends it, as before)');

    // OR-6: the reset an agent was restarted for was a Map in the board's memory.
    await auto({ channel: CH, agent: 'eve', on: true, period: 60 });
    const e0 = limits('eve');
    await hit('eve', 500);
    assert(await until(() => limits('eve') === e0 + 1, 6000), 'the fixture: an agent restarted after its limit, and no turn from it since');
    assert(await reboot(), 'the board restarted');
    eq(await resetOf('eve'), 'string', 'the reset is still on its desk after the restart');
    await sleep(3000);
    await drain();
    eq(limits('eve') - e0, 1, 'and the restart is not sent a second time: what it was restarted for is on disk');
    await auto({ channel: CH, agent: 'eve', on: false });
    await auto({ channel: CH, agent: 'eve', on: true, period: 60 });
    await sleep(1500);
    await drain();
    eq(limits('eve') - e0, 1, 'nor after Autopilot is turned off and on');
    await turnOf('eve');
    eq(await resetOf('eve'), 'object', 'the turn that starts after the reset still ends it');

    // OR-88, the seconds between a message and its refusal: the turn's working
    // and idle reach the board before the limit's record does.
    await readAll('eve');
    await drain();
    await hit('eve', 5000);
    const until5 = Date.now() + 5000;
    await mail('eve', 'while eve stands on its limit');
    const c0 = count('eve');
    await hook('eve', 'UserPromptSubmit');
    await turnOf('eve');
    eq(await resetOf('eve'), 'string', 'a turn that starts before the reset does not empty it, by the hook or by the host\'s word');
    await hostEvent({ type: 'turn', channel: CH, agent: 'eve', session_id: 'sdk-eve', role: 'user', text: 'are you there?', at: new Date().toISOString(), uuid: `u-eve-${Date.now()}` });
    eq(await resetOf('eve'), 'string', 'nor do its operator\'s words, which the limit is about to refuse');
    await hook('eve', 'StopFailure', { error: 'rate_limit', last_assistant_message: 'You\'ve hit your 5-hour limit' });
    eq(await resetOf('eve'), 'string', 'nor the hook\'s word of the refusal, which names no reset and comes before the transcript\'s');
    await sleep(2200);
    await drain();
    eq([count('eve') - c0, Date.now() < until5], [0, true], 'so Autopilot sends nothing in the seconds before the refusal is read (it nudged into the limit there)');
    assert(await until(() => limits('eve') === e0 + 2, 9000) && Date.now() >= until5, 'and the restart still comes once, after the reset');
    await hit('eve', 60_000);
    await turnOf('eve');
    await hostEvent({ type: 'turn', channel: CH, agent: 'eve', session_id: 'sdk-eve', role: 'assistant', text: 'On I go.', at: new Date(Date.now() + 5).toISOString(), uuid: `a-eve-${Date.now()}` });
    eq(await resetOf('eve'), 'object', 'the agent going on before the reset (a limit lifted early) ends it');
    await auto({ channel: CH, on: false });
    await readAll('eve');

    // OR-88, the lead's mail and a room's notice: both were turns the limit refused.
    const room = (await op('/api/floor/meeting', { channel: CH, agents: ['ben', 'cal'], hold: true })).body.room;
    const led = await op('/api/floor/meeting/lead', { id: room.id, agent: 'ben' });
    assert(led.status === 200 && await until(() => (sent.get('other:ben') ?? []).some((t) => /You lead this meeting/.test(t)), 6000), 'the fixture: a meeting, its lead told it leads');
    await hit('ben', 3000);
    const until3 = Date.now() + 3000;
    const b0 = other('ben');
    await mcpCall('cal', 'send_message', { body: 'a question for the lead', to: 'ben' });
    await sleep(1500);
    await drain();
    eq(other('ben') - b0, 0, 'mail for a lead that stands on a usage limit is not passed into the limit');
    assert(await until(() => other('ben') === b0 + 1, 8000) && Date.now() >= until3 && /sent you, as this meeting's lead/.test(sent.get('other:ben').at(-1)), 'and is passed once the limit has reset');
    await hit('dot', 5000);
    const until3b = Date.now() + 5000;
    const [d0, a0] = [other('dot'), other('ava')];
    const room2 = (await op('/api/floor/meeting', { channel: CH, agents: ['dot', 'ava'], hold: true })).body.room;
    // A room's notices go at a look at the floor (sweep), so the row looks.
    assert(await until(async () => { await fl(); return other('ava') === a0 + 1; }, 4000), 'a room\'s notice reaches the agent that is on no limit');
    // Past the 2 s between two sweeps, or the wait is not seen.
    for (let i = 0; i < 5; i++) { await sleep(500); await fl(); }
    await drain();
    eq([other('dot') - d0, Date.now() < until3b], [0, true], 'and waits for the one that is');
    assert(await until(async () => { await fl(); return other('dot') === d0 + 1; }, 8000) && Date.now() >= until3b, 'until its limit has reset');
    for (const r of [room, room2]) await op('/api/floor/meeting/end', { id: r.id, final: true });

    // OR-31: a reset that names no zone is no reset.
    await turnOf('cal');
    await hit('cal', 0, '2031-01-01T03:00:00');
    const fz = on(await fl(), 'cal');
    eq([fz.session?.awaiting_kind, fz.session?.limit_resets_at ?? null], ['error', null], 'a limit whose reset names no zone stands as an error with no reset');
  }
} catch (err) {
  failures++;
  console.log(`  ✗ the suite threw: ${err.stack}`);
} finally {
  server.kill('SIGTERM');
  await sleep(200);
  rmDb(DB_PATH);
}
if (log.trim()) console.log(`\n[board stderr]\n${log.trim().split('\n').slice(-15).join('\n')}`);
console.log(failures ? `\nFAIL ❌ — ${failures} failure(s)` : '\nPASS ✅');
process.exit(failures ? 1 : 0);
