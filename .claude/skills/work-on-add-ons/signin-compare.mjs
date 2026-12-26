#!/usr/bin/env node
/**
 * Does another program that says whether a service can be signed in to say
 * what the app says? Ours is the Trello add-on's scripts/can-sign-in.mjs.
 *
 *   . scripts/node-floor.sh
 *   node signin-compare.mjs <the program> [--all]
 *
 * The program is given one address and ends with 0 for a yes, anything else
 * for a no. Both are asked about the same stand-in service on 127.0.0.1, one
 * thing changed at a time; the app's side is the host's own `find`. Only the
 * cases that differ are shown, or every one with --all. Nothing is asked of a
 * real service. It ends with 1 when a case that is not in ON_PURPOSE differs.
 *
 * 2026-12-25: can-sign-in.mjs was written from REFERENCE.md and the standards
 * and was wrong in several of these with its own tests green. A rule written a
 * second time is held against the first by running both.
 */
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { find } from '../../../host/addon-signin.js';

const args = process.argv.slice(2);
const all = args.includes('--all');
const program = args.find((a) => a !== '--all');
if (!program) { console.error('usage: signin-compare.mjs <the program> [--all]'); process.exit(2); }

// The app's first check doesn't read the token methods: it registers with
// "none" and refuses if the service answers with another. The add-on's says
// no at once, and appideas-qa kept that (message 20125).
const ON_PURPOSE = ['5. token methods without none'];
let same = 0;
const wrong = [];
const env = { ORCH_ADDON_REMOTE_LOCAL: '1' };
async function one(label, t = {}) {
  const c = { status: 401, resource: '/v1', issuerPath: '', at: ['/.well-known/oauth-authorization-server'], auth: {}, header: true, ...t };
  const srv = createServer((q, r) => {
    const o = `http://127.0.0.1:${srv.address().port}`; const p = q.url.split('?')[0];
    const j = (b) => { r.writeHead(200, { 'content-type': 'application/json' }); r.end(JSON.stringify(b)); };
    if (p === '/v1' && q.method === 'POST') { r.writeHead(c.status, c.header ? { 'www-authenticate': `Bearer resource_metadata="${o}/.well-known/oauth-protected-resource/v1"` } : {}); return r.end('{}'); }
    if (p === '/.well-known/oauth-protected-resource/v1') return j({ resource: o + c.resource, authorization_servers: [o + c.issuerPath + (c.tail ?? '')] });
    if (c.at.includes(p)) return j({ issuer: o + c.issuerPath + (c.slash ? '/' : ''), authorization_endpoint: o + '/a' + (c.frag ? '#x' : ''), token_endpoint: o + '/t', registration_endpoint: o + '/r', code_challenge_methods_supported: ['S256'], token_endpoint_auth_methods_supported: ['none'], response_types_supported: ['code'], ...c.auth });
    r.writeHead(404); r.end();
  });
  await new Promise((d) => srv.listen(0, '127.0.0.1', d));
  const url = `http://127.0.0.1:${srv.address().port}/v1`;
  const app = await find({ url }, [], { env, ms: 5000 }).then(() => 'yes', (e) => `no (${e.message})`);
  const his = await new Promise((d) => { let out = ''; const k = spawn(process.execPath, [program, url]); k.stdout.on('data', (b) => out += b); k.stderr.on('data', (b) => out += b); k.on('close', (n) => d(n === 0 ? 'yes' : `no (${out.split('\n').filter((l) => /NO/.test(l))[0]?.trim()})`)); });
  srv.close(); srv.closeAllConnections();
  const agree = app.slice(0, 2) === his.slice(0, 2);
  if (agree) same += 1; else if (!ON_PURPOSE.includes(label)) wrong.push(label);
  if (all || !agree) console.log(`${agree ? 'same  ' : ON_PURPOSE.includes(label) ? 'KEPT  ' : 'DIFFER'} ${label}\n   app: ${app}\n   its: ${his}`);
}
await one('control');
await one('1. 200 to unsigned, metadata there', { status: 200 });
await one('2. resource is the host alone', { resource: '' });
await one('2b. resource is the host with a slash', { resource: '/' });
await one('2c. resource /v1/ for a server at /v1', { resource: '/v1/' });
await one('2d. resource is another path', { resource: '/v2' });
const P = '/tenant';
for (const a of ['/.well-known/oauth-authorization-server/tenant', '/tenant/.well-known/oauth-authorization-server', '/.well-known/openid-configuration/tenant', '/tenant/.well-known/openid-configuration']) await one(`3. issuer with a path, only ${a}`, { issuerPath: P, at: [a] });
await one('4. 403 to unsigned', { status: 403 });
await one('4b. 400 to unsigned, no header', { status: 400, header: false });
await one('5. token methods without none', { auth: { token_endpoint_auth_methods_supported: ['client_secret_basic'] } });
await one('6. response types without code', { auth: { response_types_supported: ['token'] } });
await one('7. revocation endpoint not https, off this computer', { auth: { revocation_endpoint: 'http://revoke.example.invalid/x' } });
await one('8. 408', { status: 408 });
await one('8b. 429', { status: 429 });
await one('8c. 302', { status: 302 });
await one('8d. 503', { status: 503 });
await one('9. resource /v for a server at /v1', { resource: '/v' });
await one('9b. resource with a query', { resource: '/v1?x=1' });
await one('9c. resource with a fragment', { resource: '/v1#x' });
await one('10. issuer in the document with a slash at the end', { issuerPath: '/tenant', at: ['/.well-known/oauth-authorization-server/tenant'], slash: true });
await one('11. no response types', { auth: { response_types_supported: undefined } });
await one('12. revocation endpoint null', { auth: { revocation_endpoint: null } });
await one('13. no PKCE list', { auth: { code_challenge_methods_supported: undefined } });
await one('14. sign-in page with a fragment', { frag: true });
await one('15. issuer with a query', { issuerPath: '/tenant', tail: '?x=1', at: ['/.well-known/oauth-authorization-server/tenant'] });
await one('15b. issuer with a fragment', { issuerPath: '/tenant', tail: '#x', at: ['/.well-known/oauth-authorization-server/tenant'] });
await one('16. slash in the metadata, none in the document', { issuerPath: '/tenant', tail: '/', at: ['/.well-known/oauth-authorization-server/tenant'] });
await one('17. two slashes in the metadata', { issuerPath: '/tenant', tail: '//', at: ['/.well-known/oauth-authorization-server/tenant'] });
console.log(`${same} the same, ${wrong.length} different${wrong.length ? '' : ' beyond what is kept on purpose'}`);
process.exitCode = wrong.length ? 1 : 0;
