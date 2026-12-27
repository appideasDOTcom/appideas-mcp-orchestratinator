// A copy with no event for a minute is ended, and the next event starts another.  node idle.mjs <tree> [node]
import { alive, gone, node, sleep, up } from './lib.mjs';
const u = await up(['good']); await u.events(2, 200); const last = performance.now(); await sleep(500); const pid = u.copies[0].pid;
while (alive(pid) && performance.now() - last < 70000) await sleep(50);
const out = { node, ended_s_after_the_last_event: +((performance.now() - last) / 1000).toFixed(1), exit: u.left[0] ?? null };
await u.events(1, 600); const h = await u.ask({ do: 'call', id: 'good' }); out.next_event_started_another = u.copies.length === 2 && u.copies[1].pid !== pid; out.it_heard_seq_dropped_ms = JSON.stringify(h.call).slice(0, 200);
await u.tidy(); console.log(JSON.stringify(out, null, 1));
