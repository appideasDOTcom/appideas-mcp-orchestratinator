import { randomBytes, createHash } from 'node:crypto';
import { hostname } from 'node:os';
import { requesterOp } from './relay.js';
import express from 'express';
import { CAST, HOST_STALE_SECONDS } from './db.js';
import { SERVER_CHANNEL } from './auth.js';
import { agentBoard, agentLoadIndex, channelCounts, mcpSessionCounts, ZERO_COUNTS } from './agent-state.js';
import { PALETTE, DEFAULT_HAIR, DEFAULT_SKIN, faceFor, shirtForSeat } from './palette.js';
import { CHANGES_ON, makeChanges } from './changes.js';
import { createAddons } from './addons.js';
import { builtinTemplates, floorFor as newFloorName, HAS_TEXT, idFrom as idFromName, teamBriefs, teamPlan, uniqueId } from './team.js';

/**
 * The floor: what each agent's own Claude Code session is doing — and, for
 * desks a host has claimed, the session itself.
 *
 * The board (see web.js) answers "what have these agents agreed between
 * themselves". It deliberately cannot answer "who is stuck right now", because
 * an MCP server never sees inside an agent's turn — that limit is real and is
 * documented at length in the README. This module closes the gap from two
 * directions:
 *
 *   1. Reporting. A workstation plugin (plugin/) posts hook events here as each
 *      Claude Code session runs, so a window you are not looking at still has
 *      a desk that says what it is doing and whether it needs a human.
 *
 *   2. Hosting. A workstation service (host/) runs each desk's Claude Code in a
 *      tmux pane and connects it to the floor. Those desks are a real chat:
 *      what you type is a user turn in that window, the reply comes back, and a
 *      permission prompt becomes Approve / Deny here. The human is still the one
 *      deciding — from one screen instead of one per agent. Nothing is owned:
 *      you can be attached to the same pane, typing into it, at the same time.
 *
 * Two things follow from the first and shape everything below:
 *
 *   - Reported data arrives by push, not poll. A window that goes quiet stops
 *     posting, which is information, but a window that is *switched off* also
 *     stops posting and looks identical. So nothing here infers "waiting" from
 *     silence. Waiting is only ever what Claude Code explicitly said it was
 *     waiting for, and it is cleared by the next thing that happens.
 *
 *   - It is conversation content. Full prompts and full replies, on a server
 *     whose dashboard has no sign-in. That is a deliberate choice for one
 *     trusted network (see the README's note on the port), but it is a bigger
 *     claim than the board ever made, and it is why `turns` is excluded from
 *     backups and why the ingest and host doors need the same secret as /mcp.
 *
 * And one thing follows from the second: the host is on a workstation, the
 * server is wherever it is, and only the workstation can reach out. So the host
 * talks to this server the same way the plugin does — outbound only — and the
 * server never holds an open port toward anybody's machine. Work for a host
 * waits in a table until the host asks for it.
 */

/** Per-turn cap. Full text was the point, but one pasted logfile shouldn't
 *  become a row every viewer downloads every two seconds for the rest of time. */
const TEXT_MAX = 20_000;

/** How many turns the chat panel asks for at once. */
const TURNS_DEFAULT = 80;
const TURNS_MAX = 500;

/**
 * How long a silent session keeps its seat before the desk shows as away.
 *
 * The floor has no connection to observe — its only signal is hook events — so
 * "live" is a claim about recency, exactly like the board's presence dot: green
 * means "we heard from this window recently", nothing more. A crashed window
 * never sends SessionEnd, and without this its desk would sit there green for
 * days, which is the floor equivalent of the stale `waiting` chip the status
 * TTL exists to prevent. Generous by default because the counter-error is real
 * too: a window that is open while its human reads or thinks for a while emits
 * nothing, and flapping to "away" over lunch would teach people the floor
 * cannot be trusted in the other direction.
 */
const SESSION_STALE_MINUTES = Math.max(1, Number(process.env.FLOOR_SESSION_TTL_MINUTES ?? 60));

export { HOST_STALE_SECONDS };

/**
 * How an avatar is drawn. The whole difference is hair, because a head, a pair
 * of shoulders and a chair back is all the character these figures have — there
 * is nowhere else to put a distinction without inventing detail the flat style
 * does not carry.
 *
 * `neutral` is first because it is the default and it draws no hair at all,
 * which is exactly what every desk looked like before this existed.
 */
export const GENDERS = ['neutral', 'male', 'female'];

/** Longest a host's work request is held open before answering "nothing yet". */
const WORK_WAIT_MAX_MS = 25_000;

/** Longest message accepted from the composer. */
const CHAT_MAX = 20_000;

/**
 * How long a "queued" note may stand before it is assumed to have been missed.
 *
 * A backstop, not the mechanism: what retires a note is its message becoming a
 * turn. This is only for the note whose turn never arrives at all — the host
 * was restarted while a message sat in the queue, the window was closed on top
 * of it. Long, because a message queued behind a genuinely long turn is a real
 * thing to be waiting on and the honest thing to say about it is "queued".
 */
const DELIVERY_STALE_MS = 10 * 60_000;
/** How many notes stand behind a desk's newest one (live.deliveryEarlier): the oldest go first. */
const DELIVERY_EARLIER_MAX = 20;

/**
 * The notification types that mean a human is the blocker.
 *
 * Everything else Claude Code notifies about — auth success, an elicitation
 * dialog closing — is news, not a queue item, and putting it in the operator's
 * list would train them to ignore the list.
 */
/**
 * Notifications that mean a human is the blocker.
 *
 * `idle_prompt` used to be in here and is not a blocker: Claude Code fires it
 * after sixty seconds of an idle composer, which is the resting state of every
 * agent that has finished and is waiting to be told what is next. Treated as a
 * prompt it lit the desk, raised the alert above the compose box, and offered
 * nothing to press — a question mark over a desk that had simply gone quiet
 * while somebody read it. There is nothing to answer and nowhere to go; the
 * composer immediately below the alert is the answer, and the desk's own idle
 * state and speech bubble already say the agent is waiting.
 *
 * The usage notice — "You've used 87% of your Fable limit · resets 3am" — is
 * not a Notification at all. It is Claude Code's own notice bar above the
 * composer (2.1.258 draws it from 70% utilization, and nothing switches it
 * off), it fires no hook, and a message pasted while it showed became a turn
 * in 0.43s with the host's parsers reading the pane as an idle composer at
 * both 200 and 80 columns (measured 2026-09-03). Nothing to do here. What is
 * open is 100%: `quota_auto_resume_fired` / `quota_auto_resume_stalled` are
 * hook notification types, the window waits for the reset on its own
 * (`autoContinueAtUsageLimit` is on unless a settings file turns it off), and
 * a desk in that wait currently looks merely idle on the floor. Not measured,
 * because measuring it means spending the limit.
 */
const AWAITING_NOTIFICATIONS = new Set(['permission_prompt']);

/**
 * How long after a decision a permission notification is treated as its echo
 * rather than as a new question.
 *
 * The gap between Claude Code's two announcements of one prompt was measured at
 * six seconds. This is generous against that and short enough that a genuinely
 * new prompt, which announces itself with a PermissionRequest of its own, is
 * never mistaken for an echo — only the notification-only path is affected.
 */
const ANSWER_ECHO_MS = 15_000;
/** How long a desk says who answered its last prompt (`answered` on /api/floor). */
const ANSWERED_SHOWN_MS = 60_000;
/**
 * How long after a prompt was answered or worked past a heartbeat's
 * "still asking" is not believed. The host reads the pane and then
 * registers, so its reading can be older than the answer that closed the
 * prompt; a heartbeat a minute later says it again if the window really
 * still asks.
 */
const RESAY_QUIET_MS = 10_000;

/**
 * What becomes of work an earlier run of a host took and never finished
 * (takeHostWork in src/db.js has the guarantee; milestone audit 2026-11-17,
 * finding 4). Handed out again: work that only reads, which is harmless to
 * do twice (no keystroke, no window opened or closed). Everything else acts
 * on a window or a seat and may have half happened, so it is closed and said
 * on its desk as an error turn, in words that say what to do. A chat's turn
 * quotes the message, and an error turn is what hands a pending message's
 * words back to the box on the page. A lost answer to a question needs no
 * more: if the window still asks, the host's heartbeat raises it again
 * (the permission_request case). An update has its own record and timeout
 * (src/updates.js), so it is closed and nothing is said on a desk.
 */
export const REHANDED_WORK = new Set(['prompt', 'sessions', 'read', 'recent', 'search', 'browse', 'rescan']);
export function lostWorkWords(item) {
  const text = typeof item?.payload?.text === 'string' ? item.payload.text.trim() : '';
  const quoted = text.length > 200 ? `${text.slice(0, 200)}…` : text;
  switch (item?.kind) {
    // "May not have", because the board cannot know: a host says an item
    // finished as soon as it is (sayDone), but one killed between typing a
    // message and saying so has typed it (QA, the re-measure's L1).
    case 'chat':
      return quoted
        ? `may not have been sent: the host restarted while this message was in line. If it is not in the conversation, send it again — "${quoted}"`
        : 'may not have been sent: the host restarted while the message (its files only) was in line. If it is not in the conversation, send it again';
    case 'permission': case 'answer': case 'press':
      return 'your answer may not have reached the window: the host restarted while it was in line. If the window still asks, the question is on the floor again; answer it there';
    case 'interrupt':
      return 'the stop may not have reached the window: the host restarted while it was in line. If the desk is still working, press stop again';
    case 'update':
      return null;
    // An add-on's question (src/addons.js) has its own answer and its own
    // wait: the route that asked has said the host was silent by now, and a
    // new run of the host is told its add-ons again when it registers.
    // Never handed out again, because one of its ops calls a tool at
    // somebody else's service, which is not harmless to do twice.
    case 'addon':
      return null;
    // The board asks again while the window still has no MCP session
    // (reconnectDue), so a lost one is nothing to say.
    case 'reconnect':
      return null;
    // A sign-in waits on a person in a browser; a host that restarted under
    // it may have left the page open with nobody listening for it.
    case 'signin':
      return 'the sign-in may not have finished: the host restarted while it was open. If the desk still says Claude Code is signed out, press Sign in again';
    // A team's folders are made and its agents started one after another;
    // a host stopped part-way has done some of them.
    case 'team':
      return 'the team may not be finished: the host restarted while it was making the folders and starting the agents. An agent that is not on the floor can be added with Take a desk';
    default:
      return `"${item?.kind}" may not have happened: the host restarted before it was done. Check the desk and do it again if it is needed`;
  }
}

/**
 * Events that prove a human is no longer the blocker, because work happened.
 *
 * PreToolUse is in here and PostToolUse is not, which halves how often the hook
 * fires on the busiest path in a session. It is safe in that order because
 * PreToolUse runs *before* the permission decision: the clear lands first, then
 * PermissionRequest and the permission_prompt Notification each set it again. Two
 * independent signals re-raise a live prompt, so the one that arrives early
 * cannot hide it.
 */
const CLEARS_AWAITING = new Set(['SessionStart', 'UserPromptSubmit', 'Stop', 'PreToolUse']);

/**
 * A slash command as the composer takes one: a single line, `/name` and
 * whatever follows. The host has the same function (commandOf in
 * host/window.js); they cannot share code, so a change here is a change
 * there.
 */
export function commandOf(text) {
  const t = String(text ?? '').trim();
  if (!t || t.includes('\n')) return null;
  const m = /^\/([A-Za-z][\w:-]*)(?:\s+(.*))?$/.exec(t);
  return m ? { name: m[1].toLowerCase(), args: (m[2] ?? '').trim() } : null;
}

/**
 * The commands the floor offers in its composer, each with the receipt it
 * confirms on and the sentence it says (issue #9). A floor list, versioned
 * with the plugin — the window's own list is a table inside its binary with
 * no way to read it from outside — and anything not on it passes through as
 * typed, confirmed on the window's record of having run it.
 *
 * `/model <name>` and `/effort <level>` go to the window as typed, like the
 * rest, and so save the person's default for new sessions on that machine
 * ("saved as your default for new sessions") — costmo's ruling, 2026-11-14,
 * so the floor does what the window and the editor do. It reverses #10
 * Decided 4 (2026-11-03), under which a change from the floor was that
 * session's only and the host drove the window's picker to make it so; the
 * reasoning for the commands over the picker is beside send() in
 * host/window.js.
 *
 * A bare `/mcp` reconnects the desk's own server: the host types it as
 * `/mcp reconnect <name>`, because in the window `/mcp` alone opens a panel
 * nobody on the floor is driving (typedCommand in host/window.js).
 */
export const FLOOR_COMMANDS = [
  { name: 'clear', args: false, hint: 'start a new conversation on this desk', receipt: 'the new conversation\u2019s first record' },
  { name: 'compact', args: false, hint: 'summarise the conversation to free context', receipt: 'the window compacting' },
  { name: 'model', args: 'name', hint: 'change the model, saved as the default for new sessions', receipt: 'the window\u2019s own line' },
  { name: 'effort', args: 'level', hint: 'change the effort level, saved as the default for new sessions', receipt: 'the window\u2019s own line' },
  { name: 'btw', args: 'question', hint: 'a side question, answered on the side, without tools', receipt: 'the answer' },
  { name: 'mcp', args: false, hint: 'reconnect this desk\u2019s tools to the board', receipt: 'the window\u2019s own line' },
];
export const EFFORT_LEVELS = ['low', 'medium', 'high', 'xhigh', 'max'];

/** Which SessionStart sources are a session starting. A compaction and a
 *  /clear fire SessionStart too (source compact / clear, measured 2.1.300),
 *  and neither is a session opening — costmo, #15 Decided 2: only startup and
 *  resume wake an archived floor (#21 Decided 6). An older plugin sends no
 *  source, and is taken at its word. */
export const isSessionStart = (source) => !source || source === 'startup' || source === 'resume';

const str = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null);
/* Whitespace is not meaningful when matching a message against the turn it
   became: a composer rewraps, and a transcript records what was submitted
   rather than how it was typed. The same rule the host and the browser use, so
   all three agree about when a queued message has arrived.
   Backslashes as slashes too, as the page's does: a Windows host types an
   attachment's path as `…\<id>\<name>`, and a message of files alone held
   for its file is noted as `<id>/<name>` (0.19.5; core-windows, 13230: the
   note stood ten minutes over a file that had been delivered). */
const squash = (v) => String(v ?? '').replace(/\s+/g, ' ').replace(/\\/g, '/').trim();
const clip = (v, max = TEXT_MAX) => {
  if (v === null || v === undefined) return null;
  const s = typeof v === 'string' ? v : JSON.stringify(v);
  if (s === null || s === undefined) return null;
  return s.length > max ? `${s.slice(0, max)}\n… [truncated at ${max} characters]` : s;
};
/* SQLite's datetime to ISO. Idempotent: the floor's view of a host carries an
   already-converted timestamp, and running this over it a second time used to
   append a second Z. Date.parse said NaN to that, NaN failed every comparison
   it was put in, and a host ten minutes dead reported as live. */
const iso = (s) => (s ? `${String(s).replace(' ', 'T').replace(/Z*$/, '')}Z` : null);
/* Fails closed. An unparseable timestamp used to make this NaN, and every
   `secondsSince(...) < TTL` test it fed then answered false — so the one thing
   a bad clock value must never do, which is make something look alive, is
   exactly what it did. No timestamp and no sense are both "infinitely long
   ago". */
/** The most folders kept per host; the same cap the host applies. */
const FOLDER_CAP = 300;
/** What a host can say about its folder dialog. See Host.pick in host/index.js. */
const PICK_STATES = new Set(['open', 'chosen', 'cancelled', 'failed']);
/**
 * A host's paths are its own machine's, and the board runs on Linux in a
 * container, so it cannot ask `path` what they mean. A Windows host's paths
 * are `C:\Users\…` (pc-developer, 2026-11-20): every check here was
 * `startsWith('/')`, and the board dropped every Windows root and folder, so
 * Take a desk on such a host offered nothing. So a path is absolute when it
 * starts with `/` or a drive (`C:\` or `C:/`), and one is under another by a
 * key that, for a drive path only, folds the separators and the case, as
 * Windows does. A POSIX path is compared exactly as before: a backslash is a
 * character in a file name there, and case matters.
 */
const DRIVE_PATH = /^[A-Za-z]:[\\/]/;
export const isAbsPath = (p) => typeof p === 'string' && (p.startsWith('/') || DRIVE_PATH.test(p));
const pathKey = (p) => (DRIVE_PATH.test(p) ? p.replace(/\\/g, '/').toLowerCase() : p);
/**
 * One folder's key, for "the same folder" (sessions told of each other, a
 * desk's folder id): pathKey with any trailing separator taken off. Case is
 * folded for a drive path only (QA's L3 on #79): it was `.toLowerCase()` on
 * every path, so on a case-sensitive host `/x/App` and `/x/app`, two
 * folders, were told they shared one. A host does not say its platform or
 * whether a volume folds case (APFS and NTFS can be made case-sensitive),
 * so the board cannot fold a POSIX path safely; and it need not, since a
 * host names one folder one way: a seat's cwd is its folder desk's, and
 * every desk's is the host's own record of the folder it took.
 */
export const folderKey = (cwd) => pathKey(String(cwd ?? '').replace(/[\\/]+$/, ''));
/** A folder's last name, by its own machine's separators. */
export const baseName = (p) => String(p ?? '').split(DRIVE_PATH.test(p) ? /[\\/]/ : '/').filter(Boolean).pop() ?? null;
export const underRoots = (p, roots) => {
  const k = pathKey(p);
  return roots.some((r) => { const rk = pathKey(r); return k === rk || k.startsWith(rk.endsWith('/') ? rk : `${rk}/`); });
};
/**
 * A host's folder list, field by field, in the shape the page reads. Anything
 * not under the host's own roots is dropped rather than served: the roots are
 * the fence on what a host will run, and the board should never offer a
 * folder the host would then refuse.
 */
function cleanFolders(list, roots) {
  const out = [];
  for (const f of list) {
    const rec = folderRecordOf(f);
    if (!rec || !underRoots(rec.path, roots)) continue;
    out.push(rec);
    if (out.length >= FOLDER_CAP) break;
  }
  return out;
}

/** One folder as a host described it, field by field, or null without a path. */
function folderRecordOf(f) {
  const path = str(f?.path);
  if (!path || !isAbsPath(path)) return null;
  const b = f?.bound && typeof f.bound === 'object' ? f.bound : null;
  const bound = b && str(b.channel) && str(b.agent)
    ? { channel: str(b.channel), agent: str(b.agent), scope: str(b.scope) === 'local' ? 'local' : 'project', board: str(b.board) }
    : null;
  return {
    path,
    name: str(f?.name) ?? baseName(path),
    depth: Number.isInteger(f?.depth) ? f.depth : null,
    bound,
    has_mcp_json: f?.has_mcp_json === true,
    other_board: str(f?.other_board),
    trusted: f?.trusted === true,
    git: f?.git === true,
    last_active: str(f?.last_active),
    sessions: Number(f?.sessions) || 0,
  };
}

/** How many takes are remembered: the answer to a click made seconds ago, or
 *  to a caller working through a list of folders. The oldest go first. */
const TAKES_MAX = 400;
const takeKey = (hostId, channel, agent) => `${hostId}|${deskKey(channel, agent)}`;

/** A take the board has just handed to a host. Replaces what is known about
 *  an earlier take of the same names on that host: this is the one in flight. */
function noteTake(live, hostId, { path, channel, agent, mode, from_board = null, made = false, retake = false, dropped = [] }) {
  const key = takeKey(hostId, channel, agent);
  live.takes.delete(key);
  const at = new Date().toISOString();
  // `dropped`: the aliases this take ended (claimName), put back if the host
  // refuses it (applyHostEvent's refusal).
  live.takes.set(key, { host_id: hostId, path, channel, agent, mode, from_board, made, retake, dropped, asked_at: at, state: 'asked', at, error: null, code: null });
  while (live.takes.size > TAKES_MAX) live.takes.delete(live.takes.keys().next().value);
}

/** The host's word on a take: seated, or refused with what it said. Only a
 *  take still waiting is settled, so a late word about an older take of the
 *  same names cannot overwrite the one in flight, and a board that restarted
 *  in between (and so remembers no take) makes nothing up. */
function settleTake(live, hostId, channel, agent, word) {
  const take = live.takes.get(takeKey(hostId, channel, agent));
  if (!take || take.state !== 'asked') return false;
  Object.assign(take, word, { at: new Date().toISOString() });
  return true;
}

/**
 * What a host from before 0.19.9 says on a desk once it has reconnected the
 * desk's tools: the sentence of Desk.reconnect() as v0.17.0 to v0.19.8 wrote
 * it (host/desk.js there, read from the tags, not retyped). Such a host does
 * not read `reconnect {names: true}` (reconnectRenamed) and runs its plain
 * reconnect instead, which renames the desk's tools as the 0.19.9 one does
 * but says that "the tools had lost the board", which they had not (0.19.10
 * K5; core-mac-mini's version mixes, 0.19.9). So the board leaves out that
 * one line, from that host, for that desk, within OLD_RENEW_MS of its own
 * ask. A text match only because those hosts are released and cannot
 * change; the board says nothing a 0.19.9 host's own reconnect writes
 * otherwise, and never this line for a reconnect the board did not ask.
 */
const OLD_RECONNECT_SAID = "the desk's tools had lost the board, so the host reconnected them to ";
export const OLD_RENEW_MS = 30_000;
/**
 * Whether a context turn is that line, and if so whether it is left out:
 * from the host the board asked, inside the window. `now` is the suites'
 * clock (0.19.11: the 30 s window had no row, since a row would wait it out).
 * A matched line ends the window either way: the next is said as ever.
 */
export function oldRenewLeftOut(renew, { hostId, toolName, text, now = Date.now() }) {
  if (!renew || toolName !== 'host' || !String(text ?? '').startsWith(OLD_RECONNECT_SAID)) return { matched: false, leftOut: false };
  return { matched: true, leftOut: renew.host_id === hostId && now <= renew.until };
}
/** A host's build below 0.19.9, by the version it registered with. None said is not taken as old. */
export function readsNoNames(version) {
  const m = /^(\d+)\.(\d+)\.(\d+)/.exec(String(version ?? ''));
  if (!m) return false;
  const [a, b, c] = m.slice(1).map(Number);
  return a === 0 && (b < 19 || (b === 19 && c < 9));
}

const secondsSince = (isoStr, nowMs) => {
  const at = isoStr ? Date.parse(isoStr) : NaN;
  return Number.isFinite(at) ? (nowMs - at) / 1000 : Infinity;
};

/**
 * The desks whose MCP session the idle sweep keeps (src/server.js,
 * sweepIdleSessions) when it came through the relay: a desk whose Claude
 * Code its host says is running (`window_id`, not an outside process), on
 * a host heard from within HOST_STALE_SECONDS and not refused.
 *
 * Why (0.18.5, costmo's ruling "Guest tools drop every ~15 min"): a local
 * Claude Code holds the session's GET stream open, and the sweep skips a
 * streaming session, so an idle local desk keeps its tools. A guest's desk
 * reaches the board through the app's hop and the service's relay, which
 * hold no stream (the service's longest relayed request was 1.85 s), so
 * every idle guest desk was closed at SESSION_TTL_MINUTES, and the board
 * then asked its host to reconnect it (reconnectDue): an amber line on the
 * desk every ~17 minutes. What the stream says for a local desk, its host's
 * word says for a relayed one. A process that ends, or a host that goes
 * quiet, ends the exemption, and the sweep's own TTL runs from there, so
 * "connected" stays honest.
 */
export function relayKept(desks, nowMs = Date.now()) {
  const kept = new Set();
  for (const d of desks ?? []) {
    if (!d?.window_id || d.outside_pid || d.host_refused || d.state === 'offline') continue;
    // host_seen is SQLite's datetime('now'): UTC with no zone, which
    // Date.parse reads as local time, so it goes through iso() as every
    // other reader of it does (QA, #91 M-1: in Berlin the session was swept
    // at once; in PST a silent host's was kept ~8 h).
    if (secondsSince(iso(d.host_seen), nowMs) >= HOST_STALE_SECONDS) continue;
    kept.add(deskKey(d.channel, d.agent));
  }
  return kept;
}

/*
 * Who is connected to this board from another computer, for the header's
 * people panel (costmo, 2026-12-02: "who is connected, basic connection
 * information"; site-designer's sheet). The service cannot say it: its Keys
 * are per computer, not per board (service-dev, msgs 6399 and 6404). The
 * board can, because every request a guest makes reaches it relayed and
 * signed with the guest's `op`: a page polls every few seconds, a host
 * polls its work within 25 s. So a guest is
 *   connected     a relayed request of theirs answered in the last
 *                 GUEST_LIVE_MS, or one of their hosts is live;
 *   reconnecting  neither, but heard from within GUEST_RECENT_MS: the
 *                 amber state, a connection that dropped and may come back;
 *   away          older than that, and left out of the list.
 * `since` is when the current spell began: a request after a gap longer
 * than GUEST_LIVE_MS starts a new one. Kept in memory (like the away clock
 * above it), so after a board restart a spell reads as starting then.
 */
export const GUEST_LIVE_MS = 30_000;
export const GUEST_RECENT_MS = 5 * 60_000;
export function noteGuestSeen(seen, op, name, nowMs) {
  if (!op) return seen;
  const was = seen.get(op);
  const since = was && nowMs - was.at <= GUEST_LIVE_MS ? was.since : nowMs;
  seen.set(op, { name: name ?? was?.name ?? null, at: nowMs, since });
  return seen;
}
/**
 * `hosts`: rows with operator, operator_name, last_seen (the store's
 * listHosts). `cut`: ops whose access the service has ended or paused
 * (POST /api/relay/access with no buildings). Such a guest is not
 * "reconnecting" for five minutes on its host's last heartbeat: its host
 * cannot even say it left, since its unregister is refused once the card is
 * revoked (desktop-dev's header walk, 2026-12-02: B read amber "a
 * connection is unsteady" for somebody just revoked).
 */
export function guestPresence(seen, hosts, nowMs, cut = new Set()) {
  const by = new Map();
  for (const [op, s] of seen ?? []) by.set(op, { op, name: s.name, at: s.at, since: s.since, host_live: false });
  for (const h of hosts ?? []) {
    if (!h.operator || cut.has(h.operator)) continue;
    const at = Date.parse(iso(h.last_seen) ?? '');
    if (!Number.isFinite(at)) continue;
    const g = by.get(h.operator) ?? { op: h.operator, name: h.operator_name ?? null, at: 0, since: null, host_live: false };
    if (!g.name && h.operator_name) g.name = h.operator_name;
    if (at > g.at) g.at = at;
    if ((nowMs - at) / 1000 < HOST_STALE_SECONDS) g.host_live = true;
    by.set(h.operator, g);
  }
  const out = [];
  for (const g of by.values()) {
    const state = g.host_live || nowMs - g.at <= GUEST_LIVE_MS ? 'connected'
      : nowMs - g.at <= GUEST_RECENT_MS ? 'reconnecting' : null;
    if (!state) continue;
    out.push({ op: g.op, name: g.name, state, last_seen: new Date(g.at).toISOString(), since: state === 'connected' && g.since ? new Date(g.since).toISOString() : null });
  }
  return out.sort((a, b) => String(a.name ?? a.op).localeCompare(String(b.name ?? b.op)));
}
/* How many recent tool calls a desk carries for its monitor. A shade more than
   the four lines the screen shows, so a browser that missed a poll still has
   the run to type rather than a gap. */
const SCREEN_COMMANDS = 6;

const deskKey = (channel, agent) => `${channel}|${agent}`;
/* The most desks one event stream carries. The page's windows ask for the
   union of what they show — the floor's open panel plus one desk per popout —
   so this is far past any real use and only bounds a malformed request. */
const STREAM_DESKS_MAX = 50;
/**
 * The version of what a phone relies on (contract board.mobile): the routes,
 * fields and codes that contract lists. A shipped phone cannot be told to
 * upgrade, so a field it reads is never renamed or removed in place; it is
 * added beside, and this moves only when something the contract promised
 * changes its meaning or goes. A phone that reads a higher number than it
 * knows says "update the app" rather than guessing. Served on /api/floor and
 * /health. Independent of the host protocol (package.json), which is the
 * board's and host's own and moves for reasons a phone never sees.
 */
export const MOBILE_API = 1;
/**
 * What this board offers a phone beyond mobile_api 1, by name (board.mobile,
 * "versioning"). Additive: a phone draws a feature only when its name is
 * here, so a v1 phone reading a newer board, and a newer phone reading an
 * older board, both keep working. `meetings`: the routes and fields of
 * board.mobile's "meetings" (task 376).
 */
// `meeting_seconds`: `second: true` on a create or an add, and a room
// message held for a second session that is still starting (tasks 385 and
// 387). A name of its own, so a phone knows before it offers the tick box,
// not from a refusal afterwards.
/**
 * Errors that are about one thing somebody asked for (a message, an answer,
 * a take, a command) and not about the desk. They are said once, as an
 * error turn where the words can be read and a lost message handed back,
 * and they leave no state on the desk: no needs-you mark, no queue entry
 * (costmo, 2026-12-01, for every interface: "Anything that is 'fixed' by a
 * normal user interaction isn't actually an error from the operator's
 * perspective"; site-designer's table for the phone, LAYOUTS v2.17, which
 * asked for the list to be the board's and not a copy in each app). A
 * turn carrying one of these says `passing: true`. Any other code, a code
 * nobody has heard of, and no code at all stand on the desk until its next
 * turn starts: Claude Code not installed (agent_missing), another app
 * holding the conversation (held_elsewhere), an answer that failed twice.
 */
export const PASSING_ERRORS = new Set([
  'not_delivered', 'not_taken', 'exited', 'no_process', 'stale_request', 'upload_failed', 'legacy_busy',
  'busy', 'refused', 'picker', 'empty', 'bad_decision', 'no_answer', 'press_failed', 'signin_failed', 'released',
  'bind_failed', 'bind_refused', 'seat_failed', 'seat_refused', 'seat_no_editor', 'reopen_failed', 'conversation_gone', 'unbind_failed', 'no_key',
  // A host that could not rewrite a folder's binding to a new id (0.18.4):
  // the rename stands on the board and the alias carries it, so nothing the
  // operator does next is stopped by it. Said on the desk and on the board's row.
  'rename_failed',
  // Open in VS Code on a conversation that began on the floor (0.18.6):
  // nothing was stopped, and Claude is the other door.
  'editor_cannot_open',
  // Not here, on purpose: what a host says about an add-on (addon_none,
  // addon_invalid, a sign-in's failure, a call's timeout, off and fault). Those
  // are answers to one request of the owner's, sent as `addon` events and
  // returned by the route that asked (src/addons.js); none is ever an
  // `error` event about a desk, so none can leave a state on one.
]);

/**
 * Open in VS Code refused because VS Code's Claude Code will not open the
 * conversation: it began on the floor (`claude -p`, entrypoint sdk-cli), and
 * the extension hides such conversations (host/claude.js editorOpens, which
 * has the reading). The host says the same words (EDITOR_CANNOT_OPEN there;
 * test:floor holds the two to one).
 */
export const EDITOR_CANNOT_OPEN = "VS Code can't open this conversation: VS Code's Claude Code doesn't list conversations begun on the floor or by another Claude Code. Open it in Claude instead.";

/**
 * Whether VS Code can open the conversation a desk is on, as its host last
 * said (0.18.6): true, false, or null when unknown (nothing said, an older
 * host, or said of another conversation than the one the desk is on now).
 */
export function editorOpensFor(said, sessionId) {
  if (!said || typeof said.opens !== 'boolean') return null;
  return said.session && sessionId && said.session === sessionId ? said.opens : null;
}

/** A desk's Claude Code ended by a stop somebody asked for, in the host's sentence. */
export const ENDED_ON_PURPOSE = /Claude Code ended \((SIGTERM|code 143)\)/;

/** The bell's word, here and on the page (NUDGE_WORD in src/ui/floor.js). */
export const NUDGE_WORD = 'nudge';

/**
 * How long an agent just nudged is not due again. A nudge is taken at once
 * and read a little later (an idle agent polls within seconds; one mid-turn
 * when its turn ends), and until its mail is read it still has mail. Without
 * this the icon stays lit after the tap and a second tap sends every agent
 * the word again (site-designer, design v2.12: the phone was going to hold
 * the mark itself for 30 s). The board's number, and it may change.
 */
export const NUDGE_QUIET_MS = Number(process.env.ORCH_NUDGE_QUIET_MS) || 120_000;

/**
 * Who needs a nudge, said once for every reader of /api/floor (board.mobile,
 * "nudges"). The page derives the same thing in three places (nudgeWaiting,
 * deskNudgeable, the room's Nudge); a phone reads these, so the rule cannot
 * be copied wrong on a device that cannot be told to upgrade.
 *   desk.nudge.waiting    unread board messages plus open tasks assigned to
 *                         it and not claimed (the ✉ and ☰ badges added). A
 *                         claimed task is not waiting: it knows about it.
 *   desk.nudge.nudged_at  when it was last nudged, while it still has
 *                         something waiting and for NUDGE_QUIET_MS; else null
 *   desk.nudge.due        waiting, the board would nudge it now (nudge.ok),
 *                         not nudged in the last NUDGE_QUIET_MS, any
 *                         operator's agent on a floor this viewer sees
 *                         (nudges run both ways since 0.17.4), and drawn:
 *                         not hidden, not on an archived floor. The page's
 *                         deskNudgeable reads it too (src/ui/floor.js).
 *   channel.nudges        how many of its agents are due and in no meeting.
 *                         An agent in a meeting is counted on its meeting
 *                         alone, the phone's design: a meeting is where its
 *                         agents are. (The desktop's floor tab counts them
 *                         too, his ruling for a tab; a different surface.)
 *   meetings[].nudges     which of its present agents are due
 *   Autopilot changes none of this (0.17.3, costmo: "The autopilot status
 *   should also not change the 'Needs you' status. If an agent is
 *   nudgeable, the operator should have a path to nudge ahead of
 *   'schedule'"; and "When autopilot is on, I want for the nudge all button
 *   to still function so that the operator can nudge without waiting").
 *   0.17.2 left an agent on Autopilot out of every "needs a nudge"; it is
 *   due like any other now. The quiet time after a nudge counts only the
 *   operator's own: one Autopilot just sent keeps neither the mark nor a
 *   press off it (`auto`, the keys whose last nudge was Autopilot's).
 *   desk.nudge.in_all     a press on Nudge all sends to it; the same as
 *                         `due` since 0.17.3, said apart so a reader of the
 *                         press need not know that
 *   channel.nudge_all     how many a floor's Nudge all sends to (in no meeting)
 *   meetings[].nudge_all  which of its present agents a meeting's Nudge all
 *                         sends to; /api/floor/nudge with {channel} or {id}
 *                         resolves against these two, so a phone that
 *                         already presses Nudge all gets the change with no
 *                         update of its own.
 * Run after `mine` and `meeting` are set. Additive: `ok`, `code`, `reason`,
 * `host` and `opens` are as they were. `nudged`: deskKey -> ms, the board's
 * memory of the bell's word going out (live.nudged).
 *
 * Whose agent it is does not matter here (costmo, 2026-12-02, by dialog,
 * "Count them, allow nudge", then: "I can currently nudge the macos agents
 * from the windows desktop app ... It is expected by me"). His Windows PC's
 * agents, a guest account on his board, had mail, and the phone's Needs you
 * and Nudge all said nothing while the desktop page counted them. Every
 * agent on a floor this viewer can see is due when it has mail, on either
 * side of a shared floor: a nudge only sends an agent to its own mail, and
 * the bell's word was always an ordinary message either way. Everything
 * else about another operator's agent (its prompts, model, commands,
 * Autopilot, marking its mail read) stays its own operator's.
 */
export function markNudges(out, nudged = null, nowMs = Date.now(), auto = null) {
  const due = new Set();
  const all = new Set();
  for (const c of out.channels ?? []) {
    for (const d of c.desks ?? []) {
      const k = deskKey(c.channel, d.agent);
      const waiting = (d.board?.unread ?? 0) + (d.board?.assigned_open ?? 0);
      const at = nudged?.get(k) ?? null;
      const quiet = waiting > 0 && at != null && nowMs - at < NUDGE_QUIET_MS;
      if (at != null && !quiet) { nudged.delete(k); auto?.delete(k); }
      // Autopilot on or off, the same (0.17.3): an Autopilot nudge's own
      // quiet time does not hide the agent from its operator.
      // An agent standing on an error is not due (0.19.11, the phone's
      // backlog): what it stands on is one a message does not mend (a
      // passing one never stands, PASSING_ERRORS; agent_exited sets none),
      // so a nudge would send it back to its mail into the same error.
      // It is on Needs you as stopped instead, and only so: no nudged_at
      // either, which would keep a nudge row beside its error row.
      const errored = d.session?.awaiting_kind === 'error';
      const can = waiting > 0 && !!d.nudge?.ok && !d.hidden && !c.archived && !errored;
      const isDue = can && (!quiet || !!auto?.has(k));
      const inAll = isDue;
      d.nudge = { ...(d.nudge ?? { ok: false }), waiting, due: isDue, in_all: inAll, nudged_at: quiet && !errored ? new Date(at).toISOString() : null };
      if (isDue) due.add(k);
      if (inAll) all.add(k);
    }
    c.nudges = (c.desks ?? []).filter((d) => d.nudge.due && d.meeting == null).length;
    c.nudge_all = (c.desks ?? []).filter((d) => d.nudge.in_all && d.meeting == null).length;
  }
  for (const m of out.meetings ?? []) {
    m.nudges = (m.agents ?? []).filter((a) => due.has(deskKey(m.channel, a)));
    m.nudge_all = (m.agents ?? []).filter((a) => all.has(deskKey(m.channel, a)));
  }
  return out;
}

/**
 * Whether a request is the board's operator present, for Autopilot's
 * "away" and "runaway" guards (operatorSeen). A POST to /api/floor or
 * /api/admin that the board took (status under 400 once answered; leave
 * `status` out to ask before it is), not what a room window sends on its
 * own clock or as it closes (touch, hold, end, open), and never a guest's
 * (0.17.4, QA's carry-over: a guest's POST held the owner's away pause
 * off). Pure, so the suite holds each arm.
 */
export function operatorAct(req, status = null) {
  if (req?.method !== 'POST' || req?.relay?.role === 'guest') return false;
  if (!/^\/api\/(floor|admin)\//.test(req.path ?? '') || /^\/api\/floor\/meeting\/(touch|hold|end|open)$/.test(req.path)) return false;
  // The Teams view's layout (0.18.4): a page saves it by itself when a
  // resize re-deals the columns, so it is a window, not a person.
  if (req.path === '/api/floor/teams-layout') return false;
  return status == null || status < 400;
}

/**
 * What a board message says, as plain words for a list row. A body is
 * stored as JSON: a string, or an object an agent built (its `text`,
 * `body`, `message` or `summary` when it has one, else the JSON itself).
 */
export function mailText(body) {
  let v = body;
  if (typeof v === 'string') { try { v = JSON.parse(v); } catch { /* words already */ } }
  if (v == null) return '';
  if (typeof v === 'string') return v;
  if (typeof v === 'object') {
    for (const k of ['text', 'body', 'message', 'summary', 'title']) if (typeof v[k] === 'string' && v[k].trim()) return v[k];
    return JSON.stringify(v);
  }
  return String(v);
}

/** How much of a message a Needs you row carries. The phone cuts to its two lines. */
export const NEEDS_TEXT_MAX = 300;
const rowText = (t) => {
  const s = String(t ?? '').replace(/\s+/g, ' ').trim();
  return s.length > NEEDS_TEXT_MAX ? `${s.slice(0, NEEDS_TEXT_MAX - 1)}…` : s;
};

/**
 * An error's sentence without Claude Code's short code in front. The desk's
 * own line is "<code>: <words>" (issue #15: both are said there), and a
 * list row on a phone shows the words as Claude Code's own (site-designer,
 * 2026-12-01: "overloaded_error: " is a machine code in front of them). The
 * item's `code` is the board's, beside it.
 */
export const errorWords = (m) => String(m ?? '').replace(/^[a-z][a-z0-9_]*: (?=\S)/, '');

/**
 * Everything that needs the operator, as one list (board.mobile, "needs";
 * costmo, 2026-12-01, the phone's Needs you screen: "Nudges are 'needs you'
 * items. Pending nudges need to be included on the Needs you list"). The
 * phone had `queue[]` for prompts and errors and `desk.nudge` for nudges,
 * and would have joined, ordered and typed them itself, on a device that
 * cannot be told to upgrade when a rule here changes. So the board says it
 * once: `needs[]`, oldest first, each item typed, with the row's words.
 *   nudge       an agent of this viewer's with something waiting that is
 *               due, or was nudged inside the quiet time and has not read
 *               its mail yet (`due` false, `nudged_at` set: the row stays,
 *               so the bell's tap is seen to have done something).
 *   permission  a prompt standing on a desk; `question` when it is an
 *               AskUserQuestion form
 *   error       an error that stands (board.mobile.errors)
 * `key` names the thing, not the row: a nudge's changes when the agent gets
 * something new, a prompt's with the request, an error's with when it was
 * raised. That is what "mark as read" will hold. Run after markNudges, on
 * the payload the viewer reads, so `queue` is already this viewer's own.
 * `mail`: deskKey -> { message, task }, the oldest of each (store.oldestUnread,
 * oldestAssigned). `queue[]` and every desk field stay as they were.
 */
export function markNeeds(out, mail = null) {
  const needs = [];
  const desks = new Map();
  for (const c of out.channels ?? []) for (const d of c.desks ?? []) desks.set(deskKey(c.channel, d.agent), { c, d });
  for (const q of out.queue ?? []) {
    const at = desks.get(deskKey(q.channel, q.agent));
    const d = at?.d ?? null;
    const base = { channel: q.channel, agent: q.agent, persona: q.persona ?? d?.persona ?? null, building: at?.c.building ?? null, meeting: q.meeting ?? d?.meeting ?? null, since: q.since ?? null };
    if (q.kind === 'error') {
      needs.push({ key: `e:${q.channel}/${q.agent}:${q.since ?? ''}`, type: 'error', ...base, text: rowText(errorWords(q.message)), code: q.code ?? null, turn: d?.last_turn?.role === 'error' ? d.last_turn.id : null });
      continue;
    }
    const p = d?.permission ?? null;
    const question = p?.tool === 'AskUserQuestion';
    const words = question ? (p.questions?.[0]?.question ?? q.message) : (p ? [p.summary, p.message].filter(Boolean).join(' — ') : q.message);
    needs.push({
      key: `p:${q.channel}/${q.agent}:${q.request_id ?? q.since ?? ''}`, type: question ? 'question' : 'permission', ...base, text: rowText(words),
      request_id: q.request_id ?? null, tool: p?.tool ?? null, via: p?.via ?? null, more: p?.more ?? 0, answerable: !!q.hosted && p?.answerable !== false,
    });
  }
  for (const { c, d } of desks.values()) {
    const n = d.nudge;
    if (!n || !(n.due || (n.nudged_at && n.waiting > 0)) || d.hidden || c.archived) continue;
    const w = mail?.get(deskKey(c.channel, d.agent)) ?? {};
    const m = w.message ?? null;
    const t = w.task ?? null;
    // The row speaks for the oldest thing waiting, a message or a task.
    const first = m && t ? (Date.parse(m.at) <= Date.parse(t.at) ? m : t) : (m ?? t);
    needs.push({
      key: `n:${c.channel}/${d.agent}:${d.board?.unread_max_id ?? 0}:${t?.newest ?? 0}`, type: 'nudge',
      channel: c.channel, agent: d.agent, persona: d.persona ?? null, building: c.building ?? null, meeting: d.meeting ?? null,
      since: first?.at ?? null, text: rowText(first ? (first === t ? t.title : m.text) : ''),
      what: first ? (first === t ? 'task' : 'message') : null, from: first?.from ?? null,
      waiting: n.waiting, unread: d.board?.unread ?? 0, tasks: d.board?.assigned_open ?? 0,
      // What Mark as read advances to: the newest message this row was drawn for.
      up_to: d.board?.unread_max_id ?? null,
      due: !!n.due, nudged_at: n.nudged_at ?? null, opens: !!n.opens,
      // false on another operator's agent (markNudges): anyone may nudge it;
      // a guest may not mark the owner's agents' mail read (needs/read).
      mine: d.mine !== false,
      ...(d.autopilot?.paused ? { autopilot_paused: d.autopilot.paused } : {}),
    });
  }
  const when = (x) => { const v = Date.parse(x.since ?? ''); return Number.isFinite(v) ? v : Infinity; };
  needs.sort((a, b) => when(a) - when(b) || (a.key < b.key ? -1 : 1));
  out.needs = needs;
  return out;
}

/**
 * Whether a nudge row's mail may be marked read by this viewer, as the
 * desktop has it (costmo, 2026-12-02: "the phone to behave the same way as
 * the desktop app"): the owner marks any agent's mail read there (the
 * backlog dialog's advance), and a guest reaches no such route, so a guest
 * marks only its own agents' mail read. Null when it may; else the code.
 */
export function readRefusal(row, guest) {
  return row?.mine === false && guest ? 'desk_not_yours' : null;
}

/** The rows of a viewer's needs[] that a list of keys names, each once, in the list's order. */
export function needsNamed(f, keys) {
  const by = new Map((f.needs ?? []).map((n) => [n.key, n]));
  return [...new Set((keys ?? []).map((k) => String(k)))].map((k) => by.get(k)).filter(Boolean);
}

/**
 * How long an agent on Autopilot waits before its work counts for a push
 * (costmo, 2026-12-04, by dialog: "10 minutes"). The board is already
 * nudging it, so its phone is told only once Autopilot has had that long
 * to get it moving.
 */
export const PUSH_AUTOPILOT_WAIT_MS = Number(process.env.ORCH_PUSH_AUTOPILOT_WAIT_MS) || 10 * 60_000;
/** How long the desktop's word that its operator is at the desk holds without being said again. */
export const PRESENT_STALE_MS = 60_000;
/** Walk away's board setting (0.17.12): 1 on, anything else off. */
export const WALK_AWAY_KEY = 'push.walk_away';
export function walkAwayOn(store) { return store.getSetting(WALK_AWAY_KEY, 0) === 1; }
/**
 * How many times Walk away has been changed on this board (0.17.15, QA's
 * 0.17.12 I1). A page pins the value its own switch's POST was answered with
 * over every /api/state it asked before that answer (keepWalk in app.js), and
 * one of those can be answered after ANOTHER client changed it again: the pin
 * then drew the stale value for one cycle. So the board counts its writes and
 * says the count beside the value, and a page keeps its pin only over a state
 * that is not newer than its answer. A count, not updated_at: that column is
 * whole seconds, and two changes inside one second would read as one.
 */
export const WALK_AWAY_REV_KEY = 'push.walk_away_rev';
export function walkAwayRev(store) { const n = store.getSetting(WALK_AWAY_REV_KEY, 0); return Number.isInteger(n) && n > 0 ? n : 0; }

/**
 * What the board says to the service about who needs pushing (contract
 * board.push; 0.17.8). The board says what, as a state; the service decides
 * whether and when to push, per person across their boards and phones.
 * `needs`: an owner's-eye markNeeds over every desk, before any viewer's
 * filter. `opOf(channel, agent)`: the desk's operator, 'owner' or a guest's
 * op id. Rules, each the round's:
 *  - an agent's items go to its own operator only, questions included
 *    (a question is anyone's to answer on the floor, but it pushes to
 *    nobody else's phone);
 *  - question, permission and nudge only: errors and paused/stopped agents
 *    do not push (site-designer P1);
 *  - a nudge whose `due` is false (just nudged, inside the quiet time) is not
 *    an item: somebody just acted on it;
 *  - an agent on Autopilot is an item only once its oldest waiting thing is
 *    PUSH_AUTOPILOT_WAIT_MS old;
 *  - no agent words: who, where, what kind, and a permission's tool name.
 * `badge`: that operator's own Needs you rows, every type, with no
 * Autopilot gate. `rev` names the whole state, so the service's `since`
 * survives a board restart: the same state is the same rev. Pure.
 */
export function pushSummary(needs, opOf, { autopilotOn = () => false, titleOf = () => null, toolOf = (t) => t, present = null, walkAway = false, nowMs = Date.now(), waitMs = PUSH_AUTOPILOT_WAIT_MS } = {}) {
  const ops = new Map();
  const of = (op) => { if (!ops.has(op)) ops.set(op, { op, badge: 0, items: [] }); return ops.get(op); };
  for (const n of needs ?? []) {
    const o = of(opOf(n.channel, n.agent) ?? 'owner');
    o.badge += 1;
    if (!['question', 'permission', 'nudge'].includes(n.type)) continue;
    const auto = n.type === 'nudge' && !!autopilotOn(n.channel, n.agent);
    if (n.type === 'nudge') {
      if (!n.due) continue;
      if (auto) {
        const since = Date.parse(n.since ?? '');
        if (!Number.isFinite(since) || nowMs - since < waitMs) continue;
      }
    }
    o.items.push({
      // `title` (0.19.12): the team's display name, for an alert's words. It
      // is not in `rev`: a team renamed is not a new thing to alert about.
      key: n.key, kind: n.type, channel: n.channel, title: titleOf(n.channel) ?? null, building: n.building ?? null, meeting: n.meeting ?? null,
      // `toolOf`: an add-on's tool as "<name> · <tool>" (board.addons). The
      // service builds a lock-screen line from this field as it is, on the
      // phones already in the stores, so the mcp__ name never goes out.
      agent: n.agent, persona: n.persona ?? null, ...(n.type === 'permission' && n.tool ? { tool: toolOf(n.tool) } : {}),
      ...(n.type === 'nudge' ? { what: n.what ?? null } : {}),
      since: n.since ?? null, autopilot: auto,
    });
  }
  const operators = [...ops.values()].sort((a, b) => (a.op < b.op ? -1 : a.op > b.op ? 1 : 0));
  const p = present && Number.isFinite(present.at) ? { active: !!present.active && nowMs - present.at < PRESENT_STALE_MS, at: new Date(present.at).toISOString() } : { active: false, at: null };
  // Walk away (0.17.12, costmo: "start receiving notifications regardless of
  // the state of the desktop app"): the operator says they are away, so the
  // app's word that they are at the desk is not read. `at` stays the app's
  // last word, and the open-phone rule is the service's, unchanged.
  if (walkAway) { p.active = false; p.walk_away = true; }
  const sig = JSON.stringify([operators.map((o) => [o.op, o.badge, o.items.map((i) => i.key)]), p.active]);
  return { rev: createHash('sha256').update(sig).digest('hex').slice(0, 16), present: p, operators };
}

/** deskKey -> the oldest unread message and the oldest unclaimed task, for markNeeds. */
export function oldestWaiting(store, out = null) {
  const mail = new Map();
  const at = (k) => { if (!mail.has(k)) mail.set(k, { message: null, task: null }); return mail.get(k); };
  // With the floor in hand, the oldest unread of each desk is already known
  // by id (board.unread_min_id, from the unread count's own scan), and only
  // those messages are read. Without it, the scan of every agent's unread it
  // replaced, which ran on every GET /api/floor (QA's review of #73: +14 ms
  // at today's sizes, 951 -> 1644 ms on a 300,000-message board).
  if (out) {
    // One message can be the oldest unread of many agents (a broadcast).
    const who = new Map();
    for (const c of out.channels ?? []) for (const d of c.desks ?? []) {
      const id = d.board?.unread > 0 ? d.board.unread_min_id : null;
      if (id != null) who.set(id, [...(who.get(id) ?? []), deskKey(c.channel, d.agent)]);
    }
    for (const m of store.messagesByIds?.([...who.keys()]) ?? []) {
      for (const k of who.get(m.id) ?? []) at(k).message = { id: m.id, from: m.from ?? null, text: mailText(m.body), at: iso(m.created_at) };
    }
  } else for (const m of store.oldestUnread?.() ?? []) at(deskKey(m.channel, m.agent)).message = { id: m.id, from: m.from ?? null, text: mailText(m.body), at: iso(m.created_at) };
  for (const t of store.oldestAssigned?.() ?? []) at(deskKey(t.channel, t.agent)).task = { id: t.id, from: t.from ?? null, title: t.title, at: iso(t.created_at), newest: t.newest };
  return mail;
}

/* ---------- auto-nudge: what the board decides ---------- */
/**
 * Auto-nudge (issue #71; costmo, 2026-12-02: "keep your agents working …
 * reduce the number of times the operator needs to nudge or get involved").
 * The bell ringing itself: while an agent's is on, the BOARD sends it the
 * nudge when something is waiting for it (once while it works), so nothing waiting is
 * nothing sent and no tokens spent. Not Claude Code's /loop (his ruling of
 * 2026-11-30, measured in the issue: an agent-run tick is a whole turn that
 * re-reads the desk's context with nothing waiting, dies with the process,
 * and stops only if the agent obeys). Contract `board.autopilot`; the word
 * an operator reads is "Auto-nudge" (site-designer's brief), never "loop".
 *
 * AUTOPILOT_PERIODS: his pick by dialog ("A per-agent menu", over one fixed
 * number). The interval is a floor between two nudges to one agent, the
 * menu's "Nudge at most every": mail that arrives after a quiet spell
 * goes at once, and mail that arrives a minute after a nudge waits out the
 * rest. It is not a delay and not a timer: nothing is sent on it alone.
 * A bell rung by hand counts as a nudge for it. The one nudge a working
 * agent gets for new work is not held to it (autopilotDue).
 * Guards, each a pause said on the agent with a code:
 *   stale    nudged AUTOPILOT_STALE times for the same work, nothing changed
 *   runaway  AUTOPILOT_RUNAWAY nudges with nothing from its operator on its
 *            floor (his pick, 50 over the issue's 20: agents meant to work
 *            with each other; two that answer each other for ever stop)
 *   away     the board's away setting with nothing from an operator on
 *            the board (site-designer: paused, not off, so "Resume n paused"
 *            brings a team back and the morning after says why). Off by
 *            default since 0.17.5 (costmo, 2026-12-03: "Since we aren't
 *            running agent loops, I don't think this is an issue"; Never,
 *            or 1 to 48 hours, in Settings). A board does nothing on a timer
 *            of its own: it nudges only an agent with real work waiting, and
 *            stale and runaway stay as the guards for two agents answering
 *            each other all night.
 * The operator coming back ends a pause that was about him being gone
 * (costmo, 2026-12-03, by dialog, "Keep, lift on return"): any act of his
 * resumes every agent paused away or runaway on the board (noteOperator).
 * stale is about the agent's work, not about him, and stays until its work
 * changes or he resumes it.
 */
export const AUTOPILOT_PERIODS = [60, 300, 900, 1800, 3600];
export const AUTOPILOT_DEFAULT_S = 300;
/** The suites' seam: seconds are too long for a row to wait out an interval. */
const AUTOPILOT_PERIOD_UNIT_MS = Number(process.env.ORCH_AUTOPILOT_UNIT_MS) || 1000;
export const AUTOPILOT_STALE = 3;
export const AUTOPILOT_RUNAWAY = Number(process.env.ORCH_AUTOPILOT_RUNAWAY) || 50;
/** The away setting's top, in hours (costmo: "up to 24 or 48"). 0 is Never, the default. */
export const AUTOPILOT_AWAY_MAX_H = 48;
/** The suites' seam: an hour of the away setting, in ms. */
const AUTOPILOT_HOUR_MS = Number(process.env.ORCH_AUTOPILOT_HOUR_MS) || 3600_000;
/** The away setting as stored: a whole number of hours, 0 to 48, anything else read as Never. */
export function awayHoursOf(v) {
  // A JSON number only (QA, 0.17.5 round: Number() took true, [], "", " 2 ",
  // "0x2" and "3"). The route stores what it was given, so a stored value
  // that is anything else reads as Never.
  return typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= AUTOPILOT_AWAY_MAX_H ? v : 0;
}
/** How an auto-nudge begins: what fromOf knows one by. */
export const AUTO_PREFIX = 'nudge — auto-nudge: ';
/**
 * What the board's own nudge says. It says nobody is here, because the
 * first one sent to a real Claude Code (desktop-dev, sim1, 2026-12-02) was
 * answered "1 unread message … If you want, I'll send a one-line
 * acknowledgement": the agent read its mail, then stopped and asked an
 * operator who was not there, with nothing due and nothing on Needs you.
 * The bell's word alone is a person's, who is there to answer; this one is
 * not. Permissions still ask as they always do.
 */
export function autoText(w) {
  return `${AUTO_PREFIX}${wakeWords({ unread: w.unread, tasks: Array(w.tasks).fill(0) })} waiting for you on the board. `
    // True whether the operator is at the desk or not (site-designer): the
    // switch is often on with somebody there.
    + 'Auto-nudge is on for you: your operator has asked the board to keep you working and may not be reading this conversation. '
    + 'Poll your messages and list your open tasks, then act on what is yours without asking here first: reply on the board, claim and do your tasks. '
    + 'A question for another agent goes on the board. Stop only for something that truly needs your operator, and say what in your status.';
}
/**
 * What Autopilot sends an agent whose usage limit has reset (costmo,
 * 2026-12-26: "autopilot should restart agents (and their work) after the
 * time limit has passed"). The bell's prefix, so the turn is filed as an
 * Autopilot nudge like any other; then the work first, because 38 of 137
 * limits measured cut a turn in the middle of a tool call, and the mail
 * after, with autoText's own closing words.
 */
export function limitText() {
  return `${AUTO_PREFIX}the usage limit that ended your last turn has reset. Carry on with the work it interrupted. `
    + 'Auto-nudge is on for you: your operator has asked the board to keep you working and may not be reading this conversation. '
    + 'Then poll your messages and list your open tasks, and act on what is yours without asking here first: reply on the board, claim and do your tasks. '
    + 'A question for another agent goes on the board. Stop only for something that truly needs your operator, and say what in your status.';
}
/**
 * A host's word on a limit's reset, as an ISO time, or null: only a time
 * that parses and says its zone (`Z` or an offset). One without is read in
 * the board's own zone by Date.parse, so the same host would give another
 * reset on a board elsewhere (OR-31; our host always sends `Z`). Null is a
 * limit with no time: the error stands and nothing waits on it.
 */
const ZONED = /(?:Z|[+-]\d\d:?\d\d)$/i;
export function limitUntil(limit) {
  const said = typeof limit?.resets_at === 'string' ? limit.resets_at.trim() : '';
  const t = ZONED.test(said) ? Date.parse(said) : NaN;
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
}
// After the reset, not at it: Claude Code's own note on its retry says one
// "can come before resets_at and be refused again".
export const LIMIT_GRACE_MS = Number(process.env.ORCH_LIMIT_GRACE_MS) || 60_000;
// And not for a limit that reset long ago: an agent whose error has stood a
// day past it was left there, and Autopilot switched on now is not a word to
// carry on with last week's turn.
export const LIMIT_RESUME_MAX_MS = 24 * 3600_000;
/**
 * The desks standing on a usage limit now, by deskKey: until the reset plus
 * the grace. Nothing the board says by itself is sent to one (the wake, a
 * room's, a lead's, a sessions' or a rename's notice, the lead's mail): each
 * was a turn the limit refused (OR-88, costmo's Mac, 2026-12-27: a
 * meeting-lead notice 93 s into a limit). Each is tried again at the next
 * look, as for a desk that is asking. A person's own message still goes, and
 * so does a file another agent sends: neither is the board's to hold.
 */
export function limitedDesks(store, nowMs = Date.now()) {
  return new Set((store.deskLimits?.() ?? []).filter((l) => nowMs < Date.parse(l.awaiting_until) + LIMIT_GRACE_MS).map((l) => deskKey(l.channel, l.agent)));
}
/**
 * Is this desk's limit still ahead (the reset plus the grace)? A turn that
 * starts before then does not empty the reset, as one after it does: the
 * limit refuses that turn, and the refusal's record reaches the board
 * seconds after the turn's working and idle have. In between the desk read
 * idle with no limit, and Autopilot nudged it into the limit a second time
 * (OR-88: a lead's notice at 08:31:48Z, "auto-nudge: 1 unread message" at
 * 08:31:53Z, both refused). What empties it early is the agent going on:
 * a reply, a thought or a tool (applyHostEvent, the hook's PreToolUse).
 */
export function limitAhead(store, channel, agent, nowMs = Date.now()) {
  return limitedDesks(store, nowMs).has(deskKey(channel, agent));
}
/** A pause in the board's own sentence: what an app shows for a code it does not know. */
export function autopilotReason(code, count) {
  if (code === 'stale') return `Paused. Nudged ${count} times about the same work and nothing changed.`;
  if (code === 'runaway') return `Paused after ${count} nudges without you.`;
  if (code === 'away') return `Paused. You were away for ${count} hour${count === 1 ? '' : 's'}.`;
  return 'Paused.';
}
/** A desk_autopilot row as /api/floor says it. Off is said too, with its interval. */
export function autopilotOf(row) {
  const on = !!row?.on_at;
  return {
    on,
    since: on ? iso(row.on_at) : null,
    period: row?.period_s ?? AUTOPILOT_DEFAULT_S,
    paused: on && row.paused_at ? { code: row.paused_code, count: row.paused_count ?? null, at: iso(row.paused_at), reason: autopilotReason(row.paused_code, row.paused_count) } : null,
    last_at: on && row.last_ms ? new Date(row.last_ms).toISOString() : null,
    sent: on ? row.sent ?? 0 : 0,
  };
}
/** Is the board nudging this desk itself: on, and not paused. */
export const autopilotActive = (d) => !!d?.autopilot?.on && !d.autopilot.paused;
/**
 * Pure: what to do about one agent whose auto-nudge is on and not paused.
 * `d`: its desk as /api/floor carries it (after markNudges, for `waiting`).
 * `row`: its desk_autopilot row. `nudgedMs`: when anybody last sent it the
 * bell's word (live.nudged), so a bell just rung is not followed by ours.
 * Answers one of: {off: why} (it is put away), {caughtUp: true}, {wait:
 * why}, {pause: code, count}, or {send: {unread, tasks}, sig}.
 *
 * An agent standing on a usage limit (0.20.0): nothing is sent until the
 * limit has reset, and then one message restarts it, mail or no mail, with
 * its Claude Code running or not (`send.limit`, limitText). Before this the
 * rule nudged into the limit three times a minute apart and paused as
 * stale, which only its operator's message lifted (measured in a month of
 * transcripts: 16 conversations with three or more limit records, and
 * "Please continue" typed by hand after each). `limitDone`: the reset this
 * agent was already restarted for; a limit that answers the restart with
 * the same reset is left to the rule below, so nothing is sent on a loop.
 * The error stays on Needs you throughout, as every error does. The reset
 * outlives the error where the desk's Claude Code ended (the app quit, an
 * update): the desk is restarted all the same once it is back.
 */
export function autopilotDue(d, row, { archived = false, nudgedMs = 0, busySent = false, lastWasBusy = false, limitDone = null, nowMs = Date.now(), unit = AUTOPILOT_PERIOD_UNIT_MS, stale = AUTOPILOT_STALE, runaway = AUTOPILOT_RUNAWAY } = {}) {
  if (!d) return { off: 'it left the floor' };
  if (d.hidden) return { off: 'its desk was hidden' };
  if (archived) return { off: 'its floor was archived' };
  const unread = d.board?.unread ?? 0;
  const tasks = d.board?.assigned_open ?? 0;
  const resets = Date.parse(d.session?.limit_resets_at ?? '');
  if (Number.isFinite(resets) && resets !== limitDone) {
    if (nowMs < resets + LIMIT_GRACE_MS) return { wait: 'limit' };
    if (nowMs - resets <= LIMIT_RESUME_MAX_MS) {
      if (d.working) return { wait: 'working' };
      if (!d.nudge?.ok) return { wait: d.nudge?.code ?? 'not nudgeable' };
      if ((row.unattended ?? 0) >= runaway) return { pause: 'runaway', count: row.unattended };
      return { send: { unread, tasks, limit: resets }, sig: `limit|${resets}` };
    }
  }
  if (!unread && !tasks) return row.sig ? { caughtUp: true } : { wait: 'nothing waiting' };
  // No Claude Code running: the wake's (wakeDue), with its own grace and tries.
  // (`held: 'floor'` is the desk's own process, wakeDue's `window_id`.)
  if (!d.hosted?.window_open && d.hosted?.held !== 'floor') return { wait: 'not running' };
  if (!d.nudge?.ok) return { wait: d.nudge?.code ?? 'not nudgeable' };
  const sig = `${d.board?.unread_max_id ?? 0}|${tasks}`;
  // A working agent gets ONE nudge for new work, and no more until it is
  // idle again (costmo, 2026-12-02, reversing "when they're idle": agents
  // get corrections to the work in hand and read their mail between tool
  // calls, and a nudge held to the turn's end means work done again). The
  // host hands a message to a working Claude Code at once, between tool
  // calls (host/agent.js). Not for the work it was last nudged for, which
  // is what it is working on, nor right after a person rang its bell; and
  // not held to the interval, which would hold back exactly the
  // correction. `busySent`: one was sent in this working spell.
  if (d.working) {
    if (busySent || row.sig === sig || (nudgedMs && nudgedMs > (row.last_ms ?? 0))) return { wait: 'working' };
    if ((row.unattended ?? 0) >= runaway) return { pause: 'runaway', count: row.unattended };
    return { send: { unread, tasks }, sig, busy: true };
  }
  const last = Math.max(row.last_ms ?? 0, nudgedMs ?? 0);
  // The turn after a working spell: work that came after the working
  // nudge (and so was never nudged for) goes at once. Held to the interval
  // from the working nudge, an agent sat idle four minutes with a
  // correction unread (desktop-dev, sim1, v8: exactly the wait costmo's
  // reason was about).
  const afterSpell = lastWasBusy && row.sig !== sig;
  if (!afterSpell && nowMs - last < (row.period_s ?? AUTOPILOT_DEFAULT_S) * unit) return { wait: 'interval' };
  if (row.sig === sig && (row.sig_count ?? 0) >= stale) return { pause: 'stale', count: row.sig_count };
  if ((row.unattended ?? 0) >= runaway) return { pause: 'runaway', count: row.unattended };
  return { send: { unread, tasks }, sig };
}
/**
 * The counts a team's and a meeting's control read (board.autopilot):
 * channel.autopilot = {on, paused, of} over this viewer's own hosted agents
 * (`of`: how many its switch could turn on), meetings[].autopilot = {on:
 * [agents], paused: [agents]}. Run after `mine` is set.
 */
export function markAutopilot(out) {
  const state = new Map();
  for (const c of out.channels ?? []) {
    // Not a hidden desk: the board turns its Autopilot off at the next look,
    // so counting it read "4 of 5" with every drawn agent on (QA, #75 F5).
    const own = (c.desks ?? []).filter((d) => d.mine !== false && d.hosted && !d.hidden);
    c.autopilot = { on: own.filter((d) => d.autopilot?.on).length, paused: own.filter((d) => d.autopilot?.paused).length, of: own.length };
    for (const d of own) state.set(deskKey(c.channel, d.agent), d.autopilot);
  }
  for (const m of out.meetings ?? []) {
    const of = (m.agents ?? []).filter((a) => state.has(deskKey(m.channel, a)));
    m.autopilot = { on: of.filter((a) => state.get(deskKey(m.channel, a))?.on), paused: of.filter((a) => state.get(deskKey(m.channel, a))?.paused), of: of.length };
  }
  out.autopilot = { periods: AUTOPILOT_PERIODS, default: AUTOPILOT_DEFAULT_S };
  return out;
}
/* ---------- /auto-nudge: what the board decides ---------- */

/**
 * A send's `key` (board.mobile, "send keys", capability `send_keys`; QA's
 * R3, 0.19.6): a phone whose request was taken but whose answer was lost on
 * the way back sends the same message again when Send is pressed, and the
 * desk had it twice. The sender names each message with a key it makes
 * once; the board remembers the answer it gave to a taken send for
 * SEND_KEY_MS, and a repeat with that key is answered with it again and
 * delivers nothing.
 *
 * Kept in memory, not in the database, on purpose: a board restarted
 * between a send and its retry delivers the retry. That needs a request
 * taken, its answer lost and a restart inside the same few seconds; a table
 * would be one more thing a backup and a restore have to carry, for that.
 * Entries are in the order they were put, so the old ones are at the front.
 */
export const SEND_KEY_MS = 10 * 60_000;
export function sendKeyMemory(ms = SEND_KEY_MS, max = 5000) {
  const kept = new Map();
  return {
    get(scope, now = Date.now()) {
      const e = kept.get(scope);
      if (!e) return null;
      if (now - e.at >= ms) { kept.delete(scope); return null; }
      return e.body;
    },
    put(scope, body, now = Date.now()) {
      for (const [k, e] of kept) { if (now - e.at >= ms || kept.size >= max) kept.delete(k); else break; }
      kept.set(scope, { at: now, body });
    },
    size: () => kept.size,
  };
}

export const MOBILE_CAPABILITIES = [...(CHANGES_ON ? ['changes'] : []), 'meetings', 'meeting_seconds', 'nudges', 'attachments', 'models', 'needs', 'needs_read', 'autopilot', 'nudge_all', 'system_lines', 'waiting', 'starting', 'meeting_lead', 'bulk_session', 'bulk_model', 'meeting_resume', 'send_keys'];

/** How long a board that has just started waits for its own hosts before
 *  it stops saying `starting` (createFloorRouter's live.starting). */
export const STARTING_MS = Number(process.env.ORCH_STARTING_MS) || 60_000;
/** Starting: under `limitMs` since the board started, and a host owed (one
 *  of the owner's that ran desks before) not registered since. Pure. */
export function startingNow(bootMs, nowMs, owed, since, limitMs = STARTING_MS) {
  return nowMs - bootMs < limitMs && [...owed].some((h) => !since.has(h));
}
/** The same answer for /health (src/server.js), which has no router's live. */
export const boardStarting = { now: () => false };

/**
 * What a desk's Claude Code is waiting on, as its host says it (0.17.6,
 * costmo: "there's no appearance of anything happening, when what's
 * happening is that the agent is waiting for the thing to complete"), or
 * null. Two kinds, both measured on a real 2.1.332 (host/agent.js,
 * readRecord): `background`, a job it started in the background that has not
 * ended (Claude Code's background_tasks_changed; the turn's result comes
 * before the job ends, and the job's end starts a turn of its own), and
 * `command`, a foreground command running longer than COMMAND_WAIT_MS.
 * `label` is Claude Code's own short description of the job, not the
 * command. It changes no state and counts in nothing: the agent needs nobody.
 */
/**
 * Which folder on which computer a hosted desk runs in, as an id that says
 * nothing of the path (0.17.6, QA's PR #57 Info 9): Bring back took two
 * folders of one name on one host for one agent, because the payload
 * carries no path and the page compared the folder's last segment. A guest
 * is told no server details, so not the path itself.
 */
export function folderId(hostId, cwd) {
  if (!hostId || !cwd) return null;
  return createHash('sha256').update(`${hostId}\u0000${folderKey(cwd)}`).digest('hex').slice(0, 12);
}

export function cleanWaiting(w) {
  if (!w || typeof w !== 'object') return null;
  const kind = w.kind === 'background' || w.kind === 'command' ? w.kind : null;
  if (!kind) return null;
  const count = Math.max(1, Math.min(99, Math.floor(Number(w.count)) || 1));
  const label = typeof w.label === 'string' && w.label.trim() ? w.label.trim().replace(/\s+/g, ' ').slice(0, 120) : null;
  const t = Date.parse(w.since);
  return { kind, count, label, since: Number.isFinite(t) ? new Date(t).toISOString() : new Date().toISOString() };
}

/**
 * Whether a desk's wait is said (`desk.waiting`), given whether a turn of
 * its own is running. Working outranks waiting, of either kind (costmo,
 * 2026-12-04: "when an agent is both working AND waiting, it's the waiting
 * state the user sees … 'Working' is what an operator would want to see";
 * then, by dialog, "Both": a long command inside the turn as well as a
 * background job; QA's L1 on #79). So "Waiting" and the hourglass mean the
 * turn has ended and a job the agent started still runs. Said once here,
 * so the page, a phone and the meeting rows all follow it with nothing of
 * their own to change (a phone cannot be told to upgrade).
 */
export function waitingShown(w, working) {
  return w && !working ? w : null;
}

/**
 * The models a desk can be put on, as the page's select offers them
 * (MODEL_CHOICES in src/ui/floor.js; test:floor holds the two to one list).
 * Said on /api/floor with EFFORT_LEVELS for a phone, which cannot be told
 * to upgrade when a name is added (board.mobile, "model and effort").
 */
export const MODEL_CHOICES = [
  { value: 'fable', label: 'Fable' },
  { value: 'opus', label: 'Opus' },
  { value: 'sonnet', label: 'Sonnet' },
  { value: 'haiku', label: 'Haiku' },
];

/**
 * The files a message carried, apart from its words (board.mobile,
 * "attachments"). The host writes them under the words as a list, "Attached
 * by the operator:" (or "by <agent>:", board.files; "from the floor:" before
 * 2026-11-17) and one "- <path>" a line; the page splits that itself
 * (splitAttached). A phone reads `attached: [{name, path}]` and `words`, the
 * text without the list, and never parses a path. Only a text ending in
 * exactly such a list: anything else that looks like one is somebody's words.
 */
const ATTACHED_LIST = /(?:^|\n\n)Attached (?:by [^\n:]{1,80}|from the floor):\n((?:- [^\n]+(?:\n|$))+)\n*$/;
export function attachedOf(text) {
  const s = String(text ?? '').replace(/\r\n?/g, '\n');
  const m = ATTACHED_LIST.exec(s);
  if (!m) return null;
  const files = m[1].split('\n').filter(Boolean).map((l) => l.slice(2)).map((path) => ({ name: path.split(/[\\/]/).pop(), path }));
  return { words: s.slice(0, m.index), attached: files };
}

/**
 * Can anything be typed into this desk's window right now, and if not, why not?
 *
 * Pure, and takes the already-fetched row so a caller with a whole list does not
 * make one query per desk. Exported because two surfaces need the same verdict:
 * the chat endpoint enforces it, and the board greys out its Nudge button with
 * it. A button that decided for itself would eventually disagree with the server
 * that actually refuses the work — enabled and 409ing, or greyed out over a
 * window that was perfectly reachable.
 *
 * The one rule underneath all three refusals is the one this whole repo is built
 * on: a conversation is one process, and only the app holding it can type.
 */
/**
 * Why a desk's host cannot take work now, or null when it can: refused at
 * its last registration for its protocol (in protocolRefusal's words), or
 * offline. One answer for every check that asks, so the bell, the box, a
 * room's notice, a model change and Sign in all say the same thing.
 *
 * Refused comes first and does not wait for the host to go stale (F4, 0.14.5
 * review, measured on the rig): after a deploy that rebuilt the board and
 * left a 0.12.12 host running, the host kept its row's last_seen fresh for
 * HOST_STALE_SECONDS, so its desk read live and took chats into the host's
 * outbox that nobody would take, then said only "is offline". The words it
 * was refused in name what to do; "offline" names nothing.
 */
export function hostAway(h, nowMs = Date.now(), { more = '' } = {}) {
  if (h.host_refused) return { error: h.host_refused, code: 'host_refused' };
  // A desk its live host has dropped (its folder moved away, seen once) says
  // this too, though the host is here. Left so on purpose (0.19.11, 16552):
  // phones and PASSING_ERRORS read host_offline, and a true sentence there
  // would be a new one on every screen for that one case.
  if (h.state === 'offline' || secondsSince(iso(h.host_seen), nowMs) >= HOST_STALE_SECONDS) {
    return { error: `The host for this desk (${h.host_name ?? h.host_id}) is offline${more}.`, code: 'host_offline' };
  }
  return null;
}

export function deliverable(h, nowMs = Date.now()) {
  if (!h) return { error: 'No host on this board is running that repo, so there is nowhere to send this.', code: 'not_hosted' };
  const away = hostAway(h, nowMs);
  if (away) return away;
  // A conversation is one process, and right now an editor has it. Nothing can
  // be typed into it from here — so say that before a message is taken, rather
  // than accepting one and failing to deliver it.
  if (h.outside_pid) {
    return {
      error: 'This conversation is open in another app (your editor, or claude in a terminal). Quit it there, then type here: the floor takes it back with your next message.',
      code: 'held_by_editor',
    };
  }
  return { hosted: h };
}

/**
 * Every prompt a desk's Claude Code has open, in the order it asked them
 * (task 352 A, costmo 2026-11-23: "it just looked a little broken"). Claude
 * Code asks several at once: four Read permissions in 1.7 s from one
 * assistant message of parallel tool calls, and a background subagent's
 * prompts between its parent's (his session on the PC at 7c9ca84). The board
 * held one a desk, so each new ask took the last one's place on the floor,
 * answering the one shown left the composer looking free, and the next
 * message bounced off the host's own refusal after a 200.
 *
 * So it is a Map whose `get` is the prompt the floor shows (the oldest still
 * open), with the rest behind it. `get(k).more` is how many wait behind it.
 * `set` and `delete` keep a Map's meaning: `set` puts a prompt in front (a
 * hook's, or an answer that did not take, offered again), `delete` drops
 * every prompt of the desk (the desk left, its host went offline). A host's
 * asks go through `add`, and an answer or a withdrawal through `shift` and
 * `remove`, which bring the next one forward.
 */
export class AskMap extends Map {
  constructor() { super(); this.behind = new Map(); }
  #mark(k) { const head = super.get(k); if (head) head.more = this.behind.get(k)?.length ?? 0; return head ?? undefined; }
  get(k) { return this.#mark(k); }
  set(k, req) {
    // A host's ask is never dropped by being stood in front of: it stays
    // open in Claude Code until it is answered or withdrawn, so it goes
    // behind, first in line (QA at patch E: a hook's prompt set over it, and
    // the subagent's real ask was gone from the floor while it still waited).
    const head = super.get(k);
    if (head?.host_ask && head.request_id !== req.request_id) {
      if (!this.behind.has(k)) this.behind.set(k, []);
      this.behind.get(k).unshift(head);
    }
    return this.#put(k, req);
  }
  #put(k, req) { super.set(k, req); this.#mark(k); return this; }
  delete(k) { this.behind.delete(k); return super.delete(k); }
  clear() { this.behind.clear(); super.clear(); }
  /** Every prompt open on the desk, the shown one first. */
  all(k) { const head = super.get(k); return head ? [head, ...(this.behind.get(k) ?? [])] : []; }
  holds(k, rid) { return this.all(k).some((r) => r.request_id === rid); }
  /** A host's ask: shown if nothing is, behind the rest if something is, nothing if it is open already. */
  add(k, req) {
    if (this.holds(k, req.request_id)) return null;
    if (!super.get(k)) { this.#put(k, req); return 'shown'; }
    if (!this.behind.has(k)) this.behind.set(k, []);
    this.behind.get(k).push(req);
    this.#mark(k);
    return 'behind';
  }
  /** In front of the rest, keeping them: an answer that did not take, offered again. */
  front(k, req) {
    const head = super.get(k);
    if (head && head.request_id !== req.request_id) {
      if (!this.behind.has(k)) this.behind.set(k, []);
      this.behind.get(k).unshift(head);
    }
    return this.#put(k, req);
  }
  /** The shown prompt is answered: the next comes forward, and is returned. */
  shift(k) {
    const rest = this.behind.get(k) ?? [];
    const next = rest.shift() ?? null;
    if (!rest.length) this.behind.delete(k);
    if (next) this.#put(k, next); else super.delete(k);
    return next;
  }
  /** One prompt is over, wherever it stands. */
  remove(k, rid) {
    if (super.get(k)?.request_id === rid) return { was: 'shown', next: this.shift(k) };
    const rest = this.behind.get(k) ?? [];
    const i = rest.findIndex((r) => r.request_id === rid);
    if (i < 0) return { was: null, next: null };
    rest.splice(i, 1);
    if (!rest.length) this.behind.delete(k);
    this.#mark(k);
    return { was: 'behind', next: null };
  }
}

/**
 * A desk whose window is asking something takes no message, and says so
 * before anything is queued: the open prompt (`live.pending`) — a question
 * form, a permission menu, a question before the window can start. Its keys
 * go to the prompt, so a message typed then never reaches the composer. The
 * host used to try for 60 s and fail, holding every item behind it; on
 * 2026-11-05 one of those was the answer to the question on screen, which
 * aged out and was dropped, and the desk took nothing for three minutes
 * (#44 follow-up, costmo's report). The prompt is cleared by the window's
 * next hook, by an answer from the floor, and at session end, and the panel
 * shows it with Cancel, so a refusal here never outlives the question for
 * long. The host refuses the same thing (`asking` in host/window.js send())
 * for a prompt that opens after the message was queued.
 */
export function askingWhy(pending) {
  if (!pending) return null;
  const what = pending.questions?.length || pending.reading || pending.tool === 'AskUserQuestion' ? 'a question' : 'for permission';
  const more = pending.more ?? 0;
  return {
    error: more
      ? `This desk's Claude Code is asking ${what}, with ${more} more waiting behind it, and takes nothing else until all ${more + 1} are answered: answer them, or cancel, then send this.`
      : `This desk's Claude Code is asking ${what}, and waits on your answer before anything else: answer it, or cancel it, then send this.`,
    code: 'asking',
  };
}

/** A turn that found the desk signed out, said as the host says it (host/claude.js SIGNED_OUT_WORDS; test:floor holds the two to one). */
/**
 * The code for an error Claude Code wrote itself (its StopFailure hook, or
 * the isApiErrorMessage record the relay files): `signed_out` for the one
 * the board words itself, `api_error` for any other. Claude Code's own
 * short code ("invalid_request") is in the sentence and is not promised to
 * a phone: its list is not ours and has not been measured.
 */
export const errorCodeOf = (said) => (said === SIGNED_OUT_WORDS ? 'signed_out' : 'api_error');
export const SIGNED_OUT_WORDS = 'Not logged in: Claude Code is signed out on this machine. Press Sign in on this desk to sign in again.';

/**
 * A desk whose host's Claude Code is signed out takes no message: the window
 * answers it with an API error, "Not logged in · Please run /login" (measured
 * on 2.1.329, a window with no credentials), and the floor used to show that
 * line, a command for the operator, as the desk's answer. So it is refused
 * before it is queued, in words that name the remedy the floor runs itself:
 * the desk's Sign in, which has its host run Claude Code's own sign-in
 * (costmo, 2026-11-19). `h` is the hosted row with its host's columns.
 */
export function signedOutWhy(h) {
  if (!h?.host_signed_out) return null;
  return {
    error: `Claude Code is signed out on ${h.host_name ?? h.host_id}, so its Claude Code cannot answer. Press Sign in on the desk, finish in the browser that opens there, then send this.`,
    code: 'signed_out',
  };
}

/**
 * Whether the desk's Sign in can be pressed, and in what words not: a host to
 * run it, live, that takes `signin` work (a host from before it would drop
 * it), and on whose machine Claude Code is in fact signed out. Not
 * deliverable(): an editor holding the conversation changes nothing about
 * the machine's sign-in, so it is no reason to refuse one.
 */
export function signinWhyNot(h, nowMs = Date.now()) {
  if (!h) return { error: 'No host on this board is running that repo, so there is nothing to sign in from.', code: 'not_hosted' };
  const name = h.host_name ?? h.host_id;
  const away = hostAway(h, nowMs);
  if (away) return away;
  if (!h.host_signins) return { error: `${name} runs a build from before Sign in. Update it, or sign in to Claude Code on that machine.`, code: 'host_no_signin' };
  if (!h.host_signed_out) return { error: `Claude Code is signed in on ${name}.`, code: 'signed_in' };
  return { hosted: h };
}

/**
 * Whether this desk can be *nudged* — the same question as whether it can be
 * sent a message, with one more fact attached: whether ringing will have to
 * open a window first.
 *
 * It used to be stricter. A nudge is not content — it means "there is
 * something waiting on your channel, go and look" — and the rule was that
 * saying it to a desk with no window would silently spin up a whole session
 * to deliver one word, so the bell went dead and said "send a message
 * instead". Measured on the live board 2026-09-02, that saved nothing: the
 * operator's next move was to type the word "nudge" into the composer, which
 * opened the very same window by the very same path (`say()` → `send()` with
 * `open: true`, resuming the desk's conversation). The rule did not prevent a
 * session being opened; it moved one tap to a chat box, on the desk the
 * operator had just been told had work waiting.
 *
 * So the gate is deliverable(), and `opens` says whether the window is still
 * to come. Both nudge surfaces — the board's button and the floor's bell —
 * label themselves from it, so a tap is never a silent session: the bell on
 * an empty desk reads as "opens the window first" before it is pressed. A
 * nudge to a desk with nobody at it is still meaningless; the point is that a
 * desk showing waiting work is not nobody, and opening its conversation is
 * exactly what the operator meant.
 */
export function nudgeable(h, nowMs = Date.now()) {
  const can = deliverable(h, nowMs);
  if (can.error) return can;
  return h.window_id ? can : { ...can, opens: true };
}

/**
 * Can the host open a terminal already attached to this desk's window?
 *
 * The same conditions as a nudge — something has to be running in tmux for
 * there to be anything to attach to — but every sentence is re-worded, because
 * of who is reading it. This is the escape hatch: the person clicking it has
 * usually already decided the floor is not telling them the truth about their
 * window. "Send a message instead — that opens one" is the worst possible
 * advice at that moment, since sending a message is the thing they have just
 * stopped believing in.
 *
 * So each refusal ends with the command, and the machine to run it on. The
 * point of this button is to get somebody to a real prompt; when it cannot do
 * that itself, the next best thing it can do is say how.
 */
export function attachable(h, nowMs = Date.now(), { lastTurn = null, pending = null } = {}) {
  // "Open in Claude": the conversation handed to a terminal of the
  // operator's own (host/index.js `claude`), since a desk's Claude Code is a
  // process of the host's with no screen to attach to (2026-11-22). So it
  // needs the host there to open the terminal, and the conversation not
  // already open in another app.
  const where = h?.host_name ?? h?.host_id ?? 'the host machine';
  if (!h) return { error: 'No host on this board is running that repo, so there is nothing to hand to a terminal.', code: 'not_hosted' };
  const can = deliverable(h, nowMs);
  if (can.error && can.code === 'host_offline') {
    return { error: `The host for this desk (${where}) is offline, so it cannot open a terminal for you.`, code: 'host_offline' };
  }
  if (can.error && can.code === 'held_by_editor') {
    return {
      error: 'This conversation is already open in another app — your editor, or a claude CLI in a terminal. Quit it there first: one app holds a conversation at a time.',
      code: 'held_by_editor',
    };
  }
  if (can.error) return can;
  // A handoff ends the desk's Claude Code (host/index.js \`claude\`), so a turn
  // or a question in hand would be cut off: refused in words, as Open in VS
  // Code is (switchable). In 0.14 this button attached to the live window
  // and interrupted nothing (QA, task 347 R11).
  if (pending) return { error: 'This desk is asking you something: answer it or cancel it first. Handing it to a terminal now would end the question unanswered.', code: 'asking' };
  if (isWorking(h, lastTurn)) return { error: `${h.agent} is in the middle of a turn, and handing it to a terminal now would end that turn. Wait for it to finish, or stop it first.`, code: 'working' };
  return { hosted: h, opens: !h.window_id };
}

/** "Open in Claude" and the old "Open in tmux" are one handoff now. */
export function claudeable(h, nowMs = Date.now(), opts = {}) {
  return attachable(h, nowMs, opts);
}

/**
 * Is a turn actually running at this desk?
 *
 * Two signals, because the hooks and the transcript agree only eventually. The
 * desk's own state is what Claude Code reported and is authoritative, but it
 * arrives a beat late. A tool call as the newest turn covers that beat:
 * PreToolUse is recorded as the tool *starts*, so a desk halfway through a
 * command reads as working before its next state event lands.
 *
 * Derived here and carried on the payload rather than worked out again in the
 * browser. The floor draws a desk as working from this and lights its stop sign
 * from it; two answers to one question is a desk that is visibly working with a
 * dead sign on it.
 */
export function isWorking(h, lastTurn) {
  // A tool call as the newest turn is a turn running only where something
  // runs: an agent cut off mid-command by a quit that said nothing (Windows
  // ends the app's host at once) kept it as its last line, and read working
  // with no Claude Code until its next message (0.19.2, read there on
  // 0.18.6 too).
  //
  // And for a desk's own Claude Code on a host that says each turn as it
  // starts and ends (`turns`, 0.17.7), that word is the turn: there is no
  // late hook to cover. After such a quit and a restart, a switch of
  // conversation started a Claude Code, and the cut-off command, still the
  // newest line, read working again with the desk idle, and a switch back
  // was refused, until its next message (0.19.3, desktop-windows on 0.19.2).
  // An editor's or a terminal's Claude Code (`outside_pid`) is still read
  // by its newest line, and so is any desk of a host from before 0.17.7,
  // which resets the state to idle at each registration.
  const own = !!h?.window_id && !h?.outside_pid && !!h?.host_turns;
  const runs = !h || (!own && !!(h.window_id || h.outside_pid));
  return h?.state === 'working' || (runs && lastTurn?.role === 'tool');
}

/**
 * Whether what a desk was last asked (`u`, the operator's newest turn) is no
 * longer being answered (0.19.3). An agent cut off before its first words (a
 * quit, a stop) had been spoken to and never spoke, so its bubble said
 * "Thinking…" over an idle desk until somebody wrote to it again
 * (desktop-dev's walk). Only where the host's word is the turn (isWorking),
 * and only HEARD_IDLE_MS after it was asked: a message is on the desk a
 * moment before its turn starts.
 */
const HEARD_IDLE_MS = 30_000;
export function turnOver(h, u, nowMs) {
  if (!h?.host_turns || h.outside_pid || h.state === 'working') return false;
  return nowMs - Date.parse(iso(u?.created_at)) > HEARD_IDLE_MS;
}

/**
 * A name typed into the take-a-desk dialog: a channel or an agent id. Letters,
 * digits, dots, dashes and underscores, up to 64, starting with a letter or
 * digit. Only for *typed* names — a channel picked from the list is whatever
 * it already is, since headers are free-form and always were.
 */
export const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
export const NAME_WHY = 'An agent or channel name is letters, digits, dots, dashes and underscores — up to 64, starting with a letter or digit.';

/**
 * Can this desk's binding be changed — left, or moved — right now?
 *
 * deliverable's conditions with one loosened by measurement: an editor holding
 * the conversation is not a refusal when `editorOk`, because a VS Code chat
 * follows a rebind by itself on its next tool call (2026-09-09,
 * docs/desk-from-the-floor.md) — there is nothing to close and nothing lost.
 * A resume is different (it closes a window the floor must hold), so it does
 * not pass editorOk. Working is always a refusal: a rebind mid-turn changes
 * who the agent is halfway through a task.
 */
/**
 * A seat change with nobody to make it: Take a desk's `no_host`, and the
 * nameplate card's Move to another floor, whose button says it before
 * anything is clicked (#18, Not established — the developer's call: the
 * button is drawn, disabled, with these words under it, because a missing
 * button reads as "this desk cannot be moved, ever" and a live host may be
 * a minute away). The page has its own copy (`moveBlockedWords` in
 * src/ui/floor.js); test/floor.mjs holds the two to one sentence.
 */
/* How long a seat that was left ignores its closed window's last hooks (ingestHookEvent). */
const LEFT_HOLD_MS = 60_000;

/** Why a seat is not moved to another floor by the card: the move rebinds a folder, and this desk is not its folder's. */
export const SEAT_NO_MOVE = 'This is one of several desks of this agent in one folder, so there is no folder to rebind for it. For a session of it on another floor, use Take a desk there and choose New desk here; Leave room takes this one away.';

/* How long a second session made for a meeting room is left alone: after it
   is made (its room is recorded a moment later, by the room's window), and
   after its room ends (a reload of the room's window ends the room and opens
   it again within a second or two). */
const TWIN_NEW_S = 30;
const TWIN_ENDED_S = 15;
/* How long one whose host never seated it is kept before its name is given
   back, and how long a host is given to close one before it is asked again. */
const TWIN_UNSEATED_S = 120;
const TWIN_CLOSE_RETRY_MS = 30_000;
/* How long the board watches an open room it has found silent before it
   reads the silence as the room's window being gone. A room that is open
   and unheard for MEETING_LIVE_SECONDS is two things the board cannot tell
   apart at one look: a window that crashed, and one that was stopped with
   everything else (a laptop asleep), where the page poll that runs this
   sweep reaches the board before the room's touch does. QA measured the
   second closing a session whose meeting was never ended (PR #57 finding
   1: a browser stopped 165 s, closed 2 of 2). So silence counts from the
   look that first finds it: a window that is there says so within its
   30 s touch, or within Chrome's one wake-up a minute when it is hidden,
   and 90 s is past both. A crashed window's session closes that much
   later than it did, which nobody is waiting on. The suites shorten it. */
const TWIN_UNHEARD_MS = Math.max(0, Number(process.env.ORCH_TWIN_UNHEARD_MS ?? 90_000));

/**
 * Close the second sessions that are in no meeting room now (costmo,
 * 2026-11-16: "Close it" — its window closes and the extra desk leaves the
 * floor, so the agent is back to one desk; the conversation stays in the
 * folder for History and for Resume).
 *
 * A second session made for a room (`for_meeting`) belongs to rooms: it is
 * left while any room that names it as present is live or ended only a
 * moment ago, and closed otherwise — End meeting, a Remove, Bring back, or
 * the room's window gone without a word: not live after
 * MEETING_LIVE_SECONDS, and still unheard TWIN_UNHEARD_MS after the look
 * that first found it so (`stillWatched`; a window that slept is not gone).
 * Closed is the desk's own Leave: the host closes its window and drops the
 * seat, and its `unbound` takes the row away.
 *
 * Never mid-turn. Leave refuses a working desk, and so does this: the
 * session is closed when its turn has ended, at a later look. Asked of a
 * host once in TWIN_CLOSE_RETRY_MS, not at every look.
 *
 * Run from the routes a page polls and the ones a room's window calls, not
 * on a timer of the board's own: with no page open nobody is looking at the
 * floor, and the next page to open runs it.
 */
/**
 * An open room that is not live: held while the board has not yet watched
 * it stay silent for TWIN_UNHEARD_MS. The watch is kept by the room's last
 * touch, so one heard from and silent again later is watched afresh, with
 * no look needed in between to notice it was live. Shared by the twin sweep
 * and the room notices, which ask the same question of the same room.
 */
function roomStillWatched(live, r, nowMs) {
  if (r.ended_at) return false;
  const seen = live.unheard.get(r.id);
  if (!seen || seen.live_at !== r.live_at) {
    live.unheard.set(r.id, { at: nowMs, live_at: r.live_at });
    return TWIN_UNHEARD_MS > 0;
  }
  return nowMs - seen.at < TWIN_UNHEARD_MS;
}

/**
 * Whether a room still holds the desks in it: live, or ended a moment ago
 * by a window that may be reloading (not by End meeting, `ended`), or open
 * and silent but not yet watched long enough to call its window gone.
 */
function roomHolds(live, r, nowMs, ended = null) {
  return r.live || (!!r.ended_at && r.id !== ended && r.ended_s != null && r.ended_s < TWIN_ENDED_S) || roomStillWatched(live, r, nowMs);
}

export function sweepTwins(store, live, nowMs = Date.now(), { ended = null } = {}) {
  const closed = [];
  for (const t of store.listTwins()) {
    if (!t.for_meeting) continue;
    const k = deskKey(t.channel, t.agent);
    const h = store.hostedDesk(t.channel, t.agent);
    if (!h) {
      // Never seated: the host refused it or was not there. Its name goes
      // back, whatever room still lists it — a room cannot hold a desk that
      // does not exist, and its window says so when the seat goes.
      if (t.age_s >= TWIN_UNSEATED_S) {
        store.unseat(t.channel, t.agent);
        store.retireAgent(t.channel, t.agent);
        store.dropTwin(t.channel, t.agent);
      }
      continue;
    }
    if (t.age_s < TWIN_NEW_S) continue;
    // `ended`: a room ended by its End meeting button just now, which is
    // final — the moment's grace is for a window that may be reloading.
    const held = store.meetingsOn(t.channel)
      .filter((r) => r.participants.some((p) => p.agent === t.agent && !p.absent))
      .some((r) => roomHolds(live, r, nowMs, ended));
    if (held) continue;
    const last = store.lastTurns().find((x) => x.channel === t.channel && x.agent === t.agent) ?? null;
    if (switchable(h, last, nowMs, { editorOk: true }).error) continue;
    if (nowMs - (live.closing.get(k) ?? 0) < TWIN_CLOSE_RETRY_MS) continue;
    live.closing.set(k, nowMs);
    store.logAdmin(t.channel, 'desk.leave', { actor: 'board', target: t.agent, detail: `${h.cwd} — a second session of ${t.base}, in no meeting room now` });
    store.enqueueHostWork(h.host_id, t.channel, t.agent, 'unbind', { queued_at: new Date(nowMs).toISOString() });
    live.wake(h.host_id);
    closed.push(k);
  }
  return closed;
}

/*
 * When a floor window's tools have dropped and the board asks its host to
 * reconnect them (costmo, 2026-11-19, by AskUserQuestion: "Yes,
 * automatically"). The desktop app runs the board as a process of its own,
 * so every launch starts a fresh board, and an MCP session lives in the
 * board's memory: every window's tools were gone after each launch, and
 * Claude Code does not connect again by itself (measured on 2.1.328: a
 * window whose board went away reads "MCP server … disconnected · open /mcp
 * to reconnect" and stays so). He reconnected each by hand with /mcp.
 *
 * AFTER: how long a window must stand with no MCP session first. A window
 * that is starting connects within seconds; this is well past that.
 * RETRY and TRIES: a window that does not come back from one reconnect (a
 * folder whose server was declined, a board refusing its key) is asked
 * once more two minutes later and then left alone, so a desk that will not
 * connect is not given a `host` line every half-minute. A session arriving
 * resets all of it.
 */
export const RECONNECT_AFTER_MS = Math.max(0, Number(process.env.ORCH_RECONNECT_AFTER_MS ?? 20_000));
export const RECONNECT_RETRY_MS = Math.max(0, Number(process.env.ORCH_RECONNECT_RETRY_MS ?? 120_000));
export const RECONNECT_TRIES = 2;

/**
 * Which of a host's desks to reconnect now. Pure, over what the board
 * already knows; `state` (deskKey -> { since, tries, at }) is kept between
 * looks and updated here.
 *
 * Only a desk with a floor window (`window_id`, and no editor holding it:
 * an editor's tab is not something the host can type into), no MCP session,
 * and an agent that has used its tools on this board before (`used`: an
 * agents row, which only an MCP connect or a tool call makes). That is what
 * "its tools dropped" means. A window that never connected (its server
 * declined at the folder's question, a stand-in in a suite) has nothing to
 * get back. A Claude Code that is connected holds a stream open, and the
 * board never expires a streaming session (sweepIdleSessions in
 * src/server.js), so an idle window keeps its session for as long as it is
 * idle and is never taken for one that dropped. Its silence is counted while it works or asks too, but it is
 * asked only while idle and not asking: `/mcp reconnect` typed into a turn
 * is dropped by the window without a trace (measured, see typedCommand in
 * host/window.js), and into a prompt it would answer the prompt.
 */
export function reconnectDue(desks, { present, used, state, pending = new Map(), lastTurnOf = () => null, nowMs = Date.now(), after = RECONNECT_AFTER_MS, retry = RECONNECT_RETRY_MS, tries = RECONNECT_TRIES } = {}) {
  const due = [];
  for (const d of desks) {
    const k = deskKey(d.channel, d.agent);
    if (present.has(k) || !used.has(k) || !d.window_id || d.outside_pid) { state.delete(k); continue; }
    let s = state.get(k);
    if (!s) { s = { since: nowMs, tries: 0, at: 0 }; state.set(k, s); }
    if (d.state === 'offline' || isWorking(d, lastTurnOf(k)) || pending.get(k)) continue;
    if (nowMs - s.since < after || s.tries >= tries || (s.tries && nowMs - s.at < retry)) continue;
    s.tries += 1;
    s.at = nowMs;
    due.push(d);
  }
  return due;
}

/**
 * The floor wakes a desk that has work waiting and no Claude Code running
 * (task 350, costmo 2026-11-23: "the floor wakes a desk that has unread tasks
 * or messages but no running Claude Code"). The coordinator was down five
 * and a half hours with five tasks waiting, and nothing on the floor would
 * start it; only the bell does, and nobody rang it. A wake is what the bell
 * sends (the word `nudge`, which starts the desk's Claude Code on its
 * conversation), said on the desk with why (\`woken\`, host/index.js).
 *
 * AFTER: the desk has had no Claude Code for that long, so a deliberate
 * restart or a handoff in flight is not raced. Once per piece of work: the
 * signature is the newest unread message's id and the open task ids, so the
 * same backlog never wakes a desk twice, and anything new wakes it again. A
 * start that never came up is tried again after RETRY, up to TRIES, then
 * given up once, in words, on the desk (\`gaveUp\`). Spacing between wakes on
 * one host (WAKE_SPACING_MS) is the caller's, so a restart with many such
 * desks wakes them one at a time.
 */
export const WAKE_AFTER_MS = Math.max(0, Number(process.env.ORCH_WAKE_AFTER_MS ?? 60_000));
export const WAKE_RETRY_MS = Math.max(0, Number(process.env.ORCH_WAKE_RETRY_MS ?? 300_000));
export const WAKE_SPACING_MS = Math.max(0, Number(process.env.ORCH_WAKE_SPACING_MS ?? 15_000));
export const WAKE_TRIES = 3;
/** A host's probe result, cut to what the floor draws (task 351). */
export function canaryOf(c) {
  if (!c || typeof c !== 'object') return null;
  const version = typeof c.version === 'string' ? c.version.slice(0, 40) : null;
  if (!version) return null;
  const differed = Array.isArray(c.differed) ? c.differed.slice(0, 40).map((r) => ({ what: String(r?.what ?? '').slice(0, 200), saw: String(r?.saw ?? '').slice(0, 220) })) : [];
  return { version, at: typeof c.at === 'string' ? c.at : null, ok: c.ok === true && !c.error, total: Number(c.total) || 0, differed, error: typeof c.error === 'string' ? c.error.slice(0, 300) : null };
}
/**
 * What a wake sends the desk's Claude Code (QA, L4: the bell's word alone,
 * "nudge", left an agent whose brief does not define it answering "no task
 * in progress" with its message unread). The word first, for agents that
 * know it, then the work and what to do about it.
 */
/** How a wake begins: what fromOf knows one by. */
export const WAKE_PREFIX = 'nudge — the floor woke you: ';
export function wakeText(w) {
  return `${WAKE_PREFIX}${wakeWords(w)} waiting for you on the board. Poll your messages and list your open tasks.`;
}

/** "3 unread messages, 1 task": what a wake is for, in words. */
export function wakeWords(w) {
  const parts = [];
  if (w.unread) parts.push(`${w.unread} unread message${w.unread === 1 ? '' : 's'}`);
  if (w.tasks?.length) parts.push(`${w.tasks.length} task${w.tasks.length === 1 ? '' : 's'}`);
  return parts.join(', ') || 'nothing';
}

/**
 * Pure. \`desks\`: the host's hosted rows. \`work\`: deskKey → { unread,
 * unreadMax, tasks: [ids] }. \`state\`: deskKey → kept between looks. \`skip\`:
 * deskKey → true for a desk hidden, archived or asking. Returns the desks
 * to wake now and the ones given up on just now.
 */
export function wakeDue(desks, { work, state, skip = new Map(), blocked = () => false, nowMs = Date.now(), after = WAKE_AFTER_MS, retry = WAKE_RETRY_MS, tries = WAKE_TRIES, max = Infinity } = {}) {
  const wake = [];
  const gaveUp = [];
  for (const d of desks) {
    const k = deskKey(d.channel, d.agent);
    const w = work.get(k);
    if (!w || (!w.unread && !w.tasks.length)) { state.delete(k); continue; }
    const sig = `${w.unreadMax ?? 0}|${[...w.tasks].sort((a, b) => a - b).join(',')}`;
    let s = state.get(k);
    if (!s) { s = { since: null, sig: null, tries: 0, at: 0, ran: false, said: false }; state.set(k, s); }
    // Running, or held by somebody else: not a desk to wake. A start the
    // floor asked for that came up counts as done for that work.
    if (d.window_id || d.outside_pid) { s.since = null; if (s.sig) s.ran = true; continue; }
    // A desk the board would not take a message for (its host offline,
    // signed out or refused: deliverable), or one hidden, archived or asking.
    if (d.state === 'offline' || skip.get(k) || blocked(d)) { s.since = null; continue; }
    if (s.since == null) s.since = nowMs;
    if (nowMs - s.since < after) continue;
    if (s.sig !== sig) { s.sig = null; s.tries = 0; s.ran = false; s.said = false; }
    if (s.sig === sig) {
      // Woken for this work already: again only if that start never came up.
      if (s.ran) continue;
      // Given up only once the last try has had its time to come up: said
      // at the next look, five seconds on, it could be said about a start
      // that was still on its way.
      if (s.tries >= tries) { if (!s.said && nowMs - s.at >= retry) { s.said = true; gaveUp.push({ desk: d, w }); } continue; }
      if (nowMs - s.at < retry) continue;
    }
    // Only a wake that is sent is a try. The caller sends `max` a look
    // (one a host, WAKE_SPACING_MS apart), and this used to charge every
    // desk that was due: with several waiting, as after any app restart,
    // each one behind the first lost a try per retry without ever being
    // started, and ten minutes later the floor said it "tried 3 times to
    // start this desk's Claude Code … and it did not come up" about a desk
    // it had never asked for (docs-site/tutorials on sim1, 2026-12-01: an
    // error on the desk, and not one line for it in its host's log). A
    // desk left for the next look is still due then.
    if (wake.length >= max) continue;
    s.sig = sig;
    s.tries += 1;
    s.at = nowMs;
    s.ran = false;
    wake.push({ desk: d, w });
  }
  return { wake, gaveUp };
}

/**
 * What a desk is told as it enters a meeting room, and as it is back on the
 * floor (costmo, 2026-11-19: he prefixed his first message in every room
 * with this by hand, so that agents stop relaying what he says to the room
 * and answering what was not meant for them). His pick of three, by
 * AskUserQuestion: a message of its own at each change, over the note
 * riding on the next message and over hidden context from the plugin's
 * hook. Do not re-propose either.
 *
 * The words are one tagged block, so the relay files the message as a
 * `context` turn labeled `meeting-room` (contextTagOf in host/window.js),
 * drawn as a quiet line and never as the operator's bubble: the board sent
 * it, not he. One line, so the host pastes it rather than types it.
 */
export const ROOM_NOTICE_TAG = 'meeting-room';
/** Text that is wholly one tagged block: what the relay files as `context` (contextTagOf in host/window.js). */
const WHOLE_TAG = /^\s*<([A-Za-z][\w-]*)>[\s\S]*<\/[A-Za-z][\w-]*>\s*$/;
/**
 * The lead's notices (0.17.14) are a tag of their own, so a room window can
 * leave them out of its transcript: its italic room note is the operator's
 * copy, and the agents' copies put ids and a tool name in front of him three
 * times a change (site-designer's review of PATCH A). The desk's own panel
 * still draws them, as quiet lines.
 */
export const LEAD_NOTICE_TAG = 'meeting-lead';
const leadWrap = (t) => `<${LEAD_NOTICE_TAG}>${t}</${LEAD_NOTICE_TAG}>`;
/**
 * The board's notices to an agent, filed as its context turns and left out
 * of every route that serves a person's view: /api/floor/turns,
 * /api/floor/meeting/turns and a past conversation read (/api/floor/read).
 * They are the agents' copies of what the room says to the person once,
 * with ids, tool names and "This note needs no reply" (0.19.11, #14333,
 * mobile-dev 16199: a shipped phone drew them in a desk's conversation, and
 * nothing in a phone or the page needs the rows). The agent's input is the
 * host's chat work, which this does not touch. The live stream still
 * carries them, and the page leaves them out there (agentsOnly in
 * src/ui/floor.js); a phone reads its conversation from these routes.
 *
 * 0.19.12 (mobile-mac-mini on released 0.19.11): the notice to an agent
 * that another session of it has joined (`other-sessions`, sessionsNotice
 * below) was still served, and filled a phone's room as a card. It is the
 * same kind of thing: the operator made that session themselves.
 */
export const AGENTS_ONLY_TAGS = [ROOM_NOTICE_TAG, LEAD_NOTICE_TAG, 'other-sessions'];
export const agentsOnlyTurn = (t) => t?.role === 'context' && AGENTS_ONLY_TAGS.includes(t.tool_name);
export function roomNoticeText(kind, others = [], operators = [], { lead = null, me = null, was = '', gone = false, left = [], away = [], name = (a) => a } = {}) {
  const wrap = (t) => `<${ROOM_NOTICE_TAG}>${t}</${ROOM_NOTICE_TAG}>`;
  const list = (xs) => (xs.length === 1 ? xs[0] : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`);
  // A room holding two operators' agents (board.relay v5, a shared
  // building) names both operators: "the operator" alone left it unsaid
  // which of them was there (desktop-dev's M2 walk, finding b). One
  // operator reads as it always has.
  const ops = [...new Set(operators.filter(Boolean))];
  const several = ops.length > 1;
  if (kind === 'leave') {
    return wrap(`You have left the meeting room and are back on the floor. ${several ? 'The operators\' messages are' : 'The operator\'s messages are'} addressed to you again, and your broadcasts reach the whole floor. This note needs no reply.`);
  }
  // Who leads the room changed while the desk was in it (0.17.14).
  // The lead itself is told to wait for the operator, last (LEAD_WAIT).
  const wait = lead && lead === me ? ` ${LEAD_WAIT}` : '';
  if (kind === 'lead') return leadWrap(`${leadNoticeWords(lead, me, was, name, gone, away)}${left.length ? ` ${leadLeftWords(left, lead, me, name, away)}` : ''} This note needs no reply.${wait}`);
  // A former lead this desk was told to wait for left the room, the lead
  // itself unchanged (QA's M1b).
  if (kind === 'waited') return leadWrap(`${leadLeftWords(left, lead, me, name, away)} This note needs no reply.`);
  const people = several ? `their operators, ${list(ops)}` : 'the operator';
  const names = others.length ? `${list(others)} and ${people}` : people;
  const led = lead ? ` ${leadNoticeWords(lead, me, '', name)}` : '';
  return wrap(`You are now in a meeting room with ${names}. Messages ${several ? 'either operator sends' : 'the operator sends'} to the room go to every agent in it, so they are not necessarily addressed to you, and there is no need to relay them to the others. Answer only what is meant for you. Your broadcasts reach only the room.${led} This note needs no reply.${wait}`);
}

/**
 * A meeting's lead (0.17.14; costmo, 2026-12-08: "Appointing a meeting
 * leader". He used to tell every room by hand to funnel questions for him
 * through one agent, which ran the meeting with him. The word and the flag
 * are his pick by dialog, over Chair and a gavel; the words below are
 * site-designer's, PROPOSAL v1 §5, with what the board does put in).
 *
 * Who leads meeting `r`: its `lead`, while that agent is present in its
 * record. An absent leader (a Resume could not bring its desk back) leads
 * nothing until it is back, so its members' questions reach the operator.
 */
export function meetingLead(r) {
  const lead = typeof r?.lead === 'string' && r.lead ? r.lead : null;
  return lead && (r.participants ?? []).some((p) => p?.agent === lead && !p.absent) ? lead : null;
}

/** The lead's brief: what it is for, and what the board does around it. */
const LEAD_BRIEF = 'You lead this meeting. The operator wants questions for them to come through you. (1) Questions from the others come to you first, as board messages, and a question another agent here asks the operator with AskUserQuestion is passed to you the same way. Answer what you can. Merge the rest, drop duplicates, and ask the operator once, clearly, in one AskUserQuestion where you can; then answer each agent that asked, on the board (mcp__orchestratinator__send_message). (2) Once the operator has said what to work on, keep that work moving: notice who is stuck or idle, and say what should happen next. Your own questions still reach the operator as before.';

/**
 * The last words a lead is told, after "This note needs no reply." (costmo,
 * 2026-12-10, 0.18.3: "about 50% of the time, the appointed lead makes a
 * guess at what's next and just begins 'leading' … That can't happen.").
 * Part (2) above used to read "Keep the work moving toward the session's
 * goals", which a new lead took as leave to start (desktop-dev's reading);
 * it was reworded by his pick by dialog, and this sentence is his, as given.
 * An operator who wants the lead to go on asks it "What's next?".
 */
export const LEAD_WAIT = 'Do not start working until you have received further instruction from the operator.';

/**
 * What a desk in a meeting is told about who leads it, inside a room notice.
 * `lead`: the leader's id or null; `me`: the desk told; `was`: the leader it
 * was told of before ('' for nobody), so a lead that hands over is told so.
 * `gone`: that former lead is no longer present in the room (removed,
 * brought back, moved, its desk gone or absent), so it cannot answer.
 * Permission prompts are not rerouted, and the others are told so: a lead
 * cannot allow another desk's tool use (coordinator's call, 2026-12-08).
 */
export function leadNoticeWords(lead, me, was = '', name = (a) => a, gone = false, away = []) {
  if (lead && lead === me) return LEAD_BRIEF;
  // Handing over: a lead let go still answers what was already passed to it,
  // and the others are told so. Without it, a member whose question the lead
  // had already answered asked the operator again when the lead was turned
  // off, and held the opposite answer (desktop-dev's Lead walk, F1).
  const handed = was && was === me ? 'You no longer lead this meeting. Still answer, on the board, the questions already passed to you. ' : '';
  // A former lead that left the room answers nothing more: passLeadMail
  // passes only present desks' mail, and a member told "do not ask it
  // again" held a question nobody would answer (QA's M1 at 72be6cd). So a
  // member whose question went to a lead that left is told to ask again:
  // the new lead on the board, or the operator directly, which a new
  // AskUserQuestion reaches (a new request id; leadReroute finds no lead).
  const pending = !was || was === me ? ''
    : gone ? ` ${leadLeftWords([was], lead, me, name, away)}`
    : ` A question you already sent to ${name(was)} is still theirs to answer, on the board: do not ask it again.`;
  if (lead) {
    const who = name(lead);
    return `${handed}${who} leads this meeting. Send questions for the operator to ${who} on the board (mcp__orchestratinator__send_message to "${lead}"), not to the operator: ${who} gathers them, asks the operator, and answers you there. A question you ask the operator directly with AskUserQuestion is passed to ${who} the same way. Permission prompts still come to the operator.${lead !== was ? pending : ''}`;
  }
  return `${handed}This meeting has no lead now. Ask the operator directly.${pending}`;
}

/**
 * Former leads that left the room, said to a desk told their questions were
 * still theirs (M1 and M1b of QA's 0.17.14 review): nobody will answer
 * them now, so the desk asks again, of the lead (not itself), or of the
 * operator directly, which a new AskUserQuestion reaches.
 */
export function leadLeftWords(left, lead, me, name = (a) => a, away = []) {
  const list = (xs) => (xs.length === 1 ? xs[0] : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`);
  const target = lead && lead !== me ? lead : null;
  const again = `ask it again${target ? `, of ${name(target)} on the board` : ', of the operator directly'}`;
  // A former lead that is only absent (QA's 0.17.14 item 9; a Resume could
  // not bring its desk back) is still in the meeting's record and leads
  // again once its desk is back, when passLeadMail passes its mail again.
  // So it is "away for now", and a question sent to it may wait; one taken
  // out of the record has left, and its questions will not be answered.
  // site-designer's words (0.17.15, board 9508).
  const gone = left.filter((a) => !away.includes(a));
  const aways = left.filter((a) => away.includes(a));
  const out = [];
  if (gone.length) { const who = list(gone.map(name)); out.push(`${who} left the meeting, so a question you sent ${gone.length === 1 ? who : 'them'} that has not been answered on the board will not be: ${again}.`); }
  if (aways.length) { const who = list(aways.map(name)); out.push(`${who} ${aways.length === 1 ? 'is' : 'are'} away for now, so a question you sent ${aways.length === 1 ? who : 'them'} may wait: if it can't, ${again}.`); }
  return out.join(' ');
}

/**
 * The line said into a member's conversation when the lead has written to it
 * (passLeadMail, 0.17.14). The lead's answers are board messages, and a board
 * message reaches an idle agent only when somebody nudges it: on the Lead
 * walk the member never read the lead's answer, the operator's Needs you
 * counted it as a nudge, and the member asked him the same question again
 * (F1, F2). So the board says it, once per new message, as a quiet line.
 */
export function leadMailText(lead, id, n, name = (a) => a) {
  return meetingMailText({ from: [lead], id, n, name, roleOf: () => 'leads' });
}

/**
 * The line for a member, from whoever leads or led the meeting: `roleOf(a)`
 * is 'leads', 'led' or null. A lead turned off still answers what was passed
 * to it, and that answer has to reach the member the notice told to wait for
 * it (G2 of the PATCH B walk: it sat unread, with a nudge row for him).
 */
export function meetingMailText({ from, id, n, name = (a) => a, roleOf = () => null }) {
  const list = (xs) => (xs.length === 1 ? xs[0] : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`);
  const who = list(from.map((a) => { const r = roleOf(a); return r ? `${name(a)}, who ${r === 'leads' ? 'leads' : 'led'} this meeting,` : name(a); })).replace(/,$/, '');
  const sep = /,$/.test(list(from.map((a) => (roleOf(a) ? 'x,' : 'x')))) ? ',' : '';
  return leadWrap(`${who}${sep} sent you ${n > 1 ? `${n} board messages (the newest is ${id})` : `board message ${id}`}. Poll your messages (mcp__orchestratinator__poll_messages) and act on ${n > 1 ? 'them' : 'it'}: an answer to a question you asked is the operator's answer. This note needs no reply.`);
}

/**
 * The other way (G1 of the PATCH B walk): what the meeting's members wrote
 * to its lead, said into the lead's conversation. A member's question sent
 * on the board, as the notices ask, sat unread for minutes, with a nudge row
 * on the operator's Needs you for the lead: the one thing a lead is for.
 */
export function leadInboxText(from, id, n, name = (a) => a, former = false) {
  const list = (xs) => (xs.length === 1 ? xs[0] : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`);
  return leadWrap(`${list(from.map(name))} sent you, as this meeting's ${former ? 'former lead' : 'lead'}, ${n > 1 ? `${n} board messages (the newest is ${id})` : `board message ${id}`}. Poll your messages (mcp__orchestratinator__poll_messages) and act on ${n > 1 ? 'them' : 'it'}: ${former ? 'answer each on the board' : 'gather what is for the operator, and answer each on the board'}. This note needs no reply.`);
}

/**
 * Which desks are owed word of a change of lead: each present in an open
 * room it was already told of, whose last word on the lead differs from the
 * room's now. Pure. `rooms`: { id, channel, open, present, lead }; `told`:
 * room_told rows ({ channel, agent, meeting_id, lead }); a room may list
 * `absent` (in its record, not present), which are said "away for now". A desk not yet told
 * of the room hears the lead in its enter notice (roomNoticePlan), so it is
 * not here; null on a row reads as nobody, so a row from before 0.17.14 in a
 * room with no lead is owed nothing.
 */
export function leadNoticePlan(rooms, told) {
  const toldBy = new Map(told.map((t) => [deskKey(t.channel, t.agent), t]));
  const out = [];
  for (const r of rooms) {
    if (!r.open) continue;
    const lead = r.lead ?? '';
    for (const a of r.present) {
      const t = toldBy.get(deskKey(r.channel, a));
      if (!t || t.meeting_id !== r.id) continue;
      const was = t.lead ?? '';
      const changed = was !== lead;
      const gone = !!was && !r.present.includes(was);
      // The former leads this desk was told to wait for (M1b): one that has
      // left is said now, lead changed or not, and leaves the list; the lead
      // let go now (present) joins it, as the notice tells it to wait.
      // One only absent (item 9) is said "away for now" once and stays on
      // the list marked `~` (said away), so its removal later is said too:
      // dropped at "away", a lead removed while absent was told to nobody,
      // and its members' questions waited for good (QA's patch E, a).
      const absent = r.absent ?? [];
      const waits = String(t.waits ?? '').split(',').filter(Boolean);
      const left = [];
      const next = [];
      for (const w of waits) {
        const n = w.replace(/^~/, '');
        if (changed && n === was) continue;
        if (r.present.includes(n)) { if (!next.includes(n)) next.push(n); continue; }
        if (absent.includes(n)) { if (!w.startsWith('~')) left.push(n); next.push(`~${n}`); continue; }
        left.push(n);
      }
      if (!changed && !left.length) continue;
      if (changed && was && was !== a) {
        if (!gone) { if (!next.includes(was)) next.push(was); }
        else if (absent.includes(was)) next.push(`~${was}`);
      }
      // Which of the leads said to have gone are only absent (item 9): kept
      // in the record, so "away for now", not "left the meeting".
      const away = [...new Set([...left, ...(gone ? [was] : [])])].filter((x) => absent.includes(x));
      out.push({ channel: r.channel, agent: a, room: r.id, kind: changed ? 'lead' : 'waited', lead: lead || null, was, gone, left, away, waits: next.join(',') });
    }
  }
  return out;
}

/** One line of a rerouted question's text, for the lead's mail and its notice. */
export function leadQuestionLines(questions) {
  const qs = Array.isArray(questions) ? questions : [];
  const out = [];
  qs.forEach((q, i) => {
    const head = str(q?.header);
    out.push(`${qs.length > 1 ? `${i + 1}. ` : ''}${head ? `[${head}] ` : ''}${str(q?.question) ?? '(no question text)'}${q?.multiSelect === true ? ' (more than one may be chosen)' : ''}`);
    for (const o of Array.isArray(q?.options) ? q.options : []) {
      const label = str(o?.label);
      if (label) out.push(`   - ${label}${str(o?.description) ? `: ${str(o.description)}` : ''}`);
    }
  });
  return out;
}

/**
 * The words around a question a member asked the operator, which the board
 * sent to the lead instead (leadReroute): the board message the lead reads
 * (from the member), the line said into the lead's conversation now, and the
 * answer the member's Claude Code gets in place of the operator's.
 */
export function leadRerouteWords({ asker, lead, room, msgId, questions, name = (a) => a }) {
  const lines = leadQuestionLines(questions);
  const A = name(asker);
  const L = name(lead);
  const first = str(questions?.[0]?.question) ?? 'a question';
  return {
    mail: `Question for the operator, sent to you because you lead meeting room ${room} (I asked it with AskUserQuestion, and the board passed it to you):\n\n${lines.join('\n')}`,
    notice: leadWrap(`${A} asked the operator a question, and the board passed it to you because you lead this meeting: "${clip(first, 300)}"${questions?.length > 1 ? ` and ${questions.length - 1} more` : ''}. It is board message ${msgId} from ${asker}, with its choices. Gather it with any others, ask the operator (naming ${A} where it helps), and answer ${asker} on the board.`),
    deny: `Not asked of the operator: ${L} leads this meeting, so the board passed your question to ${L} as board message ${msgId}, and ${L} will ask the operator for everyone. Carry on with what does not depend on the answer; ${L}'s answer arrives as a board message, and the board tells you when it does. Do not ask the operator this again yourself.`,
  };
}

/**
 * Who is owed a room notice now. Pure, so the suite can run it over the
 * cases that matter without a window.
 *
 * `rooms`: every room, each { id, channel, open (live now), holding
 * (roomHolds), present: [agents in it, not absent] }. `told`: the
 * room_told rows. `twins`: deskKeys of second sessions made for a room.
 *
 * - A desk present in a live room it was not told of is sent `enter`
 *   (from the floor, or straight from another room).
 * - A desk told of a room it is no longer held by is sent `leave`. Held is
 *   the twin sweep's rule (roomHolds): a reload ends the room and opens it
 *   again within a second or two, and End meeting is final. So a reload
 *   sends neither notice, and End meeting sends `leave` at once.
 * - A second session made for a room is closed when it is in none
 *   (sweepTwins), so it is `forget`: told nothing, its row cleared.
 * - A desk that goes straight into another room with the same others is
 *   `quiet`: its row names the new room, and nothing is sent.
 * - A desk told of this room on one conversation and on another now (a
 *   /clear in the room, a reopen) is sent `enter` again (0.16.3): the new
 *   conversation never heard it, and on desktop-dev's walk of 0.16.2 the
 *   agents had no meeting-room line after a /clear. `sessionOf(channel,
 *   agent)` is the desk's conversation now. A conversation not yet named
 *   (null, or a host's `host:` placeholder) on either side sends nothing;
 *   one named since the notice is written down `quiet`. Only when the
 *   room's own record has the desk on that conversation (`seats`, each
 *   participant's session_id, which the room's window saves when a
 *   conversation changes under a participant): a desk moved to another
 *   conversation while its room stood ended, which a Resume is about to
 *   reopen on the room's own, is not told on the conversation it is leaving
 *   (check-meeting's busy Resume, where the note also made a mid-turn desk
 *   read idle).
 */
export function roomNoticePlan(rooms, told, twins = new Set(), sessionOf = null) {
  const named = (sid) => (typeof sid === 'string' && sid && !sid.startsWith('host:') ? sid : null);
  const out = [];
  const inOpen = new Map();
  const held = new Set();
  for (const r of rooms) {
    for (const a of r.present) {
      const k = deskKey(r.channel, a);
      if (r.open && !inOpen.has(k)) inOpen.set(k, r);
      if (r.holding) held.add(`${r.id}|${k}`);
    }
  }
  const toldBy = new Map(told.map((t) => [deskKey(t.channel, t.agent), t]));
  const byId = new Map(rooms.map((r) => [r.id, r]));
  const same = (a, b) => a.length === b.length && a.every((x) => b.includes(x));
  for (const [k, r] of inOpen) {
    const agent = k.slice(r.channel.length + 1);
    const was = toldBy.get(k);
    const now = named(sessionOf?.(r.channel, agent));
    if (was?.meeting_id === r.id) {
      const then = named(was.session_id);
      const seat = r.seats ? named(r.seats[agent]) : now;
      if (now && then && now !== then && seat === now) out.push({ kind: 'enter', channel: r.channel, agent, room: r.id, others: r.present.filter((a) => a !== agent), again: true, session: now });
      else if (now && !then) out.push({ kind: 'quiet', channel: r.channel, agent, room: r.id, session: now });
      continue;
    }
    const others = r.present.filter((a) => a !== agent);
    // Straight from one room into another with the same company: nothing
    // it was told has changed, so the record moves and nothing is sent
    // (costmo, 2026-11-19, after a stale room the app reopened and the room
    // he opened beside it, with the same two desks, sent the note twice).
    const before = was ? byId.get(was.meeting_id) : null;
    if (before && same(before.present.filter((a) => a !== agent), others)) {
      out.push({ kind: 'quiet', channel: r.channel, agent, room: r.id, session: now });
      continue;
    }
    out.push({ kind: 'enter', channel: r.channel, agent, room: r.id, others, session: now });
  }
  for (const [k, t] of toldBy) {
    if (inOpen.has(k) || held.has(`${t.meeting_id}|${k}`)) continue;
    out.push({ kind: twins.has(k) ? 'forget' : 'leave', channel: t.channel, agent: t.agent, room: t.meeting_id });
  }
  return out;
}

/**
 * One agent, several sessions, told of each other (0.17.6, costmo's item 2:
 * "An operator should be able to open several sessions of the same agent,
 * and the agent(s) in each session should automatically establish
 * communication and protocol on connect and disconnect." He had been
 * telling each session by hand where the others were and to tell them of
 * file changes). Sessions are the desks one host runs in one folder: the
 * folder's own desk, its seats on other floors, and the second sessions a
 * meeting room makes. Same folder only (his ruling by dialog): another
 * checkout shares no files. One line, wholly one tagged block, so the relay
 * files it as a quiet context line, as a room's notice is.
 */
export const SESSIONS_NOTICE_TAG = AGENTS_ONLY_TAGS[2];
export function sessionNoticeText(kind, me = {}, others = []) {
  const wrap = (t) => `<${SESSIONS_NOTICE_TAG}>${t}</${SESSIONS_NOTICE_TAG}>`;
  const folder = me.cwd ? ` (${me.cwd})` : '';
  if (kind === 'alone') {
    return wrap(`The other sessions of this agent in this folder${folder} have ended: you are the only one working in it now, and need not coordinate with them any more. This note needs no reply.`);
  }
  const list = (xs) => (xs.length === 1 ? xs[0] : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`);
  const named = others.map((o) => `${o.agent} ${o.channel === me.channel ? 'on this floor' : `on the floor ${o.channel}`}${o.room ? ' (in a meeting room)' : ''}`);
  // The board's tool, by its full name: on a real 2.1.332 one of two sessions
  // took "send_message" for Claude Code's own SendMessage (a message to a
  // local Claude session, outside the board) and its hello never reached
  // the board (sessions-probe, 2026-12-03).
  const tool = 'the orchestratinator board\'s send_message tool (mcp__orchestratinator__send_message; not Claude Code\'s own SendMessage)';
  const how = others.some((o) => o.channel !== me.channel)
    ? `${tool}, to each by name (to: "<name>"), adding channel: "<their floor>" for one on another floor, and beginning such a message with "From ${me.agent} on ${me.channel}:"; their replies arrive with poll_messages`
    : `${tool}, to each by name (to: "<name>"); their replies arrive with poll_messages`;
  return wrap(`You are one of ${others.length + 1} sessions of the same agent working in one folder${folder}${me.host ? ` on ${me.host}` : ''}, so you share its files and its git working tree. You are ${me.agent} on ${me.channel}. The other${others.length === 1 ? ' is' : 's are'} ${list(named)}. Coordinate with ${others.length === 1 ? 'it' : 'them'} on the board with ${how}: before you change a file, say which files; read your messages before you start a change and after each step; do not change a file another session says it is changing; do not commit, stash, reset, rebase, switch branches or otherwise move the working tree unless the others agree; and when you finish a change, say what you changed. Everything else stays on your own floor as before. You will be told again when a session starts or ends. Send each of them one short line now saying what you are working on.`);
}

/**
 * Who is owed a sessions notice now. Pure, so the suite holds every case.
 *
 * `desks`: every hosted desk, each { channel, agent, host_id, cwd, running,
 * session }. Running is a Claude Code its host runs now: only a running
 * session can be told, and only a running one is somebody to coordinate
 * with. `told`: the session_told rows.
 * - A running desk whose running siblings (same host, same folder) are not
 *   the ones it was told of is told of them (`tell`). So is one told on
 *   another conversation than its own now (a /clear: the new conversation
 *   never heard it).
 * - A running desk told of siblings that has none now is told it is alone
 *   (`alone`). One never told of any is told nothing.
 * - A desk that is not running forgets what it was told (`forget`): it is
 *   told again when it starts, since what runs beside it may have changed.
 * - A desk standing on `agent_crashloop` (`crashloop`) is not running here,
 *   whatever its process is doing this second (QA's L4 on #79). It starts
 *   and ends every few seconds, so counted it told its siblings of it and
 *   then that they were alone at each start, and a notice queued for it
 *   started it again. It counts once a turn of its own clears the error.
 */
export function sessionNoticePlan(desks, told) {
  const named = (sid) => (typeof sid === 'string' && sid && !sid.startsWith('host:') ? sid : null);
  const folderOf = (d) => `${d.host_id}\u0000${folderKey(d.cwd)}`;
  const groups = new Map();
  const running = (d) => d.running && !d.crashloop;
  for (const d of desks) {
    if (!running(d) || !d.cwd || !d.host_id) continue;
    const g = folderOf(d);
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g).push(d);
  }
  const toldBy = new Map(told.map((t) => [deskKey(t.channel, t.agent), t]));
  const out = [];
  for (const d of desks) {
    const k = deskKey(d.channel, d.agent);
    const was = toldBy.get(k);
    if (!running(d)) {
      if (was) out.push({ kind: 'forget', channel: d.channel, agent: d.agent });
      continue;
    }
    const others = (groups.get(folderOf(d)) ?? []).filter((o) => o !== d)
      .sort((a, b) => deskKey(a.channel, a.agent).localeCompare(deskKey(b.channel, b.agent)));
    const sig = others.map((o) => deskKey(o.channel, o.agent)).join('\n');
    const now = named(d.session);
    const moved = !!(was && now && named(was.session_id) && named(was.session_id) !== now);
    if (others.length) {
      if (!was || was.others !== sig || moved) out.push({ kind: 'tell', channel: d.channel, agent: d.agent, cwd: d.cwd, host_id: d.host_id, others, sig, session: now });
    } else if (was && was.others !== '') {
      out.push({ kind: 'alone', channel: d.channel, agent: d.agent, cwd: d.cwd, sig: '', session: now });
    }
  }
  for (const [k, t] of toldBy) {
    if (!desks.some((d) => deskKey(d.channel, d.agent) === k)) out.push({ kind: 'forget', channel: t.channel, agent: t.agent });
  }
  return out;
}

/** Why a seat's conversation is not handed to an editor — the route's words and the page's. */
export const SEAT_NO_EDITOR = 'This desk shares its folder with another desk of the same agent. An editor or a terminal opened in that folder is the other desk, so this conversation stays on the floor.';

/**
 * A bind that would take a name from a working seat: the folder is being
 * bound to names one of its extra desks already carries on that floor.
 */
export function seatWorkingWords(channel, agent) {
  return `${agent} already has a desk on ${channel} in this folder, and it is working — its host says so, or its last turn is a tool call. Binding the folder to that name closes that desk's window mid-turn. Wait for it to finish, or stop it first.`;
}

/** A host from before seats (host/seats.js) cannot be asked for one. */
export function noSeatsWords(hostName) {
  return `The host ${hostName ?? 'for this folder'} runs a build from before one agent could have several sessions. Update it (the board's Update does), and this will go through.`;
}

export function noHostWords(hostName) {
  return hostName
    ? `The host ${hostName} is not on this board right now, so there is nobody to bind it.`
    : 'No host on this board is running this folder, so there is nobody to bind it.';
}

export function switchable(h, lastTurn, nowMs = Date.now(), { editorOk = false } = {}) {
  if (!h) return { error: 'No host on this board is running that repo, so there is no binding here to change.', code: 'not_hosted' };
  const away = hostAway(h, nowMs);
  if (away) return away;
  if (!editorOk && h.outside_pid) {
    return { error: 'This conversation is open in another app (your editor, or claude in a terminal). Quit it there first — one app holds a conversation at a time.', code: 'held_by_editor' };
  }
  if (isWorking(h, lastTurn)) {
    return { error: `${h.agent} is working — its host says so, or its last turn is a tool call. This closes its window mid-turn. Wait for it to finish, or stop it first.`, code: 'working' };
  }
  return { hosted: h };
}

/* Every refusal below is somebody else's sentence, written for sending. The
   conditions are worth sharing — they are the same conditions — but the words
   are not: "send a message instead" is no help at all to someone trying to
   stop one. Same verdict, re-worded by its code. `no_window` is stop's own: a
   nudge opens a window when there is none, a stop cannot. */
/* Meeting rooms (issue #44): how many the Recent list keeps, newest first —
   the oldest drop off as each new room starts — and the most desks one room
   is asked to hold, which only bounds a malformed request: the live board's
   floors draw one to three desks each (measured in the issue). */
export const MEETINGS_KEEP = 20;
const MEETING_DESKS_MAX = 24;

/**
 * One meeting-room participant as Resume will need it, from the desk's
 * hosted row now and what the room's record knew before (`prev`).
 *
 *   session_id — the conversation the desk is on: the window's real id, or
 *                the last one known when the window has none (a placeholder
 *                is not a conversation anyone can reopen)
 *   host, window — the host's name and the folder's basename, the binding a
 *                move keeps (the page's boundTo/deskFate read these)
 *   since      — the turn its part of the transcript starts after: the
 *                desk's newest turn when it first joined, kept from then on
 */
export function meetingSeat(agent, h, prev, lastTurnId, base = null) {
  const sid = h?.sdk_session_id && !String(h.sdk_session_id).startsWith('host:') ? h.sdk_session_id : null;
  return {
    agent,
    // Whose second session this is, when it is one (desk_twins). Kept in the
    // record because the desk is closed when the room ends: Resume makes it
    // again under this name, from this agent's desk, on the conversation
    // below.
    ...(base ?? prev?.base ? { base: base ?? prev.base } : {}),
    session_id: sid ?? prev?.session_id ?? null,
    host: h?.host_name ?? prev?.host ?? null,
    window: (h?.cwd ? baseName(h.cwd) : null) ?? prev?.window ?? null,
    since: Number.isInteger(prev?.since) ? prev.since : (Number(lastTurnId) || 0),
    // The stretches the meeting was not running between an End and a Resume
    // (meetingGap): what the desk said then is its own, not the meeting's.
    ...(Array.isArray(prev?.gaps) && prev.gaps.length ? { gaps: prev.gaps } : {}),
  };
}

/** How many of a participant's gaps are kept: one per Resume, the newest. */
export const MEET_GAPS_KEEP = 20;
/** How long a meeting has to have been over for it to be one: under this it is a reload. */
const MEET_GAP_MIN_MS = Number(process.env.ORCH_MEET_GAP_MIN_MS ?? 60_000);
/**
 * A participant of a meeting that is being opened again, with the stretch
 * since it ended marked: turns made after `endedAt` and no newer than
 * `lastTurnId` were said at its desk. /meeting/turns leaves them out. A
 * reload ends and opens a room within a second, and marks nothing worth
 * having; a gap with no turn in it is not kept.
 */
export function meetingGap(p, endedAt, lastTurnId) {
  const to = Number(lastTurnId) || 0;
  if (!endedAt || !to || to <= (Number(p.since) || 0)) return p;
  return { ...p, gaps: [...(Array.isArray(p.gaps) ? p.gaps : []), { from: endedAt, to }].slice(-MEET_GAPS_KEEP) };
}
/** Whether a turn fell in one of a participant's gaps. */
export const inMeetingGap = (p, t) => (p.gaps ?? []).some((g) => t.id <= g.to && Date.parse(t.created_at) > Date.parse(g.from));

/** How long before its copies a room message may have been recorded, and still be theirs. */
const MEET_SEND_SLACK_MS = 120_000;

/**
 * A meeting's rows with each user turn that is a copy of a room message
 * marked `send: <its id>` (board.mobile, "meetings"). A copy is a user turn
 * on a desk the message went to (and reached), with the same words as typed
 * (an attribution line already taken off by fromOf), written at most
 * MEET_SEND_SLACK_MS after the message. Each message is matched once a desk,
 * oldest first, so the same words sent twice mark two turns, not one. A user
 * turn matching no message is a message typed at the desk, or sent before
 * the board kept sends, and is left as it was.
 */
export function meetingFold(rows, sends) {
  const used = new Set();
  return rows.map((r) => {
    if (r.role !== 'user' || typeof r.text !== 'string') return r;
    const at = Date.parse(r.created_at);
    // A copy that carried files has their list under its words: matched by
    // the words (fromOf's `words`), as the message was recorded.
    const words = (typeof r.words === 'string' ? r.words : r.text).trim();
    // `sent_at`: a copy held for a second session that was starting went
    // out then, so its window is counted from there (task 387).
    const took = (x) => (x.results ?? []).find((y) => y.agent === r.agent && y.ok) ?? null;
    const hit = sends.find((x) => !used.has(`${x.id}:${r.agent}`)
      && x.text.trim() === words
      && !!took(x)
      && Number.isFinite(at) && at >= Date.parse(x.at) - 2_000 && at <= Date.parse(took(x)?.sent_at ?? x.at) + MEET_SEND_SLACK_MS);
    if (!hit) return r;
    used.add(`${hit.id}:${r.agent}`);
    return { ...r, send: hit.id };
  });
}

/** One row of a host's session list, with only the fields the picker draws. */
const SESSIONS_MAX = 60;
function sessionRow(r) {
  const id = str(r?.id);
  if (!id) return null;
  const s = (v) => (typeof v === 'string' && v ? v.slice(0, 300) : null);
  return {
    id,
    title: s(r.title),
    title_source: ['custom', 'ai', 'prompt', 'reply'].includes(r.title_source) ? r.title_source : null,
    first_prompt: s(r.first_prompt),
    started_at: s(r.started_at),
    branch: s(r.branch),
    model: s(r.model),
    last_at: s(r.last_at),
    modified_at: s(r.modified_at),
    size: Number.isFinite(Number(r.size)) ? Number(r.size) : null,
    spoken: r.spoken === true,
    live: r.live === true,
    held: r.held === 'floor' || r.held === 'editor' ? r.held : null,
    kind: s(r.kind),
    pid: Number(r.pid) || null,
  };
}

const STOP_WHY = {
  not_hosted: 'No host on this board is running that repo, so there is nothing here to stop.',
  held_by_editor: 'This conversation is open in another app (your editor, or claude in a terminal). Quit it there — one app holds a conversation at a time.',
  no_window: 'No window is open for this desk, so there is nothing running to stop.',
};

/**
 * Can this desk's turn be stopped, and if not, why not?
 *
 * Stopping is a keystroke — Escape, the very one a person presses — so it wants
 * a window of ours to press it in, and unlike chat or a nudge it cannot open
 * one: there is nothing to interrupt in a window that does not exist yet. So
 * `window_id` is checked here, on top of deliverable().
 *
 * "Nothing is running" is refused here too, and by the endpoint rather than
 * only greyed out in the browser. A confirmation dialog puts a few seconds
 * between looking and clicking, which is long enough for a turn to end — and
 * being told it already finished is a better answer than an Escape pressed
 * silently into an idle prompt.
 */
export function stoppable(h, lastTurn, nowMs = Date.now()) {
  const can = deliverable(h, nowMs);
  if (can.error) return { ...can, error: STOP_WHY[can.code] ?? can.error };
  if (!h.window_id) return { error: STOP_WHY.no_window, code: 'no_window' };
  if (!isWorking(h, lastTurn)) {
    return { error: 'Nothing is running at this desk right now, so there is nothing to stop.', code: 'not_working' };
  }
  return can;
}

/**
 * The session id a hosted desk's turns are filed under before its SDK session
 * has announced its own. Deterministic, so the message that starts a session
 * and the session it starts can be joined up afterwards — see rekeySession.
 */
const placeholderSession = (hostId, channel, agent) => `host:${hostId}:${channel}:${agent}`;

/**
 * One line describing a tool call, for the collapsed row in the chat panel.
 *
 * The whole reason tool calls are stored as their own rows is so the panel can
 * show them as one line and expand on click. That only pays off if the one line
 * is the useful part — "Bash" tells you nothing, `Bash: npm test` tells you what
 * the agent is actually doing, which is the question the person watching has.
 */
/**
 * The window's own list of choices, sorted into the three that are always there
 * and the rest.
 *
 * Approve is the first "Yes", deny the first "No", and everything else — "Yes,
 * and don't ask again for similar commands in <dir>" and whatever a particular
 * prompt adds — is offered on its own. Cancel is not in here: it is Escape, which
 * no menu lists as a number, and the prompt's own footer treats as separate from
 * "No".
 *
 * Derived here rather than in the panel for the usual reason — the endpoint has
 * to agree with the buttons about which key each one presses, and two
 * derivations of that eventually disagree.
 */
/**
 * Ask the host to read the choices off the window.
 *
 * One capture per prompt, at the moment one opens, rather than polling every
 * desk's pane forever for something that is almost never there. Only for a desk
 * this board's host can actually reach — an editor holds its own window and
 * there is no pane to look at.
 */
function askForOptions(store, live, channel, agent, requestId) {
  if (!requestId) return;
  let h = null;
  try { h = store.hostedDesk(channel, agent); } catch { return; }
  if (!h || h.outside_pid) return;
  store.enqueueHostWork(h.host_id, channel, agent, 'prompt', { request_id: requestId });
  live?.wake(h.host_id);
}

/**
 * A question form, built from the tool call's own input rather than read off
 * the pane — in the shape `questionOf` in host/window.js returns, so the panel
 * and `answerSteps` cannot tell the difference.
 *
 * For the form the host cannot read. A window draws on the alternate screen
 * and cuts the top off anything taller than its pane, and a window the host
 * opened is 80x24 until somebody attaches: measured on 2.1.284 (issue #7), a
 * one-question form needing 26 rows lost its header row, `questionOf` finds a
 * form by that row, and the floor drew Approve / Deny / Cancel over a
 * question. The words were never missing, though — the floor hook has sent
 * `tool_input.questions` with every PermissionRequest since 2026-09-11, and
 * until now it was used for the summary line and nothing else.
 *
 * What this has to get right is the row numbers, because they are the keys
 * that get pressed. Measured on real windows, the builder set against the pane
 * reader on the same forms (see `form-from-input` in test/floor.mjs for the
 * captured cases): the choices are numbered from 1 in the order given, and the
 * window adds its own free-text row straight after them — "Type something."
 * on a single-select, "Type something" on a multi. Its last row, "Chat about
 * this", is not an answer and is left out here as it is there. A lone
 * single-select draws no tab strip; anything else does.
 *
 * One layout has no free-text row at all: a single-select where any option
 * carries a `preview`. The window draws it side by side, the choices beside
 * the highlighted one's preview, and "Type something." is not among them
 * (measured on 2.1.325, 2026-11-14: three choices on the pane where this
 * built four). The row is left out for it, because a row offered here and
 * absent there is a digit that moves nothing. A multi-select given previews
 * is drawn as any other multi-select and keeps its row. The hook sends the
 * fact as `preview: true` (plugin/hooks/report.mjs); the call's own input
 * has the text. The keys for that layout are the host's, read off the pane
 * at the moment of pressing (`previewingOf`, host/window.js).
 *
 * Null when the numbering cannot be trusted: no questions, a choice with no
 * label, or a list long enough that the hook may have cut it
 * (plugin/hooks/report.mjs keeps 8 questions of 12 choices; the tool allows 4
 * of 4). A form that cannot be built is said to be unreadable; it is never
 * guessed at.
 */
/**
 * A form's answers as AskUserQuestion takes them back: `{ question: answer }`,
 * an answer being the chosen rows' labels (joined with ", " for several) and
 * any typed words. For a question a host's Claude Code asked (`ask`).
 */
export function answersForTool(questions, answers) {
  const out = {};
  (questions ?? []).forEach((q, i) => {
    const a = answers?.[i] ?? {};
    const picked = (a.choose ?? []).map((n) => q.options?.find((o) => o.n === n)).filter((o) => o && !o.other).map((o) => o.text);
    const typed = typeof a.text === 'string' && a.text.trim() ? [a.text.trim()] : [];
    out[q.question] = [...picked, ...typed].join(', ');
  });
  return out;
}

export function formFromInput(input) {
  const asked = Array.isArray(input) ? input : [];
  if (!asked.length || asked.length >= 8) return null;
  const strip = asked.length > 1 || asked.some((q) => q?.multiSelect === true);
  const questions = [];
  for (let i = 0; i < asked.length; i++) {
    const q = asked[i];
    const given = Array.isArray(q?.options) ? q.options : [];
    if (!str(q?.question) || !given.length || given.length >= 12 || given.some((o) => !str(o?.label))) return null;
    const multi = q.multiSelect === true;
    const previewed = !multi && given.some((o) => o?.preview === true || (typeof o?.preview === 'string' && o.preview.trim() !== ''));
    const options = given.map((o, k) => ({
      n: k + 1,
      text: str(o.label),
      ...(str(o.description) ? { detail: str(o.description) } : {}),
      checked: multi ? false : null,
      other: false,
    }));
    if (!previewed) options.push({ n: given.length + 1, text: multi ? 'Type something' : 'Type something.', checked: multi ? false : null, other: true });
    questions.push({
      tab: i, tab_title: str(q.header), strip, question: str(q.question),
      kind: multi ? 'multi' : 'single', options, cursor: 0, submit: multi,
    });
  }
  const tabs = questions.map((q) => ({ title: q.tab_title ?? q.question, answered: false, submit: false }));
  if (strip) tabs.push({ title: 'Submit', answered: false, submit: true });
  return { questions, tabs };
}

/**
 * Which form is drawn for a question: the host's reading of the pane, or the
 * call's own input.
 *
 * The pane's, when it is whole — as many questions as the call asked. Its row
 * numbers are the ones observed on the window, which is the reason to prefer
 * it; its words are not, so the question and each choice's description are
 * taken from the call where the row matches. The pane gives one screen line of
 * a question that wraps, with the window's own left bar on it: measured, "│
 * The error you see … and a refusal by the board" for a question of 242
 * characters.
 *
 * The call's, when the pane's is missing or short. Both were measured on
 * 2.1.284 at 80x24: no form at all for a one-question form taller than the
 * pane, and one question of two where only the second tab was too tall. A cut
 * form still takes its keys — `2` answered the first, `Left Left Left 2 1 3
 * Tab` and a confirm answered the second, each as chosen — so the form built
 * from the call is answered the same way as one that was read.
 *
 * Neither: null, and the panel says the question could not be read. It is
 * never drawn as a menu.
 */
export function settleForm(asked, read, readTabs = null) {
  const pane = Array.isArray(read) && read.length ? read : null;
  const call = asked?.questions?.length ? asked : null;
  if (pane && (!call || pane.length === call.questions.length)) {
    return {
      from: 'pane',
      tabs: Array.isArray(readTabs) ? readTabs : null,
      questions: call ? pane.map((q, i) => withWords(q, call.questions[i])) : pane,
      said: `a form of ${pane.length} question(s) read off the pane`,
    };
  }
  if (call) {
    return {
      from: 'call',
      tabs: call.tabs,
      questions: call.questions,
      said: `${pane ? `the host read ${pane.length} of ${call.questions.length} questions` : 'the host read no form'}` +
        ' off the pane — drawing the form from the input of the call itself',
    };
  }
  return { from: null, tabs: null, questions: null, said: 'a question with no form from the host and none from the hook' };
}

/** A question as the pane has it, with the call's words where the rows agree. */
function withWords(q, c) {
  if (!c || (q.tab_title && c.tab_title && q.tab_title !== c.tab_title)) return q;
  return {
    ...q,
    question: c.question ?? q.question,
    options: (q.options ?? []).map((o) => {
      const same = c.options.find((x) => x.n === o.n && x.text === o.text);
      return same?.detail ? { ...o, detail: same.detail } : o;
    }),
  };
}

/**
 * The one message that stands in for a withdrawn form.
 *
 * A typed answer on a single-choice question takes the window's clarify row,
 * and that row withdraws the whole form: the agent gets the tool declined and
 * then whatever is typed next, and nothing chosen on the other tabs reaches
 * it. Measured on the live board (qa-probe/issue7-probe-c, 2026-11-02): the
 * host logged "withdrew the form and sent the words back as a clarification",
 * the agent received "I like Dragon Fruit", and the colour and weekday it had
 * been given were gone with the form. costmo's ruling on issue #7 that day:
 * nothing the operator chose is dropped — the host sends one message with
 * every answer as words, the picks beside the typed one:
 *
 *   Colour: Orange. Fruit: I like Dragon Fruit. Weekday: Friday.
 *
 * Labelled by the tab's title, which is the call's own `header`, and by the
 * question itself when a form has no titles. A multi-select's picks are listed
 * with commas. Empty when nothing was answered, which the route never passes —
 * `unansweredOf` refuses such a form before this is reached.
 */
export function clarifyMessage(questions, answers) {
  const qs = Array.isArray(questions) ? questions : [];
  const parts = [];
  for (let i = 0; i < qs.length; i++) {
    const q = qs[i] ?? {};
    const a = answers?.[i] ?? {};
    const opts = Array.isArray(q.options) ? q.options : [];
    const typed = typeof a.text === 'string' ? a.text.trim() : '';
    const said = (Array.isArray(a.choose) ? a.choose : [])
      .map((n) => opts.find((o) => o.n === n))
      .filter(Boolean)
      .map((o) => (o.other ? typed : str(o.text)))
      .filter(Boolean);
    if (!said.length) continue;
    const label = str(q.tab_title) || str(q.question) || `Question ${i + 1}`;
    const line = `${label}: ${said.join(', ')}`;
    parts.push(/[.!?]$/.test(line) ? line : `${line}.`);
  }
  return parts.join(' ');
}

/**
 * Which questions of a form have no answer yet, by index.
 *
 * A form with a question unanswered is never sent to the window — costmo's
 * ruling on issue #7 (2026-10-01), replacing warn-and-allow. The window's own
 * review screen warns "You have not answered all questions" and then takes
 * Enter anyway, and the floor used to match that: a blank became a bare Tab.
 * Measured on 2.1.284, that half-sends the form — it submits with what there
 * is and the agent carries on one answer short, while the host logs it as
 * answered.
 *
 * A free-text choice with nothing typed is not an answer either. Its digit
 * opens a field, and the next key of the script is typed into it: measured as
 * `4` then `1` leaving the form standing with "1" in the field and nothing
 * answered. So a ticked free-text row with no words makes the question
 * unanswered whatever else is ticked beside it, rather than being dropped
 * quietly from a multi-select the operator can see it ticked on.
 *
 * The page asks itself the same thing before it posts (`askUnanswered` in
 * src/ui/floor.js) so that Submit can show the question. This is the one that
 * decides; test/floor.mjs runs both over the same cases so they cannot drift.
 */
export function unansweredOf(questions, answers) {
  const qs = Array.isArray(questions) ? questions : [];
  const open = [];
  for (let i = 0; i < qs.length; i++) {
    const a = answers?.[i] ?? {};
    const opts = Array.isArray(qs[i]?.options) ? qs[i].options : [];
    const chosen = (Array.isArray(a.choose) ? a.choose : []).map((n) => opts.find((o) => o.n === n)).filter(Boolean);
    const typed = typeof a.text === 'string' && a.text.trim() !== '';
    if (!chosen.length || (!typed && chosen.some((o) => o.other))) open.push(i);
  }
  return open;
}

/**
 * The keys that turn a filled-in form into an answered one.
 *
 * Every mechanic here was measured on a real prompt, and two of them are not
 * what you would guess:
 *
 *   - on a single-select a digit *selects*, and selecting advances to the
 *     next tab by itself, so an Enter after it answers that next tab;
 *   - on a multi-select a digit *toggles that box outright* and leaves the
 *     cursor where it was, so choices are pressed by number and Enter is never
 *     used — there it would toggle whatever the cursor happens to be on.
 *
 * One layout is the exception, and its keys are not written here: a
 * single-select whose options carry previews takes the digit as a move and
 * Enter as the choice (measured on 2.1.325, 2026-11-14). This still emits the
 * digit alone for it. The host adds the Enter when the pane it is about to
 * press into is drawn that way, having read the cursor on the row
 * (`previewingOf`, `selectRow` in host/window.js). It is the host's because
 * the pane is what says which layout a question got, for a form built from
 * the call as for one read off the pane, and an Enter decided here on a
 * wrong guess would answer the next question with its first row.
 *
 * Positions are counted from the left end rather than detected: which tab is
 * showing is marked by colour, and a plain capture has none. So the sequence
 * starts by walking left past the first tab, which is a no-op once it is there.
 *
 * `answers` is one entry per question: { choose: [n, …], text } — the numbers
 * are the window's own, and `text` is what to type into its free-text choice.
 *
 * A form with a question unanswered has no keys at all: see `unansweredOf`.
 * The route refuses it before this is reached; returning nothing here is what
 * keeps every other caller — a driver, a test, the next route — from pressing
 * half of a form into a window.
 */
export function answerSteps(questions, answers) {
  const qs = Array.isArray(questions) ? questions : [];
  const steps = [];
  if (unansweredOf(qs, answers).length) return steps;
  // To a known end. One press per tab is always enough, and pressing left at the
  // left end does nothing. Only when there is a strip to walk: a one-question
  // form draws none (`strip: false`, read off the pane), and its digit both
  // selects and submits, so the walk has nothing to do and the answer is the
  // one key.
  if (qs.some((q) => q.strip !== false)) {
    for (let i = 0; i <= qs.length; i++) steps.push({ key: 'Left' });
  }

  for (let i = 0; i < qs.length; i++) {
    const q = qs[i];
    const a = answers?.[i] ?? {};
    const chosen = (a.choose ?? []).filter((n) => q.options?.some((o) => o.n === n));
    // Typing into the free-text choice means standing on it first.
    //
    // The thing that makes a multi-select answerable at all — a digit toggles
    // that box and leaves the cursor alone — is exactly what breaks this: the
    // box gets ticked, the field opens, and the words go wherever the cursor
    // happens to be. Measured: "5. [✔] Type something" with the field empty and
    // the cursor still on line 1.
    //
    // Where the cursor is cannot be read (it moves as the sequence runs), so it
    // is normalised the same way the tabs are: to a known end, then down a
    // counted number of rows. Pressing up at the top does nothing.
    const wants = typeof a.text === 'string' && a.text.trim() ? a.text.trim() : null;
    const free = wants ? q.options?.find((o) => o.other && chosen.includes(o.n)) : null;
    const standOn = (opt) => {
      const idx = q.options.findIndex((o) => o.n === opt.n);
      for (let k = 0; k < (q.options?.length ?? 0); k++) steps.push({ key: 'Up' });
      for (let k = 0; k < idx; k++) steps.push({ key: 'Down' });
    };

    if (q.kind === 'multi') {
      for (const n of chosen) steps.push({ key: String(n) });
      if (free) {
        standOn(free);
        steps.push({ text: wants });
        // The field keeps focus once words are in it, and the row grows a "Next"
        // row beneath itself. Neither Tab nor Enter leaves it — both are
        // swallowed, and anything after them is typed into the words. Recorded
        // twice: "❯ 4. [✔] typed into a multi select" with the sequence's Tab
        // gone, and then "typed into a multi select3" where the next question's
        // digit had been appended to the operator's own sentence.
        //
        // So it is walked off: Down onto Next, and Enter to take it.
        steps.push({ key: 'Down' });
        steps.push({ key: 'Enter' });
      } else {
        // Enter would toggle the cursor's box, so the way on is Tab.
        steps.push({ key: 'Tab' });
      }
    } else if (free) {
      // The free-text row on a single-select is not a fourth answer. It is
      // Claude Code's clarify hatch: taking it withdraws the whole form and
      // sends the words back as a clarification, so nothing after it can be
      // played and no later tab gets answered.
      //
      // Selecting it opens no field. Recorded frame by frame: the form is on
      // screen with "❯ 4. Type something." under the cursor, and 318ms after
      // the Enter the pane reads "User declined to answer questions" with a
      // composer cursor beneath it. There is nothing left to type into, which
      // is why typing the words here as further keystrokes could not work —
      // and why the sequence died on the step after this one, every time.
      //
      // So this stops at the decline, and the words go down the ordinary chat
      // path afterwards, where a paste is confirmed and a submission is proven.
      // The operator gets what they asked for either way: the form withdrawn
      // and their sentence in the conversation.
      steps.push({ key: String(free.n) });
      steps.push({ key: 'Enter', final: true, clarify: true });
      return steps;
    } else {
      // One key. The digit *selects* on a single-select — it does not merely
      // move the cursor — and selecting advances to the next tab by itself.
      //
      // There used to be an Enter after it, on the measured-once belief that
      // the digit only moved. Recorded frame by frame, that Enter lands on the
      // tab the digit already advanced to and answers *that* question with
      // whatever sits highlighted there, which is always its first option. So
      // the sequence answered question 2 for the operator before reaching it,
      // and the only rounds that ever looked correct were the ones where the
      // operator had chosen option 1 anyway. The visible half was the last key
      // having nothing to press: "the window stopped asking after 6 of 7
      // steps", reported while the form had in fact submitted.
      //
      // Always a choice by here. A blank used to be stepped past with a bare
      // Tab, and that Tab is what half-sent a form — see `unansweredOf`.
      steps.push({ key: String(chosen[0]) });
    }
  }

  // Nothing. Answering the last question is what lands on Submit.
  //
  // This used to walk there — `qs.length + 1` Tabs, then "1", then Enter — on
  // the theory that the form had to be driven to its Submit tab. Recorded off a
  // real window, it does not: selecting the last answer advances to Submit by
  // itself and the review screen opens with "1. Submit answers" already under
  // the cursor. The walk therefore started from Submit rather than reaching it,
  // and with two entries on that screen an odd number of Tabs lands on
  // "2. Cancel" — so the Enter meant to submit the form cancelled it instead.
  //
  // Frame before: "Ready to submit your answers? / 1. Submit answers / 2.
  // Cancel". Frame after: "User declined to answer questions". Every answer the
  // operator sent was thrown away at the final keystroke, and the floor reported
  // it as "your answers did not land" without being able to say why.
  //
  // Submitting is left to the confirm loop in answerQuestion, which presses
  // Enter only while the pane is actually showing that question. A form that is
  // somewhere else — a question was skipped, say — then goes unsubmitted and is
  // reported as unconfirmed, which is recoverable. Cancelling is not.
  return steps;
}

export function promptChoices(options) {
  const list = Array.isArray(options) ? options.filter((o) => o && Number.isInteger(o.n)) : [];
  const approve = list.find((o) => /^yes\b/i.test(o.text ?? ''))?.n ?? list[0]?.n ?? null;
  const denyOpt = list.find((o) => /^no\b/i.test(o.text ?? '')) ?? null;
  const deny = denyOpt?.n ?? null;
  // Whether refusing invites a sentence, or just refuses.
  //
  // Only some prompts spell it "No, and tell Claude what to do differently", and
  // only that one opens a field to type into. Measured across a day of real
  // captures: every Bash prompt here offered a plain "No", and none offered the
  // other. Showing the operator a reason box for those would be asking them to
  // type into a window with nowhere to put it.
  const denyAsks = /tell claude/i.test(denyOpt?.text ?? '');
  return { approve, deny, denyAsks, extras: list.filter((o) => o.n !== approve && o.n !== deny) };
}

function toolSummary(toolName, toolInput) {
  const i = toolInput && typeof toolInput === 'object' ? toolInput : {};
  // A question is summarised by its words, not by the tool's name: "Scope:
  // which scope should step one audit?" is what the desk shows above the
  // choices, and "AskUserQuestion" was what it showed for months.
  if (toolName === 'AskUserQuestion' && Array.isArray(i.questions) && i.questions.length) {
    const asked = i.questions.map((q) => {
      const head = str(q?.header);
      const text = str(q?.question);
      return text ? (head ? `${head}: ${text}` : text) : null;
    }).filter(Boolean);
    if (asked.length) {
      const line = asked.join(' · ').replace(/\s+/g, ' ').trim();
      return line.length > 300 ? `${line.slice(0, 300)}…` : line;
    }
  }
  const first =
    str(i.command) ??
    str(i.file_path) ??
    str(i.path) ??
    str(i.pattern) ??
    str(i.description) ??
    str(i.prompt) ??
    str(i.url) ??
    null;
  if (!first) return toolName;
  const oneLine = first.replace(/\s+/g, ' ').trim();
  return `${toolName}: ${oneLine.length > 160 ? `${oneLine.slice(0, 160)}…` : oneLine}`;
}

/**
 * Prompts that nobody can answer any more leave a desk: every one `which`
 * says, and the next still open comes forward. The desk's mark goes only with
 * the last of them, after `done`: a desk left reading `awaiting` with nothing
 * asked is one at work (noteWork), so a desk nobody runs is said idle first.
 */
function dropPrompts(store, live, { channel, agent, key, sessionId }, which, done = () => {}) {
  const over = live.pending.all(key).filter(which);
  const sessions = new Set();
  for (const r of over) {
    const { was } = live.pending.remove(key, r.request_id);
    if (r.session_id) sessions.add(r.session_id);
    if (was === 'shown') live.publish(key, { type: 'permission', request_id: r.request_id, decision: 'gone', resolved: true });
  }
  const next = live.pending.get(key);
  if (!next) done();
  if (!over.length) return;
  if (next) {
    store.setAwaiting(next.session_id ?? sessionId, 'permission_request', next.summary);
    live.publish(key, { type: 'permission', request: next });
  } else {
    for (const id of sessions) store.clearAwaiting(id);
    store.clearAwaiting(sessionId);
    store.clearDeskAwaiting(channel, agent);
  }
}

/**
 * Apply one hook event from the workstation plugin.
 *
 * Every event upserts the session first, because any event at all is proof the
 * window exists — and because most hook payloads carry only the common fields,
 * the upsert COALESCEs rather than overwrites, so a Stop can't blank the model a
 * SessionStart knew.
 */
export function ingestHookEvent(store, body, live = null) {
  const channel = str(body.channel);
  const agent = str(body.agent);
  const sessionId = str(body.session_id);
  if (!channel || !agent || !sessionId) {
    return { ok: false, error: 'channel, agent and session_id are required' };
  }
  const event = str(body.hook_event_name) ?? 'unknown';
  const pid = Number.isInteger(Number(body.pid)) && Number(body.pid) > 0 ? Number(body.pid) : null;

  // A seat that was left a moment ago takes nothing from its dying window.
  // The host closes the window and then says the desk is gone, and the
  // window's last hooks (SessionEnd, a Stop for the turn the close cut off)
  // arrive around that, in no order. Every event upserts its session, which
  // clears `ended_at`, and seats its desk (below), so one that landed after
  // the desk was taken away put it back: a seat with no host, its name taken
  // for good — measured on real windows, 2026-11-16: a second session asked
  // back as qa-2 came back as qa-3, because the plugin's SessionEnd had
  // re-seated qa-2 in the second it was left. The stand-in in the suites
  // has no plugin, which is why they did not see it. Ignored for
  // LEFT_HOLD_MS; a desk seated again under the name inside that (`bound`)
  // is heard from at once.
  const leftKey = deskKey(channel, agent);
  const leftAt = live?.left?.get(leftKey);
  if (leftAt != null) {
    if (Date.now() - leftAt < LEFT_HOLD_MS) return { ok: true, ignored: 'left' };
    live.left.delete(leftKey);
  }

  store.upsertSession({
    session_id: sessionId,
    channel,
    agent,
    cwd: str(body.cwd),
    transcript: str(body.transcript_path),
    model: str(body.model),
    permission_mode: str(body.permission_mode),
    git_branch: str(body.git_branch),
    runner: 'hook',
    pid,
    // Every tool-context hook carries the session's effort level; COALESCEd
    // like the model, so an event without it does not blank it.
    effort: str(body.effort_level),
  });
  const persona = store.ensurePersona(channel, agent);
  const source = str(body.source);
  // A session starting under an archived floor's name brings the floor back
  // (Decided 6). Only the start: every other hook event is an agent already on
  // the floor working, and archive is not a session kill — those stay put away.
  // And only a start that is one: SessionStart also fires with source
  // `compact` at every compaction and `clear` on /clear (see isSessionStart).
  const starting = event === 'SessionStart' && isSessionStart(source);
  if (starting) store.wakeChannel(channel, `a session started on it: ${agent}`, agent);

  /**
   * Whether a host is tailing this repo's transcript right now.
   *
   * When one is, it is the authority on conversation *content* — it reads what
   * Claude Code wrote, which is complete and has the tool calls in it — and
   * these hooks would file every turn a second time. When there is no host
   * (its machine is off, the service isn't running), the hooks are the only
   * source there is, and the floor is better off with a partial conversation
   * than an empty desk. Either way the hooks remain the authority on *state*:
   * a prompt is open, a turn started, a turn ended.
   */
  const hosted = store.hostedDesk(channel, agent);
  const mirrored = !!hosted && secondsSince(iso(hosted.host_seen), Date.now()) < HOST_STALE_SECONDS;

  // A session starting in a repo no host runs is the moment one might be able
  // to: the binding that names this desk was most likely just written. Ask
  // every host here to look — once per throttle window, see askRescan.
  if (starting && !mirrored && live) {
    askRescan(store, live, { channel, agent, why: 'a session started on a desk no host runs' });
  }

  // A desk whose own Claude Code the host runs says what it asks as data
  // (`ask` events: host/desk.js). The plugin's hooks fire in that process
  // too, and a subagent's PermissionRequest reached the board as a prompt
  // of its own beside the host's ask for the same tool: QA on a real
  // 2.1.330 at patch E, a parent and a background subagent each asking,
  // three prompts on the floor for two, the hook's answered into nothing
  // ("that question is no longer open"). So on such a desk a hook never
  // raises a prompt; the host's ask is the one (task 352 A).
  const hostAsks = mirrored && String(hosted?.window_id ?? '').startsWith('proc:');
  const key = deskKey(channel, agent);
  // And on such a desk the host says when the conversation's turn starts and
  // ends (`state` events, in order). A hook reports through a process of its
  // own, started and not waited for, so it can land after the turn it speaks
  // of: the first message after an upgrade, a turn of under a second with
  // three Claude Codes starting at once, left the agent "working" after it
  // had answered, and a switch of conversation was refused, until the next
  // registration said idle (a real Windows walk, 2026-12-14). So a hook of
  // the conversation's own never says the opposite of the host's last word.
  // A subagent's (`agent_id`) is left as it was: it works on after its
  // parent's turn has ended, which the host's word does not cover.
  const hostTurn = hostAsks && !str(body.agent_id) ? live?.hostSaid?.get(key) : null;
  const late = (s) => (s === 'working' && hostTurn === 'idle') || (s === 'idle' && hostTurn === 'working');
  const state = (s) => {
    if (!hosted) return;
    if (['UserPromptSubmit', 'PreToolUse', 'Stop', 'SessionEnd'].includes(event) && late(s)) return;
    store.setHostedState(channel, agent, s);
    live?.publish(key, { type: 'state', state: s });
  };

  const turn = (role, text, toolName = null, via = null, code = null) => {
    const clipped = clip(text);
    if (!clipped && !toolName) return 0;
    const id = store.insertTurn({
      channel, agent, session_id: sessionId, role, text: clipped, tool_name: toolName, via, code,
    });
    live?.publish(deskKey(channel, agent), {
      type: 'turn',
      turn: { id, session_id: sessionId, role, text: clipped, tool_name: toolName, via, code, created_at: new Date().toISOString() },
    });
    return id;
  };

  // Ordered so the clear happens before anything that might set it again.
  // Not for a subagent's hook (`agent_id`, which Claude Code sets only
  // inside one): a question the conversation is asking stands while its
  // subagents work. Without this, any subagent's tool call closed it on the
  // floor while the window still asked, and every message to the desk was
  // refused with nothing on the floor to answer (costmo's report,
  // 2026-11-22, a question asked while two background agents ran).
  if (CLEARS_AWAITING.has(event) && !str(body.agent_id)) {
    // Not while the host's own Claude Code asks: its PreToolUse fires for
    // the very tool being asked about, and cleared the mark on every host
    // ask, so the desk read idle with "0 need you" while Approve stood on
    // its panel (R10, measured 2 of 2 by desktop-dev on the newop app at
    // patch K; it is also what hid F14). The ask's answer or the host's
    // `gone` clears it.
    // A conversation resumed (the app opened again) keeps when its usage
    // limit resets (0.20.0): its Claude Code starting is no turn.
    // Nor is a prompt sent into a limit still ahead (limitAhead, OR-88).
    if (!live?.pending.get(key)?.host_ask) store.clearAwaiting(sessionId, { keepLimit: starting || (event === 'UserPromptSubmit' && limitAhead(store, channel, agent)) });
    // A prompt, a reply, a tool: none of these happens while the window
    // compacts, so any of them ends a compaction the hooks never finished —
    // a window on an older plugin sends no PostCompact at all, and a
    // /compact that compacted nothing writes no boundary (measured on
    // qa-probe/scratch, 2026-11-03: a flag that stood for six minutes).
    if (event !== 'SessionStart' && store.clearCompacting(sessionId)) live?.publish(key, { type: 'compacting', compacting: null });
    // A prompt that was open is closed by work happening, whether it was
    // answered from the floor or by the person sitting at the window. Work
    // in THAT window: another session on the same desk (an editor in the
    // repo) working is not an answer, and its PreToolUse used to close the
    // floor's prompt while the window still stood on the question, which
    // then sent no hook to raise it again (milestone audit 2026-11-17,
    // finding 1, probe P1). A prompt with no session recorded (the
    // notification's, from before this) closes as it always did.
    const open = live?.pending.get(key);
    // A question the host's own Claude Code asked (`ask`, host/desk.js) is
    // closed by its answer or by the host, never by a hook: a tool running
    // beside the one asked about fires PreToolUse while the question stands.
    if (open && !open.host_ask && (!open.session_id || open.session_id === sessionId)) {
      live.pending.delete(key);
      live.publish(key, { type: 'permission', request: null });
      live.clearedAt?.set(key, Date.now());
    }
    // Work happening is the proof an answer landed, so there is nothing left to
    // put back. Without this an old answered prompt could be resurrected by a
    // much later failure on the same desk. Marked, not deleted (0.17.5, QA
    // task 453): the same record is `desk.answered`, "Answered by <name>."
    // on another screen for a minute, and on a real desk the plugin's
    // PostToolUse for the answered tool arrives within a second, so a delete
    // here took the line away before any other viewer's poll could read it
    // (answer-probe.sh, real Claude Code). The re-offer and the echo guard
    // below read `landed` as the delete used to read "gone".
    const done = live?.answered.get(key);
    if (done) done.landed = true;
  }

  let recorded = null;
  switch (event) {
    case 'SessionStart':
      // A compaction's SessionStart is its end from the window's side (it
      // comes 30 ms before PostCompact, and carries the model); cleared here
      // too, so a PostCompact that never arrives cannot leave a desk
      // compacting for ever.
      if (source === 'compact') {
        store.clearCompacting(sessionId);
        live?.publish(key, { type: 'compacting', compacting: null });
      }
      // A /clear keeps the window's process, and with it the model and
      // effort the session before it had — the SessionStart it fires
      // carries neither, and the floor showed "model…" / "effort…" until the
      // next reply (costmo, 2026-11-03). Carried forward from the row the
      // SessionEnd just closed, unless this start names its own.
      if (source === 'clear') {
        const prev = store.lastEndedSession(channel, agent);
        if (prev?.model && !str(body.model)) store.setModel(sessionId, prev.model);
        if (prev?.effort && !str(body.effort_level)) store.setEffort(sessionId, prev.effort);
        // Started fresh, there is no work a limit cut short. Read off the
        // conversation cleared, so an editor's /clear in this folder is not one.
        if (prev?.awaiting_until) store.clearDeskLimit(channel, agent);
      }
      break;

    // Its own prompts go with it, and no other's: any conversation that ended
    // in the folder (a tab closed) took the floor's standing ask off the desk
    // and set a working one idle, until the host's next registration said both
    // again, up to a minute (0.20.5). What the desk's own Claude Code asks is
    // its host's to take back, while that host is heard (`gone`, case 'ask').
    case 'SessionEnd': {
      store.endSession(sessionId);
      if (live) dropPrompts(store, live, { channel, agent, key, sessionId }, (r) => (r.host_ask ? !mirrored : true) && (!r.session_id || r.session_id === sessionId));
      const open = live?.pending.get(key);
      // The end took the mark off the conversation's row; an ask on it stands.
      if (open?.session_id === sessionId) store.setAwaiting(sessionId, 'permission_request', open.summary);
      if (!open && !(hostAsks && hosted.sdk_session_id !== sessionId)) state('idle');
      break;
    }

    /**
     * The window is compacting. From PreCompact to PostCompact the desk is
     * busy and nothing it is sent is read — measured 15 s for 136k tokens on
     * a probe, 37–150 s on real desks — and the floor used to show nothing at
     * all for it: the desk read idle, a message sent meanwhile errored after
     * twenty seconds, and the summary arrived as a wall of the operator's
     * words (issue #15). State, which is the hooks' to report; the summary is
     * the transcript's and the host files it as a system record.
     */
    case 'PreCompact':
      store.setCompacting(sessionId, str(body.trigger));
      state('working');
      live?.publish(key, { type: 'compacting', compacting: { since: new Date().toISOString(), trigger: str(body.trigger) } });
      break;

    case 'PostCompact':
      store.clearCompacting(sessionId);
      live?.publish(key, { type: 'compacting', compacting: null });
      break;

    /**
     * A model switch, from the window: `requested_model` is what was asked
     * for (a name, "sonnet"), `to_model` the id it resolved to, `source`
     * command / picker / sdk / auto / resume. Asked-for on Pre, confirmed on
     * Post — the page shows the two apart (issue #10), and the session's
     * `model` column, written once at SessionStart before this, follows a
     * mid-session change at last.
     */
    case 'PreModelSwitch':
      if (str(body.to_model) || str(body.requested_model)) {
        store.setRequested(channel, agent, { model: str(body.to_model) ?? str(body.requested_model) });
        live?.publish(key, { type: 'session', session_id: sessionId });
      }
      break;

    case 'PostModelSwitch':
      if (str(body.to_model)) {
        store.setModel(sessionId, str(body.to_model));
        live?.publish(key, { type: 'session', session_id: sessionId });
      }
      break;

    case 'UserPromptSubmit':
      // The human just typed. By definition they are not the blocker any more,
      // which is why this event clears the queue entry above rather than waiting
      // for the turn to finish.
      if (body.message && !mirrored) recorded = turn('user', body.message);
      state('working');
      break;

    case 'Stop':
      if (body.last_assistant_message && !mirrored) recorded = turn('assistant', body.last_assistant_message);
      state('idle');
      break;

    case 'PreToolUse':
      // Recorded as the tool *starts*, so the floor shows what is happening now
      // rather than what finished a moment ago. PostToolUse would be the honest
      // record of completion, but by then the interesting second has passed.
      if (str(body.tool_name) && !mirrored) {
        recorded = turn('tool', toolSummary(body.tool_name, body.tool_input), body.tool_name);
      }
      state('working');
      break;

    /**
     * A permission prompt, straight from the session that opened it.
     *
     * This is why the floor never has to read a prompt off a screen to know one
     * is open: Claude Code says so. Answering it is a keystroke sent into the
     * window (see host/index.js), which is exactly what the person sitting at
     * it would do — and either of them can be the one who does it.
     */
    case 'PermissionRequest': {
      if (hostAsks) break;
      const summary = str(body.tool_name)
        ? toolSummary(body.tool_name, body.tool_input)
        : 'a tool needs a permission decision';
      store.setAwaiting(sessionId, 'permission_request', summary);
      // The id is only ever used to notice that an answer arrived for a prompt
      // that has since closed — the window itself is answered with a keystroke.
      live?.pending.set(key, {
        request_id: `${sessionId}:${body.tool_name ?? 'tool'}:${Date.parse(new Date().toISOString())}`,
        // The window asking, so only its own work closes the prompt (above).
        session_id: sessionId,
        tool: str(body.tool_name) ?? 'tool',
        // A question is a form, and the host goes and reads it off the pane —
        // a walk of the tabs, a second or two. Until it comes back the panel
        // shows a spinner, because showing Approve/Deny/Cancel in the meantime
        // offered an answer to a question that was not the one being asked.
        // (This used to say the form is on the pane "rather than in this
        // event". It is in this event too, since 2026-09-11 — see `asked`.)
        reading: str(body.tool_name) === 'AskUserQuestion',
        // The form as the call asked it, kept for the pane that cannot show
        // it: see `formFromInput`, and the 'prompt' case below for which of
        // the two is drawn. Null for anything that is not a question, and for
        // a hook too old to carry the questions.
        asked: str(body.tool_name) === 'AskUserQuestion' ? formFromInput(body.tool_input?.questions) : null,
        summary: clip(summary, 500),
        message: clip(body.notification_message ?? body.message, 500),
        at: new Date().toISOString(),
      });
      state('awaiting');
      live?.publish(key, { type: 'permission', request: live.pending.get(key) });
      askForOptions(store, live, channel, agent, live?.pending.get(key)?.request_id);
      break;
    }

    case 'Notification': {
      const kind = str(body.notification_type);
      if (!AWAITING_NOTIFICATIONS.has(kind)) break;
      if (hostAsks && kind === 'permission_prompt') break;
      const said = clip(body.notification_message, 500);
      const open = live?.pending.get(key);

      // A notification that is only the tail of a prompt already answered.
      //
      // Claude Code announces a prompt twice: PermissionRequest, then this,
      // about six seconds later. Answer inside those six seconds — which is
      // what answering promptly looks like — and this arrives for a question
      // that is no longer being asked. It used to re-light the desk and, worse,
      // rebuild the prompt below (there is no request outstanding, so the
      // synthesis fired), putting a phantom back on screen seconds after the
      // operator had dealt with the real one. Clicking it earned an error
      // saying the answer had not landed, which was true and thoroughly
      // misleading.
      //
      // A decision this recent, with nothing outstanding, means this is that
      // echo. Ignored entirely — not merely left without buttons.
      const echo = !open ? live?.answered.get(key) : null;
      if (echo && !echo.landed && Date.now() - (echo.answered_at ?? 0) < ANSWER_ECHO_MS) break;

      store.setAwaiting(sessionId, kind, said);

      // A permission prompt the floor can see but cannot answer is a dead box.
      //
      // Two hooks announce a prompt: PermissionRequest, which carries what is
      // being asked and is what puts Approve/Deny on the desk, and a
      // Notification six seconds later, which carries neither. They are
      // independent, and when only the second arrives the floor drew an alert
      // with no summary and no buttons — a desk visibly stuck with nothing on
      // screen to do about it, while the window sat holding the question and
      // refused every message sent to it.
      //
      // The request id exists only to notice an answer arriving for a prompt
      // that has since closed; answering is a keystroke into the pane and needs
      // nothing from the hook. So one is made up here. Pressing it when the
      // window is no longer asking is safe: answerPrompt looks at the pane
      // before it sends anything and refuses if no question is on screen.
      if (kind === 'permission_prompt' && live && !open) {
        live.pending.set(key, {
          request_id: `${sessionId}:notification:${Date.now()}`,
          session_id: sessionId,
          tool: null,
          // Never empty. "permission prompt —" with nothing after it tells the
          // operator less than the desk already told them.
          summary: said || 'the window is waiting for a permission decision',
          message: said,
          at: new Date().toISOString(),
        });
        live.publish(key, { type: 'permission', request: live.pending.get(key) });
        askForOptions(store, live, channel, agent, live.pending.get(key).request_id);
      }
      break;
    }

    case 'StopFailure': {
      // An API error is not a human-blocking prompt, but it is the other way a
      // window silently stops making progress, and it reads the same from across
      // the room. It goes in the queue so nobody waits on a dead turn.
      //
      // What Claude Code says about it: on 2.1.300 `error` is a short code
      // ("invalid_request") and the words are `last_assistant_message`
      // ("Autocompact is thrashing: the context refilled to the limit within
      // 3 turns…"); `error_details` is there when it is; `error_type` /
      // `error_message` are what 2.1.2xx sent. None of the new ones were read,
      // so nine of the thirty-two error turns on the live board said only
      // "the turn ended with an API error" (issue #15). Whatever it was, it
      // is said here. The turn itself comes from the transcript on a mirrored
      // desk — the same record, flagged isApiErrorMessage, filed by the host
      // as an error — and from here on one no host reads.
      const code = str(body.error) ?? str(body.error_type);
      const words = str(body.last_assistant_message) ?? str(body.error_message) ?? str(body.error_details);
      // Signed out: what was observed and the remedy the floor runs, never
      // Claude Code's "Please run /login" (host/claude.js signedOutText).
      const said = code === 'authentication_failed' || /^\s*Not logged in\b/i.test(words ?? '')
        ? SIGNED_OUT_WORDS
        : code && words ? `${code}: ${words}` : words ?? code ?? 'the turn ended with an API error';
      const why = errorCodeOf(said);
      if (!mirrored) recorded = turn('error', said, null, null, why);
      store.setAwaiting(sessionId, 'error', clip(said, 500), why);
      break;
    }

    default:
      break;
  }

  return { ok: true, event, channel, agent, persona: persona.persona, turn_id: recorded };
}

/**
 * State that is live rather than stored: the text of a reply while it streams,
 * the permission prompts hosts are waiting on, the browsers watching a desk,
 * and the hosts waiting for work. All of it is rebuilt from the hosts within a
 * minute of a restart — they re-register and re-announce anything pending — so
 * a table would be a table of things that are about to be wrong.
 */
/**
 * The host<->board protocol version, and the words a host is refused in when
 * its number is not the board's (task #288 on the desktop channel).
 *
 * The number is `protocol` in package.json and host/package.json, read off
 * each build (the board's is on /health and /api/state, the host's is sent
 * on every registration). It covers what crosses /api/host/*: the register
 * body and reply, the work items and their payloads, the events. It moves
 * when one side would read the other's words wrongly — a field renamed, a
 * kind dropped, a reply's shape changed — and not for a field added, which
 * each side already reads as absent. Until now the server, the host and the
 * plugin moved in lockstep (`npm run set-version`) and nothing checked; a
 * host packaged in the desktop app updates on its own schedule, and the
 * first sign of a mismatch must be a sentence, not a desk that quietly
 * takes no message.
 *
 * Equal or refused, with no range: a host behind the board and a host ahead
 * of it are both refused, because "the board reads a newer host's events"
 * is a claim about code that does not exist yet. A host that sends no
 * number is one from before there was one, and is refused the same way,
 * naming the build it is on.
 *
 * The words say what to do, and that depends on who runs the host: the
 * desktop app updates its own host, and launchd's host is the clone's code
 * once it restarts (a deploy that rebuilt the board and left the host
 * running is exactly this). Said by the board on the refused registration,
 * in the host's log, to the app through its port, and on /api/floor's hosts.
 */
export function protocolRefusal({ board, host }) {
  const b = Number(board?.protocol);
  const h = host?.protocol == null ? null : Number(host.protocol);
  if (Number.isFinite(h) && h === b) return null;
  const name = host?.name ? `The host "${host.name}"` : 'This host';
  const hv = host?.version ? `build ${host.version}` : 'an unknown build';
  const bv = board?.version ? `build ${board.version}` : 'an unknown build';
  const speaks = h == null ? `sends no protocol version (${hv}, from before there was one)` : `speaks protocol ${h} (${hv})`;
  const which = h == null || h < b ? 'behind' : 'ahead of';
  const by = host?.supervisor === 'app' ? 'app' : 'launchd';
  // Only remedies that work for the host refused. "Or update it from the
  // page" was offered to launchd's host here until the 0.14.5 review (F4),
  // and cannot work: the page's update is carried out by the host beside the
  // board's container, and a refused host is not on the board to do it (its
  // registration is refused before noteHost hears it, so Update answers "No
  // host on this board's machine has reported in"; measured on the rig).
  const fix = which === 'behind'
    ? (by === 'app' ? 'Update the Orchestratinator app, which carries the host.' : 'Restart the host so it runs the clone\'s current code.')
    : (by === 'app' ? 'Update the board to the app\'s build, or install the app build that matches it.' : 'Rebuild the board from the clone the host runs from.');
  return `${name} is ${which} this board: it ${speaks} and the board speaks protocol ${b} (${bv}). The two must match. ${fix}`;
}

/**
 * Move what the board holds in memory about a desk to its new id after a
 * rename (0.18.4): a standing prompt, a delivery note, a waiting job, the
 * quiet time after a nudge, and the rest. `move(key)` gives a key's new
 * form, or null to leave it. Without this, a prompt standing on the desk
 * left the floor until the host's next heartbeat said it again under the
 * new name, up to a minute.
 */
export function rekeyLive(live, move) {
  for (const m of Object.values(live)) {
    if (m instanceof Map) {
      for (const k of [...m.keys()]) {
        if (typeof k !== 'string') continue;
        const nk = move(k);
        if (!nk || nk === k) continue;
        const v = Map.prototype.get.call(m, k);
        const behind = m.behind?.get(k);
        if (m.behind) m.behind.delete(k);
        Map.prototype.delete.call(m, k);
        Map.prototype.set.call(m, nk, v);
        if (behind) m.behind.set(nk, behind);
      }
    } else if (m instanceof Set) {
      for (const k of [...m]) {
        const nk = typeof k === 'string' ? move(k) : null;
        if (nk && nk !== k) { m.delete(k); m.add(nk); }
      }
    }
  }
}

/**
 * A desk's delivery note as /api/floor carries it, or null once it is older
 * than DELIVERY_STALE_MS (the backstop described where it is read). Dropping
 * it is said on the desk's stream too (P14, 0.19.8): an open panel reads its
 * note from the stream alone, and kept drawing the held bubble past the drop.
 */
export function deliveryNow(live, k, nowMs) {
  const q = live ? live.delivery.get(k) ?? null : null;
  if (!q) return null;
  if (nowMs - Date.parse(q.at) < DELIVERY_STALE_MS) return q;
  live.delivery.delete(k);
  live.deliveryEarlier.delete(k);
  live.publish(k, { type: 'delivery', delivery: null });
  return null;
}

/** A record of what an agent was told (`before_was`), to compare; '' for none. */
const wasKey = (w) => (w ? JSON.stringify([w.meeting_id, w.session_id ?? null, w.lead ?? '', w.waits ?? null, w.told_at]) : '');

/**
 * A message that carried a room's notes (`before`, queueChat) never reached
 * the agent: it is owed them again, by the record as it was before they were
 * put on it (`before_was`). They were written down as told when the message
 * was queued, so without this the person's words sent again went without
 * them, and an agent stayed in a room, or out of one, that it was never told
 * of. What is owed is worked out afresh, so a room ended since is not said.
 *
 * Three rules, for messages lost more than one at a time (QA, 0.20.7):
 * - Once an item. A host sends a batch again when its connection broke, and
 *   the same loss said twice took back a note the agent had been given since,
 *   and it was said twice. Marked on the item's row (`before_lost`), since
 *   the board may have restarted in between.
 * - Back to before the first of several lost in a row. The second's
 *   `before_was` says the first was told: with a lead appointed between the
 *   two, the agent stood as told of a room it never heard of, and its next
 *   message named only the lead.
 * - Not when a message queued since carries the same notes: that one began
 *   from the record this would put back.
 */
export function notesUnsaid(store, live, item) {
  if (!item?.payload?.before?.length || item.payload.before_lost) return;
  const { channel, agent } = item;
  store.markNotesLost(item.id);
  const carried = store.notesWork(item.id);
  let first = item;
  for (const w of carried.filter((x) => x.id < item.id).reverse()) {
    if (!w.payload.before_lost) break;
    first = w;
  }
  const was = first.payload.before_was;
  if (carried.some((w) => w.id > item.id && !w.payload.before_lost && wasKey(w.payload.before_was) === wasKey(was))) return;
  if (was) {
    store.setRoomTold(channel, agent, was.meeting_id, was.session_id ?? null);
    store.setRoomToldLead(channel, agent, was.lead ?? '');
    store.setRoomToldWaits(channel, agent, was.waits ?? null);
    store.setRoomToldSince(channel, agent, was.told_at);
    return;
  }
  const now = store.listRoomTold().find((t) => t.channel === channel && t.agent === agent);
  if (now) live.roomOwed.set(deskKey(channel, agent), { room: now.meeting_id, at: now.told_at });
  store.clearRoomTold(channel, agent);
}

/** The notes still standing behind a desk's newest one (live.deliveryEarlier), oldest first; [] for none. */
export const deliveryEarlierNow = (live, k) => (live?.delivery.get(k) ? live.deliveryEarlier.get(k) ?? [] : []);

/** A desk's notes as its stream says them: the newest as ever, and `earlier` only when one stands. */
export function deliveryEvent(live, k) {
  const earlier = deliveryEarlierNow(live, k);
  return { type: 'delivery', delivery: live.delivery.get(k) ?? null, ...(earlier.length ? { earlier } : {}) };
}

/**
 * Take down a desk's notes: all of them, or with `text` only the ones for
 * that message. When the newest goes and others stand, the last of those is
 * the newest. True when anything went.
 */
export function dropDelivery(live, k, text = null) {
  const q = live.delivery.get(k);
  const kept = live.deliveryEarlier.get(k) ?? [];
  if (text == null) {
    live.deliveryEarlier.delete(k);
    return live.delivery.delete(k) || kept.length > 0;
  }
  const is = (n) => squash(text).includes(squash(n.text));
  const rest = kept.filter((n) => !is(n));
  let went = rest.length !== kept.length;
  if (q && q.state !== 'done' && is(q)) {
    went = true;
    if (rest.length) live.delivery.set(k, rest.pop()); else live.delivery.delete(k);
  }
  if (rest.length) live.deliveryEarlier.set(k, rest); else live.deliveryEarlier.delete(k);
  return went;
}

export function createLive() {
  const partial = new Map();   // deskKey -> text of the reply so far
  /** What each host's protocol probe said about its Claude Code (task 351,
   *  host/canary.js), by host id: re-said at every registration, so a board
   *  that restarted has it again within a heartbeat. */
  const canary = new Map();
  const pending = new AskMap(); // deskKey -> the prompt shown { request_id, tool, summary, message, at, more }, the rest behind it
  // Prompts the operator has answered, kept only until the answer is known to
  // have landed. The floor drops a desk's prompt the moment a decision is made,
  // so if the keystroke turns out not to have taken there is nothing left to put
  // back — unless it was kept here. See the answer_failed case in
  // applyHostEvent, which is what puts it back.
  const answered = new Map(); // deskKey -> { request_id, tool, summary, message, at }
  // The newest message from its meeting's lead said into each member's
  // conversation (passLeadMail), by deskKey -> message id.
  const leadPassed = new Map();
  // Desks owed a room's enter notice that has not ridden a message yet
  // (OR-222, noticeRooms), by deskKey -> { room, at }: when the board first
  // saw the desk in the room, which is where its part in the meeting begins
  // (passLeadMail's anchor, and room_told.told_at once it is told). In
  // memory: after a restart it begins at the board's first look.
  const roomOwed = new Map();
  // Rooms ended by End meeting, which is final: such a room holds nobody,
  // at this look or a later one (noticeRooms), until it is opened again.
  const roomsEnded = new Set();
  // Conversations a phone's Resume asked a host to reopen and has not heard
  // the end of (settleResumes), by "<meeting>|<agent>". In memory: after a
  // board restart the record still names the conversation each member is for.
  const resuming = new Map();
  // When a desk's prompt was last closed by its window's work, so a
  // heartbeat that read the pane just before is not believed (RESAY_QUIET_MS).
  const clearedAt = new Map(); // deskKey -> ms
  /**
   * Messages a window has taken but not yet turned into a turn.
   *
   * A desk that is working queues what you send it and reads it at its next
   * step. Between those two moments the message exists — the window has it,
   * the transcript says so — but it is not in the conversation, so nothing the
   * board draws from turns can show it. Kept here so the composer can say
   * "queued" for those few seconds instead of counting to thirty and calling
   * it lost. Dropped the moment the real turn arrives; see the `turn` case.
   */
  const delivery = new Map(); // deskKey -> { state, text, at, held, waits? }
  /**
   * The notes a later one took the place of while their own messages were
   * still on their way, oldest first (OR-226). `delivery` holds one note a
   * desk, the newest, and that is what a phone reads. Two messages sent
   * while a desk asked were each held by its host, and the second note
   * replaced the first: the floor drew one held message of two, and the
   * panel that had sent the first counted to thirty and called it "not
   * recorded" while the host held it. Each goes when its own turn comes.
   */
  const deliveryEarlier = new Map(); // deskKey -> [{ state, text, at, held, waits? }]
  /**
   * Where the conversation stood when the operator's message was accepted:
   * the id of the desk's last user turn at that moment, per desk.
   *
   * The `delivery` case has to tell "the turn beat the note here" from "an
   * older turn happens to say the same words". Text alone cannot: the most
   * repeated message on this board is the one word "nudge", so a second nudge
   * always finds the first as the desk's last user turn, and matching on words
   * dropped its note every time — the bubble sat on "sending…" and then said
   * "not recorded" about a message the window was holding. A turn counts as
   * this message arriving only if it was recorded after the send.
   */
  const sentAfter = new Map(); // deskKey -> id of the last user turn when the send was accepted
  const nudged = new Map();    // deskKey -> ms the bell's word was last sent to it (markNudges)
  // deskKeys whose last nudge in `nudged` was Autopilot's, not an operator's:
  // a press on Nudge all is not kept off them by the quiet time (markNudges' `auto`).
  const nudgedAuto = new Set();
  const watchers = new Map();  // deskKey -> Set<fn>
  const waiters = new Map();   // host_id -> wake fn for a held work request
  const rescanAsked = new Map(); // host_id -> ms when it was last asked to look at its roots
  /**
   * What each host found under its roots that could become a desk, as it last
   * reported it — for the floor's "take a desk" dialog. In memory like the
   * rest of this: a host names the list on every registration, so it is
   * rebuilt within a minute of a restart and a table would only be a table of
   * things about to be wrong. Served by its own GET, never in /api/floor,
   * which every open page polls every couple of seconds.
   */
  const folders = new Map(); // host_id -> { at, roots, folders, dialog }
  /** Hosts refused at registration for their protocol (protocolRefusal), by
   *  id: the words, and what the host said it was. In memory like the rest —
   *  a refused host keeps trying, so it is said again within a minute, and
   *  it is dropped the moment the host registers. */
  const refused = new Map();       // host_id -> { name, at, why, protocol, version, supervisor }
  /**
   * Each desk's conversations as its host last listed them, for the session
   * picker — in memory for the same reason the folder list is: the host
   * answers the ask with a fresh list every time, and the picker reads it by
   * its own GET rather than through the page's poll. `sessionsAsked` is the
   * throttle: one walk of thirty transcripts per desk per few seconds, not
   * one per click.
   */
  const sessions = new Map();      // deskKey -> { at, rows }
  const sessionsAsked = new Map(); // deskKey -> ms when the host was last asked to list them
  /** The folder each host last listed for the picker — one level, with the
   *  folder itself. In memory like the rest; the picker asks again on open. */
  const browse = new Map();        // host_id -> { at, requested, path, root, parent, self, entries, error }
  /** Where each host's own folder dialog has got to — open on its screen,
   *  chosen, closed without a choice, or failed. In memory like the rest: it
   *  is the answer to a click made seconds ago, and worth nothing after. */
  const pick = new Map();          // host_id -> { at, state, start, path, parent, error, why }
  /** Conversations read whole off a host's disk, for reading — see READS_MAX.
   *  Keyed by desk and session; the newest few, the oldest dropped. */
  const reads = new Map();         // readKey -> { request_id, session_id, asked_at, at, rows, done, error }
  /** The recent list each host last answered with, and the last few searches
   *  — see HISTORY_MIN_MS. A search is its own record, by id, because two
   *  people can be searching for different things at once. */
  const recent = new Map();        // host_id -> { request_id, asked_ms, at, rows, error }
  const searches = new Map();      // search id -> { id, query, deep, asked_ms, hosts: Map(host_id -> { name, at, rows, files, ms, error }) }
  /**
   * What became of each take the board accepted and handed to a host: asked,
   * then seated or refused in the host's words. See TAKES_MAX and noteTake.
   *
   * The board accepting a take is not the take, and until this there was one
   * place a host's refusal could be read: an error turn on a desk the board
   * has a hosted row for. A move between floors has such a desk, the one it
   * is leaving. A plain take has none until the host says `bound`, and a
   * release never has one, because the desk being released sits on another
   * instance. Both refusals were dropped by the ownership check below and
   * reached no floor at all (the gap PR #33 closed for a move only).
   */
  const takes = new Map();         // takeKey -> { host_id, path, channel, agent, mode, from_board, asked_at, state, at, error, code }
  /** A second session being closed because it is in no meeting room now:
   *  when the host was asked, so it is asked once and not at every poll. */
  const closing = new Map();       // deskKey -> ms
  /** A renamed desk's reconnect asked of a host from before 0.19.9, which
   *  does not read `names` (reconnectRenamed): the desk's line it writes for
   *  that reconnect is not said (OLD_RECONNECT_SAID). */
  const oldRenews = new Map();     // deskKey -> { host_id, until }
  /** Open meeting rooms the sweep found silent: when it first looked, and
   *  the touch it was silent since (sweepTwins' `stillWatched`). */
  const unheard = new Map();       // room id -> { at, live_at }
  /** Seats that were just left: when, so their closed windows' last hooks
   *  do not seat them again (ingestHookEvent). */
  const left = new Map();          // deskKey -> ms
  /** Floor windows with no MCP session: since when, and the reconnects the
   *  board has asked of their host since (reconnectDue). */
  const reconnect = new Map();     // deskKey -> { since, tries, at }
  /** What each desk's Claude Code is waiting on, as its host last said it
   *  (cleanWaiting): a background job it started, or a foreground command
   *  running a while. In memory: the host says it again at every
   *  registration, so a board that restarted has it within a heartbeat. */
  const waiting = new Map();       // deskKey -> { kind, count, label, since }
  /** When each desk last worked, on its host's clock (a `state: working`'s
   *  `at`, or the `at` of a turn of its own conversation that is not a
   *  replay), and the `at` of the API error read off its transcript that
   *  stands on it now (applyHostEvent's `turn` case; QA, 0.17.6 M2). In
   *  memory: after a restart the host's `replay` mark is what keeps an old
   *  error from standing. */
  const workedAt = new Map();      // deskKey -> ms
  /** workedAt only rises, so a time later than the host's own now counts as
   *  now (QA's owed item on #79): one future-dated record (a host clock set
   *  wrong for a moment) otherwise held every later error as "older than the
   *  desk's last work" until the board restarted. The host's now, not the
   *  board's (QA's F1 on #80): workedAt and an error's `at` are both on the
   *  host's clock, so a host running two minutes ahead had its work clamped
   *  two minutes back, and an old error re-sent after new work stood again.
   *  The host says its clock at each registration (`hostSkew`); one from
   *  before says nothing and is bounded by the board's now, as before.
   *  Filled from the hosts' rows at the router's start (0.19.9). */
  const hostSkew = new Map();      // hostId -> ms the host's clock is ahead of the board's
  const hostNow = (hostId) => Date.now() + (hostSkew.get(hostId) ?? 0);
  const noteWorked = (key, at, now = Date.now()) => {
    const t = Math.min(at, now);
    if (t > (workedAt.get(key) ?? -Infinity)) workedAt.set(key, t);
  };
  const apiErrorAt = new Map();    // deskKey -> ms
  const limitAt = new Map();       // deskKey -> ms: the record that last said a usage limit
  /** What the host last said of the desk's turn, 'working' or 'idle': an
   *  error cleared by a late reply puts the desk back to it (QA, 0.17.6). */
  const hostSaid = new Map();      // deskKey -> 'working' | 'idle'
  /** Whether VS Code can open each desk's conversation, as its host last
   *  said it (0.18.6, editorOpensFor). In memory: said again at every
   *  registration. */
  const editorOpens = new Map();   // deskKey -> { session, opens }
  /** Desks handed to VS Code with no conversation on disk to open, as their
   *  host last said on a holder report (handed_empty, host/desk.js report):
   *  the page settles Open in VS Code on it. In memory, like editorOpens. */
  const handedEmpty = new Set();   // deskKey
  return {
    takes,
    oldRenews,
    waiting,
    workedAt,
    noteWorked,
    hostSkew,
    hostNow,
    apiErrorAt,
    limitAt,
    hostSaid,
    editorOpens,
    handedEmpty,
    reconnect,
    closing,
    unheard,
    left,
    recent,
    searches,
    refused,
    canary, partial,
    folders,
    sessions,
    sessionsAsked,
    browse,
    pick,
    reads,
    pending,
    answered,
    leadPassed,
    roomOwed,
    roomsEnded,
    resuming,
    clearedAt,
    delivery,
    deliveryEarlier,
    sentAfter,
    nudged,
    nudgedAuto,
    rescanAsked,
    subscribe(key, fn) {
      if (!watchers.has(key)) watchers.set(key, new Set());
      watchers.get(key).add(fn);
      return () => watchers.get(key)?.delete(fn);
    },
    publish(key, event) {
      for (const fn of watchers.get(key) ?? []) {
        try { fn(event); } catch { /* a dead browser must not break the rest */ }
      }
    },
    wait(hostId, ms) {
      return new Promise((resolve) => {
        const timer = setTimeout(() => { waiters.delete(hostId); resolve(); }, ms);
        waiters.set(hostId, () => { clearTimeout(timer); waiters.delete(hostId); resolve(); });
      });
    },
    wake(hostId) {
      waiters.get(hostId)?.();
    },
  };
}

/**
 * Ask every host that is here to look at its roots again.
 *
 * A host learns its desks by walking the filesystem, and until 2026-09-02 it
 * did that once, at boot. So the most ordinary thing a person does — point a
 * repo's .mcp.json at this board, or at a new channel, and open Claude Code
 * there — left the compose box saying "No host on this board is running that
 * repo" until a launchd job was restarted, while the hooks (which read the file
 * per event) were already relaying the conversation. Hosts now look again
 * before every heartbeat on their own; this is how to make one look sooner. The
 * board does not know whose roots a repo is under, so it asks every host that
 * is here, and each answers by registering again with what it found.
 *
 * Throttled per host unless forced. A session starting in a repo on a machine
 * with no host at all would otherwise have every host walking its disk on
 * every start, for a desk none of them can ever find. Forced is the button:
 * one click, one look, no waiting to learn whether the throttle ate it.
 */
const RESCAN_MIN_MS = 15_000;
// One session listing per desk per this long — see /api/floor/sessions.
const SESSIONS_MIN_MS = Number(process.env.ORCH_SESSIONS_MIN_MS ?? 5_000);
// A session id is a file name under the project dir; what --resume is handed.
const SESSION_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
/**
 * A conversation read whole, for reading. How many the board keeps in memory
 * at once, how many rows of one it will take, and how many it serves per GET.
 *
 * In memory and few on purpose. `turns` is a live tail — the newest 400 rows
 * a desk, by design (TURN_RETENTION) — and the archive is the transcript on
 * the workstation that wrote it. Reading one "as it was" therefore means the
 * host reading that file, and the board holding the result only for as long
 * as somebody is looking at it: a copy in the database would be the complete
 * duplicate this server has always declined to keep.
 */
const READS_MAX = 4;
const READ_ROWS_MAX = 50_000;
const READ_PAGE_MAX = 1000;
const readKey = (channel, agent, sessionId) => `${deskKey(channel, agent)}|${sessionId}`;
/**
 * History across every desk: the recent list and the search. Both are read
 * off the hosts' transcripts and held here in memory, per host, with the
 * host's own time on each answer — see host/history.js for why it is the
 * transcripts and not this server's tables.
 *
 * A recent list is asked of a host at most this often, for the reason the
 * per-desk list is: it is a walk of every folder's transcripts, and one per
 * click would have a dialog walking the disk on every open. A search is not
 * one per keystroke for the same reason, and the same words asked again
 * inside this long are answered with the search already running.
 */
const HISTORY_MIN_MS = Number(process.env.ORCH_HISTORY_MIN_MS ?? 5_000);
const HISTORY_ROWS_MAX = 100;
const SEARCHES_MAX = 4;
const QUERY_MIN = 2;
const QUERY_MAX = 200;
export function askRescan(store, live, { channel, agent, why, force = false, operator = undefined }) {
  const now = Date.now();
  const asked = [];
  // `operator`: only that operator's hosts (board.relay v5); undefined for
  // the board's own asks, which go to every host.
  for (const h of store.listHosts().filter((x) => operator === undefined || (x.operator ?? null) === operator)) {
    if (secondsSince(iso(h.last_seen), now) >= HOST_STALE_SECONDS) continue;
    if (!force && now - (live.rescanAsked.get(h.host_id) ?? 0) < RESCAN_MIN_MS) continue;
    live.rescanAsked.set(h.host_id, now);
    store.enqueueHostWork(h.host_id, channel, agent, 'rescan', { why });
    live.wake(h.host_id);
    asked.push(h.name ?? h.host_id);
  }
  return asked;
}

/**
 * Apply one event from a host about one of its desks.
 *
 * A hosted session is written into the same tables as a reported one, so the
 * rest of the floor — the queue, the staleness rule, the chat panel — cannot
 * tell the difference and does not need to. The extra state a host has that a
 * hook doesn't (the reply as it streams, a prompt it is holding open) lives in
 * `live`.
 */
/**
 * A question a meeting's member asks the operator goes to the meeting's lead
 * instead (0.17.14; costmo: "if they end up send a question to the operator
 * directly, the system should intercept it and deliver it to the meeting
 * leader to be parsed and reposted … technical limitations and details need
 * to be hidden"). True when it was passed on; the caller then files nothing,
 * so it is never a prompt, a Needs you row, a push or a queue entry.
 *
 * Only an AskUserQuestion on a desk the floor runs (a host's ask), from a
 * desk present in a live meeting whose lead is another agent there, and only
 * while that lead can take a message now (deliverable, not signed out): a
 * lead whose host is offline, or whose conversation an editor holds, would
 * leave the question with nobody, so the operator is asked as before. A
 * permission is never passed on: a lead cannot allow another desk's tool
 * use. A question typed as plain text is not seen here; the notices ask the
 * agents to send those to the lead (leadNoticeWords).
 *
 * Three things, in this order: the question as a board message from the
 * member to the lead (its record, with every choice); the member's Claude
 * Code answered with words saying where it went (a deny, which is how a
 * tool's caller hears a reason); one line said into the lead's conversation
 * now, so a lead mid-turn hears it between steps and a stopped one is
 * started. And a note in the room, which the room window and a phone draw
 * ("Mobile Dev's question for you went to Coordinator.").
 */
function leadReroute(store, live, hostId, channel, agent, rid, ev) {
  // A heartbeat says a standing ask again until its host has answered it,
  // and it is passed on once. Kept on disk (lead_rerouted, 0.17.15, QA's
  // L2): a board restarted before the deny reached the member passed it on
  // a second time when it was memory.
  if (store.wasRerouted(rid)) return true;
  const room = store.liveMeetingOf?.(channel, agent);
  const lead = room ? meetingLead(room) : null;
  if (!lead || lead === agent) return false;
  const lh = store.hostedDesk(channel, lead);
  const ok = deliverable(lh);
  if (ok.error || signedOutWhy(lh)) return false;
  const questions = Array.isArray(ev.tool_input?.questions) ? ev.tool_input.questions : [];
  const name = (a) => store.agentLabel?.(a) ?? a;
  const draft = leadRerouteWords({ asker: agent, lead, room: room.id, msgId: 0, questions, name });
  const msgId = store.insertMessage(channel, agent, lead, draft.mail);
  const words = leadRerouteWords({ asker: agent, lead, room: room.id, msgId, questions, name });
  store.enqueueHostWork(hostId, channel, agent, 'permission', { request_id: rid, decision: 'deny', reason: words.deny });
  (live.queueChat ?? ((...a) => store.enqueueHostWork(a[0], a[1], a[2], 'chat', a[3])))(lh.host_id, channel, lead, { text: words.notice, notice: true });
  // That line is the lead's word of this mail: passLeadMail says nothing
  // more of it (or of anything older).
  const lk = deskKey(channel, lead);
  if ((live.leadPassed?.get(lk) ?? 0) < msgId) live.leadPassed?.set(lk, msgId);
  store.addMeetingNote?.(room.id, agent, null, 'lead_rerouted', `${store.personaName?.(agent) ?? agent}'s question for you went to ${store.personaName?.(lead) ?? lead}.`, lead);
  // Bounded: a board up for weeks forgets the oldest of 500.
  store.noteRerouted(rid);
  live.wake?.(hostId);
  if (lh.host_id !== hostId) live.wake?.(lh.host_id);
  return true;
}

function applyHostEvent(store, live, hostId, ev) {
  // A step of an update this host is carrying out: about the board, not a desk.
  if (str(ev.type) === 'update') return live.updates?.applyEvent(hostId, ev) ?? false;
  // An answer about an add-on, or its state (src/addons.js): about the host
  // too, and read there.
  if (str(ev.type) === 'addon' || str(ev.type) === 'addon-state') return live.addons?.applyEvent(hostId, ev) ?? false;
  // The protocol probe's result for this host's Claude Code (task 351): about
  // the host, said the moment the probe ends, and again at each registration.
  if (str(ev.type) === 'canary') {
    const c = canaryOf(ev.canary);
    if (!c) return false;
    live.canary?.set(hostId, c);
    return true;
  }
  // A folder listing is about the host, not a desk: kept per host for the
  // picker, before the desk checks below, which it has nothing to do with.
  if (str(ev.type) === 'browse') {
    const path = str(ev.path);
    if (!path) return false;
    const error = str(ev.error);
    live.browse.set(hostId, {
      at: str(ev.at) ?? new Date().toISOString(),
      requested: str(ev.requested) ?? path,
      path,
      root: str(ev.root),
      parent: str(ev.parent),
      error,
      self: error ? null : folderRecordOf(ev.self),
      entries: error || !Array.isArray(ev.entries) ? [] : ev.entries.map(folderRecordOf).filter(Boolean).slice(0, FOLDER_CAP),
    });
    return true;
  }
  // History is about the host too: every desk's conversations on that
  // machine, or what a search of them found. A row has to name a desk this
  // host runs — it is opened to read in that desk's panel, by that host — so
  // a row for anybody else's desk is dropped rather than served.
  if (str(ev.type) === 'history') {
    const requestId = str(ev.request_id);
    const mine = (r) => {
      const row = sessionRow(r);
      const channel = str(r?.channel);
      const agent = str(r?.agent);
      if (!row || !channel || !agent || store.hostedDesk(channel, agent)?.host_id !== hostId) return null;
      return { ...row, channel, agent };
    };
    const rows = (Array.isArray(ev.rows) ? ev.rows : []).slice(0, HISTORY_ROWS_MAX);
    const at = str(ev.at) ?? new Date().toISOString();
    if (str(ev.kind) === 'recent') {
      const held = live.recent.get(hostId);
      if (!held || held.request_id !== requestId) return false;
      held.at = at;
      held.error = str(ev.error);
      held.rows = rows.map(mine).filter(Boolean);
      return true;
    }
    if (str(ev.kind) === 'search') {
      const host = live.searches.get(requestId)?.hosts.get(hostId);
      if (!host) return false;
      host.at = at;
      host.error = str(ev.error);
      host.files = Number.isFinite(Number(ev.files)) ? Number(ev.files) : null;
      host.ms = Number.isFinite(Number(ev.ms)) ? Number(ev.ms) : null;
      host.rows = rows.map((r) => {
        const row = mine(r);
        if (!row) return null;
        const snippets = (Array.isArray(r.snippets) ? r.snippets : []).slice(0, 5).map((sn) => ({
          role: str(sn?.role), at: str(sn?.at), via: str(sn?.via), text: clip(str(sn?.text) ?? '', 400),
        })).filter((sn) => sn.role && sn.text);
        return { ...row, hits: Math.max(0, Number(r.hits) || 0), snippets };
      }).filter(Boolean);
      return true;
    }
    return false;
  }
  // The host's own folder dialog, like the listing above: about the host, not
  // a desk. A chosen folder arrives as a `browse` first — that is the record
  // the form is filled from and a take is checked against — so this keeps
  // only where the dialog has got to, for the page that is waiting on it.
  if (str(ev.type) === 'pick') {
    const state = str(ev.state);
    if (!PICK_STATES.has(state)) return false;
    const path = state === 'chosen' ? str(ev.path) : null;
    if (state === 'chosen' && !path) return false;
    live.pick.set(hostId, {
      at: str(ev.at) ?? new Date().toISOString(),
      state,
      start: str(ev.start),
      path,
      parent: state === 'chosen' ? str(ev.parent) : null,
      error: state === 'failed' ? str(ev.error) ?? 'the folder dialog failed and the host did not say how' : null,
      why: str(ev.why),
    });
    return true;
  }
  const channel = str(ev.channel);
  const agent = str(ev.agent);
  if (!channel || !agent) return false;
  const key = deskKey(channel, agent);
  // A desk just bound from the floor has no row until this says so — and if
  // it was another host's before (a folder moved between machines), it is
  // this host's now. So this one event is taken before the ownership check.
  // A host has rewritten a renamed desk's binding (0.18.4). The board's
  // records moved when the operator pressed ✓; this only ends the "Renaming…".
  if (str(ev.type) === 'renamed') {
    store.renamingDone?.(hostId, channel, agent);
    return true;
  }
  if (str(ev.type) === 'bound') {
    const cwd = str(ev.cwd);
    if (!cwd) return false;
    // Moved from another floor: the old seat goes with its hosted row, and
    // its agent row is retired so the board's own mechanism does not redraw
    // the seat on the next poll. A live MCP session un-retires itself, which
    // is right — the editor's chat follows the new binding on its next call
    // and is that new desk now.
    const from = ev.from && typeof ev.from === 'object' ? { channel: str(ev.from.channel), agent: str(ev.from.agent) } : null;
    if (from?.channel && from?.agent && (from.channel !== channel || from.agent !== agent)) {
      // A desk the operator put away (issue #20) is a flag on the seat it
      // leaves, and `unseat` takes the flag with the seat. Cleared, not
      // carried: the only way to move a hidden desk is to take it from
      // another floor's dialog, so the desk on the new floor is one the
      // operator just asked to see, and a pill there would hide it again.
      // This is the one door besides the pill that clears a flag, and it is
      // the operator's own hand — the agent's doors still leave it hidden.
      // Logged where the hide was (Decided 4: the drawing does not change
      // without a row), before the seat is gone.
      const wasHidden = store.isDeskHidden(from.channel, from.agent);
      store.unseat(from.channel, from.agent);
      if (wasHidden) store.logAdmin(from.channel, 'desk.show', { target: from.agent, detail: `restored by its move to ${channel}/${agent}` });
      store.retireAgent(from.channel, from.agent);
      live.pending.delete(deskKey(from.channel, from.agent));
      live.publish(deskKey(from.channel, from.agent), { type: 'state', state: 'offline' });
      // And the row on the floor it lands on is the agent's again. Every move
      // retires the row it leaves, so a desk moved back to a floor it was on
      // before found its row retired there, and a retired agent has no desk:
      // it was in no floor's payload until its new window's MCP connect
      // un-retired it — a second on a good move, and for good when that
      // window never came, which is what the live board's refused moves
      // showed (5 of 10 were moves back, the reported one among them; task
      // 253). The move is the operator seating the agent here (#24 Decided 1).
      store.unretireAgent(channel, agent);
    }
    // Released from another instance: the operator seating the agent here,
    // like a move (#24 Decided 1), so a row retired on this instance before
    // it left is the agent's again without waiting for its window to connect.
    const releasedFrom = str(ev.released_from);
    if (releasedFrom) store.unretireAgent(channel, agent);
    // A seat (one agent, several sessions: host/seats.js) that closed was
    // retired as it went, so that a second session's row does not stand on
    // the board after it. One made again under the same name is the
    // operator seating it, as a move is.
    if (str(ev.scope) === 'seat') store.unretireAgent(channel, agent);
    // And it is heard from again, if it was left a moment ago (ingestHookEvent).
    live.left.delete(key);
    // The host registers a moment before it says this, so a desk of its own in
    // this folder has its row already: what runs it, who holds it, its state.
    // Blanked here, as it was until 0.20.5, a desk whose Claude Code was
    // running had none until the next registration, up to a minute: a hook's
    // prompt was then raised in front of the host's own (`hostAsks`), and the
    // first Approve went to the one nobody was waiting on.
    const row = store.hostedDesk(channel, agent);
    const said = row?.host_id === hostId && row.cwd === cwd && row.state !== 'offline' ? row : null;
    store.hostDesk(channel, agent, hostId, cwd, {
      scope: str(ev.scope) ?? 'local',
      ...(said && { windowId: said.window_id, outsidePid: said.outside_pid, windowOpen: said.window_open, holders: said.holders, keepState: true }),
    });
    store.ensurePersona(channel, agent);
    store.logAdmin(channel, ev.from ? 'desk.moved' : 'desk.bound', { target: agent, detail: `${cwd}${str(ev.scope) === 'seat' ? ' — a desk beside the folder\'s own' : ''}${releasedFrom ? ` — released from ${releasedFrom}` : ''}` });
    settleTake(live, hostId, channel, agent, { state: 'seated' });
    // Something starting on an archived floor brings it back (Decided 6).
    store.wakeChannel(channel, `${ev.from ? 'a desk moved onto it' : 'a host bound a desk on it'}: ${agent}`, agent);
    const sid = str(ev.session_id);
    // The conversation it keeps, when it had one (an import). Through the
    // session case, which is what rekeys the placeholder and publishes.
    if (sid) applyHostEvent(store, live, hostId, { type: 'session', channel, agent, session_id: sid, cwd });
    else live.publish(key, { type: 'state', state: said?.state ?? 'idle' });
    return true;
  }
  // A host refusing a take says which take (`taking`), and that is recorded
  // before the ownership check, which drops the error itself whenever the
  // desk being taken has no row here yet. See `takes` in createLive.
  let tookWord = false;
  if (str(ev.type) === 'error' && ev.taking && typeof ev.taking === 'object') {
    const t = { channel: str(ev.taking.channel), agent: str(ev.taking.agent) };
    if (t.channel && t.agent) {
      tookWord = settleTake(live, hostId, t.channel, t.agent, {
        state: 'refused', error: str(ev.message) ?? 'the host refused and did not say why', code: str(ev.code),
      });
      // A take draws its desk the moment it is asked for (seatDesk), so one
      // the host then refuses left a desk on the floor that counted in
      // "x/y here" and that no host would ever run: costmo opened it and
      // read "No host on this board is running that repo yet" (2026-12-07,
      // sd-card-modeler, a folder inside another agent's repository). A
      // seat this take made, for a desk no host has bound, goes with the
      // refusal, which the dialog says instead. A desk that was there
      // before the take is left as it was.
      const took = tookWord ? live.takes.get(takeKey(hostId, t.channel, t.agent)) : null;
      if (took?.made && !store.hostedDesk(t.channel, t.agent)) {
        store.unseat(t.channel, t.agent);
        // One the board asked for again at its start was refused with
        // nobody watching, so its line is in plain words, for a person
        // reading the feed (site-designer, 9031).
        store.logAdmin(t.channel, 'desk.take.refused', { actor: 'the board', target: t.agent, detail: took.retake
          ? `${t.agent} couldn't be added back on ${t.channel}. Take a desk to try again.`
          : `its desk was taken off the floor: ${took.error}` });
      }
      // The names the take had taken are old names again (0.19.8, QA's #90
      // F1b): claimName dropped their aliases when the board asked, and a
      // refusal left them nobody's, so a Claude Code still speaking as the
      // renamed desk's old name reached nothing. addAlias puts one back only
      // while nothing holds that name.
      if (took) for (const d of took.dropped ?? []) store.addAlias?.(d);
    }
  }
  const desk = store.hostedDesk(channel, agent);
  if (!desk || desk.host_id !== hostId) return tookWord;

  const placeholder = placeholderSession(hostId, channel, agent);
  const sessionId = str(ev.session_id) ?? desk.sdk_session_id ?? placeholder;
  const now = new Date().toISOString();
  const turn = (role, text, toolName = null, via = null, code = null) => {
    const clipped = clip(text);
    if (!clipped && !toolName) return 0;
    const id = store.insertTurn({ channel, agent, session_id: sessionId, role, text: clipped, tool_name: toolName, via, code });
    live.publish(key, { type: 'turn', turn: { id, session_id: sessionId, role, text: clipped, tool_name: toolName, via, code, created_at: now } });
    return id;
  };
  // `usage`: a turn's figures, from the host's word that the turn ended
  // (0.20.3). The store puts them on the working span that word closes,
  // while the work record is kept, and reads nothing of them otherwise.
  const state = (s, usage = null) => {
    store.setHostedState(channel, agent, s, usage);
    live.publish(key, { type: 'state', state: s });
  };
  /**
   * The desk's own Claude Code has ended: every prompt still standing on the
   * desk from its conversation goes with it, a hook-raised one included,
   * because nothing is left that could answer it (costmo's ruling on QA 7908,
   * 0.17.8). Seen on a real Claude Code (push-probe, run 1 of 5): the
   * plugin's PermissionRequest reached the board 177 ms after the host's own
   * ask and stood behind it; the process was killed, the host said its ask
   * gone, and the hook's copy came forward, answerable by nobody, on Needs
   * you and in the push summary. Why ingestHookEvent's hostAsks let that
   * hook through is not known (4 later runs, 16 asks, never again), so this
   * does not depend on it: an ended process takes its prompts.
   */
  const dropEndedPrompts = (done) => {
    const sid = desk.sdk_session_id && !String(desk.sdk_session_id).startsWith('host:') ? desk.sdk_session_id : null;
    dropPrompts(store, live, { channel, agent, key, sessionId }, (r) => r.host_ask || !sid || !r.session_id || r.session_id === sid, done);
  };
  /**
   * A model or effort change the window did not make: what the floor asked
   * for stops standing beside what the window has. `what` is 'model' or
   * 'effort'.
   *
   * Nothing used to do this. An asked-for was cleared only by a confirmation
   * — the window's line, a hook, a reply naming another model — so a change
   * the host refused (a working desk) or the window did ("Model 'x' not
   * found") left the select showing the model that was picked, not the one
   * the window was on, with "x asked" beside it, until the model next
   * changed. The host reports a reply's model only when it differs, so on
   * that conversation nothing ever corrected it (costmo, 2026-11-14: fix it).
   *
   * Cleared where the route wrote it: the window's session — the one the
   * event names, and the roster's on the hosted desk — and only on "the
   * desk's newest" when neither is a real id (PR #32 finding 1). An empty
   * string is the cleared value; NULL in these statements means "leave it".
   */
  const unask = (what) => {
    const cleared = { [what]: '' };
    const ids = [...new Set([str(ev.session_id), desk.sdk_session_id].filter((id) => id && !String(id).startsWith('host:')))];
    if (ids.length) for (const id of ids) store.setRequestedFor(id, cleared);
    else store.setRequested(channel, agent, cleared);
    live.publish(key, { type: 'session', session_id: ids[0] ?? sessionId });
  };

  switch (str(ev.type)) {
    /**
     * Which conversation is live in that repo now — or none, when the window
     * has been closed. Not a handoff and nothing to arbitrate: the host simply
     * reports what `claude agents --json` says is there, and if the person
     * cleared the conversation or started a different one, that is the
     * conversation now.
     */
    case 'holder': {
      // Who is holding this desk's conversation, as of the host's last look.
      // Reported on its own so the floor knows within a poll rather than
      // within a heartbeat.
      // The desk's own process is no longer the one it was (ended, or a new
      // one in its place): its prompts go with it (dropEndedPrompts). Every
      // end says this, a SIGTERM's included, which sends no agent_exited.
      const was = String(desk.window_id ?? '');
      // With nothing running its conversation, whatever turn a hook last spoke
      // of is over too: that was said at the next registration, up to a minute on.
      const over = () => { if (!ev.holder && ['working', 'awaiting'].includes(desk.state)) state('idle'); };
      if (was.startsWith('proc:') && !(ev.holder === 'floor' && str(ev.window) === was)) dropEndedPrompts(over);
      // And a tab's or a terminal's prompt (a hook's) goes once no such
      // Claude Code is left: it was on its own screen, nobody can answer it
      // now, and it stood on the desk, and was counted as waiting, for good.
      // Whichever conversation it names: a second tab, or a /resume typed
      // inside one, asks under an id the desk never had. While any holds the
      // desk it stays, since the host names one of them and not which asks.
      // Not at the end of the desk's own (above): that is said before the
      // host has looked who else is in the folder, and its next look says.
      else if (ev.holder !== 'editor') dropPrompts(store, live, { channel, agent, key, sessionId }, (r) => !r.host_ask, over);
      store.setHostedHolder(channel, agent, {
        windowId: ev.holder === 'floor' ? (str(ev.window) ?? null) : null,
        outsidePid: ev.holder === 'editor' ? (Number(ev.pid) || null) : null,
        // Not conditioned on `holder`: a window with nobody registered in it
        // has no holder at all, and that is exactly the case these two exist
        // to describe.
        windowOpen: str(ev.window_open) ?? null,
        holders: Number(ev.holders) || 0,
        clients: Number(ev.clients) || 0,
      });
      if (ev.handed_empty === true && !ev.holder) live.handedEmpty?.add(key); else live.handedEmpty?.delete(key);
      break;
    }
    /**
     * The binding is gone — taken out by the floor's own leave. The row
     * stays, offline, as the last thing known about the desk; the seat stays
     * too, because whether the agent is gone is the board's question.
     */
    /**
     * The folder's conversations, as the host read them off the disk — the
     * answer to a `sessions` work item. Kept whole, with the host's own time
     * on it, so the picker can tell a fresh list from the one it already had.
     */
    case 'sessions': {
      const rows = Array.isArray(ev.rows) ? ev.rows.map(sessionRow).filter(Boolean).slice(0, SESSIONS_MAX) : [];
      const at = str(ev.at) ?? now;
      live.sessions.set(key, { at, rows });
      live.publish(key, { type: 'sessions', at });
      break;
    }
    /**
     * A page of a conversation the host is reading whole, for reading — the
     * answer to a `read` work item. The same rules a relayed turn goes by
     * (a tool is its one-line summary, context keeps its tag, a subagent's
     * turn keeps its label), so what is read looks like what was watched —
     * but none of it touches `turns`, the desk's session or its state:
     * reading a conversation is not having it. Pages for a request nobody is
     * waiting on any more are dropped.
     */
    case 'transcript': {
      const sid = str(ev.session_id);
      const held = sid ? live.reads.get(readKey(channel, agent, sid)) : null;
      if (!held || held.request_id !== str(ev.request_id)) return false;
      held.at = str(ev.at) ?? now;
      const error = str(ev.error);
      if (error) { held.error = error; held.done = true; break; }
      for (const t of Array.isArray(ev.turns) ? ev.turns : []) {
        if (held.rows.length >= READ_ROWS_MAX) break;
        const role = str(t?.role);
        const via = str(t?.via) ?? null;
        const row = role === 'tool' ? { text: toolSummary(str(t.tool_name) ?? 'tool', t.tool_input), tool_name: str(t.tool_name), via }
          : role === 'context' ? { text: clip(t.text), tool_name: str(t.tool_name), via: null }
          : role === 'user' || role === 'assistant' || role === 'thinking' ? { text: clip(t.text), tool_name: null, via }
          : null;
        if (!row || (!row.text && !row.tool_name) || agentsOnlyTurn({ role, ...row })) continue;
        held.rows.push({ id: held.rows.length + 1, session_id: sid, role, ...row, created_at: str(t.at) });
      }
      if (ev.done === true) held.done = true;
      break;
    }
    case 'unbound': {
      state('offline');
      live.pending.delete(key);
      live.partial.delete(key);
      dropDelivery(live, key);
      live.closing.delete(key);
      // The conversations listed for it are the folder's it left. The same
      // names taken in another folder showed them, to be clicked, until that
      // folder's own list came (Copilot, PR #14).
      live.sessions.delete(key);
      live.sessionsAsked.delete(key);
      store.logAdmin(channel, 'desk.left', { target: agent, detail: desk.cwd });
      // A seat that is left is gone, seat and row: it was one of several
      // desks of an agent that is still on the board elsewhere, and what a
      // folder's own desk leaves behind (the offline row, for a return to
      // resume on) would here be a second row for one agent, on the board
      // view and in every count, with nothing coming back to it. Its
      // conversation stays in the folder, where History reads it.
      if (desk.scope === 'seat') {
        // Its conversations end with it: the host closed its window before
        // it said this. Left open, they read as a live window for an hour
        // (SESSION_STALE_MINUTES), and the next session made under the same
        // name — a floor gives a closed second session's name to the next
        // one — was drawn as live the moment the board named it, before any
        // host had seated it (seen on the page: a desk for a session its
        // host had refused).
        store.endDeskSessions(channel, agent);
        live.left.set(key, Date.now());
        store.unseat(channel, agent);
        store.retireAgent(channel, agent);
        store.dropTwin(channel, agent);
      }
      break;
    }
    case 'session': {
      const live_id = str(ev.session_id);
      if (!live_id) {
        // No window open here. The desk stays, with the last conversation it
        // had, so opening one again continues rather than starts over.
        state('idle');
        break;
      }
      store.upsertSession({
        session_id: live_id, channel, agent, cwd: str(ev.cwd) ?? desk.cwd, runner: 'host', pid: Number(ev.pid) || null,
      });
      // A message sent to a repo with no window was filed under the
      // placeholder while one was opening. This is when the real id is known.
      if (live_id !== placeholder) store.rekeySession(channel, agent, placeholder, live_id);
      const moved = desk.sdk_session_id !== live_id;
      if (moved) {
        store.setHostedSession(channel, agent, live_id);
        live.publish(key, { type: 'session', session_id: live_id });
      }
      store.ensurePersona(channel, agent);
      // A window's session opening on an archived floor brings it back
      // (Decided 6) — this is a session starting, not an agent writing. An
      // editor's or a terminal's that the desk is on already is neither: a
      // host that restarts says it again (QA on #94).
      if (moved || !ev.outside) store.wakeChannel(channel, `a window opened a session on it: ${agent}`, agent);
      break;
    }

    /**
     * A turn, read from Claude Code's own transcript by the host.
     *
     * This is the floor's only source of conversation content, and it does not
     * care who typed it. A message you type in your own terminal arrives here
     * exactly like one sent from the floor's composer, because both of them
     * end up in the same transcript. That is the whole reason the floor no
     * longer needs to know which door a desk is being used through.
     */
    case 'turn': {
      const role = str(ev.role);
      // A turn read from a subagent's own transcript carries that subagent's
      // description; the desk's own turns carry nothing. Stored as a column
      // so every surface labels it the same way — see subagentTranscripts in
      // host/window.js for why those are separate files.
      const via = str(ev.via) ?? null;
      if (role === 'tool') turn('tool', toolSummary(str(ev.tool_name) ?? 'tool', ev.tool_input), str(ev.tool_name), via);
      // Machine-injected context riding a user record — IDE state, slash-command
      // records. Its own role, with the tag in tool_name as the label, so no
      // surface can attribute the system's words to the person.
      else if (role === 'context') {
        // The line an old host writes for a renamed desk's reconnect the
        // board asked of it (OLD_RECONNECT_SAID): once, then said as ever.
        const renew = oldRenewLeftOut(live.oldRenews?.get(key), { hostId, toolName: str(ev.tool_name), text: ev.text });
        if (renew.matched) {
          live.oldRenews.delete(key);
          if (renew.leftOut) break;
        }
        turn('context', ev.text, str(ev.tool_name));
        // The boundary the transcript writes at a compaction's end is the
        // receipt for one the hooks never finished reporting.
        if (str(ev.tool_name) === 'compact') {
          store.clearDeskCompacting(channel, agent);
          live.publish(key, { type: 'compacting', compacting: null });
        }
      }
      // Thinking is its own role — see readTranscript — and goes in as text,
      // labeled by the role alone: the panel draws it quietly, apart from what
      // the agent said, and the bubble quotes it like a reply.
      // An error is the record Claude Code writes when a turn ends in one
      // (isApiErrorMessage), or the host's own, in the same role the hook's
      // StopFailure uses — one role for the desk to read either by.
      else if (role === 'error') {
        // And the error stands on the desk, as the StopFailure hook's does
        // (0.17.6, QA's owed item: nobody had measured that a host-run -p
        // desk fires StopFailure on a real API error, and if it does not, a
        // usage limit showed in the conversation and nowhere on Needs you).
        // The conversation's own error only, and never over a prompt that
        // stands: the prompt is what is waited on. The hook setting it too
        // changes nothing.
        // And only an error said now (QA, 0.17.6 M2: the turns table keeps
        // no record ids, so a re-sent record files again). Not one the host
        // marks `replay`, the recent past a resume, reopen or move re-reads
        // (Bring back on a conversation that ended last week on a usage
        // limit stood red at once). Not one older than the desk's last
        // work, on the host's own clock: the agent has carried on since.
        const code = errorCodeOf(ev.text);
        const id = turn(role, ev.text, null, via, code);
        const errAt = Date.parse(str(ev.at) ?? '');
        const stale = ev.replay === true || (Number.isFinite(errAt) && errAt < (live.workedAt.get(key) ?? -Infinity));
        if (id && !via && !stale && !live.pending.get(key)) {
          store.setAwaiting(sessionId, 'error', clip(str(ev.text) ?? 'the turn ended with an API error', 500), code, limitUntil(ev.limit));
          if (Number.isFinite(errAt)) live.apiErrorAt.set(key, errAt); else live.apiErrorAt.delete(key);
          if (ev.limit && Number.isFinite(errAt)) live.limitAt.set(key, errAt);
          state('awaiting');
        }
      }
      else if (role === 'user' || role === 'assistant' || role === 'thinking') turn(role, ev.text, null, via);
      else return false;
      // The desk working on, as its own conversation says it (not a
      // subagent's, not a replay, not the system's lines): when it last
      // worked, for the rule above, and a reply after an error read off the
      // transcript ends that error, since the desk has carried on past it
      // (QA, 0.17.6 M2: it stood through the reply and the idle after, until
      // the next turn started).
      const turnAt = Date.parse(str(ev.at) ?? '');
      if (!via && ev.replay !== true && Number.isFinite(turnAt) && role !== 'error' && role !== 'context') {
        live.noteWorked(key, turnAt, live.hostNow(hostId));
        // The agent going on past a limit a turn's start kept (limitAhead):
        // anything it says or does after the limit's own record ends the
        // reset. Not its operator's words, which the limit may yet refuse.
        if (role !== 'user' && turnAt > (live.limitAt.get(key) ?? -Infinity)) {
          live.limitAt.delete(key);
          store.clearDeskLimit(channel, agent);
        }
        const standing = live.apiErrorAt.get(key);
        if (role === 'assistant' && standing != null && turnAt > standing) {
          live.apiErrorAt.delete(key);
          // Back to what the host last said of the turn, not 'working': the
          // stream's working and idle come at once, and the transcript's error
          // and reply on the relay's next watch tick, after the idle (QA's
          // re-measure of 0.17.6: the desk read working, its stop sign lit,
          // until the next registration). Unknown (a restart) is idle.
          if (store.clearDeskError(channel, agent) && !live.pending.get(key)) state(live.hostSaid.get(key) === 'working' ? 'working' : 'idle');
        }
      }
      // No turn is written while the window compacts, so a turn is the end of
      // any compaction still on the desk — the belt to the boundary's braces.
      if (role !== 'context' && store.clearDeskCompacting(channel, agent)) live.publish(key, { type: 'compacting', compacting: null });
      // A command's receipt note stands until the operator says the next
      // thing. Not until any turn: the command's own lines — the host's
      // sentence, a /btw answer, a /cost screen — arrive in the same second
      // as the note and used to take it down before anyone read it.
      const done = live.delivery.get(key);
      if (done?.state === 'done' && role === 'user') {
        // A message's note the receipt came in front of is the newest again.
        const behind = live.deliveryEarlier.get(key) ?? [];
        if (behind.length) { live.delivery.set(key, behind.at(-1)); if (behind.length > 1) live.deliveryEarlier.set(key, behind.slice(0, -1)); else live.deliveryEarlier.delete(key); } else live.delivery.delete(key);
        live.publish(key, deliveryEvent(live, key));
      }
      // A queued message stops being queued when it becomes a turn.
      //
      // Matched on the text, for the same reason the browser retires its
      // pending bubble on the text: this turn is the window saying "this is in
      // the conversation now", and that is the only thing that should end the
      // wait. Anything else — a timer, the desk going idle — would clear the
      // note while the message was still sitting in the queue.
      // A context turn carrying the queued words is that message too (one
      // wholly tagged, typed by the board), and retires it the same way.
      // Each message's own turn retires its own note, and the others stand
      // (dropDelivery, OR-226).
      if ((role === 'user' || role === 'context') && dropDelivery(live, key, ev.text)) live.publish(key, deliveryEvent(live, key));
      store.upsertSession({ session_id: sessionId, channel, agent, cwd: desk.cwd });
      break;
    }

    /**
     * The window has the message; the conversation does not have it yet.
     *
     * Only ever said about a message that was *queued* — one that went straight
     * in needs nothing said about it, because the turn itself arrives a moment
     * later and says it better. This exists for the gap, which on a desk part
     * way through a long turn is the whole of what the operator can see.
     */
    case 'delivery': {
      const text = str(ev.text);
      if (!text) return false;
      // Text that is wholly one tagged block (a room's notice, which the
      // board typed) is filed by the relay as a `context` turn, never a user
      // one, so a note for it would never be retired: the page drew it as the
      // operator's bubble, "queued — the desk is working", and it stayed
      // (desktop-dev, from costmo's screenshot, 2026-11-19: a notice that met
      // a working window). It is not the operator's message, and the page has
      // no pending bubble to settle for it.
      if (WHOLE_TAG.test(text)) return false;
      // The turn may already have beaten this here, and often does.
      //
      // Two loops run in the host and neither waits for the other: the relay
      // reads the transcript every 700ms, the work loop delivers. A queued
      // message is written down the instant Enter lands, so the relay can
      // publish it as a turn before send() has finished confirming it and said
      // "queued". Handling only the other order left the note standing for ever
      // over a message that was already in the conversation — measured on the
      // real board, and the reason this looks for it rather than assuming.
      //
      // And only a turn recorded since the send counts as that. The desk's
      // last user turn saying the same words is, more often than not, the
      // previous nudge — see `sentAfter`.
      const already = store.deskLastUserTurn(channel, agent);
      const mark = live.sentAfter.get(key) ?? 0;
      if (already && already.id > mark && squash(already.text).includes(squash(text))) {
        if (dropDelivery(live, key, already.text)) live.publish(key, deliveryEvent(live, key));
        break;
      }
      // Another message's note is standing: it stays, behind this one, until
      // its own turn comes (live.deliveryEarlier). The same message said
      // again (held, then queued) takes its own note's place, wherever that
      // is. A command's receipt is not a message on its way and is replaced.
      const standing = live.delivery.get(key);
      const behind = live.deliveryEarlier.get(key) ?? [];
      const again = behind.findIndex((n) => squash(n.text) === squash(text));
      if (standing && standing.state !== 'done' && squash(standing.text) !== squash(text) && again < 0) {
        live.deliveryEarlier.set(key, [...behind, standing].slice(-DELIVERY_EARLIER_MAX));
      }
      const note = {
        state: str(ev.state) ?? 'queued',
        text,
        // true: the window took it once it was free. 'compacting': it took
        // it and went off to compact, and reads it when that ends.
        held: typeof ev.held === 'string' ? ev.held : !!ev.held,
        // What it waits on when that is not the desk: 'file', its
        // attachment still on its way to the desk's computer (0.19.5).
        // Beside `held`, never a value of it: a shipped phone reads any
        // `held` as held behind a prompt. Absent when there is nothing.
        ...(str(ev.waits) ? { waits: str(ev.waits) } : {}),
        detail: str(ev.detail),
        at: now,
      };
      if (again >= 0 && standing) live.deliveryEarlier.set(key, behind.map((n, i) => (i === again ? note : n)));
      else live.delivery.set(key, note);
      live.publish(key, deliveryEvent(live, key));
      break;
    }

    /**
     * A slash command did its job, in its own terms: the host read the
     * command's own receipt (a new conversation's first record, the window
     * compacting, the window's "Set model to … and saved as your default", the
     * /btw overlay) and says so here. The sentence is already on the desk as
     * a line labeled host; this is the structured half — the session the
     * desk moved to, the model or effort confirmed — and the note that ends
     * the composer's wait (issue #9: never "did not confirm within 20s" for a
     * command that did its job).
     */
    case 'receipt': {
      const command = str(ev.command);
      if (!command) return false;
      const sid = str(ev.session_id) ?? sessionId;
      if (str(ev.model) || str(ev.effort)) {
        // The window's line names a model by its label ("Haiku 5.5"), the
        // hooks by id; the id wins when the hook arrives, and clears the
        // asked-for either way. Effort has no hook of its own: the window's
        // line, and the next Stop's effort.level, are its only confirmations.
        // On the window's session when the host names it — the one it drove
        // — and only on "the desk's newest live" for a host that does not.
        // With two live sessions on one desk the window's words landed on
        // the other, newer one (QA, PR #32 finding 1).
        const named = !!str(ev.session_id);
        if (str(ev.effort)) { if (named) store.setEffort(sid, str(ev.effort)); else store.setDeskEffort(channel, agent, str(ev.effort)); }
        // The window's own words ("Opus 5.5") stand as the model until a hook
        // or the next reply names the id — a window on the older plugin
        // sends no PostModelSwitch, and the select snapped back to the
        // previous model until the reply came (costmo, 2026-11-03).
        if (str(ev.model)) { if (named) store.setModel(sid, str(ev.model)); else store.setDeskModel(channel, agent, str(ev.model)); }
        live.publish(key, { type: 'session', session_id: sid });
      }
      // The window answered and confirmed nothing: "Model 'gpt' not found",
      // a change it kept as it was. Its line is on the desk; what was asked
      // for is no longer pending, and the select goes back to what stands.
      if (command === 'model' && !str(ev.model)) unask('model');
      if (command === 'effort' && !str(ev.effort)) unask('effort');
      if (ev.compacting) {
        store.setCompacting(sid, 'manual');
        state('working');
        live.publish(key, { type: 'compacting', compacting: { since: now, trigger: 'manual' } });
      } else if (command === 'compact') {
        // The end the host watched for: cleared whether the window compacted
        // or had nothing to compact — the sentence says which.
        if (store.clearDeskCompacting(channel, agent)) live.publish(key, { type: 'compacting', compacting: null });
      }
      const text = str(ev.text) ?? `/${command}`;
      // A message still on its way keeps its note, behind the receipt
      // (OR-226). Not the command's own note, queued a moment ago: the
      // receipt is that one's end.
      const onItsWay = live.delivery.get(key);
      if (onItsWay && onItsWay.state !== 'done' && squash(onItsWay.text) !== squash(text)) live.deliveryEarlier.set(key, [...(live.deliveryEarlier.get(key) ?? []), onItsWay].slice(-DELIVERY_EARLIER_MAX));
      live.delivery.set(key, { state: 'done', text, said: str(ev.said), command, at: now });
      live.publish(key, deliveryEvent(live, key));
      break;
    }

    /**
     * The model that wrote the conversation's latest reply, read off the
     * transcript by the host. The session's `model` was written once, at
     * SessionStart, and a /model typed into the window never reached it
     * (221 of 360 rows null on the live board, issue #10); every assistant
     * record carries `message.model`, and this is the host reporting it when
     * it changes.
     */
    case 'model': {
      // Also what the desk's Claude Code runs with before its first message
      // (`source: 'settings'`, its get_settings answer, Desk.noteSettings),
      // with the effort, which no record of the conversation carries.
      const model = str(ev.model);
      const effort = str(ev.effort);
      if (!model && !effort) return false;
      const sid = str(ev.session_id) ?? sessionId;
      store.upsertSession({ session_id: sid, channel, agent, cwd: desk.cwd });
      if (model) store.setModel(sid, model);
      if (effort) store.setEffort(sid, effort);
      live.publish(key, { type: 'session', session_id: sid });
      break;
    }

    // What the window is offering, read off its pane. Attached to the prompt the
    // operator is looking at, and only to that one: by the time this arrives the
    // question may already have been answered and replaced.
    case 'prompt': {
      const req = live?.pending.get(key);
      if (!req) {
        console.log(`[orchestratinator] dropped a prompt reading for ${channel}/${agent} — nothing is pending here any more`);
        break;
      }
      const forThis = !str(ev.request_id) || str(ev.request_id) === req.request_id;
      if (!forThis) {
        console.log(`[orchestratinator] dropped a prompt reading for ${channel}/${agent}` +
          ` — it names ${String(ev.request_id).slice(-8)}, the open one is ${String(req.request_id).slice(-8)}`);
        break;
      }
      // The host looked and there is nothing on the pane to answer. That is not
      // an unreadable prompt, it is a prompt that is over — and treating the two
      // alike is what put the could-not-read buttons up straight after a form
      // that had just been answered 12 of 12. Pressing one of them then reported
      // "that did not land" about an answer that had landed perfectly.
      if (str(ev.code) === 'no_prompt' && !(Array.isArray(ev.questions) && ev.questions.length)) {
        live.pending.delete(key);
        store.clearDeskAwaiting(channel, agent);
        live.publish(key, { type: 'permission', request_id: req.request_id, decision: 'gone', resolved: true });
        console.log(`[orchestratinator] ${channel}/${agent}: nothing is being asked — clearing the alert rather than offering a guess at it`);
        break;
      }
      if (Array.isArray(ev.questions) && ev.questions.length) {
        console.log(`[orchestratinator] ${channel}/${agent}: a form of ${ev.questions.length} question(s) attached to the open prompt`);
      }
      req.options = Array.isArray(ev.options) ? ev.options.filter((o) => o && Number.isInteger(o.n)) : [];
      // The question's own words, when the pane still showed them above the
      // choices. They replace a summary that is only the tool's name — the
      // hook's copy, when it carried one, already reads better than that and
      // is kept. A desk that drew choices under "AskUserQuestion" for months
      // was this line missing (2026-09-11).
      const askedText = ev.asked && typeof ev.asked === 'object'
        ? [str(ev.asked.header), str(ev.asked.question)].filter(Boolean).join(': ')
        : null;
      if (askedText && (!req.summary || req.summary === req.tool)) {
        req.summary = clip(askedText, 500);
        store.setDeskAwaiting(channel, agent, 'permission_request', clip(askedText, 500));
      }
      // An AskUserQuestion is a form rather than one menu: a tab per question,
      // each with its own choices. Carried whole so the panel can draw all of it
      // and the operator answers once, instead of the floor driving a terminal
      // widget one keystroke per click.
      req.questions = Array.isArray(ev.questions) ? ev.questions : null;
      req.tabs = Array.isArray(ev.tabs) ? ev.tabs : null;
      // Read, whatever came back. A form that could not be read falls through to
      // the ordinary buttons rather than spinning for ever.
      req.reading = false;
      // Why there are none, kept so the panel can say something better than
      // offering nothing without explanation.
      req.options_error = req.options.length ? null : (str(ev.reason) ?? null);
      // A question is never a menu (issue #7, item 3). When the host finds no
      // form on the pane it reads the pane as a flat menu instead, which is
      // right for a permission prompt and was drawn for a question too:
      // Approve on its first choice, Deny on the first one starting "No".
      // The board knows which it is before the pane is read — the hook names
      // the tool — so for a question the menu is dropped here, whatever came
      // back, and one of three things is drawn instead.
      //
      // And when the hook did not say — a prompt announced only by its
      // Notification has no tool name — the menu itself can: "Chat about
      // this" is the last row of every question form and of nothing else
      // (the measured misreading was rows 1–3, "Type something.", "Chat about
      // this"). A menu ending on it is a question the host could not read.
      if (req.tool !== 'AskUserQuestion' && req.options.some((o) => /^chat about this$/i.test(String(o.text ?? '').trim()))) {
        req.tool = 'AskUserQuestion';
      }
      if (req.tool === 'AskUserQuestion') {
        const settled = settleForm(req.asked, req.questions, req.tabs);
        req.options = [];
        req.options_error = null;
        req.questions = settled.questions;
        req.tabs = settled.tabs;
        // Which reading the form is, and why there is none when there is none.
        // The panel says the second out loud; the first is for whoever reads
        // the payload wondering where a form came from.
        req.form_from = settled.from;
        req.form_unread = settled.questions
          ? null
          : clip(str(ev.form_error) ?? str(ev.reason) ?? 'the host sent back no form for it', 300);
        console.log(`[orchestratinator] ${channel}/${agent}: ${settled.said}` +
          `${settled.questions ? '' : ` — ${req.form_unread}`}`);
      }
      // The host has now looked. Until this arrives, "no choices" means nobody
      // has read the window yet — not that the window offered nothing. Without
      // the distinction the panel showed its could-not-read buttons for the
      // second or two every ordinary prompt spends waiting to be read, and an
      // operator who pressed one got a blind keystroke aimed at a prompt the
      // board had not seen.
      req.read = true;
      live.publish(key, { type: 'permission', request: req });
      break;
    }

    /**
     * Something a desk's Claude Code asks, said by its host as data
     * (host/desk.js, since the window layer was replaced, 2026-11-22): a
     * permission with its rows, or a question with its questions. Nothing is
     * read off a screen and nothing is left for askForOptions: the event is
     * the whole of it. Said again at every heartbeat while it stands, so a
     * board that restarted raises it again; `gone` when the process that
     * asked has ended.
     */
    /**
     * A turn of the desk's Claude Code starting or ending, said by the host
     * from the process itself (its per-turn `init` and its `result`). Until
     * this, working and idle came from the plugin's hooks alone, and a
     * floor /compact set the desk working with nothing to set it back on a
     * machine whose plugin did not report: reopen and move were refused as
     * "working" for good (the host suite, 2026-11-22). The end of a turn also
     * ends a compaction the hooks did not finish reporting.
     */
    case 'state': {
      const s = str(ev.state);
      if (s !== 'working' && s !== 'idle') break;
      live.hostSaid.set(key, s);
      if (s === 'idle') {
        // Its figures are the turn's all the same (a subagent's ask stands on after it).
        if (live.pending.get(key)?.host_ask) { store.noteUsage?.(channel, agent, ev.usage ?? null); break; }
        if (store.clearDeskCompacting(channel, agent)) live.publish(key, { type: 'compacting', compacting: null });
      }
      // A turn that starts ends the error before it. The plugin's
      // UserPromptSubmit did this alone, so a desk whose hook did not run
      // read "error" for ever after its next message was answered (found by
      // mobile-scratch-board's check, whose stand-in has no plugin, task
      // 414; board.mobile says a message is how a desk continues after an
      // error). On `working`, the host's word at a turn's init, and not on
      // a relayed turn: the transcript's loop is not the events', and the
      // message that ended a process arrived after the error that said so.
      if (s === 'working') {
        // The error, and its reset too unless that is still ahead (limitAhead).
        store.clearDeskError(channel, agent, { keepLimit: limitAhead(store, channel, agent) });
        live.apiErrorAt.delete(key);
        // When it last worked, on the host's clock (QA, 0.17.6 M2). A host
        // from before 0.17.6 sends no `at`: its replies keep the time.
        const at = Date.parse(str(ev.at) ?? '');
        if (Number.isFinite(at)) live.noteWorked(key, at, live.hostNow(hostId));
      }
      state(s, s === 'idle' ? ev.usage ?? null : null);
      break;
    }

    // Whether the desk's turn is running, said again at every registration
    // (0.17.7, QA's item on #79). Only the state: nothing a turn's start
    // does (an error ended, when it last worked) happens again, so a
    // standing error stays. A prompt outranks it: while one stands,
    // `awaiting` is the ask's and is left alone. One left over after its ask
    // ended (an answer ends the ask and sets nothing; the registration's
    // reset used to clear it) is not a prompt, and is put right here.
    case 'turn_state': {
      const s = str(ev.state);
      if (s !== 'working' && s !== 'idle') break;
      // Still working, said by its own computer: the work record has no open
      // span for it after a board restart or a computer not heard from, and
      // this opens it (a no-op with one open, or with no add-on reading).
      // With a prompt standing it is a wait that is opened: the turn is on,
      // and it is a person it waits for.
      // And an idle one with an error standing is waiting on, which nothing
      // else would say after a restart.
      // A tab's prompt is not its wait: a host that has just started says
      // idle before it has looked who holds the desk.
      const open = live.pending.get(key);
      if (open ? open.host_ask || s === 'working' : desk.state === s) store.noteWork?.(channel, agent);
      if (desk.state === s || live.pending.get(key)) break;
      // Never over offline: a desk the host stopped naming went offline at
      // its registration, and a turn said in the same events before the
      // host let the desk go arrives after it (test:host, "a binding that
      // has been removed takes its desk offline"). Its next registration
      // brings it back, if it comes back.
      if (desk.state === 'offline') break;
      live.hostSaid.set(key, s);
      state(s);
      break;
    }

    // What the desk's Claude Code is waiting on now (cleanWaiting), or null.
    // Published so a panel and the stream redraw at once, not at the next poll.
    case 'waiting': {
      const w = cleanWaiting(ev.waiting);
      if (w) live.waiting.set(key, w); else live.waiting.delete(key);
      live.publish(key, { type: 'waiting', waiting: w });
      break;
    }

    // Whether VS Code can open the conversation (0.18.6, editorOpensFor):
    // in memory, said again at every registration.
    case 'editor': {
      if (typeof ev.opens === 'boolean' && str(ev.session_id)) live.editorOpens.set(key, { session: str(ev.session_id), opens: ev.opens });
      break;
    }

    case 'ask': {
      const rid = str(ev.request_id);
      if (!rid) break;
      const open = live.pending.get(key);
      if (ev.gone) {
        // One prompt is over: the shown one (the next comes forward), or one
        // behind it (the count goes down). Never the desk's other prompts.
        const { was, next } = live.pending.remove(key, rid);
        if (was === 'shown') {
          live.publish(key, { type: 'permission', request_id: rid, decision: 'gone', resolved: true });
          if (next) {
            store.setAwaiting(next.session_id ?? sessionId, 'permission_request', next.summary);
            live.publish(key, { type: 'permission', request: live.pending.get(key) });
          } else {
            store.clearAwaiting(open.session_id ?? sessionId);
            store.clearDeskAwaiting(channel, agent);
            // Claude Code took its own ask back: the desk is what its host
            // last said of the turn, as after an answer (turnGoesOn). Not
            // known (a board restarted since) is left to the registration.
            const said = live.hostSaid.get(key);
            if (open?.host_ask && desk.state === 'awaiting' && said) state(said);
          }
        } else if (was === 'behind') {
          live.publish(key, { type: 'permission', request: live.pending.get(key) });
        }
        break;
      }
      if (live.pending.holds(key, rid)) {
        // Said again by a heartbeat: the shown ask's mark stands again if
        // anything cleared it (the clock is kept: setAwaiting keeps its start).
        const shown = live.pending.get(key);
        if (shown?.request_id === rid && shown.host_ask) store.setAwaiting(shown.session_id ?? sessionId, 'permission_request', shown.summary);
        break;
      }
      if (live.answered.get(key)?.request_id === rid) break;
      const isQuestion = str(ev.kind) === 'question';
      // A member of a led meeting asking the operator: the lead gets it
      // instead, and nothing stands on this desk (0.17.14).
      if (isQuestion && leadReroute(store, live, hostId, channel, agent, rid, ev)) break;
      const form = isQuestion ? formFromInput(ev.tool_input?.questions) : null;
      const options = Array.isArray(ev.options)
        ? ev.options.filter((o) => o && Number.isInteger(o.n) && typeof o.text === 'string').map((o) => ({ n: o.n, text: clip(o.text, 200) }))
        : [];
      const summary = clip(str(ev.summary) ?? (isQuestion ? 'a question for you' : 'a tool needs a permission decision'), 500);
      store.upsertSession({ session_id: sessionId, channel, agent, cwd: desk.cwd, runner: 'host', pid: null });
      // Behind any prompt already shown: Claude Code asks several at once
      // (parallel tool calls, a subagent beside its parent), and each is
      // answered in turn (AskMap). `via` is the subagent's description when
      // a subagent asked, so the prompt says whose it is.
      const placed = live.pending.add(key, {
        request_id: rid, session_id: sessionId, tool: str(ev.tool) ?? 'tool', host_ask: true,
        summary, message: clip(str(ev.description), 500), options, read: true, reading: false,
        asked: form, questions: form?.questions ?? null, tabs: form?.tabs ?? null, at: now,
        via: clip(str(ev.via), 200),
      });
      if (placed === 'shown') {
        store.setAwaiting(sessionId, 'permission_request', summary);
        state('awaiting');
      }
      if (placed) live.publish(key, { type: 'permission', request: live.pending.get(key) });
      break;
    }

    case 'error': {
      // `unsaid`: the work whose notes went down with it (OR-222).
      if (Number.isInteger(ev.unsaid)) notesUnsaid(store, live, store.hostWorkItem?.(hostId, ev.unsaid));
      // A rename the host could not carry out (0.18.4): the board's row for it
      // says so ("Renaming…" ends, with the host's words).
      if (str(ev.code) === 'rename_failed') store.renamingFailed?.(hostId, channel, agent, str(ev.message));
      // Whatever else this is, nothing is quietly on its way any more. Leaving
      // the note up would have the desk showing "queued" beside the error
      // explaining that it was not — and the browser hands the words back to
      // the compose box on an error turn, so the message is not lost by this.
      if (dropDelivery(live, key)) live.publish(key, { type: 'delivery', delivery: null });
      // A model or effort change that ended here was not made, as far as
      // anyone read: the desk was working, the window was asking, or its
      // line never came. The host names the command it was typing (a host
      // from before 2026-11-14 does not, and the asked-for stays as it did).
      // If the window took it after all, its hook or its next reply confirms
      // the model, as for a /model typed into the window.
      if (str(ev.command) === 'model' || str(ev.command) === 'effort') unask(str(ev.command));
      // An answer that never took is not just an error to report — the window
      // is still holding that question, so offer it again rather than leaving
      // the operator to go and find it. The prompt was kept when they answered;
      // this is the one thing that asks for it back.
      // Both codes are "the answer never took, and the window is still
      // holding the question" — a form's own report, and a startup question's
      // (see host/index.js, case 'permission'). Same re-offer either way: it
      // is the same map, keyed by desk, and the failure the desk shows back is
      // whichever kind of prompt was actually standing.
      // A desk's Claude Code that ended by itself is not an error (costmo,
      // 2026-12-01, for every interface: "the errors that have a 'the next
      // message starts it again' solution, we shouldn't be displaying
      // persistent error states. Anything that is 'fixed' by a normal user
      // interaction isn't actually an error from the operator's
      // perspective"). The desk reads as not running, which it is, and the
      // next message starts it. One quiet line in its conversation says it
      // ended, with the code for a reader that words it itself. And one
      // that was ended on purpose (SIGTERM, or 143 as a shell reports it:
      // the app quitting, a restart) says nothing at all: his board showed
      // "a bunch of 'the desk's Claude Code ended (code 143)…' which is
      // totally irrelevant and nothing is broken". Read off the sentence
      // too, because a host from before this still sends it.
      if (str(ev.code) === 'agent_exited') {
        dropEndedPrompts();
        if (!ENDED_ON_PURPOSE.test(str(ev.message) ?? '')) turn('context', str(ev.message) ?? 'its Claude Code ended; the next message starts it again', 'host', null, 'agent_exited');
        state('idle');
        break;
      }
      const last = live?.answered.get(key);
      const failed = ['answer_failed', 'startup_answer_failed'].includes(str(ev.code)) && !last?.landed ? last : null;
      // Re-offering is right once — an answer that genuinely did not take leaves
      // the window still holding the question. It is wrong twice. A failure that
      // is itself mistaken puts the same form back the instant it is answered,
      // and answering is then the one thing that cannot end it: measured as an
      // unbroken "your answers did not land" loop whose only exit was restarting
      // the server. After one go the error stands on its own and the operator is
      // told where to look, which is worse than a working form and far better
      // than a trap.
      const again = failed && (failed.reoffers ?? 0) < 1 ? failed : null;
      if (again) {
        again.reoffers = (again.reoffers ?? 0) + 1;
        live.answered.delete(key);
        live.pending.front(key, again);
        live.publish(key, { type: 'permission', request: again });
      }
      // One message, said in both places. The chat row and the desk's own
      // awaiting line are read by different people at different moments, and a
      // note that only reaches one of them is a note the operator can miss.
      const said = (str(ev.message) ?? 'the host reported an error') +
        (failed && !again ? ' — this is the second time, so the form is not being offered again. Open the window to see what it is holding.' : '');
      // The host's code goes with the sentence (task 414), as the host gave
      // it: a name, or nothing.
      const why = /^[a-z][a-z0-9_]{0,39}$/.test(str(ev.code) ?? '') ? str(ev.code) : null;
      turn('error', said, null, null, why);
      // By desk, not by `sessionId`. A host event carries no session id, so the
      // id above is whatever `hosted_desks` happens to hold — and before the
      // host has reported which conversation it is watching, that is a
      // placeholder. An error written there is invisible on the floor, which is
      // the one place it has to show: this is what a decision the host could
      // not deliver looks like, now that the desk stops asking as soon as the
      // operator answers.
      // Not for a window that is merely asking before it starts. The host's
      // open or send gives up on such a window with `startup_question`, and
      // the question is already standing on this desk as a prompt (see the
      // startup case) — painting the desk red on top of it turned "the window
      // asks whether it may start" into "something went wrong". The chat line
      // above still says what happened; the prompt says what to do.
      // Nor for an error about one request (PASSING_ERRORS): it is said
      // above, and the desk is as it was.
      if (str(ev.code) !== 'startup_question' && (again || !PASSING_ERRORS.has(why))) {
        store.setDeskAwaiting(channel, agent, again ? 'permission_request' : 'error', clip(said, 500), why);
        // The host's own error takes the API error's place: a reply after it
        // does not clear the host's (the `turn` case, QA 0.17.6 M2).
        live.apiErrorAt.delete(key);
        state(again ? 'awaiting' : 'idle');
      }
      break;
    }

    default:
      return false;
  }
  return true;
}

/**
 * The floor's view: one entry per channel, one desk per agent.
 *
 * Sessions arrive newest-first, so the first one seen for a (channel, agent) is
 * the current one and the rest are that desk's history. A desk exists as soon as
 * a persona does, which means an agent that has posted a single hook event has a
 * seat — the alternative, waiting for it to also appear on the board, would show
 * an empty room to somebody whose windows are plainly open.
 */
/**
 * Who is looking (contract board.relay): a page relayed through the desktop
 * app's tunnel is `remote`, and the page leaves out what would open on the
 * board machine's own screen (relay_local_only) rather than offer a button
 * the board refuses. Everything else is the same page.
 */
/**
 * Whether a viewer may answer a prompt (0.17.5; costmo, 2026-12-03: "a
 * QUESTION needs to be answerable from either side … Permissions are
 * different"). A question form (AskUserQuestion) is anyone's on the floor,
 * as a message is. A permission lets the agent act on its own operator's
 * computer, so only that operator answers it. `owner`: the desk's operator
 * row ({op}, op null for the board owner's); `me`: the viewer's op (null for
 * the owner). Pure: the routes and the payload both read it.
 */
export function promptAnswerable(prompt, owner, me) {
  if (prompt?.questions?.length) return true;
  // A desk with no operator row is everyone's, as `mine` reads it (mineOf
  // in floorFor): no host runs it, so no host's computer is at stake.
  if (!owner) return true;
  return (owner.op ?? null) === (me ?? null);
}

export function viewerOf(req) {
  // `machine` is this board's computer, so a remote page can say where it
  // is: "Headquarters at costmo4.local" (costmo, 2026-11-25). Only to a
  // remote viewer; at the keyboard it is the machine in front of them.
  // `role` and `op` say whose desks are the viewer's own (board.relay v4): a
  // guest's op matches its desks' operator, and the owner's desks have none.
  if (!req?.relay) return { remote: false };
  return { remote: true, name: req.relay.name, machine: hostname(), role: req.relay.role, ...(req.relay.role === 'guest' ? { op: req.relay.op } : {}) };
}

/**
 * Which view of the board a reader has (src/changes.js): two requests with
 * one key are answered from the same payload. Who it is and, for a guest,
 * the buildings its card opens, so a card that changes is another view and
 * is read whole. Sorted: the service's list of them promises no order, and
 * the same card in another order would read as another view.
 */
export function viewKey(req) {
  return JSON.stringify([viewerOf(req), req?.relay?.op ?? null, req?.relay?.role === 'guest' ? [...(guestOf(req)?.buildings ?? [])].sort() : null]);
}

/**
 * The words a desk is sent, named by who sent them when that is not the
 * desk's own operator (board.relay v4, "attribution"). Returns {text} or
 * {refused} for a command from someone else.
 */
export function attributedText({ fromOp, fromName, deskOp, deskOpName, ownerName, text, command, bell = text === NUDGE_WORD }) {
  if ((fromOp ?? null) === (deskOp ?? null)) return { text };
  if (command) {
    const whose = deskOp ? (deskOpName ?? 'a guest') : (ownerName ?? 'the board owner');
    return { refused: { error: `A command is ${whose}'s to give to this desk: it changes the agent's own settings or context. Send it a message instead.`, code: 'desk_not_yours' } };
  }
  const name = (fromName ?? '').trim() || (fromOp ? 'a guest' : (ownerName ?? 'the board owner'));
  // Another operator's bell is said as a nudge, first word and all (QA's
  // carry-over from 0.17.4: "From Gail:\n\nnudge" read to the agent as mail
  // from Gail that it was expecting). The playbook's trigger word leads, as
  // the floor's wake and Autopilot's do; fromOf reads it back as the bell.
  // `bell` false: the word with files is a message, and is said as one.
  // `by`: whose files these are, when the message carries any (attached_by,
  // 0.19.11: the host listed another operator's under "Attached by the
  // operator:", which read to the agent as its own operator's).
  if (bell) return { text: bellFromText(name), by: name };
  return { text: `From ${name}:\n\n${text}`, by: name };
}

/** How another operator's bell reaches an agent (attributedText). */
export const BELL_FROM_PREFIX = 'nudge — from ';
const BELL_FROM_MID = ', who rang your bell on the board: ';
export const bellFromText = (name) => `${BELL_FROM_PREFIX}${name}${BELL_FROM_MID}poll your board messages and list your open tasks, then act on what is yours.`;
const BELL_FROM = /^nudge — from ([^\n]{1,80}?), who rang your bell on the board: /;

/**
 * A user turn that carries an attribution line (attributedText) leaves the
 * board as `from` plus the words the sender typed, so the page draws the
 * sender and its pending-message match still compares what was typed.
 */
const FROM_LINE = /^From ([^\n]{1,80}):\n\n([\s\S]*)$/;
/**
 * A system line, read once for every reader (board.mobile v11, "system
 * lines"; costmo, 2026-12-02: a task-notification reached the phone
 * unformatted, "we should be forward-thinking and see if we can catch and
 * handle similar things instead of targeting this one thing"). Every
 * `context` turn is Claude Code or the board talking, never a person: a
 * background task's report (`<task-notification>`), a slash command's
 * record, a meeting-room notice, the host's own lines, a compaction. The
 * page draws them from the raw text (turnNode, noteNode in src/ui/floor.js);
 * a phone cannot be told to upgrade when Claude Code invents the next tag,
 * so the board parses, by one rule for any tag, and the phone draws:
 *   label    the tag in words ("task" for task-notification, else the tag
 *            with - and _ as spaces), or null
 *   status   a <status> child's text, or null
 *   summary  a <summary> child's text, or null
 *   body     every other child that is not metadata, as written, joined
 *            by blank lines (markdown, as an agent's message is: a child
 *            may hold `Array<string>`, so nothing inside one is untagged);
 *            for a block with no children, its words with the tags out
 *   note     a <note> child: an aside, one line
 *   file     an <output-file> child: a path
 *   usage    a <usage> child as words: "tool uses 50 · duration ms 1200"
 *   line     one line for a list or a collapsed row, never a tag in it:
 *            summary, else the body's first line, else the label
 * Nothing in the text is dropped: a child this rule does not know is body.
 * Pure, and the same parse as the page's noteFields.
 */
const SYSTEM_META = new Set(['task-id', 'tool-use-id', 'output-file', 'status', 'summary', 'note', 'usage']);
const SYSTEM_CUT = 300;
const tagFields = (text) => {
  const inner = String(text ?? '').replace(/^\s*<[A-Za-z][\w-]*>/, '').replace(/<\/[A-Za-z][\w-]*>\s*$/, '');
  const out = [];
  const re = /<([A-Za-z][\w-]*)>([\s\S]*?)<\/\1>/g;
  let m;
  while ((m = re.exec(inner))) out.push([m[1], m[2].trim()]);
  return out;
};
const untag = (s) => String(s ?? '').replace(/<\/?[A-Za-z][\w-]*>/g, ' ').replace(/[ \t]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim();
export function systemOf(t) {
  if (t?.role !== 'context') return null;
  const tag = typeof t.tool_name === 'string' && t.tool_name ? t.tool_name : null;
  const label = tag === 'task-notification' ? 'task' : tag ? tag.replace(/[-_]+/g, ' ') : null;
  const text = String(t.text ?? '');
  const f = /^\s*<[A-Za-z][\w-]*>[\s\S]*<\/[A-Za-z][\w-]*>\s*$/.test(text) ? tagFields(text) : [];
  const get = (k) => f.find(([n]) => n === k)?.[1] || null;
  const body = f.length
    ? (f.filter(([n]) => !SYSTEM_META.has(n)).map(([, v]) => v).filter(Boolean).join('\n\n') || null)
    : (untag(text) || null);
  const usage = get('usage') ? tagFields(`<u>${get('usage')}</u>`).map(([n, v]) => `${n.replace(/_/g, ' ')} ${v}`).join(' · ') || untag(get('usage')) : null;
  const summary = get('summary');
  const first = (summary ?? body ?? '').split('\n').find((x) => x.trim()) ?? '';
  const line = (first.length > SYSTEM_CUT ? `${first.slice(0, SYSTEM_CUT - 1)}…` : first) || label || '';
  return { label, status: get('status') ? untag(get('status')) : null, summary, body, note: get('note') ? untag(get('note')) : null, file: get('output-file'), usage, line };
}

/**
 * The agent that sent a "From <name>:" turn, and its floor (board.mobile,
 * "turns", `from_agent` and `from_floor`; mobile-dev, 15854), or null when a
 * person sent it. Only send_file writes another agent's words into a desk,
 * and the host lists its file under "Attached by <agent>:" (withAttachments,
 * attached_by), the name its "From" line starts with, which is an agent on
 * the floor (ctx.isAgent). A person's message names a person there. The
 * sender is on the receiver's floor (the
 * route names one channel for both). Through a rename the board's own
 * aliases read the old name as the new one, so the id is today's.
 */
const SENT_BY = /(?:^|\n\n)Attached by ([^\n:]{1,80}):\n(?:- [^\n]+(?:\n|$))+\n*$/;
function sentByAgent(from, body, ctx) {
  const by = SENT_BY.exec(String(body ?? '').replace(/\r\n?/g, '\n'))?.[1];
  if (!by || !ctx?.channel) return null;
  if (from !== by && !from.startsWith(`${by} (`)) return null;
  const now = ctx.resolve ? ctx.resolve(ctx.channel, by) : { channel: ctx.channel, agent: by };
  // A person's files are listed under their own name too since 0.19.11
  // (attached_by on a chat), so the name must be an agent's on the floor.
  if (ctx.isAgent && !ctx.isAgent(now?.channel ?? ctx.channel, now?.agent ?? by)) return null;
  return { from_agent: now?.agent ?? by, from_floor: now?.channel ?? ctx.channel };
}

// A file's name as markdown code, so a phone draws `__init__.py` whole. A
// backtick in the name becomes ': the phone's code pattern knows no double
// fence, and the name broke apart with stray backticks showing (mobile-dev
// 17134, five builds).
const inBackticks = (name) => `\`${String(name).replaceAll('`', "'")}\``;

/**
 * A turn fromOf split, with the "From <name>:" line it was typed with put
 * back in `text` (the turns route), and in front of `words` when the turn
 * carried files: with `attached`, every shipped phone reads `words` in
 * place of `text` and looks for the sender there (readTurn), so the line
 * in `text` alone left an agent's send_file, which always carries a file,
 * and a guest's message with one, drawn as the operator's own (mobile-dev
 * 16970, on five shipped builds). The fold matches a room message by its
 * `words` without the line, so this comes after it.
 *
 * `names` (a desk's turns, not a room's): a person's files are named after
 * their words, one a line. Somebody else's bubble has never drawn files on
 * any shipped phone, so with the line in front a guest's file was no longer
 * named at all, and files alone were an empty bubble under the guest's name
 * (mobile-dev 17127, five builds). An agent's send_file says its file in
 * its words already, and a room names a message's files itself.
 *
 * `viewer` (a desk's turns again): the asker's own name. Their own message
 * to another operator's agent is served as fromOf split it, with no line
 * and no names, which is what the board sent up to 0.19.10: with the line a
 * shipped phone drew it as somebody else's, "Gail to <agent>" to Gail, and
 * the picture under it was gone (mobile-dev 17135, five builds). The name
 * is all that tells two people apart here, as it is for answer_by.you.
 */
export function withFromLine(t, raw, { names = false, viewer = null } = {}) {
  const line = t?.from ? `From ${t.from}:\n\n` : null;
  if (!line || t.nudge || typeof raw !== 'string' || !raw.startsWith(line)) return t;
  if (viewer && t.from === viewer && !t.from_agent) return t;
  if (typeof t.words !== 'string') return { ...t, text: raw };
  const list = names && !t.from_agent ? (t.attached ?? []).map((f) => inBackticks(f.name)).join('\n') : '';
  const typed = list ? t.words.trimEnd() : t.words;
  return { ...t, text: raw, words: `${line}${typed}${list && typed ? '\n\n' : ''}${list}` };
}

/**
 * A kept row that is Claude Code's, not the person's. From 2.1.331 Claude
 * Code hands a subagent's report to its caller as a queued message that
 * begins `<agent-message from="<the subagent's id>">` and a new line (229 of
 * 229 on costmo's Mac, 2.1.331 to 2.1.358; an id is 17 letters and digits),
 * and every host up to 0.20.6 filed it as a user turn, which since OR-214 is
 * the viewer's own bubble. A host now files none (readTranscript), and the
 * rows a board already has are read here, by that opening. No migration: the
 * rule is one line, and a restore from an old backup brings such rows back.
 */
const HAND_BACK = /^\s*<agent-message from="[\w-]{1,80}">[ \t]*\r?\n/;

/**
 * Who wrote a turn, said by the board on every turn it serves (board.mobile
 * v28, "who wrote a line"; OR-162). A turn has not always carried `from`:
 * with none, every reader took the line for the agent's own operator's and
 * worked out who that was (the phone in its writer.ts, from `mine`,
 * `hosted.operator` and `owner`). That was right on today's rows and would
 * have gone wrong, on phones already shipped, at the next change to a row's
 * shape. So the answer is one field beside the others. `from`, `from_agent`,
 * `from_floor`, `nudge`, `text` and `words` stay exactly as they were: a
 * shipped phone reads those, and no `from` still means "its own operator
 * typed it" to it and to the page.
 *
 *   { kind: 'board' }                  nobody typed it: the floor's wake and
 *                                      Autopilot's nudge, every context turn
 *                                      (a kept hand-back served as one too),
 *                                      every error turn
 *   { kind: 'agent' }                  what this row's own agent wrote: its
 *                                      reply, thought or tool line (`via`
 *                                      still marks a subagent's)
 *   { kind: 'agent', agent, floor,     what another agent wrote here: its
 *     words }                          send_file, by the ids in from_agent
 *                                      and from_floor, with its `words`
 *   { kind: 'person', name, you }      a message, files alone, or a bell a
 *                                      person pressed; a message has `words`
 *                                      too
 *
 * A person's `name`: the "From <name>:" line's when the turn has one. With
 * none the line is read as its agent's operator's, so the name is that
 * guest's (ctx.operator, the store's deskOperator), or the owner's kept name
 * for an agent of the owner's (ctx.owner), and null where the board has no
 * name for them. Never attributedText's stand-ins: "the board owner" and "a
 * guest" are words for an agent to read, not anybody's name, and a line
 * signed with one has name null.
 *
 * `you`: the asker (ctx.viewer, `{op, name}`) is that person.
 *   - A signed line is the asker's when its name is the asker's own: the
 *     relayed person's or, at the keyboard, the owner's kept name. Equal
 *     names are all a stored row allows: its text keeps a name and no
 *     operator, as for answer_by.you and withFromLine's `viewer`. So two
 *     people of one name read each other's lines as their own, and that
 *     limit is the board's to carry, not a reader's to mend.
 *   - An unsigned line is its agent's operator's. The asker is that operator
 *     when the board files them as one (the asker's op is the agent's), or
 *     when both names are known and equal (one person on two computers: the
 *     owner on his Mac is a guest on his PC). So the owner at the keyboard
 *     of a board with no kept name reads an unsigned line at his own agent
 *     as `you: true, name: null`: it is certainly his, and the name is not
 *     needed to know it.
 *   - "From the board owner:" was written by the owner while the board had
 *     no name for him, and there is one owner: `you` for an owner asking,
 *     false for a guest. "From a guest:" names no one guest: false.
 *   - Otherwise false, and false whenever nobody says who asks.
 *
 * A person's `words`, on a message and not on a bell: what they typed, and
 * nothing the board or the host put round it. No "From <name>:" line, no
 * "Attached by" list, no file names; '' for files alone. A phone cut the
 * name out of `text` by a pattern until now, which is the reading of
 * sentences this field ends. It is inside `by` and never the turn's own
 * `words`: every shipped phone reads that one in place of `text` on a turn
 * with files, so it stays on those turns alone, the line in front of it
 * where withFromLine puts it. The row's own agent's turn has none: its
 * words are its `text`. Another agent's send_file has them, by the same
 * rule, so that no reader cuts "From <agent>:" out of such a row either:
 * what stands above its list of files, which is the board's own sentence
 * for the file ("A file: <name> (<size>).", sendFile) and under it the note
 * the agent gave, if it gave one.
 *
 * An agent's ids: agent and floor are there only when the writer is not
 * this row's own agent. Nine rows in ten of a conversation are the desk's
 * own agent's, and its ids on each made a page of turns a fifth larger
 * (measured on twelve real pages of 100 rows, unzipped, as the board sends
 * them: 23% with the ids, 6% with the kind alone). A reader has them
 * already: the route names the desk (a desk's turns, the stream,
 * last_turn, History's read) and a meeting's row has its own `agent`, a
 * second session's own id. The ids another agent's send_file carries are
 * today's: from_agent went through the board's aliases (sentByAgent), the
 * only thing that sets it.
 *
 * With no ctx at all (a unit row, a script) the kind is still said; a
 * person's name is the line's or null, `you` is false, and another agent's
 * send_file reads as a person's, since from_agent needs the floor to be
 * read.
 *
 * Not built, on purpose: the board keeps no typist. A turn is what the
 * transcript says, and a line typed in a terminal or an editor arrives as
 * one sent from the floor does (applyHostEvent, "it does not care who typed
 * it"). So three things read as the agent's operator's, exactly as every
 * phone reads them today: a line typed in a terminal or an editor, by
 * whoever sat there; a line filed before the agent changed operator, which
 * is read by who runs it now; and a guest's typed answer to a question a
 * hook raised, which is queued as the words alone (clarifyMessage on the
 * answer route, with no attributed()). None of them is wrong more often
 * than it was, and a stored typist would be a second record of each
 * conversation to keep in step. And two more, as built:
 *   - An agent with no operator row (one the owner runs from a .mcp.json of
 *     his own, with no host) reads as the owner's, as profileHolders reads
 *     it, though `mine` calls such a desk everybody's: `mine` is about
 *     whose computer a prompt's answer acts on, not about who typed.
 *   - A stream held across a rename keeps the ids it was opened with, so
 *     whose agent it is is looked up under the old one until it is reopened.
 */
const UNNAMED = new Set(['the board owner', 'a guest']);
const nameOrNull = (v) => String(v ?? '').trim() || null;
function byOf(t, ctx) {
  if (t.role === 'context' || t.role === 'error') return { kind: 'board' };
  if (t.role !== 'user') return { kind: 'agent' };
  if (t.nudge === 'floor' || t.nudge === 'autopilot') return { kind: 'board' };
  if (t.from_agent) return { kind: 'agent', agent: t.from_agent, floor: t.from_floor ?? null, ...typedOf(t) };
  const asker = ctx?.viewer ?? null;
  const asking = nameOrNull(asker?.name);
  if (t.from) {
    const name = UNNAMED.has(t.from) ? null : nameOrNull(t.from);
    const you = name ? name === asking : (t.from === 'the board owner' && !!asker && (asker.op ?? null) === null);
    return { kind: 'person', name, you, ...typedOf(t) };
  }
  const op = ctx?.operator?.op ?? null;
  const name = nameOrNull(op ? ctx.operator.name : ctx?.owner);
  return { kind: 'person', name, you: !!asker && ((asker.op ?? null) === op || (!!name && name === asking)), ...typedOf(t) };
}
// What a person typed, or another agent sent, of a turn splitOf has split:
// its words without the files' list when it carried files, else its text,
// which has lost its "From" line already. A bell is a press, not words.
const typedOf = (t) => (t.nudge ? {} : { words: typeof t.words === 'string' ? t.words : String(t.text ?? '') });

/**
 * Who sent a room message (a meeting's `sends[]`), as byOf says it of a
 * turn: always a person, since only a person's send is kept (an agent's
 * message to a room is its own turn). `name` is the kept from_name, else
 * the owner's kept name, else null. `you`: a named send is the asker's by
 * the name; one typed at the board's own keyboard keeps no name and is the
 * owner's, so it is the asker's for every asker of the owner's (the
 * keyboard, his phone), and for a guest only when the owner's kept name is
 * that guest's own: one person on a second computer, who reads each copy of
 * the send as their own by the same name (byOf), and a send must not say
 * otherwise than its copies. No `words`: a send's `text` is what was
 * typed. `from` on a send is untouched (null to the owner, his
 * name or 'the board owner' to a guest): every shipped phone reads it.
 */
export function sendBy(fromName, asker = null, owner = null) {
  const signed = nameOrNull(fromName);
  const asking = nameOrNull(asker?.name);
  if (signed) return { kind: 'person', name: signed, you: signed === asking };
  const name = nameOrNull(owner);
  return { kind: 'person', name, you: !!asker && ((asker.op ?? null) === null || (!!name && name === asking)) };
}

/**
 * A turn as every route serves it: its parts (splitOf) and who wrote it
 * (byOf). `ctx` is what the route knows of the desk and of who asks
 * (turnCtx); with none, a turn is still split and still says its kind.
 */
export function fromOf(t, ctx = null) {
  const out = splitOf(t, ctx);
  return out && typeof out === 'object' ? { ...out, by: byOf(out, ctx) } : out;
}

function splitOf(t, ctx) {
  // An error about one request, not the desk (PASSING_ERRORS): marked, so
  // a reader says it on the message or as a notice, never as the agent's
  // state.
  if (t?.role === 'error' && PASSING_ERRORS.has(t.code)) return { ...t, passing: true };
  // A system line carries its parts (systemOf). `text` stays as it was.
  if (t?.role === 'context') return { ...t, system: systemOf(t) };
  if (!t || t.role !== 'user' || typeof t.text !== 'string') return t;
  // A subagent's hand-back a host before 0.20.7 filed as the person's words
  // (HAND_BACK): served as the system line it is, on every route, without
  // its frame. The stored row is not touched.
  const back = HAND_BACK.exec(t.text);
  if (back) {
    const text = t.text.slice(back[0].length).replace(/\s*<\/agent-message>\s*$/, '');
    const quiet = { ...t, role: 'context', tool_name: 'agent-message', text };
    return { ...quiet, system: systemOf(quiet) };
  }
  // Another operator's bell (bellFromText, 0.17.5): its sender, the bell's word.
  const b = BELL_FROM.exec(t.text);
  if (b) return { ...t, from: b[1], text: NUDGE_WORD, nudge: 'operator' };
  const m = FROM_LINE.exec(t.text);
  // Another operator's bell keeps its sender and is still the bell (0.17.4,
  // QA's C1): nudges run both ways, and a guest's arrives as "From <name>:"
  // then the word, which returned here unmarked and was drawn as a message.
  if (m) { const f = attachedOf(m[2]); return { ...t, from: m[1], text: m[2], ...(m[2] === NUDGE_WORD ? { nudge: 'operator' } : {}), ...(f ?? {}), ...(sentByAgent(m[1], m[2], ctx) ?? {}) }; }
  // A nudge is marked (board.mobile, "nudges"; site-designer on the phone's
  // first shots, 2026-12-01: the bell's word, and the floor's own wake
  // sentence, stood in the conversation as the operator's message, in the
  // desktop's nouns). `nudge: 'operator'` is the bell's word, sent by a
  // person; `nudge: 'floor'` is the board waking a desk with work waiting
  // (wakeText), which nobody typed. The text stays, for every other reader.
  // `nudge: 'autopilot'`: the board's own auto-nudge (autoText).
  const nudge = t.text === NUDGE_WORD ? 'operator' : t.text.startsWith(WAKE_PREFIX) ? 'floor' : t.text.startsWith(AUTO_PREFIX) ? 'autopilot' : null;
  if (nudge) return { ...t, nudge };
  const files = attachedOf(t.text);
  return files ? { ...t, ...files } : t;
}

/** Who a guest is, for filtering a payload to its buildings: null for anyone else. */
export function guestOf(req) {
  return req?.relay?.role === 'guest' ? req.relay : null;
}

/**
 * The floors a guest's card opens, of the names given. A floor of no building
 * is in the default one, and so is a name that is no floor yet: a guest's
 * computer brings its agent onto a new floor by naming it. So this is for
 * letting a guest in or keeping it there, and guestFloors for what it is shown.
 */
export function guestReach(store, relay, channels) {
  const at = store.floorBuildings(channels);
  return new Set(channels.filter((c) => relay.buildings.includes(at.get(c))));
}

/**
 * A payload's floors cut to a guest's buildings (board.relay v4, "guest
 * scope"): only those on the board now. Rows are kept under names that are no
 * floor, and read as the default building's they reached a guest there in its
 * activity: the board's own (a building renamed, another guest's access), and
 * a floor's deleted from a building its card does not open (QA, 0.19.2).
 */
export function guestFloors(store, relay, channels) {
  const here = new Set(store.listAllChannels());
  // The board's own rows are never a guest's, also when an agent has connected
  // under that name and so made a floor of it.
  return guestReach(store, relay, channels.filter((c) => here.has(c) && c !== SERVER_CHANNEL));
}

/**
 * One open meeting as /api/floor lists it. `agents`, `rev`, `held` and
 * `held_op` are what the page has read since 0.16.3; the rest is the phone's
 * (board.mobile, "meetings"). `preview` is the newest turn of a present
 * member after it joined (its `since`), so a line said at the desk before the
 * meeting is not the meeting's; nor is one said there between an End and a
 * Reopen (inMeetingGap), which /meeting/turns leaves out too.
 */
export function meetingSummary(r, deskAt, key = deskKey) {
  const present = r.participants.filter((p) => !p.absent);
  const desk = (a) => deskAt.get(key(r.channel, a)) ?? null;
  let preview = null;
  for (const p of present) {
    const t = desk(p.agent)?.last_turn;
    if (t && t.id > (Number(p.since) || 0) && !inMeetingGap(p, { id: t.id, created_at: t.at }) && (!preview || t.id > preview.id)) preview = { agent: p.agent, ...t };
  }
  return {
    id: r.id,
    channel: r.channel,
    agents: present.map((p) => p.agent),
    rev: r.rev ?? 0,
    held: !!r.held,
    held_op: r.held_op ?? null,
    // Made on a phone: it stands until End meeting (src/db.js, `standing`).
    standing: !!r.standing,
    // `of`, `n`: a second session of that agent, made for a meeting ("Quinn
    // · 2"); `starting`: its computer has not seated it yet (task 385).
    members: r.participants.map((p) => {
      const d = desk(p.agent);
      const of = d?.twin?.of ?? p.base ?? null;
      return { agent: p.agent, persona: d?.persona ?? p.agent, absent: !!p.absent, of, n: of ? (d?.twin?.n ?? null) : null, starting: !!of && !!d && !d.hosted };
    }),
    asking: present.filter((p) => desk(p.agent)?.permission).map((p) => p.agent),
    working: present.filter((p) => desk(p.agent)?.working).map((p) => p.agent),
    since: iso(r.started_at),
    preview,
    // Who leads it (0.17.14), while that agent is present: the id it is in
    // the room as, and the name the room draws.
    lead: (() => { const l = meetingLead(r); return l ? { agent: l, persona: desk(l)?.persona ?? l } : null; })(),
    // The newest note the board keeps on the meeting (its id, 0 for none):
    // a room window reads `notes` on /meeting/turns only when it moves.
    note_id: Number(r.note_id) || 0,
  };
}

/**
 * `asker`: who this floor is built for, `{op, name}` (askerOf), for `by.you`
 * on each desk's last turn and so on a meeting's preview, which is that
 * turn. Every read builds its own floor, and a kept view (src/changes.js)
 * is one viewKey's, which holds the asker's name and op, so one asker's
 * `you` is never another's. A caller that serves no turn passes none.
 */
export function buildFloor(store, live = null, sessions = null, asker = null) {
  const buildingOf = store.floorBuildings?.() ?? new Map();
  // The owner's kept name, once: an unsigned line at an agent of the
  // owner's is read as his (byOf).
  const ownerNamed = store.ownerName?.() ?? null;
  // A floor's display title (Team templates): what the person typed when
  // the floor was made, shown where the page names the floor. Null on every
  // floor from before, which shows its id.
  const titleOf = store.floorTitles?.() ?? new Map();
  const nowMs = Date.now();
  const key = deskKey;

  const current = new Map();     // channel+agent -> newest session row
  const byId = new Map();        // session_id -> row, for a hosted desk's window

  const sessionCount = new Map();
  for (const s of store.floorSessions()) {
    const k = key(s.channel, s.agent);

    sessionCount.set(k, (sessionCount.get(k) ?? 0) + 1);
    if (!current.has(k)) current.set(k, s);
    byId.set(s.session_id, s);
  }

  const limits = new Map(store.deskLimits().map((l) => [key(l.channel, l.agent), l.awaiting_until]));
  const lastTurn = new Map(store.lastTurns().map((t) => [key(t.channel, t.agent), t]));
  const turnCount = new Map(store.turnCounts().map((r) => [key(r.channel, r.agent), r.n]));

  // Hosted desks, with whether their host is actually there to hear us.
  const hosted = new Map();
  const owed = new Set((store.reopensOwed?.() ?? []).map((r) => key(r.channel, r.agent)));
  for (const h of store.listHostedDesks()) {
    const seen = iso(h.host_seen);
    hosted.set(key(h.channel, h.agent), {
      reopening: owed.has(key(h.channel, h.agent)),
      host_id: h.host_id,
      host_name: h.host_name ?? h.host_id,
      host_seen: seen,
      live: !h.host_refused && h.state !== 'offline' && secondsSince(seen, nowMs) < HOST_STALE_SECONDS,
      // The words its host was refused in (hostAway), so the page keeps the
      // desk drawn and says why it takes nothing, rather than hiding it as
      // empty (deskEmpty) while the host is still running. Under the
      // store's name as well, because nudgeable() and its siblings are
      // handed this entry and read the row's field (hostAway).
      refused: h.host_refused ?? null,
      host_refused: h.host_refused ?? null,
      // Its host says each turn as it starts and ends (0.17.7), so for its
      // own Claude Code that word is the turn (isWorking, 0.19.3).
      host_turns: !!h.host_turns,
      // Whose desk it is (board.relay v4): null for the owner's.
      operator: h.host_operator ? { op: h.host_operator, name: h.host_operator_name ?? null } : null,
      state: h.state,
      cwd: h.cwd,
      sdk_session_id: h.sdk_session_id,
      // Which window the floor drives, and the editor process holding this
      // conversation instead — the two facts that decide whether it can be
      // typed into from here.
      window_id: h.window_id ?? null,
      outside_pid: h.outside_pid ?? null,
      // A window exists in that repo, registered session or not. Distinct from
      // window_id, which means "a window the floor can type into".
      window_open: h.window_open ?? null,
      holders: h.holders ?? 0,
      clients: h.clients ?? 0,
      // The host's tmux session, carried so the floor can name the command to
      // attach to it. This projection is hand-picked, so a column the query
      // selects is not a column the page gets — which is exactly how this one
      // arrived as null while sitting in the database the whole time.
      host_tmux: h.host_tmux ?? null,
      // Which file the binding lives in — see the column's note in db.js.
      scope: h.scope ?? null,
      // Claude Code's sign-in on the host's machine (host/auth.js), read by
      // the desk's `signin` and `nudge` below. Hand-picked like the rest.
      host_signins: !!h.host_signins,
      host_signed_out: !!h.host_signed_out,
    });
  }
  // One agent, several sessions: which desks are a second session of an
  // agent on their floor (desk_twins in db.js).
  const twins = new Map(store.listTwins().map((t) => [key(t.channel, t.agent), t]));

  // Every agent the board knows gets a desk, not only the ones whose windows
  // run the plugin. A floor is a channel, and a channel with four agents on the
  // board and one desk in the room is a room that lies about who works there.
  // The desks without a session are drawn as not reporting, which also happens
  // to be the clearest possible reminder of who still needs the plugin.
  // Retired agents stay off, matching the board's default — and off means the
  // desk, not the persona. The persona is kept through retirement on purpose:
  // it is the chair and the colours, and un-retiring (which any tool call from
  // a live agent does by itself — see touchAgent) should seat the agent back
  // where it was, not deal it a new face. So the filter is at the desk, below,
  // against the same column the board reads. It used to be applied only to the
  // sign, which hid the trash can's effect from the floor entirely: an agent
  // removed on the board kept its desk, its bubble and its place in the queue.
  // Archived channels are
  // carried with a flag and left out of the building by the page.
  // Dropping them here is what this used to do, and it took the way back in with
  // them: a channel absent from the payload has no chip in the floor picker
  // either, so an archived room could be hidden and then never visited again.
  // Hidden is the whole of what archiving claims to do. What archived channels
  // are kept out of is everything that counts as work — the queue and the
  // totals, both below.
  const archived = new Set(store.listChannelFlags().filter((f) => f.archived_at).map((f) => f.channel));
  // Desks the operator put away by hand (issue #20) — the same flag one level
  // down, carried the same way: on the desk, with the desk still in the
  // payload. A hidden desk dropped from here would have no pill and no way
  // back, and would close its own popover mid-use. What the page does with
  // the flag is the page's; what stays the server's is every count below —
  // `live`, `awaiting`, the queue and the totals count what is on the floor,
  // not what is drawn, because hiding a desk is not muting it.
  const hiddenDesks = new Set(store.listDeskFlags().map((f) => key(f.channel, f.agent)));
  const autopilots = new Map((store.listAutopilot?.() ?? []).map((r) => [key(r.channel, r.agent), r]));
  // The board's row for each agent, kept rather than discarded: the desk's sign
  // shows what the board shows, and that comes off these same columns. A desk
  // can exist without one — a window can post hook events before its agent has
  // ever called an MCP tool — and then there is simply no sign to paint.
  const agentRows = new Map();
  const retired = new Set();
  for (const a of store.listAllAgents()) {
    if (a.retired_at) { retired.add(key(a.channel, a.agent)); continue; }
    agentRows.set(key(a.channel, a.agent), a);
    store.ensurePersona(a.channel, a.agent);
  }
  const load = agentLoadIndex(store);
  // Keyed with deskKey so it lines up with `k` below, not with agent-state's
  // own NUL key.
  const mcp = mcpSessionCounts(sessions, key);

  // The board's channel-header numbers, so a storey can print the same line.
  // Shaped by agent-state.js rather than here — see channelCounts.
  const counts = channelCounts(store);

  const byChannel = new Map();
  const profiles = store.listProfiles();
  for (const p of store.listPersonas()) {
    if (!byChannel.has(p.channel)) byChannel.set(p.channel, []);
    byChannel.get(p.channel).push(p);
  }

  const queue = [];
  // The floors are the board's channels — the same list, from the same query
  // (listAllChannels, which counts a persona as a channel for exactly this
  // reason). The keys of `personas` were the list here, and the two views
  // disagreed by two floors on the live board: a channel whose only trace was
  // a hook-made desk was a storey with no board row to archive it from
  // (issue #6). A channel the board knows with no desk on it is a storey with
  // no desks, which is the truth about it.
  const channels = store.listAllChannels().map((channel) => {
    const shelved = archived.has(channel);
    const desks = (byChannel.get(channel) ?? [])
      .filter((p) => !retired.has(key(channel, p.agent)))
      .sort((a, b) => (a.seat ?? 0) - (b.seat ?? 0) || a.agent.localeCompare(b.agent))
      .map((p) => {
        const k = key(channel, p.agent);
        const h = hosted.get(k) ?? null;
        // A hosted desk's session is the window's — the roster's id the host
        // reports — when the board has that row; the desk's newest live row
        // only otherwise. Two live sessions on one desk (an editor tab beside
        // the floor's window) made "newest" the one the floor was not
        // driving (QA, PR #32 finding 1).
        // Only while that session is live: a window that closed leaves the
        // desk pinned to its id for the reopen, and the row to show meanwhile
        // is the desk's newest live one, as before.
        const pinned = h?.sdk_session_id ? byId.get(h.sdk_session_id) ?? null : null;
        const s = (pinned && !pinned.ended_at ? pinned : null) ?? current.get(k) ?? null;
        const t = lastTurn.get(k) ?? null;
        // Said and did, kept apart, and looked up per desk — see the note on
        // deskLastMessage in db.js for why these are not one query each.
        // Only the conversation the desk is on (costmo, 2026-12-08: "We can
        // remove the thought bubble on a new session"). Read per desk, a new
        // session (New session, several at once, /clear) kept the last
        // conversation's last line in the bubble until the agent spoke again.
        // So what was said, and what it was asked, count only under the
        // session the desk shows; a desk with none known keeps both.
        // The hosted conversation first (QA's #86 Medium 1): when its row has
        // ended (a stopped desk), `s` falls back to the desk's newest live
        // row, which can be another conversation entirely, an editor's or a
        // terminal's that never said SessionEnd. Read first, it emptied the
        // bubble of every stopped desk with such a row (desktop-dev measured
        // two on each of his desks). A host's placeholder names nothing.
        const hostedSid = h?.sdk_session_id && !String(h.sdk_session_id).startsWith('host:') ? h.sdk_session_id : null;
        const onNow = hostedSid ?? s?.session_id ?? null;
        const here = (row) => (row && onNow && row.session_id !== onNow ? null : row);
        // Looked up in that conversation, not the desk's newest row filtered
        // (QA's #86 Low 2): a conversation resumed from History or Sessions
        // has lines of its own, older than another conversation's newest.
        const m = here(store.deskLastMessage(channel, p.agent, onNow));
        // Has the agent said anything since it was last spoken to? The bubble
        // shows the newest thing an agent said, and between a request landing
        // and the agent's first words there can be minutes — during which the
        // bubble still shows the answer to the *previous* question, so a desk
        // that has just been given new work is indistinguishable from one still
        // grinding on the old. A fact, reported here; the floor picks the words.
        const u = here(store.deskLastUserTurn(channel, p.agent, onNow));
        const heard = !!u && (!m || u.id > m.id) && !turnOver(h, u, nowMs);
        const awaitingSince = iso(s?.awaiting_since);
        // Live means "heard from recently", never "still open" — see
        // SESSION_STALE_MINUTES for why both halves of that matter. The one
        // exemption is a desk waiting on a human: no hooks fire while Claude
        // Code sits at a prompt, so that silence is expected, and aging the
        // longest-waiting person out of the queue that exists to surface them
        // would be exactly backwards. The queue shows the wait's age for the
        // same reason the board shows a status's age — `waiting · 2h` reads as
        // suspect on its own, so a prompt in a window somebody force-quit still
        // gets looked at rather than trusted forever.
        // A hosted desk is live exactly as long as its host is: the host says
        // so once a minute, and it is the one watching that repo's window.
        const heardMinutesAgo = s ? (nowMs - Date.parse(iso(s.updated_at))) / 60000 : Infinity;
        const hookLive = !!s && !s.ended_at && (s.awaiting_kind != null || heardMinutesAgo < SESSION_STALE_MINUTES);
        const live_ = h ? h.live : hookLive;
        const pendingReq = live ? live.pending.get(k) ?? null : null;

        // An archived room does not ask for anything. The desks in it are drawn
        // exactly as they are — an agent on an archived channel keeps working,
        // which is a promise the board already makes — but a prompt in a room
        // the operator has put away is not "N need you" on a floor they are
        // looking at, and counting it there is how a queue stops being a queue.
        // A window asking before it starts has no session to be waiting on —
        // that is what "before it starts" means — so the request itself is
        // what puts the desk here. Otherwise a person waiting on a trust
        // dialog would be missing from the one list built to surface them.
        const booting = pendingReq?.startup ? pendingReq : null;
        const since = awaitingSince ?? iso(booting?.at);
        if (live_ && (s?.awaiting_kind || booting) && !shelved) {
          queue.push({
            channel,
            agent: p.agent,
            persona: p.persona,
            kind: s?.awaiting_kind ?? 'permission_request',
            message: s?.awaiting_message ?? booting?.summary ?? null,
            code: s?.awaiting_kind === 'error' ? s.awaiting_code ?? null : null,
            since,
            waiting_seconds: since ? Math.max(0, Math.round((nowMs - Date.parse(since)) / 1000)) : null,
            cwd: s?.cwd ?? h?.cwd ?? null,
            // The name of the window to go to. A full path is correct and
            // unreadable; the last segment is what the tab actually says.
            window: (s?.cwd ?? h?.cwd) ? baseName(s?.cwd ?? h.cwd) : null,
            session_id: s?.session_id ?? null,
            // A hosted prompt can be answered right here — but only if the
            // floor can reach the window that is asking. Answering means
            // pressing a key in it, and a conversation open in an editor has
            // no window we can press a key in. Offering the buttons anyway
            // gave a prompt that swallowed a dozen clicks and never closed.
            hosted: !!h && !h.outside_pid,
            held: h?.outside_pid ? 'editor' : null,
            request_id: pendingReq?.request_id ?? null,
          });
        }

        return {
          agent: p.agent,
          persona: p.persona,
          // How to draw this one. Defaulted here rather than in the drawing code
          // so a desk always states it, and an unset agent cannot be told apart
          // from one deliberately set to neutral — they are the same thing.
          gender: profiles[p.agent]?.gender ?? 'neutral',
          // Resolved here, so a desk always states the colour it is drawn in and
          // the drawing code never has to know what a default is. Shirt is the
          // exception that needs no fallback in practice — it is written down
          // the first time a desk is seen — but one is kept for a profile row
          // that predates that.
          shirt: profiles[p.agent]?.shirt ?? shirtForSeat(p.seat ?? 0),
          hair: profiles[p.agent]?.hair ?? DEFAULT_HAIR,
          skin: profiles[p.agent]?.skin ?? DEFAULT_SKIN,
          seat: p.seat ?? 0,
          live: live_,
          // False until this desk's window has posted a single hook event — the
          // one distinction between "away" and "never installed the plugin".
          reporting: !!s,
          // Put away by hand. The page draws such a desk as a pill under its
          // storey and nothing else here changes — see hiddenDesks above.
          hidden: hiddenDesks.has(k),
          // Auto-nudge: the board's state for this agent, the same for every
          // viewer (board.autopilot). Always there, so `period` is known off.
          autopilot: autopilotOf(autopilots.get(k)),
          // A second session of an agent on this floor: whose, which number,
          // and whether it was made for a meeting room (and so closes when it
          // is in none). The nameplate draws the number; the name and the
          // face are the agent's own already (createTwin copies the profile).
          twin: twins.has(k) ? { of: twins.get(k).base, n: twins.get(k).n, meeting: !!twins.get(k).for_meeting } : null,
          // What its Claude Code is waiting on (cleanWaiting), only while
          // its host is live and runs it: a host gone says nothing true. Not
          // while a turn runs: working outranks it (waitingShown).
          waiting: waitingShown((h?.live && (h.window_open || h.window_id) && live?.waiting?.get(k)) || null, isWorking(h, t) || !!s?.compacting_since),
          hosted: h
            ? {
                host: h.host_name,
                // Which of `hosts` runs it: the box reads that row's
                // `uploads` to offer a paperclip or say why not (issue #31).
                host_id: h.host_id,
                // Which folder on that computer (folderId): one agent's
                // desks share it, wherever they sit (agentDesks).
                folder: folderId(h.host_id, h.cwd),
                live: h.live,
                // Whose desk this is (board.relay v4): {op, name} for a
                // guest's, null for the owner's. The page offers the desk's
                // own controls only to its own operator (viewer.op).
                operator: h.operator,
                // Refused at its host's last registration, in those words, or
                // null (hostAway). The page draws the desk and says why.
                refused: h.refused ?? null,
                state: h.state,
                window: h.cwd ? baseName(h.cwd) : null,
                // The conversation the panel is scoped to — whichever one is
                // live in that repo. Before a window has opened, the
                // placeholder the first message is filed under, so the panel is
                // scoped from the first keystroke rather than the first reply.
                session_id: h.sdk_session_id ?? placeholderSession(h.host_id, channel, p.agent),
                // A reopen its host has not finished (0.19.9, P6): the
                // conversation above may be about to change. Absent when none.
                ...(h.reopening ? { reopening: true } : {}),
                // Who is holding this conversation right now.
                //
                // A conversation is one process. When it is open in an editor,
                // the floor cannot type into it — not a failure, just where it
                // is. The floor says so and offers the move, instead of taking
                // a message it cannot deliver.
                held: h.outside_pid ? 'editor' : (h.window_id ? 'floor' : null),
                held_pid: h.outside_pid ?? null,
                // Which file the binding lives in: 'local' (Claude Code's own
                // ~/.claude.json, what the floor writes) or 'project' (the
                // repo's .mcp.json). Says which file to look in, and what
                // leaving takes the entry out of.
                scope: h.scope ?? null,
                // An extra desk in a folder that is another desk's (one
                // agent, several sessions: host/seats.js). Its window is
                // the floor's only — an editor opened in the folder is the
                // folder's own desk — and it is a desk of its own, never
                // the other one moved (the page's deskFate).
                seat: h.scope === 'seat',
                // Whether a window is sitting in that repo at all. `held` says
                // null all through Claude Code's startup — nothing can be typed
                // into a window still asking whether it may use an MCP server —
                // and the floor used that to offer opening a window that was
                // already on screen. This is the fact that tells them apart.
                window_open: !!h.window_open,
                // Whether VS Code's Claude Code can open this conversation
                // (0.18.6, costmo's ruling: Open in VS Code is offered only
                // when it can): false for one that began on the floor, null
                // when the host has not said.
                editor_opens: editorOpensFor(live?.editorOpens?.get(k), h.sdk_session_id),
                // Handed to VS Code with nothing on disk for it to open, and
                // the desk's own Claude Code ended: no editor will hold it, so
                // the page settles Open in VS Code on this, not after 90 s.
                handed_empty: !!live?.handedEmpty?.has(k) && !h.outside_pid && !h.window_id,
                // Terminals attached to that host's tmux session. The floor
                // spins its attach link until this rises, so the spinner ends
                // on a terminal really appearing rather than on a clock.
                clients: h.clients ?? 0,
                // Live processes claiming this conversation. More than one is
                // not prevented anywhere; it is simply not survivable, so the
                // floor says so rather than picking one quietly.
                holders: h.holders ?? 0,
                // The session to attach to, as the host itself reported it.
                // Named rather than assumed: ORCH_TMUX_SESSION moves it, and a
                // page that tells someone to run `tmux attach -t orch` against
                // a host whose session is called something else has sent them
                // to a "no such session" at the exact moment they are already
                // convinced this thing is lying to them.
                tmux: h.host_tmux ?? null,
              }
            : null,
          // Whether the bell on this desk rings, decided here rather than on
          // the floor. A client-side re-derivation of this drifted within a
          // day: it read `held` and so treated "no window at all" as no
          // different from "our own window", and offered to nudge an agent
          // whose session had ended the day before. `opens` carries the
          // difference now: the bell rings on such a desk on purpose, and says
          // first that it will open the window — see nudgeable().
          // Claude Code signed out on this desk's host: the desk says so and
          // offers Sign in (the host runs `claude auth login`), decided here
          // so the box and the route refuse the same things. Null while it
          // is signed in, or with no host to say.
          signin: h?.host_signed_out
            ? (() => {
              const v = signinWhyNot(h, nowMs);
              return v.error
                ? { ok: false, code: v.code, reason: v.error, host: h.host_name ?? h.host_id }
                : { ok: true, host: h.host_name ?? h.host_id };
            })()
            : null,
          nudge: (() => {
            const v = nudgeable(h, nowMs);
            // A window asking something takes nothing typed: the chat route
            // refuses it in these words, so the bell, Nudge and a meeting
            // room read the same verdict before anything is sent.
            const ask = v.error ? null : askingWhy(live?.pending.get(k)) ?? signedOutWhy(h);
            return v.error
              ? { ok: false, code: v.code, reason: v.error }
              : ask
                ? { ok: false, code: ask.code, reason: ask.error }
                : { ok: true, host: v.hosted.host_name ?? v.hosted.host_id, opens: !!v.opens };
          })(),
          // Whether a turn is running, said once. The desk is drawn from this
          // and the chat panel's stop sign is lit from it, so they cannot
          // disagree about whether there is anything to stop.
          // A compaction is work — the window is busy for the whole of it
          // (busy() reads "esc to interrupt" throughout) — so the desk draws
          // as working and the stop sign lights, with the hooks' word for it.
          working: isWorking(h, t) || !!s?.compacting_since,
          // And whether that turn can be stopped, decided here for the same
          // reason `nudge` is: the endpoint refuses on exactly this, so a sign
          // that made its own mind up would eventually be live over a 409.
          stop: (() => {
            const v = stoppable(h, t, nowMs);
            return v.error ? { ok: false, code: v.code, reason: v.error } : { ok: true, host: v.hosted.host_name ?? v.hosted.host_id };
          })(),
          // The prompt, plus which of its choices are the three that always
          // show and which get a row of their own. Sorted here so the panel and
          // the endpoint cannot disagree about what "deny" presses.
          // `asked` is the board's own copy of a question's input, kept to
          // draw from if the pane cannot be read; what is drawn is already in
          // `questions`, so it is not sent a second time.
          permission: pendingReq
            ? { ...pendingReq, asked: undefined, answered_by: undefined, choices: promptChoices(pendingReq.options) }
            : null,
          // The prompt answered last, and by whom, for a minute (0.17.5): a
          // question is anyone's on the floor now, so a form open on another
          // screen says "Answered by <name>." instead of vanishing.
          answered: (() => {
            const a = live?.answered.get(k);
            return a?.answered_by && nowMs - (a.answered_at ?? 0) < ANSWERED_SHOWN_MS ? { request_id: a.request_id, by: a.answered_by, at: new Date(a.answered_at).toISOString() } : null;
          })(),
          // A message the window has taken but not yet read. Carried on the
          // desk so a page that arrives mid-queue is in the same state as one
          // that watched it happen — the stream event alone would leave a
          // reload showing "sending…" for something already delivered.
          //
          // Aged out as a backstop, not as the mechanism. What ends a note is
          // the message becoming a turn; this only catches the note whose turn
          // never came — a host restarted mid-queue, a window closed on top of
          // it. Without it one such note sat on a desk indefinitely, describing
          // a message from a run that had long finished. Generous on purpose: a
          // queue behind a genuinely long turn is a real thing to be waiting on,
          // and saying so for ten minutes is better than lying after one.
          delivery: deliveryNow(live, k, nowMs),
          // The notes still standing behind that one, oldest first, and only
          // when there are any (OR-226). Beside `delivery`, which a shipped
          // phone reads as the one note.
          ...(deliveryEarlierNow(live, k).length ? { delivery_earlier: deliveryEarlierNow(live, k) } : {}),
          session: s
            ? {
                session_id: s.session_id,
                cwd: s.cwd,
                window: s.cwd ? baseName(s.cwd) : null,
                model: s.model,
                // The chat controls' state (issue #10): asked-for stands
                // beside confirmed until the window confirms or the hook
                // clears it. An empty string is "cleared" from a host
                // receipt and reads as nothing asked.
                effort: s.effort,
                model_requested: s.model_requested || null,
                effort_requested: s.effort_requested || null,
                // The window is compacting (issue #15): from PreCompact to
                // PostCompact, with which kind.
                compacting: s.compacting_since
                  ? { since: iso(s.compacting_since), trigger: s.compacting_trigger ?? null }
                  : null,
                permission_mode: s.permission_mode,
                git_branch: s.git_branch,
                started_at: iso(s.started_at),
                updated_at: iso(s.updated_at),
                ended_at: iso(s.ended_at),
                awaiting_kind: s.awaiting_kind,
                awaiting_message: s.awaiting_message,
                awaiting_code: s.awaiting_kind === 'error' ? s.awaiting_code ?? null : null,
                // The usage limit this error is, by when it resets (0.20.0).
                // The code stays api_error: a shipped phone draws a code it
                // does not know as an error of its own wording.
                // Kept through a SessionEnd, so without the error too: a desk
                // whose app was quit on a limit is still restarted after it.
                // The desk's, whichever row this is (deskLimits).
                limit_resets_at: limits.get(k) ?? null,
                awaiting_since: awaitingSince,
              }
            : null,
          last_turn: t
            // Whose the agent is, read only for a line a person may have
            // written: this is every window's poll, and nothing else in
            // `by` asks it.
            ? fromOf({ role: t.role, text: t.text, tool_name: t.tool_name, via: t.via ?? null, code: t.code ?? null, at: iso(t.created_at), id: t.id }, { channel, agent: p.agent, resolve: store.resolveAlias, isAgent: store.agentOnFloor, operator: t.role === 'user' ? store.deskOperator?.(channel, p.agent) ?? null : null, owner: ownerNamed, viewer: asker })
            : null,
          // What this agent last said or thought, which is what its thought
          // bubble shows.
          // Separate from last_turn, which stays because it is what tells the
          // floor whether the desk is mid-tool-call and therefore working.
          last_message: m ? { text: m.text, at: iso(m.created_at), id: m.id } : null,
          // Spoken to, and not yet answered.
          heard: heard ? { at: iso(u.created_at), id: u.id } : null,
          // The last few tool calls, oldest first — the desk's monitor types
          // them out. Ids travel with them so the browser can tell a command it
          // has already typed from one that has just arrived.
          commands: store.deskCommands(channel, p.agent, SCREEN_COMMANDS),
          // What the board says about this agent — status, mailbox, task load.
          // Derived by the board's own code (agent-state.js) rather than
          // re-inferred here, so the sign on a desk and the row on the board
          // cannot drift into disagreeing about the same agent.
          board: agentRows.has(k) ? agentBoard(agentRows.get(k), load, nowMs, mcp.get(k) ?? 0) : null,
          turns: turnCount.get(k) ?? 0,
          sessions: sessionCount.get(k) ?? 0,
        };
      });

    return {
      channel,
      // Hidden from the building, still reachable by name. The page decides
      // what that means; this only says which channels it is true of.
      archived: shelved,
      // Which building the floor is in (src/db.js, `buildings`), so the page
      // can show one building's floors and the board's rows alike.
      building: buildingOf.get(channel) ?? null,
      title: titleOf.get(channel) ?? null,
      desks,
      live: desks.filter((d) => d.live).length,
      awaiting: desks.filter((d) => d.live && (d.session?.awaiting_kind || d.permission?.startup)).length,
      // What the board prints in this channel's header. Same numbers, same
      // source, so the two surfaces cannot report different amounts of work.
      stats: counts.get(channel) ?? ZERO_COUNTS,
    };
  });

  // Longest-waiting first: the queue's only job is to answer "who has been stuck
  // on me the longest", and any other order makes the person reading it do that
  // sort in their head.
  queue.sort((a, b) => (b.waiting_seconds ?? 0) - (a.waiting_seconds ?? 0));

  const hosts = store.listHosts().map((h) => ({
    host_id: h.host_id,
    name: h.name,
    last_seen: iso(h.last_seen),
    // Seen within the window, and not refused since: a refused host is
    // heard from on every try, which touches nothing, and its row's
    // last_seen is the registration before the refusal — recent for a
    // minute after a host comes back on the wrong build, and not live.
    live: !live?.refused?.has(h.host_id) && secondsSince(iso(h.last_seen), nowMs) < HOST_STALE_SECONDS,
    // Only *when* the folder list was reported — the list itself is served by
    // GET /api/floor/folders, on demand. Enough for the page to tell "never
    // reported" from "reported empty" before it opens the dialog.
    folders_at: live?.folders?.get(h.host_id)?.at ?? null,
    // Refused at its last registration for its protocol (protocolRefusal):
    // the words, or null. A host refused before it ever registered has no
    // row and is listed below from the refusal alone.
    refused: live?.refused?.get(h.host_id)?.why ?? null,
    // Whether it can put a second desk in a folder (host/seats.js).
    // Its own word at its last registration, kept on its row: a board that
    // restarted still knows it (hosts.seats in src/db.js).
    seats: !!h.seats,
    // Whether it fetches attachments (issue #31; hosts.uploads): the box
    // dims its paperclip, with why, for a desk whose host does not.
    uploads: !!h.uploads,
    // Whether it runs Claude Code's sign-in for `signin` work, and whether
    // Claude Code is signed out on its machine now (host/auth.js).
    signin: !!h.signins,
    signed_out: !!h.signed_out,
    // What the protocol probe said about its Claude Code (task 351): drawn
    // as a banner on the floor when anything differed or it could not run.
    canary: live?.canary?.get(h.host_id) ?? null,
  }));
  for (const [hostId, r] of live?.refused ?? []) {
    if (hosts.some((h) => h.host_id === hostId)) continue;
    hosts.push({ host_id: hostId, name: r.name ?? hostId, last_seen: null, live: false, folders_at: null, refused: r.why });
  }

  // Which meeting each desk is in, by the board's record (board.mobile,
  // "meetings"): a phone has no room window to say it, so the payload does.
  // Present participants of an open meeting (live or held); an absent one is
  // on the floor. One meeting a desk: a second meeting is a second session,
  // a desk of its own.
  const openRooms = store.openMeetings?.() ?? [];
  const inMeeting = new Map();
  for (const r of openRooms) {
    for (const p of r.participants) if (!p.absent && !inMeeting.has(key(r.channel, p.agent))) inMeeting.set(key(r.channel, p.agent), r.id);
  }
  const deskAt = new Map();
  for (const c of channels) {
    for (const d of c.desks) { d.meeting = inMeeting.get(key(c.channel, d.agent)) ?? null; deskAt.set(key(c.channel, d.agent), d); }
  }
  for (const q of queue) q.meeting = inMeeting.get(key(q.channel, q.agent)) ?? null;

  return {
    now: new Date(nowMs).toISOString(),
    channels,
    buildings: store.listBuildings?.() ?? [],
    queue,
    hosts,
    cast: CAST,
    // Meetings kept with no window showing them, because the desktop app
    // quit with their rooms open (0.14.4, `held_at`). The page draws each
    // one's box from this, where a room with a window is drawn from what the
    // window says, and the app's floor opens its room again. Only the
    // agents present: an absent one is on the floor either way.
    meetings_held: (store.heldMeetings?.() ?? []).map((r) => ({
      id: r.id, channel: r.channel, agents: r.participants.filter((p) => !p.absent).map((p) => p.agent), held_op: r.held_op ?? null,
    })),
    // Every open meeting, live or held (0.16.3): who is in it by the board's
    // record, and its `rev`. A meeting on a shared floor has its window on
    // one side, and the other side's floor drew everyone at their desks
    // (costmo, 2026-11-29: "Both side should see the same meeting
    // participants"), because the box was drawn from this browser's own
    // windows alone. So each floor boxes these too, and a room window
    // follows its own meeting's participants from here.
    // The rest of each entry is what a phone's list of meetings draws
    // (board.mobile, "meetings"): who is in it by name, who of them is
    // asking or working, when it started, and the newest line said in it.
    // A member whose conversation is being reopened (a Resume from a phone)
    // is `starting`, as a second session on its way is.
    meetings: openRooms.map((r) => {
      const m = meetingSummary(r, deskAt, key);
      for (const x of m.members) if (live?.resuming?.has(`${m.id}|${x.agent}`)) x.starting = true;
      return m;
    }),
    // The totals line describes the building, so it counts the floors in it —
    // archived channels are excluded here exactly as they are from the board's
    // own totals. A footer reading "5 floors" over a building with four is the
    // kind of small lie that gets someone hunting for a room that is not there.
    totals: (() => {
      const onFloor = channels.filter((c) => !c.archived);
      return {
        channels: onFloor.length,
        desks: onFloor.reduce((n, c) => n + c.desks.length, 0),
        live: onFloor.reduce((n, c) => n + c.live, 0),
        awaiting: queue.length,
        hosted: onFloor.reduce((n, c) => n + c.desks.filter((d) => d.hosted?.live).length, 0),
        // What the picker's tail holds, said by the payload rather than counted
        // in the page: the same number the board's "N archived channels" chip
        // shows, from the same flag.
        archived: channels.length - onFloor.length,
      };
    })(),
  };
}

export function createFloorRouter({ store, auth, sessions = null, updates = null, protocol = null, version = null, uploads = null, closeSessionsFor = null, files = null }) {
  const router = express.Router();
  const hostMayHold = (guest, hostId, channel, agent) => {
    if (guest && !guestReach(store, guest, [channel]).has(channel)) return false;
    const was = store.hostedDesk(channel, agent);
    if (was) return was.host_id === hostId || (store.deskOperator(channel, agent)?.op ?? null) === (guest?.op ?? null);
    if (!guest) return true;
    // A guest's host naming a desk no host runs: it is that guest's only if
    // no other operator holds the name. Another guest's agent may hold it
    // with no host (desk_operators), and the owner may too: an agent from
    // his own .mcp.json leaves only an agents row. Filed here, it would be
    // this guest's, and its agent would then read that mail (QA, PR #67
    // finding 2; the same rule as scope() in src/relay.js for /mcp).
    const who = store.deskOperator(channel, agent);
    if (who) return who.op === guest.op;
    return !store.agentOnFloor?.(channel, agent);
  };
  /**
   * Who asks, for `by.you` on a turn (byOf): the operator the request is
   * filed as (null for the owner, at the keyboard or relayed) and the name
   * the floor knows them by, the relayed person's or, at the keyboard, the
   * owner's once the app has said it (answer_by.you's own rule).
   */
  const askerOf = (req) => ({ op: requesterOp(req), name: String(req?.relay?.name ?? store.ownerName?.() ?? '').trim() || null });
  /** What fromOf is told about one desk and its asker: looked up once a desk, never once a row. */
  const turnCtx = (req, channel, agent) => ({
    channel, agent, resolve: store.resolveAlias, isAgent: store.agentOnFloor,
    operator: store.deskOperator?.(channel, agent) ?? null, owner: store.ownerName?.() ?? null, viewer: askerOf(req),
  });
  /** The desks whose host has been told the board's spelling of their floor (0.19.9, G3), since this board started. */
  const caseTold = new Set();
  const attributed = (req, channel, agent, text, bell = text === NUDGE_WORD) => {
    const desk = store.deskOperator?.(channel, agent) ?? { op: null, name: null };
    const guest = guestOf(req);
    return attributedText({
      fromOp: guest?.op ?? null, fromName: req.relay?.name ?? store.ownerName?.() ?? null,
      deskOp: desk.op, deskOpName: desk.name, ownerName: store.ownerName?.() ?? null,
      text, command: !!commandOf(text), bell,
    });
  };
  const live = createLive();
  // The work record's `ask` (src/db.js noteWork): whether a prompt stands on
  // the desk, and which: a question is told from a permission by its tool,
  // as everywhere here.
  store.workAsk?.((channel, agent) => { const p = live.pending.get(deskKey(channel, agent)); return p ? (p.tool === 'AskUserQuestion' ? 'question' : 'permission') : null; });
  // Each host's clock as it said it last (0.19.9): after a restart its held
  // events arrive before its registration does, and were bounded by the
  // board's now meanwhile, so a host running ahead had its work clamped back
  // and an old error re-sent after new work could stand again (hostSkew).
  try { for (const h of store.hostSkews?.() ?? []) live.hostSkew.set(h.host_id, h.clock_skew_ms); } catch (err) { console.error(`[floor] host clocks: ${err.message}`); }
  // A board that has just started, before its own host is back (0.17.6;
  // mobile-dev on sim1's real 20 s quit: the board answered ~5 s before
  // its host registered, every desk read host-offline, and the phone drew
  // empty teams, which is costmo's "switching to empty … then coming back").
  // Owed: each host of the owner's that ran a desk before this start. It is
  // starting while any of them has not registered since, for STARTING_MS
  // at most, so a host that never comes back does not hide the board.
  const bootMs = Date.now();
  const owedHosts = new Set((store.listHostedDesks?.() ?? []).filter((d) => !d.host_operator).map((d) => d.host_id));
  const hostsSince = new Set();
  live.starting = () => startingNow(bootMs, Date.now(), owedHosts, hostsSince);
  // A host is back at its first word since this start, not only its next
  // register (QA, 0.17.6 M1): a running host re-registers on its 60 s
  // heartbeat, and its work polls and events reach a restarted board within
  // seconds, so a board-only restart (a Docker update) froze every open page
  // for up to a minute with the host live. Never a guest's word: the owed
  // hosts are the owner's.
  const hostBack = (req, hostId) => { if (!guestOf(req)) hostsSince.add(hostId); };
  boardStarting.now = live.starting;
  // What this board speaks, for the registration check below. Null only in a
  // test that builds the router by hand; the server always names it.
  const boardProtocol = protocol != null && Number.isFinite(Number(protocol)) ? Number(protocol) : null;
  const boardVersion = version ?? null;
  // Add-ons (0.20; contract board.addons): their routes, what a host says
  // about them, and the little /api/floor and a push read of them. "Here"
  // is the folder picker's own test of a host (POST /api/floor/browse).
  const addons = createAddons({ store, live, auth, version: boardVersion,
    hostHere: (h) => !live.refused.has(h.host_id) && secondsSince(iso(h.last_seen), Date.now()) < HOST_STALE_SECONDS,
    // Which computer is the board's own (src/updates.js, own): what "this computer" on a page rests on.
    hostOwn: () => updates?.own?.() ?? null,
    // The Updates switch turns the list's daily read off too (costmo, 2026-12-24).
    dailyCheck: () => updates?.settings?.().check !== false });
  // On the clock for the boards people run: one in a container, and the
  // desktop app's. Not for one started bare, which is a developer's or a
  // suite's (startTimer in src/updates.js says why). The app's board checks
  // for no update of its own, and there is no switch there to turn off.
  if (updates?.self?.container || updates?.appRun) addons.daily.start();
  live.addons = addons;
  router.use(addons.router);
  // An update's steps arrive as host events (src/updates.js).
  live.updates = updates;

  /* ───────────────────── the plugin's door ───────────────────── */

  /**
   * Where each workstation's hook plugin posts. Guarded by the same shared
   * secret as /mcp — see ingestGuard for why it is the same one.
   *
   * Always answers 200 for a well-formed event, even one it decided to ignore.
   * The caller is a hook running inside somebody's turn; a 4xx it can't act on
   * would only ever become noise in a terminal at the exact moment that person
   * is trying to concentrate on something else.
   */
  router.post('/api/ingest', auth.ingestGuard, (req, res) => {
    const body = req.body;
    if (!body || typeof body !== 'object') {
      return res.status(400).json({ ok: false, error: 'expected a JSON object' });
    }
    try {
      const result = ingestHookEvent(store, body, live);
      return res.status(result.ok ? 200 : 400).json(result);
    } catch (err) {
      console.warn(`[orchestratinator] ingest failed: ${err.message}`);
      return res.status(500).json({ ok: false, error: 'ingest failed' });
    }
  });

  /* ───────────────────── the host's doors ───────────────────── */

  /**
   * A host announces itself and the desks it can run. Called at startup and
   * then once a minute as a heartbeat, carrying `pending`: every floor
   * window of its whose bottom line says it is asking a question. That is
   * how an open prompt survives a board restart, and another session's work
   * on the desk, without `live.pending` ever being written down (the
   * permission_request case in applyHostEvent). A host also re-registers at
   * once after a failed poll, so a restarted board hears it within seconds.
   * Until 2026-11-17 neither end did this (milestone audit, finding 1).
   *
   * The reply tells the host which SDK session each desk last had, so a host
   * that restarted can resume the conversation rather than start a new one.
   */
  router.post('/api/host/register', auth.ingestGuard, (req, res) => {
    const hostId = str(req.body?.host_id);
    if (!hostId) return res.status(400).json({ error: 'host_id is required' });
    const name = str(req.body?.name) ?? hostId;
    // The protocol check, before anything is written: a host that would
    // read this board's work wrongly is told so and given nothing. See
    // protocolRefusal for the number and the words.
    if (boardProtocol !== null) {
      const said = { name, protocol: req.body?.protocol, version: str(req.body?.build?.version), supervisor: str(req.body?.supervisor) };
      const why = protocolRefusal({ board: { protocol: boardProtocol, version: boardVersion }, host: said });
      if (why) {
        live.refused.set(hostId, { ...said, protocol: said.protocol == null ? null : Number(said.protocol), at: new Date().toISOString(), why });
        // And on its row, where every "can this desk take work" reads it
        // (hostAway), from this first refusal on. The next accepted
        // registration clears it (upsertHost).
        store.setHostRefused(hostId, why);
        return res.status(409).json({ error: why, code: 'protocol_mismatch', board: { protocol: boardProtocol, version: boardVersion }, host: { protocol: said.protocol ?? null, version: said.version ?? null } });
      }
      live.refused.delete(hostId);
    }
    // What its protocol probe said about its Claude Code (task 351), re-said
    // at every registration.
    if (req.body && 'canary' in req.body) {
      const c = canaryOf(req.body.canary);
      if (c) live.canary.set(hostId, c); else live.canary.delete(hostId);
    }
    // `seats`: it can put a second desk in a folder (host/seats.js). A host
    // from before seats says nothing, and is not asked: it would not know
    // the work.
    // `uploads`: it fetches a message's attachments (issue #31); a host from
    // before them is refused files rather than handed ids it would ignore.
    // `reconnect`: it types `/mcp reconnect` into a floor window whose tools
    // dropped, when the board asks (reconnectDue).
    // `signin`: it runs Claude Code's sign-in for `signin` work, and
    // `signed_out` is its reading of Claude Code on its machine (host/auth.js).
    // Whose host this is (board.relay v4): a guest's when it registered
    // through the relay as one, the owner's otherwise. Said at every
    // registration, so a host id can't keep a guest's mark it no longer has.
    const hostGuest = guestOf(req);
    store.registerHost(hostId, name, str(req.body?.tmux), req.body?.seats === true, req.body?.uploads === true, req.body?.reconnect === true,
      { signins: req.body?.signin === true, signedOut: req.body?.signed_out === true });
    store.setHostOperator?.(hostId, hostGuest?.op ?? null, hostGuest?.name ?? null);
    store.setHostFiles?.(hostId, req.body?.files === true);
    // `turns`: it says each desk's turn as it starts and ends (isWorking).
    store.setHostTurns?.(hostId, req.body?.turns === true);
    // `teams`: it takes `team` work (New team: make the folders, write each
    // new one's CLAUDE.md, bind every agent). A host from before says
    // nothing and is refused a team in words (POST /api/floor/team).
    store.setHostTeams?.(hostId, req.body?.teams === true);
    // `renames`: it rewrites a folder's binding to a renamed floor's or agent's
    // new id (`rename` work, 0.18.4). A host from before is refused a rename in
    // words (renameRefusal).
    store.setHostRenames?.(hostId, req.body?.renames === true);
    // `before`: it sends a board's notes in front of a message as blocks of
    // their own (OR-222, queueChat). A host from before is sent each note as
    // a turn of its own, as every host was.
    store.setHostBefore?.(hostId, req.body?.before === true);
    // `addons`: it runs add-ons (0.20). Kept, and the host told its rows
    // when it has any; with none, nothing more is asked of it than before. One
    // that registers through the service has none, a guest's or not: a
    // sensitive value is never fetched that way.
    addons.noteHost(hostId, req.body, req.relay);
    // Its clock (0.17.7, QA's F1): how far ahead of the board's it runs, so a
    // desk's last work and an error read off its transcript, both on its
    // clock, are bounded by its own now (noteWorked). Read on arrival, a
    // registration is sent the moment it is made, unlike an event that may
    // wait in a queue.
    const clock = Date.parse(str(req.body?.clock) ?? '');
    if (Number.isFinite(clock)) live.hostSkew.set(hostId, clock - Date.now()); else live.hostSkew.delete(hostId);
    store.setHostSkew?.(hostId, live.hostSkew.get(hostId) ?? null);
    // Its build, its clone and the board container it found beside it: which
    // host can update this board, and whether it would be refused (issue #40).
    live.updates?.noteHost(hostId, req.body);

    // The host's candidate folders, kept beside the rest of the live layer.
    // Validated field by field, and only paths under the roots the host itself
    // named: a stray or hostile registration must not be able to put an
    // arbitrary path in front of the operator as one of theirs. A host that
    // sends no list (an older one) simply has none to serve.
    if (Array.isArray(req.body?.folders)) {
      const roots = (Array.isArray(req.body.roots) ? req.body.roots : []).map(str).filter((r) => r && isAbsPath(r));
      // And whether it can show its own folder dialog. Only `true` counts: a
      // host that predates the dialog says nothing, and gets the page's list.
      // And whether it can release a folder from another instance (seatDesk).
      // Only `true`, for the same reason.
      // A folder bound here is on the floor the board has (G3, above).
      const found = cleanFolders(req.body.folders, roots).map((x) => (req.body.renames === true && x.bound && !x.other_board ? { ...x, bound: { ...x.bound, channel: store.floorInCase(x.bound.channel) } } : x));
      live.folders.set(hostId, { at: new Date().toISOString(), roots, folders: found, dialog: req.body.dialog === true, release: req.body.release === true,
        // Its home folder and path separator, for New team's Folders line
        // (`~/Documents/orchestratinator/<team>/` on a Mac, the real path on Windows).
        home: isAbsPath(str(req.body.home) ?? '') ? str(req.body.home) : null, sep: req.body.sep === '\\' ? '\\' : '/',
        // The build it runs, for what a host from before 0.19.9 says on a
        // renamed desk's reconnect (readsNoNames, 0.19.10 K5).
        version: str(req.body?.build?.version) ?? null,
        // Its Documents folder, which on Windows may be OneDrive's (0.17.13):
        // where a team is made when none is chosen. A host from before says
        // none, and the page puts Documents under its home as before.
        documents: isAbsPath(str(req.body.documents) ?? '') ? str(req.body.documents) : null });
    }

    const desks = Array.isArray(req.body?.desks) ? req.body.desks : [];
    const accepted = [];
    // A binding written by hand may name a floor in other capitals (0.19.9,
    // G3). The board files the desk on the floor it has, and tells the host
    // with the work a rename uses, or the host would not know its own desk
    // in the work sent under that spelling. A host from before renames keeps
    // its own spelling.
    const folds = req.body?.renames === true;
    for (const d of desks) {
      const written = str(d?.channel);
      const channel = folds ? store.floorInCase(written) : written;
      const agent = str(d?.agent);
      const cwd = str(d?.cwd);
      if (!channel || !agent || !cwd) continue;
      // A host files only desks that can be its own (board.relay v4): a
      // guest's only on floors its card opens, and nobody's a desk another
      // operator's host runs.
      if (!hostMayHold(hostGuest, hostId, channel, agent)) continue;
      if (hostGuest) store.setDeskOperator(channel, agent, hostGuest.op, hostGuest.name);
      // A host that was ended outright says nothing of the desk's Claude Code
      // ending, and the next one's first word is this: the process that asked
      // is not the desk's any more. Said as the holder change it is, before
      // the row forgets which process that was, so its prompts go with it
      // (case 'holder'): one stood on the desk for good otherwise, answered by
      // nobody, and was counted as waiting until the board was restarted.
      const held = store.hostedDesk(channel, agent);
      if (held?.host_id === hostId && String(held.window_id ?? '').startsWith('proc:') && held.window_id !== str(d?.window)) {
        // Nothing runs its conversation now: the turn it was in is over too.
        if (!str(d?.window) && !Number(d?.outside_pid) && ['working', 'awaiting'].includes(held.state)) store.setHostedState(channel, agent, 'idle');
        applyHostEvent(store, live, hostId, {
          type: 'holder', channel, agent, holder: str(d?.window) ? 'floor' : Number(d?.outside_pid) ? 'editor' : null,
          window: str(d?.window), pid: Number(d?.outside_pid) || null, window_open: str(d?.window_open), holders: Number(d?.holders) || 0,
        });
      }
      store.hostDesk(channel, agent, hostId, cwd, {
        windowId: str(d?.window),
        outsidePid: Number(d?.outside_pid) || null,
        windowOpen: str(d?.window_open),
        holders: Number(d?.holders) || 0,
        // Which file the host read the binding from. Posted with every
        // registration since 0.10.0 — and dropped here until 0.10.2, when the
        // live board showed scope: null on every desk while the host suite was
        // green, because there the field had only ever arrived through the
        // `bound` event. A field crosses eight places; this was the missed one.
        // 'seat': an extra desk in a folder that is another desk's — one
        // agent with several sessions (host/seats.js).
        scope: ['local', 'project', 'seat'].includes(str(d?.scope)) ? str(d.scope) : null,
        // A host that says each desk's turn again (`turn_state`) keeps the
        // desk's state; one from before resets it to idle, as always (0.17.7).
        keepState: req.body?.turns === true,
      });
      store.ensurePersona(channel, agent);
      const told = JSON.stringify([hostId, written, agent]);
      if (channel !== written && !caseTold.has(told)) {
        caseTold.add(told);
        store.enqueueHostWork(hostId, written, agent, 'rename', { to: { channel, agent } });
        live.wake(hostId);
      }
      // What its Claude Code is waiting on, said again at every registration
      // (cleanWaiting). A host from before 0.17.6 sends no field, and is left
      // with nothing.
      if (d && 'waiting' in d) {
        const w = cleanWaiting(d.waiting);
        if (w) live.waiting.set(deskKey(channel, agent), w); else live.waiting.delete(deskKey(channel, agent));
      }
      // Whether VS Code can open its conversation (0.18.6), said again at
      // every registration. A host from before sends no field: nothing is
      // known, and Open in VS Code is offered as it was.
      if (d && typeof d.editor_opens === 'boolean' && str(d.session_id)) {
        live.editorOpens.set(deskKey(channel, agent), { session: str(d.session_id), opens: d.editor_opens });
      }
      // The conversation the host is following, when it names one. The desk's
      // `session` event is what normally sets this — but it fires once, when
      // the host first adopts a session, and the host's watch loop starts
      // before its first registration. On a desk this host has never registered
      // (a repo rebound to a new channel, say) that one event reaches
      // applyHostEvent before the row exists and is dropped without a word,
      // and nothing re-sends it, because from the host's side nothing changed.
      // Measured 2026-09-02: the host relayed sixty turns under the real id
      // while the desk still said the placeholder, so the chat panel — scoped
      // to the desk's id — showed an empty conversation, and no restart could
      // fix it because a restart re-runs the same race.
      //
      // The heartbeat already carries the id every minute, which makes it the
      // natural self-heal. Applied through the same handler as the event, so
      // it upserts the session, rekeys anything filed under the placeholder and
      // publishes — exactly what the lost event would have done — and only
      // when the id differs, so a heartbeat is not a minute-by-minute touch on
      // a conversation whose window may have closed. A host that names none (it
      // has just restarted) leaves the stored id alone: handing it back is the
      // reply's job, below.
      const named = str(d?.session_id);
      if (named && named !== store.hostedDesk(channel, agent)?.sdk_session_id) {
        applyHostEvent(store, live, hostId, { type: 'session', channel, agent, session_id: named, cwd });
      }
      const row = store.hostedDesk(channel, agent);
      accepted.push({
        channel, agent, cwd,
        sdk_session_id: row?.sdk_session_id ?? null,
      });
    }

    // What the host did not name, it no longer runs. A host names every desk
    // it has on every heartbeat, so a desk missing from the list has had its
    // binding removed or moved — a repo re-pointed at another channel, or at
    // another board. The row stays, as the last thing known about that desk
    // and the session id a return resumes with, but it goes offline exactly
    // as unregister would take it. Left as it was, it read as hosted and live
    // for as long as the host kept heartbeating, so a message sent there was
    // accepted into a queue no desk would ever drain. Only this host's rows:
    // another host's claim on the same name is that host's to keep.
    const named = new Set(accepted.map((a) => deskKey(a.channel, a.agent)));
    for (const d of store.listHostedDesks()) {
      if (d.host_id !== hostId || d.state === 'offline') continue;
      const k = deskKey(d.channel, d.agent);
      if (named.has(k)) continue;
      store.setHostedState(d.channel, d.agent, 'offline');
      live.pending.delete(k);
      live.partial.delete(k);
      live.publish(k, { type: 'state', state: 'offline' });
    }

    // A new run of this host (`boot` changed): what an earlier run took
    // and never finished is handed out again or said lost (LOST_WORK above).
    // Before the pending prompts below, so a question whose answer was lost
    // is raised again by this same heartbeat.
    const boot = str(req.body?.boot);
    if (boot) {
      for (const item of store.unfinishedHostWork(hostId, boot)) {
        if (REHANDED_WORK.has(item.kind)) { store.rehandHostWork(item.id); continue; }
        store.doneHostWork(hostId, [item.id]);
        if (item.kind === 'chat') notesUnsaid(store, live, item);
        const words = lostWorkWords(item);
        if (words) applyHostEvent(store, live, hostId, { type: 'error', channel: item.channel, agent: item.agent, code: 'work_lost', message: words });
      }
      live.wake(hostId);
    }
    hostsSince.add(hostId);
    res.json({ ok: true, host_id: hostId, desks: accepted, work_wait_max_ms: WORK_WAIT_MAX_MS });
  });

  /** A host going away cleanly. Its desks stay, marked offline, so the session
   *  ids they carry survive for the next time it comes back. */
  router.post('/api/host/unregister', auth.ingestGuard, (req, res) => {
    const hostId = str(req.body?.host_id);
    if (!hostId) return res.status(400).json({ error: 'host_id is required' });
    store.setHostState(hostId, 'offline');
    for (const d of store.listHostedDesks().filter((x) => x.host_id === hostId)) {
      const k = deskKey(d.channel, d.agent);
      live.pending.delete(k);
      live.partial.delete(k);
      live.publish(k, { type: 'state', state: 'offline' });
    }
    res.json({ ok: true });
  });

  /**
   * Work for a host: chat messages to deliver, permission decisions to apply,
   * interrupts. Held open for up to `wait` seconds so the host learns about a
   * message within milliseconds of it being typed without polling in a tight
   * loop, and without this server ever connecting *to* a workstation.
   */
  /**
   * Ask a host to reconnect its floor windows whose tools dropped
   * (reconnectDue), at its work poll: a host polls at least every
   * WORK_WAIT_MAX_MS whether or not a page is open, which is what the
   * desktop app's fresh board needs, since nobody may be looking. Only a host
   * that said it takes the work; at most once in five seconds a host.
   */
  const reconnectLooked = new Map();
  const askReconnects = (hostId) => {
    const now = Date.now();
    if (now - (reconnectLooked.get(hostId) ?? 0) < 5000) return false;
    reconnectLooked.set(hostId, now);
    if (!store.hostReconnects?.(hostId)) return false;
    let asked = false;
    try {
      const present = new Set(mcpSessionCounts(sessions, deskKey).keys());
      const used = new Set(store.agentKeys().map((a) => deskKey(a.channel, a.agent)));
      const last = new Map(store.lastTurns().map((t) => [deskKey(t.channel, t.agent), t]));
      const desks = store.listHostedDesks().filter((d) => d.host_id === hostId);
      for (const d of reconnectDue(desks, { present, used, state: live.reconnect, pending: live.pending, lastTurnOf: (k) => last.get(k) ?? null, nowMs: now })) {
        store.enqueueHostWork(hostId, d.channel, d.agent, 'reconnect', {});
        asked = true;
      }
    } catch (err) { console.error(`[floor] reconnect check: ${err.message}`); }
    return asked;
  };
  /**
   * Wake the desks that have work waiting and no Claude Code (wakeDue), one
   * a host at a time, WAKE_SPACING_MS apart. A live host only: an offline
   * one's desks are \`offline\` and skipped.
   */
  const wakeState = new Map();
  const lastWake = new Map();
  const askWakes = (hostId) => {
    const now = Date.now();
    if (now - (lastWake.get(hostId) ?? 0) < WAKE_SPACING_MS) return false;
    let asked = false;
    try {
      const work = new Map();
      for (const u of store.unreadCounts()) if (u.unread) work.set(deskKey(u.channel, u.agent), { unread: u.unread, unreadMax: u.unread_max_id, tasks: [] });
      for (const t of store.wakeTasks()) {
        const k = deskKey(t.channel, t.agent);
        if (!work.has(k)) work.set(k, { unread: 0, unreadMax: 0, tasks: [] });
        work.get(k).tasks.push(t.id);
      }
      const archived = new Set(store.listChannelFlags().filter((f) => f.archived_at).map((f) => f.channel));
      const hidden = new Set(store.listDeskFlags().map((f) => deskKey(f.channel, f.agent)));
      // One on a usage limit is not started into it (0.20.0): the start would
      // only read the limit again, and count as the wake for that work.
      const limited = limitedDesks(store, now);
      const desks = store.listHostedDesks().filter((d) => d.host_id === hostId);
      const skip = new Map(desks.map((d) => { const k = deskKey(d.channel, d.agent); return [k, archived.has(d.channel) || hidden.has(k) || !!live.pending.get(k) || limited.has(k)]; }));
      const { wake, gaveUp } = wakeDue(desks, { work, state: wakeState, skip, blocked: (d) => !!deliverable(d, now).error, nowMs: now, max: 1 });
      for (const { desk: d, w } of gaveUp) {
        applyHostEvent(store, live, hostId, { type: 'error', channel: d.channel, agent: d.agent, code: 'wake_gave_up', message: `the floor tried ${WAKE_TRIES} times to start this desk's Claude Code for the work waiting on it (${wakeWords(w)}), and it did not come up, so it has stopped trying for this work. A message to the desk starts it; the host's log says what happened at each start.` });
      }
      const first = wake[0];
      if (first) {
        // An agent whose auto-nudge is on is started with auto-nudge's words:
        // the wake's own do not say the operator may not be reading, and an
        // asleep agent on auto-nudge, started by them, read its mail and
        // ended "If you want me to pick them up, I can ask…", twice
        // (site-designer, from mobile-dev's tablet shot on sim1). After a
        // restart every agent is asleep, so this is the common first nudge.
        // It counts as a nudge for the agent's interval (live.nudged).
        const ap = store.autopilotOf(first.desk.channel, first.desk.agent);
        const auto = !!ap?.on_at && !ap.paused_at;
        // Stamped on its row as well as in memory, so the list says "nudged
        // 11:21" and not "nothing sent yet" about an agent the board has
        // just started, and the interval holds across a restart
        // (desktop-dev's finding E on sim1: last_at null two minutes after).
        if (auto) {
          live.nudged.set(deskKey(first.desk.channel, first.desk.agent), now);
          live.nudgedAuto.add(deskKey(first.desk.channel, first.desk.agent));
          store.autopilotSent(first.desk.channel, first.desk.agent, `${first.w.unreadMax ?? 0}|${first.w.tasks.length}`, now);
        }
        queueChat(hostId, first.desk.channel, first.desk.agent, { text: auto ? autoText({ unread: first.w.unread, tasks: first.w.tasks.length }) : wakeText(first.w), woken: { unread: first.w.unread, tasks: first.w.tasks.length } });
        lastWake.set(hostId, now);
        asked = true;
      }
    } catch (err) { console.error(`[floor] wake check: ${err.message}`); }
    return asked;
  };

  /**
   * Auto-nudge's look (autopilotDue): every agent whose auto-nudge is on
   * and not paused, read off the floor every viewer reads (buildFloor, so
   * "idle", "asking" and "nudgeable" are the desk's own, derived once).
   * One auto-nudge a host every WAKE_SPACING_MS, so a broadcast to a room
   * of auto-nudged agents reaches them one at a time. Nothing is built when no agent's is on.
   */
  // Its own spacing, apart from the wake's: a wake starts a Claude Code and
  // an auto-nudge is one line to one that is running. Sharing the wake's
  // clock, the first auto-nudge on a real host waited 62 s behind three
  // asleep desks being started (desktop-dev, sim1).
  const lastAuto = new Map();
  // Agents sent their one nudge in the working spell they are in (autopilotDue's
  // `busySent`). In memory: a restart mid-spell can send one more, which is
  // the harmless side.
  const autoBusy = new Set();
  // The reset each agent was last restarted for after a usage limit
  // (autopilotDue's `limitDone`) is on its desk_autopilot row
  // (limit_done_ms, OR-6). It was a Map here, and a board restarted between
  // the restart and the agent's next turn sent the restart again.
  // Agents whose last auto-nudge was a working one (`lastWasBusy`).
  const autoBusyLast = new Set();
  const opSeen = { board: Date.now() };
  const autopilotActor = 'the board';
  const pauseAutopilot = (channel, agent, code, count) => {
    if (!store.pauseAutopilot(channel, agent, code, count)) return;
    store.logAdmin(channel, 'autopilot.pause', { actor: autopilotActor, target: agent, detail: autopilotReason(code, count) });
  };
  /** The away setting (Settings, "Pause Autopilot when I'm away"): hours, 0 is Never. */
  const awayHours = () => awayHoursOf(store.getSetting('autopilot.away_hours', 0));
  /** Every agent paused for one of `codes`, resumed, each with its audit line. */
  const resumePaused = (codes, detail, actor = autopilotActor) => {
    for (const r of store.listAutopilot()) {
      if (!r.on_at || !r.paused_at || !codes.includes(r.paused_code)) continue;
      store.setAutopilot(r.channel, r.agent, { on: true, by: actor });
      store.logAdmin(r.channel, 'autopilot.resume', { actor, target: r.agent, detail });
    }
  };
  /**
   * An operator did something (never a guest: each caller checks). Both
   * "without you" guards start again, and the pauses they made end: a pause
   * that says he was gone is over once he is back (costmo, 2026-12-03, after
   * a morning of resuming agents one at a time, and by dialog, "Keep, lift
   * on return", for runaway). stale stays: it is about the agent's work.
   */
  const noteOperator = (channel) => {
    opSeen.board = Date.now();
    if (channel) store.autopilotAttended(channel);
    resumePaused(['away', 'runaway'], 'resumed: you are back');
  };
  /**
   * Every deliberate act from a page or a phone counts (QA, #75 F6): it was
   * a chat send and the Autopilot route alone, so an operator who spent the
   * day answering prompts and marking mail read was "away for 8 hours". A
   * POST to /api/floor or /api/admin is a person's (hosts post to
   * /api/host, agents to /mcp, hooks to /api/ingest), except what a room
   * window sends on its own clock or as it closes. Mounted by web.js ahead
   * of the admin router, so Mark read on the board view counts too. The
   * clock stays in memory: a board restarts when its app is launched, which
   * is the operator there, and a stored clock would pause every agent at
   * the first look after a morning's launch.
   */
  // Counted when the board has answered it, and only when it took it: a
  // request it refused (no key, a guest's scope) is nobody's act.
  router.operatorSeen = (req, res, next) => {
    // Read the route now: by the time the answer is sent, a mounted router
    // has rewritten req.path (the status is the only thing read then).
    if (operatorAct(req)) res.on('finish', () => { if (res.statusCode < 400) noteOperator(str(req.body?.channel)); });
    next();
  };
  // Guests reaching this board, for the header's people panel (guestPresence
  // above). Mounted after the guest scope (createScope, src/server.js), so a
  // request the scope refused never arrives here, and a paused or revoked
  // card is refused by the service before the board. Whatever arrives is
  // the guest there now, a route's own 4xx included (a bad body is still a
  // person at the other end), so it counts as it arrives.
  const guestsSeen = new Map();
  // op -> when the service ended its access (POST /api/relay/access with no
  // buildings: a revoke, an unshare, a disconnect, a pause).
  const guestsCut = new Map();
  // op -> {v, at}: how far ahead of this board's clock the guest's signs
  // (QA's 0.17.4 carry-over: the relay takes an iat up to five minutes off,
  // so a guest whose clock ran four minutes fast lifted a revoke's cut with
  // a request it signed before the cut). The largest (iat − received) seen
  // in the last ten minutes, never below 0: transit only makes it smaller,
  // so it is the guest's lead at most. A slow clock lifts a cut late, the
  // safe side.
  //
  // A slow clock (QA's owed item on #79): kept at 0 it read a guest whose
  // clock ran four minutes slow as signing four minutes before it did, so it
  // was missing from the people for four minutes after it came back. The
  // largest (iat − received) is now kept below 0 too, and a lag is credited
  // beyond SKEW_SLACK_MS only: (iat − received) is the clock's offset less
  // the request's transit, so a lead used for a lag is never more than the
  // lag while the fastest transit seen is under the slack, and a request
  // signed before the cut still never lifts it (K1's millisecond included:
  // a lag within the slack is no lag). The cost: a slow guest is back the
  // slack after the cut at the soonest.
  const guestSkew = new Map();
  const SKEW_KEEP_MS = 10 * 60_000;
  const SKEW_SLACK_MS = 3_000;
  const leadOf = (v) => (v >= 0 ? v : Math.min(0, v + SKEW_SLACK_MS));
  router.floorsMoved = () => addons.floorsMoved();
  router.guestSeen = (req, res, next) => {
    const r = req.relay;
    if (r?.role === 'guest' && r.op) {
      // The cut ends with the guest's first request signed after it (0.17.4,
      // QA's C2 and its re-measure; service-dev's account of what the
      // service sends, msg 6654). A request signed before it was in flight
      // and is not the guest coming back: one such request read a revoked
      // guest as "connected" for half a minute. And no notice comes when a
      // guest comes back by a plan renewing, sharing back on, or a re-join
      // after a revoke: the service admits its requests again, and the
      // first one, its host registering, is how the board hears it. A grant
      // (/api/relay/access with buildings) ends the cut as well.
      const now = Date.now();
      const ahead = Number(r.iat) - now;
      const sk = guestSkew.get(r.op);
      if (!sk || now - sk.at > SKEW_KEEP_MS || ahead >= sk.v) guestSkew.set(r.op, { v: ahead, at: now });
      // Signed after the cut, on this board's clock: strictly after (a
      // request signed in the same millisecond is not known to follow it).
      const signed = Number(r.iat) - leadOf(guestSkew.get(r.op)?.v ?? 0);
      const cut = guestsCut.get(r.op);
      if (cut != null && signed > cut) guestsCut.delete(r.op);
      if (!guestsCut.has(r.op)) {
        noteGuestSeen(guestsSeen, r.op, r.name, Date.now());
        // Ahead of the route: an add-on that keeps off shared floors is off
        // this guest's before anything the guest asks reaches an agent.
        // (a guest is never the operator, so operatorAct has no word on it)
        addons.noteGuest(r, { act: req.method === 'POST' && /^\/api\/(floor|admin)\/(?!meeting\/touch$)/.test(req.path) });
      }
    }
    next();
  };
  const askAutopilot = () => {
    // The agent nudged longest ago goes first, so one host's slot (one
    // auto-nudge a host every WAKE_SPACING_MS) is shared: in table order the
    // first agent took every slot while another, also due, waited 24 s (QA,
    // #75 F2, measured on real time).
    const hours = awayHours();
    // Set to Never, an agent paused for being away is paused for nothing:
    // the morning after an upgrade from 0.17.4, and the moment the setting
    // is turned off.
    if (!hours) resumePaused(['away'], 'resumed: Autopilot no longer pauses while you are away');
    const rows = store.listAutopilot().filter((r) => r.on_at && !r.paused_at).sort((a, b) => (a.last_ms ?? 0) - (b.last_ms ?? 0));
    if (!rows.length) return [];
    const now = Date.now();
    const woke = [];
    try {
      if (hours && now - opSeen.board >= hours * AUTOPILOT_HOUR_MS) {
        for (const r of rows) pauseAutopilot(r.channel, r.agent, 'away', hours);
        return [];
      }
      const f = markNudges(buildFloor(store, live, sessions), live.nudged, now, live.nudgedAuto);
      const at = new Map();
      for (const c of f.channels) for (const d of c.desks) at.set(deskKey(c.channel, d.agent), { c, d });
      for (const r of rows) {
        const k = deskKey(r.channel, r.agent);
        const { c, d } = at.get(k) ?? {};
        if (!d?.working) autoBusy.delete(k);
        const v = autopilotDue(d, r, { archived: !!c?.archived, nudgedMs: live.nudged.get(k) ?? 0, busySent: autoBusy.has(k), lastWasBusy: autoBusyLast.has(k), limitDone: r.limit_done_ms ?? null, nowMs: now });
        if (v.off) {
          store.setAutopilot(r.channel, r.agent, { on: false });
          store.logAdmin(r.channel, 'autopilot.off', { actor: autopilotActor, target: r.agent, detail: `turned off: ${v.off}` });
        } else if (v.caughtUp) store.autopilotCaughtUp(r.channel, r.agent);
        else if (v.pause) pauseAutopilot(r.channel, r.agent, v.pause, v.count);
        else if (v.send) {
          const hostId = d.hosted.host_id;
          if (woke.includes(hostId) || now - (lastAuto.get(hostId) ?? 0) < WAKE_SPACING_MS) continue;
          live.sentAfter.set(k, store.deskLastUserTurn(r.channel, r.agent)?.id ?? 0);
          queueChat(hostId, r.channel, r.agent, { text: v.send.limit ? limitText() : autoText(v.send) });
          if (v.send.limit) store.autopilotLimitDone(r.channel, r.agent, v.send.limit);
          store.autopilotSent(r.channel, r.agent, v.sig, now);
          if (v.busy) { autoBusy.add(k); autoBusyLast.add(k); } else autoBusyLast.delete(k);
          live.nudged.set(k, now);
          live.nudgedAuto.add(k);
          lastAuto.set(hostId, now);
          woke.push(hostId);
        }
      }
    } catch (err) { console.error(`[floor] auto-nudge check: ${err.message}`); }
    return woke;
  };

  // A desk left by a take from before 0.17.11 that its host refused (the
  // store's clean-up at start, beside `awaiting_code`): asked for again,
  // the same folder, floor and name, from the work sent the first time, so
  // it comes up by itself after the upgrade (costmo's sd-card-modeler).
  // Nothing is opened: the next message starts its Claude Code. A refusal
  // this time takes the desk away and is said in the activity feed, as any
  // refused take is now (`made`).
  try {
    for (const t of store.neverSeated?.() ?? []) {
      if (!t.pending) {
        store.enqueueHostWork(t.host_id, t.channel, t.agent, 'bind', { ...t.payload, open: false, queued_at: new Date().toISOString() });
        store.logAdmin(t.channel, 'desk.take', { actor: 'the board', target: t.agent, detail: `again ${t.payload.path} — a take from before 0.17.11 that never seated` });
      }
      noteTake(live, t.host_id, { path: t.payload.path, channel: t.channel, agent: t.agent, mode: 'take', made: true, retake: true });
    }
  } catch (err) { console.error(`[floor] taking never-seated desks again: ${err.message}`); }

  // And every five seconds, waking the host's poll when there is work: a
  // host's poll can sit in its wait for WORK_WAIT_MAX_MS, and a desk whose
  // tools dropped should not wait that long again after RECONNECT_AFTER_MS.
  setInterval(() => {
    try {
      for (const hostId of new Set(store.listHostedDesks().map((d) => d.host_id))) {
        const r = askReconnects(hostId);
        const w = askWakes(hostId);
        if (r || w) live.wake(hostId);
      }
      for (const hostId of askAutopilot()) live.wake(hostId);
    } catch { /* the next tick looks again */ }
    try { noticeSessions(); } catch (err) { console.error(`[floor] sessions notices: ${err.message}`); }
    try { noticeRenames(); } catch (err) { console.error(`[floor] rename notices: ${err.message}`); }
    try { passLeadMail(); } catch (err) { console.error(`[floor] lead mail: ${err.message}`); }
  }, Number(process.env.ORCH_FLOOR_TICK_MS) || 5000).unref();

  router.get('/api/host/work', auth.ingestGuard, async (req, res) => {
    const hostId = str(req.query.host_id);
    if (!hostId) return res.status(400).json({ error: 'host_id is required' });
    store.touchHost(hostId);
    hostBack(req, hostId);
    const waitMs = Math.min(WORK_WAIT_MAX_MS, Math.max(0, Number(req.query.wait) || 0) * 1000);
    // What it finished since its last poll, said before it is handed more
    // (takeHostWork's guarantee). `boot` names this run of the host.
    const boot = str(req.query.boot);
    const done = String(req.query.done ?? '').split(',').map(Number).filter((n) => Number.isInteger(n) && n > 0);
    if (done.length) store.doneHostWork(hostId, done);

    askReconnects(hostId);
    let items = store.takeHostWork(hostId, boot);
    if (!items.length && waitMs > 0) {
      let gone = false;
      req.on('close', () => { gone = true; live.wake(hostId); });
      await live.wait(hostId, waitMs);
      if (gone) return;
      items = store.takeHostWork(hostId, boot);
      store.touchHost(hostId);
    }
    // How long each item sat here, by this server's clock alone. A host that
    // must not act on old work (a folder dialog nobody is waiting for) reads
    // this rather than comparing a timestamp from this machine with its own
    // clock — the two are different computers, and a container's clock drifts
    // while its laptop sleeps.
    const handedAt = Date.now();
    res.json({ work: items.map((w) => ({ ...w, waited_ms: Math.max(0, handedAt - Date.parse(iso(w.created_at))) })) });
  });

  /**
   * A host stopping on purpose: what it finished, and what it took and
   * never started, which goes back in line for its next run (takeHostWork's
   * guarantee; milestone audit 2026-11-17, finding 4). Only items this run
   * took are released: `boot` must match. A working host uses it too, with
   * nothing to release, to say an item is finished while the rest of its
   * batch is still going (sayDone in host/index.js).
   */
  router.post('/api/host/work/release', auth.ingestGuard, (req, res) => {
    const hostId = str(req.body?.host_id);
    const boot = str(req.body?.boot);
    if (!hostId || !boot) return res.status(400).json({ error: 'host_id and boot are required' });
    const ids = (v) => (Array.isArray(v) ? v.map(Number).filter((n) => Number.isInteger(n) && n > 0) : []);
    const done = store.doneHostWork(hostId, ids(req.body?.done));
    const released = store.releaseHostWork(hostId, boot, ids(req.body?.release));
    res.json({ ok: true, done, released });
  });

  /**
   * One staged attachment, for the host whose desk a message named it to
   * (issue #31). Streamed, never read whole into memory; the host writes it
   * to its own disk and owns it from there (host/uploads.js).
   */
  router.get('/api/host/upload', auth.ingestGuard, (req, res) => {
    const hostId = str(req.query.host_id);
    const id = str(req.query.id);
    if (!hostId || !id) return res.status(400).json({ error: 'host_id and id are required' });
    if (!uploads) return res.status(404).json({ error: 'this board takes no attachments' });
    store.touchHost(hostId);
    const f = uploads.forHost(id, hostId);
    if (f.error) return res.status(f.status).json({ error: f.error });
    res.set({ 'content-type': 'application/octet-stream', 'content-length': String(f.size), 'cache-control': 'no-store' });
    res.sendFile(f.path, { dotfiles: 'allow' }, (err) => {
      if (err && !res.headersSent) res.status(500).json({ error: 'could not read the upload' });
    });
  });

  /* ---------- a file one agent sends another (contract board.files) ---------- */

  // Transfers waiting on the sender's host: id → { sender, to, host, recvHost, note, done, timer }.
  const transfers = new Map();
  const fmtSize = (n) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : n >= 1024 ? `${Math.round(n / 1024)} KB` : `${n} bytes`);

  /** The tool's half: check both desks, ask the sender's host, wait for it. */
  files?.attach({
    send: ({ channel, agent, to, path, note }, waitMs) => {
      const no = (code, error) => ({ sent: false, code, error });
      if (!uploads) return no('no_board', 'This board takes no files.');
      const from = store.hostedDesk(channel, agent);
      if (!from) return no('no_host', `No host runs your desk (${agent}), so nothing on your computer can read the file for the board.`);
      if (!store.hostTakesFiles?.(from.host_id)) return no('host_no_files', `${from.host_name ?? 'Your host'} runs a build from before files could be sent. Update it to send files.`);
      if (!to || to === agent) return no('no_recipient', 'Name another agent on your floor to send the file to.');
      const there = store.hostedDesk(channel, to);
      if (!there && !store.listAllAgents().some((a) => a.channel === channel && a.agent === to)) return no('no_recipient', `There is no agent called ${to} on ${channel}.`);
      const reach = deliverable(there);
      if (reach.error) return no('recipient_offline', `${to} cannot take a file right now: ${reach.error}`);
      const transfer = `ft_${randomBytes(9).toString('hex')}`;
      return new Promise((resolve) => {
        const t = { sender: { channel, agent }, to, host: from.host_id, recvHost: there.host_id, note, resolve };
        t.timer = setTimeout(() => { transfers.delete(transfer); resolve(no('host_slow', `Your host did not send the file within ${Math.round(waitMs / 1000)} s, so nothing reached ${to}.`)); }, waitMs);
        t.timer.unref?.();
        transfers.set(transfer, t);
        store.enqueueHostWork(from.host_id, channel, agent, 'send_file', { transfer, path, cwd: from.cwd });
        live.wake(from.host_id);
      });
    },
  });
  const settle = (transfer, result) => {
    const t = transfers.get(transfer);
    if (!t) return null;
    transfers.delete(transfer);
    clearTimeout(t.timer);
    t.resolve(result);
    return t;
  };

  /**
   * The file's bytes, from the sender's host: staged as an operator's
   * attachment is, then sent to the receiver as a message carrying it,
   * attributed to the agent that sent it. Only for a transfer this board
   * made, and only from the host it asked.
   */
  router.post('/api/host/file', auth.ingestGuard, async (req, res) => {
    const hostId = str(req.query.host_id);
    const transfer = str(req.query.transfer);
    const t = transfer ? transfers.get(transfer) : null;
    if (!hostId || !t || t.host !== hostId) {
      req.resume();
      return res.status(404).json({ error: 'No file is being sent under that transfer from this host.', code: 'no_transfer' });
    }
    store.touchHost(hostId);
    const declared = Number(req.headers['content-length']);
    if (Number.isFinite(declared) && declared > uploads.maxBytes) {
      uploads.runOut(req);
      settle(transfer, { sent: false, code: 'file', error: `The file is larger than ${Math.round(uploads.maxBytes / 1048576)} MB, the most one send can carry.` });
      return res.status(413).json({ error: 'too large', code: 'too_large' });
    }
    const name = typeof req.query.name === 'string' ? req.query.name : '';
    const r = await uploads.stage(req, { name, type: 'application/octet-stream' });
    if (r.error) {
      if (r.status === 413) uploads.runOut(req);
      settle(transfer, { sent: false, code: 'file', error: r.code === 'too_large' ? `The file is larger than ${Math.round(uploads.maxBytes / 1048576)} MB, the most one send can carry.` : r.error });
      return res.status(r.status).json({ error: r.error, code: r.code });
    }
    const file = r.file;
    uploads.grant([file.id], t.recvHost);
    // From the sending agent, named as a message from another desk is (the
    // sender's operator too, when it is not the receiver's).
    const sendOp = store.deskOperator(t.sender.channel, t.sender.agent);
    const recvOp = store.deskOperator(t.sender.channel, t.to);
    const opWord = (sendOp?.op ?? null) !== (recvOp?.op ?? null) ? ` (${sendOp?.op ? (sendOp.name ?? 'a guest') : (store.ownerName?.() ?? 'the board owner')}'s agent)` : '';
    // The board's own "From <name>:" line (attributedText), so the floor
    // draws the sending agent as the speaker (fromOf), then the file.
    const text = `From ${t.sender.agent}${opWord}:\n\nA file: ${file.name} (${fmtSize(file.size)}).${t.note ? `\n\n${t.note}` : ''}`;
    queueChat(t.recvHost, t.sender.channel, t.to, { text, files: [{ id: file.id, name: file.name, size: file.size }], attached_by: t.sender.agent });
    live.wake(t.recvHost);
    uploads.sweep();
    settle(transfer, { sent: true, to: t.to, name: file.name, size: file.size, transfer });
    res.json({ ok: true, id: file.id });
  });

  /** The sender's host could not send it: its words go back to the agent that asked. */
  router.post('/api/host/file/fail', auth.ingestGuard, (req, res) => {
    const hostId = str(req.body?.host_id);
    const transfer = str(req.body?.transfer);
    const t = transfer ? transfers.get(transfer) : null;
    if (!hostId || !t || t.host !== hostId) return res.status(404).json({ error: 'No file is being sent under that transfer from this host.', code: 'no_transfer' });
    const message = String(req.body?.message ?? '').slice(0, 300) || 'the file could not be read';
    settle(transfer, { sent: false, code: 'file', error: `Your host could not send it: ${message}. Nothing reached ${t.to}.` });
    res.json({ ok: true });
  });

  /** What a host's desks are doing. A batch, because a streaming reply would
   *  otherwise be one HTTP request per token. */
  router.post('/api/host/events', auth.ingestGuard, (req, res) => {
    const hostId = str(req.body?.host_id);
    if (!hostId) return res.status(400).json({ error: 'host_id is required' });
    store.touchHost(hostId);
    hostBack(req, hostId);
    const guest = guestOf(req);
    // The same rule for what a host says about a desk (board.relay v4): an
    // event naming a floor outside a guest's card, or another operator's
    // desk, is not applied.
    // Read by str(), as applyHostEvent files them: a name checked raw and
    // filed trimmed is another desk (QA, PR #67 N2).
    const events = (Array.isArray(req.body?.events) ? req.body.events : [])
      .filter((ev) => !str(ev?.channel) || !str(ev?.agent) || hostMayHold(guest, hostId, str(ev.channel), str(ev.agent)));
    if (guest) for (const ev of events) if (str(ev?.channel) && str(ev?.agent)) store.setDeskOperator(str(ev.channel), str(ev.agent), guest.op, guest.name);
    let applied = 0;
    for (const ev of events) {
      try {
        if (ev && typeof ev === 'object' && applyHostEvent(store, live, hostId, ev)) applied++;
      } catch (err) {
        console.warn(`[orchestratinator] host event failed: ${err.message}`);
      }
    }
    res.json({ ok: true, applied });
  });

  /* ───────────────────── the browser's doors ───────────────────── */

  /**
   * What each host offers as a place a desk could be taken: the folders under
   * its roots, newest activity first, each saying whether it is bound already
   * and from which file — the top of which the dialog draws as "Recently
   * opened". Read by the "take a desk" dialog when it opens, not by the
   * page's poll — see `folders` in createLive. A host that has not reported a
   * list has `at: null`, which is not the same thing as an empty list and is
   * drawn differently. `names` rides along for the same dialog.
   */
  router.get('/api/floor/folders', (req, res) => {
    const nowMs = Date.now();
    // Only the asker's own hosts' folders (board.relay v5): a guest's folders
    // are on the guest's computer, and the owner's on the owner's.
    const hosts = store.listHosts().filter((h) => (h.operator ?? null) === requesterOp(req)).map((h) => {
      const f = live.folders.get(h.host_id);
      return {
        host_id: h.host_id,
        name: h.name,
        live: !live.refused.has(h.host_id) && secondsSince(iso(h.last_seen), nowMs) < HOST_STALE_SECONDS,
        tmux: h.tmux_session ?? null,
        at: f?.at ?? null,
        roots: f?.roots ?? [],
        folders: f?.folders ?? [],
        dialog: f?.dialog === true,
        release: f?.release === true,
        refused: live.refused.get(h.host_id)?.why ?? null,
        // Whether it can put a second desk in a folder: Take a desk offers
        // "New desk here" only on a host that can.
        seats: !!h.seats,
        // Whether it makes a team's folders and binds them (New team), and
        // where its home is, for the Folders line.
        teams: !!h.teams,
        home: f?.home ?? null,
        documents: f?.documents ?? null,
        sep: f?.sep ?? '/',
      };
    });
    // Each agent's name, by agent id — for the dialog to show the name a desk
    // will carry rather than ask for one. The name its nameplate shows: the
    // one saved, else the one the board derives from its id (costmo,
    // 0.19.9: NAME read "none" under a desk that said "Membership", and the
    // same words in both places are how the operator confirms the agent).
    // An id the board has never seen is absent, and the dialog says "none".
    // A guest is given only the agents on floors it is shown (guestFloors):
    // every id with a desk anywhere reached a guest whose card opens one
    // building, and ids are mostly project names (QA, 0.19.9 review).
    const names = {};
    const guest = guestOf(req);
    let personas = store.listPersonas?.() ?? [];
    if (guest) {
      const keep = guestFloors(store, guest, [...new Set(personas.map((r) => r.channel))]);
      personas = personas.filter((r) => keep.has(r.channel));
    }
    for (const r of personas) if (r.persona) names[r.agent] ??= r.persona;
    for (const [agent, p] of Object.entries(store.listProfiles())) if (p.persona && (!guest || Object.hasOwn(names, agent))) names[agent] = p.persona;
    // The agent that last worked in each folder, so Take a desk proposes it
    // for a folder with no binding (costmo, 2026-12-20: after a Leave the box
    // said the folder's name, and the operator had to remember whether they
    // had used another). A suggestion only: the folder's own binding still
    // wins, and so does anything typed. Left out: an agent seated in another
    // folder now (taking it here would be a move, not a return), and another
    // operator's agent (a guest sees its own; the owner not a guest's).
    const me = requesterOp(req);
    const last = {};
    for (const r of store.lastAgentsByCwd?.() ?? []) {
      const o = store.deskOperator?.(r.channel, r.agent);
      if ((o?.op ?? null) !== me) continue;
      const seated = store.hostedDesk?.(r.channel, r.agent);
      if (seated && seated.cwd !== r.cwd) continue;
      last[r.cwd] = { agent: r.agent, channel: r.channel };
    }
    res.json({ now: new Date(nowMs).toISOString(), hosts, names, last });
  });

  // The look that closes a second session once it is in no meeting room
  // (sweepTwins): at most once in two seconds however many pages poll.
  let sweptAt = 0;
  const sweep = (force = false, opts = {}) => {
    const now = Date.now();
    if (!force && now - sweptAt < 2000) return;
    sweptAt = now;
    // First, so a session that never started leaves its meeting with the
    // reason before sweepTwins gives its name back.
    try { settleSeconds(); } catch (err) { console.error(`[floor] second sessions: ${err.message}`); }
    try { settleResumes(now); } catch (err) { console.error(`[floor] resumed meetings: ${err.message}`); }
    try { sweepTwins(store, live, now, opts); } catch { /* the floor is still served */ }
    try { noticeRooms(now, opts.ended ?? null); } catch (err) { console.error(`[floor] room notices: ${err.message}`); }
    // Last, so a second session is told it is in its meeting before it is
    // handed what was said there while it started.
    try { deliverHeld(); } catch (err) { console.error(`[floor] held room messages: ${err.message}`); }
  };

  /**
   * Each desk's notice that it entered a meeting room, and that it is back
   * on the floor (roomNoticePlan). Run with the sweep, so from the routes a
   * page polls and every route a room's window calls, and by queueChat for
   * one desk (`riding`) as a message for it is queued. Sent as a turn
   * (the lead's own, and any on a host from before `before`), it goes
   * through the chat route's own checks, as a message the board types:
   * a desk that cannot take one now (host offline, held by an editor, its
   * window asking) is not marked told, and is tried again at a later look.
   * A desk with no hosted row any more has nobody to tell: its row goes.
   */
  const noticeRooms = (nowMs, ended, riding = null) => {
    // End meeting is remembered: the "you have left" note is no longer sent
    // at that look, and the message that carries it may come within the
    // grace a reloading window is given.
    if (ended != null) live.roomsEnded.add(ended);
    for (const r of store.allMeetings()) if (r.live) live.roomsEnded.delete(r.id);
    const rooms = store.allMeetings().map((r) => ({
      id: r.id, channel: r.channel, open: r.live, holding: roomHolds(live, r, nowMs, live.roomsEnded.has(r.id) ? r.id : ended),
      present: r.participants.filter((p) => !p.absent).map((p) => p.agent),
      absent: r.participants.filter((p) => p.absent).map((p) => p.agent),
      seats: Object.fromEntries(r.participants.filter((p) => !p.absent).map((p) => [p.agent, p.session_id ?? null])),
    }));
    // Whose each room's desks are, so a room with two operators names both.
    const operatorsIn = (channel, room) => {
      const r = rooms.find((x) => x.id === room && x.channel === channel);
      const ops = (r?.present ?? []).map((a) => store.deskOperator?.(channel, a)).filter(Boolean);
      const named = ops.map((o) => (o.op ? (o.name ?? 'a guest') : (store.ownerName?.() ?? 'the board owner')));
      return new Set(named).size > 1 ? named : [];
    };
    const twins = new Set(store.listTwins().filter((t) => t.for_meeting).map((t) => deskKey(t.channel, t.agent)));
    // On the way back out the room is gone, so the leave note names
    // operators only when this desk is a guest's (a mixed room it left).
    const operatorsOfDesk = (channel, agent) => {
      const o = store.deskOperator?.(channel, agent);
      return o?.op ? [o.name ?? 'a guest', store.ownerName?.() ?? 'the board owner'] : [];
    };
    const sessionOf = (channel, agent) => store.hostedDesk(channel, agent)?.sdk_session_id ?? null;
    const leadOf = new Map(store.allMeetings().map((r) => [r.id, meetingLead(r)]));
    const limited = limitedDesks(store);
    // OR-222. A notice that asks nothing of the agent takes no turn of its
    // own on a host that says `before`: it waits, and rides in front of the
    // next message that reaches the desk (queueChat, which runs this with
    // `riding`: that desk's key and the list its notes go on). Nothing is
    // kept meanwhile: what is owed is this plan, worked out again when the
    // message is queued, and room_told is written then. So a restart loses
    // nothing, and a desk put in a room and taken out with nothing said
    // between is told nothing. Sent as a turn it was answered every time,
    // though each ends "This note needs no reply": 18 of 18 on Haiku and on
    // Sonnet (room-notice-probe, 2026-12-29, 2.1.358), each answer a line on
    // the desk and a turn paid for. Wording was tried first, three closings:
    // Haiku fell to 2 of 18 and Sonnet stayed at 18, only shorter. The
    // notice to the lead itself still takes a turn (it ends in LEAD_WAIT,
    // costmo's sentence, and briefs it before the others write to it), and
    // so does every notice on a host from before `before`.
    const rides = (hostId) => store.hostTakesBefore?.(hostId) === true;
    const seen = new Set();
    for (const n of roomNoticePlan(rooms, store.listRoomTold(), twins, sessionOf)) {
      const k = deskKey(n.channel, n.agent);
      if (riding && k !== riding.key) continue;
      if (n.kind === 'forget') { store.clearRoomTold(n.channel, n.agent); continue; }
      if (n.kind === 'quiet') { store.setRoomTold(n.channel, n.agent, n.room, n.session ?? null); continue; }
      // Where its part in the room began, whenever it is told (roomOwed).
      if (n.kind === 'enter' && !n.again) {
        seen.add(k);
        if (live.roomOwed.get(k)?.room !== n.room) live.roomOwed.set(k, { room: n.room, at: new Date(nowMs).toISOString().slice(0, 19).replace('T', ' ') });
      }
      // Its conversation is still being reopened (a phone's Resume): told once
      // it is on it, not in the one it is leaving.
      // A message sent meanwhile is behind that reopen in its host's line, so it
      // carries the note.
      if (n.kind === 'enter' && !riding && live.resuming.has(`${n.room}|${n.agent}`)) continue;
      const check = hostedOrWhyNot(n.channel, n.agent);
      if (check.code === 'not_hosted') {
        if (n.kind === 'leave') store.clearRoomTold(n.channel, n.agent);
        continue;
      }
      const lead = n.kind === 'enter' ? (leadOf.get(n.room) ?? null) : null;
      if (!riding) {
        // Waits for the desk's next message. Not the lead's own.
        if (check.hosted && rides(check.hosted.host_id) && lead !== n.agent) continue;
        if (check.error || askingWhy(live.pending.get(k)) || signedOutWhy(check.hosted) || limited.has(k)) continue;
      }
      const text = roomNoticeText(n.kind, n.others, n.kind === 'enter' ? operatorsIn(n.channel, n.room) : operatorsOfDesk(n.channel, n.agent), { lead, me: n.agent, name: (a) => store.agentLabel?.(a) ?? a });
      if (riding) riding.out.push(text);
      else {
        // `notice`: the host types it only into an empty box (F2, 0.14.5 review).
        store.enqueueHostWork(check.hosted.host_id, n.channel, n.agent, 'chat', { text, notice: true });
        live.wake(check.hosted.host_id);
      }
      if (n.kind === 'enter') {
        store.setRoomTold(n.channel, n.agent, n.room, n.session ?? null);
        store.setRoomToldLead(n.channel, n.agent, lead ?? '');
        const owed = live.roomOwed.get(k);
        if (owed?.room === n.room && !n.again) store.setRoomToldSince?.(n.channel, n.agent, owed.at);
        live.roomOwed.delete(k);
      } else store.clearRoomTold(n.channel, n.agent);
    }
    // A desk no longer owed an enter (told, or out of the room again).
    if (!riding) for (const k of [...live.roomOwed.keys()]) if (!seen.has(k)) live.roomOwed.delete(k);
    // A lead appointed, changed or let go while desks were in the room
    // (0.17.14): each is told, by the same checks as a room's notice. To the
    // others it rides their next message, as the room's notice does; the new
    // lead's own is a turn.
    const leadRooms = rooms.map((r) => ({ ...r, lead: leadOf.get(r.id) ?? null }));
    for (const n of leadNoticePlan(leadRooms, store.listRoomTold())) {
      const k = deskKey(n.channel, n.agent);
      if (riding && k !== riding.key) continue;
      const check = hostedOrWhyNot(n.channel, n.agent);
      if (!riding) {
        // Nor one that tells it to ask again, its lead having left: an agent
        // waiting for that answer is idle, and may be sent no other message.
        const asksAgain = n.left.length > 0 || (n.gone && n.was !== n.agent);
        if (check.hosted && rides(check.hosted.host_id) && !(n.kind === 'lead' && n.lead === n.agent) && !asksAgain) continue;
        if (check.error || askingWhy(live.pending.get(k)) || signedOutWhy(check.hosted) || limited.has(k)) continue;
      } else if (!check.hosted) continue;
      const text = roomNoticeText(n.kind, [], [], { lead: n.lead, me: n.agent, was: n.was, gone: n.gone, left: n.left, away: n.away, name: (a) => store.agentLabel?.(a) ?? a });
      if (riding) riding.out.push(text);
      else {
        store.enqueueHostWork(check.hosted.host_id, n.channel, n.agent, 'chat', { text, notice: true });
        live.wake(check.hosted.host_id);
      }
      store.setRoomToldLead(n.channel, n.agent, n.lead ?? '');
      store.setRoomToldWaits?.(n.channel, n.agent, n.waits);
    }
  };

  /**
   * Queue a message for a desk, the notes it is owed in front (OR-222;
   * noticeRooms has the why). Every chat goes through here, whoever wrote it:
   * the operator's, a room's, a wake, Autopilot's, a file from another
   * agent, mail passed to or from a lead. `before` is a field of its own, so
   * `text` stays the sender's words for the receipt, the pending send and
   * the title. Not on a command, which is the desk's settings and no
   * message: the note waits for the next one. Only for a host that says it
   * sends them apart; joined into one text, the host's reader files the lot
   * as the person's turn, tag and all.
   */
  const queueChat = (hostId, channel, agent, payload) => {
    let p = payload;
    try {
      if (store.hostTakesBefore?.(hostId) === true && typeof p?.text === 'string' && !commandOf(p.text)) {
        const out = [];
        const was = store.listRoomTold().find((t) => t.channel === channel && t.agent === agent) ?? null;
        noticeRooms(Date.now(), null, { key: deskKey(channel, agent), out });
        if (out.length) p = { ...p, before: out, before_was: was };
      }
    } catch (err) { console.error(`[floor] notes before a message: ${err.message}`); }
    return store.enqueueHostWork(hostId, channel, agent, 'chat', p);
  };
  live.queueChat = queueChat;

  // Mail between a meeting's lead and its members, said into the reader's
  // conversation: what the lead wrote to a member (leadMailText; F1 and F2 of
  // the Lead walk), and what members wrote to the lead (leadInboxText; G1).
  // On the board's own timer, so it reaches the desk with no page open and no
  // nudge from the operator. Once per new message: `live.leadPassed` keeps
  // the newest id said to each desk, in memory, so a restart says a
  // still-unread one once more. A desk asking, signed out or not deliverable
  // is tried at the next look. Only while that agent leads the room.
  // An agent that has led the meeting and is still in it keeps its mail
  // passed both ways after the lead moves on or is turned off (G2): it
  // still answers what was passed to it. Who has led is the board's own
  // record, the meeting's lead_set notes.
  //
  // Only mail written since the reader's own part in this meeting began
  // (0.17.15, QA's Info on 0.17.14: after a restart a lead was told of 8
  // unread messages, every one from an earlier meeting with the same
  // agents). The anchor is room_told.told_at for this room: when the board
  // told the desk it is in it, which a re-tell in the same room keeps and a
  // move or a leave starts again. Not the meeting's started_at, which a
  // Resume keeps from the room's first day, nor a lead_set note, which a
  // member's mail to a desk that came to lead later would fall before. A
  // desk not yet told of this room is passed nothing: its enter notice
  // comes first, at the same look or the next. Unless that notice is
  // waiting for a message to ride (OR-222): this line is one.
  const passLeadMail = () => {
    const name = (a) => store.agentLabel?.(a) ?? a;
    const toldAt = new Map(store.listRoomTold().map((t) => [deskKey(t.channel, t.agent), t]));
    const limited = limitedDesks(store);
    for (const r of store.allMeetings()) {
      if (!r.live) continue;
      const lead = meetingLead(r);
      const present = r.participants.filter((p) => !p.absent).map((p) => p.agent);
      const led = new Set(store.meetingNotes(r.id).filter((n) => n.code === 'lead_set').map((n) => n.agent));
      const leaders = new Set(present.filter((a) => a === lead || led.has(a)));
      if (!leaders.size) continue;
      const roleOf = (a) => (a === lead ? 'leads' : leaders.has(a) ? 'led' : null);
      for (const a of present) {
        const from = leaders.has(a) ? present.filter((x) => x !== a) : [...leaders].filter((x) => x !== a);
        if (!from.length) continue;
        const k = deskKey(r.channel, a);
        const told = toldAt.get(k);
        // Not told of this room yet because its notice waits for a message
        // (OR-222): this mail is one, and carries it (queueChat). Its part
        // in the meeting began when the board first saw it there.
        const owed = live.roomOwed.get(k);
        const since = told && told.meeting_id === r.id ? told.told_at
          : owed?.room === r.id && store.hostTakesBefore?.(store.hostedDesk(r.channel, a)?.host_id) === true ? owed.at : null;
        if (!since) continue;
        // A former lead is told of what is written TO it, and of the present
        // lead's word to the room as any member is. Not of the others'
        // broadcasts: each one was a turn, "sent you, as this meeting's
        // former lead ... answer each on the board", for mail that was not
        // for it (nine in twelve minutes on 2026-12-26, all about the run
        // slot; seen in 0.19.6 too). It still reads them at its next poll.
        const formerLead = leaders.has(a) && a !== lead;
        const u = store.unreadFrom?.(r.channel, a, from, since, formerLead ? from.filter((x) => x === lead) : from);
        if (!u || (live.leadPassed.get(k) ?? 0) >= u.id) continue;
        const check = hostedOrWhyNot(r.channel, a);
        if (check.error || askingWhy(live.pending.get(k)) || signedOutWhy(check.hosted) || limited.has(k)) continue;
        const text = leaders.has(a) && u.from.every((x) => !leaders.has(x))
          ? leadInboxText(u.from, u.id, u.n, name, a !== lead)
          : meetingMailText({ from: u.from, id: u.id, n: u.n, name, roleOf });
        queueChat(check.hosted.host_id, r.channel, a, { text, notice: true });
        live.leadPassed.set(k, u.id);
        live.wake(check.hosted.host_id);
      }
    }
  };

  // One agent, several sessions, told of each other (sessionNoticePlan): on
  // the board's own timer, not a page's poll, so a phone-only operator's
  // sessions are told too. A desk that is asking, signed out or not
  // deliverable is tried again at the next look, as a room's notice is.
  const noticeSessions = () => {
    const desks = store.listHostedDesks().map((d) => ({
      channel: d.channel, agent: d.agent, host_id: d.host_id, cwd: d.cwd, host: d.host_name ?? null,
      running: !!d.window_id && !d.outside_pid, session: d.sdk_session_id ?? null,
    }));
    // A crash-looping desk is nobody's running sibling (sessionNoticePlan).
    // Its newest session's error says so, read only when two desks share a
    // folder: every other look has nobody to tell.
    const shared = new Map();
    for (const d of desks) if (d.cwd && d.host_id) { const g = `${d.host_id}\u0000${folderKey(d.cwd)}`; shared.set(g, (shared.get(g) ?? 0) + 1); }
    if ([...shared.values()].some((n) => n > 1)) {
      const looping = new Set();
      const seen = new Set();
      for (const r of store.floorSessions()) {
        const k = deskKey(r.channel, r.agent);
        if (seen.has(k)) continue;
        seen.add(k);
        if (r.awaiting_kind === 'error' && r.awaiting_code === 'agent_crashloop') looping.add(k);
      }
      for (const d of desks) d.crashloop = looping.has(deskKey(d.channel, d.agent));
    }
    const inRoom = new Set();
    for (const r of store.allMeetings()) if (r.live) for (const p of r.participants) if (!p.absent) inRoom.add(deskKey(r.channel, p.agent));
    const limited = limitedDesks(store);
    for (const n of sessionNoticePlan(desks, store.listSessionTold())) {
      if (n.kind === 'forget') { store.clearSessionTold(n.channel, n.agent); continue; }
      const check = hostedOrWhyNot(n.channel, n.agent);
      if (check.error || askingWhy(live.pending.get(deskKey(n.channel, n.agent))) || signedOutWhy(check.hosted) || limited.has(deskKey(n.channel, n.agent))) continue;
      const me = desks.find((d) => d.channel === n.channel && d.agent === n.agent);
      const others = (n.others ?? []).map((o) => ({ channel: o.channel, agent: o.agent, room: inRoom.has(deskKey(o.channel, o.agent)) }));
      queueChat(check.hosted.host_id, n.channel, n.agent, { text: sessionNoticeText(n.kind, { channel: n.channel, agent: n.agent, cwd: n.cwd, host: me?.host }, others), notice: true });
      live.wake(check.hosted.host_id);
      store.setSessionTold(n.channel, n.agent, n.sig, n.session ?? null);
    }
  };

  /**
   * The owner's name, for attribution (board.relay v4): the app calls this,
   * owner-signed, at each tunnel ready, so a message the owner types at the
   * keyboard to a guest's agent is named before anyone has acted remotely.
   */
  router.get('/api/relay/hello', (req, res) => {
    if (req.relay?.role !== 'owner') return res.status(403).json({ error: 'Only the board owner\'s relayed request says who the owner is.', code: 'relay_role' });
    store.setOwner(req.relay.op, req.relay.name);
    res.json({ ok: true, owner: { op: req.relay.op, name: req.relay.name } });
  });

  /**
   * A guest's access changed (board.relay v6; desktop-dev's M2 walk, finding
   * a): the service revoked a card or the owner unshared a building, and the
   * guest's side ends at once while its host's own goodbye is refused, so
   * without this the owner's floor showed the guest's desks live until the
   * liveness timeout (about 90 s). Owner-signed only, from the app's hop,
   * which hears it from the service. `buildings`: what the guest's cards
   * still open here ([] for none). Its desks on any other floor leave the
   * floor, and with none left its hosts go offline.
   */
  // A guest's open event streams, by op (0.17.5, QA's reader F1). A stream
  // is scoped once, when it is opened with the card's buildings then; a
  // card that shrinks later (/api/relay/access) must end the ones on floors
  // it no longer opens, or they keep carrying that floor's turns and
  // prompts. Ended, not filtered: the page's EventSource opens again by
  // itself (`retry`), signed with the card as it is now, so a building
  // added back works with nothing more.
  const guestStreams = new Set();
  router.post('/api/relay/access', (req, res) => {
    if (req.relay?.role !== 'owner') return res.status(403).json({ error: 'Only the board owner\'s relayed request changes a guest\'s access.', code: 'relay_role' });
    const op = str(req.body?.op);
    const still = Array.isArray(req.body?.buildings) ? req.body.buildings.filter((b) => typeof b === 'string') : null;
    if (!op || !still) return res.status(400).json({ error: 'op and buildings are required' });
    const hosts = store.listHosts().filter((h) => h.operator === op).map((h) => h.host_id);
    const keep = { op, buildings: still };
    const dropped = [];
    // Its hosts' desks, and every desk the board knows as its own though no
    // host of it runs the desk now (desk_operators): a window that died
    // without a goodbye left such a desk reading live, waiting on a prompt
    // (desktop-dev's revoke re-walk).
    const seen = new Set();
    const theirs = [...store.listHostedDesks().filter((x) => hosts.includes(x.host_id)), ...store.desksOfOperator(op)]
      .filter((d) => { const k = deskKey(d.channel, d.agent); if (seen.has(k)) return false; seen.add(k); return true; })
      .filter((d) => { const o = store.deskOperator(d.channel, d.agent); return !o || o.op === op; });
    // `paused` (board.relay v7; desktop-dev's M3 walk, note a): the owner's
    // subscription lapsed, and the service promises a renewal restores
    // everything. So a paused guest's desks are not taken off the floor: they
    // go offline where they stand (their connection closed, their sessions
    // ended, their host unheard from), keep their seat, their host row and
    // their name, and come back live when the guest's host registers again
    // after the renewal. A revoke or an unshare (no `paused`) is final, and
    // removes them as before.
    const paused = req.body?.paused === true;
    for (const d of theirs) {
      if (guestReach(store, keep, [d.channel]).has(d.channel)) continue;
      const k = deskKey(d.channel, d.agent);
      live.pending.delete(k);
      live.partial.delete(k);
      if (paused) {
        closeSessionsFor?.({ channel: d.channel, agent: d.agent });
        store.endDeskSessions(d.channel, d.agent);
        live.publish(k, { type: 'state', state: 'offline' });
        dropped.push({ channel: d.channel, agent: d.agent });
        continue;
      }
      store.unseat(d.channel, d.agent);
      // And off the floor, as a move retires the row it leaves: its board
      // connection is closed and its agent row retired, so nothing still
      // reads it as present (desktop-dev's revoke re-walk: live for 2½ min
      // after the desk left, on its MCP presence). Its card coming back
      // brings it back: an MCP connect un-retires it, as for any agent.
      closeSessionsFor?.({ channel: d.channel, agent: d.agent });
      store.retireAgent(d.channel, d.agent);
      // A desk known only by its window's hooks has no agent row to retire;
      // its sessions ending is what stops it reading live (a prompt it was
      // waiting on would keep it live for ever). Behind the retire, so a
      // mutant dropping this line survives test:service by design.
      store.endDeskSessions(d.channel, d.agent);
      // The name is free again: the desk has left the floor, and a desk
      // name kept by an operator who can no longer come in blocked anyone
      // else from taking it (desktop-dev's M3 walk, finding b).
      store.clearDeskOperator?.(d.channel, d.agent);
      live.publish(k, { type: 'state', state: 'offline' });
      dropped.push({ channel: d.channel, agent: d.agent });
    }
    if (!still.length) for (const h of hosts) { store.setHostState(h, 'offline'); store.retireHost(h); }
    // A meeting this guest's app held as it quit (held_op) waits for that
    // app to come back and reopen it, and to everyone else it is boxed
    // until a click (`held_other`). A guest that can no longer reach its
    // floor never comes back to it, so the hold is let go here as a window's
    // touch lets it go: the meeting is live a moment and then lapses as any
    // windowless one does (0.19.8, G4). A pause keeps it, as it keeps the
    // desks: a renewal brings the guest's app back to it.
    if (!paused) {
      for (const m of store.heldMeetings()) {
        if (m.held_op === op && !guestReach(store, keep, [m.channel]).has(m.channel)) store.touchMeeting(m.id);
      }
    }
    // Nobody connected any more, for the header's people (guestPresence):
    // revoked, unshared, disconnected or paused, the guest is gone now, not
    // "reconnecting" for five minutes. Heard from again (a reconnect, a new
    // card), it is counted again.
    const cutAt = Date.now();
    if (still.length) guestsCut.delete(op); else { guestsSeen.delete(op); guestsCut.set(op, cutAt); }
    addons.guestCut(op, still);
    let streamsEnded = 0;
    for (const st of [...guestStreams]) {
      if (st.op !== op || st.channels.every((c) => guestReach(store, keep, [c]).has(c))) continue;
      st.end(); streamsEnded++;
    }
    const detail = paused
      ? `a guest's access is paused (the owner's subscription lapsed); ${dropped.length} desk(s) offline until it is renewed`
      : still.length ? `a guest's access now opens ${still.length} building(s); ${dropped.length} desk(s) left the floor` : `a guest's access ended; ${dropped.length} desk(s) left the floor`;
    store.logAdmin('(server)', 'relay.access', { target: op, detail });
    res.json({ ok: true, op, ...(paused ? { paused: dropped } : { dropped }), hosts_offline: still.length ? [] : hosts, streams_ended: streamsEnded, ...(still.length ? {} : { cut_at: cutAt }) });
  });

  // `?since=`: only what changed, for a reader that says what it holds
  // (src/changes.js). Without it, the answer every phone and script from
  // before 0.19.2 reads, unchanged.
  const changes = makeChanges({ lists: { desks: 'agent' } });
  router.get('/api/floor', (req, res) => {
    const floor = floorFor(req);
    res.json(CHANGES_ON && typeof req.query.since === 'string' ? changes.answer(viewKey(req), req.query.since, floor) : floor);
  });
  // The floor as this viewer reads it: the route above, and what "nudge
  // all" resolves against (/api/floor/nudge), so the two cannot disagree
  // about who needs one.
  function floorFor(req) {
    sweep();
    // `owner`: the owner's name as the board last verified it (relay hello),
    // so the page names whose a desk is rather than "the board owner".
    const out = { ...buildFloor(store, live, sessions, askerOf(req)), viewer: viewerOf(req), owner: store.ownerName?.() ?? null, mobile_api: MOBILE_API, capabilities: MOBILE_CAPABILITIES, models: MODEL_CHOICES, efforts: EFFORT_LEVELS, starting: live.starting() };
    // Every rename's old id and new (0.18.4), so a page whose address names
    // an old floor or agent (a floor tab, a popout, a phone's remembered
    // place) follows it to the new one. The board resolves old ids itself;
    // this is for what a page shows and keeps.
    // (A guest's is cut to its own floors below, with the rest of its payload.)
    out.renamed = (store.listAliases?.() ?? [])
      .map((a) => ({ kind: a.kind, channel: a.kind === 'agent' ? a.channel : null, from: a.old, to: a.new, at: iso(a.at) }));
    // Whose each desk is, for this viewer (board.relay v6; desktop-dev's
    // walk: Pat's floor said "1 need you", with the red mark, for a question
    // only Chris can answer). `mine` is false on another operator's desk; its
    // questions are not this viewer's to answer, so they are not counted as
    // needing them, and the page draws such a desk as busy, not asking.
    const me = requesterOp(req);
    const mineOf = (channel, agent) => { const o = store.deskOperator?.(channel, agent); return !o || (o.op ?? null) === me; };
    // And whether each standing prompt is this viewer's to answer (0.17.5):
    // a question is anyone's, a permission its own operator's. One it cannot
    // answer says who can and on which computer (`answer_by`), and is not
    // counted as needing this viewer. `you`: the same person on another
    // computer (costmo is the owner on his Mac and a guest on the PC).
    const viewerName = req?.relay?.name ?? store.ownerName?.() ?? null;
    const answerable = new Set();
    for (const c of out.channels) {
      for (const d of c.desks) {
        d.mine = mineOf(c.channel, d.agent);
        if (!d.permission) continue;
        // An add-on's tool, named for the page beside the unchanged `tool`
        // (board.addons). The owner's to read. A guest gets no field of an
        // add-on; `tool` itself it is shown as for any tool, so the add-on's
        // id can be read in it.
        const addon = guestOf(req) ? null : addons.ofTool(d.permission.tool);
        if (addon) d.permission.addon = addon;
        const o = store.deskOperator?.(c.channel, d.agent);
        d.permission.answerable = promptAnswerable(d.permission, o, me);
        if (d.permission.answerable) { answerable.add(deskKey(c.channel, d.agent)); d.permission.answer_by = null; continue; }
        const name = o?.name ?? store.ownerName?.() ?? null;
        // A name always (0.17.6, QA's 0.17.5 owed item): a board the relay
        // never said hello to has no owner's name, and the page then said
        // "its operator". `you` compares real names only.
        d.permission.answer_by = { name: name ?? (o?.op ? 'a guest' : 'the board owner'), host: d.hosted?.host ?? null, you: !!name && name === viewerName };
      }
      c.awaiting = c.desks.filter((d) => (d.mine || answerable.has(deskKey(c.channel, d.agent))) && d.live && (d.session?.awaiting_kind || d.permission?.startup)).length;
    }
    // The queue is this viewer's: its own desks' prompts and errors, and a
    // question on anyone's desk.
    out.queue = out.queue.filter((q) => mineOf(q.channel, q.agent) || (q.kind !== 'error' && answerable.has(deskKey(q.channel, q.agent))));
    out.totals = { ...out.totals, awaiting: out.queue.length };
    // A held meeting is held for the side whose app held it (QA, PR #70 Low
    // 1). The page reopens a `held` meeting by itself (heldPlan), and that
    // open clears the hold, so the owner's held room opened on a guest's
    // screen unasked, and the owner's app came back to a room it no longer
    // held. For the other side it is `held_other`: boxed, with words that
    // say no window shows it, and opened by a click (costmo's ruling,
    // 2026-11-29: "never unasked").
    const heldMine = (m) => (m.held_op ?? null) === me;
    out.meetings_held = out.meetings_held.filter(heldMine).map(({ held_op, ...m }) => m);
    // A standing meeting with no window showing it reads the same way, to
    // every side (costmo, 2026-11-30, "(b)"): the page opens a `held`
    // meeting's room by itself in the desktop app, and a meeting made on a
    // phone is never put on the computer's screen unasked. `held_other` is
    // the page's existing word for "boxed, no window, opens on a click".
    out.meetings = out.meetings.map(({ held_op, ...m }) => (m.held && (m.standing || !heldMine({ held_op }))
      ? { ...m, held: false, held_other: true } : m));
    // `shown`: a room window is open on it, on some computer. For a phone,
    // which should not have to read the two flags above to say so.
    for (const m of out.meetings) m.shown = !(m.held || m.held_other);
    // Asking is the viewer's to answer only on its own desks, as `queue` is.
    for (const m of out.meetings) m.asking = m.asking.filter((a) => mineOf(m.channel, a) || answerable.has(deskKey(m.channel, a)));
    // What the protocol probe said about a host's Claude Code is for the
    // operator whose computer it is (costmo, 2026-12-02, 0.17.3: the banner
    // "showed up on the other user's computer when I connected" during a
    // demo). Nothing another operator can do about it, so it is not theirs
    // to read: `canary` is null on any host that is not this viewer's.
    const hostOp = new Map(store.listHosts().map((h) => [h.host_id, h.operator ?? null]));
    out.hosts = out.hosts.map((h) => ((hostOp.get(h.host_id) ?? null) === me ? h : { ...h, canary: null }));
    const guest = guestOf(req);
    // Who is connected from another computer: the owner's to read, never a
    // guest's (the header's people panel; guestPresence).
    if (!guest) out.guests = guestPresence(guestsSeen, store.listHosts(), Date.now(), guestsCut);
    // The add-ons that are on and have a window, for the header (board.addons).
    // The owner's only, and no field at all with none, so a board nobody has
    // added one to answers exactly as it did.
    if (!guest) { const shown = addons.floorList(); if (shown.length) out.addons = shown; }
    if (guest) {
      // A guest sees its card's buildings and nothing else (board.relay v4).
      const keep = guestFloors(store, guest, out.channels.map((c) => c.channel));
      out.channels = out.channels.filter((c) => keep.has(c.channel));
      out.queue = out.queue.filter((q) => keep.has(q.channel));
      out.meetings_held = out.meetings_held.filter((m) => keep.has(m.channel));
      out.meetings = out.meetings.filter((m) => keep.has(m.channel));
      // Its own floors' renames: an alias names a floor, or an agent on one.
      // Cut here and not where it is made: made against `channels` before they
      // were cut, it gave a guest every rename on the board (QA, 0.19.2; since
      // 0.18.4).
      out.renamed = out.renamed.filter((a) => keep.has(a.kind === 'agent' ? a.channel : a.to));
      out.buildings = out.buildings.filter((b) => guest.buildings.includes(b.id));
      const t = out.channels.filter((c) => !c.archived);
      out.totals = { channels: t.length, desks: t.reduce((n, c) => n + c.desks.length, 0), live: t.reduce((n, c) => n + c.live, 0), awaiting: out.queue.length, hosted: t.reduce((n, c) => n + c.desks.filter((d) => d.hosted?.live).length, 0), archived: out.channels.length - t.length };
    }
    const marked = markAutopilot(markNeeds(markNudges(out, live.nudged, Date.now(), live.nudgedAuto), oldestWaiting(store, out)));
    // The board's away setting, read by a phone (board.autopilot); set in Settings.
    marked.autopilot.away_hours = awayHours();
    return marked;
  }

  /**
   * A nudge from a phone (board.mobile, "nudges"; costmo, 2026-12-01: no
   * place on the phone to see that an agent needs a nudge, nudge it, or
   * nudge all that need one on a floor or in a room). One route, three
   * bodies, and the board decides who is due at that instant from the
   * payload this viewer reads (`floorFor`), so the icon's count and the
   * click cannot disagree:
   *   {channel, agent}  the bell: that agent, waiting or not
   *   {channel}         every agent on that floor that is due
   *   {id}              every agent in that meeting that is due, sent as a
   *                     room message so the meeting's record has it
   * Each is the chat route's own body (`chatTo`) with the bell's word, so a
   * nudge is refused desk by desk for exactly a message's reasons, plus the
   * nudge verdict's (a desk that is asking takes no nudge). Agents with a
   * process first, as the page's nudgePlan orders them: one with none holds
   * its host's line while it starts. `none: true` when nobody was due: said,
   * not an error, because a poll a moment old can show an icon for mail an
   * agent has just read.
   */
  /** deskKey -> when a person's bell last rang there, through this route (a guest's repeat waits out NUDGE_QUIET_MS). */
  const bellAt = new Map();
  /** A guest's bell inside the quiet time of the last one there, by any door: the nudge route, or the word typed into chat (QA's 0.17.4 carry-over). */
  const bellQuiet = (req, channel, agent) => {
    if (!guestOf(req)) return false;
    const at = bellAt.get(deskKey(channel, agent));
    return at != null && Date.now() - at < NUDGE_QUIET_MS;
  };
  /** A bell rang (chatTo, the word from any door): the quiet time starts. */
  const bellRang = (channel, agent) => {
    const now = Date.now();
    for (const [k, at] of bellAt) if (now - at >= NUDGE_QUIET_MS) bellAt.delete(k);
    bellAt.set(deskKey(channel, agent), now);
  };
  router.post('/api/floor/nudge', auth.adminGuard, (req, res) => {
    const f = floorFor(req);
    const deskOn = (channel, agent) => f.channels.find((c) => c.channel === channel)?.desks.find((d) => d.agent === agent) ?? null;
    const running = (channel) => (a) => (deskOn(channel, a)?.hosted?.window_open ? 0 : 1);
    // A guest's bell keeps the quiet time a person's bell sets (0.17.4,
    // QA's C3): a guest's door is another computer, and 30 presses from
    // there were 30 "From <name>: nudge" turns queued on the owner's agent.
    // The owner's own bell rings when pressed, as on the desktop.
    // Its own record of the last bell (bellAt), because the payload's
    // memory (live.nudged) forgets a bell as soon as the agent has nothing
    // waiting, and the flood was of an agent with nothing waiting too.
    const quiet = (channel, agent) => bellQuiet(req, channel, agent);
    const one = (channel, agent) => {
      const v = deskOn(channel, agent)?.nudge;
      if (v && !v.ok) return { agent, ok: false, code: v.code ?? null, error: v.reason ?? 'not sent' };
      const r = chatTo(req, channel, agent, NUDGE_WORD);
      // `started`: it had no Claude Code running, and the nudge starts it
      // on its conversation (the verdict's `opens`), so a caller can say
      // "2 were asleep and are starting".
      return r.status === 200 ? { agent, ok: true, started: !!v?.opens } : { agent, ok: false, code: r.body?.code ?? null, error: r.body?.error ?? 'not sent' };
    };
    if (req.body?.id != null) {
      const room = roomOr404(req, res);
      if (!room) return;
      if (room.ended_at) return res.status(409).json({ error: 'This meeting has ended.', code: 'meeting_ended' });
      // Who a press sends to (`nudge_all`): the due, and those on Autopilot (0.17.3).
      const due = f.meetings.find((m) => m.id === room.id)?.nudge_all ?? [];
      if (!due.length) return res.json({ ok: true, none: true, nudged: [], results: [] });
      const order = [...due].sort((a, b) => running(room.channel)(a) - running(room.channel)(b));
      const results = order.map((a) => one(room.channel, a));
      const sid = store.addMeetingSend(room.id, NUDGE_WORD, order, results, req.relay?.name ?? null);
      return res.json({ ok: results.some((r) => r.ok), nudged: results.filter((r) => r.ok).map((r) => r.agent), results, send: sid });
    }
    // {keys}: the Needs you rows named (board.mobile, "needs"), for a group
    // that is neither a floor nor a meeting: the phone's Types view has one
    // "pending messages" group across every team. Resolved against this
    // viewer's own needs[], so a key that is no longer a nudge row there
    // (read meanwhile, another operator's, a prompt's) sends nothing. Each
    // is the bell: a row named is nudged whether or not its quiet time ran.
    if (Array.isArray(req.body?.keys)) {
      const rows = needsNamed(f, req.body.keys).filter((n) => n.type === 'nudge' && !quiet(n.channel, n.agent));
      if (!rows.length) return res.json({ ok: true, none: true, nudged: [], results: [] });
      const results = rows.sort((a, b) => running(a.channel)(a.agent) - running(b.channel)(b.agent)).map((n) => ({ channel: n.channel, key: n.key, ...one(n.channel, n.agent) }));
      return res.json({ ok: results.some((r) => r.ok), nudged: results.filter((r) => r.ok).map((r) => r.agent), results });
    }
    const channel = str(req.body?.channel);
    const agent = str(req.body?.agent);
    if (!channel) return res.status(400).json({ error: 'channel (with or without agent) a meeting id, or keys is required' });
    if (agent) {
      // Any agent on a floor this viewer can see, its own or another
      // operator's (costmo, 2026-12-02; markNudges): the bell's word.
      if (!deskOn(channel, agent)) return res.status(409).json(hostedOrWhyNot(channel, agent).error ? hostedOrWhyNot(channel, agent) : { error: `${agent} is not on ${channel}.`, code: 'not_hosted' });
      if (quiet(channel, agent)) return res.json({ ok: true, none: true, nudged: [], results: [] });
      const r = one(channel, agent);
      return res.status(r.ok ? 200 : 409).json(r.ok ? { ok: true, nudged: [agent], results: [r] } : { error: r.error, code: r.code, results: [r] });
    }
    const floor = f.channels.find((c) => c.channel === channel);
    if (!floor) return res.status(404).json({ error: `There is no floor named ${channel}.`, code: 'no_floor' });
    // Agents in a meeting are their meeting's to nudge (markNudges); one on
    // Autopilot is still a press's (`in_all`, 0.17.3).
    const due = floor.desks.filter((d) => d.nudge?.in_all && d.meeting == null).map((d) => d.agent);
    if (!due.length) return res.json({ ok: true, none: true, nudged: [], results: [] });
    const results = [...due].sort((a, b) => running(channel)(a) - running(channel)(b)).map((a) => one(channel, a));
    res.json({ ok: results.some((r) => r.ok), nudged: results.filter((r) => r.ok).map((r) => r.agent), results });
  });

  /**
   * Auto-nudge on, off, resumed, or its interval (board.autopilot). One
   * route, three scopes, each resolved against the floor this viewer reads,
   * so a guest reaches its own buildings' floors and nobody switches
   * another operator's agent (who may switch is who may ring the bell):
   *   {channel, agent, …}       one agent
   *   {channel, agents?: […]}   a team: this viewer's agents on it, or those named
   *   {id, agents?: […]}        a meeting: its present agents, or those named
   * with `on` (true also resumes a paused one), and/or `period` (seconds,
   * one of AUTOPILOT_PERIODS; alone it changes the interval and nothing
   * else). `paused_only` with on: true is "Resume n paused": agents that
   * are off stay off. An agent no host runs is `not_hosted`: there is
   * nothing for the board to nudge.
   */
  const actorOf = (req) => (req.relay?.name ? `${req.relay.name} (remote)` : 'operator');
  /**
   * The away setting (0.17.5, costmo: "a Setting for this … global
   * application … the default should be to not pause"). {away_hours: 0..48},
   * 0 is Never. Under /api/admin, so a guest never reaches it; a phone, the
   * relayed owner, may. Turning it to Never resumes every agent paused away
   * at the next look (askAutopilot).
   */
  router.post('/api/admin/autopilot', auth.adminGuard, (req, res) => {
    const raw = req.body?.away_hours;
    // A JSON number, never a string or anything Number() would turn into one.
    const n = typeof raw === 'number' ? raw : NaN;
    if (!Number.isInteger(n) || n < 0 || n > AUTOPILOT_AWAY_MAX_H) {
      return res.status(400).json({ error: `away_hours is a whole number of hours from 0 (never) to ${AUTOPILOT_AWAY_MAX_H}.`, code: 'bad_away_hours' });
    }
    const was = awayHours();
    if (n !== was) {
      store.setSetting('autopilot.away_hours', n);
      store.logAdmin(SERVER_CHANNEL, 'autopilot.away', { actor: actorOf(req), detail: n ? `pause when nobody is here for ${n} hour${n === 1 ? '' : 's'}` : 'never pause when nobody is here' });
    }
    res.json({ ok: true, away_hours: n, changed: n !== was });
  });

  router.post('/api/floor/autopilot', auth.adminGuard, (req, res) => {
    const b = req.body ?? {};
    const on = b.on === true ? true : b.on === false ? false : null;
    const period = b.period == null ? null : Number(b.period);
    if (on == null && period == null) return res.status(400).json({ error: 'on (true or false) or period is required', code: 'bad_request' });
    if (period != null && !AUTOPILOT_PERIODS.includes(period)) return res.status(400).json({ error: `period is one of ${AUTOPILOT_PERIODS.join(', ')} seconds.`, code: 'bad_period', periods: AUTOPILOT_PERIODS });
    const f = floorFor(req);
    let channel;
    let names;
    let single = false;
    if (b.id != null) {
      const room = roomOr404(req, res);
      if (!room) return;
      if (room.ended_at) return res.status(409).json({ error: 'This meeting has ended.', code: 'meeting_ended' });
      channel = room.channel;
      names = f.meetings.find((m) => m.id === room.id)?.agents ?? [];
    } else {
      channel = str(b.channel);
      if (!channel) return res.status(400).json({ error: 'channel (with or without agent or agents) or a meeting id is required', code: 'bad_request' });
    }
    const floor = f.channels.find((c) => c.channel === channel);
    if (!floor) return res.status(404).json({ error: `There is no floor named ${channel}.`, code: 'no_floor' });
    const all = b.id != null ? names : floor.desks.map((d) => d.agent);
    const one = b.id == null ? str(b.agent) : null;
    const picked = Array.isArray(b.agents) ? [...new Set(b.agents.map((a) => str(a)).filter(Boolean))].slice(0, 500) : null;
    // Everyone is this viewer's drawn, hosted agents: a hidden desk is left
    // out, since the board turns a hidden desk's Autopilot off at its next
    // look, and switching it on wrote an on and an off to the activity feed
    // at every press (QA, #75 F5).
    if (one) { names = [one]; single = true; } else if (picked) names = picked; else names = all.filter((a) => { const d = floor.desks.find((x) => x.agent === a); return d && d.mine !== false && d.hosted && !d.hidden; });
    const actor = actorOf(req);
    const results = names.map((agent) => {
      const d = floor.desks.find((x) => x.agent === agent);
      if (!d || !all.includes(agent)) return { agent, ok: false, code: b.id != null ? 'not_in_meeting' : 'not_on_floor', error: b.id != null ? `${agent} is not in this meeting.` : `${agent} is not on ${channel}.` };
      if (d.mine === false) return { agent, ok: false, code: 'desk_not_yours', error: `${agent} on ${channel} is another operator's desk.` };
      if (!d.hosted) return { agent, ok: false, code: 'not_hosted', error: `No host on this board runs ${agent}, so there is nothing to nudge.` };
      const was = d.autopilot;
      if (on === true && b.paused_only === true && !was.paused) return { agent, ok: true, on: was.on, paused: null, period: was.period, changed: false };
      const changes = (on != null && (on !== was.on || (on && !!was.paused))) || (period != null && period !== was.period);
      if (changes) {
        store.setAutopilot(channel, agent, { on, period, by: actor });
        if (on === true) store.logAdmin(channel, was.paused ? 'autopilot.resume' : 'autopilot.on', { actor, target: agent, detail: was.paused ? 'resumed' : `on, at most every ${(period ?? was.period) / 60} min` });
        else if (on === false) store.logAdmin(channel, 'autopilot.off', { actor, target: agent, detail: 'turned off' });
        else store.logAdmin(channel, 'autopilot.period', { actor, target: agent, detail: `at most every ${period / 60} min` });
      }
      const now = autopilotOf(store.autopilotOf(channel, agent));
      return { agent, ok: true, on: now.on, paused: now.paused, period: now.period, changed: !!changes };
    });
    if (!guestOf(req)) noteOperator(channel);
    const body = { ok: results.some((r) => r.ok), ...(on != null ? { on } : {}), changed: results.filter((r) => r.changed).map((r) => r.agent), results };
    if (single && !results[0].ok) return res.status(results[0].code === 'desk_not_yours' ? 403 : 409).json({ error: results[0].error, code: results[0].code, results });
    res.json(body);
  });

  /*
   * Several desks at once (0.17.15; costmo, 2026-12-08: "Additional features
   * available through bulk selection: New session, Set model and effort",
   * from the floor's Select desks and the phone's team and meeting menus).
   * Each is the one-desk control, desk by desk, with the one-desk refusals,
   * and answers what became of each desk (`results`), the way the Autopilot
   * route does: a phone has one request to make and a line to draw.
   *
   * Who: {channel, agents} names desks on a floor, {id} a meeting's present
   * agents (or {id, agents} some of them). Every one is checked on its own:
   * another operator's desk is `desk_not_yours` (OWN_ROUTES reads a single
   * `agent`, and these take a list, so the scope's check is made here).
   */
  const BULK_MAX = 200;
  const bulkDesks = (req, res) => {
    const b = req.body ?? {};
    const f = floorFor(req);
    let channel;
    let inRoom = null;
    if (b.id != null) {
      const room = roomOr404(req, res);
      if (!room) return null;
      if (room.ended_at) { res.status(409).json({ error: 'This meeting has ended.', code: 'meeting_ended' }); return null; }
      channel = room.channel;
      inRoom = f.meetings.find((m) => m.id === room.id)?.agents ?? [];
    } else {
      channel = str(b.channel);
      if (!channel) { res.status(400).json({ error: 'channel and agents, or a meeting id, are required', code: 'bad_request' }); return null; }
    }
    const floor = f.channels.find((c) => c.channel === channel);
    if (!floor) { res.status(404).json({ error: `There is no floor named ${channel}.`, code: 'no_floor' }); return null; }
    const picked = Array.isArray(b.agents) ? [...new Set(b.agents.map((a) => str(a)).filter(Boolean))] : null;
    if (picked && picked.length > BULK_MAX) { res.status(400).json({ error: `agents is at most ${BULK_MAX} desks`, code: 'bad_agents' }); return null; }
    if (!picked && !inRoom) { res.status(400).json({ error: 'agents must be a list of the desks to act on', code: 'bad_agents' }); return null; }
    if (picked && !picked.length) { res.status(400).json({ error: 'agents must name at least one desk', code: 'bad_agents' }); return null; }
    const names = picked ?? inRoom;
    const desks = names.map((agent) => {
      const d = floor.desks.find((x) => x.agent === agent);
      if (!d || (inRoom && !inRoom.includes(agent))) {
        return { agent, refused: inRoom ? { code: 'not_in_meeting', error: `${agent} is not in this meeting.` } : { code: 'not_on_floor', error: `${agent} is not on ${channel}.` } };
      }
      if (d.mine === false) return { agent, refused: { code: 'desk_not_yours', error: `${d.persona ?? agent} is another operator's agent. Only its own operator starts its sessions or changes its model.` } };
      return { agent, desk: d };
    });
    return { channel, desks };
  };
  const bulkAnswer = (res, results) => res.json({ ok: results.some((r) => r.ok), results });

  /**
   * A new conversation on each desk: /reopen with `session_id: null`, desk
   * by desk. A desk whose turn is running is skipped and said, never cut off
   * (costmo, by dialog: "Skip it, say why"), as are one held by an editor and
   * one whose host is away: switchable(), the single desk's rule. Nothing
   * asks first (his second answer): the control carries the count. The
   * conversations left stay in their folders, in Sessions and History.
   */
  /**
   * What a new session would cut off that `switchable` does not see (QA's
   * #86 Medium 2; costmo's "never cut off" and "nothing may be lost"). A
   * background job the turn left running (`desk.waiting`, which the host
   * forgets when its process ends), and a question or permission standing,
   * a background subagent's included, which a stopped process says `gone`
   * with nobody's answer. Both are skipped and said, as working is: neither
   * is a failure. site-designer's words (board 9530). Only while the desk's
   * Claude Code runs: a job dies with the process, and so does its wait.
   */
  // A named resume (Sessions ▸ a conversation) ends the process the same
  // way, so it is held to the same rule (QA's patch E, b), in its own words
  // (site-designer, 9589).
  const startNewBusy = (channel, agent, h, persona = agent, { resume = false } = {}) => {
    const k = deskKey(channel, agent);
    if (live.pending.get(k)) return { code: 'asking', error: `${persona} is waiting for you. Answer its question, then ${resume ? 'resume this conversation' : 'start its new session'}.` };
    if (h && (h.window_open || h.window_id) && live.waiting?.get(k)) return { code: 'waiting', error: `${persona} has a job running. ${resume ? 'Resume this conversation' : 'Start its new session'} when the job is done.` };
    return null;
  };
  // Which of the two refusals a desk gets. A standing prompt outranks
  // working, because a prompt is a tool call mid-turn and the operator can
  // answer it. A job report does not (0.18.5): the host forgets it only when
  // the process ends, so on a desk whose turn runs it can be a report left
  // from an earlier turn, and "has a job running" was said where "is
  // working" was the truth.
  const outranks = (busy, check) => !check.error || (check.code === 'working' && busy.code === 'asking');

  router.post('/api/floor/desks/new', auth.adminGuard, (req, res) => {
    const who = bulkDesks(req, res);
    if (!who) return;
    const last = store.lastTurns().filter((t) => t.channel === who.channel);
    const results = who.desks.map(({ agent, desk, refused }) => {
      if (refused) return { agent, ok: false, ...refused };
      const h = store.hostedDesk(who.channel, agent);
      const check = switchable(h, last.find((t) => t.agent === agent) ?? null, Date.now(), { editorOk: false });
      // A standing question or permission is a tool call mid-turn, so it
      // reads as working too; it is said as what it is, what the operator
      // can act on (desktop-dev's real Claude Code, 9578).
      const busy = startNewBusy(who.channel, agent, h, desk.persona ?? agent);
      if (busy && outranks(busy, check)) return { agent, ok: false, ...busy };
      if (check.error) {
        const persona = desk.persona ?? agent;
        // The single desk's words name the agent by id and speak of a window;
        // a line naming several reads better with the name and the reason.
        const why = check.code === 'working' ? `${persona} is working. Its turn is not cut off: start its new session when it finishes.` : check.error;
        return { agent, ok: false, code: check.code, error: why };
      }
      store.logAdmin(who.channel, 'desk.new', { actor: actorOf(req), target: agent, detail: 'a new conversation (several desks)' });
      store.clearDeskLimit(who.channel, agent);
      store.enqueueHostWork(h.host_id, who.channel, agent, 'reopen', { session_id: null, known: false, queued_at: new Date().toISOString() });
      live.wake(h.host_id);
      return { agent, ok: true };
    });
    if (!guestOf(req)) noteOperator(who.channel);
    bulkAnswer(res, results);
  });

  /**
   * A model, an effort level, or both, on each desk: `/model` then `/effort`
   * through chatTo, which is what the desk's own selects send, so each is
   * also saved as the default for new sessions (costmo, 2026-11-22) and a
   * desk with no Claude Code running is started to take it. Effort is kept
   * per model, so the model goes first. A desk refused its model is not sent
   * the effort: it would land on the model it was leaving.
   */
  router.post('/api/floor/desks/model', auth.adminGuard, (req, res) => {
    const model = str(req.body?.model);
    const effort = str(req.body?.effort)?.toLowerCase() ?? null;
    if (!model && !effort) return res.status(400).json({ error: 'model or effort is required', code: 'bad_request' });
    if (model && (model.length > 100 || /\s/.test(model))) return res.status(400).json({ error: 'That is not a model name.', code: 'bad_model' });
    const badEffort = effort ? commandRefusal(commandOf(`/effort ${effort}`)) : null;
    if (badEffort) return res.status(400).json(badEffort);
    const who = bulkDesks(req, res);
    if (!who) return;
    const results = who.desks.map(({ agent, refused }) => {
      if (refused) return { agent, ok: false, ...refused };
      const out = { agent, ok: true };
      for (const [name, value] of [['model', model], ['effort', effort]]) {
        if (!value) continue;
        const text = `/${name} ${value}`;
        const r = chatTo(req, who.channel, agent, text, [], commandOf(text));
        if (r.status !== 200) return { agent, ok: false, code: r.body.code ?? null, error: r.body.error, ...(out.model ? { model: out.model } : {}) };
        out[name] = value;
        if (r.body.held) out.held = r.body.held;
      }
      return out;
    });
    bulkAnswer(res, results);
  });

  /**
   * What needs whom, for the service's push (contract board.push; 0.17.8).
   * The service holds this as the owner through the tunnel, one request a
   * board, and decides per person whether and when to push. A long poll:
   * answered at once when the state's `rev` is not `since`, else when it
   * changes, or at `wait` seconds (at most 25). The state is read again every
   * PUSH_LOOK_MS rather than hooked into each thing that changes it,
   * because an Autopilot item appears by the clock alone. Never a guest's:
   * it names every operator's agents.
   */
  const PUSH_LOOK_MS = Number(process.env.ORCH_PUSH_LOOK_MS) || 1500;
  // Each app's last word, by the id it sends (`app`; '' for one that sends
  // none). One word for them all let an idle app say the operator was away
  // over the app they were using (0.19.9, N3).
  const presences = new Map();
  const presentNow = (now = Date.now()) => {
    const words = [...presences.values()];
    if (!words.length) return null;
    const here = words.filter((w) => w.active && now - w.at < PRESENT_STALE_MS);
    return { active: here.length > 0, at: Math.max(...(here.length ? here : words).map((w) => w.at)) };
  };
  const pushNow = () => {
    const out = buildFloor(store, live, sessions);
    markNudges(out, live.nudged, Date.now(), live.nudgedAuto);
    markNeeds(out, oldestWaiting(store, out));
    const auto = new Set();
    for (const c of out.channels) for (const d of c.desks) if (d.autopilot?.on) auto.add(deskKey(c.channel, d.agent));
    const titles = store.floorTitles?.() ?? new Map();
    return pushSummary(out.needs, (channel, agent) => store.deskOperator?.(channel, agent)?.op ?? 'owner', {
      autopilotOn: (channel, agent) => auto.has(deskKey(channel, agent)), titleOf: (channel) => titles.get(channel) ?? null, present: presentNow(), walkAway: walkAwayOn(store),
      toolOf: (tool) => { const a = addons.ofTool(tool); return a ? `${a.name} · ${a.tool}` : tool; },
    });
  };
  router.get('/api/push/summary', (req, res) => {
    if (guestOf(req)) return res.status(403).json({ error: 'The push summary is the board owner\'s.', code: 'relay_guest_scope' });
    const since = str(req.query.since);
    const wait = Math.min(25, Math.max(0, Number(req.query.wait) || 0)) * 1000;
    const first = pushNow();
    if (!since || first.rev !== since || !wait) return res.json(first);
    const end = Date.now() + wait;
    let timer = null;
    const done = (body) => { clearTimeout(timer); timer = null; if (!res.writableEnded) res.json(body); };
    req.on('close', () => { clearTimeout(timer); timer = null; });
    const look = () => {
      if (res.writableEnded || req.destroyed) return;
      const now = pushNow();
      if (now.rev !== since || Date.now() >= end) return done(now);
      timer = setTimeout(look, Math.min(PUSH_LOOK_MS, Math.max(0, end - Date.now())));
    };
    timer = setTimeout(look, PUSH_LOOK_MS);
  });
  /**
   * The desktop app's word that its operator is at the desk (costmo,
   * 2026-12-04, by dialog: "Quiet while at the desk"): `active` is true
   * while an app window is focused and the computer has had input in the
   * last 2 minutes, said again every 30 s. It holds PRESENT_STALE_MS. `app`
   * tells two apps on one board apart: the operator is at the desk while any
   * of them says so. The
   * board's own machine only: a phone or a guest is not at this desk. Not
   * under /api/floor, so it is not the operator acting (operatorAct).
   */
  /**
   * Walk away (0.17.12; costmo: "allow an operator to walk away from his or
   * her computer and start receiving notifications regardless of the state of
   * the desktop app"). {on: true|false}, Off by default, a board setting kept
   * across restarts and never in a backup. While on, the push summary says
   * the operator is not at the desk whatever the app says (pushSummary). The
   * switch is the header's phones popout; under /api/admin, so a guest never
   * reaches it, and the relayed owner (a phone) may.
   *
   * auth.adminGuard here is a second guard: web.js mounts the admin router,
   * whose own adminGuard runs for every /api/admin path, ahead of this
   * router. So removing this one alone changes nothing, and that mutant
   * survives by design (QA, 0.17.12 F3c). With both removed, test:service's
   * "Walk away from another site: refused" goes red (measured).
   */
  router.post('/api/admin/push/walk-away', auth.adminGuard, (req, res) => {
    const on = req.body?.on;
    if (typeof on !== 'boolean') return res.status(400).json({ error: 'on is true or false.', code: 'bad_walk_away' });
    const was = walkAwayOn(store);
    if (on !== was) {
      store.setSetting(WALK_AWAY_KEY, on ? 1 : 0);
      store.setSetting(WALK_AWAY_REV_KEY, walkAwayRev(store) + 1);
      store.logAdmin(SERVER_CHANNEL, 'push.walk_away', { actor: actorOf(req), detail: on ? 'walk away on: pushes go to phones whatever the desktop app says' : 'walk away off' });
    }
    res.json({ ok: true, walk_away: on, walk_away_rev: walkAwayRev(store), changed: on !== was });
  });
  router.post('/api/push/presence', auth.adminGuard, (req, res) => {
    if (req.relay) return res.status(409).json({ error: 'Only the computer the board is on says whether its operator is at the desk.', code: 'relay_local_only' });
    const app = /^[A-Za-z0-9._-]{1,64}$/.test(req.body?.app ?? '') ? req.body.app : '';
    const word = { active: req.body?.active === true, at: Date.now() };
    // Set anew at the end, so the first key is the one longest unheard: an
    // app that restarts under a new id each time cannot grow this.
    presences.delete(app);
    presences.set(app, word);
    if (presences.size > 16) presences.delete(presences.keys().next().value);
    res.json({ ok: true, active: word.active });
  });

  /**
   * Mark as read, from the Needs you list (board.mobile, "needs"; costmo,
   * 2026-12-01, by dialog, twice: for a pending nudge "Clear the agent's
   * mail", the desktop's Mark read, over a "seen" mark that would have left
   * the mail and the Teams bell as they were; and for an error row "Yes,
   * dismiss it"). So it changes the board, not a view, and the row is gone
   * on every device:
   *   a nudge row   the agent's unread board messages are marked read for
   *                 it, up to the id the row's key carries, so mail that
   *                 arrived after the row was drawn stays unread. An open
   *                 task still waits, and its agent is still due.
   *   an error row  the error is cleared (clearDeskError): the agent reads
   *                 as idle, and its error line stays in the conversation.
   *   a prompt      never: it waits on an answer. Skipped, `not_readable`.
   * Bodies: {keys:[…]} names rows; {channel} is that floor's nudge rows
   * outside a meeting and {id} a meeting's, as nudge all reads them. All
   * resolved against the needs[] this viewer reads, so nobody marks
   * another operator's agent's mail read, and a guest reaches its own
   * buildings' floors only. One audit row an agent, as the desktop writes.
   */
  router.post('/api/floor/needs/read', auth.adminGuard, (req, res) => {
    const f = floorFor(req);
    let rows;
    const skipped = [];
    if (Array.isArray(req.body?.keys)) {
      const keys = req.body.keys.map((k) => String(k)).slice(0, 500);
      rows = needsNamed(f, keys);
      const have = new Set(rows.map((n) => n.key));
      for (const k of keys) if (!have.has(k)) skipped.push({ key: k, code: 'gone' });
    } else if (req.body?.id != null) {
      const room = roomOr404(req, res);
      if (!room) return;
      rows = f.needs.filter((n) => n.type === 'nudge' && n.meeting === room.id);
    } else {
      const channel = str(req.body?.channel);
      if (!channel) return res.status(400).json({ error: 'keys, a channel, or a meeting id is required' });
      if (!f.channels.some((c) => c.channel === channel)) return res.status(404).json({ error: `There is no floor named ${channel}.`, code: 'no_floor' });
      rows = f.needs.filter((n) => n.type === 'nudge' && n.channel === channel && n.meeting == null);
    }
    const actor = req.relay?.name ? `${req.relay.name} (remote)` : 'operator';
    const read = [];
    for (const n of rows) {
      if (n.type === 'nudge') {
        const refused = readRefusal(n, !!guestOf(req));
        if (refused) { skipped.push({ key: n.key, code: refused }); continue; }
        if (!n.unread || !n.up_to) { skipped.push({ key: n.key, code: 'nothing_unread' }); continue; }
        const before = store.unreadCounts().find((r) => r.channel === n.channel && r.agent === n.agent)?.unread ?? 0;
        store.advancePollCursor(n.channel, n.agent, n.up_to);
        const after = store.unreadCounts().find((r) => r.channel === n.channel && r.agent === n.agent)?.unread ?? 0;
        store.logAdmin(n.channel, 'advance', { actor, target: n.agent, detail: `marked ${before - after} message(s) read up to id ${n.up_to}` });
        live.nudged.delete(deskKey(n.channel, n.agent));
        live.nudgedAuto.delete(deskKey(n.channel, n.agent));
        read.push({ key: n.key, type: 'nudge', channel: n.channel, agent: n.agent, cleared: before - after, unread: after, tasks: n.tasks });
      } else if (n.type === 'error') {
        store.clearDeskError(n.channel, n.agent);
        store.logAdmin(n.channel, 'desk.error.dismiss', { actor, target: n.agent, detail: `dismissed: ${n.code ?? 'error'}` });
        read.push({ key: n.key, type: 'error', channel: n.channel, agent: n.agent, code: n.code ?? null });
      } else skipped.push({ key: n.key, code: 'not_readable' });
    }
    res.json({ ok: true, none: !read.length, read, skipped, cleared: read.reduce((t, r) => t + (r.cleared ?? 0), 0) });
  });

  /**
   * One desk's conversation. `since` is a turn id, so the panel can poll for
   * just what's new rather than refetching a whole conversation every couple of
   * seconds while somebody reads it.
   */
  router.get('/api/floor/turns', (req, res) => {
    const channel = str(req.query.channel);
    const agent = str(req.query.agent);
    if (!channel || !agent) return res.status(400).json({ error: 'channel and agent are required' });
    const since = Math.max(0, Number(req.query.since) || 0);
    // The newest `limit` turns older than `before`, for paging back through
    // the tail (board.mobile v1). Absent is no bound, as before.
    const before = Number(req.query.before) > 0 ? Math.floor(Number(req.query.before)) : null;
    const limit = Math.min(TURNS_MAX, Math.max(1, Number(req.query.limit) || TURNS_DEFAULT));
    const session = str(req.query.session);
    // A conversation can span session ids — a fork carries its parent's
    // history — so the filter is the chain, not the one id.
    const sessions = session ? store.sessionChain(session) : null;
    // The "From <name>:" line is kept in `text` here, `from` beside it
    // (0.19.11, mobile-dev 16072): a shipped phone reads the sender off the
    // text alone (readTurn), and fromOf's split left it drawing another
    // agent's or operator's words as its own operator's. A shipped phone
    // cannot be told to upgrade, so the text is put back as it was typed.
    // The page draws it once (spokenText in src/ui/floor.js). A bell keeps
    // its word: a phone draws the bell from its `nudge` mark. A turn with
    // files has the line in front of `words` too, and a person's ends with
    // the files' names (withFromLine).
    // The asker's own message has neither: the name is the one the floor
    // knows the asker by (answer_by.you), the relayed person's or, at the
    // keyboard, the owner's once the app has said it (/api/relay/hello).
    const viewer = String(req.relay?.name ?? store.ownerName?.() ?? '').trim() || null;
    // And who wrote each row, said outright (`by`, byOf).
    const ctx = turnCtx(req, channel, agent);
    const rows = store.recentTurns(channel, agent, { since, before, limit, sessions, hide: AGENTS_ONLY_TAGS }).map((r) => withFromLine(fromOf({
      ...r,
      created_at: iso(r.created_at),
    }, ctx), r.text, { names: true, viewer }));
    res.json({ channel, agent, since, before, session, sessions, count: rows.length, rows, partial: live.partial.get(deskKey(channel, agent)) ?? '' });
  });

  /**
   * A desk, live. Server-sent events: each new turn, the reply as it streams,
   * state changes, and permission prompts as they open and close. Read-only,
   * like every other GET here, and it degrades to the two-second poll if a
   * proxy in the way doesn't like long responses.
   */
  router.get('/api/floor/stream', (req, res) => {
    // Several desks on one connection (issue #19): `desks` is a JSON list of
    // [channel, agent] pairs, and every event says whose it is. A browser
    // holds at most six connections to a host over HTTP/1.1, shared by every
    // window, and the sixth stream hangs every poll in all of them (measured
    // in the issue). So the page's windows share one stream through a
    // SharedWorker (src/ui/hub.js) and ask it for the union of their desks,
    // rather than one connection each. The single-desk form is kept for a
    // page older than this, and its events stay untagged.
    let desks;
    if (req.query.desks !== undefined) {
      try { desks = JSON.parse(String(req.query.desks)); } catch { desks = null; }
      const ok = Array.isArray(desks) && desks.length >= 1 && desks.length <= STREAM_DESKS_MAX
        && desks.every((p) => Array.isArray(p) && p.length === 2 && str(p[0]) && str(p[1]));
      if (!ok) return res.status(400).json({ error: `desks must be a JSON list of 1 to ${STREAM_DESKS_MAX} [channel, agent] pairs` });
      desks = [...new Map(desks.map(([c, a]) => [deskKey(str(c), str(a)), [str(c), str(a)]])).values()];
    } else {
      const channel = str(req.query.channel);
      const agent = str(req.query.agent);
      if (!channel || !agent) return res.status(400).json({ error: 'channel and agent are required' });
      return streamDesks(req, res, [[channel, agent]], false);
    }
    return streamDesks(req, res, desks, true);
  });

  /** One event stream for `desks`; `tagged` puts each event's desk on it. */
  function streamDesks(req, res, desks, tagged) {
    res.writeHead(200, {
      'content-type': 'text/event-stream',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
    });
    res.write('retry: 2000\n\n');
    const unsubs = desks.map(([channel, agent]) => {
      const key = deskKey(channel, agent);
      // `by` is read as each turn goes out, not once at the open: a stream
      // is held for hours, and whose the agent is, and the owner's kept
      // name, can change under it.
      const send = (ev) => {
        const out = ev?.type === 'turn' && ev.turn ? { ...ev, turn: fromOf(ev.turn, turnCtx(req, channel, agent)) } : ev;
        try { res.write(`data: ${JSON.stringify(tagged ? { ...out, channel, agent } : out)}\n\n`); } catch { /* closed */ }
      };
      // What's true right now, so a panel that just opened doesn't wait for the
      // next event to learn there is a reply mid-stream or a prompt open.
      if (live.partial.get(key)) send({ type: 'partial', text: live.partial.get(key) });
      if (live.pending.get(key)) send({ type: 'permission', request: live.pending.get(key) });
      if (live.delivery.get(key)) send(deliveryEvent(live, key));
      return live.subscribe(key, send);
    });
    const heartbeat = setInterval(() => { try { res.write(': hb\n\n'); } catch { /* closed */ } }, 15_000);
    const guest = guestOf(req);
    const entry = guest ? { op: guest.op, channels: [...new Set(desks.map(([c]) => c))], end: () => { stop(); try { res.end(); } catch { /* closed */ } } } : null;
    let stopped = false;
    function stop() { if (stopped) return; stopped = true; clearInterval(heartbeat); for (const u of unsubs) u(); if (entry) guestStreams.delete(entry); }
    if (entry) guestStreams.add(entry);
    req.on('close', stop);
  }

  /* ───────────── renaming an id: a floor's, or an agent's (0.18.4) ───────────── */
  //
  // costmo, 2026-12-10, by dialog: the board view's rename changes the
  // IDENTITY (what messages route by and each folder's binding carries), not
  // the display name. The records move here at once (src/rename.js), the old
  // id stays an alias for good, each host rewrites the folders' bindings
  // (`rename` work) with no Claude Code stopped, and each renamed desk is
  // told in one quiet line the next time its Claude Code runs. Nobody is
  // woken by a rename, and nothing asks first: the alias makes a rename
  // undoable by another one (site-designer's SPEC C3).

  /** A host that cannot carry out a rename, in words, or null. */
  function renameRefusal(desks) {
    for (const d of desks) {
      if (store.hostTakesRenames?.(d.host_id)) continue;
      const name = store.listHosts().find((h) => h.host_id === d.host_id)?.name ?? d.host_id;
      return { error: `${name} runs a build from before renames, so ${d.agent}'s folder there would keep the old name. Update it, then rename again.`, code: 'old_host', host: name };
    }
    return null;
  }

  /** The line a renamed desk is told (SPEC C5, site-designer's words, wholly one tag so it is a quiet line). */
  function renameNoticeText(kind, from, to, agent, { aliased = true } = {}) {
    const what = kind === 'channel' ? `This floor is now ${to} (was ${from}).` : `You are now ${to} (was ${from}) on this floor.`;
    // Without the alias (a take claimed the old name before the line was
    // said: untellOldName), the half about the old name reaching it would be
    // false, so it goes.
    const tail = !aliased ? 'Update your docs to the new name.' : kind === 'channel'
      ? `Update your docs to the new name; messages and calls that still name ${from} reach it.`
      : `Update your docs to the new name; messages to ${from} still reach you.`;
    return `<board-rename>${what} ${tail} Your board tools already speak as ${kind === 'channel' ? `${to}/${agent}` : to}. This note needs no reply.</board-rename>`;
  }

  /**
   * Owe a renamed desk its line, in place of one of the same kind it has not
   * been told yet. A desk renamed twice while stopped (kim, kit, then kat)
   * otherwise heard "You are now kit (was kim)" after "kat": wrong about its
   * name, and a line untellOldName could not match once a take claimed kim
   * (core-pi's read of 0.19.10 K1). The newest says the name it has, and its
   * old-name half names the name it had last, whose alias is the one still
   * running for it (a take of kim drops kim's alias, not kit's).
   */
  function tellRename(channel, agent, text) {
    const kindOf = (t) => (t.startsWith('<board-rename>This floor') ? 'channel' : 'agent');
    for (const n of store.listNotices?.() ?? []) {
      if (n.channel === channel && n.agent === agent && kindOf(n.text) === kindOf(text)) store.dropNotice?.(n.id);
    }
    store.addNotice?.(channel, agent, text);
  }

  /** Each renamed desk's line, then the host work that rewrites its binding. */
  function applyRename(kind, channel, from, to, desks) {
    const owed = {};
    for (const d of desks) {
      const old = kind === 'channel' ? { channel: from, agent: d.agent } : { channel, agent: from };
      const now = kind === 'channel' ? { channel: to, agent: d.agent } : { channel, agent: to };
      store.enqueueHostWork(d.host_id, old.channel, old.agent, 'rename', { to: now });
      owed[d.host_id] = (owed[d.host_id] ?? 0) + 1;
      live.wake(d.host_id);
    }
    return owed;
  }

  function moveLive(kind, channel, from, to) {
    if (kind === 'channel') rekeyLive(live, (k) => (k.startsWith(`${from}|`) ? `${to}|${k.slice(from.length + 1)}` : null));
    else rekeyLive(live, (k) => (k === deskKey(channel, from) ? deskKey(channel, to) : null));
  }

  const RENAME_WORDS = {
    bad_name: () => NAME_WHY,
    same: () => 'That is its id already.',
    no_floor: (x) => `There is no floor ${x.from} on this board.`,
    no_agent: (x) => `There is no agent ${x.from} on ${x.channel}.`,
    taken: (x) => `${x.to} is already in use on this board.`,
    // Another live id's old name (Q3, 0.19.9): "in use" with nobody of that name to be seen.
    name_used_before: (x) => `${x.to} is ${x.holder}'s old name.`,
  };
  const renameError = (res, code, x) => res.status(code === 'no_floor' || code === 'no_agent' ? 404 : code === 'taken' || code === 'name_used_before' ? 409 : 400)
    .json({ error: RENAME_WORDS[code](x), code, to: x.to });

  router.post('/api/admin/rename/floor', auth.adminGuard, (req, res) => {
    const from = str(req.body?.channel);
    const to = str(req.body?.to);
    if (!from || !to) return res.status(400).json({ error: 'channel and to are required', code: 'bad_request' });
    if (!NAME_RE.test(to)) return renameError(res, 'bad_name', { from, to });
    const desks = store.listHostedDesks().filter((d) => d.channel === from);
    const refusal = renameRefusal(desks);
    if (refusal) return res.status(409).json(refusal);
    const r = store.renameFloor(from, to, req.relay?.name ?? 'operator');
    if (r.error) return renameError(res, r.error, { from, to, channel: from, holder: r.holder });
    store.renamedHook?.({ channel: from, to });
    moveLive('channel', from, from, to);
    const owed = applyRename('channel', from, from, to, desks);
    store.renamingStart?.(`${to}|`, { kind: 'channel', channel: to, from, hosts: new Set(Object.keys(owed)), owed });
    for (const d of desks) tellRename(to, d.agent, renameNoticeText('channel', from, to, d.agent));
    noticeRenames();
    res.json({ ok: true, channel: to, from, desks: desks.length, renaming: desks.length > 0 });
  });

  router.post('/api/admin/rename/agent', auth.adminGuard, (req, res) => {
    const channel = str(req.body?.channel);
    const from = str(req.body?.agent);
    const to = str(req.body?.to);
    if (!channel || !from || !to) return res.status(400).json({ error: 'channel, agent and to are required', code: 'bad_request' });
    if (!NAME_RE.test(to)) return renameError(res, 'bad_name', { channel, from, to });
    // An agent's name is its own operator's (the header round's list), so
    // another operator's agent on a shared floor is not renamed from here.
    const op = store.deskOperator?.(channel, from)?.op ?? null;
    if (op && op !== requesterOp(req)) return res.status(403).json({ error: `${from} is another operator's agent; its name is theirs to change.`, code: 'desk_not_yours' });
    const h = store.hostedDesk(channel, from);
    const desks = h ? [h] : [];
    const refusal = renameRefusal(desks);
    if (refusal) return res.status(409).json(refusal);
    const r = store.renameAgent(channel, from, to, req.relay?.name ?? 'operator');
    if (r.error) return renameError(res, r.error, { channel, from, to, holder: r.holder });
    store.renamedHook?.({ channel, agent: from, to });
    moveLive('agent', channel, from, to);
    const owed = applyRename('agent', channel, from, to, desks);
    store.renamingStart?.(deskKey(channel, to), { kind: 'agent', channel, agent: to, from, hosts: new Set(Object.keys(owed)), owed });
    if (h) tellRename(channel, to, renameNoticeText('agent', from, to, to));
    // An agent no host runs has nowhere to be told but its mail.
    else store.insertMessage(channel, 'operator', to, `You are now ${to} (was ${from}) on this floor. Messages to ${from} still reach you. Update your docs, and the X-Agent header in your .mcp.json, to the new name.`);
    noticeRenames();
    res.json({ ok: true, channel, agent: to, from, renaming: desks.length > 0 });
  });

  /**
   * Say each owed rename line into its desk's conversation, once its Claude
   * Code runs (on the board's timer, and at once after a rename). A desk that
   * is stopped is not started for it: the line waits for its next message,
   * which starts it, and is folded into that turn. A desk asking or signed
   * out waits too, as a room's notice does.
   */
  function noticeRenames() {
    const owed = store.listNotices?.() ?? [];
    if (!owed.length) return;
    const limited = limitedDesks(store);
    for (const n of owed) {
      const h = store.hostedDesk(n.channel, n.agent);
      if (!h) { store.dropNotice(n.id); continue; }
      if (!h.window_id || h.outside_pid) continue;
      const check = hostedOrWhyNot(n.channel, n.agent);
      if (check.error || askingWhy(live.pending.get(deskKey(n.channel, n.agent))) || signedOutWhy(check.hosted) || limited.has(deskKey(n.channel, n.agent))) continue;
      queueChat(h.host_id, n.channel, n.agent, { text: n.text, notice: true });
      live.wake(h.host_id);
      store.dropNotice(n.id);
    }
  }

  /**
   * Rename whoever sits at a desk. An operator action, so it takes the same CSRF
   * guard as the rest of them and is written where every viewer will see it —
   * a cast that only one browser agrees with is worse than no cast at all.
   */
  router.post('/api/floor/persona', auth.adminGuard, (req, res) => {
    const channel = str(req.body?.channel);
    const agent = str(req.body?.agent);
    const persona = str(req.body?.persona);
    if (!channel || !agent || !persona) {
      return res.status(400).json({ error: 'channel, agent and persona are required' });
    }
    if (persona.length > 40) return res.status(400).json({ error: 'persona must be 40 characters or fewer' });
    const changes = store.setProfile(channel, agent, { persona });
    store.logAdmin(channel, 'persona.set', { target: agent, detail: persona });
    res.json({ ok: true, changes, channel, agent, persona });
  });

  /**
   * Everything an operator chooses about an agent, in one edit.
   *
   * Both fields are optional and only what is sent is written, so the dialog can
   * save a name and an avatar together without either having to know the other's
   * current value. Applies to every channel at once, like the name it extends.
   */
  router.post('/api/floor/profile', auth.adminGuard, (req, res) => {
    const channel = str(req.body?.channel);
    const agent = str(req.body?.agent);
    if (!channel || !agent) return res.status(400).json({ error: 'channel and agent are required' });

    const patch = {};
    if (req.body?.persona !== undefined) {
      const persona = str(req.body.persona);
      if (!persona) return res.status(400).json({ error: 'persona cannot be empty — omit it to leave the name alone' });
      if (persona.length > 40) return res.status(400).json({ error: 'persona must be 40 characters or fewer' });
      patch.persona = persona;
    }
    if (req.body?.gender !== undefined) {
      const gender = str(req.body.gender);
      // Refused rather than silently coerced: a value this does not know would
      // otherwise be stored and then draw as neutral forever, looking saved.
      if (!GENDERS.includes(gender)) {
        return res.status(400).json({ error: `gender must be one of ${GENDERS.join(', ')}` });
      }
      patch.gender = gender;
    }
    // Colours are checked against the same lists the picker is drawn from, so
    // the only values that reach the database are ones an operator could have
    // clicked. An arbitrary hex would render — which is exactly why it has to
    // be refused here rather than trusted: nothing downstream would notice.
    for (const field of ['shirt', 'hair', 'skin']) {
      if (req.body?.[field] === undefined) continue;
      const value = str(req.body[field]);
      if (!PALETTE[field].includes(value)) {
        return res.status(400).json({ error: `${field} must be one of the ${PALETTE[field].length} colours offered for it` });
      }
      patch[field] = value;
    }
    if (!Object.keys(patch).length) return res.status(400).json({ error: 'nothing to change' });

    const changes = store.setProfile(channel, agent, patch);
    for (const [k, v] of Object.entries(patch)) {
      store.logAdmin(channel, k === 'persona' ? 'persona.set' : 'avatar.set', { target: agent, detail: `${k}: ${v}` });
    }
    res.json({ ok: true, changes, channel, agent, ...patch });
  });

  /** A hosted desk that can take a message right now, or the reason it can't. */
  const hostedOrWhyNot = (channel, agent) => deliverable(store.hostedDesk(channel, agent));
  /** After an answer: the prompt that waited behind it is the desk's now, said as asked (AskMap). */
  const showNextAsk = (key, next) => {
    if (!next) return;
    store.setAwaiting(next.session_id, 'permission_request', next.summary);
    live.publish(key, { type: 'permission', request: live.pending.get(key) });
  };

  /**
   * The desk's own Claude Code asked, the operator has answered, and nothing
   * more stands: its turn goes on, so the desk reads working (or what its
   * host last said, below). The plugin's
   * PreToolUse hook says so on a computer whose hooks reach the board, and
   * until this nothing else did: with none arriving the desk stayed
   * `awaiting` after an Allow, drawn as asking, and Stop was refused with
   * 409 (`not_working`) while the allowed command ran, until the host's
   * next registration said its turn again (OR-84; desktop-windows, a real
   * Claude Code on the PC, 2026-12-27, 32 s). A deny and a cancel go on too:
   * Claude Code is told and carries on, and the turn's own end says idle.
   * Only from `awaiting`, which is what the ask set: a desk the hook has
   * already set working, or one gone offline, is left as it is. An answer
   * the host cannot deliver comes back as an error and stands again.
   */
  const turnGoesOn = (channel, agent, key, was, next) => {
    if (next || !was?.host_ask) return;
    if (store.hostedDesk(channel, agent)?.state !== 'awaiting') return;
    // What its host last said of the turn. A background subagent can ask
    // after the desk's own turn has ended (case 'state' keeps `awaiting`
    // through that idle): answered, such a desk is idle, and set working it
    // refused New session for a turn nobody ran (service-developer-2's run).
    // Not known (a board restarted since the turn began): an ask is asked
    // mid-turn, so working.
    const said = live.hostSaid.get(key) ?? 'working';
    store.setHostedState(channel, agent, said);
    live.publish(key, { type: 'state', state: said });
  };

  /** A command the chat route answers in words rather than send: a bare /model, an effort that is not one. */
  const commandRefusal = (cmd) => {
    if (cmd?.name === 'model' && !cmd.args) return { error: 'Name the model — /model sonnet — or pick one with the model control. There is no picker here.', code: 'picker' };
    if (cmd?.name === 'effort' && cmd.args && !EFFORT_LEVELS.includes(cmd.args.toLowerCase())) return { error: `Effort is one of ${EFFORT_LEVELS.join(', ')}.`, code: 'bad_effort' };
    return null;
  };

  /**
   * One message to one desk, with every check /api/floor/chat makes: the
   * route's body, so a meeting room's send (/api/floor/meeting/send) is the
   * same message to each desk and refused for the same reasons. Returns
   * {status, body}; nothing is answered here. `text` is trimmed, and
   * within CHAT_MAX; `files` are resolved uploads.
   */
  function chatTo(req, channel, agent, text, files = [], cmd = commandOf(text)) {
    const check = hostedOrWhyNot(channel, agent);
    if (check.error) return { status: 409, body: check };
    // A desk whose own Claude Code is asking (a host's ask) takes the
    // message all the same: its host holds it behind the prompt and Claude
    // Code takes it once the prompt is answered (host/agent.js send, F17;
    // costmo, 2026-11-23: refused, a message sent while prompts arrived
    // several a second never reached the desk). A prompt a hook raised has
    // nothing to hold it, and is refused as before. The bell, Nudge and a
    // room's notices still wait (askingWhy in the nudge verdict): those are
    // the board's own words, not his.
    const pending = live.pending.get(deskKey(channel, agent));
    const asking = (pending?.host_ask ? null : askingWhy(pending)) ?? signedOutWhy(check.hosted);
    if (asking) return { status: 409, body: asking };
    // The bell's word alone (a message with files is a message): a guest's,
    // by any door (the chat box, a room's send), keeps the quiet time of the
    // last bell there, as the nudge route does (QA's 0.17.4 carry-over, and
    // its 0.17.5 re-measure through a room). Refused in words, so the box
    // hands it back and a room says it on that desk. Not for a held room copy
    // the sweep delivers: the send it belongs to was taken when it was made.
    const bell = text === NUDGE_WORD && !files.length;
    if (bell && !req?.sweep && bellQuiet(req, channel, agent)) {
      const left = Math.max(1, Math.ceil((NUDGE_QUIET_MS - (Date.now() - bellAt.get(deskKey(channel, agent)))) / 1000));
      return { status: 409, body: { error: `${agent} was just nudged. It can be nudged again in ${left} s.`, code: 'nudge_quiet', agent, retry_in_s: left } };
    }

    const h = check.hosted;
    // The files go as ids with their names: the host fetches each one, writes
    // it on its own disk and names the path in what it types (host/uploads.js).
    // A host from before attachments ignores `files` and types the words
    // alone, so a desk whose host has not said it takes them is refused here
    // rather than sent a message missing what it was about.
    if (files.length) {
      if (!store.hostTakesUploads?.(h.host_id)) {
        return { status: 409, body: { error: `${h.host_name ?? 'This desk’s host'} runs a build from before attachments. Update it to send files.`, code: 'host_no_uploads' } };
      }
      uploads.grant(files.map((f) => f.id), h.host_id);
    }
    // What the floor asked for, shown apart from what the window confirms —
    // the window's own line or the hook clears it.
    // On the window's session — the roster's, which the host reports on the
    // hosted desk — not the desk's newest live row, which with two live
    // sessions is the other one (QA, PR #32 finding 1). A desk whose window
    // has not registered yet has only a placeholder, and then the desk.
    const windowSid = h.sdk_session_id && !String(h.sdk_session_id).startsWith('host:') ? h.sdk_session_id : null;
    const ask = (what) => (windowSid ? store.setRequestedFor(windowSid, what) : store.setRequested(channel, agent, what));
    if (cmd?.name === 'model' && cmd.args) ask({ model: cmd.args });
    if (cmd?.name === 'effort' && cmd.args) ask({ effort: cmd.args.toLowerCase() });
    // The message is not written down here.
    //
    // It used to be, the moment it was accepted, and it was then written a
    // second time when the mirror read it back out of the window's own
    // transcript — so every message you sent appeared on the floor twice. The
    // deeper problem was that the first copy was a claim rather than a fact:
    // it appeared identically whether the window took the message or dropped
    // it. The conversation is what the window recorded, and nothing else, so
    // this enqueues the work and lets the mirror say what actually happened.
    // The page shows your message as sending until it comes back.
    // The host does the delivery: it types this into the desk's window, the
    // same window the person's own terminal is attached to. Nothing has to be
    // handed over first, so there is nothing to say here about whose turn it is.
    //
    // Mark where the conversation stood, so the delivery report can tell this
    // message's turn from an older one that says the same words — see sentAfter.
    live.sentAfter.set(deskKey(channel, agent), store.deskLastUserTurn(channel, agent)?.id ?? 0);
    // Attribution (board.relay v4; costmo 2026-11-24 and -25, talk runs both
    // ways and always names its sender). A message from anyone but the desk's
    // own operator reaches the agent with "From <name>:" as its first line,
    // and the page draws that name on the bubble (fromLine in src/ui/floor.js).
    // A command is the desk's own operator's to give: it is the agent's
    // settings and context, not a message to it.
    const said = attributed(req, channel, agent, text, bell);
    if (said.refused) return { status: 403, body: said.refused };
    queueChat(h.host_id, channel, agent, files.length ? { text: said.text, files, ...(said.by ? { attached_by: said.by } : {}) } : { text: said.text });
    live.wake(h.host_id);
    // The bell's word, from any door (the page's bell, a room's Nudge, the
    // nudge route): the agent is not due again for a while (markNudges).
    if (bell) { live.nudged.set(deskKey(channel, agent), Date.now()); live.nudgedAuto.delete(deskKey(channel, agent)); if (!req?.sweep) bellRang(channel, agent); }
    // Somebody did something on this floor (auto-nudge's "without you"
    // guards). And a deliberate nudge of a paused agent by its own operator
    // resumes its auto-nudge: one action (site-designer's brief, §8.1).
    // Not for a held room copy the board's own sweep delivers (`req.sweep`,
    // deliverHeld; QA's reader F7, 0.17.5): the person's act was the send,
    // already counted then, and a sweep minutes later lifted every away and
    // runaway pause on the board with nobody there.
    if (!req?.sweep && !guestOf(req)) noteOperator(channel);
    // Any message from its own operator, not only the bell's word (costmo,
    // 2026-12-03: "an operator's message to an agent resumes it from any
    // pause"), stale included.
    if (!req?.sweep && store.autopilotOf(channel, agent)?.paused_at && (store.deskOperator?.(channel, agent)?.op ?? null) === requesterOp(req)) {
      store.setAutopilot(channel, agent, { on: true, by: actorOf(req) });
      store.logAdmin(channel, 'autopilot.resume', { actor: actorOf(req), target: agent, detail: text === NUDGE_WORD ? 'resumed by a nudge' : 'resumed by a message' });
    }
    // `held: 'asking'`: taken, and waiting behind what the desk's own Claude
    // Code is asking; it goes in once that is answered (F17; issue #74 for a
    // room, whose send result carries it per desk for a phone). The host
    // says the same a moment later as a `delivery` with `held`.
    return { status: 200, body: { ok: true, host: h.host_name ?? h.host_id, ...(pending?.host_ask ? { held: 'asking' } : {}), ...(files.length ? { files: files.length } : {}) } };
  }

  /**
   * A send's `key` (sendKeyMemory): null when the route has answered (a key
   * that is not one, or a repeat, answered as the first was with `repeat`
   * beside it), otherwise `{ scope }` to keep the answer under, null with no
   * key. The scope holds whose request it is, so a guest's key never meets
   * the owner's or another guest's, and where it was sent, so one key used
   * for two desks is two messages.
   */
  const sendKeys = sendKeyMemory();
  const keyed = (req, res, where) => {
    const key = req.body?.key;
    if (key == null) return { scope: null };
    if (typeof key !== 'string' || !key.length || key.length > 80) {
      res.status(400).json({ error: 'key must be a string of 1 to 80 characters', code: 'bad_key' });
      return null;
    }
    const scope = JSON.stringify([requesterOp(req), ...where, key]);
    const first = sendKeys.get(scope);
    if (first) { res.json({ ...first, repeat: true }); return null; }
    return { scope };
  };

  /**
   * Say something to a hosted desk. The message is a user turn in that session:
   * recorded here, handed to the host, and answered in the same conversation.
   * Refused, with the reason, when nothing is there to receive it — the floor
   * would rather say "the host is offline" than swallow a message.
   */
  router.post('/api/floor/chat', auth.adminGuard, (req, res) => {
    const channel = str(req.body?.channel);
    const agent = str(req.body?.agent);
    const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
    // Files attached in the box (issue #31): ids the upload route staged. A
    // message may be files alone, as in every other chat client.
    const ids = req.body?.files ?? null;
    const hasFiles = Array.isArray(ids) && ids.length > 0;
    if (!channel || !agent || (!text && !hasFiles)) return res.status(400).json({ error: 'channel, agent and text are required' });
    if (text.length > CHAT_MAX) return res.status(400).json({ error: `text must be ${CHAT_MAX} characters or fewer` });
    // Before the files are read: a repeat's files went with the first.
    const k = keyed(req, res, ['chat', channel, agent]);
    if (!k) return;
    let files = [];
    if (hasFiles) {
      if (!uploads) return res.status(409).json({ error: 'This board takes no attachments.', code: 'no_uploads' });
      // A command is typed into the window as a command, and the window reads
      // the line it is on as one: there is nowhere to put a file.
      if (commandOf(text)) return res.status(400).json({ error: 'A command cannot carry files. Send the files as a message of their own.', code: 'command_files' });
      const r = uploads.resolve(ids);
      if (r.error) return res.status(r.code === 'upload_gone' ? 410 : 400).json(r);
      files = r.files;
    }
    // A slash command goes to the window as typed, and the host confirms it
    // on the command's own receipt (FLOOR_COMMANDS). Two are checked here,
    // because their failure would otherwise be a dialog left standing in
    // somebody's window, or a wait for a line the window never writes: a bare
    // /model opens a picker nobody is driving, and an effort level that is
    // not one of the window's is answered here, in the floor's words.
    const cmd = commandOf(text);
    const bad = commandRefusal(cmd);
    if (bad) return res.status(400).json(bad);
    const r = chatTo(req, channel, agent, text, files, cmd);
    // Only a send that was taken: a refused one is sent afresh by its retry.
    if (k.scope && r.status === 200) sendKeys.put(k.scope, r.body);
    res.status(r.status).json(r.body);
  });

  /**
   * Stage one file for a message (issue #31). The body is the file's bytes,
   * as-is; its name and media type ride in the query string. Answered with
   * the id the message will name. Why this route is a different thing from
   * every other one on the operator surface is written beside adminGuard's
   * routes in src/web.js ("A route that takes bytes").
   *
   * adminGuard runs before a byte is read, and server.js keeps the JSON
   * parser off this path, so the stream reaches uploads.stage untouched.
   */
  router.post('/api/floor/upload', auth.adminGuard, async (req, res) => {
    if (!uploads) return res.status(409).json({ error: 'This board takes no attachments.', code: 'no_uploads' });
    const declared = Number(req.headers['content-length']);
    if (Number.isFinite(declared) && declared > uploads.maxBytes) {
      // Said before the body is read. The body is not read into anything,
      // and the connection is not closed under it either (OR-15): closed at
      // once, a sender still writing loses the 413 to a reset, and through
      // the desktop app's tunnel that read "board unreachable" for about one
      // refusal in five. What is left runs out for ten seconds and is then
      // ended, so a browser sending 2 GB still stops (uploads.runOut).
      uploads.runOut(req);
      return res.status(413).json({ error: `larger than ${Math.round(uploads.maxBytes / 1048576)} MB`, code: 'too_large' });
    }
    const name = typeof req.query.name === 'string' ? req.query.name : '';
    const type = typeof req.query.type === 'string' ? req.query.type : req.headers['content-type'];
    const r = await uploads.stage(req, { name, type });
    if (r.error) {
      if (r.status === 413) uploads.runOut(req);
      return res.status(r.status).json({ error: r.error, code: r.code });
    }
    uploads.sweep();
    res.json({ ok: true, ...r.file });
  });

  /** Files taken out of the box before Send: gone from the board at once. */
  router.post('/api/floor/upload/discard', auth.adminGuard, (req, res) => {
    if (!uploads) return res.json({ ok: true, removed: 0 });
    const ids = Array.isArray(req.body?.ids) ? req.body.ids.map(String).slice(0, 100) : [];
    res.json({ ok: true, removed: uploads.discard(ids) });
  });

  /**
   * Move this desk's conversation into the editor.
   *
   * One process holds a conversation. If the floor has it open in a window of
   * its own, that window is closed first — two processes on one transcript is
   * the bug that made a message get answered by a copy nobody was watching.
   */
  router.post('/api/floor/handback', auth.adminGuard, (req, res) => {
    const channel = str(req.body?.channel);
    const agent = str(req.body?.agent);
    if (!channel || !agent) return res.status(400).json({ error: 'channel and agent are required' });
    const h = store.hostedDesk(channel, agent);
    if (!h) return res.status(409).json({ error: 'No host on this board is running that repo.', code: 'not_hosted' });
    // Not a seat's conversation (one agent, several sessions): an editor
    // opened in the folder connects as the folder's own desk, so the
    // conversation would carry on there under another desk's name.
    if (h.scope === 'seat') return res.status(409).json({ error: SEAT_NO_EDITOR, code: 'seat_no_editor' });
    // A conversation VS Code's Claude Code will not open (it began on the
    // floor) is refused before the host ends anything (0.18.6).
    if (editorOpensFor(live.editorOpens.get(deskKey(channel, agent)), h.sdk_session_id) === false) {
      return res.status(409).json({ error: EDITOR_CANNOT_OPEN, code: 'editor_cannot_open' });
    }
    store.enqueueHostWork(h.host_id, channel, agent, 'handback', {});
    live.wake(h.host_id);
    res.json({ ok: true });
  });


  /**
   * Move this desk's conversation onto the floor: open a window for it here.
   *
   * The other half of handback, and it was missing. The host has always known
   * how to do this — `case 'open'` opens the window and waits for it to come
   * up — but nothing ever asked, so the only way back from an editor was to
   * close the tab and then say something, because delivering a message opens a
   * window as a side effect. That left a desk sitting with no window and no way
   * to be given one, which reads as the floor having lost it.
   *
   * Refused while an editor still holds it. A conversation is one process, and
   * opening a window for one the editor has open is how you get two live copies
   * of the same transcript — the thing handback closes its own window to avoid.
   */
  router.post('/api/floor/open', auth.adminGuard, (req, res) => {
    const channel = str(req.body?.channel);
    const agent = str(req.body?.agent);
    if (!channel || !agent) return res.status(400).json({ error: 'channel and agent are required' });
    const h = store.hostedDesk(channel, agent);
    if (!h) return res.status(409).json({ error: 'No host on this board is running that repo.', code: 'not_hosted' });
    if (h.outside_pid) {
      return res.status(409).json({
        error: 'This conversation is open in another app (your editor, or claude in a terminal). Quit it there first — one app holds a conversation at a time.',
        code: 'held_by_editor',
      });
    }
    if (h.window_id) return res.json({ ok: true, already: true });
    store.enqueueHostWork(h.host_id, channel, agent, 'open', {});
    live.wake(h.host_id);
    res.json({ ok: true });
  });

  /**
   * Take a desk: bind a folder a host offered to a channel and an agent, and
   * open a window there. The first door onto the floor that needs no
   * terminal (docs/desk-from-the-floor.md). Three modes from one route,
   * decided by what the folder is bound as already: `take` (unbound),
   * `import` (bound as these same names in its .mcp.json — the host moves
   * the entry into local scope), and `move` (bound as some other desk).
   * And a fourth that has to be asked for: `release`, for a folder bound to
   * another instance, when the request names that instance in `from_board`
   * (seatDesk has the rule).
   *
   * What is checked here is what the board knows: that the folder is one the
   * host offered (the board never sends a path the host did not name), that
   * it is on this instance or named as leaving another, that the names are
   * names, and that the desk is not already sitting somewhere else. The key
   * is never in the request — the host binds with its own.
   *
   * What the host then did is read from `GET /api/floor/take`.
   */
  router.post('/api/floor/desk', auth.adminGuard, (req, res) => {
    const hostId = str(req.body?.host_id);
    const path = str(req.body?.path);
    let channel = str(req.body?.channel);
    let agent = str(req.body?.agent);
    // A name typed in another alphabet ("Команда", "设计师") makes no id, and
    // the page sends it as typed (`channel_text`, `agent_text`) with no id:
    // the board gives New team's fallback (`team`, `agent`, with -2), and
    // keeps the words as the floor's title and the agent's name (0.17.13,
    // QA's #82 review: Take a desk refused them with bad_name). Only a name
    // with no letter or digit at all is still refused. A name that makes an
    // id is the page's to convert, as before: these are read only in place
    // of a missing id.
    let floorTitle = null;
    let fallbackName = null;
    const channelText = str(req.body?.channel_text);
    const agentText = str(req.body?.agent_text);
    //
    // Words that name what is there join it, as a Latin name joins by its id
    // ("Lab" typed new beside `lab` is `lab`): a floor whose title is the
    // words, and an agent on that floor whose name is (0.17.15, QA's #84 F5:
    // "Отдел" typed beside a floor titled "Отдел" made "Отдел 2", and a
    // second "设计师" a second desk of that name). Compared as a Latin id
    // is, without case or runs of spaces (`sameWords`). Only what is not
    // there gets a fallback id.
    if (!channel && channelText && !idFromName(channelText)) {
      const named = store.listAllChannels();
      const want = sameWords(channelText.slice(0, 64));
      const there = store.listChannelFlags().find((f) => f.title && named.includes(f.channel) && sameWords(f.title) === want);
      if (there) channel = there.channel;
      else {
        const f = newFloorName(channelText.slice(0, 64), { channels: named, titles: floorTitles() });
        if (f?.channel) { channel = f.channel; floorTitle = f.title; }
      }
    }
    if (!agent && agentText && HAS_TEXT.test(agentText) && !idFromName(agentText)) {
      const typed = agentText.replace(/\s+/g, ' ').slice(0, 40);
      const here = store.listPersonas().filter((p) => p.channel === channel).map((p) => p.agent);
      const profiles = store.listProfiles();
      const there = channel ? here.find((id) => profiles[id]?.persona && sameWords(profiles[id].persona) === sameWords(typed)) : null;
      if (there) agent = there;
      else {
        agent = uniqueId('agent', new Set([...namedAgentIds(), ...here]));
        fallbackName = typed;
      }
    }
    if (!hostId || !path || !channel || !agent) {
      return res.status(400).json({ error: 'host_id, path, channel and agent are required' });
    }
    // In capitals of its own, a name the board has is that one (sameCase).
    channel = sameCase(channel, floorIds());
    agent = sameCase(agent, agentIdsOn(channel));
    if (!NAME_RE.test(agent) || !floorNameOk(channel)) return res.status(400).json({ error: NAME_WHY, code: 'bad_name' });
    // The folder as the host last described it: the one the picker is
    // standing in, one it listed beside it, or — for a caller with the older
    // flat list — one the host offered. Never a path the board has not seen
    // the host name; the host fences on its roots again regardless.
    const folderShown = () => {
      const shown = live.browse.get(hostId);
      const fromPicker = shown && !shown.error
        ? (shown.path === path || shown.requested === path ? shown.self : shown.entries.find((f) => f.path === path)) ?? null
        : null;
      return fromPicker ?? live.folders.get(hostId)?.folders.find((f) => f.path === path) ?? null;
    };
    // A guest's second session of its own board's agent (G1) takes a number
    // here if the name is somebody else's (seatDesk), so it is not refused.
    const numbered = req.body?.seat === true && !!guestOf(req) && !!folderShown()?.other_board;
    // A desk name another operator holds is theirs (board.relay v5): refused
    // here, in words, rather than accepted and then left unfiled when the
    // host registers it (desktop-dev's M3 walk, finding b: a 200 "release"
    // and then desk_not_yours on the agent).
    {
      const held = store.deskOperator?.(channel, agent);
      const mineNow = (held?.op ?? null) === requesterOp(req);
      if (held && !mineNow && !numbered) {
        const whose = held.op ? (held.name ?? 'a guest') : (store.ownerName?.() ?? 'the board owner');
        return res.status(403).json({ error: `${agent} on ${channel} is ${whose}'s desk. Take it under another name.`, code: 'desk_not_yours' });
      }
      // An owner's agent run from his own .mcp.json has no host and no
      // desk_operators row, only its agents row, so the check above reads it
      // as nobody's. Its name is the owner's all the same: the guest's agent
      // would be refused on its MCP connect (scope() in src/relay.js, QA's
      // PR #66 L2), which Claude Code shows only as "failed" (0.19.8, G2).
      // So a guest is told here, in the same words, before anything is bound.
      if (!held && !numbered && guestOf(req) && store.agentOnFloor?.(channel, agent)) {
        return res.status(403).json({ error: `${agent} on ${channel} is ${store.ownerName?.() ?? 'the board owner'}'s desk. Take it under another name.`, code: 'desk_not_yours' });
      }
    }
    let persona = null;
    if (req.body?.persona !== undefined && str(req.body.persona)) {
      persona = str(req.body.persona);
      if (persona.length > 40) return res.status(400).json({ error: 'persona must be 40 characters or fewer' });
    }
    // The name as typed in the Agent field ("Human Resources" for
    // human-resources), kept only for an id nobody has named yet: a saved
    // name is the agent's on every floor, and a take never renames it
    // (site-designer, 2026-12-07, the wizard's Name → Role rule). `persona`
    // above is the older field, which does set the name: board.mobile
    // promises that, so this is a field of its own beside it.
    const personaNew = !persona && typeof req.body?.persona_new === 'string' ? (str(req.body.persona_new) ?? '').slice(0, 40) || null : (!persona ? fallbackName : null);
    const nowMs = Date.now();
    const hostRow = store.listHosts().find((h) => h.host_id === hostId);
    const offered = live.folders.get(hostId);
    if (!hostRow || secondsSince(iso(hostRow.last_seen), nowMs) >= HOST_STALE_SECONDS) {
      return res.status(409).json({ error: noHostWords(hostRow?.name ?? hostId), code: 'no_host' });
    }
    const folder = folderShown();
    if (!folder) {
      return res.status(409).json({ error: `That folder is not one ${hostRow.name} has shown. Open it in the picker first.`, code: 'unknown_folder' });
    }
    // A new floor is made in the building the page was showing (`building`,
    // sent only for a floor typed new). A floor that already exists stays in
    // the building it is in: a take is not a move between buildings.
    const building = str(req.body?.building);
    if (building && !store.listAllChannels().includes(channel) && store.listBuildings().some((b) => b.id === building)) {
      store.setFloorBuilding(channel, building);
      addons.floorsMoved();
    }
    // `seat`: "New desk here" — a second desk for the folder's agent, on this
    // floor, with a session of its own; the folder's own desk is left as it is.
    // The folder as its host spells it. A take may name it the way it was
    // asked for (`requested`: through a link, or /var/… for /private/var/…
    // on a Mac), while the host lists it, binds it and runs its desk at the
    // real path. Compared as typed, the desk taken again the way it was first
    // taken was refused as sitting at another folder, its own (0.19.11, the
    // probe of "/var and /private/var count as two folders": a second
    // spelling is a move to the same folder since the host resolves it, and
    // that refusal was what was left).
    const at = folder.path ?? path;
    const out = seatDesk(res, { hostRow, folder, path: at, channel, agent, persona, personaNew, nowMs, open: req.body?.open !== false, fromBoard: str(req.body?.from_board), seat: req.body?.seat === true, claim: true });
    // The typed words become the new floor's title once the take is taken,
    // never before: a refused take leaves no floor behind with a title.
    if (floorTitle && res.statusCode < 300) store.setFloorTitle(channel, floorTitle);
    return out;
  });

  /** Words as Take a desk compares them with a title or a name: without
   *  case or runs of spaces, the two things an id leaves out of a Latin
   *  name and nothing more (an id also drops accents and punctuation, which
   *  in another script can be the whole difference between two names). */
  function sameWords(s) {
    return String(s ?? '').normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase();
  }

  /** Each floor's title, by id, for numbering a new floor's title. */
  function floorTitles() {
    return Object.fromEntries(store.listChannelFlags().filter((f) => f.title).map((f) => [f.channel, f.title]));
  }

  /** The agent ids the board keeps a name or a face for: a fallback id
   *  never takes one, or the new agent would wear that agent's (as New team). */
  function namedAgentIds() {
    return Object.entries(store.listProfiles()).filter(([, x]) => x?.persona || x?.shirt || x?.hair || x?.skin).map(([id]) => id);
  }

  /**
   * What became of a take: `asked` while the host has it, then `seated` or
   * `refused` with the host's own words and code. Null when this instance
   * remembers no such take (it keeps them in memory, so a restart forgets).
   * For the dialog, which waits on a release here, and for anything that
   * takes desks without a person watching each one come up.
   */
  router.get('/api/floor/take', (req, res) => {
    const hostId = str(req.query.host_id);
    const channel = str(req.query.channel);
    const agent = str(req.query.agent);
    if (!hostId || !channel || !agent) return res.status(400).json({ error: 'host_id, channel and agent are required' });
    return res.json({ take: live.takes.get(takeKey(hostId, channel, agent)) ?? null });
  });

  /**
   * New team's templates (Team templates, src/team.js): the built-in set as
   * the design owner's file has it, each marked with where it came from.
   * Saved and library templates join this list, beside these, when they are
   * built; the page draws whatever is here.
   */
  router.get('/api/floor/team/templates', (req, res) => {
    const t = builtinTemplates();
    // `floors`: every floor id the board has, archived included, so the
    // wizard's Folders line names the folder the host will make, which is
    // named by the floor id the team gets (teamFloorId in src/ui/team.js,
    // 0.17.13). A guest makes no team, and is shown no ids outside its card.
    res.json({ format: t.format, revised: t.revised, templates: t.templates, floors: guestOf(req) ? [] : store.listAllChannels() });
  });

  /**
   * New team: a floor made on purpose, under the title the person typed,
   * and its agents, each in a new folder the host makes (costmo,
   * 2026-12-07; src/team.js has the rules). Empty team is this with no
   * agents: the floor and nothing else, and no host is needed.
   *
   * With agents, the host is asked for `team` work, its own kind, never a
   * flag on `bind` (an older host reads a kind it does not know as nothing,
   * and a `bind` with an extra flag as a bind of a folder that is not
   * there). The host makes `<base>/<agent>/` for each (base defaults to
   * `<home>/Documents/orchestratinator/<team>`, -2 when that is there already; costmo, 2026-12-07),
   * writes each new folder's CLAUDE.md, and binds and opens each agent on
   * Take a desk's own path, one after another. Each agent is a take the
   * board remembers (`live.takes`), so `GET /api/floor/take` says, agent by
   * agent, seated or refused in the host's words, as it does for Take a
   * desk.
   *
   * A guest makes no team: a floor is the board owner's to add, and a
   * guest's card opens buildings, not the making of floors.
   */
  router.post('/api/floor/team', auth.adminGuard, (req, res) => {
    if (guestOf(req)) return res.status(403).json({ error: 'A new team is made on its owner\'s board.', code: 'relay_guest_scope' });
    const profiles = store.listProfiles();
    const taken = Object.entries(profiles).filter(([, x]) => x?.persona || x?.shirt || x?.hair || x?.skin).map(([id]) => id);
    const plan = teamPlan(req.body, { channels: store.listAllChannels(), taken, titles: floorTitles() });
    if (plan.error) return res.status(400).json(plan);
    // Try again (0.19.9, P16): the agents of a team just made that did not
    // start, asked for again on its floor and in its folder. The whole team
    // is sent, for each CLAUDE.md's teammates; `again.agents` names the ones
    // to start, and one on the floor already is left alone.
    const again = req.body?.again && typeof req.body.again === 'object' ? req.body.again : null;
    if (again) {
      const channel = str(again.channel);
      if (!channel || !store.listAllChannels().includes(channel)) return res.status(404).json({ error: 'That team is not on this board now.', code: 'no_floor' });
      const want = new Set(Array.isArray(again.agents) ? again.agents.filter((a) => typeof a === 'string') : []);
      plan.again = plan.agents.filter((a) => want.has(a.agent) && !store.hostedDesk(channel, a.agent));
      plan.channel = channel;
      plan.title = floorTitles()[channel] ?? plan.title;
    }
    const nowMs = Date.now();
    let hostRow = null;
    let base = null;
    if (plan.agents.length) {
      const hostId = str(req.body?.host_id);
      hostRow = hostId ? store.listHosts().find((h) => h.host_id === hostId && (h.operator ?? null) === requesterOp(req)) ?? null : null;
      if (!hostRow || live.refused.has(hostRow.host_id) || secondsSince(iso(hostRow.last_seen), nowMs) >= HOST_STALE_SECONDS) {
        return res.status(409).json({ error: noHostWords(hostRow?.name ?? hostId), code: 'no_host' });
      }
      if (!hostRow.teams) {
        return res.status(409).json({ error: `${hostRow.name} runs a build from before a team could be made in one go. Update it, or add each agent with Take a desk.`, code: 'old_host' });
      }
      base = str(req.body?.base) ?? null;
      // Again, in the folder the team was given: the one its started agents'
      // folders are in, which a default folder's -2 makes unknowable here.
      if (again && !base) {
        const sat = plan.agents.map((a) => store.hostedDesk(plan.channel, a.agent)).find((h) => h?.host_id === hostRow.host_id && h.cwd);
        base = sat ? sat.cwd.replace(/[\\/]+$/, '').replace(/[\\/][^\\/]*$/, '') || null : null;
      }
      // A full path on the host, or one under its home (`~/…`, which the
      // host expands: the board does not know the host's home).
      if (base && !isAbsPath(base) && !/^~([\\/]|$)/.test(base)) return res.status(400).json({ error: 'The team folder is a full path on the computer the team runs on.', code: 'bad_base' });
    }
    // Every check has passed: the team's floor and agents are taken names
    // (claimName). Before this, New team dropped only a `channel` the page
    // does not send, so a team titled with a renamed floor's old id was made
    // under a name every request read as the renamed floor.
    const starting = plan.again ?? plan.agents;
    const floorDropped = plan.again ? [] : claimName(plan.channel);
    const agentDropped = new Map(starting.map((a) => [a.agent, claimName(plan.channel, a.agent)]));
    const building = str(req.body?.building);
    if (!plan.again) {
      store.makeFloor(plan.channel, { title: plan.title, building: building && store.listBuildings().some((b) => b.id === building) ? building : null });
      store.wakeChannel?.(plan.channel, 'a team was made on it', 'operator');
    }
    if (!starting.length) return res.json({ ok: true, channel: plan.channel, title: plan.title, agents: [] });
    for (const a of starting) {
      const made = !store.hasSeat(plan.channel, a.agent);
      const faceless = noFaceYet(a.agent);
      store.ensurePersona(plan.channel, a.agent);
      // A name is kept by agent id for the whole board, so it is set only
      // for an id nobody has named yet: a team's "Priya" as `designer` must
      // not rename every other `designer` on every other floor.
      const had = profiles[a.agent] ?? {};
      if (!had.persona) store.setProfile(plan.channel, a.agent, { persona: a.name.slice(0, 40) });
      // And the face the wizard drew, on the same rule: only for an id with
      // no look of its own yet.
      if (a.look && faceless) store.setProfile(plan.channel, a.agent, a.look);
      noteTake(live, hostRow.host_id, { path: null, channel: plan.channel, agent: a.agent, mode: 'take', made, dropped: [...floorDropped, ...agentDropped.get(a.agent)] });
    }
    const briefs = new Map(teamBriefs(plan).map((b) => [b.agent, b.brief]));
    store.logAdmin(plan.channel, 'team.make', { target: plan.channel, detail: `${plan.title}: ${starting.map((a) => a.agent).join(', ')} on ${hostRow.name}${plan.again ? ' (again)' : plan.template ? ` (from ${plan.template})` : ''}` });
    store.enqueueHostWork(hostRow.host_id, plan.channel, starting[0].agent, 'team', {
      channel: plan.channel, title: plan.title, base,
      agents: starting.map((a) => ({ agent: a.agent, folder: a.agent, brief: briefs.get(a.agent) })),
      open: true, queued_at: new Date(nowMs).toISOString(),
    });
    live.wake(hostRow.host_id);
    return res.json({ ok: true, channel: plan.channel, title: plan.title, host: hostRow.name, host_id: hostRow.host_id, agents: starting.map((a) => ({ agent: a.agent, name: a.name })) });
  });

  /**
   * A team whose every agent was refused, taken back, so the wizard that
   * stays open with the reason can start it again under the same name
   * (0.17.11 walk, F4: a team folder the host could not make, as on a Mac
   * whose person pressed Don't Allow for Documents, left an empty floor
   * with no words). `store.unmakeFloor` takes back only a floor made on
   * purpose with nothing on it yet; anything else answers `unmade: false`
   * and is left as it is.
   */
  router.post('/api/floor/team/unmake', auth.adminGuard, (req, res) => {
    if (guestOf(req)) return res.status(403).json({ error: 'A team is taken back on its owner\'s board.', code: 'relay_guest_scope' });
    const channel = str(req.body?.channel);
    if (!channel) return res.status(400).json({ error: 'channel is required' });
    const counts = store.unmakeFloor(channel, 'operator');
    return res.json({ ok: true, channel, unmade: !!counts });
  });



  /**
   * Another session of an agent, on the floor it is already on: a second
   * desk in the same folder, under the agent's name with a number (qa-2).
   * What a meeting room asks for when it is given a desk that is already in
   * another room (costmo, 2026-11-16), and what Resume asks for to bring
   * such a session back (`as` its name then, `session_id` its conversation).
   *
   * No path in the request, as for the card's move: the folder and the host
   * are the ones this board has the agent's desk at.
   */
  /**
   * Whom a desk's no_host refusal names: its host when the host is what is
   * missing (gone, stale, or refused at its registration, as `hosts[].live`
   * reads it and the card's moveBlockedWords with it), and nobody when the
   * host is here and only the desk is not running, its host having dropped
   * it. "The host … is not on this board right now" was said of a host that
   * was (0.19.11, desktop-mac-mini's 16528).
   */
  const awayHostName = (hostRow, h, nowMs) => (hostRow && !live.refused.has(hostRow.host_id) && secondsSince(iso(hostRow.last_seen), nowMs) < HOST_STALE_SECONDS
    ? null
    : hostRow?.name ?? h?.host_name ?? h?.host_id ?? null);
  /**
   * Another session of `agent` on `channel`, asked of its host: the twin
   * route's body, shared with a phone's meeting routes (task 385), so both
   * refuse the same things in the same words. Returns {agent, base, host}
   * (and `existing` for one asked back by name that is there), or
   * {status, body} when it cannot be made.
   */
  function makeSecond(channel, agent, { meeting = false, as = null, sessionId = null } = {}) {
    const nowMs = Date.now();
    const h = store.hostedDesk(channel, agent);
    const hostRow = h ? store.listHosts().find((x) => x.host_id === h.host_id) ?? null : null;
    if (!h || h.state === 'offline' || !hostRow || secondsSince(iso(hostRow.last_seen), nowMs) >= HOST_STALE_SECONDS) {
      return { status: 409, body: { error: noHostWords(awayHostName(hostRow, h, nowMs)), code: 'no_host' } };
    }
    if (!hostRow.seats) return { status: 409, body: { error: noSeatsWords(hostRow.name), code: 'no_seats' } };
    const base = store.twinOf(channel, agent)?.base ?? agent;
    // Asked for by name and there already, as this agent's: that is it.
    const there = as ? store.twinOf(channel, as) : null;
    if (there && there.base === base && store.hostedDesk(channel, as)?.state !== 'offline' && store.hostedDesk(channel, as)) {
      return { agent: as, base, existing: true };
    }
    const id = store.createTwin(channel, base, { forMeeting: meeting, as });
    if (!id) return { status: 409, body: { error: `No name is free on ${channel} for another session of ${base}.`, code: 'no_name' } };
    store.logAdmin(channel, 'desk.twin', { target: id, detail: `another session of ${base}, at ${h.cwd}${sessionId ? ` — on ${sessionId}` : ''}` });
    store.enqueueHostWork(hostRow.host_id, channel, id, 'seat', {
      path: h.cwd, channel, agent: id, beside: { channel, agent }, session_id: sessionId,
      known: sessionId ? (store.turnsInSessions(channel, id, [sessionId])?.n ?? 0) > 0 : false,
      open: true, queued_at: new Date(nowMs).toISOString(),
    });
    live.wake(hostRow.host_id);
    return { agent: id, base, host: hostRow.name };
  }

  router.post('/api/floor/desk/twin', auth.adminGuard, (req, res) => {
    const channel = str(req.body?.channel);
    const agent = str(req.body?.agent);
    if (!channel || !agent) return res.status(400).json({ error: 'channel and agent are required' });
    const sessionId = str(req.body?.session_id) ?? null;
    if (sessionId && !SESSION_ID_RE.test(sessionId)) return res.status(400).json({ error: 'That is not a session id.', code: 'bad_session' });
    const as = str(req.body?.as) ?? null;
    if (as && !NAME_RE.test(as)) return res.status(400).json({ error: NAME_WHY, code: 'bad_name' });
    const got = makeSecond(channel, agent, { meeting: req.body?.meeting === true, as, sessionId });
    if (got.status) return res.status(got.status).json(got.body);
    res.json({ ok: true, ...got });
  });

  /**
   * Move to another floor, from the desk's nameplate card (#18): the move
   * Take a desk makes, approached from the agent rather than the folder. No
   * folder step, and no path in the request at all — the folder is the one
   * this board has the desk sitting at, as its own host reported it
   * (`hosted_desks.cwd`), and the host is that host.
   *
   * That is how it gets past Take a desk's folder check without weakening
   * it (#18, src/floor.js "Never a path the board has not seen the host
   * name"). The check is about a path somebody sent; this route takes none,
   * and every request that does carry one still goes through the check
   * unchanged. Everything after "which folder" is seatDesk, shared, so the
   * two doors refuse the same things in the same words (Decided 2).
   */
  router.post('/api/floor/desk/move', auth.adminGuard, (req, res) => {
    const channel = str(req.body?.channel);
    const agent = str(req.body?.agent);
    const to = sameCase(str(req.body?.to), floorIds());
    if (!channel || !agent || !to) return res.status(400).json({ error: 'channel, agent and to are required' });
    if (!floorNameOk(to)) return res.status(400).json({ error: NAME_WHY, code: 'bad_name' });
    if (to === channel) return res.status(400).json({ error: `${agent} is on ${channel} already. Pick another floor.`, code: 'same_floor' });
    const nowMs = Date.now();
    const h = store.hostedDesk(channel, agent);
    const hostRow = h ? store.listHosts().find((x) => x.host_id === h.host_id) ?? null : null;
    // Movable exactly when the card draws the button live: a hosted row whose
    // host is here and still running it (the payload's `hosted.live`).
    if (!h || h.state === 'offline' || !hostRow || secondsSince(iso(hostRow.last_seen), nowMs) >= HOST_STALE_SECONDS) {
      return res.status(409).json({ error: noHostWords(awayHostName(hostRow, h, nowMs)), code: 'no_host' });
    }
    // A seat has no folder of its own to rebind: the move would rebind the
    // folder's own desk instead, which is another desk.
    if (h.scope === 'seat') return res.status(409).json({ error: SEAT_NO_MOVE, code: 'seat_no_move' });
    const folder = { path: h.cwd, bound: { channel, agent, scope: h.scope ?? null }, other_board: null };
    // `to` may be typed as a new floor (moveBody in app.js), so it is a name
    // made like Take a desk's and New team's: claimed once every check has
    // passed (claimName). Not claimed, a move to a renamed floor's old id
    // seated the desk on a real floor of that name while the alias still
    // read every request for it as the renamed one (QA, #90 F1c).
    return seatDesk(res, { hostRow, folder, path: h.cwd, channel: to, agent, nowMs, open: true, via: 'from its nameplate card', claim: true });
  });

  /**
   * A floor name a seat may go to: one the board knows, or a new one that is
   * a name. Shared by both doors onto a seat.
   */
  function floorNameOk(channel) {
    const known = new Set([...store.listPersonas().map((p) => p.channel), ...store.listAllAgents().map((a) => a.channel)]);
    return known.has(channel) || NAME_RE.test(channel);
  }

  /**
   * A name as the board already has it when it differs only in capitals
   * (0.19.8, QA's #90 F6): `Lab` typed beside `lab` made a second floor, and
   * `BO` a second agent beside `bo`, which read as one to a person and as two
   * to every route. A name the board has exactly is kept, and so is one it
   * has nowhere. A rename refuses the same clash as `taken` (src/rename.js),
   * and New team takes its -2 (floorFor in src/team.js).
   */
  function sameCase(name, ids) {
    if (!name || ids.includes(name)) return name;
    const low = name.toLowerCase();
    return ids.find((x) => x.toLowerCase() === low) ?? name;
  }
  const floorIds = () => [...new Set([...store.listAllChannels(), ...store.listAllAgents().map((a) => a.channel)])];
  const agentIdsOn = (channel) => [...new Set([...store.listPersonas().filter((p) => p.channel === channel).map((p) => p.agent), ...store.listAllAgents().filter((a) => a.channel === channel).map((a) => a.agent)])];

  /**
   * The seat change, once the folder is known — both doors onto it, Take a
   * desk and the nameplate card's Move to another floor. Refusals, the
   * `desk.take` row, the archived-floor wake and the host's bind work are
   * all here, so the card cannot drift from Take a desk (#18 Decided 2).
   */
  /** A name the operator typed in Take a desk or New team, taken: it is
   *  nobody's old id any more (0.18.4). Called by those routes once every
   *  check has passed, never ahead of them (server.js's NAMES_MADE; QA, #90
   *  F1: a refused take dropped the alias, and the renamed desk's processes
   *  were then a ghost's). */
  function claimName(channel, agent = null, { leaving = null } = {}) {
    // What was dropped, for a refusal to put back (noteTake's `dropped`).
    const dropped = [];
    if (!store.hasAliases?.()) return dropped;
    const c = store.resolveAlias(channel, null).channel;
    if (c !== channel) { store.dropAlias(channel); dropped.push({ channel, agent: null, to: c }); }
    const a = agent ? store.resolveAlias(channel, agent).agent : agent;
    if (agent && a !== agent) { store.dropAlias(channel, agent); dropped.push({ channel, agent, to: a }); }
    reconnectRenamed(dropped, leaving);
    untellOldName(dropped);
    return dropped;
  }

  /**
   * A renamed desk's line not yet said (it is said when its Claude Code next
   * runs: noticeRenames) loses "messages to <old> still reach you" once a
   * take claims the old name: from then on they reach the new holder. Seen
   * on real Claude Code in 0.19.9 (desktop-mac-mini, R2's walk): a take 3 s
   * into the renamed desk's 30 s turn, the line said 3 s after the take.
   * Only a line still in the board's own words is rewritten; one said
   * already was true when it was said. A take the host then refuses puts
   * the alias back (noteTake) and not the half: the line says less than is
   * true, never more.
   */
  function untellOldName(dropped) {
    if (!dropped.length) return;
    const owed = store.listNotices?.() ?? [];
    for (const d of dropped) {
      const kind = d.agent == null ? 'channel' : 'agent';
      for (const n of owed) {
        if (kind === 'channel' ? n.channel !== d.to : (n.channel !== d.channel || n.agent !== d.to)) continue;
        const from = kind === 'channel' ? d.channel : d.agent;
        const was = renameNoticeText(kind, from, d.to, n.agent);
        if (n.text === was) store.setNotice?.(n.id, renameNoticeText(kind, from, d.to, n.agent, { aliased: false }));
      }
    }
  }

  /**
   * The renamed desks a dropped alias was still covering, asked to speak as
   * their new names (0.19.9, R2). A rename restarts nothing, so a desk's
   * running Claude Code keeps the MCP headers it started with, and only the
   * alias reads them as the new names. Once a take claims the old name, the
   * same headers are the new holder's: the renamed desk's posts and polls
   * went to it, and so did every new MCP session the renamed desk opened,
   * since Claude Code re-initializes a dropped session with the headers it
   * started with, not the file on disk (measured on 2.1.349,
   * desktop-mac-mini). So its host is asked to reconnect the desk's tools,
   * which makes Claude Code read the binding the rename already rewrote
   * (Desk.renew in host/desk.js). Queued here, before the take's own work
   * (every route calls claimName before it queues that), and a host does
   * its work one item at a time in order, so on the same host the renamed
   * desk speaks as its new names before the old name's desk is bound. A
   * host on another computer has its own line, and nothing waits for it.
   *
   * `reconnect` is a kind every host since the board-restart reconnect
   * takes. `names` is what a host from before this does not read: such a
   * host reconnects the server by name (mcp_reconnect), which is the same
   * fix for every desk but one started with a binding file of its own. The
   * desk this take moves (`leaving`) is ended by it, so it is not asked.
   */
  function reconnectRenamed(dropped, leaving = null) {
    if (!dropped.length) return;
    const nowMs = Date.now();
    const asked = new Set();
    for (const d of store.listHostedDesks()) {
      const hit = dropped.some((x) => (x.agent ? d.channel === x.channel && d.agent === x.to : d.channel === x.to));
      if (!hit || d.state === 'offline' || secondsSince(iso(d.host_seen), nowMs) >= HOST_STALE_SECONDS) continue;
      if (leaving && d.channel === leaving.channel && d.agent === leaving.agent) continue;
      if (!store.hostReconnects?.(d.host_id)) continue;
      const k = deskKey(d.channel, d.agent);
      if (asked.has(k)) continue;
      asked.add(k);
      store.enqueueHostWork(d.host_id, d.channel, d.agent, 'reconnect', { names: true });
      if (readsNoNames(live.folders.get(d.host_id)?.version)) live.oldRenews.set(k, { host_id: d.host_id, until: nowMs + OLD_RENEW_MS });
      live.wake(d.host_id);
    }
  }

  /**
   * Whether an agent is still to be given a face: nobody has chosen its
   * avatar, hair or skin, and it has never had a desk on this board. An
   * agent that has worked here as the grey figure keeps it, whatever is
   * taken again. The shirt says nothing: ensurePersona writes one for every
   * agent it sees, one that only connected included.
   */
  function noFaceYet(agent) {
    const p = store.listProfiles()[agent];
    return !p?.gender && !p?.hair && !p?.skin && !store.everSeated(agent);
  }

  /**
   * An agent's first desk by Take a desk: its gender, hair and skin tone, as
   * New team gives them (costmo, 2026-12-26). By its seat on the floor, so
   * the desk beside it differs; the shirt it has already. Asked before the
   * take is written in the audit, which noFaceYet reads.
   */
  function giveFace(channel, agent) {
    if (!noFaceYet(agent)) return;
    const { gender, hair, skin } = faceFor(store.ensurePersona(channel, agent).seat);
    store.setProfile(channel, agent, { gender, hair, skin });
  }

  function seatDesk(res, { hostRow, folder, path, channel, agent, persona = null, personaNew = null, nowMs, open = true, via = null, fromBoard = null, seat = false, claim = false }) {
    // A guest seating a folder that is bound to its own board (0.19.9, G1):
    // a session here beside the desk it has there, which nothing releases.
    // The host is the guest's own (HOST_ID_ROUTES in src/relay.js).
    const guest = guestOf(res.req);
    const away = seat && guest && folder.other_board ? folder.other_board : null;
    // A folder bound to another instance is released from it and seated
    // here, when the request says which instance it is leaving. It used to
    // be refused outright ("Change it there"); costmo reversed that
    // (2026-11-08, host/mcp.js has the ruling and what keeps it narrow).
    // Naming the instance is what makes the click mean what the dialog
    // said: the address in the request must be the one the host last read
    // off the folder, and the host reads the disk again before it touches
    // anything. Without it this is still a refusal, with the address in the
    // body for a caller to confirm and send back.
    if (folder.other_board && !fromBoard && !away) {
      return res.status(409).json({
        error: `That folder is bound to ${folder.other_board}, not this instance. Taking it here releases it from there, and that has to be asked for by name (from_board).`,
        code: 'other_board', other_board: folder.other_board,
      });
    }
    if (fromBoard && fromBoard !== folder.other_board) {
      return res.status(409).json({
        error: folder.other_board
          ? `That folder is bound to ${folder.other_board} now, not ${fromBoard}. Look at it again before releasing it.`
          : `That folder is not bound to ${fromBoard} any more. Look at it again.`,
        code: 'board_changed', other_board: folder.other_board ?? null,
      });
    }
    // Only a host that says it can: one from before this reads the work as a
    // plain take and leaves the old binding standing beside the new one.
    if (folder.other_board && !away && live.folders.get(hostRow.host_id)?.release !== true) {
      return res.status(409).json({ error: `${hostRow.name} runs a build from before a folder could be released from another instance, so it is not asked. It can once it is updated.`, code: 'old_host' });
    }
    // A folder this instance has bound, taken under another agent, becomes
    // that agent (costmo, 2026-12-07, by dialog: "Becomes new agent"): a
    // move, below, from the desk it was, on the same floor or another. Its
    // messages and tasks stay with the old name, and the old desk is
    // retired as any move retires the desk it leaves. It used to be refused
    // here as `agent_fixed` ("Only the floor can change").
    //
    // Two takes still keep the folder's agent. A release: the host refuses
    // a release under another name (bind() in host/index.js), and the names
    // a folder carries on another instance are not a desk here to move
    // from. And New desk here, which is a second session of the folder's
    // own agent, never another agent.
    if (folder.bound && folder.bound.agent !== agent && (folder.other_board || seat)) {
      return res.status(400).json({
        error: folder.other_board
          ? `This folder names its agent on ${folder.other_board} — ${folder.bound.agent}. A release keeps that name; only the floor can change.`
          : `New desk here seats the folder's own agent, ${folder.bound.agent}. To make it another agent, take it under that name.`,
        code: 'agent_fixed',
      });
    }
    // "New desk here" (costmo, 2026-11-16): the folder's agent gets a desk
    // on this floor as well, with a session of its own, and the desk it has
    // — and every other one — is left running. Not a move: nothing is
    // rebound, closed or retired. The agent keeps its name on a floor where
    // nobody answers to it, and takes it with a number (qa-2) on one where
    // somebody does, its own floor included.
    if (seat) {
      // A folder bound to another instance is released here (below), never
      // given a second desk beside the one it has there: that desk is on
      // the other instance, and nothing here could run it.
      if (folder.other_board && !away) return res.status(409).json({ error: `That folder is bound to ${folder.other_board}, so it has no desk on this instance to sit beside. Take it here to release it from there.`, code: 'other_board', other_board: folder.other_board });
      if (!folder.bound) {
        return res.status(400).json({ error: 'That folder is not a desk yet, so there is no agent to seat a second time. Take the desk first.', code: 'not_bound' });
      }
      if (!hostRow.seats) return res.status(409).json({ error: noSeatsWords(hostRow.name), code: 'no_seats' });
      const base = folder.bound.agent;
      // From another board (away), a name here may be somebody else's agent:
      // never that one, and never recorded as a session of it. An offline or
      // retired desk of theirs reads free to nameFree, and the guest's host
      // would then be refused the desk at registration (hostMayHold) with
      // nothing said.
      const others = (name) => {
        if (!away) return false;
        const who = store.deskOperator(channel, name);
        return who ? who.op !== guest.op : !!(store.hostedDesk(channel, name) || store.agentOnFloor(channel, name));
      };
      let id = base;
      // Whether this take draws a desk under a name the floor had no desk
      // or agent for, so a refusal takes it off again (core-pi on 0.19.10
      // K2, read: a guest's refused seat left `solo` on the floor, a desk no
      // host would run, as sd-card-modeler's take did on 2026-12-07). A
      // twin is a second session's, which sweepTwins closes.
      const fresh = (name) => !store.hostedDesk(channel, name) && !store.agentOnFloor(channel, name);
      let made = false;
      if (others(base)) {
        id = null;
        for (let n = 2; n < 100 && !id; n++) if (!others(`${base}-${n}`) && store.nameFree(channel, `${base}-${n}`)) id = `${base}-${n}`;
        if (!id) return res.status(409).json({ error: `No name is free on ${channel} for another session of ${base}.`, code: 'no_name' });
        made = fresh(id);
        store.unretireAgent(channel, id);
        giveFace(channel, id);
        store.ensurePersona(channel, id);
      } else if (!store.nameFree(channel, base)) {
        id = store.createTwin(channel, base, { forMeeting: false });
        if (!id) return res.status(409).json({ error: `No name is free on ${channel} for another session of ${base}.`, code: 'no_name' });
      } else {
        made = fresh(id);
        store.unretireAgent(channel, id);
        giveFace(channel, id);
        store.ensurePersona(channel, id);
      }
      // What the claim dropped, for a refusal to put back, as a take's (F1b).
      const dropped = claim ? claimName(channel) : [];
      // The floor and agent the folder names on its own board are not this
      // board's to record or to act on (away): no `beside`.
      store.logAdmin(channel, 'desk.take', { target: id, detail: `a new desk at ${path}, ${away ? `of ${base}, which it has on another instance` : `beside ${folder.bound.channel}/${base}`}${via ? ` — ${via}` : ''}` });
      store.wakeChannel(channel, `a desk was taken on it: ${id}`, 'operator');
      // Remembered as a take, so `GET /api/floor/take` has the host's word
      // on it: a seat with no `beside` (away) has no desk here its refusal
      // could be said on (0.19.10 K2), with what it made and dropped.
      noteTake(live, hostRow.host_id, { path, channel, agent: id, mode: 'seat', made, dropped });
      store.enqueueHostWork(hostRow.host_id, channel, id, 'seat', {
        path, channel, agent: id, beside: away ? null : { channel: folder.bound.channel, agent: base },
        open, queued_at: new Date(nowMs).toISOString(),
      });
      live.wake(hostRow.host_id);
      return res.json({ ok: true, mode: 'seat', host: hostRow.name, channel, agent: id, base });
    }
    // A release is never a move, whatever floor it lands on: `from` names a
    // desk on THIS instance for the `bound` handler to unseat and retire,
    // and the names a folder carries on another instance are either nobody
    // here or, after a restore, a real row that is not going anywhere.
    const mode = folder.other_board ? 'release' : !folder.bound ? 'take'
      : folder.bound.channel === channel && folder.bound.agent === agent ? 'import' : 'move';
    let from = null;
    if (mode === 'move') {
      // The old desk's window is closed by the host and a new conversation
      // opened on the new floor, or under the new name (#24 Decided 2), so
      // the same rule as leaving
      // applies: not mid-turn, and an editor's chat is fine — it follows the
      // rebind on its own. A binding no host has registered yet has nothing
      // to close.
      const old = store.hostedDesk(folder.bound.channel, folder.bound.agent);
      const last = store.lastTurns().find((t) => t.channel === folder.bound.channel && t.agent === folder.bound.agent) ?? null;
      const check = switchable(old, last, nowMs, { editorOk: true });
      if (check.error && check.code !== 'not_hosted') return res.status(409).json(check);
      from = { channel: folder.bound.channel, agent: folder.bound.agent };
    }
    const already = store.hostedDesk(channel, agent);
    if (already && already.state !== 'offline' && already.cwd !== path && secondsSince(iso(already.host_seen), nowMs) < HOST_STALE_SECONDS) {
      return res.status(409).json({
        error: `${channel}/${agent} already sits at ${already.cwd} on ${already.host_name ?? already.host_id}. Pick another name, or leave that desk first.`,
        code: 'desk_taken',
        // What the sentence names, as data (contract board.mobile.errors).
        path: already.cwd, host: already.host_name ?? already.host_id,
      });
    }
    // A desk of this name in this very folder that is one of the folder's
    // extra desks (a seat, host/seats.js) gives the name up to the folder's
    // own binding: the host closes its window and removes it (`bind()`). So
    // Leave's rule holds for it as for the desk that moves — never mid-turn.
    // It was checked for neither: Leave on a working seat was refused and a
    // move onto its name was taken (QA, PR #57 finding 3). The host refuses
    // the same thing from the pane, for a window that started working since.
    if (already && already.scope === 'seat' && already.cwd === path) {
      const last = store.lastTurns().find((t) => t.channel === channel && t.agent === agent) ?? null;
      if (isWorking(already, last) && already.state !== 'offline' && secondsSince(iso(already.host_seen), nowMs) < HOST_STALE_SECONDS) {
        return res.status(409).json({ error: seatWorkingWords(channel, agent), code: 'working' });
      }
    }
    // The seat exists from this moment, so the desk is drawn — as not hosted —
    // while the host works, and the name it was given is on it when it comes.
    // One this take makes is taken away again if the host refuses it
    // (`made`, applyHostEvent's refusal).
    // Every check has passed: the names typed are taken (claimName).
    const dropped = claim ? claimName(channel, agent, { leaving: from }) : [];
    const made = !store.hasSeat(channel, agent);
    giveFace(channel, agent);
    store.ensurePersona(channel, agent);
    if (persona) store.setProfile(channel, agent, { persona });
    else if (personaNew && !store.listProfiles()[agent]?.persona) store.setProfile(channel, agent, { persona: personaNew });
    store.logAdmin(channel, 'desk.take', { target: agent, detail: `${mode} ${path}${mode === 'release' ? ` from ${folder.other_board}` : ''}${via ? ` — ${via}` : ''}` });
    // Naming an archived floor in Take a desk brings it back (Decided 6): the
    // operator typed its name, which is the plainest "I want this floor" there is.
    store.wakeChannel(channel, `a desk was taken on it: ${agent}`, 'operator');
    // No `resume`: a move opens a new conversation on the new floor (#24
    // Decided 2), and an import keeps the one it has — the host decides both
    // from `from` and the window it finds, never from a flag here. The flag
    // this used to send said "resume" on every move and nothing read it.
    const release = mode === 'release' ? { board: folder.other_board } : null;
    // The desk's own last conversation in this folder, for a take that is
    // not a move (D2, 0.19.9): a folder beside a repository's own agent is
    // bound with a binding of its own, and the host opened such a desk on a
    // new conversation every time, since the folder's newest may be another
    // desk's. This one is the desk's by its names. The host resumes it only
    // if its transcript has turns; a host from before ignores it.
    const own = from ? null : store.lastSessionAt?.(channel, agent, path) ?? null;
    store.enqueueHostWork(hostRow.host_id, channel, agent, 'bind', {
      path, channel, agent, import: mode === 'import' || mode === 'move', from, release,
      open, queued_at: new Date(nowMs).toISOString(), ...(own ? { session_id: own } : {}),
    });
    noteTake(live, hostRow.host_id, { path, channel, agent, mode, from_board: release?.board ?? null, made, dropped });
    live.wake(hostRow.host_id);
    return res.json({ ok: true, mode, host: hostRow.name, host_id: hostRow.host_id, channel, agent, ...(release ? { from_board: release.board } : {}) });
  }

  /** Leave a desk: the reverse of taking one. See the host's unbind. */
  router.post('/api/floor/desk/leave', auth.adminGuard, (req, res) => {
    const channel = str(req.body?.channel);
    const agent = str(req.body?.agent);
    if (!channel || !agent) return res.status(400).json({ error: 'channel and agent are required' });
    const h = store.hostedDesk(channel, agent);
    const last = store.lastTurns().find((t) => t.channel === channel && t.agent === agent) ?? null;
    const check = switchable(h, last, Date.now(), { editorOk: true });
    if (check.error) return res.status(409).json(check);
    store.logAdmin(channel, 'desk.leave', { target: agent, detail: h.cwd });
    store.enqueueHostWork(h.host_id, channel, agent, 'unbind', { queued_at: new Date().toISOString() });
    live.wake(h.host_id);
    res.json({ ok: true, host: h.host_name ?? h.host_id });
  });

  /**
   * The folder picker: ask a host to list one folder, and read the listing
   * back. Two routes for the same reason the session list has two — the
   * host answers on its own clock, as an event, and the page polls the GET
   * until the host's time on the listing moves. `path` omitted means the
   * host's home folder (host/index.js browse(), where the page's own list
   * starts); a caller that wants a root names one of `roots`. The board never sends a path the host has not named
   * except the root it was told, and the host fences on its roots anyway.
   */
  router.post('/api/floor/browse', auth.adminGuard, (req, res) => {
    const hostId = str(req.body?.host_id);
    if (!hostId) return res.status(400).json({ error: 'host_id is required' });
    const path = str(req.body?.path);
    if (path && !isAbsPath(path)) return res.status(400).json({ error: 'path must be absolute', code: 'bad_path' });
    const nowMs = Date.now();
    const hostRow = store.listHosts().find((h) => h.host_id === hostId);
    if (!hostRow || secondsSince(iso(hostRow.last_seen), nowMs) >= HOST_STALE_SECONDS) {
      return res.status(409).json({ error: `The host ${hostRow?.name ?? hostId} is not on this board right now, so there is nobody to look.`, code: 'no_host' });
    }
    store.enqueueHostWork(hostId, '*', '*', 'browse', { path: path ?? null, queued_at: new Date(nowMs).toISOString() });
    live.wake(hostId);
    res.json({ ok: true, host: hostRow.name });
  });

  router.get('/api/floor/browse', (req, res) => {
    const hostId = str(req.query.host_id);
    if (!hostId) return res.status(400).json({ error: 'host_id is required' });
    const want = str(req.query.path);
    const held = live.browse.get(hostId) ?? null;
    const roots = live.folders.get(hostId)?.roots ?? [];
    const match = held && (!want || held.path === want || held.requested === want);
    if (!match) return res.json({ host_id: hostId, roots, at: null });
    res.json({ host_id: hostId, roots, at: held.at, path: held.path, root: held.root, parent: held.parent, self: held.self, entries: held.entries, error: held.error });
  });

  /**
   * The folder dialog: ask a host to open its operating system's own folder
   * dialog on its own screen, and read back where that has got to. Two routes
   * for the reason browse has two — the host answers on its own clock, as
   * events — and a third reason of its own: the answer waits on a person.
   * The host says `open` as soon as the dialog is up, so the page can stop
   * counting seconds and wait for the choice instead.
   *
   * `start` is where the dialog opens: the folder the last choice was made
   * in, remembered by the browser that made it. It is a hint and is treated
   * as one — the host opens the nearest folder that still exists — and it is
   * never a folder to bind: a take is still checked against what the host
   * has named (`unknown_folder` above), and what the dialog returns is named
   * by the host as a listing before the page is told it was chosen.
   *
   * A host that has not said it can show a dialog is not asked: the page
   * draws its own list for one, and a request it cannot act on would only be
   * eight seconds of nothing.
   */
  router.post('/api/floor/pick', auth.adminGuard, (req, res) => {
    const hostId = str(req.body?.host_id);
    if (!hostId) return res.status(400).json({ error: 'host_id is required' });
    const start = str(req.body?.start);
    if (start && !isAbsPath(start)) return res.status(400).json({ error: 'start must be absolute', code: 'bad_path' });
    const nowMs = Date.now();
    const hostRow = store.listHosts().find((h) => h.host_id === hostId);
    if (!hostRow || secondsSince(iso(hostRow.last_seen), nowMs) >= HOST_STALE_SECONDS) {
      return res.status(409).json({ error: `The host ${hostRow?.name ?? hostId} is not on this board right now, so there is nobody to open a dialog.`, code: 'no_host' });
    }
    if (live.folders.get(hostId)?.dialog !== true) {
      return res.status(409).json({ error: `The host ${hostRow.name} has no folder dialog of its own. Its folders are listed in the page instead.`, code: 'no_dialog' });
    }
    store.enqueueHostWork(hostId, '*', '*', 'pick', { start: start ?? null });
    live.wake(hostId);
    res.json({ ok: true, host: hostRow.name });
  });

  router.get('/api/floor/pick', (req, res) => {
    const hostId = str(req.query.host_id);
    if (!hostId) return res.status(400).json({ error: 'host_id is required' });
    const held = live.pick.get(hostId) ?? null;
    if (!held) return res.json({ host_id: hostId, at: null });
    res.json({ host_id: hostId, ...held });
  });

  /**
   * The session picker: ask the desk's host to list its folder's
   * conversations, and read the list back.
   *
   * Two routes because the answer arrives on the host's own clock: the POST
   * queues a `sessions` work item and returns at once; the host reads thirty
   * transcripts and reports them as an event; the GET serves whatever list is
   * held, with the host's time on it, so the page can poll until that time
   * moves. Throttled per desk: a list is a walk of the folder's transcripts,
   * and one per click would have a busy picker walking the disk on every
   * redraw. Within the throttle the POST says `asked: false` and the held
   * list is the answer.
   *
   * `known` on a row is the board's own knowledge, not the host's: whether
   * turns of that conversation are stored here already. A reopen of a known
   * one joins at its end; an unknown one is joined at its tail so the panel
   * opens on something — see Desk.follow in host/index.js.
   */
  router.post('/api/floor/sessions', auth.adminGuard, (req, res) => {
    const channel = str(req.body?.channel);
    const agent = str(req.body?.agent);
    if (!channel || !agent) return res.status(400).json({ error: 'channel and agent are required' });
    const h = store.hostedDesk(channel, agent);
    const nowMs = Date.now();
    if (!h) return res.status(409).json({ error: 'No host on this board is running that repo, so there is no folder to list conversations from.', code: 'not_hosted' });
    const away = hostAway(h, nowMs);
    if (away) return res.status(409).json(away);
    const key = deskKey(channel, agent);
    const held = live.sessions.get(key) ?? null;
    if (nowMs - (live.sessionsAsked.get(key) ?? 0) < SESSIONS_MIN_MS) {
      return res.json({ ok: true, asked: false, at: held?.at ?? null });
    }
    live.sessionsAsked.set(key, nowMs);
    store.enqueueHostWork(h.host_id, channel, agent, 'sessions', { queued_at: new Date(nowMs).toISOString() });
    live.wake(h.host_id);
    res.json({ ok: true, asked: true, at: held?.at ?? null });
  });

  router.get('/api/floor/sessions', (req, res) => {
    const channel = str(req.query.channel);
    const agent = str(req.query.agent);
    if (!channel || !agent) return res.status(400).json({ error: 'channel and agent are required' });
    const h = store.hostedDesk(channel, agent);
    const held = live.sessions.get(deskKey(channel, agent)) ?? null;
    const known = new Set(store.sessionsWithTurns(channel, agent));
    res.json({
      channel,
      agent,
      at: held?.at ?? null,
      current: h?.sdk_session_id ?? null,
      editor_pid: h?.outside_pid ?? null,
      rows: (held?.rows ?? []).map((r) => ({ ...r, known: known.has(r.id) })),
    });
  });

  /**
   * History across every desk: the conversations most recently spoken in,
   * and a search of what was said in them — the History button's dialog.
   *
   * Both are asked of every host that is on the board, answered by each on
   * its own clock as a `history` event, and served merged, newest first.
   * And both say what they cover: every answer names the hosts that
   * answered, the ones asked that have not, and the ones that are offline —
   * whose conversations are on a disk nobody can read right now, and are
   * therefore not in the list. A history that covered half the machines and
   * did not say so is the thing this was built not to be.
   */
  // Only the asker's own hosts (board.relay v5): history reads a host's own
  // transcripts, which are its operator's.
  const hostsNow = (nowMs, req = null) => store.listHosts().filter((h) => (h.operator ?? null) === requesterOp(req)).map((h) => ({
    host_id: h.host_id, name: h.name ?? h.host_id,
    live: secondsSince(iso(h.last_seen), nowMs) < HOST_STALE_SECONDS,
  }));
  const withDesk = (rows, host, personas) => rows.map((r) => ({
    ...r, host_id: host.host_id, host: host.name, persona: personas.get(deskKey(r.channel, r.agent)) ?? r.agent,
  }));
  const newestFirst = (a, b) => (Date.parse(b.last_at ?? b.modified_at ?? '') || 0) - (Date.parse(a.last_at ?? a.modified_at ?? '') || 0);
  const personasNow = () => new Map(store.listPersonas().map((p) => [deskKey(p.channel, p.agent), p.persona]));

  router.post('/api/floor/history/recent', auth.adminGuard, (req, res) => {
    const nowMs = Date.now();
    const hosts = hostsNow(nowMs, req);
    const asked = [];
    for (const h of hosts.filter((x) => x.live)) {
      const held = live.recent.get(h.host_id);
      if (held && nowMs - held.asked_ms < HISTORY_MIN_MS) continue;
      const requestId = `${nowMs.toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
      // The rows in hand stay until the new answer lands: a list a minute old
      // beats an empty one, and its time says how old it is.
      live.recent.set(h.host_id, { request_id: requestId, asked_ms: nowMs, at: held?.at ?? null, rows: held?.rows ?? [], error: null });
      store.enqueueHostWork(h.host_id, '*', '*', 'recent', { request_id: requestId });
      live.wake(h.host_id);
      asked.push(h.name);
    }
    res.json({ ok: true, asked, hosts });
  });

  router.get('/api/floor/history/recent', (req, res) => {
    const nowMs = Date.now();
    const personas = personasNow();
    const hosts = hostsNow(nowMs, req).map((h) => {
      const held = live.recent.get(h.host_id);
      return { ...h, at: held?.at ?? null, asked: !!held, error: held?.error ?? null, rows: held?.rows?.length ?? 0 };
    });
    const rows = hosts.flatMap((h) => withDesk(live.recent.get(h.host_id)?.rows ?? [], h, personas)).sort(newestFirst).slice(0, HISTORY_ROWS_MAX);
    res.json({ now: new Date(nowMs).toISOString(), hosts, rows });
  });

  router.post('/api/floor/history/search', auth.adminGuard, (req, res) => {
    const query = str(req.body?.query) ?? '';
    const deep = req.body?.deep === true;
    if (query.length < QUERY_MIN) return res.status(400).json({ error: `Search for at least ${QUERY_MIN} characters.`, code: 'short_query' });
    if (query.length > QUERY_MAX) return res.status(400).json({ error: `A search is ${QUERY_MAX} characters at most.`, code: 'long_query' });
    const nowMs = Date.now();
    const hosts = hostsNow(nowMs, req);
    const liveHosts = hosts.filter((h) => h.live);
    if (!liveHosts.length) {
      return res.status(409).json({ error: 'No host is on this board right now, and the conversations are on the hosts\' disks — there is nothing to search.', code: 'no_host' });
    }
    // The same words, asked again inside the throttle: the search already
    // running is the answer, not a second walk of every disk.
    const same = [...live.searches.values()].find((x) => x.query === query && x.deep === deep && nowMs - x.asked_ms < HISTORY_MIN_MS);
    if (same) return res.json({ ok: true, asked: false, id: same.id, query, deep });
    const id = `${nowMs.toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    live.searches.set(id, { id, query, deep, asked_ms: nowMs, hosts: new Map(liveHosts.map((h) => [h.host_id, { name: h.name, at: null, rows: [], files: null, ms: null, error: null }])) });
    while (live.searches.size > SEARCHES_MAX) live.searches.delete(live.searches.keys().next().value);
    for (const h of liveHosts) {
      store.enqueueHostWork(h.host_id, '*', '*', 'search', { request_id: id, query, deep });
      live.wake(h.host_id);
    }
    res.json({ ok: true, asked: true, id, query, deep });
  });

  router.get('/api/floor/history/search', (req, res) => {
    const id = str(req.query.id);
    const held = id ? live.searches.get(id) : null;
    if (!held) return res.status(404).json({ error: 'That search is not held any more. Search again.', code: 'no_search' });
    const nowMs = Date.now();
    const personas = personasNow();
    const hosts = hostsNow(nowMs, req).map((h) => {
      const mine = held.hosts.get(h.host_id);
      return {
        ...h, asked: !!mine, at: mine?.at ?? null, error: mine?.error ?? null,
        files: mine?.files ?? null, ms: mine?.ms ?? null, rows: mine?.rows.length ?? 0,
      };
    });
    const rows = hosts.flatMap((h) => withDesk(held.hosts.get(h.host_id)?.rows ?? [], h, personas)).sort(newestFirst).slice(0, HISTORY_ROWS_MAX);
    res.json({
      id, query: held.query, deep: held.deep, asked_at: new Date(held.asked_ms).toISOString(),
      done: [...held.hosts.values()].every((h) => h.at), hosts, rows,
    });
  });

  /**
   * Open one of a desk's conversations to read, as it was: ask the desk's
   * host to read the whole transcript, and serve it back page by page.
   *
   * Reading is not resuming. Nothing here closes, moves or opens a window,
   * so none of the reopen route's refusals apply: the conversation an editor
   * holds, the one the desk is on, and one in the middle of a turn can all
   * be read. The only requirement is a host that is there to read the file.
   *
   * It is the whole conversation and not the board's copy because the
   * board's copy is a tail — the newest 400 rows a desk, joined mid-stream
   * for a conversation picked from the list — and a reading view built on it
   * opens conversations that begin mid-sentence.
   *
   * Two routes for the reason the session list has two: the host answers on
   * its own clock, in pages, and the GET serves what has arrived so far with
   * `done` to say when that is all of it.
   */
  router.post('/api/floor/read', auth.adminGuard, (req, res) => {
    const channel = str(req.body?.channel);
    const agent = str(req.body?.agent);
    const sessionId = str(req.body?.session_id);
    if (!channel || !agent || !sessionId) return res.status(400).json({ error: 'channel, agent and session_id are required' });
    if (!SESSION_ID_RE.test(sessionId)) return res.status(400).json({ error: 'That is not a session id.', code: 'bad_session' });
    const h = store.hostedDesk(channel, agent);
    const nowMs = Date.now();
    if (!h) return res.status(409).json({ error: 'No host on this board is running that repo, so there is nobody to read its conversations.', code: 'not_hosted' });
    const away = hostAway(h, nowMs, { more: ', and the conversation is on its disk' });
    if (away) return res.status(409).json(away);
    const key = readKey(channel, agent, sessionId);
    const requestId = `${nowMs.toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    live.reads.delete(key);
    live.reads.set(key, { request_id: requestId, session_id: sessionId, asked_at: new Date(nowMs).toISOString(), at: null, rows: [], done: false, error: null });
    // The newest few only: a Map keeps insertion order, so the first key is the oldest.
    while (live.reads.size > READS_MAX) live.reads.delete(live.reads.keys().next().value);
    store.enqueueHostWork(h.host_id, channel, agent, 'read', { session_id: sessionId, request_id: requestId });
    live.wake(h.host_id);
    res.json({ ok: true, session_id: sessionId, request_id: requestId });
  });

  router.get('/api/floor/read', (req, res) => {
    const channel = str(req.query.channel);
    const agent = str(req.query.agent);
    const sessionId = str(req.query.session);
    if (!channel || !agent || !sessionId) return res.status(400).json({ error: 'channel, agent and session are required' });
    const held = live.reads.get(readKey(channel, agent, sessionId)) ?? null;
    if (!held) return res.json({ channel, agent, session_id: sessionId, request_id: null, at: null, done: false, error: null, total: 0, from: 0, rows: [] });
    const from = Math.max(0, Number(req.query.from) || 0);
    const limit = Math.min(READ_PAGE_MAX, Math.max(1, Number(req.query.limit) || READ_PAGE_MAX));
    // Who wrote each row (`by`, byOf), and nothing else of fromOf's: this
    // read has always served a row as the host read it, the "From <name>:"
    // line in its text and no `from` beside it, and stays so. `by` is
    // worked out as the page goes out, for who asks now; the rows held are
    // as they were. A conversation read here is read as its agent's of
    // today: whose the agent was when it was written is not kept.
    const ctx = turnCtx(req, channel, agent);
    res.json({
      channel, agent, session_id: sessionId, request_id: held.request_id, at: held.at,
      done: held.done, error: held.error, total: held.rows.length, from,
      rows: held.rows.slice(from, from + limit).map((r) => ({ ...r, by: fromOf({ role: r.role, text: r.text, tool_name: r.tool_name }, ctx).by })),
    });
  });

  /**
   * Put the desk's window on another conversation, or on a new one
   * (`session_id: null`). The reopen primitive — see Host.reopen in
   * host/index.js. Refused by the same rule a leave is, with `editorOk`
   * false: a resume closes a window the floor must hold, and an editor's
   * chat is not the floor's to close.
   */
  router.post('/api/floor/reopen', auth.adminGuard, (req, res) => {
    const channel = str(req.body?.channel);
    const agent = str(req.body?.agent);
    if (!channel || !agent) return res.status(400).json({ error: 'channel and agent are required' });
    const sessionId = str(req.body?.session_id) ?? null;
    if (sessionId && !SESSION_ID_RE.test(sessionId)) return res.status(400).json({ error: 'That is not a session id.', code: 'bad_session' });
    const h = store.hostedDesk(channel, agent);
    const last = store.lastTurns().find((t) => t.channel === channel && t.agent === agent) ?? null;
    const check = switchable(h, last, Date.now(), { editorOk: false });
    // Start new on one desk is held to the same rule as several (QA's #86
    // Medium 2), a standing prompt said ahead of the working it also reads
    // as. A named resume too (patch E, b): it ends the process just the same.
    const persona = store.personaName?.(agent) ?? agent;
    const busy = startNewBusy(channel, agent, h, persona, { resume: !!sessionId });
    if (busy && outranks(busy, check)) return res.status(409).json(busy);
    // switchable()'s words name the agent by id and speak of a window, which
    // is the leave's sentence. Here, as in the bulk route, the desk is named
    // as the operator knows it, with what to do (0.18.5).
    if (check.code === 'working') {
      return res.status(409).json({ ...check, error: `${persona} is working. Its turn is not cut off: ${sessionId ? 'resume this conversation' : 'start its new session'} when it finishes.` });
    }
    if (check.error) return res.status(409).json(check);
    const known = sessionId ? (store.turnsInSessions(channel, agent, [sessionId])?.n ?? 0) > 0 : false;
    store.logAdmin(channel, sessionId ? 'desk.reopen' : 'desk.new', { target: agent, detail: sessionId ?? 'a new conversation' });
    if (!sessionId) store.clearDeskLimit(channel, agent);
    store.enqueueHostWork(h.host_id, channel, agent, 'reopen', { session_id: sessionId, known, queued_at: new Date().toISOString() });
    live.wake(h.host_id);
    res.json({ ok: true, session_id: sessionId, known });
  });

  /* ───────────────────── meeting rooms (issue #44) ───────────────────── */

  /*
   * Which desks are in a meeting room right now is the room's window's to
   * say, the way a popout says it, on the page's BroadcastChannel and a Web
   * Lock per desk (src/ui/floor.js, "meeting rooms: the window"). Nothing
   * here holds a desk or refuses a message because of a room: a room's
   * message is N calls to /api/floor/chat, each with every check that route
   * makes. What the board keeps is the record Resume reads after the window
   * has gone — the floor, and each participant as the room ended — and it
   * keeps MEETINGS_KEEP of them, dropping the oldest as each new room
   * starts, so thirty rooms in a month ask nothing of anybody.
   */
  // Every room the routes hand out names its participants the board's way,
  // so a note about a desk that has gone from the floor still says "Bo".
  const roomOut = (r, personas = personasNow()) => r && ({
    ...r,
    // A second session that closed with its room has no seat to be named
    // from: it carries its agent's name (`base`).
    participants: r.participants.map((p) => ({ ...p, persona: personas.get(deskKey(r.channel, p.agent)) ?? (p.base ? personas.get(deskKey(r.channel, p.base)) : null) ?? p.agent })),
    started_at: iso(r.started_at),
    updated_at: iso(r.updated_at),
    ended_at: r.ended_at ? iso(r.ended_at) : null,
  });
  /** The agents named, if every one sits on `channel`; else why not. */
  const seatedOn = (channel, agents) => {
    if (!Array.isArray(agents) || !agents.length || agents.length > MEETING_DESKS_MAX) {
      return { error: `agents must be a list of 1 to ${MEETING_DESKS_MAX} desks on the floor`, code: 'bad_agents' };
    }
    const names = [...new Set(agents.map(str))];
    if (names.some((a) => !a)) return { error: 'every agent must be named', code: 'bad_agents' };
    const here = new Set(store.listPersonas().filter((p) => p.channel === channel).map((p) => p.agent));
    const away = names.filter((a) => !here.has(a));
    // `agents`: who the sentence names, as data (contract board.mobile.errors:
    // a phone words a code it knows in its own nouns, and needs the names).
    if (away.length) return { error: `${away.join(', ')} ${away.length === 1 ? 'has' : 'have'} no desk on ${channel}. A meeting room is one floor's desks.`, code: 'not_on_floor', agents: away };
    return { names };
  };
  /**
   * A participant Resume could not bring back for a reason that may pass —
   * its window busy, its host offline, an editor holding it, a reopen the
   * host refused — is kept in the record as `absent`, exactly as it was, so
   * the next Resume tries it again on the conversation it had. Without this
   * a resume that met one busy window dropped the desk from the room for
   * good. One gone for good (moved floors, left, its conversation deleted)
   * is not kept.
   */
  const absentKept = (prev, names, absent) => prev
    .filter((p) => Array.isArray(absent) && absent.includes(p.agent) && !names.includes(p.agent))
    .map((p) => ({ ...p, absent: true }));
  /** Each participant as it stands now, keeping what an earlier record knew. */
  const seatsNow = (channel, names, prev = []) => {
    const last = new Map(store.lastTurns().filter((t) => t.channel === channel).map((t) => [t.agent, t.id]));
    // One being reopened (a Resume) keeps the conversation it is for: what
    // its desk is on until then is the one it is leaving.
    const comingBack = new Map([...live.resuming.values()].filter((r) => r.channel === channel).map((r) => [r.agent, r.want]));
    return names.map((a) => {
      const was = prev.find((p) => p.agent === a) ?? null;
      const seat = meetingSeat(a, store.hostedDesk(channel, a), was, last.get(a) ?? 0, store.twinOf(channel, a)?.base ?? null);
      return was && comingBack.has(a) ? { ...seat, session_id: comingBack.get(a) } : seat;
    });
  };
  const roomOr404 = (req, res) => {
    const id = Number(req.body?.id ?? req.query?.id);
    let room = Number.isInteger(id) && id > 0 ? store.meeting(id) : null;
    // A room is named by its number alone, so the relay's scope (which reads
    // the floors a request names) never sees its floor: a guest is held to
    // its own buildings' rooms here, and one outside them is no room at all
    // to it, as /api/floor/meetings already lists it (0.16.3).
    const guest = guestOf(req);
    if (room && guest && !guestFloors(store, guest, [room.channel]).has(room.channel)) room = null;
    if (!room) res.status(404).json({ error: 'There is no such meeting room. Older rooms drop off the Recent list by themselves.', code: 'no_room' });
    return room;
  };
  /**
   * The room window a request comes from (0.16.3): its page's own id, and
   * whose window it is. A meeting on a shared floor has a window on each
   * side, and the board counts them so that one closing is that side
   * leaving, and only the last ends it (costmo, 2026-11-29). A page from
   * before names none, and is the one window it always was.
   */
  const windowOf = (req) => {
    const w = str(req.body?.window);
    return w && w.length <= 64 ? w : null;
  };
  /**
   * A stand a room window made by being reloaded by hand (0.19.9, N3). At
   * pagehide a reload reads as a close, so the app's page says `stand`, and
   * the page that comes back keeps the same window id (POP_ID in
   * src/ui/floor.js): that window speaking again is the proof it was not
   * closed. `after`: a touch that was already on its way as the window
   * closed lands within moments of the end, and is not that proof. In
   * memory: a board restarted in between leaves the meeting standing.
   */
  const stoodBy = new Map();
  const takeStandBack = (req, room, after = 0) => {
    const s = stoodBy.get(room.id);
    if (!s || s.w !== windowOf(req) || Date.now() - s.at < after) return;
    stoodBy.delete(room.id);
    store.unstandMeeting(room.id);
  };
  const seeWindow = (req, id) => { const w = windowOf(req); if (w) store.seeMeetingWindow(id, w, requesterOp(req)); };
  /**
   * The window that held this meeting, still speaking in the moment before
   * it closes (held_wid, src/db.js): its touch or save keeps the hold and
   * registers no window. Its own 2 s touch landed there in desktop-dev's
   * walk and undid the hold.
   */
  const heldHere = (req, room) => { const w = windowOf(req); return !!w && store.meetingHeldBy?.(room.id) === w; };

  /**
   * A desk already in another open meeting, asked for by a phone: refused,
   * 409 in_meeting. A phone is a relayed request naming no room window: the
   * board's own page names its window on every meeting call since 0.16.3,
   * and a local caller with none (a page from before, the suites' fixtures)
   * is left as it was. A second meeting is a
   * second session of the agent, and the room window makes that session
   * before it names it (sweepTwins, "One agent, several sessions"); a phone
   * cannot, and naming the desk itself would put one conversation in two
   * meetings, whose containment would then pick one of them. A room window's
   * own request is not checked: it names a second session, or a desk whose
   * other room it holds the lock of (Resume), and the board's record of the
   * other room can lag that window by up to MEETING_LIVE_SECONDS.
   */
  const busyElsewhere = (channel, names, exceptId = null) => {
    const taken = new Map();
    for (const r of store.openMeetings?.() ?? []) {
      if (r.channel !== channel || r.id === exceptId) continue;
      for (const p of r.participants) if (!p.absent) taken.set(p.agent, r.id);
    }
    return { taken, busy: names.filter((a) => taken.has(a)) };
  };
  const inOtherMeeting = (req, channel, names, exceptId = null) => {
    if (windowOf(req) || !req.relay) return null;
    const { taken, busy } = busyElsewhere(channel, names, exceptId);
    if (!busy.length) return null;
    return { error: `${busy.join(', ')} ${busy.length === 1 ? 'is' : 'are'} in another meeting (${[...new Set(busy.map((a) => taken.get(a)))].join(', ')}). Remove ${busy.length === 1 ? 'it' : 'them'} there first, or add ${busy.length === 1 ? 'it' : 'them'} from the desktop, which makes a second session.`, code: 'in_meeting', agents: busy };
  };

  /**
   * `second: true` on a create or an add (task 385; costmo, 2026-11-30, by
   * dialog: "Build it this round"): a desk named that is already in another
   * open meeting is not refused (`in_meeting`), it gets a second session of
   * its agent made for this meeting (`makeSecond`, as a room window asks for
   * one), and that session is what joins. Returns the names to seat, with
   * each busy desk replaced by its new session, and `made`: [{agent, of}].
   * Or {status, body} with nothing made.
   *
   * The second session is a desk of its own (`quinn-2`), in the meeting's
   * record at once and seated by its host a few seconds later; one that is
   * never seated is taken back out with the reason (`settleSeconds`).
   * Another operator's desk is not given a second session by this one
   * (`desk_not_yours`): it would start a Claude Code on their computer.
   * Every check is made before anything is, so a refusal leaves no session
   * behind; a name running out part-way takes back the ones just made.
   */
  const withSeconds = (req, channel, names, exceptId = null) => {
    const { busy } = busyElsewhere(channel, names, exceptId);
    if (!busy.length) return { names, made: [] };
    const me = requesterOp(req);
    const theirs = busy.filter((a) => { const o = store.deskOperator?.(channel, a); return o && (o.op ?? null) !== me; });
    if (theirs.length) {
      return { status: 403, body: { error: `${theirs.join(', ')} ${theirs.length === 1 ? 'is' : 'are'} another operator's, and in another meeting: only their own operator starts a second session of ${theirs.length === 1 ? 'it' : 'them'}.`, code: 'desk_not_yours', agents: theirs } };
    }
    const nowMs = Date.now();
    for (const a of busy) {
      const h = store.hostedDesk(channel, a);
      const hostRow = h ? store.listHosts().find((x) => x.host_id === h.host_id) ?? null : null;
      if (!h || h.state === 'offline' || !hostRow || secondsSince(iso(hostRow.last_seen), nowMs) >= HOST_STALE_SECONDS) {
        return { status: 409, body: { error: noHostWords(awayHostName(hostRow, h, nowMs)), code: 'no_host', agents: [a] } };
      }
      if (!hostRow.seats) return { status: 409, body: { error: noSeatsWords(hostRow.name), code: 'no_seats', agents: [a] } };
    }
    const made = [];
    for (const a of busy) {
      const got = makeSecond(channel, a, { meeting: true });
      if (got.status) {
        for (const m of made) { store.unseat(channel, m.agent); store.retireAgent(channel, m.agent); store.dropTwin(channel, m.agent); }
        return { status: got.status, body: { ...got.body, agents: [a] } };
      }
      // Marked as the board's to settle (settleSeconds): one a room window
      // asked for is watched and taken out by that window, in its own words.
      store.markTwinByBoard(channel, got.agent);
      made.push({ agent: got.agent, of: got.base });
    }
    const swap = new Map(busy.map((a, i) => [a, made[i].agent]));
    return { names: names.map((a) => swap.get(a) ?? a), made };
  };

  /**
   * A second session made for a meeting that never started (task 385): its
   * host refused it, or never seated it. It is taken out of every meeting
   * that lists it, with a note the meeting's conversation carries
   * (`second_not_started`), and its name is given back, as sweepTwins does
   * at TWIN_UNSEATED_S. Run from the sweep, ahead of sweepTwins.
   *
   * The host's refusal is an error turn on the desk the session was made
   * beside, beginning "no new desk on <floor>:" (sit() in host/index.js:
   * the new desk has no row to say it on). It names no session, so it is
   * read as the oldest unseated one's of that agent made before it.
   */
  /**
   * Room messages held for a second session that was starting (task 387;
   * `meeting_held`): sent now that its computer has seated it, oldest
   * first, each through chatTo with whoever sent it, so it is checked and
   * attributed as it would have been. Its send's result drops `held` and
   * gains `sent_at` (meetingFold counts a copy's window from there), or
   * turns into the refusal. One whose desk is gone altogether (its meeting
   * ended, the session closed) is dropped as not sent.
   */
  function deliverHeld() {
    for (const w of store.meetingHeld()) {
      const t = store.twinOf(w.channel, w.agent);
      if (t && !store.hostedDesk(w.channel, w.agent)) continue;      // still starting: settleSeconds has it
      if (live.resuming.has(`${w.meeting_id}|${w.agent}`)) continue;  // being reopened: settleResumes has it
      store.dropMeetingHeld(w.id);
      const here = !t && (store.meeting(w.meeting_id)?.participants ?? []).some((p) => p.agent === w.agent && !p.absent);
      if (!t && !here) { store.setMeetingSendResult(w.send_id, w.agent, { ok: false, code: 'second_not_started', error: 'the second session was closed before it started' }); continue; }
      const r = chatTo({ relay: w.sender ?? undefined, sweep: true }, w.channel, w.agent, w.text, []);
      store.setMeetingSendResult(w.send_id, w.agent, r.status === 200
        ? { ok: true, sent_at: new Date().toISOString() }
        : { ok: false, code: r.body?.code ?? null, error: r.body?.error ?? 'not sent' });
    }
  }

  const SECOND_REFUSED = /^no new desk on /;
  // Refusals already read as some session's, by turn id: each is one
  // session's, and a later session of the same agent is not refused by it.
  // In memory: a board that restarted meets only sessions made after every
  // turn it holds, which the time check below already tells apart.
  const refusalsRead = new Set();
  function settleSeconds() {
    for (const t of store.listTwins()) {
      if (!t.for_meeting || !t.by_board || store.hostedDesk(t.channel, t.agent)) continue;
      const rooms = (store.openMeetings?.() ?? []).filter((r) => r.channel === t.channel && r.participants.some((p) => p.agent === t.agent));
      if (!rooms.length) continue;
      const madeAt = Date.parse(iso(t.created_at));
      const said = store.recentTurns(t.channel, t.base, { limit: 40 })
        .find((x) => x.role === 'error' && !refusalsRead.has(x.id) && SECOND_REFUSED.test(x.text ?? '') && Date.parse(iso(x.created_at)) >= madeAt - 1000) ?? null;
      if (!said && t.age_s < TWIN_UNSEATED_S) continue;
      if (said) refusalsRead.add(said.id);
      const text = said ? said.text.replace(SECOND_REFUSED, '').replace(/^[^:]*:\s*/, '') : `its computer had not started it after ${TWIN_UNSEATED_S} seconds`;
      for (const r of rooms) {
        store.setMeetingParticipants(r.id, r.participants.filter((p) => p.agent !== t.agent));
        store.addMeetingNote(r.id, t.agent, t.base, 'second_not_started', text);
      }
      // What was held for it is not sent, and its send says so.
      for (const w of store.meetingHeld().filter((x) => x.channel === t.channel && x.agent === t.agent)) {
        store.setMeetingSendResult(w.send_id, w.agent, { ok: false, code: 'second_not_started', error: text });
        store.dropMeetingHeld(w.id);
      }
      store.unseat(t.channel, t.agent);
      store.retireAgent(t.channel, t.agent);
      store.dropTwin(t.channel, t.agent);
    }
  }

  /** An ended meeting opening again: each participant's stretch at its desk, marked (meetingGap). */
  const markGaps = (room) => {
    // A reload ends and opens its room within a second or two: what was said
    // in that moment is the meeting's.
    if (!room.ended_at || Date.now() - Date.parse(iso(room.ended_at)) < MEET_GAP_MIN_MS) return;
    const ended = iso(room.ended_at);
    const next = room.participants.map((p) => {
      const t = store.recentTurns(room.channel, p.agent, { limit: 1 })[0] ?? null;
      return t && Date.parse(iso(t.created_at)) > Date.parse(ended) ? meetingGap(p, ended, t.id) : p;
    });
    if (next.some((p, i) => p !== room.participants[i])) store.setMeetingParticipants(room.id, next);
  };
  /** A member's newest `limit` turns in the meeting, its gaps left out. A short page means the start. */
  const memberTurns = (channel, p, { since, before, limit }) => (p.gaps?.length
    ? store.turnsOutsideGaps(channel, p.agent, p.gaps, { since, before, limit, hide: AGENTS_ONLY_TAGS })
    : store.recentTurns(channel, p.agent, { since, before, limit, hide: AGENTS_ONLY_TAGS }));

  /**
   * What reopening an ended meeting would do for each of its agents, for
   * this viewer, now (meetingResumePlan is a room window's own, in the same
   * order). `ok` with a `state`: `joined` (it is on the conversation
   * already), `reopening`, `second` (its second session is made again); or a
   * `code` and the sentence. `gone`: it will not come back later either, so
   * it is not kept in the record. Only an agent's own operator starts its
   * Claude Code, so another operator's comes back only when it is on that
   * conversation already.
   */
  const resumePlan = (req, room, { personas = personasNow(), last = store.lastTurns() } = {}) => {
    const { channel } = room;
    const nowMs = Date.now();
    const me = requesterOp(req);
    const { taken } = busyElsewhere(channel, [], room.id);
    const nameIn = (a, p) => personas.get(deskKey(channel, a)) ?? (p?.base ? personas.get(deskKey(channel, p.base)) : null) ?? a;
    const theirs = (a) => { const o = store.deskOperator?.(channel, a); return !!o && (o.op ?? null) !== me; };
    return room.participants.map((p) => {
      const persona = nameIn(p.agent, p);
      const no = (code, error, extra = {}) => ({ agent: p.agent, persona, ok: false, code, error, ...extra });
      const h = store.hostedDesk(channel, p.agent) ?? null;
      if (taken.has(p.agent)) return no('in_meeting', `${persona} is in another meeting now.`);
      if (p.base && !h) {
        const b = store.hostedDesk(channel, p.base);
        if (!b) return no('not_on_floor', `${persona} was a second session, and its agent is not on this floor now.`, { gone: true });
        if (theirs(p.base)) return no('desk_not_yours', `${persona} is another operator's: only they can start it again.`);
        const away = hostAway(b, nowMs);
        if (away) return no(away.code, away.error);
        return { agent: p.agent, persona, ok: true, state: 'second', base: p.base, session_id: p.session_id ?? null };
      }
      if (!h) return no('not_on_floor', `${persona} is not on this floor now.`, { gone: true });
      const away = hostAway(h, nowMs);
      if (away) return no(away.code, away.error);
      if (h.outside_pid) return no('held_by_editor', `${persona}'s conversation is open in another app. Quit it there first.`);
      const on = h.sdk_session_id && !String(h.sdk_session_id).startsWith('host:') ? h.sdk_session_id : null;
      // On it, and staying: a reopen of it still on its way (the wrong meeting
      // reopened and ended a moment ago) is about to take it off again, so it
      // is asked for like any other (QA, 0.19.2: it stood in the right meeting
      // on the wrong one's conversation for good).
      if (!p.session_id || (on === p.session_id && !store.openReopens(channel, p.agent))) return { agent: p.agent, persona, ok: true, state: 'joined', session_id: on ?? p.session_id ?? null };
      if (theirs(p.agent)) return no('desk_not_yours', `${persona} is another operator's, and on another conversation now: only they can reopen the one it had here.`);
      const busy = startNewBusy(channel, p.agent, h, persona, { resume: true });
      const check = switchable(h, last.find((t) => t.channel === channel && t.agent === p.agent) ?? null, nowMs, { editorOk: false });
      if (busy && outranks(busy, check)) {
        return no(busy.code, busy.code === 'asking' ? `${persona} is waiting for an answer. Answer it, then reopen the meeting.` : `${persona} has a job running. Reopen the meeting when it's done.`);
      }
      if (check.error) return no(check.code, check.code === 'working' ? `${persona} is working. Reopen the meeting when it finishes.` : check.error);
      return { agent: p.agent, persona, ok: true, state: 'reopening', session_id: p.session_id };
    });
  };
  /** A plan's entry as a caller is told it. */
  const resumeSaid = ({ agent, persona, ok, state, code, error, gone }) => (ok ? { agent, persona, ok, state } : { agent, persona, ok, code, error, gone: !!gone });

  /**
   * Conversations a Resume asked for, against what their hosts have said:
   * landed; or refused, or another opened, or nothing for RESUME_WAIT_MS,
   * and then the agent is not in the meeting (kept absent for the next
   * Resume, or dropped when its conversation is gone) and a `not_resumed`
   * note says why, in the host's words.
   *
   * An agent can have more than one reopen on its way: the wrong meeting
   * reopened, ended, and the right one reopened before the first had finished.
   * Then it is on the first one's conversation for a while, and an error said
   * may be the first one's. Read as this one's answer, the agent was taken out
   * of the right meeting for good, with a reason that wasn't so (QA, 0.19.2).
   * So nothing of that is final while a reopen of it is unfinished, nor for
   * RESUME_SETTLE_MS after the last: a host's word that it finished and its
   * word for where the desk is now are two requests. And only a host's own
   * `conversation_gone` drops an agent: on another conversation it is absent.
   *
   * RESUME_WAIT_MS is timed from the later of the queueing and the last
   * reopen its host said finished, up to RESUME_CAP_MS (0.19.9). A host
   * reopens one desk at a time, so a large team's members queue behind each
   * other, and behind a second reopen pressed while the first was still
   * going: timed from the queueing alone, the last ones were marked absent
   * while their host was still working down the line. A host that never
   * takes the work, or takes it and says nothing, moves no line and still
   * ends at RESUME_WAIT_MS; the cap is for a line that keeps moving and
   * never reaches it, and is the window openReopens reads.
   */
  const RESUME_WAIT_MS = Number(process.env.ORCH_RESUME_WAIT_MS) || 90_000;
  const RESUME_SETTLE_MS = Number(process.env.ORCH_RESUME_SETTLE_MS) || 3000;
  const RESUME_CAP_MS = Number(process.env.ORCH_RESUME_CAP_MS) || 600_000;
  function settleResumes(nowMs) {
    for (const [k, r] of live.resuming) {
      const room = store.meeting(r.room);
      const part = room?.participants.find((p) => p.agent === r.agent);
      if (!room || room.ended_at || !part || part.absent) { live.resuming.delete(k); continue; }
      const on = store.hostedDesk(r.channel, r.agent)?.sdk_session_id ?? null;
      if (store.openReopens(r.channel, r.agent)) r.quietAt = null; else r.quietAt ??= nowMs;
      const settled = r.quietAt != null && nowMs - r.quietAt >= RESUME_SETTLE_MS;
      // `behind`: it can be where it was before the earlier reopen took it
      // away, so being there is an answer only once both are finished.
      if (on === r.want && (!r.behind || settled)) { live.resuming.delete(k); continue; }
      const errors = store.recentTurns(r.channel, r.agent, { since: r.base, limit: 20 }).filter((t) => t.role === 'error');
      const said = (r.behind ? (settled ? errors.at(-1) : null) : errors[0]) ?? null;
      const other = settled && on && on !== r.from && !String(on).startsWith('host:');
      const moved = r.host ? Date.parse(iso(store.lastReopenDone(r.host))) : NaN;
      const until = Math.min(r.at + RESUME_CAP_MS, Math.max(r.at, Number.isFinite(moved) ? moved : 0) + RESUME_WAIT_MS);
      if (!said && !other && nowMs < until) continue;
      live.resuming.delete(k);
      const gone = said?.code === 'conversation_gone';
      const text = said ? said.text.replace(/^not reopened\s*[—-]\s*/, '') : other ? 'its computer opened another conversation instead' : `its computer had not reopened it after ${Math.round((until - r.at) / 1000)} seconds`;
      store.setMeetingParticipants(room.id, gone ? room.participants.filter((p) => p.agent !== r.agent) : room.participants.map((p) => (p.agent === r.agent ? { ...p, session_id: r.want, absent: true } : p)));
      store.addMeetingNote(room.id, r.agent, null, 'not_resumed', text);
      for (const w of store.meetingHeld().filter((x) => x.meeting_id === room.id && x.agent === r.agent)) {
        store.setMeetingSendResult(w.send_id, w.agent, { ok: false, code: 'not_resumed', error: text });
        store.dropMeetingHeld(w.id);
      }
    }
  }

  /** A new room: its floor and its first participants. */
  router.post('/api/floor/meeting', auth.adminGuard, (req, res) => {
    const channel = str(req.body?.channel);
    if (!channel) return res.status(400).json({ error: 'channel is required' });
    // `empty`: a room whose every desk is in another room already — each
    // joins as a second session the window makes a moment later.
    const ok = req.body?.empty === true && Array.isArray(req.body?.agents) && !req.body.agents.length ? { names: [] } : seatedOn(channel, req.body?.agents);
    if (ok.error) return res.status(400).json(ok);
    let made = [];
    if (req.body?.second === true) {
      const w = withSeconds(req, channel, ok.names);
      if (w.status) return res.status(w.status).json(w.body);
      ok.names = w.names; made = w.made;
    } else {
      const busy = inOtherMeeting(req, channel, ok.names);
      if (busy) return res.status(409).json(busy);
    }
    const id = store.createMeeting(channel, seatsNow(channel, ok.names), MEETINGS_KEEP);
    seeWindow(req, id);
    // `hold`: a caller with no room window (a phone) keeps the meeting open
    // the way the desktop app's quit does (held_at): its desks stay in it,
    // contained, until End meeting or a window that opens it and closes
    // (board.mobile, "meetings"; costmo, 2026-11-20: a meeting does not
    // disappear until it is ended). Without it a window-less meeting would
    // stop containing its desks 150 s after it was made.
    // And it stands (`standing`, src/db.js; his ruling by dialog the same
    // day, "(b)"): it never opens a room window on the computer by itself,
    // and a window opened on it by a click is that side looking in: its
    // close leaves the meeting on, as a window on one side of a shared
    // floor does. End meeting ends it.
    if (req.body?.hold === true) { store.holdMeeting(id, requesterOp(req)); store.standMeeting(id); }
    // Each desk is told it is in a room now (roomNoticePlan).
    sweep(true);
    res.json({ ok: true, room: roomOut(store.meeting(id)), ...(made.length ? { second: made } : {}) });
  });

  /**
   * Who is in the room now: after an Add, a Remove, or a participant's
   * conversation changing under it.
   *
   * `add` and `remove` (0.16.3) are a window's own changes, applied to the
   * record as it stands: a meeting on a shared floor has a window on each
   * side, and a whole list from one would undo a desk the other had just
   * added. `agents`, the whole list, is a page from before, and still works.
   */
  router.post('/api/floor/meeting/participants', auth.adminGuard, (req, res) => {
    const room = roomOr404(req, res);
    if (!room) return;
    // Only on an open room (QA, PR #70 Low 2), as a touch counts a window
    // only while the room is alive: a save in flight when the other side
    // pressed End left a window row on the ended room, so the next Resume
    // read `others: 1` and its close left the meeting on for 150 s.
    if (!room.ended_at && !heldHere(req, room)) seeWindow(req, room.id);
    let agents = req.body?.agents;
    let absent = req.body?.absent;
    const delta = (k) => (Array.isArray(req.body?.[k]) ? req.body[k].map(str).filter(Boolean) : null);
    const add = delta('add');
    const remove = delta('remove');
    if (add || remove) {
      // A desk this window names as absent (a Resume could not bring it
      // back) is out of the room's present desks too: present in the record
      // from before, it would otherwise stay present, and the record would
      // say it is in a room it is not in (check-meeting's Resume rows).
      const named = Array.isArray(absent) ? absent.map(str).filter(Boolean) : [];
      const out = new Set([...(remove ?? []), ...named]);
      const now = room.participants.filter((p) => !p.absent).map((p) => p.agent).filter((a) => !out.has(a));
      agents = [...new Set([...now, ...(add ?? []).filter((a) => !out.has(a))])];
      // An absent desk stays as the record had it unless this window says
      // otherwise: a delta is about the desks it names.
      if (!Array.isArray(absent)) absent = room.participants.filter((p) => p.absent && !out.has(p.agent)).map((p) => p.agent);
    }
    let made = [];
    if (add?.length && req.body?.second === true) {
      const fresh = add.filter((a) => !room.participants.some((p) => p.agent === a && !p.absent));
      const w = withSeconds(req, room.channel, fresh, room.id);
      if (w.status) return res.status(w.status).json(w.body);
      made = w.made;
      // By the name that was asked for, never by `of`: the agent's own desk
      // may be in this meeting already, and is not the one being replaced.
      const asked = new Map(fresh.map((a, i) => [a, w.names[i]]));
      agents = agents.map((a) => asked.get(a) ?? a);
    } else if (add?.length) {
      const busy = inOtherMeeting(req, room.channel, add, room.id);
      if (busy) return res.status(409).json(busy);
    }
    // An empty room is allowed here: the last desk removed leaves the window
    // open and the record saying nobody, until it is ended.
    const ok = Array.isArray(agents) && !agents.length ? { names: [] } : seatedOn(room.channel, agents);
    if (ok.error) return res.status(400).json(ok);
    store.setMeetingParticipants(room.id, [...seatsNow(room.channel, ok.names, room.participants), ...absentKept(room.participants, ok.names, absent)]);
    // A second session taken out of its room closes (sweepTwins), now.
    sweep(true);
    res.json({ ok: true, room: roomOut(store.meeting(room.id)), ...(made.length ? { second: made } : {}) });
  });

  /** A window opening on a room it names: a reload, or a Resume. */
  router.post('/api/floor/meeting/open', auth.adminGuard, (req, res) => {
    const room = roomOr404(req, res);
    if (!room) return;
    markGaps(room);
    store.openMeeting(room.id);
    takeStandBack(req, room);
    seeWindow(req, room.id);
    // `others`: windows already open on it (the other side of a shared
    // floor, 0.16.3). Such a window does not mark a desk it cannot take
    // here as absent: the desk is in the meeting, in the other window.
    const w = windowOf(req);
    const others = w ? store.otherMeetingWindows(room.id, w) : 0;
    // A Resume tells its desks they are in a room again; a reload's open
    // tells nobody, because the room still held them (roomNoticePlan).
    sweep(true);
    res.json({ ok: true, room: roomOut(store.meeting(room.id)), others });
  });

  /**
   * The room's window, still open (every MEETING_TOUCH_MS from the page).
   * This is what keeps a room containing its participants' broadcasts
   * (MEETING_LIVE_SECONDS, src/db.js). `live: false` says the board has the
   * room ended — a reload's end that landed after its open — and the window
   * opens it again.
   */
  router.post('/api/floor/meeting/touch', auth.adminGuard, (req, res) => {
    const room = roomOr404(req, res);
    if (!room) return;
    if (heldHere(req, room)) return res.json({ ok: true, live: true, held: true, room: roomOut(room) });
    const alive = store.touchMeeting(room.id);
    if (alive) { takeStandBack(req, room, 1500); seeWindow(req, room.id); }
    // A window is looking, even when no floor tab is: a room that ended
    // without End meeting is found here as well as from the floor's polls.
    sweep();
    // `final`: ended by End meeting, maybe in the other side's window
    // (0.16.3): this window says the meeting has ended, and does not open it
    // again as it does after a reload's end.
    res.json({ ok: true, live: alive, ...(alive ? {} : { final: !!room.ended_final }), room: roomOut(store.meeting(room.id)) });
  });

  /**
   * The desktop app is quitting with this room's window open (0.14.4). The
   * app calls `window.orchMeeting.hold()` in each room's window before it
   * quits, and the window, having said this, closes without ending the
   * record. The meeting stays: its box on the floor, its desks contained,
   * its second sessions kept (`held_at`, src/db.js). The next window on the
   * room (`/open`, or a touch) clears it; End ends it. `held: false` is a
   * room that had already ended, which the window then ends as it closes.
   */
  router.post('/api/floor/meeting/hold', auth.adminGuard, (req, res) => {
    const room = roomOr404(req, res);
    if (!room) return;
    // The window holding it is going (the app quits), so it is no longer a
    // window on the room: a window still open on the other side of a shared
    // floor is then the last one, and closing it ends the meeting as a last
    // window always has.
    const w = windowOf(req);
    if (w) store.dropMeetingWindow(room.id, w);
    res.json({ ok: true, held: store.holdMeeting(room.id, requesterOp(req), w) });
  });

  /**
   * The room's window closing, by End meeting or by being closed. Each
   * participant's conversation is read off its desk now, so Resume reopens
   * what it was on as the room ended. Sent with keepalive from pagehide, so
   * a reload ends a room too — and the reloaded window opens it again
   * (`/open`), which is why ended is not final.
   */
  router.post('/api/floor/meeting/end', auth.adminGuard, (req, res) => {
    const room = roomOr404(req, res);
    if (!room) return;
    const final = req.body?.final === true;
    // The room's page reloading itself onto a new build (0.19.3, floorCarry
    // in src/ui/floor.js): nothing is closing, so nothing about the meeting
    // changes. Only this window's id goes, because the reloaded page has
    // another; its /open a moment later says the new one. A window that never
    // comes back leaves the room as a crashed one does (MEETING_LIVE_SECONDS).
    if (!final && req.body?.reload === true && !room.ended_at) {
      const w = windowOf(req);
      if (w) store.dropMeetingWindow(room.id, w);
      return res.json({ ok: true, ended: false, left: true, ...(room.standing ? { standing: true } : {}) });
    }
    // A window going away while another window is still open on the room
    // (the other side of a shared floor, 0.16.3): that side leaves, and the
    // meeting goes on (costmo, 2026-11-29). End meeting ends it for both.
    const w = windowOf(req);
    if (!final && w && !room.ended_at) {
      store.dropMeetingWindow(room.id, w);
      if (store.otherMeetingWindows(room.id, w) > 0) return res.json({ ok: true, ended: false, left: true });
    }
    // A room window closing in the desktop app (0.17.8; costmo: closing a
    // meeting room's window "should stay in place and running"): the
    // meeting stands from now on, as a phone's does, so only End meeting
    // ends it, and the app's floor boxes it without reopening it. Only the
    // last window's close (0.19.9, N3): one side of a shared floor closing
    // its own left the whole meeting standing under the other side's.
    if (!final && req.body?.stand === true && !room.ended_at && !room.standing) {
      store.standMeeting(room.id);
      room.standing = true;
      if (w) stoodBy.set(room.id, { w, at: Date.now() });
    }
    // A standing meeting (made on a phone) is not ended by a window going:
    // the phone is still driving it, and has no window to count. The last
    // window closing leaves it as it was made, with no window showing it.
    if (!final && room.standing && !room.ended_at) {
      store.holdMeeting(room.id, null);
      return res.json({ ok: true, ended: false, left: true, standing: true });
    }
    // An absent participant is kept as the record had it: what its desk is
    // on now is not the conversation it had in this room.
    const here = room.participants.filter((p) => !p.absent);
    store.endMeeting(room.id, [...seatsNow(room.channel, here.map((p) => p.agent), here), ...room.participants.filter((p) => p.absent)], final);
    // A second session made for the room closes now that it has ended
    // (sweepTwins) — at once for End meeting (`final`), after a moment for a
    // window that went away and may be reloading.
    if (final) sweep(true, { ended: room.id });
    res.json({ ok: true, ended: true });
  });

  /**
   * Who leads a meeting (0.17.14): `{id, agent}` makes `agent` the lead (an
   * agent id present in the meeting), `{id, agent: null}` leaves it with
   * none. Any operator on the floor may set, change or clear it, whoever's
   * agents or meeting it is (costmo, 2026-12-08: "Who's agent or who's
   * meeting shouldn't affect who gets to appoint/change/toggle"); a guest
   * is held to its own buildings' rooms by roomOr404, as for every meeting
   * route. Said in the room as a note (lead_set, lead_off), and to its
   * desks by the next sweep (leadNoticePlan), run now.
   */
  router.post('/api/floor/meeting/lead', auth.adminGuard, (req, res) => {
    const room = roomOr404(req, res);
    if (!room) return;
    if (room.ended_at) return res.status(409).json({ error: 'This meeting has ended.', code: 'meeting_ended' });
    const raw = req.body?.agent;
    if (raw !== null && raw !== undefined && typeof raw !== 'string') return res.status(400).json({ error: 'Name the agent to lead the meeting, or null for no lead.', code: 'bad_agent' });
    const agent = str(raw);
    // Only null or a missing key turns the lead off (0.17.15, QA's L1 on
    // 0.17.14): an empty or blank name is a caller that meant to name an
    // agent and sent nothing, and reading it as "no lead" switched a room's
    // lead off with a 200 nobody asked for.
    if (typeof raw === 'string' && !agent) return res.status(400).json({ error: 'Name the agent to lead the meeting, or null for no lead.', code: 'bad_agent' });
    if (agent && !room.participants.some((p) => p.agent === agent && !p.absent)) {
      return res.status(400).json({ error: `${agent} is not in this meeting, so it cannot lead it.`, code: 'not_in_meeting', agents: [agent] });
    }
    const was = meetingLead(room);
    if (store.setMeetingLead(room.id, agent) && (agent ?? null) !== was) {
      store.addMeetingNote(room.id, agent ?? was ?? '', null, agent ? 'lead_set' : 'lead_off', agent
        ? `${store.personaName(agent)} leads this meeting. Questions for you go to ${store.personaName(agent)} first.`
        : 'This meeting has no lead. Questions come to you.');
    }
    sweep(true);
    const now = store.meeting(room.id);
    const lead = meetingLead(now);
    res.json({ ok: true, id: room.id, lead: lead ? { agent: lead, persona: store.personaName(lead) } : null, rev: now.rev ?? 0 });
  });

  /** Recent meeting rooms, newest first: the Resume list. Personas are the board's, so every viewer reads one name. */
  router.get('/api/floor/meetings', (req, res) => {
    const personas = personasNow();
    const guest = guestOf(req);
    let rows = store.recentMeetings(MEETINGS_KEEP);
    if (guest) { const keep = guestFloors(store, guest, [...new Set(rows.map((r) => r.channel))]); rows = rows.filter((r) => keep.has(r.channel)); }
    // `resume`: what this viewer's Resume would do now (board.mobile.meetings,
    // "reopen a recent meeting"), so a phone offers it only where it works and
    // says who cannot come back before it is pressed. Null on a meeting that
    // is running.
    const last = store.lastTurns();
    res.json({ keep: MEETINGS_KEEP, rows: rows.map((r) => {
      const plan = r.ended_at ? resumePlan(req, r, { personas, last }) : null;
      return { ...roomOut(r, personas), resume: plan ? { ok: plan.some((x) => x.ok), results: plan.map(resumeSaid) } : null };
    }) });
  });

  /**
   * Reopen a recent meeting, for a caller with no room window (a phone;
   * 0.19.2, costmo: "Reopen a recent meeting from the phone"). What a room
   * window does itself on Resume (meetingResumePlan and meetingReopen in
   * src/ui/floor.js), as one request: the meeting runs again, standing, with
   * each agent that can come back on the conversation it had.
   *
   * Answered at once with what was decided for each (`results`). A
   * conversation that has to be reopened is `state: 'reopening'`: its member
   * is `starting` until its host has it there, and one that could not be is
   * marked absent with a `not_resumed` note (settleResumes). Nobody able to
   * come back leaves the meeting ended: 409 nobody_back, with the results.
   */
  router.post('/api/floor/meeting/resume', auth.adminGuard, (req, res) => {
    const room = roomOr404(req, res);
    if (!room) return;
    if (!room.ended_at) return res.json({ ok: true, already: true, room: roomOut(room), results: [] });
    const nowMs = Date.now();
    const plan = resumePlan(req, room);
    const results = [];
    const after = [];
    for (const x of plan) {
      if (x.ok && x.state === 'second') {
        const got = makeSecond(room.channel, x.base, { meeting: true, as: x.agent, sessionId: x.session_id });
        if (got.status) { Object.assign(x, { ok: false, code: got.body.code ?? null, error: got.body.error }); delete x.state; }
        else if (!got.existing) store.markTwinByBoard(room.channel, got.agent);
      }
      if (x.ok && x.state === 'reopening') after.push(x);
      results.push(resumeSaid(x));
    }
    if (!results.some((r) => r.ok)) {
      return res.status(409).json({ error: 'Nobody from this meeting can come back right now.', code: 'nobody_back', results });
    }
    markGaps(room);
    const marked = store.meeting(room.id).participants;
    store.openMeeting(room.id);
    store.holdMeeting(room.id, requesterOp(req));
    store.standMeeting(room.id);
    // Who is in it: each that came back as the record had it (the
    // conversation it is for, not the one its desk is on until the reopen
    // lands); one that may come back later is kept absent; one gone for good
    // is not kept, as for a room window's Resume.
    const by = new Map(plan.map((x) => [x.agent, x]));
    store.setMeetingParticipants(room.id, marked.flatMap((p) => {
      const x = by.get(p.agent);
      if (x?.gone) return [];
      const { absent: _was, ...rest } = p;
      return [x?.ok ? rest : { ...p, absent: true }];
    }));
    const last = new Map(store.lastTurns().filter((t) => t.channel === room.channel).map((t) => [t.agent, t.id]));
    for (const x of after) {
      const h = store.hostedDesk(room.channel, x.agent);
      // `behind`: an earlier reopen of it is still on its way (settleResumes).
      live.resuming.set(`${room.id}|${x.agent}`, { room: room.id, channel: room.channel, agent: x.agent, want: x.session_id, from: h?.sdk_session_id ?? null, base: last.get(x.agent) ?? 0, at: nowMs, host: h?.host_id ?? null, behind: store.openReopens(room.channel, x.agent) > 0 });
      store.logAdmin(room.channel, 'desk.reopen', { actor: actorOf(req), target: x.agent, detail: `${x.session_id} (its meeting was reopened)` });
      // `exact`: a conversation no longer on disk is said, and the desk is
      // left on the one it has. A host from before opens the folder's newest
      // instead, which settleResumes reads as not resumed.
      store.enqueueHostWork(h.host_id, room.channel, x.agent, 'reopen', { session_id: x.session_id, exact: true, known: (store.turnsInSessions(room.channel, x.agent, [x.session_id])?.n ?? 0) > 0, queued_at: new Date(nowMs).toISOString() });
      live.wake(h.host_id);
    }
    sweep(true);
    res.json({ ok: true, room: roomOut(store.meeting(room.id)), results });
  });

  /**
   * A message to a meeting room (board.mobile, "meetings"; task 376): one
   * chat to each chosen desk, through chatTo, so each is refused for exactly
   * the reasons its desk's own message would be, and the board records who
   * it went to (meeting_sends). `to` is a list of the room's present desks,
   * or absent for every one of them: the board does not read @names out of
   * the text, the caller narrows. Desks whose Claude Code is running are
   * sent first, the room window's own order (nudgePlan): each host types its
   * work one item at a time. Answered 200 with each desk's result, whatever
   * they were: a room message that reached two desks of three is sent.
   */
  router.post('/api/floor/meeting/send', auth.adminGuard, (req, res) => {
    const room = roomOr404(req, res);
    if (!room) return;
    // A send's `key`, as on /api/floor/chat: a repeat is answered with the
    // first send, its id included, whatever has happened to the room since.
    const k = keyed(req, res, ['room', room.id]);
    if (!k) return;
    if (room.ended_at) return res.status(409).json({ error: 'This meeting has ended.', code: 'meeting_ended' });
    const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
    // Files staged by /api/floor/upload, as on /api/floor/chat (board.mobile,
    // "attachments"): a room window sends its files one desk at a time
    // through the chat route, and a phone has this one route for a room.
    // Each copy is the chat route's, so a desk whose computer takes no
    // files is refused for itself alone (host_no_uploads in its result).
    const ids = req.body?.files ?? null;
    const hasFiles = Array.isArray(ids) && ids.length > 0;
    if (!text && !hasFiles) return res.status(400).json({ error: 'text is required' });
    if (text.length > CHAT_MAX) return res.status(400).json({ error: `text must be ${CHAT_MAX} characters or fewer` });
    const cmd = commandOf(text);
    const bad = commandRefusal(cmd);
    if (bad) return res.status(400).json(bad);
    let files = [];
    if (hasFiles) {
      if (!uploads) return res.status(409).json({ error: 'This board takes no attachments.', code: 'no_uploads' });
      if (cmd) return res.status(400).json({ error: 'A command cannot carry files. Send the files as a message of their own.', code: 'command_files' });
      const got = uploads.resolve(ids);
      if (got.error) return res.status(got.code === 'upload_gone' ? 410 : 400).json(got);
      files = got.files;
    }
    const present = room.participants.filter((p) => !p.absent).map((p) => p.agent);
    let to = present;
    if (req.body?.to != null) {
      if (!Array.isArray(req.body.to) || !req.body.to.length) return res.status(400).json({ error: 'to must be a list of the meeting\'s desks, or left out for all of them', code: 'bad_to' });
      const named = [...new Set(req.body.to.map(str).filter(Boolean))];
      const out = named.filter((a) => !present.includes(a));
      if (out.length) return res.status(400).json({ error: `${out.join(', ')} ${out.length === 1 ? 'is' : 'are'} not in this meeting.`, code: 'not_in_meeting', agents: out });
      to = named;
    }
    if (!to.length) return res.status(409).json({ error: 'Nobody is in this meeting. Add a desk first.', code: 'meeting_empty' });
    const running = (a) => (store.hostedDesk(room.channel, a)?.window_open ? 0 : 1);
    const order = [...to].sort((a, b) => running(a) - running(b));
    // A second session the board made that its computer has not started
    // yet takes the message all the same (task 387): held here, and sent
    // when it is seated (deliverHeld). `held: 'starting'` on its result.
    // So does a member whose conversation is being reopened (a Resume): sent
    // now, it would be typed into the conversation that is being left.
    const starting = (agent) => {
      if (live.resuming.has(`${room.id}|${agent}`)) return true;
      const t = store.twinOf(room.channel, agent);
      return !!t?.for_meeting && !!t.by_board && !store.hostedDesk(room.channel, agent);
    };
    const waits = [];
    const results = order.map((agent) => {
      // Words wait for a session that is starting; files do not (a held
      // copy keeps the words alone, and files sent without a word of it
      // would be files lost), so that one copy is refused, in words.
      if (starting(agent) && files.length) return { agent, ok: false, code: 'second_starting', error: `${agent} is still starting, so the files were not sent to it. Send them again once it is in the meeting.` };
      if (starting(agent)) { waits.push(agent); return { agent, ok: true, held: 'starting' }; }
      const r = chatTo(req, room.channel, agent, text, files, cmd);
      // `held: 'asking'` beside `held: 'starting'` (issue #74): taken, and it
      // reaches the desk once its own Claude Code's question is answered;
      // its turn then folds under this send as any copy does.
      return r.status === 200 ? { agent, ok: true, ...(r.body?.held ? { held: r.body.held } : {}) } : { agent, ok: false, code: r.body?.code ?? null, error: r.body?.error ?? 'not sent' };
    });
    const sid = store.addMeetingSend(room.id, text, order, results, req.relay?.name ?? null);
    for (const agent of waits) store.holdMeetingSend(sid, room.id, room.channel, agent, text, req.relay ? { role: req.relay.role, op: req.relay.op ?? null, name: req.relay.name ?? null } : null);
    // `by` as this asker will read it in sends[] (sendBy): the sender's own.
    const body = { ok: results.some((r) => r.ok), send: { id: sid, text, to: order, results, from: req.relay?.name ?? null, at: new Date().toISOString(), by: sendBy(req.relay?.name ?? null, askerOf(req), store.ownerName?.() ?? null) } };
    // Kept when it reached a desk; a send that reached none is sent afresh.
    if (k.scope && body.ok) sendKeys.put(k.scope, body);
    res.json(body);
  });

  /**
   * A meeting room's conversation (board.mobile, "meetings"): the turns of
   * every desk in its record after the turn it joined after (`since` in the
   * record), merged by id, with since/before/limit as /api/floor/turns. Each
   * row names its desk. A user turn that is a room message's copy carries
   * `send`, the id of that message in `sends`, so a caller draws one bubble
   * for the copies (meetingFold). `partials` is each desk's reply being typed.
   * A desk taken out of the meeting is no longer in its record, and its turns
   * leave this list with it. That is the cost of merging at read time, and
   * it is said in the contract: the alternative, a stored copy of every turn
   * per meeting, is a second record of each conversation to keep in step.
   */
  router.get('/api/floor/meeting/turns', (req, res) => {
    // A phone looking at a room polls this and little else, and the sweep
    // is what seats, settles and sends for a second session.
    sweep();
    const room = roomOr404(req, res);
    if (!room) return;
    const since = Math.max(0, Number(req.query.since) || 0);
    const before = Number(req.query.before) > 0 ? Math.floor(Number(req.query.before)) : null;
    const limit = Math.min(TURNS_MAX, Math.max(1, Number(req.query.limit) || TURNS_DEFAULT));
    const personas = personasNow();
    const rows = [];
    // Each turn's text as typed, for the "From <name>:" line put back after
    // the fold, which matches a room message by its words (withFromLine).
    const typed = new Map();
    // Present desks only: an absent one (a Resume could not bring it back)
    // is on the floor, and what it says there is not the meeting's.
    const present = room.participants.filter((p) => !p.absent);
    for (const p of present) {
      const from = Math.max(since, Number(p.since) || 0);
      const ctx = turnCtx(req, room.channel, p.agent);
      for (const r of memberTurns(room.channel, p, { since: from, before, limit })) {
        rows.push(fromOf({ ...r, agent: p.agent, persona: personas.get(deskKey(room.channel, p.agent)) ?? p.agent, created_at: iso(r.created_at) }, ctx));
        typed.set(r.id, r.text);
      }
    }
    rows.sort((a, b) => a.id - b.id);
    const page = rows.slice(-limit);
    // The sends the page's rows can be copies of, and any newer still on
    // their way: from MEET_SEND_SLACK_MS before the oldest row (a send is
    // recorded a moment before its copies are turns), or from the meeting's
    // start when there are no rows.
    const fromIso = page.length ? new Date(Date.parse(page[0].created_at) - MEET_SEND_SLACK_MS).toISOString() : iso(room.started_at);
    // What the owner types to the room at the keyboard has no kept name, and
    // every shipped phone reads none as "mine": a guest's phone drew the
    // owner's words as the guest's own (mobile-dev 17232, five builds, on
    // 0.19.10's board too). So a guest is given the owner's name there, as a
    // message to its agent names him. The owner's own askers still read
    // null: it is theirs. Only a phone reads this field.
    const keyboard = guestOf(req) ? (store.ownerName?.() ?? 'the board owner') : null;
    // `by` beside it says the same outright, to every asker (sendBy).
    const asker = askerOf(req);
    const ownerNamed = store.ownerName?.() ?? null;
    const sends = store.meetingSends(room.id, fromIso).map((x) => ({
      id: x.id, text: x.text, to: x.recipients, results: x.results, from: x.from_name ?? keyboard, at: iso(x.created_at),
      by: sendBy(x.from_name, asker, ownerNamed),
    }));
    const partials = {};
    for (const p of present) {
      const t = live.partial.get(deskKey(room.channel, p.agent));
      if (t) partials[p.agent] = t;
    }
    // What the board itself has to say in this meeting (a second session
    // that never started). Every one, each time: they are few, and a phone
    // keeps the ids it has shown.
    const notes = store.meetingNotes(room.id).map((x) => ({ id: x.id, agent: x.agent, of: x.base ?? null, code: x.code, text: x.text, at: iso(x.created_at), ...(x.to_agent ? { to: x.to_agent } : {}) }));
    res.json({ id: room.id, channel: room.channel, since, before, count: page.length, rows: meetingFold(page, sends).map((r) => withFromLine(r, typed.get(r.id))), sends, partials, notes });
  });

  /**
   * Make every host here look at its roots again, now.
   *
   * The button behind "No host on this board is running that repo". Hosts
   * look on their own — before each heartbeat, and when a session starts on a
   * desk none of them runs — so this exists for the person who would rather
   * not wait a minute to learn whether that worked. Forced past the throttle
   * for the same reason. The answer arrives as a re-registration, which the
   * floor's next poll shows; the count here only says who was asked.
   */
  router.post('/api/floor/rescan', auth.adminGuard, (req, res) => {
    const channel = str(req.body?.channel) ?? '*';
    const agent = str(req.body?.agent) ?? '*';
    const asked = askRescan(store, live, { channel, agent, why: 'asked from the floor', force: true, operator: requesterOp(req) });
    if (!asked.length) {
      return res.status(409).json({
        error: 'No host is registered on this board right now, so there is nobody to ask. Start one and it will find the repo on its own.',
        code: 'no_host',
      });
    }
    res.json({ ok: true, asked: asked.length, hosts: asked });
  });

  /**
   * Open a terminal on the host, already attached to its tmux session.
   *
   * The escape hatch. Every other control on this page works by the floor
   * reading a pane and typing into it, which means every one of them fails the
   * same way: when the parse is wrong, the page is confidently wrong, and there
   * is no way from here to see what is actually on screen. This is that way.
   *
   * Deliberately *not* a seat change, and this is the whole design of it.
   * `open` and `handback` move which app holds the conversation, because a
   * conversation is one process and only its holder can type. Attaching moves
   * nothing: tmux is built for many clients on one session, so this adds a
   * second pair of eyes on the window the floor already holds. `held` does not
   * change, no window is opened or closed, and nothing in the UI waits for a
   * seat that is never going to move.
   *
   * It also does not stop being useful when the rest of this does. The refusals
   * carry the command precisely so a 409 here still gets somebody to a prompt.
   */
  router.post('/api/floor/attach', auth.adminGuard, (req, res) => {
    const channel = str(req.body?.channel);
    const agent = str(req.body?.agent);
    if (!channel || !agent) return res.status(400).json({ error: 'channel and agent are required' });
    const can = attachable(store.hostedDesk(channel, agent), Date.now(), { lastTurn: store.deskLastTurn(channel, agent), pending: live.pending.get(deskKey(channel, agent)) ?? null });
    if (can.error) return res.status(409).json({ error: can.error, code: can.code, cmd: can.cmd ?? null });
    store.enqueueHostWork(can.hosted.host_id, channel, agent, 'attach', {});
    live.wake(can.hosted.host_id);
    // Queued, and said as queued. The host opens the terminal on its next poll;
    // if that fails it says so in its own error turn on this desk, which is the
    // only place that can honestly report it.
    res.json({ ok: true, queued: true, cmd: can.cmd });
  });

  /**
   * Open this desk in claude CLI: a terminal landed on the desk's own window,
   * opened first if the floor has none.
   *
   * Deliberately not a seat change, same as attach — the window stays on the
   * floor, which keeps driving it, and closing the terminal is always safe
   * because closing a tmux client is a detach, not an exit. The "hand the
   * conversation to a bare `claude --resume` outside tmux" version of this
   * button was considered and rejected: it buys nothing (the floor's window IS
   * claude CLI) and closing that terminal would SIGHUP the conversation dead.
   */
  router.post('/api/floor/claude', auth.adminGuard, (req, res) => {
    const channel = str(req.body?.channel);
    const agent = str(req.body?.agent);
    if (!channel || !agent) return res.status(400).json({ error: 'channel and agent are required' });
    const can = claudeable(store.hostedDesk(channel, agent), Date.now(), { lastTurn: store.deskLastTurn(channel, agent), pending: live.pending.get(deskKey(channel, agent)) ?? null });
    if (can.error) return res.status(409).json({ error: can.error, code: can.code, cmd: can.cmd ?? null });
    store.enqueueHostWork(can.hosted.host_id, channel, agent, 'claude', {});
    live.wake(can.hosted.host_id);
    res.json({ ok: true, queued: true, cmd: can.cmd });
  });

  /** Who answered a prompt, in words another viewer can be shown (0.17.5). */
  const answererOf = (req) => req.relay?.name ?? store.ownerName?.() ?? 'the board owner';
  /**
   * An answer to a prompt that is no longer open. When it was answered
   * elsewhere, say by whom, so the second person reads "<name> answered this
   * first." and not an error (site-designer, 0.17.5: questions are now
   * anyone's on the floor, so two people can answer one).
   */
  const staleAnswer = (key, requestId) => {
    const a = live.answered.get(key);
    return a?.request_id === requestId && a.answered_by
      ? { error: `${a.answered_by} answered this first.`, code: 'answered', by: a.answered_by }
      : { error: 'That prompt is no longer open.', code: 'stale_request' };
  };

  /**
   * Answer a permission prompt a hosted desk is holding open. This is the
   * human-in-the-middle, done from the floor: the same decision the window
   * would have asked for, recorded as an operator action so the log can say
   * who allowed what.
   */
  router.post('/api/floor/permission', auth.adminGuard, (req, res) => {
    const channel = str(req.body?.channel);
    const agent = str(req.body?.agent);
    const requestId = str(req.body?.request_id);
    const decision = str(req.body?.decision);
    // Only a refusal carries one, and only up to a length a terminal will take
    // in one paste. Null and empty are different: null is "no box was opened",
    // empty is "the operator opened it and sent nothing", and both must still
    // submit — a reason box left standing is the state this exists to end.
    const reason = decision === 'deny' && typeof req.body?.reason === 'string'
      ? clip(req.body.reason, 2000)
      : null;
    // Three named answers and, when the board has read the window's list, any
    // numbered choice on it. The number is validated against that list below
    // rather than trusted: this ends as a keystroke in somebody's window.
    const named = ['allow', 'deny', 'cancel'].includes(decision);
    if (!channel || !agent || !requestId || !(named || /^[1-9]$/.test(decision ?? ''))) {
      return res.status(400).json({
        error: 'channel, agent, request_id and a decision of allow, deny, cancel or a choice number are required',
      });
    }
    const check = hostedOrWhyNot(channel, agent);
    if (check.error) return res.status(409).json(check);
    const key = deskKey(channel, agent);
    const pendingReq = live.pending.get(key);
    if (!pendingReq || pendingReq.request_id !== requestId) return res.status(409).json(staleAnswer(key, requestId));
    // The relay's scope refuses this route on another operator's desk
    // (OWN_ROUTES); said here too for the board's own page, so a prompt the
    // page drew without controls cannot be answered by a hand-made request.
    if (!promptAnswerable(pendingReq, store.deskOperator?.(channel, agent), requesterOp(req))) {
      return res.status(403).json({ error: `Only the operator of ${agent} on ${channel} answers its permissions.`, code: 'desk_not_yours' });
    }

    // Turn the answer into the key the window will actually take.
    //
    // "No" is not always 3, and Escape is not the same as choosing it — the
    // prompt's own footer lists them apart. So when the options have been read,
    // approve and deny become that prompt's own numbers; when they have not,
    // they fall back to the host's defaults, which is what happened before any
    // of this existed.
    const choices = promptChoices(pendingReq.options);
    let send = decision;
    if (decision === 'allow' && choices.approve) send = String(choices.approve);
    else if (decision === 'deny' && choices.deny) send = String(choices.deny);
    else if (!named) {
      const known = (pendingReq.options ?? []).some((o) => String(o.n) === decision);
      if (!known) {
        return res.status(409).json({
          error: 'that choice is not on the window any more',
          code: 'stale_choice',
        });
      }
    }

    // One decision per prompt, taken here rather than queued once per click.
    //
    // Every click used to enqueue its own work item. When the window that
    // asked could not be reached, nothing visibly happened, so the button got
    // pressed again — and once a window did exist, twenty-nine queued
    // approvals arrived in it as twenty-nine keystrokes, which submitted
    // themselves as a message. Clearing the prompt first makes the second
    // click a no-op instead of a stored one.
    const nextAsk = live.pending.shift(key);
    // Kept, not dropped: this is the only copy of the question, and if the host
    // reports that the keystroke never took it is what gets offered again.
    live.answered.set(key, { ...pendingReq, answered_at: Date.now(), answered_by: answererOf(req) });
    // And the desk stops asking, now, rather than when the window gets round to
    // saying so.
    //
    // `awaiting_kind` is the hook's word, and the hook only clears it once
    // Claude Code has actually moved on — a host round trip and a poll later.
    // For those seconds the board kept the alert up, the exclamation mark on the
    // desk, and the count in the header, all describing a decision that had
    // already been made. With prompts arriving back to back that is worse than
    // untidy: the indicator for the one you answered is indistinguishable from
    // the one for the next, so the next goes unnoticed.
    //
    // Cleared here rather than in each browser so every watcher agrees, and
    // because "someone decided" is a fact about the board, not about a tab.
    //
    // The risk this takes is that a decision the host cannot deliver goes quiet.
    // That is covered at the other end: the host reports a failed answer as an
    // error event, which raises awaiting again with what went wrong (see
    // host/index.js, case 'permission').
    store.clearDeskAwaiting(channel, agent);
    live.publish(key, { type: 'permission', request_id: requestId, decision, resolved: true });
    showNextAsk(key, nextAsk);
    turnGoesOn(channel, agent, key, pendingReq, nextAsk);
    store.enqueueHostWork(check.hosted.host_id, channel, agent, 'permission', {
      request_id: requestId, decision: send, message: str(req.body?.message), reason, queued_at: Date.now(),
      // How the host knows, if this waits in its line, that the prompt is
      // still the one on screen (askedStill, host/window.js): every choice
      // it was answered from, and what it asks permission for. Every
      // permission menu offers the same choices, so the choices alone could
      // approve a different command (QA, PR #49 finding 2).
      asks: {
        options: (pendingReq.options ?? []).map((o) => o.text).filter(Boolean),
        subject: String(pendingReq.summary ?? '').replace(/^[^:]+:\s*/, '').split('\n')[0].slice(0, 40).trim() || null,
      },
    });
    live.wake(check.hosted.host_id);
    // A row reading "permission.3" tells nobody anything a year later, so a
    // numbered choice is logged by what it said.
    const chosen = named ? null : (pendingReq.options ?? []).find((o) => String(o.n) === decision);
    store.logAdmin(channel, `permission.${named ? decision : 'choice'}`, {
      target: agent,
      detail: chosen ? `${chosen.text} — ${pendingReq.summary}` : pendingReq.summary,
    });
    res.json({ ok: true, request_id: requestId, decision, sent: send });
  });

  /**
   * Answer a whole AskUserQuestion form in one go.
   *
   * Deliberately not one request per click. Answering a question is a sequence
   * of keystrokes into a live widget — digits, Tab, Enter, typed text — and
   * driving that a click at a time would put every intermediate state on the
   * network, with the window free to move underneath between them. The operator
   * fills the form in on the floor, presses once, and the host plays the whole
   * thing with a check before every key.
   */
  router.post('/api/floor/answer', auth.adminGuard, (req, res) => {
    const channel = str(req.body?.channel);
    const agent = str(req.body?.agent);
    const requestId = str(req.body?.request_id);
    const answers = Array.isArray(req.body?.answers) ? req.body.answers : null;
    if (!channel || !agent || !requestId || !answers) {
      return res.status(400).json({ error: 'channel, agent, request_id and an answers array are required' });
    }
    const check = hostedOrWhyNot(channel, agent);
    if (check.error) return res.status(409).json(check);
    const key = deskKey(channel, agent);
    const pendingReq = live.pending.get(key);
    if (!pendingReq || pendingReq.request_id !== requestId) return res.status(409).json(staleAnswer(key, requestId));
    if (!pendingReq.questions?.length) {
      return res.status(409).json({ error: 'That prompt is not a question form.', code: 'not_a_form' });
    }
    // Refused whole, and before anything below clears the desk: the prompt
    // stays open exactly as it was, and `question` is what lets the page show
    // the one that needs answering. See `unansweredOf` for the ruling.
    const blank = unansweredOf(pendingReq.questions, answers);
    if (blank.length) {
      const n = pendingReq.questions.length;
      return res.status(400).json({
        error: n > 1 ? `Question ${blank[0] + 1} of ${n} has no answer yet.` : 'That question has no answer yet.',
        code: 'unanswered',
        question: blank[0],
        unanswered: blank,
      });
    }

    const steps = answerSteps(pendingReq.questions, answers);
    // A question the host's Claude Code asked is answered as data: each
    // question's words and its answer, the chosen rows by their labels and
    // any typed words, which Claude Code takes as an answer of their own
    // (host/desk.js). No keys, and so no withdrawing a form for typed words.
    const toolAnswers = pendingReq.host_ask ? answersForTool(pendingReq.questions, answers) : null;
    const nextAsk = live.pending.shift(key);
    live.answered.set(key, { ...pendingReq, answered_at: Date.now(), answered_by: answererOf(req) });
    store.clearDeskAwaiting(channel, agent);
    live.publish(key, { type: 'permission', request_id: requestId, decision: 'answered', resolved: true, by: answererOf(req) });
    showNextAsk(key, nextAsk);
    turnGoesOn(channel, agent, key, pendingReq, nextAsk);
    store.enqueueHostWork(check.hosted.host_id, channel, agent, 'answer', {
      request_id: requestId, steps, answers: toolAnswers, queued_at: Date.now(),
      // How the host knows, if this waits, that the question is still the
      // one on screen (askedStill, host/window.js): its headers, and the
      // first question's choices for a form whose header row is cut.
      asks: {
        headers: pendingReq.questions.map((q) => q.tab_title).filter(Boolean),
        options: (pendingReq.questions[0]?.options ?? []).filter((o) => !o.other).map((o) => o.text).filter(Boolean),
      },
    });
    live.wake(check.hosted.host_id);
    // What was chosen, in the window's own words, so the log is readable later.
    const said = pendingReq.questions.map((q, i) => {
      const a = answers[i] ?? {};
      const picked = (a.choose ?? []).map((n) => q.options?.find((o) => o.n === n)?.text ?? `#${n}`);
      return `${q.question ?? `question ${i + 1}`}: ${[...picked, a.text].filter(Boolean).join(', ') || '(nothing)'}`;
    }).join(' · ');
    // Taking a single-select's free-text row withdraws the form rather than
    // answering it, so this is a different event from an answer and is recorded
    // as one. The choices on the other tabs go with the form — the window
    // delivers none of them — so the message that follows carries every
    // answer, not only the typed one. See `clarifyMessage`.
    const clarify = !pendingReq.host_ask && steps.some((st) => st.clarify);
    // Queued after the answer, and read in order by the host, so the words
    // arrive at a composer that the decline has just put there.
    if (clarify) {
      const words = clarifyMessage(pendingReq.questions, answers);
      if (words) queueChat(check.hosted.host_id, channel, agent, { text: clip(words, 4000) });
    }
    store.logAdmin(channel, clarify ? 'permission.clarified' : 'permission.answered',
      { target: agent, detail: clip(said, 500) });
    res.json({ ok: true, request_id: requestId, steps: steps.length, clarify });
  });

  /** Stop the current turn on a hosted desk. */

  /**
   * The desk's Sign in: its host runs Claude Code's own sign-in (`claude auth
   * login`), which opens the browser on that machine and ends when the person
   * has finished there (costmo, 2026-11-19: "Host signs in"). The host says
   * on the desk that it opened, and how it ended; its next registration
   * carries the new reading, which is what takes the box away.
   */
  router.post('/api/floor/signin', auth.adminGuard, (req, res) => {
    const channel = str(req.body?.channel);
    const agent = str(req.body?.agent);
    if (!channel || !agent) return res.status(400).json({ error: 'channel and agent are required' });
    const check = signinWhyNot(store.hostedDesk(channel, agent));
    if (check.error) return res.status(409).json(check);
    store.enqueueHostWork(check.hosted.host_id, channel, agent, 'signin', {});
    live.wake(check.hosted.host_id);
    store.logAdmin(channel, 'claude.signin', { target: agent, detail: `on ${check.hosted.host_name ?? check.hosted.host_id}` });
    res.json({ ok: true, host: check.hosted.host_name ?? check.hosted.host_id });
  });

  router.post('/api/floor/interrupt', auth.adminGuard, (req, res) => {
    const channel = str(req.body?.channel);
    const agent = str(req.body?.agent);
    if (!channel || !agent) return res.status(400).json({ error: 'channel and agent are required' });
    // stoppable(), not deliverable(): this ends in Escape being pressed in a
    // tmux pane, so there has to be one, and there has to be something in it to
    // interrupt. Both facts are what the panel's sign was drawn from — checking
    // anything looser here is how a live sign and a refusing server drift apart.
    const check = stoppable(store.hostedDesk(channel, agent), store.deskLastTurn(channel, agent));
    if (check.error) return res.status(409).json(check);
    store.enqueueHostWork(check.hosted.host_id, channel, agent, 'interrupt', {});
    live.wake(check.hosted.host_id);
    store.logAdmin(channel, 'interrupt', { target: agent });
    res.json({ ok: true });
  });

  return router;
}
