// A stand-in for the public list, for a scratch board: serves <kit>/<file `now`'s word> (v1, v2 or v3: Walk sample 1.0.0, 1.1.0, 1.1.1).
//   node serve.mjs <port>           then ORCH_ADDONS_LIST=http://127.0.0.1:<port> on the board AND the host
//   echo v2 > now                   the list has Walk sample 1.1.0 (press Try again, or open the list 10 minutes later, or restart the board)
//   echo down > now                 every address answers 503
// Every request is printed, so "nothing was asked before the list was opened" can be read.
import { createServer } from 'node:http';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
const kit = dirname(fileURLToPath(import.meta.url));
const now = () => { try { return readFileSync(join(kit, 'now'), 'utf8').trim(); } catch { return 'v1'; } };
createServer((req, res) => {
  const v = now(); const root = join(kit, /^v\d$/.test(v) && existsSync(join(kit, v)) ? v : 'v1');
  const file = normalize(join(root, decodeURIComponent(new URL(req.url, 'http://x').pathname)));
  const ok = v !== 'down' && req.method === 'GET' && file.startsWith(`${root}/`) && existsSync(file) && statSync(file).isFile();
  console.log(new Date().toISOString(), v, req.method, req.url, ok ? 200 : v === 'down' ? 503 : 404);
  if (!ok) { res.writeHead(v === 'down' ? 503 : 404); res.end(); return; }
  const b = readFileSync(file);
  // Walk only: while the file `hold` is there, an archive's answer waits, and a line says when the asker went.
  if (file.endsWith('.tgz') && existsSync(join(kit, 'hold'))) {
    console.log(new Date().toISOString(), 'HELD', req.url);
    const t = setInterval(() => { if (existsSync(join(kit, 'hold'))) return; clearInterval(t); if (res.destroyed) return; res.writeHead(200, { 'content-length': b.length }); res.end(b); console.log(new Date().toISOString(), 'LET GO', req.url); }, 50);
    res.on('close', () => { clearInterval(t); console.log(new Date().toISOString(), 'CLOSED', req.url, res.writableFinished ? 'sent' : 'by the asker'); });
    return;
  }
  res.writeHead(200, { 'content-length': b.length }); res.end(b);
}).listen(Number(process.argv[2]), '127.0.0.1');
