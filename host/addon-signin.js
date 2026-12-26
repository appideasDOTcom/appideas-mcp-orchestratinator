/**
 * Signing in to a service that hosts its own MCP tools, for an add-on whose
 * manifest names it (`"server": { "type": "remote", … }`; contract
 * board.addons). The MCP authorization standard, and nothing of any one
 * service: OAuth 2.1's code flow with PKCE, for a program that has no
 * secret, registered with the service as it signs in (RFC 9728, 8414, 7591,
 * 7636, 8707, 9207, 7009).
 *
 * All of it is on the owner's computer. The person says yes on the
 * service's own page, in their own browser; the answer comes back to
 * 127.0.0.1; what is kept is in the store every sensitive setting is in
 * (host/addon-secrets.js). The board is told that an add-on is signed in,
 * and never anything it was signed in with.
 *
 *   start(id, manifest)    the person pressed Sign in: the page is found and opened
 *   standing(id)           whether a sign-in is waiting on the person
 *   stop(id)               end that one (the add-on was turned off)
 *   state(id, manifest)    signed_in | needs_sign_in | secret_waiting
 *   token(id, manifest)    a token to call the service with (host/addon-remote.js)
 *   forget(id)             signed out here, and at the service (Remove)
 *   beat()                 a save the store refused, tried again
 *   close()                the host is stopping
 *
 * **Every address is held to the manifest's `sites`** before anything is
 * sent to it: the server, the documents that lead from it, the page the
 * browser is opened on, and where the tokens are asked for. The addresses
 * after the first are whatever the service's answers say, and what goes to
 * the last of them can act for the person. No redirect is followed, for the
 * same reason.
 *
 * **No token, code, verifier, client id or whole sign-in address is ever
 * logged, or put in an error.** Nor is a service's own text, which may quote
 * one back: a log line has the add-on's id, a host's name, a status and an
 * error code of the standard's, and no more.
 */
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import { siteCovers } from './addon-manifest.js';
import { log as hostLog, warn as hostWarn } from './log.js';

/** The one key this is kept under. A manifest's own may not start with an underscore, so no setting is ever this. */
export const SIGN_IN_KEY = '_sign_in';
/** How long the person has to say yes, from the press. */
export const SIGN_IN_MS = 15 * 60_000;
/** How long after its end a sign-in's address still answers: a second tab, or a page gone back to, says how it ended and not that nothing is there. */
export const LINGER_MS = 60_000;
/** One request of a sign-in: its time, and the most of its answer that is read. */
export const STEP_MS = 10_000;
export const STEP_MOST = 256 * 1024;
/** How long a service is given to take a sign-in back. Nothing waits on it. */
export const REVOKE_MS = 5000;
/** The longest address Windows opens (measured by the desktop app's side, 2026-12-25). Held to on every system, so an add-on that works on one works on all. */
export const ADDRESS_MOST = 2081;
/** The MCP version this host speaks (host/addons.js says the same). */
export const PROTOCOL = '2025-11-25';
const CLIENT_NAME = 'Orchestratinator';

/**
 * The page the browser's tab is left on: the designer's signed-in.html,
 * byte for byte (test:addon-signin holds its sha256). It is in the code
 * because the host is packed as its JavaScript files.
 */
export const TAB = `<!doctype html>
<!-- The tab the browser is left on after a sign-in. {{HEAD}} is "Signed in to Jira" or "Not signed in", escaped by whoever fills it in. -->
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width">
<meta name="color-scheme" content="light dark">
<title>{{HEAD}} · Orchestratinator</title>
<style>
:root { --bg: #f6f7f9; --text: #14181d; --quiet: #5b6470; }
@media (prefers-color-scheme: dark) { :root { --bg: #0f1215; --text: #e6e9ed; --quiet: #a0a8b3; } }
body { margin: 0; min-height: 100vh; display: grid; place-content: center; text-align: center; padding: 24px; box-sizing: border-box;
  background: var(--bg); color: var(--text); font: 15px/1.5 system-ui, sans-serif; }
h1 { margin: 0; font-size: 20px; font-weight: 600; }
p { margin: 6px 0 0; color: var(--quiet); }
</style>
<h1>{{HEAD}}</h1>
<p>You can close this tab.</p>
</html>
`;
const escaped = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
/** That page, filled in. The note at its top is to whoever fills it in, so it is not sent. */
export function tabPage(head) {
  return TAB.replace(/<!--.*?-->\n/s, '').replaceAll('{{HEAD}}', () => escaped(head));
}

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const b64 = (bytes) => bytes.toString('base64url');
const sum = (text) => createHash('sha256').update(String(text)).digest();
/** Two secrets compared without the time it takes saying where they differ. */
export const same = (a, b) => timingSafeEqual(sum(a), sum(b));
/** Text of the service's that is sent back to it, and so goes into a header or a form: printable, with no space, and not without end. Else null. */
const printable = (v) => (typeof v === 'string' && /^[\x21-\x7e]{1,16384}$/.test(v) ? v : null);

/**
 * Why a sign-in, or a call, could not go on. `code` is one the board knows
 * (`sign_in_unsupported`, `site_not_named`, `unreachable`, `no_browser`,
 * `failed`), `host` the one really tried, and the message is for the log:
 * our own words, with nothing of the service's in it.
 */
