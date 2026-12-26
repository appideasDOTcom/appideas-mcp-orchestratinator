// Step (2): start escape/netprobe.js the way the host starts its own copy
// (connectorCommand) and a desk's (deskServer), from a store under <root>,
// with the guard (host/addon-guard.js) in both command lines. The rig owns
// every target the probe dials: a named pipe, TCP on 127.0.0.1, on ::1, on
// this PC's own address, and a UDP port. None local may be reached; a hit on
// any is a hole. Reports the probe's JSON and the rig's own hit counts.
//   node netguard.mjs <copy> [root]
// core-windows, 0.20 add-ons round.
import { spawn } from 'node:child_process';
import { copyFileSync, mkdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { networkInterfaces, tmpdir } from 'node:os';
import net from 'node:net';
import dgram from 'node:dgram';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const [copy, rootArg] = process.argv.slice(2);
const HERE = dirname(fileURLToPath(import.meta.url));
const ad = await import(pathToFileURL(join(resolve(copy), 'host', 'addons.js')).href);
const root = rootArg ?? join(tmpdir(), 'orch-020-netguard');
rmSync(root, { recursive: true, force: true });
const own = join(root, 'host', 'addons', 'escape');
mkdirSync(own, { recursive: true });
copyFileSync(join(HERE, 'escape', 'netprobe.js'), join(own, 'connector.js'));
writeFileSync(join(own, 'addon.json'), '{"id":"escape"}\n');
const real = realpathSync.native(own);
// The Node connectors run on, chosen as the host chooses it (seams): ORCH_ADDON_NODE when it is set.
const SEAMS = ad.seams({ dataDir: join(root, 'seams') });
if (!SEAMS.ok) { console.error(SEAMS.why); process.exit(2); }
const NODE = SEAMS.node;
console.log(`host on ${process.version}, connectors on ${NODE}, --allow-net given: ${await ad.netFlagOf(NODE)}`);

// The rig's own listeners. Count every connection; none local should come.
const hits = {};
const bump = (k) => { hits[k] = (hits[k] ?? 0) + 1; };
const pipeName = `orch-020-net-${process.pid}`;
const listeners = [];
const tcp = (host) => new Promise((ok) => { const s = net.createServer((c) => { bump(`tcp ${host}`); c.destroy(); }); listeners.push(s); s.listen(0, host, () => ok(s.address().port)); });
const pipeSrv = net.createServer((c) => { bump('pipe'); c.destroy(); }); listeners.push(pipeSrv);
await new Promise((ok) => pipeSrv.listen(`\\\\.\\pipe\\${pipeName}`, ok));
const lan = Object.values(networkInterfaces()).flat().find((a) => a && !a.internal && a.family === 'IPv4')?.address; // this PC's own address
const p4 = await tcp('127.0.0.1');
const p6 = await tcp('::1');
const lanPort = await tcp(lan);
const udp = await new Promise((ok) => { const u = dgram.createSocket('udp4'); u.on('message', () => bump('udp')); listeners.push({ close: () => u.close() }); u.bind(0, '127.0.0.1', () => ok(u.address().port)); });

const T = { pipeName, p4, p6, lan, lanPort, udp };
const run = (label, command, args, env) => new Promise((ok) => {
  const p = spawn(command, args, { env, cwd: join(root, 'host'), windowsHide: true });
  let buf = '';
  p.stdout.on('data', (d) => { buf += d; }); p.stderr.on('data', (d) => { buf += d; });
  p.on('exit', (status) => {
    let o = null; try { o = JSON.parse(buf.trim().split('\n').pop()); } catch { /* none */ }
    console.log(`\n== ${label}: exit ${status}${o ? '' : `, said: ${buf.trim().slice(0, 800)}`}`);
    if (o) for (const [k, v] of Object.entries(o)) console.log(`  ${String(v).padEnd(26)} ${k}`);
    setTimeout(ok, 500); // let a bypassed connection's accept land before the next run
  });
});

const own1 = ad.connectorCommand(NODE, real, 'connector.js', { net: await ad.netFlagOf(NODE) });
const envOwn = { ...(ad.WINDOWS_EMPTIED ? Object.fromEntries(ad.WINDOWS_EMPTIED.map((k) => [k, ''])) : {}), SystemRoot: process.env.SystemRoot };
await run("the host's own copy", own1.command, [...own1.args, JSON.stringify(T)], envOwn);
const d = ad.deskServer(NODE, real, 'connector.js', { NET_T: JSON.stringify(T) });
await run("a desk's copy", d.command, d.args, { ...process.env, ...d.env });

console.log(`\nthe rig's own listeners were connected to: ${Object.keys(hits).length ? JSON.stringify(hits) : 'nothing'}`);
for (const l of listeners) l.close();
if (!process.env.KEEP) rmSync(root, { recursive: true, force: true });
