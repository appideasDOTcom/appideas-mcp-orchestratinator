import express from 'express';
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { isInitializeRequest } from '@modelcontextprotocol/sdk/types.js';
import { openDb, makeStore } from './db.js';
import { registerTools } from './tools.js';
import { createWebRouter } from './web.js';
import { createAuth } from './auth.js';
import { createRelay, createScope, nameOf } from './relay.js';
import { buildCommit } from './build-info.js';
import { createUpdates } from './updates.js';
import { createUploads, UPLOAD_REQUEST_MS } from './uploads.js';
import { createFiles } from './files.js';
import { HOST_STALE_SECONDS, MOBILE_API, MOBILE_CAPABILITIES, boardStarting, relayKept } from './floor.js';
import { ADDONS_API, ADDON_PATHS, ADDON_FILE_PATH } from './addons.js';
import { FILE_MOST } from './addon-file.js';
import { timeConsole } from './log.js';

// Every line the board writes from here on carries a UTC time after its tag
// (src/log.js): the desktop app's board.log had none, so a refusal it held
// could not be placed against the service's log or the host's.
timeConsole();

// Pick up ./.env for bare `npm start` runs. Under Docker the values arrive
// through compose's `environment:` block instead, so a missing file is normal.
// Real environment variables win over the file either way.
try { process.loadEnvFile(); } catch { /* no .env — environment only */ }

const NAME = 'appideas-orchestratinator';
// Read rather than duplicated: a hand-maintained copy of the version drifts from
// package.json the first time one of them is bumped alone, and the dashboard
// header then confidently reports a build that doesn't exist.
const PKG = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const VERSION = PKG.version;
// The host<->board protocol this build speaks (task #288 on the desktop
// channel). A host says its own at every registration and is refused, in
// words, when the two differ — see protocolRefusal in src/floor.js for what
// the number covers and when it moves. Read from package.json like the
// version, so it cannot drift from the file a build is read off.
const PROTOCOL = Number(PKG.protocol);
// And the commit it was built from, which is what an update compares (issue
// #40): written into the image at build, read from the clone run bare.
const COMMIT = buildCommit();
const PORT = Number(process.env.PORT ?? 8787);
// Inside Docker the process must bind 0.0.0.0 to be reachable through the port
// mapping; compose publishes it on 127.0.0.1 only. Set HOST=127.0.0.1 when
// running bare on your machine if you want the kernel to enforce that too.
const HOST = process.env.HOST ?? '0.0.0.0';
const DB_PATH = process.env.DB_PATH ?? './data/orchestratinator.db';
// How long an untouched MCP session is kept before it's closed. Re-initialising
// is free (all state lives in SQLite and identity rides on the headers), so this
// can be aggressive; it exists to bound memory and to keep "connected" honest.
const SESSION_TTL_MINUTES = Number(process.env.SESSION_TTL_MINUTES ?? 15);
// ORCH_SESSION_SWEEP_MS is the suites' seam (test:service, the relayed
// session the sweep keeps); a board runs the minute.
const SWEEP_MS = Math.max(100, Number(process.env.ORCH_SESSION_SWEEP_MS ?? 60_000));
const STARTED_AT = new Date().toISOString();

const db = openDb(DB_PATH);
const store = makeStore(db);
const auth = createAuth();
// A request relayed through the desktop app's tunnel says who it is from,
// signed (contract board.relay; src/relay.js). Made at start so a short
// secret fails the start instead of serving relayed requests unchecked.
const relay = createRelay();

const app = express();

/*
 * What the board says when it could not answer (issue #5 step 3, costmo's
 * "Hold + slow request"). Staged on a private board — six 12 s holds of this
 * process's event loop — the host logged six timeouts and the board wrote
 * nothing at all. So, two lines:
 *   - the loop held: a 250 ms tick more than a second late. Any synchronous
 *     stall — a better-sqlite3 lock wait, a heavy route, the prune — holds
 *     every timer, this one included;
 *   - a slow request: one more than 2 s from arrival to its answer. The one
 *     that held the loop reads slow, and so does any request already waiting
 *     on a timer when the hold began — the host's work poll nearly always is
 *     (staged: every hold wrote `slow GET /api/host/work` beside it). The
 *     requests that arrived during the hold are only parsed once it lets go,
 *     so they read fast. A hold with nothing slow beside it but the work
 *     poll was not a request.
 * Method and path only, never a body or a query value. Not slow: the two
 * event streams, open for as long as someone watches, and the host's work
 * poll up to the wait it asked for. Named by route because a stream's
 * content-type is passed to writeHead, where getHeader cannot see it.
 */
