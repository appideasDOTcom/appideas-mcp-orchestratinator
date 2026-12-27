// No window; which job; ended by Off, Remove and the host's stop; gone with a host killed outright.  node ends.mjs <tree> [node]
import { alive, gone, jobsOf, node, sleep, tree, under, up, windowsOf } from './lib.mjs';
const M = ['good', 'stuck', 'pauses']; const out = { node };
const start = async () => { const u = await up(M); await u.events(3, 100); await sleep(600); const c = u.standing(); if (c.length !== M.length) throw new Error(`copies up: ${JSON.stringify(c)} ${u.log}`); u.tree = await under(c.map((x) => x.pid)); u.all = u.tree.map((p) => p.pid); return u; };
const [a, b, c, d] = await Promise.all([start(), start(), start(), start()]);
out.under_the_copies = a.tree.map((p) => `${p.name} ${p.pid} under ${p.parent}, ${p.ws} MB`);
[out.windows, out.jobs] = await Promise.all([windowsOf([...a.all, ...b.all, ...c.all, ...d.all]), jobsOf(a.copies.map((x) => x.pid))]);
out.host_pid = a.pid;
{ const t = performance.now(); const r = a.ask({ do: 'off', ids: M }); const g = await gone(a.all); await r; await sleep(100); out.off = { all_gone_ms: g, answered_ms: Math.round(performance.now() - t), exits: a.left.map(({ code, signal, pid }) => ({ id: a.copies.find((x) => x.pid === pid).id, code, signal })), host_alive: alive(a.pid) };
  const before = a.copies.length; await a.events(3, 50); await sleep(300); out.off.copies_started_by_events_after = a.copies.length - before; }
{ const r = b.ask({ do: 'remove', ids: M }); const g = await gone(b.all); const m = await r; out.remove = { all_gone_ms: g, folders_left: m.folders_left, store: m.store, host_alive: alive(b.pid) }; }
{ const t = performance.now(); c.h.send({ do: 'stop' }); const g = await gone(c.all); const code = await c.exit; out.host_stop = { all_gone_ms: g, host_gone_ms: Math.round(performance.now() - t), code }; }
{ d.h.kill('SIGKILL'); await d.exit; out.host_killed = { all_gone_ms_after: await gone(d.all) }; }
for (const u of [a, b, c, d]) await u.tidy();
console.log(JSON.stringify(out, null, 1));
