// N7 probe host: fetchUpload of the big file while pinging the board every 200 ms (5 s limit, as the host's calls).
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const core = process.argv[2];
const url = `http://127.0.0.1:${process.env.PORT ?? 8977}`;
const { fetchUpload } = await import(new URL(`file:///${core}/host/uploads.js`).href);
const dir = mkdtempSync(join(tmpdir(), 'n7-'));
const h = monitorEventLoopDelay({ resolution: 10 }); h.enable();
const pings = []; let stop = false;
const pinger = (async () => {
  while (!stop) {
    const t = Date.now();
    try { await fetch(`${url}/ping`, { signal: AbortSignal.timeout(5000) }); pings.push(Date.now() - t); } catch { pings.push(-1); }
    await new Promise((r) => setTimeout(r, 200));
  }
})();
await new Promise((r) => setTimeout(r, 1000));
const idle = h.max / 1e6; h.reset();
const t0 = Date.now();
let err = null;
try { await fetchUpload({ url, token: 'k', hostId: 'h', file: { id: 'a'.repeat(24), name: 'big.bin' }, dir }); } catch (e) { err = e.message; }
const took = Date.now() - t0;
const lag = { max: Math.round(h.max / 1e6), p99: Math.round(h.percentile(99) / 1e6), mean: Math.round(h.mean / 1e6) };
stop = true; await pinger;
const during = pings.slice(5);
const sorted = during.filter((x) => x >= 0).sort((a, b) => a - b);
console.log(JSON.stringify({ took, err, idleLagMax: Math.round(idle), lag, pings: during.length, timeouts: during.filter((x) => x < 0).length, pingMax: sorted.at(-1), pingP50: sorted[Math.floor(sorted.length / 2)] }));
rmSync(dir, { recursive: true, force: true });
