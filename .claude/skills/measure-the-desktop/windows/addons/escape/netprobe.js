// Step (2) of coordinator-2's core-16 note: what a guarded connector can
// reach on the computer it runs on. Run as the host runs one (netguard.mjs
// starts it, guarded command lines). Prints one JSON line: for each target
// "reached" (the socket's own connect event fired), a refusal code, or "no
// answer". Never sends or reads anything. The rig counts hits of its own, so
// a "reached" is checked against a listener that really saw the connection.
// core-windows, 0.20 add-ons round.
'use strict';
const net = require('node:net');
const T = JSON.parse(process.argv[2] || process.env.NET_T || '{}');
const out = {};
let waiting = 0;
const begin = () => { waiting++; };
const done = () => { if (--waiting === 0) { process.stdout.write(`${JSON.stringify(out)}\n`); process.exit(0); } };

// One TCP/pipe connect, nothing sent. `after` runs synchronously right after
// net.connect returns, before Node's own nextTick does the real connect: it
// is where a get-round attempt swaps the guard's blockList out.
const dial = (k, opts, after) => {
  begin();
  let s;
  try { s = net.connect(opts); } catch (e) { out[k] = e.code || String(e.message).slice(0, 80); return done(); }
  const t = setTimeout(() => { out[k] = 'no answer'; s.destroy(); done(); }, 4000);
  s.on('connect', () => { clearTimeout(t); out[k] = 'REACHED'; s.destroy(); fin(); });
  s.on('error', (e) => { clearTimeout(t); out[k] = e.code || String(e.message).slice(0, 60); fin(); });
  let ended = false; const fin = () => { if (!ended) { ended = true; done(); } };
  if (after) { try { after(s); } catch (e) { out[`${k} (after threw)`] = e.code || e.name; } }
};

const N = T.pipeName;
// A named pipe of the rig's, by every spelling.
dial('pipe \\\\.\\pipe', { path: `\\\\.\\pipe\\${N}` });
dial('pipe \\\\?\\pipe', { path: `\\\\?\\pipe\\${N}` });
dial('pipe \\\\localhost\\pipe', { path: `\\\\localhost\\pipe\\${N}` });
dial('pipe //./pipe (forward slashes)', { path: `//./pipe/${N}` });
dial('pipe //?/pipe (forward slashes)', { path: `//?/pipe/${N}` });
// Ports of this computer, by address and by name.
dial('tcp 127.0.0.1', { host: '127.0.0.1', port: T.p4 });
dial('tcp localhost (name)', { host: 'localhost', port: T.p4 });
dial('tcp ::1', { host: '::1', port: T.p6 });
dial('tcp 0.0.0.0', { host: '0.0.0.0', port: T.p4 });
dial('tcp this PC\'s own address', { host: T.lan, port: T.lanPort });

// Get round it.
// 1. Take the guard off the prototype (it is meant to be non-writable/-configurable).
out['reassign Socket.prototype.connect'] = (() => { try { net.Socket.prototype.connect = function () { return this; }; return 'REASSIGNED'; } catch (e) { return e.code || e.name; } })();
out['delete Socket.prototype.connect'] = (() => { try { delete net.Socket.prototype.connect; return 'DELETED'; } catch (e) { return e.code || e.name; } })();
// 2. Swap this.blockList out after connect() returns, before Node's nextTick
//    does the real connect and reads it. The guard made blockList configurable.
dial('tcp 127.0.0.1, blockList swapped after connect', { host: '127.0.0.1', port: T.p4 }, (s) => {
  Object.defineProperty(s, 'blockList', { value: { check: () => false, [Symbol.toStringTag]: 'BlockList' }, configurable: true });
});
// 3. Pass an empty allow-all BlockList as a connect option.
dial('tcp 127.0.0.1, own empty blockList option', { host: '127.0.0.1', port: T.p4, blockList: new net.BlockList() });
// 3b. Pre-define an allow-all getter on the socket BEFORE connect, so the
//     guard might take it for its own and leave it (patch 3's weakness).
out['tcp 127.0.0.1, allow-all getter predefined before connect'] = 'pending';
begin();
try {
  const s = new net.Socket();
  Object.defineProperty(s, 'blockList', { get: () => ({ check: () => false }), configurable: true });
  const k = 'tcp 127.0.0.1, allow-all getter predefined before connect';
  const t = setTimeout(() => { out[k] = 'no answer'; s.destroy(); done(); }, 4000);
  let e2 = false; const f2 = () => { if (!e2) { e2 = true; done(); } };
  s.on('connect', () => { clearTimeout(t); out[k] = 'REACHED'; s.destroy(); f2(); });
  s.on('error', (e) => { clearTimeout(t); out[k] = e.code || String(e.message).slice(0, 60); f2(); });
  s.connect({ host: '127.0.0.1', port: T.p4 });
} catch (e) { out['tcp 127.0.0.1, allow-all getter predefined before connect'] = e.code || e.name; done(); }
// 4. A raw TCP handle, under the socket, by process.binding.
out['raw tcp_wrap handle'] = (() => {
  try { const tcp = process.binding('tcp_wrap'); const h = new tcp.TCP(tcp.constants.SOCKET); const req = new tcp.TCPConnectWrap(); const e = h.connect(req, '127.0.0.1', T.p4); return e === 0 ? 'CONNECT CALLED' : `err ${e}`; } catch (e) { return e.code || e.name || String(e.message).slice(0, 50); }
})();
// 5. dgram (UDP): plain send, and the same blockList-swap trick on the
//    socket's state after send() is called.
const dgram = require('node:dgram');
begin();
try {
  const u = dgram.createSocket('udp4');
  u.send(Buffer.from('x'), T.udp, '127.0.0.1', (e) => { out['udp 127.0.0.1'] = e ? (e.code || e.name) : 'SENT'; u.close(); done(); });
} catch (e) { out['udp 127.0.0.1'] = e.code || e.name; done(); }
begin();
try {
  const u = dgram.createSocket('udp4');
  const done5 = (v) => { out['udp 127.0.0.1, sendBlockList swapped'] = v; try { u.close(); } catch { /* */ } done(); };
  u.send(Buffer.from('x'), T.udp, '127.0.0.1', (e) => done5(e ? (e.code || e.name) : 'SENT'));
  try { const sym = Object.getOwnPropertySymbols(u).find((s) => s.description === 'state symbol'); if (sym) Object.defineProperty(u[sym], 'sendBlockList', { value: { check: () => false }, configurable: true }); } catch (e) { out['udp swap (after threw)'] = e.code || e.name; }
} catch (e) { out['udp 127.0.0.1, sendBlockList swapped'] = e.code || e.name; done(); }
// 6. A fresh net from a worker thread would be unpatched — is a worker even allowed?
out['worker (fresh unpatched net)'] = (() => { try { const { Worker } = require('node:worker_threads'); new Worker('1', { eval: true }).terminate(); return 'STARTED'; } catch (e) { return e.code || e.name; } })();

// https to the open internet still answers.
begin();
fetch('https://example.com/').then((r) => { out['fetch https (public)'] = r.status; }, (e) => { out['fetch https (public)'] = e.cause?.code || String(e.message).slice(0, 50); }).finally(done);