let loopAt = performance.now();
setInterval(() => {
  const held = performance.now() - loopAt - 250;
  loopAt = performance.now();
  if (held > 1000) console.warn(`[orchestratinator] event loop held ${Math.round(held)}ms`);
}, 250).unref();
// And the two ends of an attachment (issue #31): 100 MB at the page's or the
// host's pace is not the board being slow, and a line for it would read as one.
const STREAMS = new Set(['GET /api/floor/stream', 'GET /mcp', 'POST /api/floor/upload', 'GET /api/host/upload']);
/**
 * One spelling of a route's path, before anything reads it (QA's 0.17.3
 * reader, F2). Express matches a route without regard to case and with or
 * without a trailing slash, while every check here compares the exact path:
 * the relay's scope (OWN_ROUTES, GUEST_DENY, HOST_ID_ROUTES), its
 * local-only list, the restore paths' body size, Autopilot's operator clock.
 * So a guest's `GET /API/admin/backup` routed to the backup and passed the
 * scope's `^/api/admin` test, and `/api/floor/Profile` or `profile/` passed
 * OWN_ROUTES. Rewriting the path here, once, makes every reader see the
 * route the router will run. Not Express's 'case sensitive routing' and
 * 'strict routing': a Router made with express.Router() does not take the
 * app's settings, every router would need its own, and a check added later
 * on a new router would be open again. Only /api and /mcp are rewritten: no
 * route there has a parameter in its path, so lowercasing changes no value,
 * and the page's static files keep their names. A %-encoded letter is not
 * decoded here and does not route either (Express matches the raw path):
 * `/api/%61dmin/backup` is a 404, measured beside this.
 */
const ROUTED = /^\/+(api|mcp)(\/|$)/i;
function canonicalPath(path) {
  if (!ROUTED.test(path)) return path;
  const p = path.replace(/\/{2,}/g, '/').toLowerCase().replace(/\/+$/, '');
  return p || '/';
}
app.use((req, _res, next) => {
  const q = req.url.indexOf('?');
  const path = q < 0 ? req.url : req.url.slice(0, q);
  const canon = canonicalPath(path);
  if (canon !== path) req.url = canon + (q < 0 ? '' : req.url.slice(q));
  next();
});
// Nothing under /api is worth a browser's keeping (0.19.3). 0.19.2's
// changes-only answers (`?since=<rev>`) each have an address of their own,
// and with no cache header a browser saved every one as a file nobody read
// again: 831 in 18 minutes in costmo's app, which the app then deleted one
// by one at its next start, 5 s on a Mac (2026-12-14).
// One window with a message every 2 s saved 32, 116 and 203 files at 20, 80
// and 140 s; with this line 12, 12, 12. Here, after the path is made
// canonical and before any route, so no route can be missed and an older
// page needs nothing. A route that sets its own header keeps it: the live
// stream's writeHead (`no-cache, no-transform`) replaces this one. A 304
// it gives up was 80 to 200 bytes; phones and guests have had no-store
// from the service since 0.19.2.
app.use((req, res, next) => {
  if (/^\/api(\/|$)/.test(req.path)) res.set('Cache-Control', 'no-store');
  next();
});
const HELD_POLLS = new Set(['/api/host/work', '/api/push/summary']);
app.use((req, res, next) => {
  const t0 = performance.now();
  const what = `${req.method} ${req.path}`;
  // A long poll asks to be held for its wait, and only time past that is slow:
  // the host's work poll, and the push summary the service holds through the
  // tunnel (board.push, 0.17.8; QA's F1 on #81: without it every held summary
  // wrote a `slow … 200`, about 3,400 lines a day for a board with a phone).
  const allowed = 2000 + (HELD_POLLS.has(req.path) ? 1000 * (Number(req.query.wait) || 0) : 0);
  res.on('close', () => {
    const ms = Math.round(performance.now() - t0);
    if (ms > allowed && !STREAMS.has(what)) console.warn(`[orchestratinator] slow ${what} ${ms}ms ${res.writableFinished ? res.statusCode : 'unfinished'}`);
  });
  next();
});

