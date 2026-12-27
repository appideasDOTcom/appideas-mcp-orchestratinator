// Stands for the host, with the real Addons and so the real Kept (OR-5, core-windows).
//   fork(host.mjs, [tree, connector's node, comma list of behaviours])
// Each add-on is synced and checked while its connector behaves; then mode.txt gives it its behaviour,
// which the kept copy reads at its start. Every copy that is started is reported with its pid.
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const HERE = dirname(fileURLToPath(import.meta.url));
const [tree, node, list] = process.argv.slice(2); const modes = list.split(',');
const { Addons } = await import(pathToFileURL(join(resolve(tree), 'host', 'addons.js')).href);
const t0 = performance.now(); const at = () => Math.round(performance.now() - t0);
const say = (o) => process.connected && process.send({ at: at(), ...o });
const data = mkdtempSync(join(realpathSync.native(HERE), 'run-')); const store = join(data, 'addons'); mkdirSync(store);
const CONNECTOR = `'use strict';
const fs = require('node:fs'); const MODE = fs.readFileSync(__dirname + '/mode.txt', 'utf8').trim();
const say = (m) => process.stdout.write(JSON.stringify(m) + '\\n'); const got = [];
const flood = (l) => { const go = () => { while (process.stdout.write(l)); process.stdout.once('drain', go); }; go(); };
if (MODE === 'exits') process.exit(3);
if (MODE === 'deaf') setInterval(() => {}, 1e6);
else if (MODE === 'flood') flood('{"a":1}\\n'.repeat(8000));
else if (MODE === 'longline') flood('x'.repeat(65536));
else { let buf = ''; process.stdin.setEncoding('utf8'); process.stdin.on('data', (d) => { buf += d; for (let i; (i = buf.indexOf('\\n')) >= 0;) { const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1);
  if (MODE === 'mute' && m.method === 'initialize') continue; else if (m.method === 'initialize') say({ jsonrpc: '2.0', id: m.id, result: { protocolVersion: m.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'x', version: '1' } } });
  else if (m.method === 'tools/list') say({ jsonrpc: '2.0', id: m.id, result: { tools: [{ name: 'heard', description: 'x', inputSchema: { type: 'object', properties: {} } }] } });
  else if (m.method === 'tools/call') say({ jsonrpc: '2.0', id: m.id, result: { content: [{ type: 'text', text: JSON.stringify(got) }] } });
  else if (m.method === 'notifications/orchestratinator/event') { got.push([m.params.seq, m.params.dropped ?? 0, Date.now() - Date.parse(m.params.at)]);
    if (MODE === 'quits') process.exit(4); if (MODE === 'stuck') for (;;); if (MODE === 'pauses') { process.stdin.pause(); setInterval(() => {}, 1e6); return; } } } }); }`;
for (const m of modes) { const d = join(store, m); mkdirSync(d); writeFileSync(join(d, 'connector.js'), CONNECTOR); writeFileSync(join(d, 'mode.txt'), 'good'); writeFileSync(join(d, 'icon.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>'); writeFileSync(join(d, 'source.json'), JSON.stringify({ list: 'probe' }));
  writeFileSync(join(d, 'addon.json'), JSON.stringify({ manifest_version: 1, id: m, name: m, version: '1.0.0', description: 'A stand-in.', author: { name: 'probe' }, license: 'MIT', icon: 'icon.svg', compatibility: { orchestratinator: '>=0.20.3' }, server: { type: 'node', entry_point: 'connector.js', tools: ['heard'] }, events: ['work.started', 'work.ended', 'ask.opened', 'ask.closed'] })); }
const states = {}; const waiting = new Map();
const host = { cfg: { hostId: 'kept' }, claudeVersion: null, later: [], desks: new Map(), request: async () => ({}), notePids() {}, noteTurn() {}, emit: (e) => { if (e.type === 'addon-state') states[e.id ?? e.addon ?? e.state?.id] = e.state?.code; } };
const ad = new Addons(host, { env: { ORCH_ADDONS_DIR: store, ORCH_ADDONS_LIST: 'off', ORCH_ADDON_NODE: node }, dataDir: data });
const row = (id, on) => ({ id, on, all_floors: true, floors: [], settings: {} });
const sync = (off = [], without = []) => ad.work({ payload: { req: 's' + at(), op: 'sync', addons: modes.filter((m) => !without.includes(m)).map((m) => row(m, !off.includes(m))) } });
let checking = true; const add = ad.children.add.bind(ad.children);
ad.children.add = (c) => { if (!checking) { const s = at(); say({ kind: 'copy', id: c.spawnargs.find((a) => a.startsWith('--allow-fs-read='))?.split(/[\\/]/).pop(), pid: c.pid }); c.once('exit', (code, signal) => say({ kind: 'left', pid: c.pid, code, signal, lived: at() - s })); } return add(c); };
await sync();
for (let i = 0; i < 300 && ad.ears.size < modes.length; i++) await new Promise((r) => setTimeout(r, 50));
if (ad.ears.size < modes.length) { say({ kind: 'bad', ears: [...ad.ears.keys()], states }); process.exit(1); }
checking = false; for (const m of modes) writeFileSync(join(store, m, 'mode.txt'), m);
const loop = monitorEventLoopDelay({ resolution: 1 }); loop.enable(); let rss = 0; setInterval(() => { rss = Math.max(rss, process.memoryUsage.rss()); }, 20).unref();
const rss0 = process.memoryUsage.rss(); const cpu0 = process.cpuUsage(); let held = 0;
const kept = () => Object.fromEntries([...ad.copies].map(([id, k]) => [id, { starts: k.starts, seq: k.seq, queue: k.queue.length, dropped: k.dropped, wait: k.wait, in_pipe: k.copy?.child.stdin.writableLength ?? null, last: k.last?.why ?? null }]));
process.on('message', async (m) => {
  if (m.do === 'event') { const t = performance.now(); ad.event(m.n % 2 ? 'work.ended' : 'work.started', { channel: 'fl', agent: 'a', sessionId: 's' }); held = Math.max(held, performance.now() - t); }
  else if (m.do === 'read') { const c = process.cpuUsage(cpu0); say({ kind: 'read', re: m.re, kept: kept(), event_call_max_ms: +held.toFixed(2), loop_max_ms: +(loop.max / 1e6).toFixed(1), rss_mb: [rss0, rss, process.memoryUsage.rss()].map((x) => +(x / 1048576).toFixed(0)), cpu_ms: Math.round((c.user + c.system) / 1000) }); }
  else if (m.do === 'call') { const r = await ad.call({ id: m.id, tool: 'heard', args: {} }).catch((e) => ({ threw: e.message })); say({ kind: 'read', re: m.re, call: r }); }
  else if (m.do === 'off') { await sync(m.ids); say({ kind: 'read', re: m.re }); }
  else if (m.do === 'remove') { for (const id of m.ids) await ad.work({ payload: { req: 'r' + id, op: 'remove', id } }); say({ kind: 'read', re: m.re, folders_left: m.ids.filter((id) => existsSync(join(store, id))), store: (await import('node:fs')).readdirSync(store) }); }
  else if (m.do === 'stop') { ad.stop(); await ad.ended(); process.exit(0); } // host/index.js: addons.stop(), addons.ended(), then its exit
});
say({ kind: 'up', pid: process.pid, data, ears: [...ad.ears.keys()], states });
