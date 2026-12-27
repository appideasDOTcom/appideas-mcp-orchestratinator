// Item 4 of 19693: an add-on from a zip Windows made (PowerShell 5.1's
// Compress-Archive, which writes backslashes, of a wrapping folder) and a
// folder whose addon.json has CRLF line ends, read by the board's own
// reader (src/addon-file.js) and then added to a host whose folder has a
// space and a non-ASCII letter in it, checked, called, and started as a
// desk's copy.
//   node zipcrlf.mjs <copy> [root]
// core-windows, 0.20 add-ons round.
import { execFileSync, spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';

const [copy, rootArg] = process.argv.slice(2);
const C = resolve(copy);
const imp = (p) => import(pathToFileURL(join(C, p)).href);
const board = await imp('src/addon-file.js');
const { Addons, deskServer, converse } = await imp('host/addons.js');
const root = rootArg ?? join(tmpdir(), 'orch 020 Jö Ann', 'zip');
rmSync(root, { recursive: true, force: true });
const SAMPLE = join(C, 'test', 'fixtures', 'addons', 'sample');
const wrap = join(root, 'made', 'Sample add-on');
mkdirSync(wrap, { recursive: true });
const crlf = readFileSync(join(SAMPLE, 'addon.json'), 'utf8').replace(/\r?\n/g, '\r\n');
writeFileSync(join(wrap, 'addon.json'), crlf);
for (const n of ['connector.js', 'icon.svg', 'view.html']) writeFileSync(join(wrap, n), readFileSync(join(SAMPLE, n)));
const zip = join(root, 'made', 'sample.zip');
execFileSync('powershell.exe', ['-NoProfile', '-Command', `Compress-Archive -LiteralPath '${wrap.replace(/'/g, "''")}' -DestinationPath '${zip.replace(/'/g, "''")}'`], { windowsHide: true });
const bytes = readFileSync(zip);
// The zip's own names, from its central directory: what Windows wrote.
const names = [];
for (let at = bytes.length - 22; at >= 0; at--) if (bytes.readUInt32LE(at) === 0x06054b50) { let p = bytes.readUInt32LE(at + 16); for (let i = 0; i < bytes.readUInt16LE(at + 10); i++) { const n = bytes.readUInt16LE(p + 28), x = bytes.readUInt16LE(p + 30), c = bytes.readUInt16LE(p + 32); names.push(bytes.subarray(p + 46, p + 46 + n).toString('utf8')); p += 46 + n + x + c; } break; }
console.log('zip names as written:', JSON.stringify(names));
console.log('addon.json has CRLF:', crlf.includes('\r\n'));
const fromZip = board.addonOf(board.readZip(bytes), {});
console.log('board read the zip:', JSON.stringify({ id: fromZip.manifest?.id, version: fromZip.manifest?.version, files: (fromZip.files ?? []).map((f) => f.name), sum: fromZip.sum }));
const folder = Object.fromEntries(readdirSync(wrap).map((n) => [n, readFileSync(join(wrap, n)).toString('base64')]));
const fromFolder = board.addonOf(board.readFolder(folder), {});
console.log('board read the folder:', JSON.stringify({ id: fromFolder.manifest?.id, files: (fromFolder.files ?? []).map((f) => f.name), same: fromFolder.sum === fromZip.sum }));

// The host, its folder under root.
const SECRET = 'k-ZIP-1d4e';
const held = new Map();
const evs = [];
const shim = { cfg: { hostId: 'zip' }, claudeVersion: '2.1.357', later: [], desks: new Map(), emit: (e) => evs.push(e), request: async (path, { body } = {}) => { if (path !== '/api/host/addon-files') return { ok: true, id: 'sample', values: { key: SECRET } }; const f = held.get(body.take); held.delete(body.take); return { files: f }; } };
const until = async (fn, ms = 20000) => { const stop = Date.now() + ms; for (;;) { const v = await fn(); if (v) return v; if (Date.now() > stop) return null; await sleep(50); } };
const ad = new Addons(shim, { env: {}, dataDir: join(root, 'host') });
const did = async (op, p = {}) => { const req = randomUUID(); await ad.work({ payload: { req, op, ...p } }); return until(() => evs.find((e) => e.req === req), 30000); };
// What the board hands a host for a file add: the files it read, and their sum (as the suite's sumOfFiles).
const add = (a, keep) => { const take = randomUUID(); held.set(take, a.files); return { id: a.manifest.id, manifest: JSON.parse(JSON.stringify(a.manifest)), keep, file: { sha256: a.sum, take } }; };
try {
  const r1 = await did('add', add(fromZip, false));
  console.log('host added the zip\'s:', JSON.stringify({ ok: r1?.ok, error: r1?.error, detail: r1?.detail }));
  await sleep(350);
  await did('sync', { addons: [{ id: 'sample', on: true, all_floors: false, floors: ['fl-a'], settings: {} }] });
  await did('secret', { id: 'sample', keys: ['key'], take: 'once' });
  const st = await until(() => { const s = evs.findLast((e) => e.type === 'addon-state' && e.id === 'sample')?.state; return s && s.code !== 'checking' ? s : null; });
  console.log('its check:', JSON.stringify(st));
  const c = await did('call', { id: 'sample', tool: 'echo', arguments: { text: 'from Jö' } });
  console.log('a view\'s call:', JSON.stringify(c?.content ?? c));
  const inst = ad.installed('sample');
  console.log('its folder:', inst?.dir);
  const d = deskServer(process.execPath, inst.dir, 'connector.js', { SAMPLE_KEY: SECRET, SAMPLE_GREETING: 'Hej' });
  const out = await converse({ command: d.command, args: d.args, env: { ...process.env, ...d.env }, cwd: root }, 8000, async (conn) => {
    await conn.request('initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'w', version: '1' } });
    const r = await conn.request('tools/call', { name: 'echo', arguments: { text: 'desk' } });
    return { ok: true, text: r.result?.content?.[0]?.text };
  }, { graceMs: 200 });
  console.log('a desk\'s copy:', JSON.stringify(out));
  const r2 = await did('add', add(fromFolder, true));
  console.log('host added the CRLF folder\'s over it, keeping:', JSON.stringify({ ok: r2?.ok, error: r2?.error, same_source: r2?.same_source, dropped: r2?.dropped }));
} catch (err) { console.log('rig failed:', err.stack); }
finally { ad.stop(); await sleep(300); if (!process.env.KEEP) rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); }