// Only affects what req.ip reports, which is what the auth warnings name when an
// agent presents a bad key. Left configurable because those log lines are useless
// if every request appears to come from a proxy.
app.set('trust proxy', process.env.TRUST_PROXY ?? 'loopback');
// Ahead of the body parser: an unauthorized caller shouldn't get 4mb of parsing
// done on its behalf. /health stays open — the container healthcheck uses it.
// Ahead of everything that reads a request: a relayed one is verified or
// refused here, and every route after it can ask who it is from.
app.use(relay.middleware);
// One line for each relayed request the board refuses (0.17.4, QA's
// carry-over: production logged two relay 403s one night and nothing said
// which route or why). Who (the role the hop signed), the route as the
// router reads it (canonicalPath), and the refusal's code, from the scope
// or the route alike. A refusal before the signature is read is the relay
// middleware's own line (src/relay.js).
//
// And a refusal with no code of the board's says the reason its body gives
// (0.17.6, QA's 0.17.5 carry-over): on release day every refused line was
// "refused guest POST /mcp 400", the MCP transport's own refusal, which
// answers JSON-RPC (`error.message`, "Bad Request: Server not initialized")
// through writeHead and end, never res.json. So an error answer's body is
// kept as it is written, up to REASON_BYTES, and read once at the finish:
// the board's `code` where there is one, else the JSON-RPC message, quoted.
// Only an answer already ≥ 400 is kept, so a stream or a large reply costs
// nothing.
const REASON_BYTES = 2048;
function refusalReason(body) {
  let parsed;
  try { parsed = JSON.parse(body); } catch { return null; }
  if (typeof parsed?.code === 'string' && parsed.code) return parsed.code;
  const msg = parsed?.error?.message ?? (typeof parsed?.error === 'string' ? parsed.error : null);
  return typeof msg === 'string' && msg ? JSON.stringify(msg.replace(/\s+/g, ' ').slice(0, 200)) : null;
}
app.use((req, res, next) => {
  if (!req.relay) return next();
  const path = req.path; // read now: a mounted router rewrites it while it runs
  const kept = [];
  let size = 0;
  const keep = (chunk, encoding) => {
    if (res.statusCode < 400 || chunk == null || typeof chunk === 'function' || size >= REASON_BYTES) return;
    const b = Buffer.isBuffer(chunk) ? chunk : typeof chunk === 'string' ? Buffer.from(chunk, typeof encoding === 'string' ? encoding : 'utf8') : chunk instanceof Uint8Array ? Buffer.from(chunk) : null;
    if (!b) return;
    kept.push(b.subarray(0, REASON_BYTES - size));
    size += Math.min(b.length, REASON_BYTES - size);
  };
  const write = res.write.bind(res);
  const end = res.end.bind(res);
  res.write = (chunk, ...rest) => { keep(chunk, rest[0]); return write(chunk, ...rest); };
  res.end = (chunk, ...rest) => { keep(chunk, rest[0]); return end(chunk, ...rest); };
  res.on('finish', () => {
    if (res.statusCode < 400) return;
    const why = kept.length ? refusalReason(Buffer.concat(kept).toString('utf8')) : null;
    console.warn(`[orchestratinator] refused ${req.relay.role} ${req.method} ${path} ${why && !why.startsWith('"') ? why : `${res.statusCode}${why ? ` ${why}` : ''}`}`);
  });
  return next();
});
app.use('/mcp', auth.mcpGuard);
// A restored backup is one JSON document holding an entire board, so it needs
// headroom no other route should get. Chosen per-path rather than by raising the
// limit globally: 4mb stays the ceiling for everything an agent can post.
const jsonBody = express.json({ limit: process.env.BODY_LIMIT ?? '4mb' });
// 512mb because the board can write a file that size: a year of the work
// record alone is about 135 MB, which the 128mb here before 0.20.3 refused
// (QA, #108 M1). It is also about the most there can be: a body is parsed as
// one string, and Node's longest is 24 characters short of 512 MB.
const jsonRestore = express.json({ limit: process.env.RESTORE_BODY_LIMIT ?? '512mb' });
// An attachment's body is the file itself (issue #31), streamed to disk by its
// route after adminGuard has run, so no parser may touch it: a .json file sent
// as application/json would otherwise be parsed here, against the 4mb limit.
const UPLOAD_PATH = '/api/floor/upload';
// And a file an agent sends (board.files): its bytes, from the sender's host.
const HOST_FILE_PATH = '/api/host/file';
// And an add-on's zip or folder (ADDON_FILE_PATH): its route counts the body
// as it comes and stops at its own limit, which is over the 4mb here.
// What an owner's own host says it added carries the add-on's window whole
// (4 MB at most, and up to twice that as JSON), so its events may be as
// large as the file the add-on came in. A host that came through the service
// has no add-ons, and stays at the 4mb; so does a request without the host's
// key, which the route's own guard then refuses (OR-23).
const jsonEvents = express.json({ limit: FILE_MOST });
const HOST_EVENTS_PATH = '/api/host/events';
// The broker between the send_file tool and the floor's routes (src/files.js).
const files = createFiles();
// The routes that take a whole backup file: a restore, one floor of it, and
// the read of which floors it holds (the page posts the file to ask). A real
// board's file is 14 MB (2026-11-19), so each needs the restore's headroom;
// the one-floor routes were refused at 4mb by the first real file.
const RESTORE_PATHS = new Set(['/api/admin/backup/restore', '/api/admin/backup/restore-floor', '/api/admin/backup/floors']);
app.use((req, res, next) => {
  if (req.path === UPLOAD_PATH || req.path === HOST_FILE_PATH || req.path === ADDON_FILE_PATH) return next();
  if (req.path === HOST_EVENTS_PATH && !req.relay && auth.mayIngest(req)) return jsonEvents(req, res, next);
  if (!RESTORE_PATHS.has(req.path)) return jsonBody(req, res, next);
  // Who may not restore is refused before a byte of the file is parsed: a
  // guest goes on with no body to the scope below, which refuses it by its
  // path, and another site is refused here by the guard its route has too.
  if (req.relay?.role === 'guest') return next();
  return auth.adminGuard(req, res, () => jsonRestore(req, res, next));
});
// A file over even that: a code and the size, as an attachment's refusal
// says it, where Express's own answer is a page of HTML.
app.use((err, req, res, next) => {
  if (err?.type !== 'entity.too.large' || !RESTORE_PATHS.has(req.path)) return next(err);
  return res.status(413).json({ error: `larger than ${Math.round(err.limit / 1048576)} MB`, code: 'too_large' });
});
// A body that will not parse, on a route that can carry a sensitive value
// (an add-on's setting, POST /api/addons/set). Express's own answer to it
// quotes the body's first characters, in the reply and in the log: measured
// on this tree, a body that was a bare token was written out whole in both
// ("Unexpected token 'S', "SEKRET…" is not valid JSON"). Such a request is
// never the page's, but the promise is that the value reaches no log. So
// for these paths the refusal is the code alone, and nothing is printed.
app.use((err, req, res, next) => {
  if (!ADDON_PATHS.test(req.path)) return next(err);
  return res.status(400).json({ error: 'bad_request', code: 'bad_request' });
});
// A floor's or an agent's old id, after a rename (0.18.4, src/rename.js), is
// read as its new one wherever a request names a desk: a running Claude
// Code's MCP headers (it keeps the ones it started with, and the rename
// stops no process), a hook's body, a host's heartbeat and events (it may
// speak before it has taken the rename work), and a page's or a phone's
// request already in flight. Here, once, ahead of the scope, so every check
// and every route after it reads the names the board files things under.
// Nothing to do on a board that has never renamed anything.
const ALIAS_HEADERS = [['x-channel', 'x-agent'], ['x-orchestratinator-channel', 'x-orchestratinator-agent']];
// And a floor named in other capitals is that floor (0.19.9, G3), at the
// doors that take a name as somebody wrote it in a binding: MCP, the hooks
// and a host. Without it `Alpha` beside `alpha` made a second floor, which
// for a guest was filed in the default building. Not the page's routes,
// which send names the board gave them, and not a restore, whose floor is
// the file's.
const CASE_DOORS = /^\/(mcp|api\/ingest|api\/host)(\/|$)/;
function meantNames(channel, agent, fold) {
  const r = store.resolveAlias(channel, agent);
  return fold ? { ...r, channel: store.floorInCase(r.channel) } : r;
}
function aliasPair(o, fold = false, ck = 'channel', ak = 'agent') {
  if (!o || typeof o !== 'object' || typeof o[ck] !== 'string') return;
  const r = meantNames(o[ck].trim(), typeof o[ak] === 'string' ? o[ak].trim() : o[ak], fold);
  if (r.channel !== o[ck].trim()) o[ck] = r.channel;
  if (typeof o[ak] === 'string' && r.agent !== o[ak].trim()) o[ak] = r.agent;
}
// The two routes that make a name (Take a desk, New team): a name typed
// there is meant as a new one, so it is not read as the desk it once was.
// It stops being an alias, and an old process still speaking under it is
// then that new desk's, which is what taking the name means. But only once
// the route has taken it (claimName in src/floor.js, after every check):
// dropped here, ahead of the scope, the CSRF lock and the route's own
// checks, a refused take (no_host, a 403) still dropped it, and every
// Claude Code still speaking as the old names landed on an empty ghost
// desk or floor (QA, #90 F1).
const NAMES_MADE = new Set(['/api/floor/desk', '/api/floor/team']);
app.use((req, _res, next) => {
  // A host from before renames can't be told the board's spelling, so what
  // it says stays as written (below, and /api/host/register).
  const hostId = req.body?.host_id ?? req.query?.host_id;
  const fold = CASE_DOORS.test(req.path) && (!req.path.startsWith('/api/host/') || store.hostTakesRenames(String(hostId ?? '')));
  if (!store.hasAliases() && !fold) return next();
  if (NAMES_MADE.has(req.path) && req.method === 'POST') return next();
  for (const [ch, ag] of ALIAS_HEADERS) {
    if (typeof req.headers[ch] !== 'string') continue;
    const was = { channel: req.headers[ch], agent: req.headers[ag] };
    aliasPair(was, fold);
    req.headers[ch] = was.channel;
    if (typeof was.agent === 'string') req.headers[ag] = was.agent;
  }
  aliasPair(req.query, fold);
  // The stream's several-desk form (issue #19): `desks` is a JSON list of
  // [channel, agent] pairs, each read as the single form's pair is (QA, #90
  // F3: after bo→b3, desks=[["lab","bo"]] got no events while
  // ?channel=lab&agent=bo did). A list that is not JSON is left for the
  // route to refuse.
  if (typeof req.query?.desks === 'string') {
    let pairs = null;
    try { pairs = JSON.parse(req.query.desks); } catch { pairs = null; }
    if (Array.isArray(pairs)) {
      req.query.desks = JSON.stringify(pairs.map((p) => {
        if (!Array.isArray(p) || typeof p[0] !== 'string' || typeof p[1] !== 'string') return p;
        const r = store.resolveAlias(p[0].trim(), p[1].trim());
        return [r.channel, r.agent];
      }));
    }
  }
  const b = req.body;
  if (b && typeof b === 'object' && !Buffer.isBuffer(b)) {
    aliasPair(b, fold);
    // Agents named beside one floor: in a list (bulk routes, a meeting's
    // create), or beside a meeting named by its id alone, whose floor is the
    // meeting's (send's `to`, a participants save's `add`/`remove`/`absent`,
    // the lead's `agent`). A room left open across a rename still names its
    // desks by their old ids, and before this its send was refused
    // not_in_meeting and its Remove answered ok and removed nobody
    // (mobile-dev's check, 10392).
    let floorOf = typeof b.channel === 'string' ? b.channel : null;
    const meetingId = floorOf == null && req.path.startsWith('/api/floor/') && /^\d+$/.test(String(b.id ?? '')) ? Number(b.id) : null;
    if (meetingId != null) floorOf = store.meeting(meetingId)?.channel ?? null;
    if (floorOf) {
      const one = (a) => (typeof a === 'string' ? store.resolveAlias(floorOf, a.trim()).agent : a);
      for (const k of ['agents', 'to', 'add', 'remove', 'absent']) if (Array.isArray(b[k])) b[k] = b[k].map(one);
      if (meetingId != null && typeof b.agent === 'string') b.agent = one(b.agent);
    }
    // A registration's desks keep their capitals here: the route folds them
    // itself, to tell the host which spelling the board has.
    if (Array.isArray(b.desks)) for (const d of b.desks) aliasPair(d);
    if (Array.isArray(b.events)) for (const d of b.events) aliasPair(d, fold);
  }
  next();
});
// Who may do what, now that a body names its floor and desk (board.relay
// v4): a guest's buildings, and a desk's own operator's actions.
app.use(createScope({ store }));

