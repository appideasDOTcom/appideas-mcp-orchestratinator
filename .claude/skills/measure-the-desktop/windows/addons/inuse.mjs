// Item 2 of 19693: an add-on's folder while the host's own copy of its
// connector runs (a view's call held open), and an update, a replace from a
// folder, Off, or a Remove meanwhile. Addons itself, with a shim host, as
// test:addon-host's unit sections run it.
//   node inuse.mjs <copy> <update|replace|off|remove> [holdMs]
// core-windows, 0.20 add-ons round.
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { randomUUID, createHash } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { execFileSync } from 'node:child_process';

const [copy, act = 'update', holdArg = '8000'] = process.argv.slice(2);
const HOLD = Number(holdArg);
const C = resolve(copy);
const { Addons } = await import(pathToFileURL(join(C, 'host', 'addons.js')).href);
const { validateManifest } = await import(pathToFileURL(join(C, 'host', 'addon-manifest.js')).href);
const FIX = realpathSync.native(mkdtempSync(join(tmpdir(), 'orch-020-inuse-')));
const SECRET = 'k-INUSE-5be2';
const SAMPLE = join(C, 'test', 'fixtures', 'addons', 'sample');

const CONNECTOR = `'use strict';
const TOOLS = ['echo', 'whoami', 'check'].map((name) => ({ name, description: name, inputSchema: { type: 'object', properties: {} } }));
let buf = '';
const send = (m) => process.stdout.write(JSON.stringify(m) + '\\n');
process.stdin.setEncoding('utf8');
process.stdin.on('data', (d) => {
  buf += d;
  for (let at = buf.indexOf('\\n'); at >= 0; at = buf.indexOf('\\n')) {
    const line = buf.slice(0, at); buf = buf.slice(at + 1);
    let m; try { m = JSON.parse(line); } catch { continue; }
    if (m.id === undefined) continue;
    if (m.method === 'initialize') send({ jsonrpc: '2.0', id: m.id, result: { protocolVersion: m.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'sample', version: '1' } } });
    else if (m.method === 'tools/list') send({ jsonrpc: '2.0', id: m.id, result: { tools: TOOLS } });
    else if (m.method === 'tools/call') {
      const t = String(m.params.arguments?.text ?? '');
      const ms = /^HOLD (\\d+)$/.exec(t)?.[1];
      const reply = () => send({ jsonrpc: '2.0', id: m.id, result: { content: [{ type: 'text', text: m.params.name === 'check' ? 'ok' : 'did ' + t + ' pid ' + process.pid }], ...(m.params.name === 'check' ? { structuredContent: { status: 'ok' } } : {}) } });
      if (ms) setTimeout(reply, Number(ms)); else reply();
    } else send({ jsonrpc: '2.0', id: m.id, result: {} });
  }
});
`;
const filesOf = (version) => {
  const m = JSON.parse(readFileSync(join(SAMPLE, 'addon.json'), 'utf8'));
  m.version = version;
  return [
    { name: 'addon.json', data: Buffer.from(JSON.stringify(m, null, 2)) },
    { name: 'connector.js', data: Buffer.from(CONNECTOR) },
    { name: 'icon.svg', data: readFileSync(join(SAMPLE, 'icon.svg')) },
    { name: 'view.html', data: readFileSync(join(SAMPLE, 'view.html')) },
  ];
};
const held = new Map();
const b64 = (files) => files.map((f) => ({ name: f.name, data: f.data.toString('base64') }));
const sumOf = (s) => createHash('sha256').update(s).digest('hex');
const fileAdd = (files, keep) => {
  const give = b64(files);
  const take = randomUUID();
  held.set(take, give);
  const said = JSON.parse(files[0].data);
  const manifest = JSON.parse(JSON.stringify(validateManifest(said, undefined, { local: true }).manifest ?? said));
  return { id: manifest.id, manifest, keep, file: { sha256: sumOf(JSON.stringify(give.map((f) => [f.name, f.data]).sort((a, b) => (a[0] < b[0] ? -1 : 1)))), take } };
};
const evs = [];
const shim = {
  cfg: { hostId: 'inuse' }, claudeVersion: '2.1.357', later: [], desks: new Map(), emit: (e) => evs.push(e),
  request: async (path, { body } = {}) => {
    if (path !== '/api/host/addon-files') return { ok: true, id: 'sample', values: { key: SECRET } };
    const f = held.get(body.take); held.delete(body.take);
    if (!f) throw Object.assign(new Error('take gone'), { status: 404 });
    return { files: f };
  },
};
const until = async (fn, ms = 20000) => { const stop = Date.now() + ms; for (;;) { const v = await fn(); if (v) return v; if (Date.now() > stop) return null; await sleep(50); } };
const ad = new Addons(shim, { env: {}, dataDir: join(FIX, 'host') });
const did = async (op, p = {}) => { const req = randomUUID(); await ad.work({ payload: { req, op, ...p } }); return until(() => evs.find((e) => e.req === req), 40000); };
const row = (on = true) => ({ id: 'sample', on, all_floors: false, floors: ['fl-a'], settings: {} });
const STORE = join(FIX, 'host', 'addons');
const look = (label) => {
  const tree = {};
  const walk = (d, rel = '') => { for (const n of (() => { try { return readdirSync(d, { withFileTypes: true }); } catch { return []; } })()) { const p = join(d, n.name); if (n.isDirectory()) { tree[`${rel}${n.name}/`] = true; walk(p, `${rel}${n.name}/`); } else tree[`${rel}${n.name}`] = true; } };
  walk(join(FIX, 'host'));
  let secrets = null; try { secrets = JSON.parse(readFileSync(join(FIX, 'host', 'addon-secrets.json'), 'utf8')); } catch { /* none */ }
  let sources = null; try { sources = JSON.parse(readFileSync(join(FIX, 'host', 'addon-sources.json'), 'utf8')); } catch { /* none */ }
  let version = null; try { version = JSON.parse(readFileSync(join(STORE, 'sample', 'addon.json'), 'utf8')).version; } catch { /* none */ }
  const inst = ad.installed('sample');
  console.log(`--- ${label}`);
  console.log(JSON.stringify({ files: Object.keys(tree).filter((k) => !/^addon-(secrets|sources)\.json$/.test(k)), version, installed: inst ? inst.manifest.version : null, secrets, sources, children: ad.children?.size ?? null }, null, 1));
};
const nodeKids = () => {
  try {
    const out = execFileSync('powershell.exe', ['-NoProfile', '-Command', `Get-CimInstance Win32_Process -Filter "ParentProcessId=${process.pid}" | ForEach-Object { "$($_.ProcessId) $($_.Name) $($_.CommandLine)" }`], { encoding: 'utf8', windowsHide: true });
    return out.split(/\r?\n/).filter((l) => /node/i.test(l) && /connector\.js/.test(l));
  } catch { return ['(could not read)']; }
};

