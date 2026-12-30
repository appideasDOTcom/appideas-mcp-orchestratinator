/**
 * A desk: one folder (or a seat in one), its conversation, and the Claude Code
 * the host runs for it (host/agent.js). Replaces the window layer (costmo,
 * 2026-11-22): nothing here reads a screen or types into one.
 *
 * What it keeps from before, unchanged in kind: the conversation is read from
 * Claude Code's own transcript and relayed turn by turn (follow, watch), so
 * the floor shows what was said whoever said it, and a conversation picked up
 * in a terminal or an editor keeps reaching the floor.
 *
 * What a desk's Claude Code asks (a permission, a question, anything else) is
 * said to the board as an `ask` event with everything Claude Code sent, and
 * the operator's answer comes back as data. A message is delivered when
 * Claude Code takes it (its echo), never when a screen seems to have changed.
 */
import { log, warn } from './log.js';
import * as W from './claude.js';
import * as M from './mcp.js';
import { Agent, usageOf } from './agent.js';
import { setTimeout as sleep } from 'node:timers/promises';
import { randomUUID } from 'node:crypto';
import { basename, dirname, join } from 'node:path';
import { existsSync, readFileSync } from 'node:fs';

/** An end this soon after a start, twice in a row with no turn finished, is a crash loop (agent_crashloop). */
const CRASH_QUICK_MS = Number(process.env.ORCH_CRASH_QUICK_MS ?? 20_000);
// How far back a desk's recent past is read (W.tailFrom): spoken turns,
// and the window it starts from and may grow to. Settable for the suites.
const TAIL_TURNS = Number(process.env.ORCH_TAIL_TURNS ?? 20);
const TAIL_BYTES = Number(process.env.ORCH_TAIL_BYTES ?? 256 * 1024);
const TAIL_MAX_BYTES = Number(process.env.ORCH_TAIL_MAX_BYTES ?? 4 * 1024 * 1024);
// The suites' seam: a read held this long between the file and the filing of
// it, so a stop always lands inside one (Host.watch, one read at a time).
const READ_GAP_MS = Math.max(0, Number(process.env.ORCH_HOST_READ_GAP_MS ?? 0) || 0);
// And, for the suites too, a file naming the one desk it is for: none while the file is absent.
const READ_GAP_FOR = process.env.ORCH_HOST_READ_GAP_FOR ?? null;
const gapNames = (agent) => { try { return readFileSync(READ_GAP_FOR, 'utf8').trim() === agent; } catch { return false; } };

/** Commands the floor sends that Claude Code takes as a control request, not as words. */
/**
 * Where a host keeps which conversations were handed to VS Code or a
 * terminal (Desk.keepHanded): beside its own config, one file a config. The
 * installed host's `host.json` keeps `handed.json`, as since 0.19.3. A guest
 * host's config is `guest-hosts/<board>.json`, and until 0.19.5 every guest
 * host of an app shared `guest-hosts/handed.json`, keyed `channel|agent` with
 * no board in it: two boards with an agent of the same name cleared each
 * other's entry, and two hosts writing at once could lose one (QA, 0.19.3
 * review). The desktop opens each guest config by its name and never lists
 * the folder, so `<board>.handed.json` beside it is read by nobody else.
 */
export function handedFileFor(configFile) {
  const dir = dirname(configFile);
  const name = basename(configFile).replace(/\.json$/i, '');
  return name === 'host' ? join(dir, 'handed.json') : join(dir, `${name}.handed.json`);
}

/**
 * Which file a host reads its handoffs from, and which it writes: its own
 * (handedFileFor), or `override` (ORCH_HANDED_FILE). A guest host with no
 * file of its own yet reads the shared `handed.json` of the versions before,
 * so an update forgets no handoff, and its first write carries them into its
 * own file. It never writes the shared one: another guest host may still
 * be reading it.
 */
export function handedFiles(configFile, override = null) {
  const file = override ?? handedFileFor(configFile);
  const shared = override ? null : join(dirname(configFile), 'handed.json');
  return { file, readFrom: () => (shared && shared !== file && !existsSync(file) ? shared : file) };
}

export function commandPlan(text, server) {
  const cmd = W.commandOf(text);
  if (!cmd) return { kind: 'message', text };
  const args = (cmd.args ?? '').trim();
  switch (cmd.name) {
    case 'model': return args ? { kind: 'control', name: 'model', subtype: 'set_model', fields: { model: args } } : { kind: 'refuse', code: 'picker', error: 'name the model (/model sonnet), or use the model control on the desk' };
    case 'effort': return args ? { kind: 'control', name: 'effort', subtype: 'apply_flag_settings', fields: { settings: { effortLevel: args } } } : { kind: 'refuse', code: 'picker', error: 'name the level (/effort high), or use the effort control on the desk' };
    case 'btw': return args ? { kind: 'control', name: 'btw', subtype: 'side_question', fields: { question: args } } : { kind: 'refuse', code: 'empty', error: '/btw needs a question' };
    case 'mcp': return !args || args === 'reconnect' ? { kind: 'control', name: 'mcp', subtype: 'mcp_reconnect', fields: { serverName: server } }
      : /^reconnect\s+(\S+)$/.test(args) ? { kind: 'control', name: 'mcp', subtype: 'mcp_reconnect', fields: { serverName: args.split(/\s+/)[1] } }
        : { kind: 'message', text, command: 'mcp' };
    default: return { kind: 'message', text, command: cmd.name };
  }
}

/** What a control request's answer is said as on the desk. */
export function controlSaid(name, args, r) {
  if (!r.ok) return null;
  if (name === 'model') return `Set model to ${r.response?.model ?? args}`;
  if (name === 'effort') return `Set effort level to ${args}`;
  if (name === 'mcp') return `Reconnected to ${args || 'the board'}`;
  if (name === 'btw') return 'answered';
  return 'done';
}

/** A permission's rows, as the floor draws them: allow, allow for good (when Claude Code offered a rule), deny. */
export function permissionRows(ask) {
  const rule = (ask.suggestions ?? []).flatMap((s) => s.rules ?? []).map((r) => r.ruleContent ? `${r.toolName}(${r.ruleContent})` : r.toolName).filter(Boolean);
  return [
    { n: 1, text: 'Yes', act: 'allow' },
    ...(ask.suggestions?.length ? [{ n: 2, text: `Yes, and don't ask again${rule.length ? ` for ${rule.join(', ')}` : ''}`, act: 'always' }] : []),
    { n: ask.suggestions?.length ? 3 : 2, text: 'No', act: 'deny' },
  ];
}

/**
 * An MCP call's arguments on one line, within 300 characters where that can
 * be done by shortening its long texts, wherever they are in it. A plain cut
 * at 300 hid what came after a long text: a page's words first, and "is_skill:
 * true" past the cut (notion-addon, 2026-12-26). A shortened text ends in "…".
 *
 * A value that is only an id is said after the others (Jira OR-184): every
 * Jira call begins with `cloudId`, 36 characters of which site, and the
 * issue and the words the person is deciding on came after it. Nothing is
 * left out, and the rest keep Claude Code's order.
 */
const ONLY_AN_ID = /^(?:[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}|[0-9a-f]{32})$/i;
function argumentsSaid(input) {
  const isId = ([, v]) => typeof v === 'string' && ONLY_AN_ID.test(v);
  const all = Object.entries(input);
  const inOrder = [...all.filter((e) => !isId(e)), ...all.filter(isId)];
  const said = (cap) => inOrder.map(([k, v]) =>
    `${k}: ${JSON.stringify(v, (_, x) => (typeof x === 'string' && x.length > cap ? `${x.slice(0, cap)}…` : x))}`).join(', ');
  let line = '';
  for (const cap of [Infinity, 160, 80, 40, 20]) { line = said(cap); if (line.length <= 300) break; }
  return line;
}

/** One line saying what a tool wants, for the desk's prompt. */
export function askSummary(ask) {
  const input = ask.input ?? {};
  // An MCP tool's arguments have no names this could know (an add-on's
  // `jql`, `issue`, `body`), and Claude Code sends no description with one:
  // the prompt read "Echo" and the person was asked to allow a call they
  // could not see (the desktop's walk, 2026-12-24, 2.1.357). So all of them,
  // as Claude Code's own prompt writes them: `jql: "project = X", limit: 10`.
  // JSON keeps it to one line. A push never carries this, only the tool.
  const mcp = /^mcp__/.test(String(ask.tool ?? '')) && input && typeof input === 'object' && !Array.isArray(input);
  const what = mcp
    ? argumentsSaid(input) || (ask.description ?? '')
    : input.command ?? input.file_path ?? input.path ?? input.url ?? input.pattern ?? ask.description ?? '';
  // Cut at 300 characters or at the first line's end, and it says so: a
  // person must not read the start of a call as the whole of it.
  const whole = String(what).trimEnd();
  const shown = whole.split('\n')[0].slice(0, 300);
  return `${ask.title ?? ask.tool}${whole ? `: ${shown}${shown.length < whole.length ? '…' : ''}` : ''}`;
}