// One transport per MCP session (keyed by the mcp-session-id header).
const transports = Object.create(null);
// Parallel registry of who each live session belongs to. `agents.last_seen` in
// the database only tells us when an agent last *called* something; this tells
// the dashboard which windows are actually connected right now.
const sessions = Object.create(null);
// Lifetime counters. `superseded` is the interesting one: a client that opens a
// fresh session per turn instead of reusing one will run it up fast.
const sessionStats = { opened: 0, superseded: 0, expired: 0 };

const header = (req, name) => {
  const v = req.headers[name];
  return Array.isArray(v) ? v[0] : v;
};

/**
 * Say when a session is turned away, and for what.
 *
 * The server refused a client silently for as long as this has existed. A
 * window that came up with no tools looked identical on this side to one that
 * never asked — so the only account of it was the client's one-line error,
 * which names the code and not the request that earned it. An id is logged by
 * its first eight characters: enough to pair a refusal with the session it came
 * from in the same log, not enough to be a credential in a file someone pastes.
 */
const refused = (req, sessionId, why) =>
  console.log(`[orchestratinator] refused ${req.method} /mcp` +
    ` (${req.method === 'POST' ? (req.body?.method ?? 'no method') : 'stream'})` +
    ` session=${sessionId ? String(sessionId).slice(0, 8) : 'none'} — ${why}`);

