import { createHmac, timingSafeEqual } from 'node:crypto';
import { AsyncLocalStorage } from 'node:async_hooks';

/**
 * A request relayed from somewhere else: the board's half of contract
 * `board.relay` (the service round, 2026-11-24; docs/service/board-relay.md).
 *
 * The board trusts its own machine. The page is open behind a CSRF lock, and
 * x-channel/x-agent are whatever a client says (src/auth.js). The desktop
 * app's relay hop reaches the board on loopback, so a request that came
 * through the service from a phone or a browser elsewhere would otherwise
 * read as the person at the keyboard. So the hop signs, on every relayed
 * request, who it is from (the service's operator for the Key that opened the
 * tunnel), and the board checks it here, ahead of every route.
 *
 * The rules, each the opposite of a way it could fail open:
 * - No secret (every Docker board): a request carrying either header is
 *   refused, never served as local. A forged header must not be quietly
 *   ignored, because ignored is "served as the keyboard".
 * - A secret that is set but short fails the start, as a typo'd auth mode
 *   does: a door that looks locked and is not is the failure to avoid.
 * - The HMAC key is the secret string's UTF-8 bytes as given, never decoded
 *   (desktop-dev, msg 4397): both sides sign the same bytes.
 * - The signature is compared in constant time, on the exact header string.
 * - A request with neither header is exactly as it was before this existed.
 *   On the app's board the hop is the only thing that adds one, and it
 *   strips any that came from outside.
 */
export const RELAY_HEADER = 'x-orch-relay';
export const RELAY_SIG_HEADER = 'x-orch-relay-sig';
/** At least 32 random bytes, which as hex is 64 characters and as base64url 43. */
const SECRET_MIN = 43;
const IAT_WINDOW_MS = 300_000;
const ROLES = new Set(['owner', 'guest']);
const BUILDINGS_MAX = 200;

/**
 * Actions that put something on the board machine's own screen: a terminal,
 * the editor, the native folder dialog, a browser for Claude's sign-in. A
 * remote operator is not in front of that screen, and the desk's Claude Code
 * would be ended to open it there. The page draws its own folder list where
 * the dialog is refused, so Take a desk still works remotely.
 */
export const LOCAL_ONLY = new Map([
  ['POST /api/floor/attach', 'Open in Claude opens a terminal on the computer the board runs on, and you are not at it. Keep working here, or open it when you are back at that computer.'],
  ['POST /api/floor/claude', 'Open in Claude opens a terminal on the computer the board runs on, and you are not at it. Keep working here, or open it when you are back at that computer.'],
  ['POST /api/floor/handback', 'Open in VS Code opens the editor on the computer the board runs on, and you are not at it. Keep working here, or open it when you are back at that computer.'],
  ['POST /api/floor/pick', 'The folder dialog opens on the computer the board runs on. Choose the folder from the list instead.'],
  ['POST /api/floor/signin', 'Sign in to Claude opens a browser on the computer the board runs on. Sign in there when you are back at it.'],
]);

/**
 * Of those, the ones a guest may still ask for on its own computer (0.19.7,
 * item 5). A guest's desk is hosted on the guest's own computer (its host is
 * the guest's, `<op>~…`), so the editor, the terminal, the sign-in's browser
 * and the folder dialog open on the screen the guest is at, and the
 * refusal's "you are not at it" was false (desktop-dev measured Open in
 * refused on 0.19.4 and 0.19.6). Whose computer it is is known once the body
 * is read, so the middleware lets these through for a guest and createScope
 * decides: by the desk's host for the four that name a desk, by `host_id`
 * for the folder dialog. The owner's computer stays refused there in the
 * same words, for a guest and for the owner relayed (a phone) alike.
 */
const GUEST_OWN_LOCAL = new Set(['POST /api/floor/attach', 'POST /api/floor/claude', 'POST /api/floor/handback', 'POST /api/floor/signin', 'POST /api/floor/pick']);

