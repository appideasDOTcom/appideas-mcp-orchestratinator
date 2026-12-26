// A desk's copy of a connector, started the way a desk's Claude Code starts
// it (deskServer's command, args, env over this environment), and asked
// initialize, tools/list and one call. Prints what it said on each stream.
//   node desk-launch.mjs <copy> <addon dir> <entry> [tool] [argsJSON] [KEY=VAL...]
// Also `--own` as the first argument: the host's own copy (spec), not a desk's.
// core-windows, 0.20 add-ons round.
import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { join, resolve } from 'node:path';
import { realpathSync } from 'node:fs';

const argv = process.argv.slice(2);
const own = argv[0] === '--own'; if (own) argv.shift();
const [copy, dirIn, entry, tool = 'env', toolArgs = '{}', ...kv] = argv;
const ad = await import(pathToFileURL(join(resolve(copy), 'host', 'addons.js')).href);
const dir = realpathSync.native(dirIn);
const env = Object.fromEntries(kv.map((s) => [s.slice(0, s.indexOf('=')), s.slice(s.indexOf('=') + 1)]));
let cmd, opts;
if (own) {
  const c = ad.connectorCommand(process.execPath, dir, entry);
  const sys = process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {};
  cmd = c; opts = { cwd: process.env.W_CWD || dir, env: { ...sys, ...env } };
} else {
  const s = ad.deskServer(process.execPath, dir, entry, env);
  cmd = s; opts = { cwd: process.env.W_CWD || process.cwd(), env: { ...process.env, ...s.env } };
}
const t0 = Date.now();
const child = spawn(cmd.command, cmd.args, { ...opts, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
let out = '', err = '';
child.stdout.on('data', (d) => { out += d; });
child.stderr.on('data', (d) => { err += d; });
const send = (o) => child.stdin.write(`${JSON.stringify(o)}\n`);
send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'w', version: '1' } } });
send({ jsonrpc: '2.0', method: 'notifications/initialized' });
send({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
send({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: tool, arguments: JSON.parse(toolArgs) } });
const ms = Number(process.env.W_WAIT_MS || 3000);
setTimeout(() => { child.stdin.end(); setTimeout(() => { try { child.kill(); } catch {} }, 500); }, ms);
child.on('exit', (code, sig) => {
  console.log(JSON.stringify({ pid: child.pid, code, sig, ms: Date.now() - t0 }));
  for (const l of out.split('\n').filter(Boolean)) { try { const m = JSON.parse(l); console.log(`id ${m.id}:`, JSON.stringify(m.result ?? m.error).slice(0, Number(process.env.W_MAX || 1500))); } catch { console.log('out:', l.slice(0, 300)); } }
  if (err) console.log('stderr:', err.slice(0, 2000));
});
