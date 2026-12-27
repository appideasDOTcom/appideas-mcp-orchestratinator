// How long the host's own loop stands still under one flooding copy.  node hold.mjs <tree> [node]
import { node, sleep, tree, up } from './lib.mjs';
const u = await up(['flood']); await sleep(300); await u.events(12, 100); const r = await u.ask({ do: 'read' });
console.log(JSON.stringify({ tree, node: node.slice(0, 40), loop_max_ms: r.loop_max_ms, rss_mb: r.rss_mb, cpu_ms: r.cpu_ms, lived_ms: u.left.map((l) => l.lived), why: Object.values(r.kept)[0].last })); await u.tidy();