try {
  console.log(`copy ${C}\nact ${act}, hold ${HOLD} ms, fixture ${FIX}`);
  const a1 = await did('add', fileAdd(filesOf('1.0.0'), false));
  console.log('add 1.0.0:', JSON.stringify({ ok: a1?.ok, error: a1?.error, detail: a1?.detail }));
  await sleep(350);
  await did('sync', { addons: [row()] });
  await did('secret', { id: 'sample', keys: ['key'], take: 'once' });
  const ok = await until(() => evs.findLast((e) => e.type === 'addon-state' && e.id === 'sample')?.state.code === 'ok');
  console.log('state ok:', !!ok);
  await until(() => (ad.children?.size ?? 0) === 0, 15000);
  look('before');
  const t0 = Date.now();
  const callReq = randomUUID();
  ad.work({ payload: { req: callReq, op: 'call', id: 'sample', tool: 'echo', arguments: { text: `HOLD ${HOLD}` } } });
  const up = await until(() => (ad.children?.size ?? 0) > 0, 10000);
  console.log('own copy running:', !!up, nodeKids());
  await sleep(300);
  let r;
  if (act === 'update' || act === 'replace') r = await did('add', fileAdd(filesOf('1.0.1'), act === 'update'));
  else if (act === 'off') r = await did('sync', { addons: [row(false)] });
  else if (act === 'remove') r = await did('remove', { id: 'sample' });
  console.log(`${act} answered after ${Date.now() - t0} ms:`, JSON.stringify(r));
  look(`after ${act}, call still held`);
  const call = await until(() => evs.find((e) => e.req === callReq), HOLD + 35000);
  console.log(`call answered after ${Date.now() - t0} ms:`, JSON.stringify(call));
  await until(() => (ad.children?.size ?? 0) === 0, 10000);
  look('after the call');
  console.log('connector processes left:', nodeKids());
  if (act !== 'remove') {
    const c2 = await did('call', { id: 'sample', tool: 'echo', arguments: { text: 'again' } });
    console.log('a call after:', JSON.stringify(c2));
  }
  // Another run of the host on the same folder: what a start sweeps.
  ad.stop(); await ad.ended?.();
  const next = new Addons({ ...shim, emit: () => {} }, { env: {}, dataDir: join(FIX, 'host') });
  void next;
  look('a new run of the host on the same folder');
} catch (err) {
  console.log('rig failed:', err.stack);
} finally {
  try { ad.stop(); } catch { /* stopped */ }
  await sleep(500);
  rmSync(FIX, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
  process.exit(0);
}
