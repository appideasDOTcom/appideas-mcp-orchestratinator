// The Sample add-on's connector: a small program that gives agents three tools.
//
// It speaks MCP over stdin and stdout, one JSON-RPC message a line, and uses
// nothing but Node itself: no packages, no second file. Orchestratinator
// starts it as
//
//   node --permission --allow-fs-read=<this folder> --disallow-code-generation-from-strings connector.js
//
// so it can read its own folder and reach the network, and nothing else: no
// other file, no writing, no other program. Its environment holds only what
// addon.json's server.mcp_config.env names. Two copies may run at once (a
// desk's, and one for the check and the view), and either may be ended and
// started again between two calls, so it keeps nothing in memory from one
// call to the next.
'use strict';

const GREETING = process.env.SAMPLE_GREETING || 'Hello';
// A setting marked sensitive. Never write it to stderr or return it from a tool.
const KEY = process.env.SAMPLE_KEY || '';

// The names here are the ones addon.json lists in server.tools. The two
// lists must be equal, or Orchestratinator gives the connector to no desk.
const TOOLS = [
  {
    name: 'echo',
    description: 'Return the given text after the greeting.',
    inputSchema: { type: 'object', properties: { text: { type: 'string', description: 'The text to return.' } }, required: ['text'] },
  },
  {
    name: 'whoami',
    description: 'Say whether a key is set. Never returns the key.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'check',
    description: 'Say whether the add-on can reach its service with its settings.',
    inputSchema: { type: 'object', properties: {} },
  },
];

// A result is always text, since that is what an agent reads. `structured`
// goes beside it when the view reads the same tool.
const result = (text, structured) => ({ content: [{ type: 'text', text }], ...(structured ? { structuredContent: structured } : {}) });
const failure = (text) => ({ content: [{ type: 'text', text }], isError: true });

function call(name, args) {
  if (name === 'echo') {
    if (typeof args.text !== 'string') return failure('echo needs text.');
    const said = `${GREETING}, ${args.text}`;
    return result(said, { said });
  }
  if (name === 'whoami') return result(KEY ? 'A key is set.' : 'No key is set.', { key_set: KEY !== '' });
  if (name === 'check') {
    // The check tool: no arguments, one line of text, and a status the
    // board draws. A real connector makes one small request to its service
    // here. `refused` names the setting to fix; `unreachable` names the host.
    if (KEY === 'bad') return result('The key was refused.', { status: 'refused', field: 'key' });
    if (KEY === 'down') return result('example.com did not answer.', { status: 'unreachable', host: 'example.com' });
    return result('Connected.', { status: 'ok' });
  }
  return null;
}

const send = (message) => process.stdout.write(`${JSON.stringify(message)}\n`);

function receive(line) {
  let m;
  try { m = JSON.parse(line); } catch { return; }
  // No id: a notification (notifications/initialized). Nothing is answered.
  if (!m || m.id === undefined) return;
  const answer = (value) => send({ jsonrpc: '2.0', id: m.id, result: value });
  const refuse = (code, message) => send({ jsonrpc: '2.0', id: m.id, error: { code, message } });
  if (m.method === 'initialize') {
    // Answer with the version asked for. This connector knows no other.
    answer({ protocolVersion: (m.params && m.params.protocolVersion) || '2025-11-25', capabilities: { tools: {} }, serverInfo: { name: 'sample', version: '1.0.0' } });
  } else if (m.method === 'ping') {
    answer({});
  } else if (m.method === 'tools/list') {
    answer({ tools: TOOLS });
  } else if (m.method === 'tools/call') {
    const params = m.params || {};
    const out = call(params.name, params.arguments || {});
    if (out) answer(out); else refuse(-32602, `Unknown tool: ${params.name}`);
  } else {
    // A request it does not know gets an error, not silence.
    refuse(-32601, `Method not found: ${m.method}`);
  }
}

let buffer = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
  buffer += chunk;
  for (let at = buffer.indexOf('\n'); at >= 0; at = buffer.indexOf('\n')) {
    const line = buffer.slice(0, at).trim();
    buffer = buffer.slice(at + 1);
    if (line) receive(line);
  }
});
// It ends when its input closes, and when it is asked to.
process.stdin.on('end', () => process.exit(0));
process.on('SIGINT', () => process.exit(0));
process.on('SIGTERM', () => process.exit(0));
