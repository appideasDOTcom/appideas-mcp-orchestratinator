#!/usr/bin/env node
/**
 * Could a service's own tools be an add-on that a person signs in to
 * (server.type "remote")? And, with --tools, what are its tools?
 *
 *   node service-facts.mjs <the server's https address> <site> [<site>…]
 *   node service-facts.mjs --tools <out.json> <address> <site>… --scopes "<a b c>"
 *
 * The first asks what any program may ask and signs in to nothing: it is the
 * host's own `find`, so a yes or a no here is the one a person would meet. It
 * says which site is missing when the way leads to one that is not named.
 *
 * The second opens the service's sign-in page in the browser of whoever is at
 * this computer. ASK COSTMO FIRST, by dialog, with what it will do. It lists
 * the tools and calls none, then gives the sign-in back. The tokens stay in
 * this process; the file holds the tool list only. It is another company's
 * text: keep it out of a public repository.
 */
import { writeFileSync } from 'node:fs';
import { find } from '../../../host/addon-signin.js';

const args = process.argv.slice(2);
const take = (name) => { const i = args.indexOf(name); return i < 0 ? null : args.splice(i, 2)[1]; };
const out = take('--tools'), scopes = take('--scopes');
const [url, ...sites] = args;
if (!url || !sites.length) { console.error('usage: service-facts.mjs [--tools <out.json> --scopes "<…>"] <address> <site>…'); process.exit(2); }
let f;
try { f = await find({ url }, sites); } catch (err) { console.log(`NO: ${err.code ?? err.name}: ${err.message}`); process.exit(1); }
console.log('YES: a program can register itself and sign a person in.');
for (const [k, v] of Object.entries(f)) console.log(`  ${k.padEnd(10)} ${v}`);
// Every scope the server lists, as one line to paste after --scopes. Ask
// for all of them: with 7 of Trello's 12, Atlassian's Accept stayed disabled
// and its page said nothing (2026-12-25). Read from the metadata the 401
// names; a server that names none prints nothing here.
try {
  const r = await fetch(url, { method: 'POST', redirect: 'error', headers: { 'content-type': 'application/json' }, body: '{}', signal: AbortSignal.timeout(10000) });
  r.body?.cancel().catch(() => {});
  const at = /resource_metadata="([^"]+)"/.exec(r.headers.get('www-authenticate') ?? '')?.[1];
  const host = at ? new URL(at).hostname : '';
  if (at && at.startsWith('https://') && sites.some((x) => host === x || host.endsWith(`.${x}`))) {
    const m = await (await fetch(at, { redirect: 'error', signal: AbortSignal.timeout(10000) })).json();
    if (Array.isArray(m.scopes_supported) && m.scopes_supported.length) console.log(`  scopes     ${m.scopes_supported.filter((x) => typeof x === 'string').join(' ')}`);
  }
} catch { /* the YES above stands without it */ }
if (!out) process.exit(0);

const { createServer } = await import('node:http');
const { createHash, randomBytes } = await import('node:crypto');
const { openUrl } = await import('../../../host/open-url.js');
const b64 = (b) => b.toString('base64url'), verifier = b64(randomBytes(32)), state = b64(randomBytes(16));
const post = async (at, body, type = 'application/x-www-form-urlencoded') => { const r = await fetch(at, { method: 'POST', redirect: 'error', headers: { 'content-type': type, accept: 'application/json' }, body, signal: AbortSignal.timeout(15000) }); const t = await r.text(); try { return { status: r.status, json: JSON.parse(t) }; } catch { return { status: r.status, json: {} }; } };
let done; const came = new Promise((ok) => { done = ok; });
const door = createServer((q, r) => { const g = new URL(q.url, 'http://127.0.0.1'); if (g.pathname !== '/callback') { r.writeHead(404).end(); return; } r.writeHead(200, { 'content-type': 'text/html; charset=utf-8', connection: 'close' }).end('<p style="font:16px system-ui;margin:3em">Done. You can close this tab.</p>'); done(g.searchParams); });
await new Promise((ok) => { door.listen(0, '127.0.0.1', ok); });
const back = `http://127.0.0.1:${door.address().port}/callback`;
const reg = await post(f.register, JSON.stringify({ client_name: 'MCP client check', redirect_uris: [back], grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none' }), 'application/json');
if (!reg.json.client_id) { console.log(`registering: ${reg.status}, no client id`); process.exit(1); }
const page = new URL(f.authorize);
for (const [k, v] of Object.entries({ response_type: 'code', client_id: reg.json.client_id, redirect_uri: back, state, resource: f.resource, code_challenge: b64(createHash('sha256').update(verifier).digest()), code_challenge_method: 'S256', ...(scopes ? { scope: scopes } : {}) })) page.searchParams.set(k, v);
openUrl(page.href);
console.log('The page is open. It waits 15 minutes.');
const got = await Promise.race([came, new Promise((ok) => { setTimeout(ok, 15 * 60000, null).unref(); })]);
door.close();
if (!got?.get('code') || got.get('state') !== state) { console.log(`not signed in: ${got?.get('error') ?? 'nobody answered'}`); process.exit(1); }
const tk = (await post(f.token, new URLSearchParams({ grant_type: 'authorization_code', code: got.get('code'), redirect_uri: back, code_verifier: verifier, client_id: reg.json.client_id, resource: f.resource }))).json;
if (!tk.access_token) { console.log(`no token: ${tk.error ?? 'no reason given'}`); process.exit(1); }
let bad = 0;
try {
  let session = null;
  const rpc = async (method, params, id) => {
    const r = await fetch(url, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(30000), headers: { authorization: `Bearer ${tk.access_token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...(session ? { 'mcp-session-id': session } : {}) }, body: JSON.stringify({ jsonrpc: '2.0', method, params, ...(id ? { id } : {}) }) });
    session = r.headers.get('mcp-session-id') ?? session;
    const t = await r.text(); if (!id) return null;
    const said = [t, ...t.split('\n').filter((x) => x.startsWith('data:')).map((x) => x.slice(5))].map((x) => { try { return JSON.parse(x); } catch { return null; } }).find((x) => x?.id === id);
    if (!said?.result) throw new Error(`${method}: ${r.status} ${JSON.stringify(said?.error ?? '')}`);
    return said.result;
  };
  await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'check', version: '1' } }, 1);
  await rpc('notifications/initialized', {});
  const tools = []; let cursor, n = 1;
  do { const p = await rpc('tools/list', cursor ? { cursor } : {}, ++n); tools.push(...(p.tools ?? [])); cursor = p.nextCursor; } while (cursor && n < 50);
  writeFileSync(out, JSON.stringify(tools, null, 1), { mode: 0o600 });
  console.log(`${tools.length} tools in ${out}: ${tools.map((t) => t.name).join(' ')}`);
} catch (err) { console.log(`listing: ${err.message}`); bad = 1; }
if (f.revoke) console.log(`the sign-in given back: ${(await post(f.revoke, new URLSearchParams({ token: tk.refresh_token ?? tk.access_token, client_id: reg.json.client_id }))).status}`);
else console.log('This service has no way to take a sign-in back: tell the person where they can end it.');
process.exit(bad);
