#!/usr/bin/env node
/**
 * A contract on ANOTHER channel, read or edited in place, never retyped.
 * scripts/contract.mjs speaks only to this folder's own channel; the
 * desktop app's contracts (orchestratinator.consumed, .attention,
 * .window_moves, .app_setup, which coordinator keeps) live on the
 * orchestratinator-desktop channel, and orchestratinator.consumed is about
 * 30 KB: retyped through set_contract, a paragraph drifts (0.17.7, the
 * orchKeys and list-window entries were added this way instead).
 *
 *   node contract-other.mjs get  <channel> <key> [out.json]
 *   node contract-other.mjs edit <channel> <key> <expected-version> <edit.mjs>
 *
 * edit.mjs default-exports `(value) => value`, changed in place or returned.
 * `edit` refuses when the board's version is not <expected-version>
 * (somebody set it since you read it), and prints the new version.
 * Run from the repo (any Node 18+; no better-sqlite3 is loaded):
 * this speaks MCP with this folder's own binding (as contract.mjs does).
 * Nothing it reads is saved into the repo: other channels' contracts may
 * name where we test, and this repo is public.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

function binding() {
  const cwd = resolve(process.cwd());
  let b = null;
  try { b = JSON.parse(readFileSync(join(homedir(), '.claude.json'), 'utf8')).projects?.[cwd]?.mcpServers ?? null; } catch { /* none */ }
  if (!b || !Object.keys(b).length) { try { b = JSON.parse(readFileSync(join(cwd, '.mcp.json'), 'utf8')).mcpServers ?? null; } catch { /* none */ } }
  const s = b ? Object.values(b).find((x) => /\/mcp$/.test(x?.url ?? '') && x.headers) : null;
  if (!s) throw new Error(`no board binding for ${cwd} (local scope in ~/.claude.json, or .mcp.json)`);
  const expand = (v) => String(v).replace(/\$\{([A-Z0-9_]+)(?::-([^}]*))?\}/g, (_, n, d) => process.env[n] ?? d ?? '');
  return { url: s.url, headers: Object.fromEntries(Object.entries(s.headers).map(([k, v]) => [k, expand(v)])) };
}

async function client() {
  const { url, headers } = binding();
  const h = { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers };
  const init = await fetch(url, { method: 'POST', headers: h, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'contract.mjs', version: '1' } } }) });
  await init.text();
  if (!init.ok) throw new Error(`the board at ${url} answered ${init.status} to initialize`);
  const sid = init.headers.get('mcp-session-id');
  const hs = { ...h, 'mcp-session-id': sid };
  await fetch(url, { method: 'POST', headers: hs, body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) }).then((x) => x.text());
  let id = 1;
  const call = async (name, args = {}) => {
    const r = await fetch(url, { method: 'POST', headers: hs, body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method: 'tools/call', params: { name, arguments: args } }) });
    const text = await r.text();
    const data = text.includes('data:') ? text.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5)).join('') : text;
    const j = JSON.parse(data);
    if (j.error) throw new Error(`${name}: ${j.error.message ?? JSON.stringify(j.error)}`);
    return JSON.parse(j.result.content[0].text);
  };
  const close = () => fetch(url, { method: 'DELETE', headers: hs }).catch(() => {});
  return { call, close, url, who: `${headers['X-Channel'] ?? headers['x-channel']}/${headers['X-Agent'] ?? headers['x-agent']}` };
}

const [cmd, channel, key, a3, a4] = process.argv.slice(2);
if (!['get', 'edit'].includes(cmd) || !channel || !key) { console.error('usage: get <channel> <key> [out.json] | edit <channel> <key> <expected-version> <edit.mjs>'); process.exit(2); }
const c = await client();
try {
  const got = await c.call('get_contract', { channel, key });
  if (!got.entry) { console.error(`${key}: not on ${channel}`); process.exit(1); }
  if (cmd === 'get') {
    const text = `${JSON.stringify(got.entry.value, null, 2)}\n`;
    if (a3) { writeFileSync(a3, text); console.log(`${key} v${got.entry.version} → ${a3}`); } else process.stdout.write(text);
  } else {
    if (String(got.entry.version) !== String(a3)) { console.error(`${key} is v${got.entry.version} on ${channel}, not v${a3}: read it again first`); process.exit(1); }
    const edit = (await import(pathToFileURL(resolve(a4)).href)).default;
    const v = got.entry.value;
    const out = (await edit(v)) ?? v;
    const r = await c.call('set_contract', { channel, key, value: out });
    console.log(`${key}: set as v${r.version ?? r.entry?.version ?? '?'} on ${channel}`);
  }
} finally { await c.close(); }