export class SignInFault extends Error {
  constructor(code, host, message) { super(message); this.code = code; this.host = host || null; }
}

/**
 * Whether this host may go to an address on an add-on's behalf: https, at a
 * host its `sites` covers, and naming no user. `{ ok: true, url }`, or
 * `{ ok: false, code, host }`.
 *
 * http://127.0.0.1 is let in only where ORCH_ADDON_REMOTE_LOCAL=1 is in the
 * host's own environment, for a suite's stand-in. Nothing in a manifest or
 * a service's answer can say it, or an add-on could have this host call
 * programs of this computer.
 */
export function allowed(address, sites, env = process.env) {
  let url = null;
  try { url = new URL(String(address)); } catch { return { ok: false, code: 'sign_in_unsupported', host: null }; }
  const host = url.hostname;
  if (env.ORCH_ADDON_REMOTE_LOCAL === '1' && url.protocol === 'http:' && host === '127.0.0.1' && !url.username && !url.password) return { ok: true, url };
  if (!(Array.isArray(sites) ? sites : []).some((s) => siteCovers(s, host))) return { ok: false, code: 'site_not_named', host };
  // At a site it does name, but not by https: "a site it does not name"
  // would be untrue on the person's screen.
  if (url.protocol !== 'https:' || url.username || url.password) return { ok: false, code: 'sign_in_unsupported', host };
  return { ok: true, url };
}

/** The address, or the fault that stops there. Asked in front of every request, and of the browser. */
function held(address, sites, env, what, from = null) {
  const a = allowed(address, sites, env);
  if (a.ok) return a.url;
  throw new SignInFault(a.code, a.host || from, a.code === 'site_not_named' ? `${what} is at ${a.host || 'no host'}, which the add-on does not name` : `${what} is not an https address`);
}

/** What a request that got no answer said of itself, by its code alone. */
export function whyNot(err, ms) {
  if (err?.name === 'TimeoutError') return `did not answer within ${Math.round(ms / 100) / 10}s`;
  return `could not be reached (${err?.cause?.code ?? err?.code ?? err?.name ?? 'Error'})`;
}

/** An answer that says the service is away or busy just now, and nothing of what was asked. */
export const away = (status) => status >= 500 || status === 408 || status === 429;

/**
 * One request of a sign-in: `{ status, headers, json }`, or a SignInFault.
 * At most STEP_MOST of the answer is read and `ms` is all of its time, body
 * included. `url` has been through `held`.
 */
async function step(url, { method = 'GET', headers = {}, body, ms, signal, read = true }) {
  const host = url.hostname;
  const limit = AbortSignal.timeout(ms);
  try {
    const res = await fetch(url, { method, body, redirect: 'manual', signal: signal ? AbortSignal.any([limit, signal]) : limit, headers: { accept: 'application/json', 'user-agent': CLIENT_NAME, ...headers } });
    if (!read) { res.body?.cancel().catch(() => {}); return { status: res.status, headers: res.headers, json: null }; }
    const parts = [];
    let got = 0;
    for await (const part of res.body ?? []) {
      got += part.byteLength;
      // (leaving the loop lets the rest of the answer go unread)
      if (got > STEP_MOST) throw new SignInFault('sign_in_unsupported', host, `${host} answered with more than ${STEP_MOST / 1024} KB`);
      parts.push(part);
    }
    let json = null;
    try { json = JSON.parse(Buffer.concat(parts).toString('utf8')); } catch { /* not JSON: whoever asked says what was wanted */ }
    return { status: res.status, headers: res.headers, json: isObj(json) ? json : null };
  } catch (err) {
    if (err instanceof SignInFault) throw err;
    if (signal?.aborted) throw new SignInFault('stopped', null, 'it was stopped');
    throw new SignInFault('unreachable', host, `${host} ${whyNot(err, ms)}`);
  }
}

/** `resource_metadata` out of a WWW-Authenticate header, which may hold several challenges, or null. */
export function resourceMetadataOf(header) {
  const m = /(?:^|[\s,])resource_metadata\s*=\s*(?:"((?:[^"\\]|\\.)*)"|([^\s,"]+))/i.exec(String(header ?? ''));
  return m ? (m[1] !== undefined ? m[1].replace(/\\(.)/g, '$1') : m[2]) : null;
}

/**
 * Whether a protected resource's own name for itself is the server's
 * address: its origin, or a path the server is at or under. The server's
 * address may have a query the resource does not; a resource with one of its
 * own is only that address, query and all.
 */
export function resourceCovers(resource, address) {
  let r; let u;
  try { r = new URL(resource); u = new URL(address); } catch { return false; }
  if (r.origin !== u.origin || r.hash || r.username || r.password) return false;
  if (r.search) return r.href === u.href;
  const path = r.pathname.replace(/\/+$/, '');
  return u.pathname === path || u.pathname.startsWith(`${path}/`);
}

// The standard compares issuers letter by letter. A slash at the end is let
// go: many servers write "https://auth.example.com/" in one document and
// without it in the other, and both name the same place.
const issuerOf = (v) => (typeof v === 'string' ? v.replace(/\/$/, '') : null);
const sameIssuer = (a, b) => issuerOf(a) !== null && issuerOf(a) === issuerOf(b);

