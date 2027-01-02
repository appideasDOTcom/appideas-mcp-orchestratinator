// End-to-end test for the operator surface: /api/admin/*, the retire/archive
// flags, and the audit trail they leave in the activity feed.
//
// The read-only dashboard is covered by smoke.mjs; this file only exercises the
// mutating half, including the parts that are meant to REFUSE — an admin
// endpoint that quietly accepts a cross-origin POST is the failure mode that
// matters here, so those assertions come first and are not optional.
//   npm run test:admin
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { rmSync } from 'node:fs';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const PORT = Number(process.env.ADMIN_TEST_PORT ?? 8897);
const DB_PATH = `./data/admin-${process.pid}.db`;
const HOST = `http://localhost:${PORT}`;
const MCP = `${HOST}/mcp`;
const CHANNEL = 'admin-test';
const KEY = 'admin-shared-secret';
const AUTH_HEADER = 'X-Orchestratinator-Key';

let failures = 0;
const assert = (cond, msg) => {
  console.log(`  ${cond ? '✓' : '✗'} ${msg}`);
  if (!cond) failures++;
};
const eq = (actual, expected, msg) => {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  console.log(`  ${ok ? '✓' : '✗'} ${msg}${ok ? '' : `  (got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)})`}`);
  if (!ok) failures++;
};

const parse = (res) => JSON.parse(res.content[0].text);
const call = (client, name, args = {}) => client.callTool({ name, arguments: args }).then(parse);

async function waitHealthy() {
  for (let i = 0; i < 50; i++) {
    try { if ((await fetch(`${HOST}/health`)).ok) return true; } catch { /* retry */ }
    await sleep(100);
  }
  return false;
}
async function makeClient(agent) {
  const transport = new StreamableHTTPClientTransport(new URL(MCP), {
    requestInit: { headers: { 'X-Channel': CHANNEL, 'X-Agent': agent, [AUTH_HEADER]: KEY } },
  });
  const client = new Client({ name: `admin-${agent}`, version: '0.0.0' });
  await client.connect(transport);
  return { client, transport };
}
const close = async (t) => { try { await t.close(); } catch { /* already gone */ } };
const rmDb = (p) => { for (const ext of ['', '-wal', '-shm']) { try { rmSync(p + ext); } catch { /* ignore */ } } };

const state = () => fetch(`${HOST}/api/state`).then((r) => r.json());
const activity = () => fetch(`${HOST}/api/activity?limit=500`).then((r) => r.json());
const chan = async (name = CHANNEL) => (await state()).channels.find((c) => c.channel === name) ?? null;
const agentOf = async (name) => {
  const c = await chan();
  return c?.agents.find((a) => a.agent === name) ?? null;
};

/**
 * POST an admin route.
 *
 * No credential: the dashboard has no sign-in, so adminGuard's only question is
 * whether the request came from somewhere else. A plain fetch with no Origin is
 * exactly what the page itself sends.
 */
