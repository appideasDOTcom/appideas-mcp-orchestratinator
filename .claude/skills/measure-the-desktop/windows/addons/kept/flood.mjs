// One that writes without end, and one that writes one line without end: what the host pays.  node flood.mjs <tree> [node]
import { node, sleep, up } from './lib.mjs';
const out = { node };
for (const m of ['flood', 'longline']) { const u = await up([m]); const a = await u.ask({ do: 'read' }); await u.events(120, 100); const r = await u.ask({ do: 'read' });
  out[m] = { cpu_ms_in_12_s: r.cpu_ms - a.cpu_ms, rss_mb_start_peak_end: r.rss_mb, loop_max_ms: r.loop_max_ms, event_call_max_ms: r.event_call_max_ms, copies: u.copies.map((c) => ({ at_s: +((c.at - u.at) / 1000).toFixed(1), lived_ms: u.left.find((l) => l.pid === c.pid)?.lived })), log: u.log.split(/\r?\n/).filter((l) => /kept/.test(l)) }; await u.tidy(); }
console.log(JSON.stringify(out, null, 1));