const als = new AsyncLocalStorage();
/** Who the request being handled was relayed from, or null for this machine. */
export const relayedBy = () => als.getStore() ?? null;

/**
 * A channel, an agent or a host id, read the way the routes read it: floor.js's
 * str() (a non-empty string, trimmed, else null). Every check here compares
 * the value the route will file, never the raw one (QA, PR #67 N2: an agent
 * " odev" was checked as a name nobody holds and filed, trimmed, on odev).
 * It must stay str()'s exact copy; test:service holds the two to one set of
 * cases.
 */
export const nameOf = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null);

const header = (req, name) => {
  const v = req.headers[name];
  return Array.isArray(v) ? v[0] : v;
};

const fromB64url = (s) => {
  if (!/^[A-Za-z0-9_-]+$/.test(s)) return null;
  try { return Buffer.from(s, 'base64url').toString('utf8'); } catch { return null; }
};

const str = (v, max) => (typeof v === 'string' && v.length > 0 && v.length <= max ? v : null);

/** An origin exactly as a browser sends it: scheme://host[:port], no path, no slash. */
function originOf(v) {
  if (typeof v !== 'string') return null;
  try {
    const u = new URL(v);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    return u.origin === v ? v : null;
  } catch { return null; }
}

/**
 * What a relayed request's headers say, checked. Pure, so the suite can run
 * every refusal without a server. Returns { payload } or { status, code, error }.
 */
export function checkRelay({ headers, secret, now = Date.now() }) {
  const raw = headers[RELAY_HEADER];
  const sig = headers[RELAY_SIG_HEADER];
  if (raw == null && sig == null) return { payload: null };
  const refuse = (code, error, status = 403) => ({ status, code, error });
  if (!secret) return refuse('relay_not_configured', 'This board takes no relayed requests: it was started without a relay secret.');
  if (typeof raw !== 'string' || typeof sig !== 'string') return refuse('relay_bad_signature', 'A relayed request needs both X-Orch-Relay and X-Orch-Relay-Sig.');
  const want = createHmac('sha256', secret).update(raw, 'utf8').digest();
  const got = /^[0-9a-f]{64}$/.test(sig) ? Buffer.from(sig, 'hex') : null;
  if (!got || !timingSafeEqual(want, got)) return refuse('relay_bad_signature', 'The relayed request\'s signature does not verify.');
  let p;
  try { p = JSON.parse(fromB64url(raw) ?? ''); } catch { p = null; }
  if (!p || typeof p !== 'object' || Array.isArray(p)) return refuse('relay_bad_signature', 'The relayed request\'s identity does not parse.');
  if (p.v !== 1) return refuse('relay_bad_signature', `The relayed request's identity is version ${JSON.stringify(p.v)}, and this board reads version 1.`);
  const op = str(p.op, 64);
  const name = str(p.name, 80);
  const origin = originOf(p.origin);
  if (!op || !name || !origin || typeof p.iat !== 'number' || typeof p.role !== 'string') {
    return refuse('relay_bad_signature', 'The relayed request\'s identity is missing a field (op, name, role, origin, iat).');
  }
  if (!ROLES.has(p.role)) return refuse('relay_role', `This board serves the relayed roles "owner" and "guest", not "${p.role.slice(0, 20)}".`);
  // A guest carries the building ids its Key Card opens (board.relay v4). An
  // id the board doesn't have opens nothing; a guest with none is malformed.
  let buildings = null;
  if (p.role === 'guest') {
    if (!Array.isArray(p.buildings) || p.buildings.length > BUILDINGS_MAX || !p.buildings.every((b) => str(b, 64))) {
      return refuse('relay_bad_signature', 'A guest\'s relayed identity is missing the buildings its card opens.');
    }
    buildings = [...new Set(p.buildings)];
  }
  if (Math.abs(now - p.iat) > IAT_WINDOW_MS) return refuse('relay_stale', 'The relayed request was signed more than five minutes from this board\'s clock.');
  const reqOrigin = headers.origin;
  if (reqOrigin != null && reqOrigin !== origin) return refuse('relay_cross_origin', 'This request came from another site than the one the board was opened on.');
  return { payload: { op, name, role: p.role, origin, iat: p.iat, ...(buildings ? { buildings } : {}) } };
}

