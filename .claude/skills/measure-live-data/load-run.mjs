/** One side of load-before-after.sh, which starts the board and has the why. */
import http from 'node:http';
import { execFileSync } from 'node:child_process';
import { browser, open } from '../verify-ui-change/drive.mjs';
import { boardProtocol } from '../verify-ui-change/board-protocol.mjs';
import { mcpCall } from '../mobile-scratch-board/mcp.mjs';

const [name, srv, secs, mode] = [process.argv[2], process.argv[3], Number(process.argv[4]), process.argv[5]];
const BOARD = 'http://127.0.0.1:9960';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const key = { 'content-type': 'application/json', 'x-orchestratinator-key': 'k' };
const post = (p, b) => fetch(BOARD + p, { method: 'POST', headers: key, body: JSON.stringify(b) }).then(async (r) => ({ s: r.status, j: await r.json().catch(() => null) }));

// The proxy counts what each address sends a window or the phone, headers aside.
const seen = new Map();
let counting = false;
const proxy = http.createServer((req, res) => {
  const who = req.headers['x-phone'] ? 'phone ' : '';
  const path = `${who}${req.url.split('?')[0]}`;
  const up = http.request({ host: '127.0.0.1', port: 9960, path: req.url, method: req.method, headers: req.headers }, (r) => {
    res.writeHead(r.statusCode, r.headers);
    const row = seen.get(path) ?? { n: 0, bytes: 0 };
    seen.set(path, row);
    if (counting) row.n += 1;
    r.on('data', (d) => { if (counting) row.bytes += d.length; });
    r.pipe(res);
  });
  up.on('error', () => res.destroy());
  res.on('close', () => up.destroy());
  req.pipe(up);
});
await new Promise((r) => proxy.listen(9961, '127.0.0.1', r));

const whole = await fetch(`${BOARD}/api/floor`).then((r) => r.json());
const { version } = await fetch(`${BOARD}/health`).then((r) => r.json());
const protocol = await boardProtocol(BOARD);
// The pretend host is the one that holds the most desks in the copy.
const desksOf = whole.channels.flatMap((c) => c.desks.filter((d) => d.hosted?.host_id).map((d) => ({ channel: c.channel, agent: d.agent, host: d.hosted.host_id, cwd: d.hosted.cwd ?? `/repo/${c.channel}/${d.agent}`, window: 'proc:1', session_id: d.hosted.session_id })));
const host = [...new Set(desksOf.map((d) => d.host))].sort((a, b) => desksOf.filter((d) => d.host === b).length - desksOf.filter((d) => d.host === a).length)[0];
const mine = desksOf.filter((d) => d.host === host);
const register = () => post('/api/host/register', { host_id: host, name: 'loadbox', protocol, turns: true, now: new Date().toISOString(), desks: mine });
const step = (t) => console.error(`${new Date().toISOString().slice(11, 19)} ${t}`);
const reg = await register();
if (reg.s !== 200) throw new Error(`register: ${JSON.stringify(reg)}`);
const beat = setInterval(register, 60_000);
const five = mine.slice(0, 5);
let n = 0;
const work = mode === 'quiet' ? null : setInterval(() => {
  const d = five[n % five.length]; n += 1;
  const events = [...(n <= 5 ? [{ type: 'state', channel: d.channel, agent: d.agent, state: 'working' }] : []),
    { type: 'turn', channel: d.channel, agent: d.agent, session_id: d.session_id, role: n % 4 ? 'tool' : 'assistant', tool_name: n % 4 ? 'Bash' : undefined, tool_input: n % 4 ? { command: `npm test -- ${n}` } : undefined, text: n % 4 ? '' : `Step ${n} is done; the next one reads the log. `.repeat(6) }];
  post('/api/host/events', { host_id: host, events });
  if (n % 10 === 0) mcpCall({ port: 9960, key: 'k' }, d.channel, d.agent, 'send_message', { body: `note ${n}` }).catch(() => {});
}, 1000);

// A loaded machine can take longer than drive.mjs waits; the Chrome it started
// is still coming up, so the next look finds it.
let up = null;
for (let i = 0; i < 5 && !up; i++) up = await browser().catch((e) => { if (i === 4) throw e; return null; });
step('Chrome is up');
const pages = [];
for (const view of ['floor', 'board', 'floor']) { pages.push(await open({ base: 'http://localhost:9961', view, floor: '' })); step(`a ${view} window is drawn`); }
const asked = await fetch(`${BOARD}/api/floor?since=`).then((r) => r.json());
let rev = asked.rev == null ? undefined : '';
const phone = setInterval(async () => {
  const q = rev === undefined ? '' : `?since=${encodeURIComponent(rev)}`;
  const a = await fetch(`http://127.0.0.1:9961/api/floor${q}`, { headers: { 'x-phone': '1' } }).then((r) => r.json()).catch(() => null);
  if (rev !== undefined && a?.rev) rev = a.rev;
}, 4000);
await sleep(15_000); // everything read once, the first draws done

const cpu = (pid) => { let t; try { t = execFileSync('ps', ['-o', 'time=', '-p', String(pid)], { encoding: 'utf8' }); } catch { return null; } return t.trim().split(/[:]/).map(Number).reduce((a, x) => a * 60 + x, 0); };
const ps = () => execFileSync('ps', ['-Axo', 'pid=,command='], { encoding: 'utf8', maxBuffer: 5e7 }).split('\n');
// This Chrome's own windows: other checks on this machine run theirs.
const profile = /--user-data-dir=(\S+)/.exec(ps().find((l) => l.includes('--remote-debugging-port=9962') && !l.includes('--type=')) ?? '')?.[1];
const renderers = () => ps().filter((l) => profile && l.includes(profile) && l.includes('--type=renderer')).map((l) => Number(l.trim().split(/\s+/)[0]));
const server = Number(execFileSync('ps', ['-Axo', 'pid=,ppid=,command='], { encoding: 'utf8', maxBuffer: 5e7 }).split('\n').map((l) => l.trim().split(/\s+/)).find((l) => l[1] === srv && l.includes('src/server.js'))?.[0] ?? srv);
const r0 = new Map(renderers().map((p) => [p, cpu(p)])); const c0 = cpu(server); const t0 = Date.now();
counting = true; await sleep(secs * 1000); counting = false;
const took = (Date.now() - t0) / 1000; const c1 = cpu(server); const rs = renderers().map((p) => [cpu(p), r0.get(p) ?? 0]).filter(([a]) => a !== null);
const rows = [...seen].filter(([, v]) => v.n).sort((a, b) => b[1].bytes - a[1].bytes);
const total = rows.reduce((a, [, v]) => a + v.bytes, 0);
console.log(`\n${name} (board ${version}): ${(total / took / 1000).toFixed(1)} KB/s, board ${((c1 - c0) / took * 100).toFixed(1)}% of a core, windows ${(rs.reduce((a, [x, y]) => a + x - y, 0) / took * 100).toFixed(1)}% (${rs.length} processes)`);
for (const [p, v] of rows.slice(0, 9)) console.log(`  ${p.padEnd(30)} ${String(v.n).padStart(5)} reads ${(v.bytes / 1000).toFixed(0).padStart(8)} KB`);
for (const p of pages) { const s = await p.evalJs(`JSON.stringify([window.floorReader?.stats ?? null, window.stateReader?.stats ?? null])`).catch(() => null); if (s && s !== '[null,null]') console.log(`  window: ${s}`); }
clearInterval(beat); clearInterval(work); clearInterval(phone);
process.exit(0);