/** Where an issuer's metadata may be: RFC 8414 with its path put after the well-known part, then before it, then OpenID's the same two ways. */
export function metadataPlaces(issuer) {
  const { origin, pathname } = new URL(issuer);
  const path = pathname.replace(/\/+$/, '');
  return [...new Set(['oauth-authorization-server', 'openid-configuration'].flatMap((n) => [`${origin}/.well-known/${n}${path}`, `${origin}${path}/.well-known/${n}`]))];
}

/** A redirect, as a fault, or null. None is followed; one to a site the add-on does not name is said as that, since that is where it led. */
function ledAway(res, at, sites, env) {
  if (res.status < 300 || res.status >= 400) return null;
  let to = null;
  try { to = new URL(res.headers.get('location') ?? '', at); } catch { /* it names nowhere */ }
  const a = to ? allowed(to, sites, env) : { ok: true };
  return a.ok || a.code !== 'site_not_named'
    ? new SignInFault('sign_in_unsupported', at.hostname, `${at.hostname} answered with a redirect (${res.status})`)
    : new SignInFault('site_not_named', a.host, `${at.hostname} led to ${a.host}, which the add-on does not name`);
}

/**
 * From the server's address to everything a sign-in needs, or a fault:
 * `{ resource, issuer, authorize, token, register, revoke, issSent }`.
 *
 * Nothing is registered, and no page is opened, until every one of those
 * addresses has been held to the add-on's sites.
 */
export async function find(server, sites, { env = process.env, ms = STEP_MS, signal } = {}) {
  const at = held(server.url, sites, env, 'its server');
  const unsupported = (host, message) => new SignInFault('sign_in_unsupported', host, message);

  // The first of these addresses that has a document. One that is not there
  // is passed over; so is a redirect, which is what is said when none was.
  const firstOf = async (addresses, what, host) => {
    let fault = null;
    for (const address of addresses) {
      const url = held(address, sites, env, what, host);
      const r = await step(url, { ms, signal });
      if (r.status === 200 && r.json) return { json: r.json, host: url.hostname };
      fault ??= away(r.status) ? new SignInFault('unreachable', url.hostname, `${url.hostname} answered ${r.status}`) : ledAway(r, url, sites, env);
    }
    throw fault ?? unsupported(host, `${host} has no document for ${what}`);
  };

  // Asked as any program would, with no token: the refusal says where to go.
  const asked = await step(at, {
    method: 'POST', ms, signal, read: false,
    headers: { accept: 'application/json, text/event-stream', 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: PROTOCOL, capabilities: {}, clientInfo: { name: CLIENT_NAME, version: '1' } } }),
  });
  if (away(asked.status)) throw new SignInFault('unreachable', at.hostname, `${at.hostname} answered ${asked.status}`);
  const led = ledAway(asked, at, sites, env);
  if (led) throw led;
  if (asked.status < 400) throw unsupported(at.hostname, `${at.hostname} asked for no sign-in (${asked.status})`);

  const said = resourceMetadataOf(asked.headers.get('www-authenticate'));
  const path = at.pathname.replace(/\/+$/, '');
  const places = said ? [said] : [...new Set([`${at.origin}/.well-known/oauth-protected-resource${path}`, `${at.origin}/.well-known/oauth-protected-resource`])];
  const about = await firstOf(places, 'its description of itself', at.hostname);
  if (typeof about.json.resource !== 'string' || !resourceCovers(about.json.resource, at.href)) throw unsupported(about.host, `${about.host} describes another server than the one asked about`);
  const issuer = Array.isArray(about.json.authorization_servers) ? about.json.authorization_servers[0] : null;
  if (typeof issuer !== 'string') throw unsupported(about.host, `${about.host} names no place to sign in`);
  const from = held(issuer, sites, env, 'where it signs in', about.host);
  if (from.search || from.hash) throw unsupported(from.hostname, 'where it signs in has a query or a fragment in it');

  const m = (await firstOf(metadataPlaces(issuer), 'its sign-in', from.hostname)).json;
  // Another issuer's document at this one's address could name its own
  // places for the tokens (RFC 8414, section 3.3).
  if (!sameIssuer(m.issuer, issuer)) throw unsupported(from.hostname, `${from.hostname} describes another issuer than the one asked about`);
  const authorize = held(m.authorization_endpoint, sites, env, 'its sign-in page', from.hostname);
  if (authorize.hash) throw unsupported(authorize.hostname, 'its sign-in page has a fragment in its address');
  const tokens = held(m.token_endpoint, sites, env, 'where it gives tokens', from.hostname);
  const revoke = (m.revocation_endpoint ?? null) === null ? null : held(m.revocation_endpoint, sites, env, 'where it takes tokens back', from.hostname);
  if (Array.isArray(m.response_types_supported) && !m.response_types_supported.includes('code')) throw unsupported(from.hostname, `${from.hostname} does not offer the code flow`);
  // Required and not assumed: a server that does not say it checks the
  // verifier may ignore it, and then a code read on its way back is enough.
  if (!Array.isArray(m.code_challenge_methods_supported) || !m.code_challenge_methods_supported.includes('S256')) throw unsupported(from.hostname, `${from.hostname} does not say it takes PKCE with S256`);
  if ((m.registration_endpoint ?? null) === null) throw unsupported(from.hostname, `${from.hostname} does not let a program register itself`);
  const register = held(m.registration_endpoint, sites, env, 'where programs register', from.hostname);
  return { resource: about.json.resource, issuer: m.issuer, authorize: authorize.href, token: tokens.href, register: register.href, revoke: revoke?.href ?? null, issSent: m.authorization_response_iss_parameter_supported === true };
}