/**
 * The desk actions only a desk's own operator takes (board.relay v4, "desk
 * ownership"): its prompts, its stop sign, opening, reopening, moving,
 * leaving or seating it, handing it to an editor or a terminal, its sign-in.
 * Everyone in the building may message, nudge and meet it.
 *
 * And its face and whether it is drawn (0.17.3; costmo: "We need to disallow
 * remote users from editing an owner's avatar (and the other way) … There
 * may be other tools in the same dropdown that leads to editing Avatar that
 * should be blocked for users on a different system than where the agent
 * lives"). The nameplate card's Edit avatar was the profile route, open to
 * anyone in the building, and Hide desk put another operator's agent out of
 * sight on every screen looking at the floor, its own operator's included.
 * Show is left open: a desk hidden before this rule must still come back.
 * `persona` is the older door onto the same name, the one Rename used before
 * the profile route took the avatar too (QA's 0.17.3 reader, F1: a guest
 * renamed the owner's agent through it while `profile` refused).
 * Autopilot is refused per agent in its own route (`desk_not_yours`).
 */
export const OWN_ROUTES = new Set([
  // Not /api/floor/answer (0.17.5; costmo, 2026-12-03: "AskUserQuestion
  // prompts should be able to be answered anywhere there is an operator").
  // A question is a person's words to the agent, as a message is, and
  // anyone on the floor may send one. A permission lets the agent act on
  // its operator's computer, so it stays here, and the board tells each
  // viewer which prompts are theirs to answer (`answerable`, src/floor.js).
  'POST /api/floor/permission', 'POST /api/floor/interrupt',
  'POST /api/floor/open', 'POST /api/floor/reopen', 'POST /api/floor/desk/move', 'POST /api/floor/desk/leave',
  'POST /api/floor/desk/twin', 'POST /api/floor/handback', 'POST /api/floor/attach', 'POST /api/floor/claude',
  'POST /api/floor/sessions', 'POST /api/floor/signin', 'POST /api/floor/rescan', 'POST /api/floor/read',
  'POST /api/floor/profile', 'POST /api/floor/persona', 'POST /api/admin/desk/hide',
]);

/** The routes that change an agent's face or name, which are its name's on every floor. */
const PROFILE_ROUTES = new Set(['POST /api/floor/profile', 'POST /api/floor/persona']);

/** Whose work a request asks for (board.relay v5): a guest's own op, or null for the owner's. */
export const requesterOp = (req) => (req?.relay?.role === 'guest' ? req.relay.op : null);
/** What a guest never reaches: the board's own administration and history across the owner's hosts. */
// And add-ons (0.20, contract board.addons): an add-on is a program on the
// owner's computer, with the owner's keys in its settings. Read from the
// service's code for the round (docs/retired/private/0.20.md, M5): a new route
// family is passed to a guest's window and a guest's phone by default, so
// this line is the whole of "owner only" for them. The last is the two
// doors a host comes to, for a sensitive value and for an add-on's files; a
// guest's host is given neither.
const GUEST_DENY = [/^\/api\/admin(\/|$)/, /^\/api\/floor\/history(\/|$)/, /^\/api\/addons(\/|$)/, /^\/api\/host\/addon-(secret|files)(\/|$)/];
/** Routes that act on a host by its id: a guest's must be its own (`<op>~…`). */
const HOST_ID_ROUTES = /^\/api\/(host\/|floor\/(browse|pick|desk)$)/;
/**
 * What a guest reads about a host by its id: its own host's only. A take
 * holds the folder's path, what the host made and its refusal in its own
 * words, and since a guest's seat is filed as one (0.19.10 K2) another guest
 * in the building read them (QA's I1). Not in HOST_ID_ROUTES: that also
 * refuses the owner work on a guest's host, and the owner reads every take.
 */
