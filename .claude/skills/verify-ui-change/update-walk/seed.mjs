// The seed, through the old release's own routes: two floors, five desks,
// hellos answered, a meeting room with a message in it, and board messages
// and a task (written by the MCP walk, mcp.mjs, beside this).
import { setTimeout as sleep } from 'node:timers/promises';
import { join } from 'node:path';
const W = process.env.UPDATE_WALK; if (!W) { console.error('set UPDATE_WALK to the walk\'s scratch folder (README.md)'); process.exit(2); }
const BASE = `http://127.0.0.1:${process.env.UPDATE_WALK_PORT || 8787}`; const HOST_ID = 'update-walk'; const ROOT = join(W, 'fix', 'repos');
const H = { 'content-type': 'application/json' };
const get = (p) => fetch(BASE + p, { headers: H }).then((r) => r.json());
const post = (p, body) => fetch(BASE + p, { method: 'POST', headers: H, body: JSON.stringify(body) }).then(async (r) => ({ status: r.status, ...(await r.json()) }));
async function waitFor(fn, ms, what) { const until = Date.now() + ms; for (;;) { try { const v = await fn(); if (v) return v; } catch { /* */ } if (Date.now() > until) throw new Error(`timed out waiting for ${what}`); await sleep(250); } }
await waitFor(async () => (await get('/api/floor/folders')).hosts.find((h) => h.host_id === HOST_ID && h.at), 30000, 'the host to list its folders');
const take = async (folder, channel, agent, persona) => {
  const r = await post('/api/floor/desk', { host_id: HOST_ID, path: join(ROOT, folder), channel, agent, persona });
  if (!r.ok) throw new Error(`take ${channel}/${agent}: ${r.status} ${r.error}`);
  await waitFor(async () => (await get(`/api/floor/take?host_id=${HOST_ID}&channel=${channel}&agent=${agent}`)).take?.state === 'seated', 30000, `${agent} to be seated`);
  console.log('seated', channel, agent);
};
await take('web-app', 'web-team', 'frontend', 'Fran');
await take('api-server', 'web-team', 'backend', 'Ben');
await take('design-system', 'web-team', 'designer', 'Dee');
await take('docs-site', 'docs-team', 'writer', 'Wren');
await take('infra', 'docs-team', 'ops', 'Otto');
for (const [c, a] of [['web-team', 'frontend'], ['web-team', 'backend'], ['docs-team', 'ops']]) {
  const r = await post('/api/floor/chat', { channel: c, agent: a, text: 'hello from before the update' });
  if (!r.ok) throw new Error(`chat ${a}: ${r.status} ${r.error}`);
}
await waitFor(async () => (await get('/api/floor/turns?channel=docs-team&agent=ops&limit=5')).rows.some((t) => /ECHO:hello/.test(t.text)), 20000, 'the hellos to be answered');
await sleep(1000);
const m = await post('/api/floor/meeting', { channel: 'web-team', agents: ['frontend', 'backend', 'designer'], hold: true });
if (!m.ok) throw new Error(`meeting: ${m.status} ${m.error}`);
await sleep(1500);
const all = await post('/api/floor/meeting/send', { id: m.room.id, text: 'Good morning, team: what is everyone on?' });
if (!all.ok) throw new Error(`meeting send: ${all.status} ${all.error}`);
await sleep(4000);
console.log('seeded; meeting', m.room.id);