/** This program made known to the service, for the one address its answer may come back to. The client id. */
async function register(found, callback, sites, { env, ms, signal }) {
  const url = held(found.register, sites, env, 'where programs register');
  const r = await step(url, {
    method: 'POST', ms, signal, headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ client_name: CLIENT_NAME, redirect_uris: [callback], grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none' }),
  });
  if (away(r.status)) throw new SignInFault('unreachable', url.hostname, `${url.hostname} answered ${r.status} to the registration`);
  const led = ledAway(r, url, sites, env);
  if (led) throw led;
  const id = r.status === 200 || r.status === 201 ? printable(r.json?.client_id) : null;
  if (!id) throw new SignInFault('sign_in_unsupported', url.hostname, `${url.hostname} did not register this program (${r.status})`);
  // One registered with a secret would be refused at the last step, after
  // the person had said yes.
  const how = r.json.token_endpoint_auth_method ?? null;
  if (how === null ? r.json.client_secret : how !== 'none') throw new SignInFault('sign_in_unsupported', url.hostname, `${url.hostname} registers only programs that keep a secret`);
  return id;
}

/** What the token endpoint gave, read: `{ access, refresh, forMs, scope }`, or null when there is no token to use in it. */
function tokensOf(json) {
  const access = printable(json?.access_token);
  if (!access) return null;
  // (a type is owed by the standard; one that is there and is another could not be sent as this host sends it)
  if (typeof json.token_type === 'string' && json.token_type.toLowerCase() !== 'bearer') return null;
  const secs = Number(json.expires_in);
  return { access, refresh: printable(json.refresh_token), forMs: Number.isFinite(secs) && secs > 0 ? secs * 1000 : null, scope: typeof json.scope === 'string' ? json.scope.slice(0, 2000) : null };
}

const FORM = { 'content-type': 'application/x-www-form-urlencoded' };

/** What a sign-in is for: pressed again with any of it changed, it is another one. */
const flowKey = (m) => JSON.stringify([m.name, m.server?.url, m.server?.scopes ?? null, m.sites ?? null]);

/**
 * One sign-in, from the press to its end: the address the browser is sent
 * to, the listener its answer comes back to, and what came of it.
 *
 * `end(result)` counts once, whoever is first: the person, the limit, Off,
 * Remove. What comes after is answered with the same page and changes
 * nothing.
 */
class Flow {
  constructor(owner, entry, manifest) {
    Object.assign(this, { owner, entry, manifest, as: flowKey(manifest) });
    this.state = b64(randomBytes(32));
    this.verifier = b64(randomBytes(32));
    this.result = null;
    this.address = null;      // the page, once everything in front of it is done
    this.opened = false;
    this.again = false;       // whether the add-on was signed in when this began
    this.server = null;
    this.taking = null;       // the person's answer, being exchanged
    this.pressing = null;
    this.gone = new AbortController();
    this.done = new Promise((resolve) => { this.settle = resolve; });
    this.limit = setTimeout(() => this.end({ ok: false, error: 'timeout' }), owner.opts.limitMs);
    this.limit.unref?.();
    this.ready = this.prepare().then(() => null, (err) => err);
  }

  async prepare() {
    const { sites = [], server } = this.manifest;
    const { env, stepMs } = this.owner.opts;
    const o = { env, ms: stepMs, signal: this.gone.signal };
    this.again = await this.owner.state(this.entry.id, this.manifest) === 'signed_in';
    this.found = await find(server, sites, o);
    // Listening before it registers, since what is registered is the port.
    this.callback = await this.listen();
    this.client = await register(this.found, this.callback, sites, o);
    const page = held(this.found.authorize, sites, env, 'its sign-in page');
    const ask = { response_type: 'code', client_id: this.client, redirect_uri: this.callback, ...(server.scopes ? { scope: server.scopes.join(' ') } : {}), state: this.state, code_challenge: b64(sum(this.verifier)), code_challenge_method: 'S256', resource: this.found.resource };
    for (const [k, v] of Object.entries(ask)) page.searchParams.set(k, v);
    if (page.href.length > ADDRESS_MOST) throw new SignInFault('failed', null, `its sign-in address is ${page.href.length} characters, and more than ${ADDRESS_MOST} cannot be opened on every system`);
    if (this.result) throw new SignInFault('stopped', null, 'it was stopped');
    this.address = page.href;
  }

  /** The page opened, or opened again. Two presses while it is on its way are one page. */
  press() {
    this.pressing ??= this.openPage().finally(() => { this.pressing = null; });
    return this.pressing;
  }

