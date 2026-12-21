// N7: a stand-in for the service's side of an owner's tunnel. A WebSocket server at /v1/tunnel
// (minimal, binary frames only), HTTP/2 client over it, as the service relays a remote request.
// Env: PORT (listen), WIN (initial stream window), CONN (connection window), BIG (path), SMALL (path).
import http from 'node:http';
import http2 from 'node:http2';
import { createHash } from 'node:crypto';
import { Duplex } from 'node:stream';

const PORT = Number(process.env.PORT ?? 8981);
const WIN = Number(process.env.WIN ?? 65535);
const CONN = Number(process.env.CONN ?? 65535);
const svcHeaders = { 'x-orch-svc-op': 'op_owner', 'x-orch-svc-name': 'Owner', 'x-orch-svc-role': 'owner', 'x-orch-svc-origin': 'http://board.test' };

function wsDuplex(sock) {
  let buf = Buffer.alloc(0);
  let frag = [];
  const d = new Duplex({
    read() {},
    write(chunk, _e, done) {
      const n = chunk.length;
      const head = n < 126 ? Buffer.from([0x82, n]) : n < 65536 ? Buffer.from([0x82, 126, n >> 8, n & 255]) : (() => { const h = Buffer.alloc(10); h[0] = 0x82; h[1] = 127; h.writeBigUInt64BE(BigInt(n), 2); return h; })();
      sock.write(Buffer.concat([head, chunk]), done);
    },
  });
  sock.on('data', (data) => {
    buf = Buffer.concat([buf, data]);
    for (;;) {
      if (buf.length < 2) return;
      const fin = buf[0] & 0x80, op = buf[0] & 0x0f, masked = buf[1] & 0x80;
      let len = buf[1] & 0x7f, at = 2;
      if (len === 126) { if (buf.length < 4) return; len = buf.readUInt16BE(2); at = 4; }
      else if (len === 127) { if (buf.length < 10) return; len = Number(buf.readBigUInt64BE(2)); at = 10; }
      const mask = masked ? buf.subarray(at, at + 4) : null;
      if (masked) at += 4;
      if (buf.length < at + len) return;
      const payload = Buffer.from(buf.subarray(at, at + len));
      if (mask) for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i & 3];
      buf = buf.subarray(at + len);
      if (op === 8) { sock.end(); return; }
      if (op === 9) { sock.write(Buffer.concat([Buffer.from([0x8a, payload.length]), payload])); continue; }
      if (op === 2 || op === 0) { frag.push(payload); if (fin) { d.push(Buffer.concat(frag)); frag = []; } }
    }
  });
  sock.on('close', () => d.push(null));
  return d;
}

const req = (session, path, { method = 'GET', body = null, timeoutMs = 0, discard = true } = {}) => new Promise((resolve) => {
  const t = Date.now();
  const s = session.request({ ':method': method, ':path': path, ...svcHeaders });
  let bytes = 0, status = null, timer = null;
  if (timeoutMs) timer = setTimeout(() => { s.close(http2.constants.NGHTTP2_CANCEL); resolve({ ms: -1, status, bytes }); }, timeoutMs);
  s.on('response', (h) => { status = h[':status']; });
  s.on('data', (c) => { bytes += c.length; });
  s.on('end', () => { clearTimeout(timer); resolve({ ms: Date.now() - t, status, bytes }); });
  s.on('error', () => { clearTimeout(timer); resolve({ ms: -2, status, bytes }); });
  s.end(body ?? undefined);
});

const server = http.createServer((_q, r) => { r.writeHead(404); r.end(); });
server.on('upgrade', async (q, sock) => {
  const accept = createHash('sha1').update(q.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  sock.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
  sock.setNoDelay(true);
  const duplex = wsDuplex(sock);
  const session = http2.connect('http://tunnel.test', { createConnection: () => duplex, settings: { initialWindowSize: WIN } });
  session.on('error', (e) => console.error('session', e.message));
  session.on('connect', () => { if (CONN > 65535) session.setLocalWindowSize(CONN); });
  const ready = await req(session, '/_orch_svc/ready', { method: 'POST', body: JSON.stringify({ operator: { id: 'op_owner', name: 'Owner' }, board: { id: 'b1', name: 'Board', origin: 'http://board.test' } }) });
  if (ready.status !== 204) { console.log(JSON.stringify({ error: 'ready', ready })); process.exit(1); }
  const smalls = [];
  let stop = false;
  const pinger = (async () => { while (!stop) { smalls.push(await req(session, '/ping', { timeoutMs: 5000 })); await new Promise((r) => setTimeout(r, 200)); } })();
  await new Promise((r) => setTimeout(r, 2000));
  const before = smalls.length;
  const big = await req(session, '/api/host/upload?id=x');
  stop = true; await pinger;
  const during = smalls.slice(before).map((x) => x.ms);
  const ok = during.filter((x) => x >= 0).sort((a, b) => a - b);
  console.log(JSON.stringify({ WIN, CONN, big: { ms: big.ms, mb: +(big.bytes / 1048576).toFixed(1), status: big.status }, idleMax: Math.max(...smalls.slice(0, before).map((x) => x.ms)), smalls: during.length, timeouts: during.filter((x) => x === -1).length, p50: ok[Math.floor(ok.length / 2)], p90: ok[Math.floor(ok.length * 0.9)], max: ok.at(-1) }));
  session.close(); sock.end();
  setTimeout(() => process.exit(0), 200);
});
server.listen(PORT, '127.0.0.1', () => console.error('svc ready', PORT));