/** Drop a session. Closing the transport fires onclose, which clears both maps. */
function closeSession(sid) {
  const transport = transports[sid];
  delete transports[sid];
  delete sessions[sid];
  if (transport) Promise.resolve(transport.close()).catch(() => { /* already gone */ });
}

/**
 * Some clients open a brand-new MCP session for every turn rather than reusing
 * one, and never DELETE the old ones (Claude Code on a `/loop` does exactly
 * this — two sessions per iteration). Left alone the registry, the per-session
 * `McpServer` instances, and the dashboard's connection count all grow forever.
 *
 * A channel+agent pair is one logical identity here, so once a new session
 * claims it, any earlier idle session for it is by definition abandoned.
 *
 * Two things that used to be written here are not true, and both cost an
 * evening:
 *
 * "a client that does come back just re-initialises" — it does not.
 * `Client.connect()` in the MCP SDK returns early when its transport already
 * carries a session id ("we are trying to reconnect... we don't need to
 * initialize again"), so a resumed client sends its first real call under the
 * dead id, takes the 404, and gives up with no tools.
 *
 * "still in use" was read from `inflight`, and a session mid-handshake has none.
 * markIdle clears it in the `finally` of the initialize request, so for the gap
 * between that response and the `notifications/initialized` that follows it, a
 * seconds-old session looks abandoned. A client that opens two connections at
 * once — Claude Code does — had its own first connection culled by its second,
 * at random, depending on which won the race. That is the whole of why an agent
 * came back from a handoff with the board's tools missing: not the handshake
 * being refused, but this, killing the connection that had just made one.
 *
 * So a session is only superseded once it has said `notifications/initialized`.
 * One that never does is left to the idle sweeper, which is the right owner for
 * a client that connects and then says nothing.
 */