  async openPage() {
    const { owner, entry } = this;
    const fault = await this.ready;
    if (fault) {
      const out = owner.refusal(entry.id, fault);
      this.end(out);
      return out;
    }
    // The person has answered already: another tab of it would have nothing to ask.
    if (this.taking || this.result) return this.result?.ok === false ? this.result : { ok: true, open: true };
    const r = await Promise.resolve().then(() => owner.openUrl(this.address)).catch((err) => ({ ok: false, error: err?.code ?? 'Error' }));
    if (r?.ok) { this.opened = true; return { ok: true, open: true }; }
    owner.warn(`add-on ${entry.id}: the sign-in page could not be opened${typeof r?.error === 'string' ? ` (${r.error.split(this.address).join('the address').slice(0, 200)})` : ''}`);
    const out = { ok: false, error: 'no_browser' };
    // Pressed again, the page that did open may still be there to be answered.
    if (!this.opened) this.end(out);
    return out;
  }

  listen() {
    return new Promise((resolve, reject) => {
      const server = createServer((req, res) => { this.answer(req, res).catch(() => { res.destroy(); }); });
      this.server = server;
      server.once('error', (err) => reject(new SignInFault('failed', null, `nothing could be listened on (${err.code ?? 'Error'})`)));
      // By its number, and never left out: with no address given, Node
      // listens on every one this computer has, and the network could answer.
      server.listen({ host: '127.0.0.1', port: 0 }, () => {
        const { port } = server.address();
        if (this.result) this.shut();
        resolve(`http://127.0.0.1:${port}/callback`);
      });
    });
  }

  /**
   * What a browser brings back. Anything that is not this sign-in's own
   * answer is refused and ends nothing: any page or program of this computer
   * can call this address, and a guess must not be able to stop the person.
   */
  async answer(req, res) {
    const refuse = (status) => { res.writeHead(status, { 'content-length': '0', connection: 'close' }); res.end(); };
    let url = null;
    try { url = new URL(req.url, this.callback); } catch { refuse(404); return; }
    if (url.pathname !== '/callback') { refuse(404); return; }
    if (req.method !== 'GET') { refuse(405); return; }
    const q = url.searchParams;
    if (!same(q.get('state') ?? '', this.state)) { refuse(400); return; }
    if (!this.taking && !this.result) {
      if (!q.get('code') && !q.get('error')) { refuse(400); return; }
      this.taking = this.take(q).catch((err) => this.end(this.owner.refusal(this.entry.id, err)));
    }
    // Held until it is known how it ended, in every tab: "Signed in" is said
    // when the sign-in is kept, and not when the service sent the person back.
    const out = await this.done;
    const page = tabPage(out.ok ? `Signed in to ${this.manifest.name}` : 'Not signed in');
    res.writeHead(200, {
      'content-type': 'text/html; charset=utf-8', 'content-length': String(Buffer.byteLength(page)), 'cache-control': 'no-store', 'referrer-policy': 'no-referrer',
      'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'", 'x-content-type-options': 'nosniff', connection: 'close',
    });
    res.end(page);
  }

  /** The person's answer, read and exchanged. */
  async take(q) {
    // They have answered in time: from here it is the service that is waited on, for STEP_MS.
    clearTimeout(this.limit);
    const { owner, entry: { id }, found } = this;
    const fail = (why) => { owner.warn(`add-on ${id}: its sign-in did not finish (${why})`); this.end({ ok: false, error: 'failed' }); };
    // Before anything in it is believed: an answer of another service's,
    // sent here, would have its code taken to this one (RFC 9207).
    const iss = q.get('iss');
    if (iss === null ? found.issSent : !sameIssuer(iss, found.issuer)) { fail('the answer was not from the service that was asked'); return; }
    const error = q.get('error');
    if (error === 'access_denied') { owner.log(`add-on ${id}: its sign-in was answered with access_denied`); this.end({ ok: false, error: 'denied' }); return; }
    if (error) { fail(`the service answered ${/^[a-z_]{1,40}$/.test(error) ? error : 'an error'}`); return; }
    const { sites = [], server } = this.manifest;
    const { env, stepMs } = owner.opts;
    let url; let r;
    try {
      url = held(found.token, sites, env, 'where it gives tokens');
      r = await step(url, { method: 'POST', ms: stepMs, headers: FORM, body: new URLSearchParams({ grant_type: 'authorization_code', code: q.get('code'), redirect_uri: this.callback, client_id: this.client, code_verifier: this.verifier, resource: found.resource }) });
      if (away(r.status)) throw new SignInFault('unreachable', url.hostname, `${url.hostname} answered ${r.status} for the tokens`);
      const led = ledAway(r, url, sites, env);
      if (led) throw led;
    } catch (err) {
      // "It doesn't allow this sign-in" is for before the person was asked. They were, and said yes.
      if (err instanceof SignInFault && err.code === 'sign_in_unsupported') { fail(err.message); return; }
      throw err;
    }
    const got = r.status === 200 ? tokensOf(r.json) : null;
    if (!got) { fail(`${url.hostname} gave no token (${r.status})`); return; }
    const value = { v: 1, url: server.url, resource: found.resource, sites, client_id: this.client, token_endpoint: found.token, revocation_endpoint: found.revoke, ...(got.refresh ? { refresh_token: got.refresh } : { access_token: got.access }), scope: got.scope };
    const kept = await owner.adopt(this.entry, this, value, got);
    if (!kept.ok) { if (kept.error) fail(`it could not be saved: ${kept.error}`); return; }
    owner.log(`add-on ${id}: signed in`);
    this.end({ ok: true });
  }

