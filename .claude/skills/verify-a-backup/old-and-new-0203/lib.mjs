// Helpers for the OR-5 proof runs. The stand-in host is test/addons.mjs's makeHost (0.20.3 tree, identical in 0.20.2), cut to what is used.
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { createHmac } from 'node:crypto';
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
export { sleep };
export const P = '/private/tmp/or5-core-proof';
export const KEY = 'or5-proof-key';
const RELAY = 'd'.repeat(64);
let failures = 0;
export const fails = () => failures;
export const assert = (c, m, extra = '') => { console.log(`  ${c ? 'PASS' : 'FAIL'} ${m}${c || !extra ? '' : `  (${typeof extra === 'string' ? extra : JSON.stringify(extra)})`}`); if (!c) failures++; return c; };
export const eq = (a, b, m) => { const ok = JSON.stringify(a) === JSON.stringify(b); return assert(ok, ok ? m : `${m}\n      got  ${JSON.stringify(a)}\n      want ${JSON.stringify(b)}`); };

export function board(tree, port, dir, over = {}) {
  mkdirSync(dir, { recursive: true });
  const B = `http://127.0.0.1:${port}`;
  const env = { ...process.env, PORT: String(port), HOST: '127.0.0.1', DB_PATH: `${dir}/board.db`, ORCH_AUTH_TOKEN: KEY, ORCH_RELAY_SECRET: RELAY, ORCH_ADDON_WAIT_MS: '8000', ORCH_ADDONS_LIST: 'off', ORCH_OPEN_URL: `file:${dir}/opened.txt`, ...over };
  let p = null;
  const b = {
    B, dir, db: `${dir}/board.db`, pid: null,
    start: async (more = {}) => {
      p = spawn(process.execPath, ['src/server.js'], { cwd: `${P}/${tree}`, env: { ...env, ...more }, stdio: ['ignore', 'pipe', 'pipe'] });
      b.pid = p.pid;
      const log = (d) => appendFileSync(`${dir}/board.log`, d);
      p.stdout.on('data', log); p.stderr.on('data', log);
      for (let i = 0; i < 200; i++) { try { if ((await fetch(`${B}/health`)).ok) return (await (await fetch(`${B}/health`)).json()); } catch { /* not yet */ } await sleep(100); }
      throw new Error(`no board on ${port}`);
    },
    stop: async () => { if (!p || p.exitCode !== null || p.signalCode !== null) return; const gone = new Promise((ok) => p.once('exit', ok)); p.kill('SIGTERM'); await Promise.race([gone, sleep(5000).then(() => p.kill('SIGKILL'))]); await gone; },
    api: async (method, path, body, headers = {}) => {
      const r = await fetch(`${B}${path}`, { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
      const text = await r.text(); let json = null; try { json = JSON.parse(text); } catch { /* not JSON */ }
      return { status: r.status, body: json, text, cache: r.headers.get('cache-control') };
    },
    get: (path, h) => b.api('GET', path, undefined, h),
    post: (path, body, h) => b.api('POST', path, body, h),
    /** One MCP tool call as an agent, over the real /mcp. */
    tool: async (channel, agent, name, args) => {
      const h = { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'x-orchestratinator-key': KEY, 'x-channel': channel, 'x-agent': agent };
      const init = await fetch(`${B}/mcp`, { method: 'POST', headers: h, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 't', version: '1' } } }) });
      const sid = init.headers.get('mcp-session-id'); await init.text();
      return (await fetch(`${B}/mcp`, { method: 'POST', headers: { ...h, 'mcp-session-id': sid }, body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name, arguments: args } }) })).text();
    },
    /** A folder as the page sends one (test/addon-both.mjs's give): the files by name, base64. */
    give: (files, again = null) => b.post(`/api/addons/file${again ? `?again=${again}` : ''}`, { files: Object.fromEntries(Object.entries(files).map(([n, v]) => [n, Buffer.from(v).toString('base64')])) }),
  };
  return b;
}