export class Desk {
  constructor(host, { channel, agent, cwd, scope = 'project', seat = null, server = null }) {
    this.host = host;
    this.channel = channel;
    this.agent = agent;
    this.server = server || M.SERVER_NAME;
    this.seat = seat || null;
    this.scope = scope;
    this.cwd = W.canonical(cwd);
    this.proc = null;             // the Agent running for this desk, if one is
    this.sessionId = null;        // the conversation our process is on, while it runs
    this.titleWords = null;       // the operator's real words not yet answered, for nameIt
    this.lastSessionId = null;    // the conversation this desk is, which outlives any process
    this.holder = null;           // 'floor' | 'editor' | null, as last reported
    this.holders = 0;
    this.editorFor = null;        // the conversation editorOpens is about
    this.editorOpens = null;      // whether VS Code can open it (W.editorOpens): true, false, null unknown
    this.outsidePid = null;
    // The Claude Code an earlier run of this host left running on this desk,
    // finishing its turn with nobody at its input (Host.adoptLeftover,
    // 0.19.7): { pid, session, since }, until it has gone.
    this.leftover = null;
    // The conversation Open in VS Code or Open in Claude gave away (handOff),
    // as the host kept it on disk: a restarted host still knows (0.19.3).
    this.handed = host.handedFor?.(channel, agent) ?? null;
    this.heardIn = new Map();     // pid -> what spokenIn has read of another Claude Code's conversation here
    this.offset = 0;
    this.subOffsets = new Map();
    this.follows = 0;             // how many times follow was asked: the newest one wins
    this.joining = null;          // the conversation a follow is still finding the ends of
    this.since = Date.now();
    this.intent = null;
    this.model = null;
    this.asks = new Map();        // request_id -> the ask, as said to the board
    this.starting = null;         // the promise of a process being started
    this.opening = null;          // the promise of Open in VS Code still on its way (Host.handle)
    this.handedEmpty = null;      // { id }: handed to VS Code with nothing on disk to open (report)
    this.expectMode = null;       // the mode its Claude Code was started to run in (modeFor), to catch a silent fall back
  }

  get label() { return `${this.channel}/${this.agent}`; }
  get where() { return this.seat ? { cwd: this.cwd, seat: this.seat } : this.cwd; }
  get running() { return !!this.proc?.alive; }

  /**
   * Start following a conversation: 'start' from its first word, 'end' from
   * now, 'tail' its recent past, or a number: the byte an earlier run of this
   * host had read it to (Host.noteRead, 0.19.7). What was written after it
   * while no host was running is new to the floor, so it is not `replay`.
   * `subs` is the same for its subagents' files (subsRead): one it does not
   * name was begun after that run's last read, so it is read from its first
   * word. With none kept (a record from before OR-223) they are joined at
   * their end.
   *
   * Where its files end is found first, and the desk is put on it in one go
   * after. The watch runs beside this on its own loop: named first, as it
   * was, a tick between the two read the conversation, or a subagent's file,
   * from its first word, and a host's restart filed old turns again (seen
   * once in test:host, 2026-12-12; 7 of 200 in a script). Until then the
   * watch goes on with the conversation the desk was on, and nothing holds
   * it back, so nothing can leave the desk deaf. Of two at once the one
   * asked for last wins.
   */
  async follow(id, mode = 'end', subs = null) {
    if (mode === true) mode = 'start';
    else if (mode === false) mode = 'end';
    const turn = ++this.follows;
    const at = typeof mode === 'number' && Number.isInteger(mode) && mode >= 0 ? mode : null;
    const joinedAt = mode === 'start' || at != null ? 0 : Date.now();
    const subOffsets = new Map();
    let offset = 0;
    this.joining = null;
    if (id && mode !== 'start') {
      this.joining = id;
      const path = W.transcriptPath(this.cwd, id);
      const size = await W.transcriptSize(path);
      // A conversation shorter than where it was read to has been written
      // anew; it is joined at its end, as before.
      offset = at != null && at <= size ? at : mode === 'tail' ? await W.tailFrom(path, size, { turns: TAIL_TURNS, from: TAIL_BYTES, max: TAIL_MAX_BYTES }) : size;
      for (const sub of await W.subagentTranscripts(path).catch(() => [])) {
        const end = await W.transcriptSize(sub.path);
        const kept = at != null && at <= size && subs ? subs[basename(sub.path)] ?? 0 : end;
        subOffsets.set(sub.path, Math.min(kept, end));
      }
      if (turn !== this.follows) return;
      this.joining = null;
    }
    Object.assign(this, { lastSessionId: id, offset, subOffsets, joinedAt, model: null });
  }

  /** How far each of its subagents' files has been read, by name, for the record on disk (Host.notePids). */
  subsRead() { return Object.fromEntries([...this.subOffsets].map(([file, offset]) => [basename(file), offset])); }

  /** Say on the floor what the host did on the person's behalf: a line labeled host. */
  told(text, sessionId) {
    log(`${this.label}: ${text}`);
    this.host.emit({
      type: 'turn', channel: this.channel, agent: this.agent, session_id: sessionId ?? this.sessionId ?? this.lastSessionId,
      role: 'context', text, at: new Date().toISOString(), uuid: null, tool_name: 'host', tool_input: null, via: null,
    }, true);
  }

  /**
   * The desk's Claude Code, started if it is not running. `resume` is the
   * conversation to continue (the desk's own by default), `fresh` a new one.
   * One process a desk, and only while no other process holds the
   * conversation (an editor, a terminal): two on one transcript diverge
   * without a word (CLAUDE.md, the one rule).
   */
  async ensure({ resume, fresh = false } = {}) {
    if (this.running) return { ok: true, created: false };
    if (this.starting) return this.starting;
    // Never a second Claude Code beside the one an earlier run left finishing
    // its turn (the one rule): the host holds this desk's work until it has
    // gone (Host.take), so this is only the guard behind that.
    if (this.leftover && W.isAlive(this.leftover.pid)) return { ok: false, code: 'leftover_busy', pid: this.leftover.pid, error: `its Claude Code (pid ${this.leftover.pid}) is finishing a turn an earlier run of the host left it in` };
    this.starting = (async () => {
      // Open in VS Code still on its way (Host.handle's handback, started
      // and not awaited): its desk starts nothing until it is through, so
      // the conversation is never resumed here while the editor is being
      // handed it.
      if (this.opening) await this.opening;
      const id = fresh ? null : (resume ?? await this.resumeId());
      if (id) {
        const held = (await W.roster()).sessions?.find((s) => s.sessionId === id && s.pid !== this.proc?.pid);
        // A background session has no screen and nobody at it: this is the
        // handoff, so the host moves it here (W.releaseBackground).
        // An earlier host's window (0.14.x): idle, it is ended and the
        // conversation resumed here; mid-turn, the turn is left to finish.
        if (held && W.isLegacyWindow(held)) {
          if (held.status === 'busy') return { ok: false, code: 'legacy_busy', error: 'its Claude Code is finishing a turn in the tmux window an earlier version of the host ran it in; the floor takes the conversation over as soon as that turn ends' };
          await W.endLegacyWindow({ pid: held.pid, window: /:(@\d+)/.exec(held.tmux)?.[1] ?? null });
          this.told(`the host ended the tmux window an earlier version ran this desk's Claude Code in (pid ${held.pid}), so its conversation continues here`, id);
        } else if (held?.kind === 'background') {
          const rel = await W.releaseBackground(held);
          if (!rel.ok) return rel;
          this.told(`its conversation was running as a background Claude Code session (${rel.job}), so the host stopped that with claude stop and resumed it here`, id);
        } else if (held) return { ok: false, code: 'held_elsewhere', pid: held.pid, error: `that conversation is open in another Claude Code (pid ${held.pid}): close it there, then send this again` };
        // Not in the roster yet, and running all the same (W.resumingProcesses).
        if (!held) {
          const pid = (await W.resumingProcesses()).get(id);
          if (pid && pid !== this.proc?.pid) return { ok: false, code: 'held_elsewhere', pid, error: `that conversation is open in another Claude Code (pid ${pid}, \`claude --resume\`) that has not finished starting, such as a terminal still asking whether to trust this folder: answer or close it there, then send this again` };
        }
      }
      const env = this.host.agentEnv(this);
      const { flag: permissionMode, expect } = await this.modeFor(id);
      this.expectMode = expect;
      const mcpConfig = this.host.seatConfig(this);
      // Its add-ons' connectors are not on this command line: one given
      // here holds the desk's first turn until it has answered (up to 28 s,
      // measured), so they are handed over once it is up (Addons.deskStarted,
      // below). `addons` is set only where this Claude Code was found not to
      // take that hand-over, and a start is then the one way it gets them.
      const addons = await this.host.addons?.startConfig(this) ?? null;
      const proc = new Agent({ cwd: this.cwd, env, resume: id, permissionMode, claude: W.CLAUDE, mcpConfig: addons ? [mcpConfig, addons.path].filter(Boolean) : mcpConfig, shell: process.platform === 'win32' ? null : W.shellFor() });
      if (addons) Object.assign(proc, { addonKey: addons.key, addonServers: addons.servers });
      // The file that start is given holds the add-ons' sensitive settings,
      // and is removed at this process's `init` or its end (Addons.startedWith).
      if (addons?.path) this.host.addons.startedWith(proc, addons.path);
      proc.startedAt = Date.now();
      // The names its MCP headers carry, and whether they came from a file
      // handed to it (renew): a rename leaves this process speaking as these.
      proc.speaksAs = { channel: this.channel, agent: this.agent, config: !!mcpConfig };
      this.attach(proc);
      proc.start();
      this.proc = proc;
      if (this.handed) this.keepHanded(null);
      this.sessionId = id;
      this.host.notePids?.();
      if (id && id !== this.lastSessionId) await this.follow(id, 'tail');
      log(proc.pid ? `${this.label}: Claude Code started (pid ${proc.pid}) ${id ? `on ${id}` : 'on a new conversation'} in ${expect} mode${permissionMode ? '' : ' (the person\'s settings)'}` : `${this.label}: Claude Code could not be started (${W.CLAUDE})`);
      this.report();
      if (!id && proc.pid) this.learnNewId(proc);
      if (proc.pid) this.noteSettings(proc);
      // Its add-ons' tools, before it is written its first message, and
      // waited for a moment (Addons.deskStarted has the measurement: handed
      // over at `init` they are not in that turn). Nothing is asked and
      // nothing waited for on a host with no add-on.
      if (proc.pid) await this.host.addons?.deskStarted(this, proc);
      return { ok: true, created: true };
    })();
    try { return await this.starting; } finally { this.starting = null; }
  }