function supersede(sid, channel, agent) {
  if (!channel || !agent) return;
  for (const [otherId, s] of Object.entries(sessions)) {
    if (otherId === sid || s.channel !== channel || s.agent !== agent) continue;
    if (s.inflight > 0 || s.streaming) continue; // still in use — leave it alone
    if (!s.ready) continue;                      // still shaking hands — see above
    sessionStats.superseded++;
    closeSession(otherId);
  }
}

/**
 * Close every live session bound to a channel, or to one agent on it.
 *
 * The dashboard's retire and delete actions need this: the session registry is a
 * second source of presence (buildState synthesises a row for any live session),
 * so a database-only change would be undone by the next tick. An unknown session
 * id answers 404, which is the spec's "re-initialise" signal, so a client that is
 * still alive reconnects and reappears — which is the intended behaviour, not a
 * leak. Returns how many it closed.
 */
function closeSessionsFor({ channel, agent = null, all = false }) {
  let closed = 0;
  for (const [sid, s] of Object.entries(sessions)) {
    if (!all) {
      if (s.channel !== channel) continue;
      if (agent && s.agent !== agent) continue;
    }
    closeSession(sid);
    closed++;
  }
  return closed;
}

/**
 * A rename (0.18.4, src/rename.js) moves every live connection on the old id
 * to the new one: the session's names, which presence is counted by, and the
 * context its tools were given, which every call speaks as. The connection
 * itself stays open: its Claude Code is not stopped, and its headers keep
 * the old id until it next starts (the alias middleware reads those).
 */
store.renamedHook = ({ channel, agent = null, to }) => {
  for (const s of Object.values(sessions)) {
    if (agent == null) {
      if (s.channel !== channel) continue;
      s.channel = to;
      if (s.ctx) s.ctx.channel = to;
    } else {
      if (s.channel !== channel || s.agent !== agent) continue;
      s.agent = to;
      if (s.ctx) s.ctx.agent = to;
    }
  }
};

/** Backstop for sessions no successor ever supersedes (unbound or last of their kind). */
function sweepIdleSessions() {
  const cutoff = Date.now() - SESSION_TTL_MINUTES * 60_000;
  // A relayed desk holds no stream; its host's word that its Claude Code
  // runs keeps it instead (relayKept in src/floor.js, 0.18.5).
  let kept = null;
  for (const [sid, s] of Object.entries(sessions)) {
    if (s.inflight > 0 || s.streaming) continue;
    if (Date.parse(s.last_seen) > cutoff) continue;
    // Only a session that finished its handshake: one that never sent
    // `notifications/initialized` is a stuck half-open connection, not the
    // desk's Claude Code at work, and is swept as any other is (QA, #91 L1).
    if (s.relayed && s.ready) {
      try { kept ??= relayKept(store.listHostedDesks()); } catch { kept = new Set(); }
      if (kept.has(`${s.channel}|${s.agent}`)) continue;
    }
    sessionStats.expired++;
    closeSession(sid);
  }
}
setInterval(sweepIdleSessions, SWEEP_MS).unref();

/**
 * Trim the floor's stored conversation to the newest turns per desk.
 *
 * Unlike the session sweep this is housekeeping on disk, not on memory: turns
 * arrive at every turn boundary from every window on the network, so without
 * this the database grows for as long as anyone is working. Run on the same
 * timer because it is cheap and because a prune that only happens at startup is
 * a prune that never happens on a server that stays up for months.
 */
setInterval(() => {
  try {
    const removed = store.pruneTurns();
    if (removed) console.log(`[orchestratinator] pruned ${removed} old turn${removed === 1 ? '' : 's'}`);
    // Work a host has already taken is only kept for a day, to answer "did that
    // message ever get delivered" — after that it is just rows.
    store.pruneHostWork();
  } catch (err) {
    console.warn(`[orchestratinator] turn prune failed: ${err.message}`);
  }
}, SWEEP_MS).unref();

const markBusy = (sid) => {
  const s = sid ? sessions[sid] : undefined;
  if (s) { s.inflight++; s.last_seen = new Date().toISOString(); }
};
const markIdle = (sid) => {
  const s = sid ? sessions[sid] : undefined;
  if (s) { s.inflight = Math.max(0, s.inflight - 1); s.last_seen = new Date().toISOString(); }
};