const post = (path, body, { headers = {} } = {}) =>
  fetch(`${HOST}/api/admin/${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
const postJson = async (path, body, opts) => {
  const res = await post(path, body, opts);
  return { status: res.status, json: await res.json().catch(() => ({})) };
};

const server = spawn('node', ['src/server.js'], {
  env: {
    ...process.env,
    PORT: String(PORT),
    DB_PATH,
    // The key guards /mcp only — every agent below presents it. The dashboard and
    // its operator routes are open, which is what the guard block asserts.
    ORCH_AUTH_TOKEN: KEY,
    ORCH_AUTH_MODE: 'enforce',
    CLAIM_TTL_MINUTES: '15',
  },
  stdio: 'inherit',
});

let alpha;
let beta;

try {
  if (!(await waitHealthy())) throw new Error('server did not become healthy');
  console.log('server healthy\n');

  // --- seed a channel worth operating on ------------------------------------
  alpha = await makeClient('alpha');
  beta = await makeClient('beta');
  await call(alpha.client, 'set_contract', { key: 'iface.v1', value: { args: ['a'] } });
  await call(alpha.client, 'send_message', { body: 'broadcast one' });
  await call(alpha.client, 'send_message', { body: 'broadcast two' });
  await call(alpha.client, 'send_message', { to: 'beta', body: 'a direct one' });
  // A message with no body is refused in words, not filed as "null" with
  // sent: true (2026-11-22: two messages sent under the wrong field name).
  // Addressed to an agent of its own, so no other row's unread count moves.
  const gamma = await makeClient('gamma');
  const noBody = await call(alpha.client, 'send_message', { to: 'gamma', content: 'under the wrong name' });
  assert(noBody.sent === false && /"body"/.test(noBody.error ?? ''), `a send_message with no body is refused and names the field (${noBody.error})`);
  // The field the call did use, named (0.19.12: the SDK dropped it before the
  // tool ran, so every such call was told it "had none").
  assert(/and this call named "content" instead\.$/.test(noBody.error ?? ''), `and names the field the call used instead (${noBody.error})`);
  const bare = await call(alpha.client, 'send_message', { to: 'gamma' });
  assert(bare.sent === false && /and this call had none\.$/.test(bare.error ?? ''), `and a call with neither is told it had none (${bare.error})`);
  const both = await call(alpha.client, 'send_message', { to: 'delta', body: 'the words', content: 'and more' });
  eq([both.sent, both.to], [true, 'delta'], 'a call with a body is sent, whatever else it names');
  const blank = await call(alpha.client, 'send_message', { to: 'gamma', body: '   ' });
  assert(blank.sent === false, 'and so is one whose body is blank');
  eq((await call(gamma.client, 'poll_messages', { since: 0 })).messages.filter((m) => m.from === 'alpha' && m.to === 'gamma').length, 0, 'and nothing reaches the recipient');
  await gamma.client.close?.();
  const t1 = (await call(alpha.client, 'open_task', { title: 'unassigned work' })).id;
  const t2 = (await call(alpha.client, 'open_task', { title: 'beta work', assignee: 'beta' })).id;
  const t3 = (await call(alpha.client, 'open_task', { title: 'claimed work' })).id;
  await call(beta.client, 'claim_task', { id: t3 });

  console.log('guard: what must be refused');
  {
    // The whole guard, now that there is no dashboard credential to check. A page
    // on another origin can fire this request at the port; it must not be honoured,
    // or "open on my machine" quietly becomes "open to every site my browser loads".
    const foreignOrigin = await post(
      'agent/advance',
      { channel: CHANNEL, agent: 'beta', up_to_id: 1 },
      { headers: { origin: 'https://evil.example' } }
    );
    assert(foreignOrigin.status === 403, 'a write from a foreign Origin → 403');

    const crossSite = await post(
      'agent/advance',
      { channel: CHANNEL, agent: 'beta', up_to_id: 1 },
      { headers: { 'sec-fetch-site': 'cross-site' } }
    );
    assert(crossSite.status === 403, 'Sec-Fetch-Site: cross-site → 403');

    const sameOrigin = await post(
      'agent/advance',
      { channel: CHANNEL, agent: 'beta', up_to_id: 0 },
      { headers: { origin: HOST } }
    );
    assert(sameOrigin.status === 200, 'the same Origin is allowed through');

    // No Origin at all is curl, or a same-origin GET. Absence cannot be treated as
    // hostile, and on this build it is the ordinary case rather than a loophole.
    const noOrigin = await post('agent/advance', { channel: CHANNEL, agent: 'beta', up_to_id: 0 });
    assert(noOrigin.status === 200, 'a request with no Origin is allowed through');

    // The agent door is a separate question, and it is still locked.
    const mcp = await fetch(MCP, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }),
    });
    // 503, not 401: see mcpGuard (Claude Code remembers a 401 on an MCP
    // server as needs-auth for every board of that name on the computer).
    assert(mcp.status === 503 && /x-orchestratinator-key/.test((await mcp.json()).error?.message ?? ''), '/mcp still refuses a client with no shared secret, naming the header to send');
  }

  console.log('\nthe dashboard needs no credential');
  {
    const page = await fetch(`${HOST}/`);
    const html = await page.text();
    assert(page.status === 200, 'the board is served to a browser with nothing to present');
    assert(/api\/state/.test(html) || /app\.js/.test(html), 'and it is the dashboard, not a sign-in form');

    for (const gone of ['/api/session', '/api/admin/token', '/api/admin/users']) {
      const res = await fetch(`${HOST}${gone}`);
      assert(res.status === 404, `${gone} no longer exists`);
    }
    const login = await fetch(`${HOST}/api/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'costmo', password: 'whatever' }),
    });
    assert(login.status === 404, '/api/login no longer exists');
  }

  console.log('\nadvance a cursor (mark read)');
  {
    const before = await agentOf('beta');
    assert(before.unread === 3, `beta starts with 3 unread (got ${before.unread})`);
    assert(before.unread_max_id === 3, `and reports the id to advance to (got ${before.unread_max_id})`);

    const { status, json } = await postJson('agent/advance', {
      channel: CHANNEL, agent: 'beta', up_to_id: before.unread_max_id,
    });
    eq([status, json.cleared, json.unread], [200, 3, 0], 'advancing to that id clears all three');
    const after = await agentOf('beta');
    eq(after.unread, 0, 'the board agrees the mailbox is clear');

    // A stale dialog holding an old id must not be able to rewind the cursor and
    // resurrect messages the agent has already dealt with.
    await postJson('agent/advance', { channel: CHANNEL, agent: 'beta', up_to_id: 1 });
    eq((await agentOf('beta')).unread, 0, 'a lower up_to_id cannot rewind the cursor');

    // The agent's own view has to agree: nothing it already had is re-delivered.
    const reread = await call(beta.client, 'poll_messages', { since: 3 });
    eq(reread.count, 0, 'beta re-polling past the cursor sees nothing new');

    const unknown = await postJson('agent/advance', { channel: CHANNEL, agent: 'nobody', up_to_id: 1 });
    eq(unknown.status, 404, 'advancing an agent that does not exist → 404');
    const bad = await postJson('agent/advance', { channel: CHANNEL, agent: 'beta', up_to_id: -2 });
    eq(bad.status, 400, 'a negative up_to_id → 400');
  }

  console.log('\nclose and reassign tasks');
  {
    const closed = await postJson('task/close', { channel: CHANNEL, id: t1, note: 'obsolete' });
    eq([closed.status, closed.json.ok], [200, true], 'an unassigned open task closes');

    // The point of the reserved actor: operator cleanup must never read as an
    // agent finishing work.
    const feed = (await activity()).rows;
    const row = feed.find((r) => r.kind === 'task.done' && r.ref_id === t1);
    eq(row?.actor, 'operator', 'the closed task is attributed to "operator", not an agent');

    // A task another agent holds can be closed too — the MCP tool already allowed
    // this, and pretending otherwise here would just be a lie about ownership.
    const claimed = await postJson('task/close', { channel: CHANNEL, id: t3, note: 'abandoned' });
    eq(claimed.status, 200, "a task claimed by an agent can be closed");
    const feed2 = (await activity()).rows;
    eq(feed2.find((r) => r.kind === 'task.done' && r.ref_id === t3)?.actor, 'beta', 'and keeps its original claimant in the log');

    const again = await postJson('task/close', { channel: CHANNEL, id: t1 });
    eq(again.status, 404, 'closing an already-done task → 404');

    const re = await postJson('task/reassign', { channel: CHANNEL, id: t2, assignee: 'alpha' });
    eq([re.status, re.json.assignee], [200, 'alpha'], 'an open task can be reassigned');
    eq((await agentOf('alpha')).assigned_open, 1, 'and the new assignee now carries it');
    const un = await postJson('task/reassign', { channel: CHANNEL, id: t2, assignee: null });
    eq([un.status, un.json.assignee], [200, null], 'and can be put back in the unassigned pool');
    eq((await chan()).tasks.unassigned_open, 1, 'where the channel counts it as unassigned');

    // The dialog needs to be able to name a task, not just count it.
    const list = (await chan()).task_list;
    assert(list.some((t) => t.id === t2) && !list.some((t) => t.id === t1), 'task_list carries unfinished tasks only');
  }

  // Giving a message to another agent (the backlog dialog; 0.19.11: the
  // route had no row). It rewrites who a message is for, so the row reads
  // both ends and the admin log that makes it recoverable.
  console.log('\nreassign a message');
  {
    const sent = await call(alpha.client, 'send_message', { to: 'beta', body: 'for reassigning' });
    const before = (await agentOf('beta')).unread;
    const re = await postJson('message/reassign', { channel: CHANNEL, id: sent.id, to: 'alpha' });
    eq([re.status, re.json.ok, re.json.to, re.json.changes], [200, true, 'alpha', 1], 'a message can be given to another agent');
    eq((await agentOf('beta')).unread, before - 1, 'and is off the old addressee\'s unread');
    const row = (await activity()).rows.find((r) => r.kind === 'admin.message.reassign' && JSON.stringify(r).includes(`#${sent.id} was addressed to beta`));
    assert(!!row, `the admin log keeps who it was addressed to${row ? '' : ` (saw ${JSON.stringify((await activity()).rows.filter((r) => String(r.kind).includes('reassign')).slice(0, 3))})`}`);
    const all = await postJson('message/reassign', { channel: CHANNEL, id: sent.id, to: null });
    eq([all.status, all.json.to], [200, null], 'or to everyone');
    eq((await postJson('message/reassign', { channel: CHANNEL, id: sent.id, to: 'nobody' })).status, 404, 'to an agent not on the channel → 404');
    eq((await postJson('message/reassign', { channel: CHANNEL, id: 99999999, to: 'beta' })).status, 404, 'a message not on the channel → 404');
    eq((await postJson('message/reassign', { channel: CHANNEL, id: 'x', to: 'beta' })).status, 400, 'an id that is not a number → 400');
  }

  console.log('\nretire an agent');
  {
    await call(alpha.client, 'send_message', { to: 'beta', body: 'one more for the pile' });
    const before = await agentOf('beta');
    assert(before.unread > 0, 'beta has a backlog to clear');
    assert(before.sessions > 0, 'and a live session to close');

    const { status, json } = await postJson('agent/retire', { channel: CHANNEL, agent: 'beta' });
    assert(status === 200 && json.cleared === before.unread, `retiring clears the backlog (${json.cleared})`);
    assert(json.sessions_closed >= 1, `and closes the live session(s) (${json.sessions_closed})`);

    const c = await chan();
    assert(!c.agents.some((a) => a.agent === 'beta'), 'beta is off the visible board');
    const hidden = c.retired_agents.find((a) => a.agent === 'beta');
    assert(!!hidden && hidden.retired === true, 'but is reported in retired_agents, not dropped silently');
    eq((await state()).totals.retired_agents, 1, 'and is counted in the totals');

    // Removal is honest towards the agents too, not just the human: a retired
    // agent stops showing up as present on the channel.
    const present = await call(alpha.client, 'whoami');
    assert(!present.present.some((a) => a.agent === 'beta'), 'whoami no longer lists it as present');

    // The chosen semantic: a window that is really still alive comes back by
    // itself. This is the assertion that would catch a "sticky hide" regression.
    const revived = await makeClient('beta');
    await call(revived.client, 'whoami');
    await close(revived.transport);
    const c2 = await chan();
    assert(c2.agents.some((a) => a.agent === 'beta'), 'an agent that calls a tool again un-retires itself');
    eq(c2.retired_agents.length, 0, 'and is no longer listed as retired');
  }

  console.log('\nretire and restore by hand');
  {
    await postJson('agent/retire', { channel: CHANNEL, agent: 'alpha' });
    assert((await chan()).retired_agents.some((a) => a.agent === 'alpha'), 'alpha retired');
    const { status } = await postJson('agent/unretire', { channel: CHANNEL, agent: 'alpha' });
    eq(status, 200, 'unretire accepted');
    assert((await chan()).agents.some((a) => a.agent === 'alpha'), 'alpha is back on the board');
    const unknown = await postJson('agent/unretire', { channel: CHANNEL, agent: 'nobody' });
    eq(unknown.status, 404, 'unretiring an agent that does not exist → 404');

    // Retiring alpha closed its session, so the old client is dead by design —
    // an unknown session id answers 404 and a real client would re-initialise.
    // Do that here, because the tests below need a live session on the channel.
    const dead = await call(alpha.client, 'whoami').then(() => null, (e) => e);
    assert(!!dead, 'the retired agent\'s old session really is gone');
    await close(alpha.transport);
    alpha = await makeClient('alpha');
  }

  console.log('\narchive a channel');
  {
    const { status } = await postJson('channel/archive', { channel: CHANNEL });
    eq(status, 200, 'archive accepted');
    const c = await chan();
    assert(c.archived === true && !!c.archived_at, 'the channel is flagged archived, with a timestamp');
    const s = await state();
    eq([s.totals.channels, s.totals.archived_channels], [0, 1], 'totals exclude it but still count it');
    assert(c.messages > 0, 'and nothing was deleted');

    // Archiving is not a session kill: agents on the channel keep working, which
    // is what makes it safe to use as a "not looking at this now" gesture.
    const stillWorks = await call(alpha.client, 'whoami');
    eq(stillWorks.channel, CHANNEL, 'an agent on an archived channel keeps working');

    // Decided 6 (issue #21): something STARTING on an archived channel brings
    // it back; an agent already on it writing does not. The MCP door is here
    // because this suite has an MCP client; the hook, host and take doors are
    // in test/floor.mjs.
    await call(alpha.client, 'send_message', { body: 'still working while put away' });
    eq((await chan()).archived, true, 'and its writes landing do not bring the channel back — writing is not starting');
    const newbie = await makeClient('newbie');
    await call(newbie.client, 'whoami');
    eq((await chan()).archived, false, 'a new MCP session connecting under the channel\'s name brings it back');
    const why = (await activity()).rows.find((r) => r.kind === 'admin.channel.unarchive' && r.actor === 'newbie');
    assert(!!why && JSON.stringify(why).includes('connected'), 'with an audit row naming the agent that connected, so the return is explained on the log');
    await close(newbie.transport);
    await postJson('channel/archive', { channel: CHANNEL });
    eq((await chan()).archived, true, 'put away again, for the restore below');

    await postJson('channel/unarchive', { channel: CHANNEL });
    const back = await chan();
    assert(back.archived === false, 'unarchive puts it back');
    eq((await state()).totals.channels, 1, 'and it counts again');
  }

  // The same flag one level down (issue #20): a desk put away by hand. The
  // route, its audit row, and the one door this suite can open — an MCP
  // session connecting, which restores an archived floor and must not restore
  // a hidden desk (Decided 5). The hook, host and take doors, and what the
  // page draws, are in test/floor.mjs.
  console.log('\nhide a desk');
  {
    const floorChan = async () => (await fetch(`${HOST}/api/floor`).then((r) => r.json())).channels.find((c) => c.channel === CHANNEL) ?? null;
    const floorDesk = async (agent = 'alpha') => (await floorChan())?.desks.find((d) => d.agent === agent) ?? null;
    const was = await floorChan();
    assert(!!(await floorDesk()), 'alpha has a desk on the floor — every agent the board knows gets one');
    eq((await floorDesk()).hidden, false, 'and it starts out not hidden, and says so');

    eq((await postJson('desk/hide', { channel: CHANNEL })).status, 400, 'hide without an agent → 400');
    eq((await postJson('desk/hide', { agent: 'alpha' })).status, 400, 'hide without a channel → 400');
    eq((await postJson('desk/hide', { channel: CHANNEL, agent: 'alpha' })).status, 200, 'hide accepted');
    let d = await floorDesk();
    assert(!!d, 'the desk is still in the floor payload — one dropped from it would have no pill and no way back');
    eq(d.hidden, true, 'flagged hidden');
    const now = await floorChan();
    eq([now.desks.length, now.live, now.awaiting], [was.desks.length, was.live, was.awaiting], 'and the storey\'s counts are untouched — hiding is a statement about attention, not about work');
    let row = (await activity()).rows.find((r) => r.kind === 'admin.desk.hide');
    assert(!!row && row.actor === 'operator' && JSON.stringify(row).includes('alpha'), 'with an audit row naming the desk and the operator');
    eq(row?.channel, CHANNEL, 'on the desk\'s channel');

    // The MCP door: the agent connecting again brings an archived floor back
    // (above) and leaves a hidden desk exactly where it is.
    await close(alpha.transport);
    alpha = await makeClient('alpha');
    await call(alpha.client, 'whoami');
    eq((await floorDesk()).hidden, true, 'the agent connecting again does not restore its desk — only the operator\'s own Restore does');
    await call(alpha.client, 'send_message', { body: 'working while hidden' });
    eq((await floorDesk()).hidden, true, 'nor does it working');

    eq((await postJson('desk/show', { channel: CHANNEL, agent: 'alpha' })).status, 200, 'show accepted');
    eq((await floorDesk()).hidden, false, 'and the desk is back');
    row = (await activity()).rows.find((r) => r.kind === 'admin.desk.show');
    assert(!!row && JSON.stringify(row).includes('alpha'), 'with its own audit row');
  }

  console.log('\ndelete a channel');
  {
    const before = await chan();
    assert(before.messages > 0 && before.contracts > 0, 'there is something to destroy');

    const wrong = await postJson('channel/delete', { channel: CHANNEL, confirm: 'admin-tes' });
    eq(wrong.status, 400, 'a confirmation that does not match exactly → 400');
    const kept = await chan();
    eq([kept?.messages, kept?.contracts], [before.messages, before.contracts], 'and nothing was deleted');

    const { status, json } = await postJson('channel/delete', { channel: CHANNEL, confirm: CHANNEL });
    eq(status, 200, 'an exact confirmation deletes');
    assert(json.deleted.messages > 0 && json.deleted.contracts > 0, 'and reports what it destroyed');
    assert(json.sessions_closed >= 1, 'live sessions on the channel are closed too');
    eq(await chan(), null, 'the channel is gone from the board');

    // The board forgets the channel; the log does not forget you deleted it.
    const feed = (await activity()).rows;
    const record = feed.find((r) => r.kind === 'admin.channel.delete');
    assert(!!record, 'the deletion is still recorded in the activity feed');
    eq(record?.actor, 'operator', 'attributed to the operator');
    assert(!feed.some((r) => r.kind === 'message' && r.channel === CHANNEL), 'while the channel\'s messages are really gone');
  }

  console.log('\nsaved prompts');
  {
    const prompts = () => fetch(`${HOST}/api/prompts`).then((r) => r.json()).then((j) => j.prompts);
    const titles = async () => (await prompts()).map((p) => p.title);

    eq((await prompts()).length, 0, 'the library starts empty');

    const made = await postJson('prompt/create', { title: 'Deploy', content: 'run the deploy and report back' });
    eq(made.status, 200, 'a prompt with a title and a body is saved');
    assert(Number.isInteger(made.json.id), 'and comes back with an id to edit it by');

    // The two rules, and only the two rules.
    eq((await postJson('prompt/create', { title: 'Deploy', content: 'something else' })).status, 400,
      'a second prompt with the same title is refused');
    eq((await postJson('prompt/create', { title: 'DEPLOY', content: 'something else' })).status, 400,
      'and case is not a difference — "DEPLOY" is the same title');
    eq((await postJson('prompt/create', { title: '   ', content: 'body' })).status, 400, 'an empty title is refused');
    eq((await postJson('prompt/create', { title: 'Blank', content: '   ' })).status, 400, 'so is an empty body');
    eq((await prompts()).length, 1, 'and none of those left a row behind');

    // Nothing else about the content is anyone's business.
    const odd = await postJson('prompt/create', { title: 'Odd', content: '<script>ok</script> {{not a placeholder}} \u00e9\u00e8' });
    eq(odd.status, 200, 'content is stored verbatim, whatever is in it');
    eq((await prompts()).find((p) => p.title === 'Odd')?.content, '<script>ok</script> {{not a placeholder}} \u00e9\u00e8',
      'and comes back exactly as it went in');

    await postJson('prompt/create', { title: 'apply', content: 'a' });
    await postJson('prompt/create', { title: 'Zebra', content: 'z' });
    eq((await titles()).join(','), 'apply,Deploy,Odd,Zebra',
      'the list is alphabetical by title, ignoring case — not ASCII order');

    // Editing.
    const id = made.json.id;
    eq((await postJson('prompt/update', { id, title: 'Deploy', content: 'changed' })).status, 200,
      'a prompt can keep its own title while its body changes');
    eq((await prompts()).find((p) => p.id === id)?.content, 'changed', 'and the new body is what comes back');
    eq((await postJson('prompt/update', { id, title: 'Zebra', content: 'x' })).status, 400,
      'but it cannot take a title another prompt already has');
    eq((await postJson('prompt/update', { id, title: 'Ship it', content: 'x' })).status, 200, 'a free title is fine');
    eq((await postJson('prompt/update', { id: 9999, title: 't', content: 'c' })).status, 404, 'editing one that is gone → 404');

    // Deleting.
    const gone = await postJson('prompt/delete', { id });
    eq(gone.status, 200, 'a prompt can be deleted');
    eq(gone.json.title, 'Ship it', 'and says which one it was, for the confirmation that asked');
    eq((await titles()).join(','), 'apply,Odd,Zebra', 'the list no longer holds it');
    eq((await postJson('prompt/delete', { id })).status, 404, 'deleting it twice → 404');

    // A title is only taken while a prompt holds it.
    eq((await postJson('prompt/create', { title: 'Ship it', content: 'again' })).status, 200,
      'and its title is free again afterwards');

    // The prompt library is the operator's, not a channel's: destroying a
    // channel must not take it with them.
    const survived = (await titles()).length;
    await postJson('channel/delete', { channel: 'no-such-channel', confirm: 'no-such-channel' });
    eq((await titles()).length, survived, 'prompts belong to no channel, so a channel delete leaves them alone');
  }

  console.log('\naudit trail');
  {
    const rows = (await activity()).rows.filter((r) => r.kind.startsWith('admin.'));
    const kinds = new Set(rows.map((r) => r.kind));
    for (const k of ['admin.advance', 'admin.retire', 'admin.unretire', 'admin.task.close', 'admin.task.reassign', 'admin.channel.archive', 'admin.channel.unarchive', 'admin.channel.delete']) {
      assert(kinds.has(k), `${k} is in the feed`);
    }
    // One kind of row is not the operator's: a channel brought back by
    // something starting on it (Decided 6) is attributed to what started, so
    // the log does not credit the operator with a restore they did not make.
    const woke = rows.filter((r) => r.kind === 'admin.channel.unarchive' && r.actor !== 'operator');
    eq(woke.map((r) => r.actor), ['newbie'], 'a channel restored by a session connecting is attributed to that session\'s agent');
    assert(rows.filter((r) => !woke.includes(r)).every((r) => r.actor === 'operator'), 'every other row is attributed to "operator"');
    assert(rows.every((r) => !!r.detail), 'and says what actually happened');
  }
} catch (err) {
  console.error('admin test error:', err);
  failures++;
} finally {
  if (alpha) await close(alpha.transport);
  if (beta) await close(beta.transport);
  server.kill('SIGKILL');
  rmDb(DB_PATH);
}

console.log(`\n${failures === 0 ? 'PASS ✅' : 'FAIL ❌'} — ${failures} failure(s)`);
process.exit(failures ? 1 : 0);