  end(result) {
    if (this.result) return;
    this.result = result;
    clearTimeout(this.limit);
    this.gone.abort();
    if (result.error === 'timeout') this.owner.log(`add-on ${this.entry.id}: nobody answered its sign-in page in time`);
    if (this.entry.flow === this) this.entry.flow = null;
    this.settle(result);
    if (!this.server) return;
    // An address nobody was ever sent to has nobody to come back to it.
    if (!this.address) { this.shut(); return; }
    this.owner.lingering.add(this);
    this.linger = setTimeout(() => this.shut(), this.owner.opts.lingerMs);
    this.linger.unref?.();
  }

  shut() {
    clearTimeout(this.linger);
    this.owner.lingering.delete(this);
    this.server?.close();
    this.server?.closeAllConnections();
  }
}

/** The kept value, read back: only one with everything a use of it needs. */
function keptOf(text) {
  let v = null;
  try { v = JSON.parse(text); } catch { return null; }
  if (!isObj(v) || v.v !== 1 || typeof v.url !== 'string' || typeof v.token_endpoint !== 'string' || !printable(v.client_id)) return null;
  return printable(v.refresh_token) || printable(v.access_token) ? v : null;
}

const said = (r) => String(r?.error ?? 'no reason given').slice(0, 200);

export class SignIn {
  /**
   * `secrets` is the store ({ get, set, forget }, host/addon-secrets.js) and
   * `openUrl(url)` opens a page ({ ok, error? }, host/open-url.js). `now` is
   * the clock. The limits are options for a suite's sake.
   */
  constructor({ secrets, openUrl, now = Date.now, log = hostLog, warn = hostWarn, env = process.env, limitMs = SIGN_IN_MS, lingerMs = LINGER_MS, stepMs = STEP_MS, revokeMs = REVOKE_MS }) {
    Object.assign(this, { secrets, openUrl, now, log, warn, opts: { env, limitMs, lingerMs, stepMs, revokeMs } });
    this.entries = new Map();
    this.lingering = new Set();   // sign-ins that have ended and still answer a late tab
  }

  entry(id) {
    if (!this.entries.has(id)) {
      this.entries.set(id, {
        id,
        flow: null,
        read: false,         // whether the store has been read, and `kept` is what it had
        kept: null,          // the value, as saved (or as it will be, when `unsaved`)
        unsaved: false,      // a rotated token the store has not taken yet
        saidUnsaved: false,
        live: null,          // { token, until }: the access token, in memory only
        epoch: 0,            // moves with each sign-in and each forgetting, never with a refresh
        refreshing: null,
        line: Promise.resolve(),
      });
    }
    return this.entries.get(id);
  }

  /** One thing at a time to an add-on's kept value, in the order asked: a save that is on its way never lands after the forgetting that followed it. */
  inLine(e, fn) {
    const next = e.line.then(fn);
    e.line = next.catch(() => {});
    return next;
  }

  /** The store, asked: a store that throws has refused. */
  async store(op, ...args) {
    try { return await this.secrets[op](...args) ?? { ok: false }; } catch (err) { return { ok: false, unreadable: true, error: err?.code ?? 'Error' }; }
  }

  /** A fault as the answer to whoever pressed, and as one line of the log. */
  refusal(id, err) {
    if (!(err instanceof SignInFault)) { this.warn(`add-on ${id}: its sign-in failed here (${err?.code ?? err?.name ?? 'Error'})`); return { ok: false, error: 'failed' }; }
    if (err.code !== 'stopped') this.warn(`add-on ${id}: its sign-in did not go on: ${err.message}`);
    return { ok: false, error: err.code, ...(err.host ? { host: err.host } : {}) };
  }

  /* ───────────── the person ───────────── */

  /**
   * Sign in was pressed. Answered once the page is opening:
   *   { ok: true, open: true, done }   `done` is a promise of how it ended:
   *        { ok: true } | { ok: false, error, host? }, where error is
   *        denied, timeout, stopped, or one of the codes below
   *   { ok: false, error, host? }      sign_in_unsupported, site_not_named,
   *        unreachable, no_browser, failed; or stopped, by Off or Remove
   *
   * Pressed again while it stands, the same page is opened again, for a tab
   * that was closed; a yes in either counts. An add-on that is signed in
   * stays so, with what it has, until the new one is accepted.
   */
  async start(id, manifest) {
    const e = this.entry(id);
    if (e.flow && e.flow.as !== flowKey(manifest)) this.stop(id);
    const flow = (e.flow ??= new Flow(this, e, manifest));
    const out = await flow.press();
    return out.ok ? { ...out, done: flow.done } : out;
  }

  /** The sign-in that waits on the person: `{ again }`, or null. `again`: the add-on is signed in meanwhile, and its state does not change. */
  standing(id) {
    const flow = this.entries.get(id)?.flow;
    return flow?.address ? { again: flow.again } : null;
  }

  /** End the one that stands, if one does (Off, Remove). A page still open then says "Not signed in". */
  stop(id) {
    const flow = this.entries.get(id)?.flow;
    if (!flow) return false;
    flow.end({ ok: false, error: 'stopped' });
    return true;
  }

