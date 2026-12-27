'use strict';
const TOOLS = ['echo', 'whoami', 'check'].map((name) => ({ name, description: name, inputSchema: { type: 'object', properties: {} } }));
let buf = '';
const send = (m) => process.stdout.write(JSON.stringify(m) + '\n');
process.stdin.setEncoding('utf8');
process.stdin.on('data', (d) => {
  buf += d;
  for (let at = buf.indexOf('\n'); at >= 0; at = buf.indexOf('\n')) {
    const line = buf.slice(0, at); buf = buf.slice(at + 1);
    let m; try { m = JSON.parse(line); } catch { continue; }
    if (m.id === undefined) continue;
    if (m.method === 'initialize') send({ jsonrpc: '2.0', id: m.id, result: { protocolVersion: m.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'sample', version: '1' } } });
    else if (m.method === 'tools/list') send({ jsonrpc: '2.0', id: m.id, result: { tools: TOOLS } });
    else if (m.method === 'tools/call') {
      const t = String(m.params.arguments?.text ?? '');
      const ms = /^HOLD (\d+)$/.exec(t)?.[1];
      const reply = () => send({ jsonrpc: '2.0', id: m.id, result: { content: [{ type: 'text', text: m.params.name === 'check' ? 'ok' : 'did ' + t + ' pid ' + process.pid }], ...(m.params.name === 'check' ? { structuredContent: { status: 'ok' } } : {}) } });
      if (ms) setTimeout(reply, Number(ms)); else reply();
    } else send({ jsonrpc: '2.0', id: m.id, result: {} });
  }
});