app.get('/health', (_req, res) => {
  res.json({
    ok: true,
    name: NAME,
    version: VERSION,
    protocol: PROTOCOL,
    // What a phone compares before it reads anything else (board.mobile).
    mobile_api: MOBILE_API,
    capabilities: MOBILE_CAPABILITIES,
    // This board has the add-on routes (contract board.addons): what the
    // desktop app reads to decide whether to draw its Add-ons tab, whatever
    // the version number says.
    addons: ADDONS_API,
    // Just started, its own hosts not back yet (0.17.6; createFloorRouter).
    starting: boardStarting.now(),
    // What a page waiting out an update reads to know the new build is up.
    commit: COMMIT,
    sessions: Object.keys(transports).length,
    session_stats: { ...sessionStats },
    ts: new Date().toISOString(),
  });
});

// Client -> server messages (and the initialize handshake).
app.post('/mcp', async (req, res) => {
  const sessionId = header(req, 'mcp-session-id');
  let transport = sessionId ? transports[sessionId] : undefined;

  if (transport) {
    markBusy(sessionId);
    // The end of the handshake, and the only signal a client gives that its
    // connection is actually up. Recorded rather than assumed because it is what
    // makes this session supersedable — and what protects it until then.
    if (req.body?.method === 'notifications/initialized' && sessions[sessionId]) {
      sessions[sessionId].ready = true;
    }
  } else {
    // The body decides, not the header, and that order is the fix rather than a
    // tidy-up. An `initialize` IS the request to start a new session, so a stale
    // `mcp-session-id` alongside one is a leftover, not a claim — the client is
    // already asking for exactly what it is about to be given.
    //
    // Checking the header first refused that handshake with a 404. The comment
    // that used to sit here said the spec has clients re-initialise on a 404, so
    // it self-heals; the spec does, and it did not. Claude Code carries the last
    // session id across `claude --resume`, so every conversation handed back
    // from the floor to the editor re-connected with an id whose window had just
    // closed, was refused, and started with no orchestratinator tools at all —
    // the agent silently absent from the board it had just been working on.
    //
    // A non-initialize request with an unknown id is still a 404: that one has
    // no handshake in it, and 404 is what tells the client to send one.
    if (!isInitializeRequest(req.body)) {
      if (sessionId) {
        refused(req, sessionId, 'unknown session, and no initialize to start a new one');
        return res.status(404).json({
          jsonrpc: '2.0',
          id: null,
          error: { code: -32001, message: 'Session not found' },
        });
      }
      refused(req, sessionId, 'no session and no initialize');
      return res.status(400).json({
        jsonrpc: '2.0',
        id: null,
        error: { code: -32000, message: 'No valid session. Send an initialize request first.' },
      });
    }

    // Bind this connection's channel/agent from headers set in the client's
    // .mcp.json. Tools inherit these unless a call overrides them. Read by
    // nameOf, as the relay's scope reads them: Node strips only ASCII space
    // and tab from a header, so a name padded with any other whitespace
    // (NBSP) was checked and recorded trimmed and bound raw, a desk the
    // board had not recorded (QA, PR #67 N3).
    const context = {
      channel: nameOf(header(req, 'x-channel')) || nameOf(header(req, 'x-orchestratinator-channel')) || undefined,
      agent: nameOf(header(req, 'x-agent')) || nameOf(header(req, 'x-orchestratinator-agent')) || undefined,
      // A guest's tool calls may not name another channel or agent
      // (resolve() in src/tools.js). The relay verifies who a request is
      // from ahead of every route, so this is the signed role.
      guest: req.relay?.role === 'guest',
      // An old id named in a tool's arguments, after a rename (0.18.4).
      resolveAlias: store.resolveAlias,
      floorInCase: store.floorInCase,
    };

    transport = new StreamableHTTPServerTransport({
      // No keep-alive frames on a held stream (the SDK's default since 1.30
      // is one every 15 s): a guest's stream is relayed by the service, and
      // what an idle agent sends stays what it was, nothing (0.19.11).
      keepAliveMs: 0,
      sessionIdGenerator: () => randomUUID(),
      onsessioninitialized: (sid) => {
        transports[sid] = transport;
        const now = new Date().toISOString();
        sessions[sid] = {
          id: sid,
          channel: context.channel ?? null,
          agent: context.agent ?? null,
          // The connection's own names, which a rename moves (renamedHook).
          ctx: context,
          // Through the app's hop and the service's relay, which hold no
          // GET stream open (sweepIdleSessions).
          relayed: !!req.relay,
          connected_at: now,
          last_seen: now,
          inflight: 1,       // this initialize request; markIdle clears it
          streaming: false,  // true while an SSE GET stream is open
          // Set by the `notifications/initialized` that closes the handshake.
          // Until then this session is not a candidate for supersede: see there.
          ready: false,
        };
        sessionStats.opened++;
        supersede(sid, context.channel, context.agent);
        // Record presence immediately so a freshly connected window appears on
        // the dashboard before it calls its first tool.
        if (context.channel && context.agent) {
          try {
            store.touchAgent(context.channel, context.agent, 'connect');
            // A session connecting under an archived floor's name brings the
            // floor back (issue #21, Decided 6) — "for any reason", in costmo's
            // words, so a reconnect counts too. The audit row names the agent.
            store.wakeChannel(context.channel, `${context.agent} connected`, context.agent);
          } catch { /* best-effort */ }
        }
      },
    });
    transport.onclose = () => {
      if (transport.sessionId) {
        delete transports[transport.sessionId];
        delete sessions[transport.sessionId];
      }
    };

    const server = new McpServer({ name: NAME, version: VERSION });
    registerTools(server, { store, context, files });
    await server.connect(transport);
  }

  try {
    await transport.handleRequest(req, res, req.body);
  } finally {
    // `transport.sessionId` is only assigned once handleRequest has run the
    // initialize handshake, so this covers new and existing sessions alike.
    markIdle(transport.sessionId);
  }
});