  /**
   * The permission mode to start Claude Code in (W.CARRIED_MODES has the
   * rule): the mode the person left this conversation in, when it is one
   * they chose (an interactive `permission-mode` record other than
   * `default`, which an interactive session writes whether anybody chose it
   * or not); else their settings' `defaultMode`, which Claude Code applies
   * itself, so no flag; else `auto`. A read that fails is no choice, and
   * lands on auto. `flag` is what goes on the command line, `expect` what it
   * should run in.
   */
  async modeFor(id) {
    const read = id ? await W.conversationMode(W.transcriptPath(this.cwd, id)).catch(() => null) : null;
    return W.pickMode(read, W.settingsMode(this.cwd));
  }

  /**
   * Claude Code said the mode it runs in (a `status` record at startup, or
   * `init`). Asked for auto and running default is its silent fall back when
   * auto is not available to it (measured on 2.1.331 with auto disabled): a
   * desk that would ask about every tool. So the host switches it to
   * acceptEdits (`set_permission_mode`, measured) and says so on the desk,
   * once a process. Any other difference is said and left.
   */
  async noteMode(proc, mode) {
    if (!mode || !this.expectMode || proc.modeSaid || mode === this.expectMode) return;
    proc.modeSaid = true;
    if (this.expectMode === 'auto' && mode === 'default') {
      const r = await proc.control('set_permission_mode', { mode: 'acceptEdits' });
      // Said on the conversation it is about: a new one is named a moment
      // after its status record (learnNewId).
      for (let i = 0; i < 20 && !this.sessionId && this.proc === proc; i++) await sleep(100);
      this.told(r.ok
        ? 'auto mode is not available to this desk\'s Claude Code (it started in default, which asks about every tool), so the host runs it in acceptEdits: file edits do not ask; other tools may'
        : `auto mode is not available to this desk's Claude Code, and switching it to acceptEdits failed (${r.error}), so it asks about every tool`);
      return;
    }
    this.told(`this desk's Claude Code runs in ${mode} mode, not the ${this.expectMode} it was started for`);
  }

  /**
   * A new conversation's id, as soon as its process has one: from Claude
   * Code's roster file, since `init` waits for the first message
   * (W.sessionOfPid). Said to the board as the desk's session, which is
   * what the floor's New session waits on. Gives up after 10 s, or as soon
   * as the process has gone or `init` has named it.
   */
  async learnNewId(proc) {
    for (let i = 0; i < 40; i++) {
      if (this.proc !== proc || !proc.alive || this.sessionId) return;
      const sid = W.sessionOfPid(proc.pid);
      if (sid) {
        this.sessionId = sid;
        if (sid !== this.lastSessionId) await this.follow(sid, 'start');
        log(`${this.label}: on new conversation ${sid}`);
        this.report();
        return;
      }
      await sleep(250);
    }
    warn(`${this.label}: no conversation id for its new Claude Code (pid ${proc.pid}) after 10 s; it is named at its first message`);
  }

