// compare.mjs save: keep what the board answers before the update.
// compare.mjs <short sha>: what it answers after, against that, row by row.
import { readFileSync, writeFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { execFileSync } from 'node:child_process';
const W = process.env.UPDATE_WALK; if (!W) { console.error('set UPDATE_WALK to the walk\'s scratch folder (README.md)'); process.exit(2); }
const BASE = `http://127.0.0.1:${process.env.UPDATE_WALK_PORT || 8787}`; const KEPT = `${W}/fix/before.json`;
const DESKS = [['web-team', 'frontend'], ['web-team', 'backend'], ['web-team', 'designer'], ['docs-team', 'writer'], ['docs-team', 'ops']];
const json = (p) => fetch(BASE + p).then((r) => r.json());
const post = (p, body) => fetch(BASE + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then((r) => r.json());
const turns = async ([channel, agent]) => (await json(`/api/floor/turns?channel=${channel}&agent=${agent}&limit=50`)).rows;
const read = async () => ({ turns: Object.fromEntries(await Promise.all(DESKS.map(async (d) => [d.join('/'), (await turns(d)).map((t) => [t.id, t.role, t.text])]))), rooms: (await json('/api/floor')).meetings?.map((m) => [m.id, m.channel, m.agents?.map((a) => a.agent ?? a)]) ?? null });
if (process.argv[2] === 'save') { const now = await read(); writeFileSync(KEPT, JSON.stringify(now)); console.log('turns kept:', Object.entries(now.turns).map(([k, v]) => `${k} ${v.length}`).join(', ')); process.exit(0); }
const TO = process.argv[2]; if (!TO) { console.error('usage: compare.mjs save | <short sha>'); process.exit(2); }
let red = 0;
const ok = (c, what, got = '') => { console.log(`  ${c ? '✓' : '✗'} ${what}${c || got === '' ? '' : `  (${got})`}`); if (!c) red++; };
const waitFor = async (fn, ms) => { for (const until = Date.now() + ms; Date.now() < until; await sleep(500)) { try { if (await fn()) return true; } catch { /* the board or host is between two lives */ } } return false; };

const health = await json('/health');
ok(String(health.commit).startsWith(TO), `the board runs ${TO}`, health.commit);
ok(await waitFor(async () => (await json('/api/floor/folders')).hosts.some((h) => h.host_id === 'update-walk' && h.at), 60000), 'the host is back on the board');
const snap = (n) => JSON.parse(readFileSync(`${W}/fix/snap-${n}.json`, 'utf8'));
const [b, a] = [snap('before'), snap('after')];
// What an update writes by itself: its own record, and the host registering again.
const MOVES = ['admin_events', 'settings', 'host_outbox', 'hosts', 'hosted_desks'];
const changed = Object.keys({ ...b, ...a }).filter((t) => JSON.stringify(b[t]) !== JSON.stringify(a[t]));
console.log(`  tables ${Object.keys(a).length}, changed: ${changed.join(', ') || 'none'}`);
ok(changed.every((t) => MOVES.includes(t)), 'no other table changed', changed.filter((t) => !MOVES.includes(t)).join(', '));
for (const t of ['messages', 'tasks', 'contracts']) ok(b[t]?.n > 0 && a[t]?.n === b[t].n, `${t}: ${b[t]?.n} before, ${a[t]?.n} after`);
const kept = JSON.parse(readFileSync(KEPT, 'utf8')); const now = await read();
for (const d of Object.keys(kept.turns)) ok(JSON.stringify(now.turns[d]) === JSON.stringify(kept.turns[d]), `${d}: its ${kept.turns[d].length} turns are the same`);
ok(JSON.stringify(now.rooms) === JSON.stringify(kept.rooms), 'the meeting is the same', JSON.stringify(now.rooms));
for (const f of ['app.js', 'floor.js', 'addon.js']) {
  const served = await fetch(`${BASE}/${f}`).then((r) => (r.ok ? r.text() : `${r.status}`)); const ours = readFileSync(`${W}/clone/src/ui/${f}`, 'utf8');
  ok(served === ours, `${f} is the clone's`, `${served.length} against ${ours.length}`);
}
const said = execFileSync(process.execPath, [new URL('./mcp.mjs', import.meta.url).pathname, 'web-team', 'backend', 'poll_messages'], { encoding: 'utf8' });
ok(said.includes('a message from before'), 'an agent still reads its message over MCP', said.slice(0, 200));
const sent = await waitFor(async () => (await post('/api/floor/chat', { channel: 'docs-team', agent: 'ops', text: 'hello from after' })).ok, 60000);
ok(sent && await waitFor(async () => (await turns(['docs-team', 'ops'])).some((t) => /ECHO:hello from after/.test(t.text)), 30000), 'a desk answers a new message');
console.log(red ? `✗ ${red} red` : 'PASS');
process.exit(red ? 1 : 0);