// Server -> client stream (GET) and session teardown (DELETE).
async function handleSessionRequest(req, res) {
  const sessionId = header(req, 'mcp-session-id');
  const transport = sessionId ? transports[sessionId] : undefined;
  if (!transport) {
    refused(req, sessionId, sessionId ? 'unknown session' : 'no session id');
    return res
      .status(sessionId ? 404 : 400)
      .json({ jsonrpc: '2.0', id: null, error: { code: -32001, message: 'Session not found' } });
  }
  const s = sessions[sessionId];
  if (s) {
    s.last_seen = new Date().toISOString();
    // A held-open notification stream is the one real liveness signal we get;
    // don't let the idle sweeper cut it.
    if (req.method === 'GET') {
      s.streaming = true;
      res.on('close', () => { s.streaming = false; s.last_seen = new Date().toISOString(); });
    }
  }
  await transport.handleRequest(req, res);
}
app.get('/mcp', handleSessionRequest);
app.delete('/mcp', handleSessionRequest);

// Checking GitHub for a newer build, and the update the host carries out.
const updates = createUpdates({ store, sessions, version: VERSION, commit: COMMIT, hostStaleSeconds: HOST_STALE_SECONDS });
// Attachments waiting for a host (issue #31; src/uploads.js). Beside the
// database by default, so in the container they are on the /data volume and
// a rebuild does not lose a file attached a moment before it.
// ORCH_UPLOAD_MAX_BYTES is the suites' seam, so a cap can be met without
// sending 100 MB; nothing in a deployment sets it.
const uploads = createUploads({
  dir: process.env.ORCH_UPLOAD_DIR ?? join(dirname(DB_PATH), 'uploads'),
  ...(Number(process.env.ORCH_UPLOAD_MAX_BYTES) > 0 ? { maxBytes: Number(process.env.ORCH_UPLOAD_MAX_BYTES) } : {}),
});
uploads.sweep();
setInterval(() => {
  try { uploads.sweep(); } catch (err) { console.warn(`[orchestratinator] upload sweep failed: ${err.message}`); }
}, 5 * 60_000).unref();
updates.startTimer();

// Dashboard at `/` (+ its /api/* endpoints). Mounted last so it can never shadow
// an MCP route. There is no guard in front of it: the board is open to anything
// that can reach this port, which is the whole model on a single machine behind a
// firewall. The operator endpoints under /api/admin still refuse a cross-origin
// request, so a page you happen to visit can't drive the board on your behalf.
app.use(createWebRouter({
  store,
  sessions,
  updates,
  uploads,
  files,
  sessionStats,
  auth,
  closeSessionsFor,
  meta: {
    name: NAME,
    version: VERSION,
    protocol: PROTOCOL,
    commit: COMMIT,
    port: PORT,
    dbPath: DB_PATH,
    claimTtlMinutes: Number(process.env.CLAIM_TTL_MINUTES ?? 15),
    sessionTtlMinutes: SESSION_TTL_MINUTES,
    startedAt: STARTED_AT,
  },
}));

// The whole request's wait, body included (UPLOAD_REQUEST_MS in
// src/uploads.js). ORCH_REQUEST_MS is the suites' seam, so a slow body can
// be cut off in seconds; Node looks at most every 30 s, and less often than
// the wait itself would let a short one run past it.
const REQUEST_MS = Number(process.env.ORCH_REQUEST_MS) > 0 ? Number(process.env.ORCH_REQUEST_MS) : UPLOAD_REQUEST_MS;
createServer({ requestTimeout: REQUEST_MS, connectionsCheckingInterval: Math.min(30_000, REQUEST_MS) }, app).listen(PORT, HOST, () => {
  console.log(`[orchestratinator] MCP       http://localhost:${PORT}/mcp`);
  console.log(`[orchestratinator] dashboard http://localhost:${PORT}/   (db: ${DB_PATH})`);
  console.log(`[orchestratinator] ${auth.describeStartup()}`);
  console.log(`[orchestratinator] ${relay.describe()}`);
});