  /**
   * The model and effort this desk's Claude Code runs with, said to the board
   * as soon as its conversation is named, so the floor's model and effort
   * selects show them before the first message (costmo, 2026-11-24: a new
   * session's selects read "model…" and "effort…" while chat worked on his
   * defaults). The first reply names the model and nothing on this path names
   * the effort (`init` carries no effort, and `init` itself waits for the
   * first message). Claude Code's `get_settings` control answers both,
   * resolved, with nothing sent: `applied.model` ("claude-opus-5-5") and
   * `applied.effort` ("high") (measured on 2.1.331 in a scratch folder, 0.9 s
   * from start, no turn). Asked again after a /clear names a new
   * conversation, and after a /model, since effort is kept per model. An
   * answer without them (an older Claude Code) says nothing, and the selects
   * fill from the first reply as before.
   */
  async noteSettings(proc) {
    for (let i = 0; i < 40 && !this.sessionId && this.proc === proc && proc.alive; i++) await sleep(250);
    if (this.proc !== proc || !this.sessionId) return;
    const sid = this.sessionId;
    const r = await proc.control('get_settings');
    const applied = r.ok ? r.response?.applied : null;
    const str = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null);
    const model = str(applied?.model);
    const effort = str(applied?.effort);
    if (!model && !effort) return;
    // A desk moved, reopened or cleared while it was asked: the answer is
    // about a conversation it has left, and a row for that on its new floor
    // is the stray the host suite's move rows refuse.
    if (this.proc !== proc || this.sessionId !== sid) return;
    if (model) this.modelId = model;
    this.host.emit({ type: 'model', channel: this.channel, agent: this.agent, session_id: sid, model, effort, source: 'settings' }, true);
  }

  /** The conversation to resume: the desk's own when its transcript is on disk, else the folder's newest, else none. */
  async resumeId() {
    if (this.sessionId) return this.sessionId;
    const pinned = this.lastSessionId;
    // Handed over before anybody spoke in it: there is nothing on disk to go
    // back to, and the folder's newest is whatever old tab VS Code put back.
    if (pinned && this.handed?.id === pinned && !(await W.transcriptSize(W.transcriptPath(this.cwd, pinned)))) return null;
    const pick = await W.resumable(this.where, pinned, { seatPids: this.host.seatPids?.() ?? new Set() });
    if (pick.note) this.told(pick.note, pick.id ?? pinned);
    if (pick.id && pick.id !== pinned) await this.follow(pick.id);
    return pick.id;
  }

  attach(proc) {
    proc.on('init', (m) => {
      if (m.model) this.modelId = m.model;
      this.noteMode(proc, m.mode);
      if (!m.session_id) return;
      // A /clear's conversation, named here (its reset cleared the id).
      const named = !this.sessionId;
      this.sessionId = m.session_id;
      if (named) this.noteSettings(proc);
      if (m.session_id !== this.lastSessionId) this.follow(m.session_id, 'start').then(() => this.report());
      else this.report();
    });
    // /clear: the conversation it names is not the session's id; the init
    // right after it is, and that moves the desk (agent.js, readRecord).
    proc.on('reset', () => { this.sessionId = null; this.titleWords = null; });
    proc.on('status', (m) => {
      this.noteMode(proc, m.mode);
      if (m.status === 'compacting') this.host.emit({ type: 'receipt', channel: this.channel, agent: this.agent, command: 'compact', said: 'compacting', text: '/compact', session_id: this.sessionId, compacting: true }, true);
      else if (m.compact) this.host.emit({ type: 'receipt', channel: this.channel, agent: this.agent, command: 'compact', said: m.compact === 'success' ? 'Compacted' : `compaction ${m.compact}`, text: '/compact', session_id: this.sessionId, compacting: false, compacted: m.compact === 'success' }, true);
    });
    // Each turn's start and end, as the process says them: the board's
    // working and idle, with no hook needed (src/floor.js, case 'state').
    // `at` on the host's clock, the transcript's: the board compares an API
    // error's `at` with it (QA, 0.17.6 M2), never with its own clock.
    // `turnState` keeps the last of the two, which every registration says
    // again (Host.register, `turn_state`): the board's record of it is reset
    // by nothing a host does in between.
    // A /clear says it twice in one turn, and the turn began once.
    proc.on('init', () => { const began = this.turnState !== 'working'; this.turnState = 'working'; this.host.emit({ type: 'state', channel: this.channel, agent: this.agent, state: 'working', at: new Date().toISOString() }, true); if (began) this.tell('work.started'); });
    // Its add-ons' tools, looked at again at each turn's start and end
    // (Addons.deskUp): nothing is sent unless they changed since its start.
    proc.on('init', () => this.host.addons?.deskUp(this, proc));
    proc.on('result', (m) => {
      this.turnState = 'idle';
      this.quickExits = 0;
      this.host.addons?.deskUp(this, proc);
      // What the turn used goes with it, only while an add-on that reads the
      // work record is added here (Addons.reads): with none it is not even
      // counted, and the event is what it was before there were any.
      // `turn` names the turn: events whose answer was lost are sent again,
      // and its figures are counted once (noteUsage, src/db.js).
      const usage = this.host.addons?.reads ? usageOf(m.used) : null;
      this.host.emit({ type: 'state', channel: this.channel, agent: this.agent, state: 'idle', ...(usage ? { usage: { ...usage, turn: randomUUID() } } : {}) }, true);
      this.tell('work.ended');
      // A signed-out machine answers every turn with this (2.1.329's words).
      if (!m.ok && /not logged in/i.test(m.text)) this.host.noteTurn({ role: 'error', text: m.text });
      if (m.ok) this.nameIt(proc);
    });
    // What its Claude Code waits on (a background job, a long command), said
    // as it changes; the registration says it again (Host, desks[].waiting).
    proc.on('waiting', (w) => this.host.emit({ type: 'waiting', channel: this.channel, agent: this.agent, waiting: w }, true));
    proc.on('permission', (ask) => this.raise({ ...ask, kind: 'permission', rows: permissionRows(ask), summary: askSummary(ask) }));
    proc.on('garbled', (l) => warn(`${this.label}: skipped a line from Claude Code that is not JSON: ${l}`));
    // Withdrawn by Claude Code (an interrupt while it asked), or left over at
    // a turn's end: off the desk and off the floor (agent.js, 'cancelled').
    proc.on('cancelled', (m) => {
      const ask = this.asks.get(m.request_id);
      if (!this.asks.delete(m.request_id)) return;
      this.host.emit({ type: 'ask', channel: this.channel, agent: this.agent, request_id: m.request_id, gone: true }, true);
      this.tell('ask.closed', ask);
    });
    proc.on('question', (ask) => this.raise({ ...ask, kind: 'question', summary: 'a question for you', tool: 'AskUserQuestion' }));
    proc.on('ask', (ask) => {
      // A call of an add-on's tool, about to be made (Addons.watched): answered
      // here at once and said to nobody. A prompt it leads to comes by itself.
      if (ask.subtype === 'hook_callback') { proc.answer(ask.request_id, this.host.addons?.beforeTool(this, ask.request.input) ?? {}); return; }
      // Something the floor has no way to answer yet (a dialog Claude Code
      // would have drawn). Refused, so the turn is not held for ever, and
      // said on the desk with what it was, so it is not silent either.
      proc.answer(ask.request_id, { behavior: 'deny', message: 'The floor cannot answer this kind of request.' });
      this.told(`Claude Code asked something the floor cannot answer yet (${ask.subtype ?? 'unknown'}); it was declined. ${JSON.stringify(ask.request).slice(0, 300)}`);
    });
    proc.on('exit', (e) => {
      if (this.proc !== proc) return;
      this.proc = null;
      this.host.notePids?.();
      this.sessionId = null;
      this.titleWords = null;   // the conversation's, and the next start may be on another
      for (const [id, ask] of this.asks) { this.host.emit({ type: 'ask', channel: this.channel, agent: this.agent, request_id: id, gone: true }, true); this.tell('ask.closed', ask); }
      this.asks.clear();
      // Its turn is over with it. Said now, after its asks are gone (an idle
      // is not taken over a standing host ask): the board keeps a desk's state
      // across registrations (0.17.7), so a working left standing would
      // stand until the next one said otherwise.
      if (this.turnState === 'working') { this.host.emit({ type: 'state', channel: this.channel, agent: this.agent, state: 'idle' }, true); this.tell('work.ended'); }
      this.turnState = 'idle';
      // An end on purpose between two quick ones (code 0, which a -p desk
      // gives only when the host closes its input: /exit does not end one,
      // desktop-mac-mini, 0.19.11; or the host's own stop) is not a crash,
      // and the two are not "in a row" (QA's L4 on #79: it was skipped
      // here, so the count ran on through it and read the next crash as
      // the second).
      if (this.stopping || e.code === 0) this.quickExits = 0;
      if (!this.stopping && e.code !== 0) {
        // 127 is the shell's "command not found" (and a spawn error is the
        // same with no shell): Claude Code is not where the host was told it
        // is, so the next message will meet the same thing. Said as that, not
        // as a promise (task 341 C2h, measured with ORCH_HOST_CLAUDE missing).
        // 126 is the same under bash 3.2 and /bin/sh on a Mac: their `exec`
        // of a path that is not there says "cannot execute: No such file or
        // directory" and exits 126, where zsh exits 127 (measured 2026-12-20,
        // 0.19.10 K4). 126 is also a file that is there and cannot be run,
        // and that is not started by the next message either.
        const missing = e.code === 127 || e.code === 126 || !!e.error;
        // Ended on purpose (SIGTERM, or 143 as a shell reports it): the app
        // quitting, a restart, somebody's kill. Nothing is broken and the
        // next message starts it, so nothing is said (costmo, 2026-12-01:
        // "a bunch of 'the desk's Claude Code ended (code 143)…' which is
        // totally irrelevant"). Any other end is said, as one quiet line
        // (the board's `error` case, agent_exited).
        const onPurpose = !missing && (e.signal === 'SIGTERM' || e.code === 143);
        const why = e.stderr ? `: ${e.stderr.split('\n').slice(-3).join(' ')}` : e.error ? `: ${e.error}` : '';
        // A Claude Code that ends within seconds of every start, with no turn
        // finished between (QA's 0.17.1 owed item): "the next message starts
        // it again" is then not true, so the second such end in a row stands
        // as an error of its own (agent_crashloop: not a passing code, so the
        // board keeps it on the desk and on Needs you). A turn that finishes
        // ends the count.
        const quick = !onPurpose && !missing && Date.now() - (proc.startedAt ?? 0) < CRASH_QUICK_MS;
        this.quickExits = quick ? (this.quickExits ?? 0) + 1 : 0;
        if (quick && this.quickExits >= 2) {
          this.host.emit({ type: 'error', channel: this.channel, agent: this.agent, code: 'agent_crashloop', message: `the desk's Claude Code ended within seconds of starting, ${this.quickExits} times in a row (${e.signal ?? `code ${e.code}`})${why}. Something on this computer stops it from starting.` }, true);
          this.stopping = false;
          this.report();
          return;
        }
        // The start failed and the desk's folder is not on disk (moved,
        // deleted, its disk away): Node reports a spawn in a folder that is
        // not there as ENOENT naming the program, and the line below then
        // said Claude Code is not installed (desktop-dev, 2026-12-29, the
        // packaged app). Said as what is seen, the folder and that it is not
        // there, and nothing more. Still agent_missing: it stands, as the
        // next message meets the same thing. A folder deleted outright has
        // its binding file removed at the host's next start (sweepConfigs).
        const noFolder = missing && !!e.error && !existsSync(this.cwd);
        const message = noFolder ? `the desk's Claude Code could not be started: its folder, ${this.cwd}, is not there` : missing
          ? `the desk's Claude Code could not be started on this machine${why}. Claude Code (\`${W.CLAUDE}\`) is not installed, or not where the host looks for it; reinstall it, or run the host's installer again so it finds it`
          : `the desk's Claude Code ended (${e.signal ?? `code ${e.code}`})${why}. The next message starts it again.`;
        if (!onPurpose) this.host.emit({ type: 'error', channel: this.channel, agent: this.agent, code: missing ? 'agent_missing' : 'agent_exited', message }, true);
      }
      this.stopping = false;
      this.report();
    });
  }

  /** Something Claude Code asks: said to the board, kept until answered. */
  raise(ask) {
    // A subagent's ask says whose it is (task 352): its description, read
    // once here and kept with the ask for every heartbeat after.
    if (ask.agent) ask.via = W.subagentLabel(this.cwd, this.sessionId ?? this.lastSessionId, ask.agent) ?? 'a subagent';
    this.asks.set(ask.request_id, ask);
    this.host.emit({
      type: 'ask', channel: this.channel, agent: this.agent, session_id: this.sessionId ?? this.lastSessionId,
      request_id: ask.request_id, kind: ask.kind, tool: ask.tool, tool_input: ask.input ?? null,
      summary: ask.summary, description: ask.description ?? null, via: ask.via ?? null,
      options: (ask.rows ?? []).map(({ n, text }) => ({ n, text })),
    }, true);
    this.tell('ask.opened', ask);
    log(`${this.label}: Claude Code asks (${ask.kind}): ${ask.summary}`);
  }

  /**
   * One of the four things an add-on's connector may be told of (OR-5, item
   * 4; Addons.event): this desk's turn began or ended, or something it asks
   * of a person was opened or closed. Said where the desk itself learns it,
   * so nothing of it goes through the board.
   *
   * With no add-on that is told of any, this is one test of a flag and
   * nothing else. With one, nothing here waits either: the event is put in
   * that add-on's line and this returns, whatever its program is doing.
   */
  tell(event, ask = null) {
    const addons = this.host.addons;
    if (addons?.hears) addons.event(event, this, ask);
  }

  /** What is still asked, for the heartbeat, so a board that restarted raises it again. */
  standingAsks() {
    return [...this.asks.values()].map((ask) => ({
      type: 'ask', channel: this.channel, agent: this.agent, session_id: this.sessionId ?? this.lastSessionId,
      request_id: ask.request_id, kind: ask.kind, tool: ask.tool, tool_input: ask.input ?? null,
      summary: ask.summary, description: ask.description ?? null, via: ask.via ?? null, options: (ask.rows ?? []).map(({ n, text }) => ({ n, text })),
    }));
  }

  /**
   * The operator's answer to a permission: a row's number, or allow, deny,
   * cancel. Cancel is a refusal that also stops the turn, as Escape in the
   * window was.
   */
  async answerPermission(requestId, decision, reason = null) {
    const ask = this.asks.get(requestId);
    if (!ask || !this.proc) return { ok: false, code: 'stale_request', error: 'that question is no longer open' };
    const row = /^\d+$/.test(String(decision)) ? ask.rows?.find((r) => r.n === Number(decision)) : null;
    const act = row?.act ?? decision;
    let r;
    if (act === 'allow') r = this.proc.allow(requestId);
    else if (act === 'always') r = this.proc.allow(requestId, null, ask.suggestions ?? null);
    else if (act === 'deny') r = this.proc.deny(requestId, reason?.trim() ? reason.trim() : 'The operator said no.');
    else if (act === 'cancel') r = this.proc.deny(requestId, 'The operator cancelled this.');
    else return { ok: false, code: 'bad_decision', error: `"${decision}" is not an answer to that` };
    // Said before the turn is stopped: its end can come with the interrupt's
    // own reply, and the ask was over first.
    if (r.ok && this.asks.delete(requestId)) this.tell('ask.closed', ask);
    if (r.ok && act === 'cancel') await this.proc?.control('interrupt');
    return r;
  }

  /** The operator's answers to a question: { "<question>": "<answer>" }. */
  answerQuestion(requestId, answers) {
    const ask = this.asks.get(requestId);
    if (!ask || !this.proc) return { ok: false, code: 'stale_request', error: 'that question is no longer open' };
    const r = answers ? this.proc.allow(requestId, { ...ask.input, answers }) : this.proc.deny(requestId, 'The operator cancelled the question.');
    if (r.ok && this.asks.delete(requestId)) this.tell('ask.closed', ask);
    return r;
  }

  async interrupt() {
    // The stop sign on a desk whose leftover is finishing its turn ends that
    // turn, as it would end the desk's own (Host.adoptLeftover).
    if (!this.running && this.leftover) {
      log(`${this.label}: stopped the Claude Code an earlier run of the host left running (pid ${this.leftover.pid}), as asked from the floor`);
      return { ok: await W.endLeftover(this.leftover.pid, { job: this.leftover.job }) };
    }
    if (!this.running) return { ok: false, code: 'no_process', error: 'the desk\'s Claude Code is not running' };
    return this.proc.control('interrupt');
  }

  /** Bring the desk's tools back after the board went away (reconnectDue). */
  async reconnect() {
    if (!this.running) return;
    const r = await this.proc.control('mcp_reconnect', { serverName: this.server });
    if (r.ok) this.told(`the desk's tools had lost the board, so the host reconnected them to ${this.server}`);
    else warn(`${this.label}: reconnecting its tools: ${r.error}`);
  }

  /**
   * Make its running Claude Code speak to the board as the names the desk
   * has now (0.19.9, R2): the board asks once a take has claimed a name
   * this desk had before a rename (reconnectRenamed in src/floor.js), whose
   * alias was all that read its old headers as this desk. Measured on a real
   * 2.1.349 (desktop-mac-mini): `mcp_reconnect` re-reads a local-scope or
   * .mcp.json binding from disk, which the rename has already rewritten, so
   * its next call goes with the new headers; for a process started with
   * --mcp-config (a seat, a folder inside a repository) it reconnects with
   * what it started with, and `mcp_set_servers` with the server's current
   * definition is what changes them. A process that started as the names
   * it has, or none running, has nothing to change. Nothing is said on the
   * desk: the operator did not ask for this and nothing they see changes.
   */
  async renew() {
    if (!this.running) return { ok: true, done: false };
    const was = this.proc.speaksAs;
    if (was && was.channel === this.channel && was.agent === this.agent) return { ok: true, done: false };
    let r;
    if (was?.config) {
      const file = this.host.seatConfig(this);
      let servers = null;
      try { servers = file ? JSON.parse(readFileSync(file, 'utf8')).mcpServers ?? null : null; } catch (err) { servers = null; warn(`${this.label}: its binding file could not be read (${err.message})`); }
      const def = servers?.[this.server] ?? null;
      // With its add-ons' servers, which reached it by the same request:
      // `mcp_set_servers` replaces the whole set it manages, so the board's
      // server sent alone would take them away (Addons.handNow sends this
      // one with its own for the same reason).
      const proc = this.proc;
      r = def ? await proc.control('mcp_set_servers', { servers: { ...(proc.addonServers ?? {}), [this.server]: def } }) : { ok: false, error: `no binding for ${this.server} in ${file ?? 'a binding file'}` };
      if (r.ok) proc.boardServers = { [this.server]: def };
    } else r = await this.proc.control('mcp_reconnect', { serverName: this.server });
    if (!r.ok) { warn(`${this.label}: its tools still speak as ${was ? `${was.channel}/${was.agent}` : 'its names before a rename'}: ${r.error}`); return r; }
    log(`${this.label}: its tools reconnected as ${this.label}, the names it was renamed to (they spoke as ${was ? `${was.channel}/${was.agent}` : 'its old names'})`);
    this.proc.speaksAs = { ...was, channel: this.channel, agent: this.agent };
    return { ok: true, done: true };
  }

  /**
   * Deliver the operator's words, starting the desk's Claude Code if it is
   * not running. `before`: the board's notes that ride in front of the words (OR-222),
   * sent as blocks of their own in the same message. Only with a message:
   * the board puts none on a command. `item` is that work's id, said back on
   * an error (`unsaid`), so the board owes the notes again.
   */
  async say(text, { before: notes = [], item = null } = {}) {
    const unsaid = notes.length && item != null ? { unsaid: item } : {};
    const plan = commandPlan(text, this.server);
    const cmdName = plan.name ?? plan.command ?? null;
    if (plan.kind === 'refuse') {
      this.host.emit({ type: 'error', channel: this.channel, agent: this.agent, message: plan.error, code: plan.code, command: cmdName }, true);
      return plan;
    }
    const before = this.proc;   // what was running when the message came (below)
    const up = await this.ensure();
    if (!up.ok) {
      this.host.emit({ type: 'error', channel: this.channel, agent: this.agent, message: up.error, code: up.code ?? null, command: cmdName, ...unsaid }, true);
      return up;
    }
    if (plan.kind === 'control') {
      const args = plan.fields.model ?? plan.fields.settings?.effortLevel ?? plan.fields.serverName ?? plan.fields.question ?? '';
      const r = await this.proc.control(plan.subtype, plan.fields);
      if (!r.ok) {
        this.host.emit({ type: 'error', channel: this.channel, agent: this.agent, message: `${text.trim()} was not done: ${r.error}`, code: r.code ?? 'refused', command: cmdName }, true);
        return r;
      }
      if (plan.name === 'btw') {
        this.host.emit({ type: 'turn', channel: this.channel, agent: this.agent, session_id: this.sessionId, role: 'assistant', text: String(r.response?.response ?? ''), at: new Date().toISOString(), uuid: null, tool_name: null, tool_input: null, via: '/btw' }, true);
      }
      let said = controlSaid(plan.name, args, r);
      // Saved as the default for new sessions too, as the terminal's own
      // /model and /effort do (W.saveDefaults has the ruling).
      if (plan.name === 'model' || plan.name === 'effort') {
        if (plan.name === 'model' && r.response?.model) this.modelId = r.response.model;
        // Effort is kept per model: the new one's is said too (noteSettings).
        if (plan.name === 'model') this.noteSettings(this.proc);
        const saved = W.saveDefaults(plan.name === 'model' ? { model: args } : { effort: args, modelId: this.modelId });
        said = saved.ok && saved.wrote ? `${said} and saved as your default for new sessions` : `${said} for this conversation; not saved as your default (${saved.error ?? 'its model is not known yet: send it a message first'})`;
      }
      this.told(`${text.trim()} — ${said}`);
      this.host.emit({
        type: 'receipt', channel: this.channel, agent: this.agent, command: plan.name, said, text, session_id: this.sessionId,
        model: plan.name === 'model' ? (r.response?.model ?? args) : null, effort: plan.name === 'effort' ? args : null, compacting: false,
      }, true);
      return { ok: true };
    }
    let proc = this.proc;
    let wasWorking = proc.working;
    // Kept before the send: a short turn's end can be read with the message's
    // own echo, before this goes on (nameIt).
    const owed = this.titleWords;
    this.titleWords ??= W.realWords(text);
    let r = await proc.send(plan.text, { before: notes });
    // Its Claude Code ended before it took the message (0.19.3, QA's 0.18.6
    // review): it was running when the message came, so it was written in
    // and then lost with the process, and the floor said "not delivered" for
    // a desk the next message would have started. Started again here, on the
    // same conversation, and sent once more. Never after an end the host
    // made (`byHost`), which was meant. That is rare: what is asked for waits in
    // line behind the message, and only a rescan off the watch's own loop
    // (letGoIfReleased, for another desk) can end this one meanwhile. Nor
    // once the conversation was handed to VS Code or a terminal, which a
    // start would take back. Nor for one this message started: a Claude Code
    // that ends as it starts ends again, and each message then started two
    // and said its crash loop twice (state-probe's C, on a real one). And
    // only once, so one that ends on every message is said as before. Not
    // taken is not a reply: no replayed record of it was read (agent.js
    // send), so the words are not in the conversation twice.
    if (!r.ok && proc === before && (r.code === 'exited' || r.code === 'no_process') && proc.exited && !proc.byHost && !this.handed && !this.host.stopping) {
      const again = await this.ensure();
      if (again.ok && this.proc && this.proc !== proc) {
        log(`${this.label}: its Claude Code ended before it took a message, so the host started it again and sent the message once more`);
        proc = this.proc;
        wasWorking = proc.working;
        this.titleWords ??= W.realWords(text);
        r = await proc.send(plan.text, { before: notes });
      }
    }
    if (!r.ok) {
      this.titleWords = proc.exited ? null : owed;
      this.host.emit({ type: 'error', channel: this.channel, agent: this.agent, message: `not delivered: ${r.error}`, code: r.code ?? 'not_delivered', command: cmdName, ...unsaid }, true);
      return r;
    }
    // Held behind a prompt (agent.js send, F17): said as queued at once, and
    // said again only if Claude Code never takes it after the answer. Not
    // awaited, so the host's line is not held by a question nobody answers.
    if (r.held) {
      this.host.emit({ type: 'delivery', channel: this.channel, agent: this.agent, state: 'queued', text, held: 'asking' }, true);
      r.taken.then((t) => {
        if (!t.ok) this.host.emit({ type: 'error', channel: this.channel, agent: this.agent, message: `not delivered: ${t.error}`, code: t.code ?? 'not_delivered', command: cmdName, ...unsaid }, true);
      });
      return { ok: true, queued: true, held: true };
    }
    if (wasWorking) this.host.emit({ type: 'delivery', channel: this.channel, agent: this.agent, state: 'queued', text, held: false }, true);
    return { ok: true, queued: wasWorking };
  }

  /**
   * Ask Claude for the conversation's title, once the operator's real words
   * have been answered (OR-219; costmo, 2026-12-29: a short title written by
   * Claude, not the operator's first words). Once a conversation, an old one
   * with no title included, and never one that has a title: the whole file
   * is looked through first, since a name the person gave can sit anywhere
   * in it. Claude Code writes the title into the conversation (`persist`);
   * the host keeps it too (W.titleAsked says why).
   *
   * Measured on 2.1.358 (2026-12-29, desks on Haiku, Sonnet and Opus): Haiku
   * writes it whatever the desk runs, about 1,220 tokens in and 24 out, in
   * 0.6 s, and asked while a turn runs it is answered at once and the turn
   * is no longer for it.
   *
   * Nothing is said when it is not done, on purpose: a Claude Code that does
   * not know the request, a refusal and no answer all leave the conversation
   * called by its first real words (sessionsIn), which is what it was called
   * before this, so there is nothing for the operator to do or to read. Only
   * a Claude Code that ended first is asked again, at the next real words.
   */
  async nameIt(proc) {
    const words = this.titleWords;
    const id = this.sessionId;
    if (!words || !id || proc.naming) return;
    this.titleWords = null;
    proc.naming = true;
    try {
      if (W.titleKept(id)?.asked) return;
      const kept = await W.titlesOf(W.transcriptPath(this.cwd, id), id);
      if (kept.custom || kept.ai || kept.asked || this.proc !== proc || this.sessionId !== id) return;
      const r = await proc.control('generate_session_title', { description: words.slice(0, 2000), persist: true });
      if (!r.ok && (r.code === 'no_process' || r.code === 'exited')) return;
      W.titleAsked(id, r.ok ? r.response?.title : null);
    } catch (err) { warn(`${this.label}: the conversation's title: ${err.message}`); } finally { proc.naming = false; }
  }

  /** End the desk's Claude Code, for a handoff, a move, a leave or the host stopping. */
  async stop() {
    if (!this.proc) return;
    const proc = this.proc;
    this.stopping = true;
    // Ended by the host: a message that meets this end is not sent again
    // into a new Claude Code (say).
    proc.byHost = true;
    await proc.stop();
    // A turn the stop cut off is said (task 348 F4, pc-developer and QA,
    // measured): the stop suppresses agent_exited, so the floor showed the
    // operator's message with no reply and no word about why.
    if (proc.exited?.midTurn) this.told('its Claude Code was stopped in the middle of a turn (the host stopping, or the desk handed over), so that turn ended unfinished; what it had already written or run stays, and the next message continues the conversation');
  }

  /** The desk's window mark, said the same in a holder report and at every
   *  registration: its own process, or an earlier version's window finishing
   *  a turn (the board reads either as the floor holding it). */
  get windowMark() { return this.running ? `proc:${this.proc.pid}` : this.leftover ? `proc:${this.leftover.pid}` : this.legacyPid ? `legacy:${this.legacyPid}` : null; }

  /**
   * Whether VS Code can open this desk's conversation (W.editorOpens), said
   * to the board when it is first known for a conversation and when it
   * changes. A conversation's first entrypoint never changes once written, so
   * a known answer is kept by id; an unknown one (nothing written yet) is
   * read again at the next tick.
   */
  async noteEditor(path) {
    const id = this.lastSessionId;
    if (!id) return;
    if (this.editorFor !== id || this.editorOpens === null) {
      const opens = await W.editorOpens(path).catch(() => null);
      if (this.lastSessionId !== id) return;
      const changed = this.editorFor !== id || opens !== this.editorOpens;
      this.editorFor = id;
      this.editorOpens = opens;
      if (changed && opens !== null) this.host.emit({ type: 'editor', channel: this.channel, agent: this.agent, session_id: id, opens }, true);
    }
  }

  /**
   * Whether the desk's own Claude Code runs a conversation nobody has spoken
   * in: no message this host wrote to it, no turn running, nothing asked,
   * and no transcript on disk (a `-p` process writes none before its first
   * message, measured in look186 on 2.1.346).
   */
  async idleOwn() {
    const proc = this.proc;
    if (!proc?.alive || proc.sentIds?.size || this.turnState === 'working' || this.asks.size) return false;
    if (!this.lastSessionId) return true;
    return !(await W.transcriptSize(W.transcriptPath(this.cwd, this.lastSessionId)).catch(() => 0));
  }

  /**
   * Whether somebody has spoken in another Claude Code's conversation since
   * that process started: null, or what followOther needs to follow it. One
   * resumed and left alone has not been spoken in: VS Code restores a
   * folder's old tabs by itself as it opens it (measured, 2026-12-12). Read
   * on from where the last tick stopped, so a window left open costs a stat a
   * tick and not its whole transcript.
   *
   * A conversation begun by that process is followed from its first word,
   * an older one from where it stood when first seen, its subagents' files
   * too: what it held already is either on the floor or long past, and an old
   * usage limit in it would be filed as one now (QA's F9 on #94). Which it
   * is, is the date it began and never its size: a real one holds over
   * 200 KB by its first reply (2.1.346 writes each API request into the
   * file), so taking a big file for an old conversation lost the first words
   * said in it (step-aside-probe.sh, red on a real Claude Code and green on
   * the stand-in's small files).
   */
  async spokenIn(s, { since = (s.startedAt ?? 0) - 1000, roles = ['user', 'assistant'] } = {}) {
    const path = W.transcriptPath(this.cwd, s.sessionId);
    let h = this.heardIn.get(s.pid);
    if (h?.id !== s.sessionId || h.since !== since) {
      const size = await W.transcriptSize(path);
      const old = size > 0 && (await W.conversationBegan(path) ?? 0) < (s.startedAt ?? 0) - 1000;
      const from = old ? size : 0;
      const subs = new Map();
      if (old) for (const sub of await W.subagentTranscripts(path)) subs.set(sub.path, await W.transcriptSize(sub.path));
      h = { id: s.sessionId, since, from, subs, offset: from, joinedAt: old ? Date.now() : 0, spoken: false };
      this.heardIn.set(s.pid, h);
    }
    if (!h.spoken && await W.transcriptSize(path) > h.offset) {
      const r = await W.readTranscript(path, { after: h.offset });
      if (r.ok) {
        h.offset = r.offset;
        h.spoken = r.turns.some((t) => roles.includes(t.role) && Date.parse(t.at) >= since);
      }
    }
    return h.spoken ? h : null;
  }

  /**
   * The newest of those Claude Codes somebody has spoken in (spokenIn), or
   * null. Never a script's `claude -p`, which is not a person in VS Code or
   * a terminal (QA's F8 on #94): it speaks, ends, and the desk's first
   * message would go on with the script's conversation.
   */
  async newestSpoken(list, how) {
    let pick = null;
    for (const s of list) {
      if (!s.sessionId || s.sessionId === this.lastSessionId || W.EDITOR_HIDDEN_ENTRYPOINTS.has(s.entrypoint)) continue;
      const heard = await this.spokenIn(s, how?.(s));
      if (heard && (s.startedAt ?? 0) > (pick?.startedAt ?? 0)) pick = { ...s, heard };
    }
    return pick;
  }

  /**
   * The conversation is being given to VS Code or to a terminal. Said before
   * this desk's Claude Code is stopped, and kept until one is started here
   * again: while the desk runs nothing it follows the newest other Claude
   * Code in its folder (watch), and VS Code puts a folder's old Claude tabs
   * back by itself as it opens it. One of those came up 2 s before the
   * conversation handed over, the panel showed it from then on, and Open on
   * the floor resumed it (QA's F11 on #94, desktop-windows' walk).
   */
  handOff(id) { this.keepHanded(id ? { id, at: Date.now(), pid: null } : null); }

  /**
   * Kept on disk as well as here (0.19.3, QA's 0.18.6 review): `handed` was
   * in memory, so a host restarted after Open in VS Code or Open in Claude
   * forgot the handoff, and an old Claude tab VS Code put back in the folder
   * could take the desk, as before F11. The pid is not kept: a restarted
   * host finds it again in the roster (watch).
   */
  keepHanded(h) {
    this.handed = h;
    this.host.keepHanded?.(this.channel, this.agent, h ? { id: h.id, at: h.at } : null);
  }

  /** Follow the conversation spokenIn heard somebody in, from where it says. */
  async followOther(h) {
    await this.follow(h.id, 'start');
    this.offset = h.from;
    this.subOffsets = new Map(h.subs);
    this.joinedAt = h.joinedAt;
  }

  /** What noteEditor knows for the conversation the desk is on: true, false, or null. */
  get editorKnown() { return this.editorFor && this.editorFor === this.lastSessionId ? this.editorOpens : null; }

  /** Tell the board who holds the desk now, when that changed. */
  report() {
    const holder = this.running || this.leftover || this.legacyPid ? 'floor' : this.outsidePid ? 'editor' : null;
    const window = this.windowMark;
    // The conversation an editor or a terminal holds is said as soon as it is
    // followed, not at the next registration (a heartbeat, 60 s): a desk that
    // stepped aside for VS Code (watch, 0.18.6) otherwise kept the board on
    // its own empty conversation for up to a minute.
    const sid = this.sessionId ?? (holder === 'editor' ? this.lastSessionId : null);
    // Handed to VS Code with nothing in it (handedEmpty, set by the host's
    // handback): no conversation on disk for VS Code to open, so no editor
    // will ever hold this one, and the page's "Open in…" spun for its whole
    // 90 s (MOVE_MS) with Sessions hidden (desktop-windows' walk, 0.18.6's
    // review). Said once the desk's own Claude Code has ended, which is all
    // there is to wait for; the page settles the move on it. Gone once the
    // desk holds anything or is on another conversation: somebody spoke in
    // VS Code's new chat and the desk followed it, or its own Claude Code
    // started again, which with nothing to resume is a new one (resumeId).
    const empty = holder === null && !!this.handedEmpty && this.handedEmpty.id === (this.lastSessionId ?? null);
    const key = `${holder}|${window}|${this.holders}|${sid}|${empty}`;
    if (key === this.reported) return;
    this.reported = key;
    this.holder = holder;
    if (sid && sid !== this.saidSession) {
      this.saidSession = sid;
      this.host.emit({ type: 'session', channel: this.channel, agent: this.agent, session_id: sid, cwd: this.cwd, pid: this.proc?.pid ?? this.leftover?.pid ?? this.outsidePid ?? null, outside: !this.running && !this.leftover }, true);
    }
    this.host.emit({
      type: 'holder', channel: this.channel, agent: this.agent, holder, window, pid: this.proc?.pid ?? this.leftover?.pid ?? this.outsidePid ?? null,
      window_open: window, holders: this.holders, clients: 0,
      ...(empty ? { handed_empty: true } : {}),
    }, true);
  }

  /**
   * A watch tick: who else holds the conversation (an editor or a terminal,
   * from Claude Code's roster), and every new turn of the transcript.
   *
   * `look` is the host's record of this read (Host.lookAt): `at` names what is
   * waited on, for the log, and `dropped` is set on one that never came back
   * and was begun again. A dropped read that comes back after all changes
   * nothing, or it would file its turns a second time.
   */
  async watch(live = [], look = {}) {
    // An earlier run's leftover finishing its turn is this desk's own (Host.adoptLeftover).
    const mine = this.proc?.pid ?? this.leftover?.pid ?? null;
    const others = live.filter((s) => s.pid !== mine);
    // A Claude Code coming up in the folder while this desk runs none may be
    // the one another instance's host opened after releasing the folder
    // there (bind in host/index.js). Followed, its conversation reached this
    // board for up to a heartbeat (task 292, measured with two real hosts),
    // so the binding is read first, once for each new set of processes, and
    // a desk whose folder answers elsewhere now is let go (letGoIfReleased).
    // The window layer did this in its watch; the rewrite to processes had
    // left it out, and test:host's release rows read the old conversation
    // reaching the board again.
    const othersKey = others.map((s) => s.pid).sort().join(',');
    if (!this.running && others.length && othersKey !== this.othersSeen) {
      this.othersSeen = othersKey;
      look.at = 'its folder\'s binding';
      if (await this.host.letGoIfReleased?.(this, 'a window came up in its folder')) return;
      if (look.dropped) return;
    }
    if (!others.length) this.othersSeen = '';
    // A desk whose own conversation is still empty steps aside for one begun
    // in its folder after it (costmo, 2026-12-12, 0.18.6, "Fix it in 0.18.6"):
    // New team starts every agent's Claude Code at once, on a conversation
    // nobody has spoken in, and the follow below waits for the desk to run
    // none. So a conversation he began in VS Code in Strategist's folder
    // reached only History ("Back to live" his only choice), on a real
    // 2.1.346 in look186. Only while nothing has been said there: no
    // message this host wrote, no turn, no prompt, nothing on disk. Only a
    // Claude Code that started after the desk's own, so a New session
    // pressed on the floor beside an editor already open in the folder
    // stays the floor's. And only once somebody has spoken in it (spokenIn):
    // a `claude` or a VS Code panel merely opened in the folder took the
    // agent off the floor, its messages refused, with nothing said anywhere
    // (QA's F7 on #94, desktop-windows' measurement). Stopped on purpose
    // (the host's own stop says nothing), then followed from its first word,
    // and by name: the newest of the others may be one nobody spoke in.
    if (this.running && !this.stopping && others.length) {
      const started = this.proc.startedAt ?? Infinity;
      look.at = 'another conversation in its folder';
      const pick = await this.newestSpoken(others.filter((s) => (s.startedAt ?? 0) > started));
      if (pick && await this.idleOwn() && !look.dropped) {
        log(`${this.label}: its own Claude Code (pid ${this.proc.pid}) had not been spoken to, so it stepped aside for the conversation begun in its folder by pid ${pick.pid} (${pick.sessionId})`);
        await this.stop();
        await this.followOther(pick.heard);
        // Kept as a handoff (handOff), as Open in VS Code's is (F11): while
        // the desk runs nothing the follow below takes the newest Claude
        // Code in the folder, so when this window closed with a silent one
        // still open there (a panel VS Code put back, a terminal left on an
        // old conversation) the desk moved to that one (QA, 0.18.6's review).
        this.handOff(pick.sessionId);
      }
      if (look.dropped) return;
    }
    for (const pid of this.heardIn.keys()) if (!others.some((s) => s.pid === pid)) this.heardIn.delete(pid);
    // A conversation taken up somewhere else while this desk has none running
    // is followed there: what is said in a terminal or an editor still
    // reaches the floor. One that was handed over (handOff) is kept through
    // every other Claude Code in the folder, whether or not it has shown up
    // yet and after it closes, until a person writes in another, or its own
    // window goes to another conversation (/clear, /resume).
    if (!this.running && !this.changing && others.length) {
      const handed = this.handed?.id === this.lastSessionId ? this.handed : null;
      const pinned = this.joining ?? this.lastSessionId;
      const pinnedOther = others.find((s) => s.sessionId === pinned);
      if (handed && pinnedOther) handed.pid = pinnedOther.pid;
      look.at = 'another conversation in its folder';
      const its = handed && !pinnedOther ? others.find((s) => s.pid === handed.pid && s.sessionId) : null;
      if (handed && !pinnedOther && !its) {
        const pick = await this.newestSpoken(others, () => ({ since: handed.at, roles: ['user'] }));
        if (pick && !look.dropped) await this.followOther(pick.heard);
      } else {
        const newest = pinnedOther ?? its ?? others.reduce((a, b) => ((b.startedAt ?? 0) > (a.startedAt ?? 0) ? b : a));
        if (its && handed.id !== its.sessionId) this.keepHanded({ ...handed, id: its.sessionId });
        look.joins = true;
        if (newest.sessionId && newest.sessionId !== pinned) await this.follow(newest.sessionId, (newest.startedAt ?? 0) >= this.since);
      }
      if (look.dropped) return;
      look.joins = false;
    }
    const outside = others.find((s) => s.sessionId === this.lastSessionId) ?? null;
    // An earlier host's tmux window on the conversation (0.14.x, left by an
    // upgrade) is the floor's own, finishing a turn: said as the floor's, not
    // as an editor the operator is told to quit (W.endLegacyWindows).
    this.legacyPid = outside && W.isLegacyWindow(outside) ? outside.pid : null;
    // A Claude Code on this conversation that the roster does not list yet
    // (a terminal waiting on the trust question: W.resumingProcesses) holds
    // it as surely as one that it does.
    const unlisted = !this.running && !outside && this.lastSessionId ? this.resuming?.get(this.lastSessionId) ?? null : null;
    this.outsidePid = this.legacyPid ? null : outside?.pid ?? unlisted ?? null;
    this.holders = live.filter((s) => s.sessionId === (this.sessionId ?? this.lastSessionId)).length;
    this.report();
    if (!this.lastSessionId) return;
    const path = W.transcriptPath(this.cwd, this.lastSessionId);
    look.at = 'the start of its transcript';
    await this.noteEditor(path);
    if (look.dropped) return;
    // The place this tick reads from, taken in one go: a follow may move the
    // desk while it reads. What was read is still filed, under the
    // conversation it was read from, and the new place is left as it is.
    const { lastSessionId: sid, subOffsets, joinedAt } = this;
    if (!sid) return;
    const at = W.transcriptPath(this.cwd, sid);
    look.at = 'its transcript';
    const r = await W.readTranscript(at, { after: this.offset });
    if (!r.ok) return;
    if (READ_GAP_MS && r.turns.length && (!READ_GAP_FOR || gapNames(this.agent))) await sleep(READ_GAP_MS);
    const turns = [...r.turns];
    const read = new Map();
    look.at = 'its subagents\' transcripts';
    for (const sub of await W.subagentTranscripts(at)) {
      const s = await W.readTranscript(sub.path, { after: subOffsets.get(sub.path) ?? 0, via: sub.label });
      if (!s.ok) continue;
      read.set(sub.path, s.offset);
      turns.push(...s.turns);
    }
    if (look.dropped) return;
    // Every place read to is moved here, with what was read filed below and
    // nothing awaited between: a read dropped halfway has moved none of them,
    // so the one begun in its stead reads the same turns.
    if (subOffsets === this.subOffsets) this.offset = r.offset;
    for (const [file, offset] of read) subOffsets.set(file, offset);
    if (turns.every((t) => Number.isFinite(Date.parse(t.at)))) turns.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
    for (const turn of turns) {
      if (turn.model && !turn.via && turn.model !== this.model) {
        this.model = turn.model;
        this.host.emit({ type: 'model', channel: this.channel, agent: this.agent, session_id: sid, model: turn.model }, true);
      }
      if (turn.role === 'model') continue;
      // Written before this desk joined the conversation: the recent past a
      // resume, a reopen or a move re-reads (follow's 'tail'). Said as such
      // (`replay`), so the board files it for the panel and does not take
      // an old API error for one now (QA, 0.17.6 M2: Bring back on a
      // conversation that ended last week on a usage limit went red on
      // Needs you at once). One clock, the host's: the transcript's `at`
      // and joinedAt are both this machine's.
      const replay = !!(joinedAt && Date.parse(turn.at) < joinedAt);
      if (!replay) this.host.noteTurn?.(turn);
      this.host.emit({
        type: 'turn', channel: this.channel, agent: this.agent, session_id: sid,
        role: turn.role, text: turn.text, at: turn.at, uuid: turn.uuid,
        tool_name: turn.tool_name ?? null, tool_input: turn.tool_input ?? null, via: turn.via ?? null,
        ...(replay ? { replay: true } : {}),
        // An error that is a usage limit says when it resets (usageLimitOf).
        ...(turn.limit ? { limit: turn.limit } : {}),
      });
    }
  }
}
