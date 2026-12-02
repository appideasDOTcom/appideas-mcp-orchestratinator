/**
 * One board tool call as an agent, for the scratch board: what an agent's own
 * Claude Code does over MCP (the stand-in behind each desk connects to
 * nothing). Used to give a desk mail, so it needs a nudge (board.mobile,
 * "nudges"): `st` is the scratch board's state.json (port, key).
 */
export async function mcpCall(st, channel, agent, tool, args = {}) {
  const base = `http://127.0.0.1:${st.port}/mcp`;
  const h = { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'X-Channel': channel, 'X-Agent': agent, 'x-orchestratinator-key': st.key };
  const init = await fetch(base, { method: 'POST', headers: h, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'mobile-scratch', version: '0' } } }) });
  await init.text();
  const sid = init.headers.get('mcp-session-id');
  await fetch(base, { method: 'POST', headers: { ...h, 'mcp-session-id': sid }, body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) }).then((r) => r.text());
  const r = await fetch(base, { method: 'POST', headers: { ...h, 'mcp-session-id': sid }, body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: tool, arguments: args } }) });
  const text = await r.text();
  const data = text.includes('data:') ? text.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5)).join('') : text;
  return JSON.parse(JSON.parse(data).result.content[0].text);
}

/** Leave `agent` one unread board message, from a colleague on its floor. */
export async function mail(st, channel, agent, from = 'postie', body = 'a message waiting on the board') {
  await mcpCall(st, channel, agent, 'whoami');
  return mcpCall(st, channel, from, 'send_message', { body, to: agent });
}
