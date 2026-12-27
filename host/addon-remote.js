/**
 * An add-on's service, spoken to by this host (contract board.addons, a
 * `"remote"` server). Two callers, one way of speaking (Upstream, below):
 *
 *   talk    one exchange of the host's own, for a check or a view's call. To
 *           whoever calls it, it is `converse` of host/addons.js: the same
 *           `{ request, notify }`, and the same answer when it fails
 *   Door    the MCP server a desk's Claude Code is handed: on 127.0.0.1, one
 *           for all these add-ons, each at an address of its own
 *
 * The desks get a door and not the service's address because of the token.
 * A desk's Claude Code keeps the servers it is given where its own tools
 * can read them, and what it held could be used anywhere, for anything the
 * person allowed the sign-in. The door's word opens only the door, only from
 * this computer, only while this host runs, and only the tools the manifest
 * names; the token stays in this process, and is taken out of whatever the
 * service answers.
 */
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { PROTOCOL, allowed, away, same, whyNot } from './addon-signin.js';
import { log as hostLog, warn as hostWarn } from './log.js';

/** The most of one answer of a service's that is read. */
export const ANSWER_MOST = 4 * 1024 * 1024;
/** The most a desk may send the door in one request. */
export const ASK_MOST = 4 * 1024 * 1024;
/** How long the door waits on the service: for a tool, and for the list of them. The second is under the 30 s for which a Claude Code waiting on a server answers nothing else (setFor in host/addons.js). */
export const TOOL_MS = 120_000;
export const LIST_MS = 10_000;
/** How long a service is given to hear that a session is over. Nothing waits on it. */
const BYE_MS = 5000;
/** The versions of MCP a desk's Claude Code may ask the door for; any other is answered with this host's own. */
const SPOKEN = ['2025-03-26', '2025-06-18', PROTOCOL];
const BLANK = '***';

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

/**
 * Why a service gave no answer: `why` is needs_sign_in, secret_waiting,
 * unreachable, timeout or protocol, and `host` the service's. The message is
 * what was seen, in our own words, since it is logged.
 */
export class RemoteFault extends Error {
  constructor(why, message, host = null) { super(message); this.why = why; this.host = host; }
}