  /* ───────────── what is kept ───────────── */

  /** The kept value from the store, once. True when it is known, false when the store could not be read just now. */
  async known(e) {
    if (e.read) return true;
    return this.inLine(e, async () => {
      if (e.read) return true;
      const r = await this.store('get', e.id, SIGN_IN_KEY);
      if (r.unreadable) return false;
      e.kept = r.value ? keptOf(r.value) : null;
      e.read = true;
      return true;
    });
  }

  /** What of it this manifest may use. A sign-in at one address is not one at another. */
  usable(e, manifest) { return e.kept && e.kept.url === manifest?.server?.url ? e.kept : null; }

  /** 'signed_in', 'needs_sign_in', or 'secret_waiting': there may be one, and the store cannot be read just now. */
  async state(id, manifest) {
    const e = this.entry(id);
    if (!await this.known(e)) return 'secret_waiting';
    return this.usable(e, manifest) ? 'signed_in' : 'needs_sign_in';
  }

  /** A new sign-in, kept in place of whatever there was. The one write made even over a value that cannot be read, since the person has just asked for it. */
  adopt(e, flow, value, got) {
    return this.inLine(e, async () => {
      // Off or Remove came while the service was asked: what it gave is given back.
      if (flow.result) { this.revoke(value); return { ok: false }; }
      const r = await this.store('set', e.id, SIGN_IN_KEY, JSON.stringify(value));
      if (!r.ok) { this.revoke(value); return { ok: false, error: said(r) }; }
      const old = e.kept;
      Object.assign(e, { kept: value, read: true, unsaved: false, saidUnsaved: false, live: { token: got.access, until: this.untilOf(got) } });
      e.epoch++;
      // Last: until here it was the one in use.
      if (old) this.revoke(old);
      return { ok: true };
    });
  }

  /** A little before the service's own time, so a token is not one that ends on its way there. */
  untilOf(got) { return got.forMs === null ? Infinity : this.now() + got.forMs - Math.min(60_000, got.forMs / 10); }

  /**
   * A token to call the service with: `{ ok: true, token, epoch }`, or
   * `{ ok: false, error }` with error needs_sign_in, secret_waiting,
   * unreachable (and `host`, with `said` when it did answer) or not_answering (and `said`).
   *
   * `refused` is the token the service has just answered 401 to. `epoch`
   * moves when another sign-in has taken this one's place.
   */
  async token(id, manifest, { refused = null } = {}) {
    const e = this.entry(id);
    for (;;) {
      if (!await this.known(e)) return { ok: false, error: 'secret_waiting' };
      const k = this.usable(e, manifest);
      if (!k) return { ok: false, error: 'needs_sign_in' };
      if (!printable(k.refresh_token)) {
        if (k.access_token !== refused) return { ok: true, token: k.access_token, epoch: e.epoch };
        // Nothing to ask for another with: the 401 is this one's end.
        await this.drop(e, k, 'the service no longer takes the token it gave');
        return { ok: false, error: 'needs_sign_in' };
      }
      if (e.live && e.live.token !== refused && this.now() < e.live.until) return { ok: true, token: e.live.token, epoch: e.epoch };
      // Whoever comes while one is asked for waits for that one: a second
      // request would carry a refresh token the first had already used up,
      // and many services end the whole sign-in for that.
      e.refreshing ??= this.refresh(e, k, manifest).finally(() => { e.refreshing = null; });
      const out = await e.refreshing;
      if (!out.passed) return out;
      // (another sign-in, or a forgetting, came meanwhile: looked at anew)
    }
  }

