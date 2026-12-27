// The real Kept against each bad connector, at the limits it ships with, 45 s.  node bad.mjs <tree> [node]
import { node, sleep, up } from './lib.mjs';
const M = ['good', 'deaf', 'pauses', 'stuck', 'exits', 'quits'];
const u = await up(M); const t = performance.now(); let most = 0;
for (let i = 0; i < 440; i++) { await u.events(1, 100); }
const r = await u.ask({ do: 'read' }); const heard = await u.ask({ do: 'call', id: 'good' });
const out = { node, seconds: Math.round((performance.now() - t) / 1000), event_call_max_ms: r.event_call_max_ms, loop_max_ms: r.loop_max_ms, rss_mb: r.rss_mb, cpu_ms: r.cpu_ms, kept: r.kept };
out.started_at_s = Object.fromEntries(M.map((m) => [m, u.copies.filter((c) => c.id === m).map((c) => +((c.at - u.at) / 1000).toFixed(1))]));
out.lived_ms = Object.fromEntries(M.map((m) => [m, u.left.filter((l) => u.copies.some((c) => c.pid === l.pid && c.id === m)).map((l) => l.lived)]));
out.deaf_exits = u.left.filter((l) => u.copies.some((c) => c.pid === l.pid && c.id === 'deaf')).map(({ pid, code, signal, lived }) => ({ pid, code, signal, lived }));
out.good_call = JSON.stringify(heard.call).slice(0, 300) + ' … ' + JSON.stringify(heard.call).slice(-80);
out.log = u.log.split(/\r?\n/).filter((l) => /kept|UNCAUGHT|Error/.test(l)).slice(0, 14);
await u.tidy(); console.log(JSON.stringify(out, null, 1));
