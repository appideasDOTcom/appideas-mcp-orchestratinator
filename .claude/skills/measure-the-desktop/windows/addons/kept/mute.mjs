// One that never answers initialize, 4 events and then none: how many copies are started, and when the last is gone.  node mute.mjs <tree> [node] ; KEPT_ENV, WAIT_S
import { alive, sleep, tree, up } from './lib.mjs';
const u = await up(['mute']); await sleep(200); await u.events(Number(process.env.EVENTS ?? 1), 100); const t = u.copies[0].at; await sleep(1000 * Number(process.env.WAIT_S ?? 24));
const r = await u.ask({ do: 'read' }); console.log(tree.padEnd(9), JSON.stringify({ started_at_s: u.copies.map((c) => +((c.at - t) / 1000).toFixed(1)), gone_at_s: u.left.map((l) => +((l.at - t) / 1000).toFixed(1)), still_up: u.standing().length, in_line: r.kept.mute.queue })); await u.tidy();
