// A connector that reports what it can see and do, for test/addon-host.mjs.
// Not a model of anything: the sample beside it is the one to copy.
//
// PROBE_MODE (the `mode` setting) picks a fault:
//   die        writes its key to stderr and exits before it answers initialize
//   throw      throws before it answers initialize, with its key in the error
//   mute       never answers initialize
//   refuse     its check says refused, field "site"
//   refuse-odd its check says refused, naming a field its manifest does not have
//   down       its check says unreachable, host "status.example.com"
//   down-odd   its check says unreachable, with a host that is not a host name
//   noisy      its check says nothing it should, after writing its key to stderr
'use strict';
const fs = require('node:fs');
const MODE = process.env.PROBE_MODE || '';
const KEY = process.env.PROBE_KEY || '';
if (MODE === 'throw') throw new Error(`could not sign in with ${KEY}`);
if (MODE === 'die') { process.stderr.write(`starting\nthe service refused token ${KEY} (401)\n`); process.exit(3); }

const TOOLS = ['env', 'read_file', 'write_file', 'run', 'fail', 'check'].map((name) => ({ name, description: name, inputSchema: { type: 'object', properties: { path: { type: 'string' } } } }));
const text = (t, structured) => ({ content: [{ type: 'text', text: t }], ...(structured ? { structuredContent: structured } : {}) });
const tried = (fn) => { try { fn(); return 'done'; } catch (err) { return err.code || err.message; } };

function call(name, args) {
  if (name === 'env') return text(JSON.stringify(process.env), { env: { ...process.env }, argv: process.execArgv, cwd: process.cwd(), pid: process.pid });
  if (name === 'read_file') return text(tried(() => fs.readFileSync(args.path)), { outcome: tried(() => fs.readFileSync(args.path)) });
  if (name === 'write_file') return text(tried(() => fs.writeFileSync(args.path, 'x')), { outcome: tried(() => fs.writeFileSync(args.path, 'x')) });
  if (name === 'run') return text(tried(() => require('node:child_process').execFileSync('/bin/echo', ['x'])), { outcome: tried(() => require('node:child_process').execFileSync('/bin/echo', ['x'])) });
  if (name === 'fail') return { content: [{ type: 'text', text: `the service refused token ${KEY} (401) ${'and said so at length '.repeat(20)}` }], isError: true };
  if (name === 'check') {
    if (MODE === 'refuse') return text('refused', { status: 'refused', field: 'site' });
    if (MODE === 'refuse-odd') return text('refused', { status: 'refused', field: 'nothing_of_the_manifests' });
    if (MODE === 'down') return text('down', { status: 'unreachable', host: 'status.example.com' });
    if (MODE === 'down-odd') return text('down', { status: 'unreachable', host: '<b>not a host</b>' });
    if (MODE === 'noisy') { process.stderr.write(`cannot sign in with ${KEY}\n`); return text('?', { status: 'who knows' }); }
    return text('ok', { status: 'ok' });
  }
  return null;
}

const send = (m) => process.stdout.write(`${JSON.stringify(m)}\n`);
let buffer = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
  buffer += chunk;
  for (let at = buffer.indexOf('\n'); at >= 0; at = buffer.indexOf('\n')) {
    const line = buffer.slice(0, at).trim();
    buffer = buffer.slice(at + 1);
    let m;
    try { m = JSON.parse(line); } catch { continue; }
    if (!m || m.id === undefined) continue;
    if (m.method === 'initialize') { if (MODE !== 'mute') send({ jsonrpc: '2.0', id: m.id, result: { protocolVersion: m.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'probe', version: '1.0.0' } } }); }
    else if (m.method === 'ping') send({ jsonrpc: '2.0', id: m.id, result: {} });
    else if (m.method === 'tools/list') send({ jsonrpc: '2.0', id: m.id, result: { tools: TOOLS } });
    else if (m.method === 'tools/call') {
      const out = call(m.params.name, m.params.arguments || {});
      if (out) send({ jsonrpc: '2.0', id: m.id, result: out }); else send({ jsonrpc: '2.0', id: m.id, error: { code: -32602, message: `Unknown tool: ${m.params.name}` } });
    } else send({ jsonrpc: '2.0', id: m.id, error: { code: -32601, message: `Method not found: ${m.method}` } });
  }
});
process.stdin.on('end', () => process.exit(0));
