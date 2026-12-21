// S1 real pull from the PC: the big download through the relay, small calls every 200 ms during it.
import { readFileSync } from 'node:fs';
const kit = Object.fromEntries(readFileSync(new URL('./kit.env', import.meta.url), 'utf8').split(/\r?\n/).filter((l) => /^S1_\w+=/.test(l)).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
const h = { authorization: `Bearer ${kit.S1_KEY}` };
const label = process.argv[2] ?? 'run';
const small = async () => { const t = Date.now(); try { const r = await fetch(kit.S1_BASE + kit.S1_SMALL, { headers: h, cache: 'no-store' }); await r.arrayBuffer(); return { ms: Date.now() - t, status: r.status }; } catch (e) { return { ms: -1, err: e.message }; } };
const idle = []; for (let i = 0; i < 5; i++) { idle.push((await small()).ms); await new Promise((r) => setTimeout(r, 200)); }
let done = false; const during = [];
const pinger = (async () => { while (!done) { during.push(await small()); await new Promise((r) => setTimeout(r, 200)); } })();
const t = Date.now(); let bytes = 0, status = null, err = null;
try { const r = await fetch(kit.S1_BASE + kit.S1_BIG, { headers: h }); status = r.status; for await (const c of r.body) bytes += c.length; } catch (e) { err = e.message; }
const ms = Date.now() - t; done = true; await pinger;
const ok = during.filter((x) => x.ms >= 0 && x.status === 200).map((x) => x.ms).sort((a, b) => a - b);
const q = (f) => ok[Math.min(ok.length - 1, Math.floor(ok.length * f))];
console.log(JSON.stringify({ label, at: new Date().toISOString(), status, err, mb: +(bytes / 1048576).toFixed(1), ms, mbps: +((bytes / 1048576) / (ms / 1000)).toFixed(2), idle, n: during.length, bad: during.length - ok.length, p50: q(0.5), p90: q(0.9), max: ok.at(-1), statuses: [...new Set(during.map((x) => x.status ?? x.err))] }));