/** The first of the two: what `promise` comes to, or the signal's own reason. The promise is left to finish by itself. */
function orStopped(promise, signal) {
  return new Promise((resolve, reject) => {
    const stop = () => reject(signal.reason);
    if (signal.aborted) stop(); else signal.addEventListener('abort', stop, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', stop));
  });
}

/** A service's words, on their way to a view or a desk, with the token it was sent taken out of them. (One of a few letters would take out half the words, and is no secret.) */
const blanked = (text, token) => (token && token.length >= 8 ? text.split(token).join(BLANK) : text);

/** The events of a text/event-stream, as each one's data. */
async function* eventsOf(chunks) {
  const decoder = new TextDecoder();
  let rest = '';
  let data = [];
  for await (const chunk of chunks) {
    rest += decoder.decode(chunk, { stream: true });
    // A CR at the very end may be the first half of a CRLF: it waits for the next part.
    const parts = rest.split(/\r\n|\n|\r(?!$)/);
    rest = parts.pop();
    for (const line of parts) {
      if (line === '') { if (data.length) yield data.join('\n'); data = []; continue; }
      if (line.startsWith('data:')) data.push(line.slice(line[5] === ' ' ? 6 : 5));
    }
  }
}

/**
 * A service's MCP server, by streamable HTTP, as one session of it.
 *
 * It opens with `initialize`, whoever sends it first: `request` with that
 * method, or `open` for a caller that has none to send. The session's id is
 * the service's; one it no longer knows (404) is opened again once, and the
 * request that found out is sent again, which is safe because the service
 * did nothing with it. A request that failed any other way may have been
 * done, and is never sent twice.
 */
class Upstream {
  constructor({ id, manifest, signIn, env = process.env, answerMost = ANSWER_MOST }) {
    Object.assign(this, { id, manifest, signIn, env, answerMost });
    this.nextId = 0;
    this.session = null;      // { id, version, epoch }, once it is open
    this.opening = null;
    this.hello = { protocolVersion: PROTOCOL, capabilities: {}, clientInfo: { name: 'orchestratinator', version: '1' } };
    this.token = null;        // the last one used
  }

  get host() { try { return new URL(this.manifest.server.url).hostname; } catch { return null; } }

  /** One request, answered with the service's whole JSON-RPC message: `{ result }` or `{ error }`. */
  async request(method, params, signal) {
    if (method === 'initialize') {
      this.hello = params ?? this.hello;
      return this.start(signal);
    }
    await this.open(signal);
    return this.send({ method, params }, signal);
  }

  /**
   * The session, open. One opening at a time, whoever asked, and under a
   * limit of its own: the desk that asked first may go away while another
   * waits for the same one.
   */
  async open(signal) {
    if (this.session) return;
    this.opening ??= (async () => {
      const own = new AbortController();
      const timer = setTimeout(() => own.abort(new RemoteFault('timeout', `${this.host} did not answer within ${LIST_MS / 1000}s`, this.host)), LIST_MS);
      try {
        const m = await this.start(own.signal);
        if (m.error) throw new RemoteFault('protocol', `${this.host} refused to begin (${m.error.code})`, this.host);
        await this.notify('notifications/initialized', undefined, own.signal);
      } finally { clearTimeout(timer); }
    })().finally(() => { this.opening = null; });
    await orStopped(this.opening, signal);
  }

  async start(signal) {
    const { message, session, epoch } = await this.post({ jsonrpc: '2.0', id: ++this.nextId, method: 'initialize', params: this.hello }, { session: null, signal });
    if (message.result) this.session = { id: session, version: typeof message.result.protocolVersion === 'string' ? message.result.protocolVersion.replace(/[^\x21-\x7e]/g, '').slice(0, 40) : PROTOCOL, epoch };
    return message;
  }

  async send({ method, params }, signal) {
    for (let again = false; ; again = true) {
      const { session } = this;
      const body = { jsonrpc: '2.0', id: ++this.nextId, method, ...(params === undefined ? {} : { params }) };
      const out = await this.post(body, { session, signal });
      if (!out.lost) return out.message;
      if (again) throw new RemoteFault('protocol', `${this.host} let go of a session it had just begun`, this.host);
      // (unless another request found out first, and it is open anew)
      if (this.session === session) this.session = null;
      await this.open(signal);
    }
  }

  /** A notification has no answer, and one that could not be sent is found out by the request after it. */
  async notify(method, params, signal) {
    try { await this.post({ jsonrpc: '2.0', method, ...(params === undefined ? {} : { params }) }, { session: this.session, signal }); } catch { /* the next request says so */ }
  }

  /**
   * One message sent, signed in: `{ message, session, epoch }`, or
   * `{ lost: true }` for a session the service no longer has.
   *
   * A 401 is answered with a new token and the message is sent again, once.
   * A second 401, with a token given a moment before, is the service saying
   * no to the sign-in and not to the token.
   */
  async post(body, { session, signal }) {
    const a = allowed(this.manifest.server.url, this.manifest.sites, this.env);
    if (!a.ok) throw new RemoteFault('protocol', `its server is at ${a.host}, which the add-on does not name`, a.host);
    const { host } = this;
    let refused = null;
    for (;;) {
      const t = await orStopped(this.signIn.token(this.id, this.manifest, { refused }), signal);
      if (!t.ok) throw new RemoteFault(t.error === 'not_answering' ? 'protocol' : t.error, t.said?.replace(/\.$/, '') ?? (t.error === 'unreachable' ? `${t.host} could not be reached` : t.error === 'secret_waiting' ? 'its sign-in cannot be read just now' : 'it is not signed in'), t.host ?? host);
      // Another person's sign-in may have taken this one's place, and a
      // session belongs to whoever opened it.
      if (session && session.epoch !== t.epoch) return { lost: true };
      this.token = t.token;
      let res;
      try {
        res = await fetch(a.url, {
          method: 'POST', redirect: 'manual', signal, body: JSON.stringify(body),
          headers: {
            authorization: `Bearer ${t.token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'user-agent': 'Orchestratinator',
            ...(session ? { 'mcp-protocol-version': session.version } : {}), ...(session?.id ? { 'mcp-session-id': session.id } : {}),
          },
        });
      } catch (err) { throw signal.aborted ? signal.reason : new RemoteFault('unreachable', `${host} ${whyNot(err, 0)}`, host); }
      const leave = () => { res.body?.cancel().catch(() => {}); };
      if (res.status === 401) {
        leave();
        if (refused !== null) throw new RemoteFault('needs_sign_in', `${host} took neither its token nor a new one`, host);
        refused = t.token;
        continue;
      }
      if (res.status === 404 && session?.id) { leave(); return { lost: true }; }
      if (body.id === undefined) { leave(); return {}; }
      if (away(res.status)) { leave(); throw new RemoteFault('unreachable', `${host} answered ${res.status}`, host); }
      if (res.status >= 300 && res.status < 400) { leave(); throw new RemoteFault('protocol', `${host} answered with a redirect (${res.status})`, host); }
      const message = await this.read(res, body.id, t.token, signal);
      // (a refusal of the request itself may come as an error in the message, whatever the status)
      if (!message || (!res.ok && !message.error)) throw new RemoteFault('protocol', res.ok ? `${host} answered with no reply to what was asked` : `${host} answered ${res.status}`, host);
      const sid = res.headers.get('mcp-session-id');
      return { message, session: sid && /^[\x21-\x7e]{1,2000}$/.test(sid) ? sid : null, epoch: t.epoch };
    }
  }

  /** The reply with this id out of an answer, a JSON body or a stream of events, or null. The rest of a stream is let go. */
  async read(res, id, token, signal) {
    const { host, answerMost } = this;
    let got = 0;
    const counted = async function* counted() {
      for await (const part of res.body ?? []) {
        got += part.byteLength;
        if (got > answerMost) throw new RemoteFault('protocol', `${host} answered with more than ${Math.round(answerMost / 1024)} KB`, host);
        yield part;
      }
    };
    const reply = (text) => {
      let m;
      try { m = JSON.parse(blanked(text, token)); } catch { return null; }
      const isIt = (x) => isObj(x) && x.method === undefined && ((x.id === id && (isObj(x.result) || isObj(x.error))) || (x.id == null && isObj(x.error)));
      const found = (Array.isArray(m) ? m : [m]).find(isIt);
      return found ? (found.error ? { error: { code: Number.isInteger(found.error.code) ? found.error.code : -32603, message: String(found.error.message ?? 'refused') } } : { result: found.result }) : null;
    };
    try {
      if (/^text\/event-stream\b/i.test(res.headers.get('content-type') ?? '')) {
        for await (const data of eventsOf(counted())) { const m = reply(data); if (m) return m; }
        return null;
      }
      const parts = [];
      for await (const part of counted()) parts.push(part);
      return reply(Buffer.concat(parts).toString('utf8'));
    } catch (err) {
      if (err instanceof RemoteFault) throw err;
      throw signal.aborted ? signal.reason : new RemoteFault('unreachable', `${host} ${whyNot(err, 0)}`, host);
    }
  }

  /** Every tool the service lists, all its pages, as it describes them. */
  async tools(signal) {
    const tools = [];
    let cursor;
    for (let page = 0; page < 20; page++) {
      const m = await this.request('tools/list', cursor ? { cursor } : undefined, signal);
      if (m.error) throw new RemoteFault('protocol', `${this.host} refused to list its tools (${m.error.code})`, this.host);
      for (const t of Array.isArray(m.result.tools) ? m.result.tools : []) if (isObj(t)) tools.push(t);
      const next = m.result.nextCursor;
      if (typeof next !== 'string' || !next || next === cursor) break;
      cursor = next;
    }
    return tools;
  }

  /** The session given back, best effort: a service that keeps them for hours need not keep this one. Never awaited. */
  async bye() {
    const { session } = this;
    this.session = null;
    if (!session?.id) return;
    try {
      const a = allowed(this.manifest.server.url, this.manifest.sites, this.env);
      if (!a.ok || !this.token) return;
      const res = await fetch(a.url, { method: 'DELETE', redirect: 'manual', signal: AbortSignal.timeout(BYE_MS), headers: { authorization: `Bearer ${this.token}`, 'mcp-session-id': session.id, 'mcp-protocol-version': session.version } });
      res.body?.cancel().catch(() => {});
    } catch { /* it ends by itself there */ }
  }
}

/**
 * One exchange with an add-on's service: `fn` given `{ request, notify }`,
 * the whole of it under one limit, as `converse` in host/addons.js is for a
 * connector. Answers what `fn` returned, or `{ ok: false, why, error, said,
 * host }` with `why` one of needs_sign_in, secret_waiting, unreachable,
 * timeout, protocol. `said` is always null: a connector's last words on
 * stderr have no like here.
 */
export async function talk({ id, manifest, signIn, env, answerMost }, limitMs, fn) {
  const up = new Upstream({ id, manifest, signIn, env, answerMost });
  const gone = new AbortController();
  const limit = setTimeout(() => gone.abort(new RemoteFault('timeout', `it did not answer within ${Math.round(limitMs / 1000)}s`, up.host)), limitMs);
  let sent = Promise.resolve();
  const conn = {
    // After any notification in front of it, which the caller did not wait for.
    request: async (method, params) => { await sent; return up.request(method, params, gone.signal); },
    notify: (method, params) => { sent = sent.then(() => up.notify(method, params, gone.signal)); },
  };
  try {
    return await orStopped(Promise.resolve().then(() => fn(conn)), gone.signal);
  } catch (err) {
    return { ok: false, why: err?.why ?? 'protocol', error: blanked(String(err?.message ?? err), up.token), said: null, host: err?.host ?? up.host };
  } finally {
    clearTimeout(limit);
    // What `fn` left running goes with it.
    gone.abort(new RemoteFault('protocol', 'it is over', up.host));
    up.bye();
  }
}

/** What a tool answers a desk when the service could not: words, as the tool's own error, so the turn goes on and the agent can say it. */
function inWords(name, err) {
  if (err.why === 'needs_sign_in') return `${name} is signed out. A person has to sign in again in Settings, Add-ons.`;
  if (err.why === 'secret_waiting') return `${name}'s sign-in cannot be read on this computer just now.`;
  return `${name} cannot be used just now: ${err.message}.`;
}

/**
 * The door for the desks.
 *
 *   open(id, manifest)   the add-on's server, for a desk: `{ type: 'http', url, headers }`
 *   listed(id)           whether a desk has had its tools listed since it was opened
 *   close(id)            no longer there; the door itself goes with its last
 *   stop()               the host is stopping
 *
 * `onFault(id, { why, host })` hears of a desk's request the service did not
 * answer, so an add-on's row can say what a desk has just found out.
 *
 * What it refuses it refuses as though nothing were there, with 404: another
 * name for this computer in Host (a page whose own name was pointed at
 * 127.0.0.1), any Origin (a page of any browser), a wrong word, another
 * path. **Never with 401**, whatever happened: a Claude Code answered 401
 * looks for a sign-in of its own, and writes one to the person's own
 * configuration (docs/agents/add-ons.md, "The connector").
 */
export class Door {
  constructor({ signIn, env = process.env, log = hostLog, warn = hostWarn, onFault = () => {}, toolMs = TOOL_MS, listMs = LIST_MS, answerMost = ANSWER_MOST, askMost = ASK_MOST }) {
    Object.assign(this, { signIn, env, log, warn, onFault, toolMs, listMs, answerMost, askMost });
    this.rooms = new Map();    // id -> { manifest, as, up, last }
    this.words = new Map();    // id -> the word, for this run of the host: a desk that holds it need not be handed another
    this.server = null;
    this.port = null;
    this.line = Promise.resolve();
  }

  inLine(fn) {
    const next = this.line.then(fn);
    this.line = next.catch(() => {});
    return next;
  }

  /** An add-on's server as a desk's Claude Code is handed it. Asked at every hand-over, and the same until its manifest changes or the door has been closed. */
  open(id, manifest) {
    return this.inLine(async () => {
      if (!this.server) await this.listen();
      const as = JSON.stringify(manifest);
      const room = this.rooms.get(id);
      if (room?.as !== as) {
        room?.up.bye();
        this.rooms.set(id, { manifest, as, up: new Upstream({ id, manifest, signIn: this.signIn, env: this.env, answerMost: this.answerMost }), last: null });
      }
      if (!this.words.has(id)) this.words.set(id, randomBytes(32).toString('base64url'));
      return { type: 'http', url: `http://127.0.0.1:${this.port}/${id}`, headers: { Authorization: `Bearer ${this.words.get(id)}` } };
    });
  }

  /**
   * Whether its tools have been listed to a desk, and so can be again with
   * the service away. A Claude Code that connects and is given none keeps it
   * at none (measured on 2.1.357, 2026-12-25: "connected", no tools, after
   * 1.8 s of asking), so one whose service has not been reached yet is not
   * for handing over.
   */
  listed(id) { return !!this.rooms.get(id)?.last; }

  close(id) {
    return this.inLine(async () => {
      const room = this.rooms.get(id);
      if (!room) return;
      this.rooms.delete(id);
      room.up.bye();
      if (!this.rooms.size) this.shut();
    });
  }

  stop() {
    return this.inLine(async () => {
      for (const room of this.rooms.values()) room.up.bye();
      this.rooms.clear();
      this.shut();
    });
  }

  shut() {
    this.server?.close();
    this.server?.closeAllConnections();
    this.server = null;
    this.port = null;
  }

  listen() {
    return new Promise((resolve, reject) => {
      const server = createServer((req, res) => {
        this.answer(req, res).catch((err) => {
          this.warn(`the add-ons' door: a request failed here (${err?.code ?? err?.name ?? 'Error'})`);
          if (!res.headersSent) res.writeHead(500, { 'content-length': '0' });
          res.end();
        });
      });
      // Longer than a desk is likely to pause between two calls: a
      // connection closed as it is used again is a call that failed.
      server.keepAliveTimeout = 65_000;
      server.once('error', reject);
      // By its number, and never left out: with no address given, Node
      // listens on every one this computer has, and the network could knock.
      server.listen({ host: '127.0.0.1', port: 0 }, () => {
        this.server = server;
        this.port = server.address().port;
        resolve();
      });
    });
  }

  async answer(req, res) {
    const bare = (status, headers = {}) => { res.writeHead(status, { 'content-length': '0', ...headers }); res.end(); };
    const send = (json, status = 200) => {
      const text = JSON.stringify(json);
      res.writeHead(status, { 'content-type': 'application/json', 'content-length': String(Buffer.byteLength(text)), 'cache-control': 'no-store' });
      res.end(text);
    };
    const id = /^\/([a-z][a-z0-9-]{0,23})$/.exec(req.url ?? '')?.[1];
    const room = id ? this.rooms.get(id) : null;
    // (the word is compared for an add-on that is not here too, so how long it takes says nothing)
    const knows = same(req.headers.authorization ?? '', `Bearer ${this.words.get(id) ?? randomBytes(32).toString('base64url')}`);
    if (!room || !knows || req.headers.host !== `127.0.0.1:${this.port}` || req.headers.origin !== undefined) { bare(404); return; }
    // No stream of its own to listen to, and no session to end: both are the standard's own "not here".
    if (req.method !== 'POST') { bare(405, { allow: 'POST' }); return; }
    const parts = [];
    let got = 0;
    for await (const part of req) {
      got += part.length;
      if (got > this.askMost) { bare(413, { connection: 'close' }); return; }
      parts.push(part);
    }
    let m = null;
    try { m = JSON.parse(Buffer.concat(parts).toString('utf8')); } catch { /* said below */ }
    if (!isObj(m) || typeof m.method !== 'string') { send({ jsonrpc: '2.0', id: null, error: { code: -32600, message: 'That is not one request.' } }, 400); return; }
    // A notification asks for nothing, and none is passed on.
    if (m.id === undefined || m.id === null) { bare(202); return; }
    // A desk that has gone away is not waited for at the service either.
    const gone = new AbortController();
    res.once('close', () => { if (!res.writableFinished) gone.abort(new RemoteFault('protocol', 'the desk went away')); });
    const out = await this.serve(id, room, m, gone.signal);
    if (!res.destroyed) send({ jsonrpc: '2.0', id: m.id, ...out });
  }

  /** What is passed, and nothing else: no prompts, resources, sampling, or anything a later version adds. */
  async serve(id, room, { method, params }, signal) {
    const { manifest, up } = room;
    const { name, version, server: { tools } } = manifest;
    // Both answered here. A Claude Code waiting for a server's first answer
    // answers nothing itself, the stop sign included, so the service's
    // slowness is kept out of it.
    if (method === 'initialize') return { result: { protocolVersion: SPOKEN.includes(params?.protocolVersion) ? params.protocolVersion : PROTOCOL, capabilities: { tools: {} }, serverInfo: { name, version } } };
    if (method === 'ping') return { result: {} };
    if (method === 'tools/list') {
      try {
        // Every page, as one: a page of the service's can be all tools the
        // manifest does not name.
        room.last = (await this.within(this.listMs, signal, up, (s) => up.tools(s))).filter((t) => tools.includes(t.name));
      } catch (err) {
        this.failed(id, err, signal);
        if (!room.last) return { error: { code: -32603, message: inWords(name, err) } };
      }
      return { result: { tools: room.last } };
    }
    if (method === 'tools/call') {
      const tool = params?.name;
      if (typeof tool !== 'string' || !tools.includes(tool)) return { error: { code: -32602, message: `${name} has no tool of that name.` } };
      try {
        // Its name and what it is given. Not the rest of what a request may
        // carry, such as a token for progress nobody here would pass on.
        const m = await this.within(this.toolMs, signal, up, (s) => up.request('tools/call', { name: tool, arguments: isObj(params.arguments) ? params.arguments : {} }, s));
        return m.error ? { error: m.error } : { result: m.result };
      } catch (err) {
        this.failed(id, err, signal);
        return { result: { content: [{ type: 'text', text: inWords(name, err) }], isError: true } };
      }
    }
    return { error: { code: -32601, message: `${name} answers no ${method.replace(/[^\w/]/g, '').slice(0, 40)}.` } };
  }

  async within(ms, signal, up, fn) {
    const limit = new AbortController();
    const timer = setTimeout(() => limit.abort(new RemoteFault('timeout', `${up.host} did not answer within ${Math.round(ms / 100) / 10}s`, up.host)), ms);
    try { return await fn(AbortSignal.any([signal, limit.signal])); } catch (err) {
      if (err instanceof RemoteFault) throw err;
      throw new RemoteFault('protocol', `an error here (${err?.code ?? err?.name ?? 'Error'})`, up.host);
    } finally { clearTimeout(timer); }
  }

  failed(id, err, signal) {
    if (signal.aborted) return;
    this.warn(`add-on ${id}: a desk's request was not answered (${err.why}: ${err.message})`);
    this.onFault(id, { why: err.why, host: err.host });
  }
}