const GUEST_HOST_ID_READS = /^\/api\/floor\/take$/;
/** A model or effort change is the desk's own operator's, like its other settings. */
const SETTING_COMMAND = /^\s*\/(model|effort)\b/i;

/** The channels a request names: body, query, a move's target, a stream's desks, a room's agents. */
function channelsNamed(req) {
  const out = [];
  const add = (c) => { const n = nameOf(c); if (n) out.push(n); };
  add(req.body?.channel); add(req.body?.to); add(req.query?.channel);
  if (typeof req.query?.desks === 'string') {
    try { for (const p of JSON.parse(req.query.desks)) if (Array.isArray(p)) add(p[0]); } catch { /* the route refuses it */ }
  }
  for (const a of Array.isArray(req.body?.agents) ? req.body.agents : []) add(a?.channel ?? (Array.isArray(a) ? a[0] : null));
  if (/^\/(mcp|api\/ingest)(\/|$)/.test(req.path)) add(header(req, 'x-channel') || header(req, 'x-orchestratinator-channel') || req.body?.channel);
  return out;
}

/**
 * Who may do what, once the body is parsed (board.relay v4). Runs for every
 * request, the keyboard's too: the owner at the keyboard cannot answer a
 * guest's agent's prompt either.
 */
export function createScope({ store }) {
  const requester = (req) => (req.relay?.role === 'guest' ? { op: req.relay.op, name: req.relay.name } : { op: null, name: req.relay?.name ?? null });
  const inBuildings = (req, channel) => req.relay.buildings.includes(store.floorBuildings([channel]).get(channel));
  return function scope(req, res, next) {
    const what = `${req.method} ${req.path}`;
    const me = requester(req);
    const guest = req.relay?.role === 'guest';
    // On /mcp a refusal is 503, never 401 or 403 (desktop-dev's M3 walk,
    // measured on Claude Code 2.1.331): Claude Code remembers a 401/403 on
    // an MCP server as "needs authentication" under the server's NAME, and
    // every desk's binding is called orchestratinator, so one refused desk
    // left every desk on that computer unable to reach its board, its own
    // included. A 503 is read as "failed" and not remembered. The body says
    // why, as for any other route.
    const onMcp = /^\/mcp(\/|$)/.test(req.path);
    const refuse = (status, code, error) => res.status(onMcp && (status === 401 || status === 403) ? 503 : status).json({ error, code });
    if (guest) {
      if (GUEST_DENY.some((rx) => rx.test(req.path))) return refuse(403, 'relay_guest_scope', `A guest of this board does not reach ${req.path}: it is the board owner's.`);
      if (HOST_ID_ROUTES.test(req.path) || GUEST_HOST_ID_READS.test(req.path)) {
        // Both places a host id is named, each checked: a route reads one of
        // them (GET /api/floor/take and /browse the query only), and a body
        // checked first let a GET with the query naming another's host and a
        // body naming its own through (QA's F1 on I1, measured).
        const hids = [nameOf(req.body?.host_id), nameOf(req.query?.host_id)].filter((h) => h != null);
        const hid = hids.find((h) => !String(h).startsWith(`${me.op}~`));
        if (hid != null) return refuse(403, 'relay_host_id', `A guest acts only on its own host (an id starting "${me.op}~"), not "${String(hid).slice(0, 40)}".`);
        if (!hids.length && /^\/api\/host\//.test(req.path)) return refuse(403, 'relay_host_id', 'A guest\'s host names itself on every call.');
      }
      for (const c of channelsNamed(req)) {
        // Not named: an old id is read as the new one before this (server.js),
        // so the name here told a guest what a floor it cannot see is called now.
        if (!inBuildings(req, c)) return refuse(403, 'relay_guest_scope', 'That floor is not in a building this guest\'s card opens.');
      }
    }
    // Work for a host is its own operator's to ask for (board.relay v5,
    // desktop-dev's 4431): nobody else takes a desk on it, browses or picks
    // its folders. Its own /api/host/* calls are the host itself.
    // Both places a host id is named, each checked, as the guest's wall
    // above (QA's F1 on I1): a GET reads the query, and a body naming the
    // asker's own host let it through.
    if (HOST_ID_ROUTES.test(req.path) && !/^\/api\/host\//.test(req.path)) {
      for (const hid of [nameOf(req.body?.host_id), nameOf(req.query?.host_id)].filter((h) => h != null)) {
        const owner = store.hostOperator(String(hid));
        if ((owner.op ?? null) !== me.op) return refuse(403, 'host_not_yours', `That host is ${owner.op ? (owner.name ?? 'a guest') + '\'s' : (store.ownerName?.() ?? 'the board owner') + '\'s'}: only its own operator gives it work.`);
      }
    }
    // A desk's own operator's actions, and an agent's or hook's identity.
    const desk = (channel, agent) => { const c = nameOf(channel); const a = nameOf(agent); return c && a ? store.deskOperator(c, a) : null; };
    // What opens on a screen, from a guest (GUEST_OWN_LOCAL): on its own
    // computer it opens where the guest is. Anything else is refused as the
    // middleware refuses it for everyone else.
    if (req.localOnly) {
      const c = nameOf(req.body?.channel); const a = nameOf(req.body?.agent);
      const hid = what === 'POST /api/floor/pick' ? nameOf(req.body?.host_id) : (c && a ? store.hostedDesk?.(c, a)?.host_id ?? null : null);
      const hostOp = hid ? store.hostOperator(String(hid)).op ?? null : null;
      if (!(guest && me.op && hostOp === me.op)) {
        console.warn(`[orchestratinator] refused ${req.relay.role} ${what} relay_local_only`);
        return res.status(409).json({ error: req.localOnly, code: 'relay_local_only' });
      }
    }
    const notYours = (who) => refuse(403, 'desk_not_yours', `That desk is ${who.name ? `${who.name}'s` : (who.op ? 'a guest\'s' : 'the board owner\'s')}: only its own operator can do that.`);
    if (OWN_ROUTES.has(what) || (what === 'POST /api/floor/chat' && SETTING_COMMAND.test(String(req.body?.text ?? '')))) {
      const who = desk(req.body?.channel, req.body?.agent);
      if (who && who.op !== me.op && (who.op || me.op)) return notYours(who.op ? who : { op: null, name: store.ownerName?.() ?? null });
    }
    // An agent's face and name are its name's on every floor (profileHolders
    // in src/db.js), so they are changed only by the operator who holds that
    // name everywhere it is. A guest needs a desk of its own by that name: a
    // name it holds nowhere is nobody's it can speak for, an agent the owner
    // runs from his own .mcp.json included (0.17.4, QA's carry-over).
    if (PROFILE_ROUTES.has(what)) {
      const a = nameOf(req.body?.agent);
      if (a) {
        const holders = store.profileHolders?.(a) ?? [];
        const other = holders.find((h) => (h.op ?? null) !== (me.op ?? null));
        if (other) return notYours(other.op ? other : { op: null, name: store.ownerName?.() ?? null });
        if (guest && !holders.length) return notYours({ op: null, name: store.ownerName?.() ?? null });
      }
    }
    if (req.relay && /^\/(mcp|api\/ingest)(\/|$)/.test(req.path)) {
      // `||`, as server.js and auth.js read them: an empty header is absent,
      // so the other name is the one the connection is bound by, and the one
      // checked here (QA, PR #67 finding 3: an empty x-agent let
      // x-orchestratinator-agent through unchecked).
      const ch = nameOf(header(req, 'x-channel')) || nameOf(header(req, 'x-orchestratinator-channel')) || nameOf(req.body?.channel);
      const ag = nameOf(header(req, 'x-agent')) || nameOf(header(req, 'x-orchestratinator-agent')) || nameOf(req.body?.agent);
      // A hook event is filed for the desk its body names (ingestHookEvent),
      // and the check here is of the connection's. For a guest the two must
      // be one desk, as a tool call's arguments must (resolve() in
      // src/tools.js): QA, PR #67 N1, a guest's own headers with a body
      // naming the owner's desk put a PermissionRequest on it.
      if (guest && /^\/api\/ingest(\/|$)/.test(req.path)) {
        for (const [k, v] of [['channel', ch], ['agent', ag]]) {
          const b = req.body?.[k];
          if (b != null && nameOf(b) !== v) return refuse(403, 'relay_guest_scope', `A guest's hook speaks only for the desk its connection names (${k} "${String(v ?? '')}"), not "${String(b).slice(0, 64)}".`);
        }
      }
      const who = desk(ch, ag);
      if (who && who.op !== me.op) return notYours(who.op ? who : { op: null, name: store.ownerName?.() ?? null });
      // A name with no operator and no host may still be the owner's: an
      // agent the owner runs from a .mcp.json of his own connects over MCP
      // with no host, and leaves an agents row and nothing else. A guest
      // taking that name would read its mail (QA, PR #66 L2: a DM to `dev`
      // reached the guest). So a name the board knows as an agent on the
      // floor is the owner's.
      if (!who && guest && ch && ag && store.agentOnFloor?.(ch, ag)) return notYours({ op: null, name: store.ownerName?.() ?? null });
      // A guest's agent arriving as a name nobody holds is that guest's from
      // now on (board.relay v6), so a revoke can find it later.
      if (!who && guest && ch && ag) store.setDeskOperator?.(ch, ag, me.op, me.name);
    }
    return next();
  };
}

