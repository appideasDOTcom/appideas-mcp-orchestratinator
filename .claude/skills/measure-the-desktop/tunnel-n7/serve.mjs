// N7 probe board: /api/host/upload streams SIZE bytes (optionally throttled), /ping answers at once.
import http from 'node:http';
import { randomBytes } from 'node:crypto';
const SIZE = Number(process.env.SIZE ?? 95 * 1048576);
const RATE = Number(process.env.RATE ?? 0); // bytes per second, 0 = as fast as possible
const chunk = randomBytes(64 * 1024);
const srv = http.createServer((req, res) => {
  if (req.url.startsWith('/ping')) { res.writeHead(200, { 'content-type': 'application/json' }); res.end('{}'); return; }
  if (req.url.startsWith('/api/host/upload')) {
    res.writeHead(200, { 'content-length': String(SIZE), 'content-type': 'application/octet-stream' });
    let sent = 0; const t0 = Date.now();
    const pump = () => {
      while (sent < SIZE) {
        if (RATE && sent > (Date.now() - t0) / 1000 * RATE) { setTimeout(pump, 10); return; }
        const n = Math.min(chunk.length, SIZE - sent);
        sent += n;
        if (!res.write(n === chunk.length ? chunk : chunk.subarray(0, n))) { res.once('drain', pump); return; }
      }
      res.end();
    };
    pump();
    return;
  }
  res.writeHead(404); res.end();
});
srv.listen(Number(process.env.PORT ?? 8977), '127.0.0.1', () => console.log('ready', srv.address().port));
