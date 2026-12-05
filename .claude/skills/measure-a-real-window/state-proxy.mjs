// A pass-through between a host and its board that logs the host's own
// words about a desk's turn as they arrive (state-probe.sh): `state`,
// `turn_state`, `waiting`, `ask` and `error` events, and the `waiting` each
// registration carries. What the host SAID is the thing the board's
// /api/floor reading cannot show by itself (working outranks waiting there,
// so a host's `command` wait is hidden while the turn runs).
//   node state-proxy.mjs <listen port> <board url> <log file>
import http from 'node:http';
import { appendFileSync } from 'node:fs';
const [LISTEN, BOARD, LOG] = process.argv.slice(2);
const b = new URL(BOARD);
const KEEP = ['state', 'turn_state', 'waiting', 'ask', 'error'];
http.createServer((req, res) => {
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    const body = Buffer.concat(chunks);
    const t = new Date().toISOString();
    try {
      if (req.method === 'POST' && /\/api\/host\/events/.test(req.url)) {
        for (const e of JSON.parse(body.toString()).events ?? []) if (KEEP.includes(e.type)) appendFileSync(LOG, JSON.stringify({ t, ...e, message: e.message?.slice?.(0, 160) }) + '\n');
      }
      if (req.method === 'POST' && /\/api\/host\/register/.test(req.url)) {
        for (const d of JSON.parse(body.toString()).desks ?? []) if (d.waiting) appendFileSync(LOG, JSON.stringify({ t, type: 'register-waiting', agent: d.agent, waiting: d.waiting }) + '\n');
      }
    } catch { /* not ours to judge */ }
    const up = http.request({ host: b.hostname, port: b.port, path: req.url, method: req.method, headers: { ...req.headers, host: b.host } }, (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
    up.on('error', () => { res.writeHead(502); res.end(); });
    up.end(body);
  });
}).listen(Number(LISTEN), '127.0.0.1');