export function createRelay({ env = process.env } = {}) {
  const secret = String(env.ORCH_RELAY_SECRET ?? '').trim();
  if (secret && secret.length < SECRET_MIN) {
    throw new Error(`ORCH_RELAY_SECRET is set but ${secret.length} characters long; it must be at least ${SECRET_MIN} (32 random bytes as hex or base64url).`);
  }

  /** Ahead of every route: verify, refuse, or let the request through as it was. */
  function middleware(req, res, next) {
    const headers = {
      [RELAY_HEADER]: header(req, RELAY_HEADER),
      [RELAY_SIG_HEADER]: header(req, RELAY_SIG_HEADER),
      origin: header(req, 'origin'),
    };
    const r = checkRelay({ headers, secret });
    // On /mcp a 401 or 403 is a 503, as in scope() below and mcpGuard
    // (src/auth.js): Claude Code remembers a 401/403 as "needs
    // authentication" for every board named orchestratinator on that
    // computer, so a hop whose secret drifted would strand every relayed
    // desk. The body still says why (QA, PR #66 L3).
    if (r.error) {
      console.warn(`[orchestratinator] refused relay ${req.method} ${req.path} ${r.code}`);
      return res.status(/^\/mcp(\/|$)/.test(req.path) && (r.status === 401 || r.status === 403) ? 503 : r.status).json({ error: r.error, code: r.code });
    }
    if (!r.payload) return next();
    req.relay = r.payload;
    const refusal = LOCAL_ONLY.get(`${req.method} ${req.path}`);
    if (refusal && r.payload.role === 'guest' && GUEST_OWN_LOCAL.has(`${req.method} ${req.path}`)) req.localOnly = refusal;
    else if (refusal) { console.warn(`[orchestratinator] refused ${r.payload.role} ${req.method} ${req.path} relay_local_only`); return res.status(409).json({ error: refusal, code: 'relay_local_only' }); }
    return als.run(r.payload, next);
  }

  return {
    middleware,
    // Presence and length only, never the value (board.relay, "secret").
    describe: () => (secret ? `relay     ON (secret set, ${secret.length} chars)` : 'relay     OFF (no ORCH_RELAY_SECRET — relayed requests are refused)'),
  };
}
