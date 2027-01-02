// An agent's MCP calls on the scratch board: node mcp.mjs <channel> <agent> <tool> [json args]
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { readFileSync } from 'node:fs';
const [channel, agent, tool, args = '{}'] = process.argv.slice(2);
const W = process.env.UPDATE_WALK; if (!W) { console.error('set UPDATE_WALK to the walk\'s scratch folder (README.md)'); process.exit(2); }
const key = readFileSync(`${W}/fix/key`, 'utf8').trim();
const t = new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${process.env.UPDATE_WALK_PORT || 8787}/mcp`), { requestInit: { headers: { 'x-orchestratinator-key': key, 'x-orchestratinator-channel': channel, 'x-orchestratinator-agent': agent } } });
const c = new Client({ name: 'update-walk', version: '0' });
await c.connect(t);
if (tool === 'tools') console.log((await c.listTools()).tools.map((x) => x.name).join(' '));
else { const r = await c.callTool({ name: tool, arguments: JSON.parse(args) }); console.log(r.isError ? 'ERROR ' : '', r.content?.[0]?.text?.slice(0, 1500)); }
await c.close();
