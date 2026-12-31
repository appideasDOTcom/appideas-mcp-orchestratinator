// A file over the cap, sent to a board on a RAW socket: when the 413 is read, how long the board goes on reading the
// body after it, and when it ends the connection (OR-15). Any OS; a scratch board of its own, cap 1 MB, removed after.
//   node upload-refusal.mjs <core tree with node_modules> <port> <declared|streamed> <keep|close> <MB, or 0 = never stops>
// Raw, because Node's own http client misleads here: agent: false says "Connection: close", so the board cuts it, and
// a keep-alive one stops writing once the answer is in. Runs take under 15 s; start the cases side by side, a port each.
// Read 2026-12-30 (0.20.8, Windows 11): keep 32 MB all taken, never stops ended at 10.0 s; close cut in 25 ms.
// core-windows, 0.20.8.
import { spawn } from 'node:child_process'; import net from 'node:net'; import { mkdtempSync, rmSync } from 'node:fs'; import { tmpdir } from 'node:os'; import { join, resolve } from 'node:path';
const tree = resolve(process.argv[2]), port = Number(process.argv[3]), [mode, ka, mb] = process.argv.slice(4), total = Number(mb) ? Number(mb) * 1048576 : Infinity;
const dir = mkdtempSync(join(tmpdir(), 'orch-upload-refusal-'));
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(ORCH_|CLAUDE|NODE_OPTIONS)/i.test(k)));
const srv = spawn(process.execPath, ['src/server.js'], { cwd: tree, windowsHide: true, stdio: 'ignore', env: { ...env, PORT: String(port), HOST: '127.0.0.1', DB_PATH: join(dir, 'r.db'), ORCH_UPLOAD_DIR: join(dir, 'up'), ORCH_UPLOAD_MAX_BYTES: '1048576', ORCH_ADDONS_LIST: 'off' } });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
for (let i = 0; i < 80; i++) { if (await fetch(`http://127.0.0.1:${port}/health`).then((r) => r.ok, () => false)) break; await wait(250); }
const body = Buffer.alloc(65536), chunk = mode === 'declared' ? body : Buffer.concat([Buffer.from('10000\r\n'), body, Buffer.from('\r\n')]);
const t = Date.now(); let got = '', at = null, taken = 0, lastTaken = 0, end = null; const s = net.connect(port, '127.0.0.1');
s.on('data', (d) => { got += d; at ??= Date.now() - t; }); s.on('error', (e) => { end ??= e.code; }); s.on('close', () => { end ??= 'closed'; });
s.write(`POST /api/floor/upload?name=x.bin HTTP/1.1\r\nHost: x\r\nContent-Type: application/octet-stream\r\nConnection: ${ka === 'keep' ? 'keep-alive' : 'close'}\r\n${mode === 'declared' ? `Content-Length: ${Number.isFinite(total) ? total : 1e13}` : 'Transfer-Encoding: chunked'}\r\n\r\n`);
let whole = null;
(async () => { while (!s.destroyed && taken < total) { const ok = await new Promise((r) => { const gone = () => r(false); s.once('close', gone); s.write(chunk, (e) => { s.off('close', gone); r(!e); }); }); if (!ok) return; taken += body.length; lastTaken = Date.now() - t; if (total === Infinity) await wait(2); } whole = Date.now() - t; if (mode === 'streamed') s.write('0\r\n\r\n'); })();
while (!s.destroyed && Date.now() - t < 14000 && !(whole && Date.now() - t > whole + 500)) await wait(20);
const ms = Date.now() - t; console.log(`${mode}, says ${ka}, ${total === Infinity ? 'never stops' : mb + ' MB'}: ${got.split('\r\n')[0] || 'NO ANSWER'} at ${at} ms (${(/^connection: (.*)$/im.exec(got) ?? [])[1]?.trim()}); sender's last write taken at ${lastTaken} ms, ${(taken / 1048576).toFixed(1)} MB; ${whole && taken >= total ? 'whole body sent' : end ?? 'still open'} at ${whole ?? ms} ms`);
s.destroy(); srv.kill(); await new Promise((r) => srv.on('close', r)); rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); process.exit(0);