  /**
   * One refresh. Never cut short by whoever asked for it: the service may
   * have taken the old token and given a new one that nobody would read.
   * `{ passed: true }` when the sign-in it was for is no longer the one kept.
   */
  async refresh(e, k, manifest) {
    const { env, stepMs } = this.opts;
    const { epoch } = e;
    let host = null;
    let r;
    try {
      // Held to the manifest as it is now, not as it was when this was kept.
      const url = held(k.token_endpoint, manifest.sites ?? [], env, 'where it gives tokens');
      host = url.hostname;
      r = await step(url, { method: 'POST', ms: stepMs, headers: FORM, body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: k.refresh_token, client_id: k.client_id, resource: k.resource ?? k.url }) });
    } catch (err) {
      if (!(err instanceof SignInFault)) throw err;
      if (e.epoch !== epoch) return { passed: true };
      this.warn(`add-on ${e.id}: its sign-in could not be renewed: ${err.message}`);
      // An address the add-on no longer names. Signing in again is what says so to a person.
      if (host === null) return { ok: false, error: 'needs_sign_in' };
      return err.code === 'unreachable' ? { ok: false, error: 'unreachable', host } : { ok: false, error: 'not_answering', said: `${err.message}.` };
    }
    const got = r.status === 200 ? tokensOf(r.json) : null;
    if (e.epoch !== epoch) {
      if (got) this.revoke({ ...k, refresh_token: got.refresh ?? k.refresh_token });
      return { passed: true };
    }
    if (got) {
      if (got.refresh !== null && got.refresh !== k.refresh_token) {
        e.kept = { ...k, refresh_token: got.refresh, scope: got.scope ?? k.scope };
        e.unsaved = true;
        // Before the token is used, and waited for: the refresh token before
        // it may be dead already, and a host killed between a use and the
        // save would have the person sign in again.
        await this.save(e);
        if (e.epoch !== epoch) return { passed: true };
      }
      e.live = { token: got.access, until: this.untilOf(got) };
      return { ok: true, token: got.access, epoch };
    }
    const code = r.status >= 400 && r.status < 500 ? r.json?.error : null;
    if (code === 'invalid_grant' || code === 'invalid_client') {
      await this.drop(e, k, `${host} answered ${code}`);
      return { ok: false, error: 'needs_sign_in' };
    }
    // Anything else says nothing of the sign-in itself, which stays.
    this.warn(`add-on ${e.id}: its sign-in could not be renewed: ${host} answered ${r.status}`);
    return away(r.status) ? { ok: false, error: 'unreachable', host, said: `${host} answered ${r.status}.` } : { ok: false, error: 'not_answering', said: `${host} answered ${r.status}.` };
  }

  /**
   * A rotated token, saved. One the store will not take stays in memory, is
   * in use from there, and beat() tries again: the token before it is used
   * up, so to go without would sign the person out for a store that was away
   * for a moment.
   *
   * Read first, each time. A store that cannot be read may hold a value it
   * will be able to read later, and the app's lets a set take that one's
   * place for good, which is right only for what a person has just done.
   */
  save(e) {
    return this.inLine(e, async () => {
      if (!e.unsaved || !e.kept) return;
      const at = await this.store('get', e.id, SIGN_IN_KEY);
      const r = at.unreadable ? { ok: false, error: 'the store cannot be read just now' } : await this.store('set', e.id, SIGN_IN_KEY, JSON.stringify(e.kept));
      if (r.ok) {
        if (e.saidUnsaved) this.log(`add-on ${e.id}: its renewed sign-in is saved now`);
        Object.assign(e, { unsaved: false, saidUnsaved: false });
        return;
      }
      // Once, and not at every beat.
      if (!e.saidUnsaved) this.warn(`add-on ${e.id}: its renewed sign-in could not be saved (${said(r)}); it is in use from memory, and saving it is tried again`);
      e.saidUnsaved = true;
    });
  }

  /** The service has ended this sign-in: it goes from here too. There is nothing to take back there. */
  drop(e, k, why) {
    return this.inLine(e, async () => {
      if (e.kept !== k) return;
      Object.assign(e, { kept: null, live: null, unsaved: false, saidUnsaved: false });
      e.epoch++;
      this.log(`add-on ${e.id}: signed out (${why})`);
      const f = await this.store('forget', e.id, SIGN_IN_KEY);
      if (!f.ok) this.warn(`add-on ${e.id}: the sign-in that ended could not be taken out of the store (${said(f)})`);
    });
  }

  /**
   * Remove, and a replace by an add-on from another source: signed out here
   * and, best effort, at the service. `{ ok, error?, revoked }`, where
   * `revoked` is a promise nobody has to wait for: a service that does not
   * answer holds no Remove.
   */
  async forget(id) {
    this.stop(id);
    const e = this.entry(id);
    await this.known(e);
    return this.inLine(e, async () => {
      const old = e.kept;
      // (`read` too: what the store has is asked again, in case it would not let go of it)
      Object.assign(e, { kept: null, live: null, unsaved: false, saidUnsaved: false, read: false });
      e.epoch++;
      const revoked = old ? this.revoke(old) : Promise.resolve(false);
      const f = await this.store('forget', id, SIGN_IN_KEY);
      return { ok: f.ok === true, ...(f.ok ? {} : { error: said(f) }), revoked };
    });
  }

  /** The service told that a sign-in is over (RFC 7009). True when it said yes; nothing is tried twice, and nothing fails for it. */
  async revoke(k) {
    // One line, with what the service answered: nothing else ever says whether
    // a Remove ended the access there too, and the screen doesn't claim it.
    if (!k.revocation_endpoint) { this.log('an ended sign-in could not be taken back: its service names no address for that'); return false; }
    try {
      const url = held(k.revocation_endpoint, k.sites ?? [], this.opts.env, 'where it takes tokens back');
      const refresh = printable(k.refresh_token);
      const r = await step(url, { method: 'POST', ms: this.opts.revokeMs, read: false, headers: FORM, body: new URLSearchParams({ token: refresh ?? k.access_token, token_type_hint: refresh ? 'refresh_token' : 'access_token', client_id: k.client_id }) });
      this.log(`an ended sign-in: ${url.hostname} was asked to take it back and answered ${r.status}`);
      return r.status === 200;
    } catch (err) { this.log(`an ended sign-in could not be taken back: ${err instanceof SignInFault ? err.message : err?.name ?? 'Error'}`); return false; }
  }

  /** About once a minute, from the host's own beat: what could not be saved is tried again. Nothing is asked of a service. */
  async beat() {
    await Promise.all([...this.entries.values()].filter((e) => e.unsaved).map((e) => this.save(e)));
  }

  /** The host is stopping: no sign-in goes on, and nothing listens. */
  close() {
    for (const id of this.entries.keys()) this.stop(id);
    for (const flow of [...this.lingering]) flow.shut();
  }
}
