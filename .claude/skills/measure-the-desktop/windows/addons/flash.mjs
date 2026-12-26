// Item 6 of 19693: does any start flash a console window? Run with no
// console at all (flash.mjs starts itself detached, which is the strictest
// case: a console program started from it without hiding gets a window of
// its own). Inside: the host's check and a view's call (Addons), a desk's
// copy started by a stand-in Claude Code (itself started hidden, as the host
// starts a desk's), and openUrl with ORCH_OPEN_URL=file:.
//   node flash.mjs <copy> <log>          (the parent: starts the child, waits)
// core-windows, 0.20 add-ons round.
import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { appendFileSync, mkdirSync, openSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';

const [copy, log, role] = process.argv.slice(2);
const say = (s) => appendFileSync(log, `${new Date().toISOString().slice(11, 23)} ${s}\n`);
if (role !== 'child') {
  writeFileSync(log, '');
  const fd = openSync(log, 'a');
  // detached on Windows is DETACHED_PROCESS: no console of its own, none inherited.
  const c = spawn(process.execPath, [fileURLToPath(import.meta.url), copy, log, 'child'], { detached: true, stdio: ['ignore', fd, fd], windowsHide: false });
  c.on('exit', (code) => { appendFileSync(log, `child exit ${code}\n`); process.exit(0); });
} else {
  const C = resolve(copy);
  const { Addons, deskServer } = await import(pathToFileURL(join(C, 'host', 'addons.js')).href);
  const { openUrl } = await import(pathToFileURL(join(C, 'host', 'open-url.js')).href);
  const root = join(tmpdir(), 'orch-020-flash');
  rmSync(root, { recursive: true, force: true }); mkdirSync(root, { recursive: true });
  say(`child pid ${process.pid}, stdin isTTY ${process.stdin.isTTY ?? false}`);
  const SAMPLE = join(C, 'test', 'fixtures', 'addons', 'sample');
  // The sample's files, its connector one that holds a call for as long as it is told (HOLD <ms>), so a window could not come and go between two looks.
const HERE = fileURLToPath(new URL('.', import.meta.url));
const files = readdirSync(SAMPLE).map((n) => ({ name: n, data: readFileSync(n === 'connector.js' ? join(HERE, 'held-connector.js') : join(SAMPLE, n)).toString('base64') })).sort((a, b) => (a.name < b.name ? -1 : 1));
  const held = new Map(); const evs = [];
  const shim = { cfg: { hostId: 'flash' }, claudeVersion: '2.1.357', later: [], desks: new Map(), emit: (e) => evs.push(e), request: async (p, { body } = {}) => (p === '/api/host/addon-files' ? { files: held.get(body.take) } : { ok: true, id: 'sample', values: { key: 'k-FLASH' } }) };
  const until = async (fn, ms = 20000) => { const stop = Date.now() + ms; for (;;) { const v = await fn(); if (v) return v; if (Date.now() > stop) return null; await sleep(50); } };
  const ad = new Addons(shim, { env: {}, dataDir: join(root, 'host') });
  const did = async (op, p = {}) => { const req = randomUUID(); await ad.work({ payload: { req, op, ...p } }); return until(() => evs.find((e) => e.req === req), 30000); };
  const take = randomUUID(); held.set(take, files);
  const m = JSON.parse(Buffer.from(files.find((f) => f.name === 'addon.json').data, 'base64'));
  const { validateManifest } = await import(pathToFileURL(join(C, 'host', 'addon-manifest.js')).href);
  const shown = JSON.parse(JSON.stringify(validateManifest(m, undefined, { local: true }).manifest));
  const sum = createHash('sha256').update(JSON.stringify(files.map((f) => [f.name, f.data]))).digest('hex');
  say(`add: ${JSON.stringify((await did('add', { id: 'sample', manifest: shown, keep: false, file: { sha256: sum, take } }))?.ok)}`);
  await sleep(350);
  await did('sync', { addons: [{ id: 'sample', on: true, all_floors: true, floors: [], settings: {} }] });
  say('the check: starting');
  await did('secret', { id: 'sample', keys: ['key'], take: 'once' });
  say(`the check: ${JSON.stringify(await until(() => { const s = evs.findLast((e) => e.type === 'addon-state')?.state; return s?.code === 'ok' ? s : null; }))}`);
  for (let i = 0; i < 3; i++) { const c = await did('call', { id: 'sample', tool: 'echo', arguments: { text: "HOLD 3000" } }); say(`a view's call, held 3 s: ${c?.content?.[0]?.text}`); await sleep(500); }
  // A desk's copy: a stand-in Claude Code started hidden, which starts the launcher as an MCP client would (no options of its own).
  const inst = ad.installed('sample');
  const d = deskServer(process.execPath, inst.dir, 'connector.js', { SAMPLE_KEY: 'k-FLASH' });
  const standIn = `const { spawn } = require('node:child_process'); const s = JSON.parse(process.argv[1]);
    const c = spawn(s.command, s.args, { env: { ...process.env, ...s.env }, stdio: ['pipe', 'pipe', 'inherit'] });
    c.stdout.on('data', (b) => process.stdout.write(b));
    c.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'c', version: '1' } } }) + '\\n');
    c.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'echo', arguments: { text: 'HOLD 3000' } } }) + '\\n');
    setTimeout(() => { c.kill(); process.exit(0); }, 4000);`;
  for (let i = 0; i < 2; i++) {
    const cc = spawn(process.execPath, ['-e', standIn, JSON.stringify(d)], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let o = ''; cc.stdout.on('data', (b) => { o += b; });
    await new Promise((ok) => cc.on('exit', ok));
    say(`a desk's copy ${i}: ${o.includes('did HOLD 3000') ? 'answered' : `said ${o.slice(0, 200)}`}`);
  }
  const opened = join(root, 'opened.txt');
  say(`openUrl: ${JSON.stringify(await openUrl('https://example.com/sign-in', { env: { ORCH_OPEN_URL: `file:${opened}` } }))}`);
  ad.stop();
  await sleep(500);
  rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  say('done');
  process.exit(0);
}