/** test/addons.mjs's stand-in host: the real /api/host/* routes, `addon` work answered as a host does. */
export function makeHost(b, id, protocol, { name = id } = {}) {
  const { B } = b;
  const HOSTKEY = { 'content-type': 'application/json', 'x-orchestratinator-key': KEY };
  const knock = async (door, take) => { const r = await fetch(`${B}/api/host/${door}`, { method: 'POST', headers: HOSTKEY, body: JSON.stringify({ host_id: id, take }) }); return { status: r.status, body: await r.json(), take }; };
  const h = {
    id, name, boot: `${id}-run-1`, desks: [], seen: [], sources: {}, state: {}, done: [], stopped: false, loop: null, kept: {},
    register: async (over = {}) => { const r = await fetch(`${B}/api/host/register`, { method: 'POST', headers: HOSTKEY, body: JSON.stringify({ host_id: id, name, protocol, boot: h.boot, desks: h.desks, addons: 1, ...over }) }); return { status: r.status, body: await r.json() }; },
    send: (events) => fetch(`${B}/api/host/events`, { method: 'POST', headers: HOSTKEY, body: JSON.stringify({ host_id: id, events }) }).then((r) => r.json()),
    poll: async (wait = 0) => {
      const done = h.done.splice(0);
      const r = await fetch(`${B}/api/host/work?host_id=${encodeURIComponent(id)}&boot=${h.boot}&wait=${wait}${done.length ? `&done=${done.join(',')}` : ''}`, { headers: HOSTKEY });
      const { work = [] } = await r.json();
      for (const w of work) {
        h.seen.push(w); h.done.push(w.id);
        if (w.kind !== 'addon') continue;
        const answer = await (h.on[w.payload.op] ?? (() => ({ ok: true })))(w.payload);
        if (answer) await h.send([{ type: 'addon', req: w.payload.req, op: w.payload.op, ...answer }]);
      }
      return work;
    },
    run: () => { h.stopped = false; h.loop = (async () => { while (!h.stopped) { try { await h.poll(1); } catch { await sleep(50); } } })(); },
    stop: async () => { h.stopped = true; await h.loop; },
    on: {
      add: async (p) => {
        const got = await knock('addon-files', p.file?.take);
        if (got.status !== 200) return { ok: false, error: got.body.code };
        const text = (n) => { const f = got.body.files.find((y) => y.name === n); return f ? Buffer.from(f.data, 'base64').toString('utf8') : null; };
        const m = p.manifest;
        const same = p.keep === true && h.sources[p.id] === 'file';
        h.sources[p.id] = 'file';
        return { ok: true, manifest: m, icon: m.icon ? text(m.icon) : null, view: m.view ? text(m.view.entry_point) : null, sizes: { connector: 2000 }, same_source: same, dropped: [] };
      },
      sync: (p) => ({ ok: true, states: p.addons.map((a) => ({ id: a.id, state: h.state[a.id] ?? { code: 'ok' } })) }),
      check: (p) => ({ ok: true, state: h.state[p.id] ?? { code: 'ok' } }),
      forget: () => ({ ok: true }),
    },
  };
  return h;
}
export const VIEW = '<meta http-equiv="Content-Security-Policy" content="default-src *"><script>parent.postMessage({orch:1,type:"ready",api:1},"*")</script><p>Sample</p>';
const BASE = { manifest_version: 1, version: '1.0.0', description: 'A sample add-on.', author: { name: 'APPideas' } };
export const PLAIN = { ...BASE, id: 'plain', name: 'Plain', view: { entry_point: 'view.html', scope: 'board' } };
export const CLOCK = { ...BASE, id: 'clock', name: 'Clock', compatibility: { orchestratinator: '>=0.20.3' }, reads: ['work'], storage: true, view: { entry_point: 'view.html', scope: 'floor' } };
export const filesOf = (m) => ({ 'addon.json': JSON.stringify(m), 'view.html': VIEW });
export const save = (file, v) => writeFileSync(file, typeof v === 'string' ? v : `${JSON.stringify(v, null, 2)}\n`);
/** The skill's comparison: every row of `doc` value for value in `back`, admin_events allowed its backup.* audit rows. */
export function compare(doc, back, out, label) {
  let all = true;
  for (const [t, rows] of Object.entries(doc.tables)) {
    if (!(t in (out.tables ?? {})) || out.tables[t].skipped) { console.log(`  note: ${t} not restored (${JSON.stringify(out.tables?.[t] ?? 'absent from the answer')})`); continue; }
    const got = back.tables[t] ?? [];
    const skip = new Set(out.tables[t].ignored_columns ?? []);
    const extras = got.slice(rows.length);
    let same = t === 'admin_events' ? got.length >= rows.length && extras.every((r) => r.action?.startsWith('backup.')) : got.length === rows.length;
    let diff = same ? '' : `rows ${rows.length} in the file, ${got.length} on the board`;
    for (let i = 0; same && i < rows.length; i++) for (const [k, v] of Object.entries(rows[i])) { if (skip.has(k)) continue; if (got[i][k] !== v) { diff = `${t}[${i}].${k}: file ${JSON.stringify(v)}, board ${JSON.stringify(got[i][k])}`; same = false; break; } }
    if (rows.length || !same) assert(same, `${label}: ${t}: ${rows.length} rows value for value${t === 'admin_events' && extras.length ? ` (+${extras.length} backup.* audit row(s))` : ''}`, diff);
    all &&= same;
  }
  return all;
}
